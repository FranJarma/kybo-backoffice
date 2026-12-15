import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { user } from "@/db/auth-schema";
import { items } from "@/db/item-schema";
import { purchasePresentations, suppliers } from "@/db/business-schema";
import { nameOrderKeySql } from "@/db/name-order";
import {
  dailyInventoryCounts as counts,
  dailyInventoryEntries as entries,
  dailyInventoryPolicies as policies,
} from "@/db/daily-inventory-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import { inventoryValuations } from "@/db/stock-schema";
import { AppError } from "@/lib/errors";
import { requireCatalogAccess, type Actor } from "@/lib/access";
import { businessDate } from "@/modules/operations/business-date";
import { parseCountQuantity } from "./quantities";
export { parseCountQuantity } from "./quantities";
import { compareCount, summarizeCountReview } from "./comparison";
import { historyRangeFromQuery, recentHistoryRange } from "./history-filters";
import type {
  CountDetail,
  CountCatalog,
  CountFrequency,
  CountPolicy,
  CountPresentation,
  CountHistoryRange,
  CountHistoryRow,
  CountSummary,
  CountWorkspace,
} from "./types";

const countInput = z
  .object({
    requestId: z.uuid(),
    actorId: z.string().min(1),
    date: z.iso.date(),
    quantities: z
      .array(
        z.object({ itemId: z.uuid(), quantity: z.string().max(32) }).strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();
export function requireCountAccess(actor: Actor) {
  requireCatalogAccess(actor);
  if (!actor.branchId || !actor.timeZone || actor.accountKind === "store")
    throw new AppError(
      "FORBIDDEN",
      "Se requiere una cuenta personal de encargado o administrador.",
      403,
    );
}
const summaryFields = {
  id: counts.id,
  businessDate: counts.businessDate,
  actorId: counts.actorId,
  actorName: user.name,
  submittedAt: counts.submittedAt,
};
function summary(row: {
  id: string;
  businessDate: string;
  actorId: string;
  actorName: string;
  submittedAt: Date;
}): CountSummary {
  return { ...row, submittedAt: row.submittedAt.toISOString() };
}
async function catalog(
  db: AppDb | Tx,
  branchId: string,
): Promise<CountPolicy[]> {
  const rows = await db
    .select({
      itemId: items.id,
      name: items.name,
      baseUnit: items.baseUnit,
      frequency: policies.frequency,
      tolerance: policies.tolerance,
    })
    .from(items)
    .leftJoin(
      policies,
      and(eq(policies.branchId, branchId), eq(policies.itemId, items.id)),
    )
    .where(and(isNull(items.archivedAt), eq(items.stockTracked, true)))
    .orderBy(nameOrderKeySql(items.name), asc(items.id));
  return rows.map((row) => ({
    ...row,
    frequency: (row.frequency ?? "daily") as CountFrequency,
    tolerance: row.tolerance ?? "0.000000",
  }));
}

async function dueItems(
  db: AppDb | Tx,
  actor: Actor,
  date: string,
  all: CountPolicy[],
) {
  const weekly = all.filter((item) => item.frequency === "weekly");
  const before = recentHistoryRange(date, 7).dateFrom;
  const recent = weekly.length
    ? await db
        .selectDistinct({ itemId: entries.itemId })
        .from(entries)
        .innerJoin(counts, eq(entries.countId, counts.id))
        .where(
          and(
            eq(counts.branchId, actor.branchId!),
            lt(counts.businessDate, date),
            gte(counts.businessDate, before),
            inArray(
              entries.itemId,
              weekly.map((item) => item.itemId),
            ),
          ),
        )
    : [];
  const counted = new Set(recent.map((row) => row.itemId));
  return all.filter(
    (item) =>
      item.frequency === "daily" ||
      (item.frequency === "weekly" && !counted.has(item.itemId)),
  );
}

export async function getCountCatalog(
  db: AppDb,
  actor: Actor,
  date: string,
): Promise<CountCatalog> {
  requireCountAccess(actor);
  const all = await catalog(db, actor.branchId!);
  const due = await dueItems(db, actor, date, all);
  const packs = due.length
    ? await db
        .select({
          itemId: purchasePresentations.itemId,
          id: purchasePresentations.id,
          name: purchasePresentations.name,
          baseQuantity: purchasePresentations.baseQuantity,
        })
        .from(purchasePresentations)
        .innerJoin(
          suppliers,
          eq(purchasePresentations.supplierId, suppliers.id),
        )
        .where(
          and(
            isNull(purchasePresentations.archivedAt),
            isNull(suppliers.archivedAt),
            inArray(
              purchasePresentations.itemId,
              due.map((item) => item.itemId),
            ),
          ),
        )
        .orderBy(
          asc(purchasePresentations.baseQuantity),
          nameOrderKeySql(purchasePresentations.name),
          asc(purchasePresentations.id),
        )
    : [];
  const grouped = new Map<string, CountPresentation[]>();
  for (const { itemId, ...pack } of packs) {
    const group = grouped.get(itemId) ?? [];
    if (!group.some((existing) => existing.baseQuantity === pack.baseQuantity))
      group.push(pack);
    grouped.set(itemId, group);
  }
  return {
    items: due.map(({ itemId, name, baseUnit, frequency }) => ({
      itemId,
      name,
      baseUnit,
      frequency,
      presentations: grouped.get(itemId) ?? [],
    })),
    policies: actor.role === "admin" ? all : null,
  };
}

const policyInput = z
  .array(
    z
      .object({
        itemId: z.uuid(),
        frequency: z.enum(["daily", "weekly", "excluded"]),
        tolerance: z.string().max(32),
      })
      .strict(),
  )
  .min(1)
  .max(1000);

export async function updateCountPolicies(
  db: AppDb,
  actor: Actor,
  raw: unknown,
  now = new Date(),
) {
  requireCountAccess(actor);
  if (actor.role !== "admin")
    throw new AppError(
      "FORBIDDEN",
      "Solo el administrador puede configurar el control.",
      403,
    );
  const changes = policyInput.parse(raw);
  if (new Set(changes.map((row) => row.itemId)).size !== changes.length)
    throw new AppError("VALIDATION", "Hay insumos repetidos.", 400);
  await db.transaction(async (tx) => {
    const all = new Map(
      (await catalog(tx, actor.branchId!)).map((item) => [item.itemId, item]),
    );
    const values = changes.map((change) => {
      const item = all.get(change.itemId);
      if (!item)
        throw new AppError("VALIDATION", "El insumo ya no está activo.", 400);
      return {
        ...change,
        branchId: actor.branchId!,
        tolerance: parseCountQuantity(change.tolerance || "0", item.baseUnit),
      };
    });
    await tx
      .insert(policies)
      .values(values)
      .onConflictDoUpdate({
        target: [policies.branchId, policies.itemId],
        set: {
          frequency: sql`excluded.frequency`,
          tolerance: sql`excluded.tolerance`,
        },
      });
  });
  return getCountCatalog(db, actor, businessDate(now, actor.timeZone!));
}

type Reference = { entry: typeof entries.$inferSelect; date: string };
async function previousEntries(db: AppDb, actor: Actor, date: string) {
  const rows = await db
    .selectDistinctOn([entries.itemId], {
      entry: entries,
      date: counts.businessDate,
    })
    .from(entries)
    .innerJoin(counts, eq(entries.countId, counts.id))
    .where(
      and(eq(counts.branchId, actor.branchId!), lt(counts.businessDate, date)),
    )
    .orderBy(asc(entries.itemId), desc(counts.businessDate));
  return new Map(rows.map((reference) => [reference.entry.itemId, reference]));
}
function compareEntries(
  rows: (typeof entries.$inferSelect)[],
  previous: Map<string, Reference>,
  date: string,
) {
  const comparisons = rows.map((row) => {
    const reference = previous.get(row.itemId);
    return compareCount(
      row,
      reference?.entry.baseUnit === row.baseUnit ? reference.entry : undefined,
      reference?.entry.baseUnit === row.baseUnit ? reference.date : null,
    );
  });
  for (const row of rows) previous.set(row.itemId, { entry: row, date });
  const previousDate = comparisons.reduce<string | null>(
    (latest, row) =>
      row.previousDate && (!latest || row.previousDate > latest)
        ? row.previousDate
        : latest,
    null,
  );
  return { previousDate, rows: comparisons };
}

export async function getCountHistory(
  db: AppDb,
  actor: Actor,
  range: CountHistoryRange,
): Promise<CountHistoryRow[]> {
  requireCountAccess(actor);
  const headers = await db
    .select(summaryFields)
    .from(counts)
    .innerJoin(user, eq(counts.actorId, user.id))
    .where(
      and(
        eq(counts.branchId, actor.branchId!),
        gte(counts.businessDate, range.dateFrom),
        lte(counts.businessDate, range.dateTo),
      ),
    )
    .orderBy(desc(counts.businessDate));
  if (actor.role !== "admin" || !headers.length)
    return headers.map((header) => ({ ...summary(header), comparison: null }));

  const [previous, allEntries] = await Promise.all([
    previousEntries(db, actor, headers[headers.length - 1].businessDate),
    db
      .select()
      .from(entries)
      .where(
        inArray(
          entries.countId,
          headers.map((header) => header.id),
        ),
      ),
  ]);
  const grouped = new Map<string, (typeof entries.$inferSelect)[]>();
  for (const entry of allEntries) {
    const group = grouped.get(entry.countId) ?? [];
    group.push(entry);
    grouped.set(entry.countId, group);
  }
  return [...headers]
    .reverse()
    .map((header) => ({
      ...summary(header),
      comparison: summarizeCountReview(
        compareEntries(
          grouped.get(header.id) ?? [],
          previous,
          header.businessDate,
        ),
      ),
    }))
    .reverse();
}

export async function getDailyCount(
  db: AppDb,
  actor: Actor,
  date: string,
): Promise<CountDetail | null> {
  requireCountAccess(actor);
  const [header] = await db
    .select(summaryFields)
    .from(counts)
    .innerJoin(user, eq(counts.actorId, user.id))
    .where(
      and(eq(counts.branchId, actor.branchId!), eq(counts.businessDate, date)),
    );
  if (!header) return null;
  const publicFields = {
    itemId: entries.itemId,
    name: entries.name,
    baseUnit: entries.baseUnit,
    quantity: entries.quantity,
  };
  if (actor.role !== "admin") {
    const rows = await db
      .select(publicFields)
      .from(entries)
      .where(eq(entries.countId, header.id))
      .orderBy(nameOrderKeySql(entries.name), asc(entries.itemId));
    return { summary: summary(header), entries: rows, review: null };
  }
  const [rows, previous] = await Promise.all([
    db
      .select()
      .from(entries)
      .where(eq(entries.countId, header.id))
      .orderBy(nameOrderKeySql(entries.name), asc(entries.itemId)),
    previousEntries(db, actor, date),
  ]);
  return {
    summary: summary(header),
    entries: rows.map(({ itemId, name, baseUnit, quantity }) => ({
      itemId,
      name,
      baseUnit,
      quantity,
    })),
    review: compareEntries(rows, previous, date),
  };
}
export async function getDailyInventory(
  db: AppDb,
  actor: Actor,
  now = new Date(),
  query?: Pick<URLSearchParams, "get">,
): Promise<CountWorkspace> {
  requireCountAccess(actor);
  const today = businessDate(now, actor.timeZone!);
  const historyRange = query
    ? historyRangeFromQuery(query, today)
    : recentHistoryRange(today);
  const [options, history, current] = await Promise.all([
    getCountCatalog(db, actor, today),
    getCountHistory(db, actor, historyRange),
    getDailyCount(db, actor, today),
  ]);
  return {
    today,
    ...options,
    history,
    historyRange,
    canReview: actor.role === "admin",
    current,
  };
}
export async function submitDailyCount(
  db: AppDb,
  actor: Actor,
  raw: unknown,
  now = new Date(),
) {
  requireCountAccess(actor);
  const input = countInput.parse(raw);
  if (input.actorId !== actor.id)
    throw new AppError(
      "FORBIDDEN",
      "Cambió tu sesión. Volvé a ingresar al control.",
      403,
    );
  const branchId = actor.branchId!;
  await db.transaction(
    async (tx) => {
      const [existing] = await tx
        .select()
        .from(counts)
        .where(
          and(
            eq(counts.branchId, branchId),
            eq(counts.businessDate, input.date),
          ),
        );
      const quantities = new Map(
        input.quantities.map((row) => [row.itemId, row.quantity]),
      );
      if (existing?.id === input.requestId && existing.actorId === actor.id) {
        const saved = await tx
          .select({
            itemId: entries.itemId,
            baseUnit: entries.baseUnit,
            quantity: entries.quantity,
          })
          .from(entries)
          .where(eq(entries.countId, existing.id));
        if (
          saved.length === quantities.size &&
          quantities.size === input.quantities.length &&
          saved.every(
            (row) =>
              quantities.has(row.itemId) &&
              parseCountQuantity(quantities.get(row.itemId)!, row.baseUnit) ===
                row.quantity,
          )
        )
          return;
        throw new AppError(
          "COUNT_EXISTS",
          "El control ya se guardó con otras cantidades. Consultá el historial.",
          409,
        );
      }
      if (existing)
        throw new AppError(
          "COUNT_EXISTS",
          "Ya se registró el control de este día. Consultá el historial.",
          409,
        );
      if (input.date !== businessDate(now, actor.timeZone!))
        throw new AppError(
          "COUNT_DATE_CHANGED",
          "Cambió la fecha. Volvé a abrir la planilla para el día actual.",
          409,
        );
      const scope = await dueItems(
        tx,
        actor,
        input.date,
        await catalog(tx, branchId),
      );
      if (
        scope.length !== quantities.size ||
        quantities.size !== input.quantities.length ||
        scope.some((item) => !quantities.has(item.itemId))
      )
        throw new AppError(
          "COUNT_SCOPE_CHANGED",
          "Completá todos los insumos previstos para hoy. Si cambió el catálogo, actualizá la página.",
          409,
        );
      const normalized = scope.map((item) => {
        try {
          return {
            itemId: item.itemId,
            name: item.name,
            baseUnit: item.baseUnit,
            tolerance: item.tolerance,
            quantity: parseCountQuantity(
              quantities.get(item.itemId)!,
              item.baseUnit,
            ),
          };
        } catch (error) {
          if (error instanceof AppError)
            throw new AppError(
              error.code,
              `${item.name}: ${error.message}`,
              error.status,
            );
          throw error;
        }
      });
      const [inserted] = await tx
        .insert(counts)
        .values({
          id: input.requestId,
          branchId,
          businessDate: input.date,
          actorId: actor.id,
          submittedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: counts.id });
      if (!inserted)
        throw new AppError(
          "COUNT_EXISTS",
          "Ya se registró el control. Volvé a consultar.",
          409,
        );
      // One grouped, committed snapshot for all items, plus the existing valuation.
      const [movements, costs] = await Promise.all([
        tx
          .select({
            itemId: stockMovements.itemId,
            action: stockMovements.action,
            total: sql<string>`sum(${stockMovements.quantity})::text`,
          })
          .from(stockMovements)
          .where(eq(stockMovements.branchId, branchId))
          .groupBy(stockMovements.itemId, stockMovements.action),
        tx
          .select({
            itemId: items.id,
            unitCost: sql<
              string | null
            >`case when ${inventoryValuations.quantity} > 0 and ${inventoryValuations.value} is not null then round(${inventoryValuations.value} / ${inventoryValuations.quantity}, 6)::text else ${items.unitCost}::text end`,
          })
          .from(items)
          .leftJoin(
            inventoryValuations,
            and(
              eq(inventoryValuations.itemId, items.id),
              eq(inventoryValuations.branchId, branchId),
            ),
          ),
      ]);
      const totals = new Map<string, Record<string, string>>();
      for (const movement of movements) {
        const values = totals.get(movement.itemId) ?? {};
        values[movement.action] = movement.total;
        totals.set(movement.itemId, values);
      }
      const costByItem = new Map(
        costs.map((cost) => [cost.itemId, cost.unitCost]),
      );
      await tx.insert(entries).values(
        normalized.map((item) => ({
          ...item,
          countId: inserted.id,
          movementTotals: totals.get(item.itemId) ?? {},
          unitCost: costByItem.get(item.itemId) ?? null,
        })),
      );
    },
    { isolationLevel: "repeatable read" },
  );
  return getDailyCount(db, actor, input.date);
}
