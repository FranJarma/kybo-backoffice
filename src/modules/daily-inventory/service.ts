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
import { nameOrderKeySql } from "@/db/name-order";
import {
  dailyInventoryCounts as counts,
  dailyInventoryEntries as entries,
} from "@/db/daily-inventory-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import { inventoryValuations } from "@/db/stock-schema";
import { AppError } from "@/lib/errors";
import { requireCatalogAccess, type Actor } from "@/lib/access";
import { businessDate } from "@/modules/operations/business-date";
import { decimal, integer, safeQuantity } from "@/modules/inventory/decimal";
import { compareCount, summarizeCountReview } from "./comparison";
import { historyRangeFromQuery, recentHistoryRange } from "./history-filters";
import type {
  CountDetail,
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
function catalog(db: AppDb | Tx) {
  return db
    .select({ itemId: items.id, name: items.name, baseUnit: items.baseUnit })
    .from(items)
    .where(and(isNull(items.archivedAt), eq(items.stockTracked, true)))
    .orderBy(nameOrderKeySql(items.name), asc(items.id));
}
function compareEntries(
  rows: (typeof entries.$inferSelect)[],
  previousRows: (typeof entries.$inferSelect)[],
) {
  const byItem = new Map(previousRows.map((row) => [row.itemId, row]));
  return rows.map((row) => {
    const reference = byItem.get(row.itemId);
    return compareCount(
      row,
      reference?.baseUnit === row.baseUnit ? reference : undefined,
    );
  });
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

  // The first count in a filtered period still compares to its real predecessor.
  const [reference] = await db
    .select({ id: counts.id, businessDate: counts.businessDate })
    .from(counts)
    .where(
      and(
        eq(counts.branchId, actor.branchId!),
        lt(counts.businessDate, headers[headers.length - 1].businessDate),
      ),
    )
    .orderBy(desc(counts.businessDate))
    .limit(1);
  const grouped = new Map<string, (typeof entries.$inferSelect)[]>();
  const allEntries = await db
    .select()
    .from(entries)
    .where(
      inArray(entries.countId, [
        ...headers.map((header) => header.id),
        ...(reference ? [reference.id] : []),
      ]),
    );
  for (const entry of allEntries) {
    const group = grouped.get(entry.countId) ?? [];
    group.push(entry);
    grouped.set(entry.countId, group);
  }
  return headers.map((header, index) => {
    const previous = headers[index + 1] ?? reference;
    const rows = compareEntries(
      grouped.get(header.id) ?? [],
      previous ? (grouped.get(previous.id) ?? []) : [],
    );
    return {
      ...summary(header),
      comparison: summarizeCountReview({
        previousDate: previous?.businessDate ?? null,
        rows,
      }),
    };
  });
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
  const [rows, previousHeaders] = await Promise.all([
    db
      .select()
      .from(entries)
      .where(eq(entries.countId, header.id))
      .orderBy(nameOrderKeySql(entries.name), asc(entries.itemId)),
    db
      .select({ id: counts.id, businessDate: counts.businessDate })
      .from(counts)
      .where(
        and(
          eq(counts.branchId, actor.branchId!),
          lt(counts.businessDate, date),
        ),
      )
      .orderBy(desc(counts.businessDate))
      .limit(1),
  ]);
  const previous = previousHeaders[0];
  const previousRows = previous
    ? await db.select().from(entries).where(eq(entries.countId, previous.id))
    : [];
  return {
    summary: summary(header),
    entries: rows.map(({ itemId, name, baseUnit, quantity }) => ({
      itemId,
      name,
      baseUnit,
      quantity,
    })),
    review: {
      previousDate: previous?.businessDate ?? null,
      rows: compareEntries(rows, previousRows),
    },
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
    catalog(db),
    getCountHistory(db, actor, historyRange),
    getDailyCount(db, actor, today),
  ]);
  return {
    today,
    items: options,
    history,
    historyRange,
    canReview: actor.role === "admin",
    current,
  };
}
// Inputs use the application's Spanish decimal convention and kg/l/unidades.
export function parseCountQuantity(value: string, baseUnit: string) {
  return safeQuantity(integer(decimal(value, baseUnit === "unit" ? 6 : 9)!));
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
      const scope = await catalog(tx);
      if (
        scope.length !== quantities.size ||
        quantities.size !== input.quantities.length ||
        scope.some((item) => !quantities.has(item.itemId))
      )
        throw new AppError(
          "COUNT_SCOPE_CHANGED",
          "Completá todos los insumos activos. Si cambió el catálogo, actualizá la página.",
          409,
        );
      const normalized = scope.map((item) => {
        try {
          return {
            ...item,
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
