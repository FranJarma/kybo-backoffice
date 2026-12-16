import { isDeepStrictEqual } from "node:util";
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
import {
  parseCountQuantity,
  draftSchema,
  defaultCountMethod,
  measuredQuantity,
  countPresentations,
} from "./quantities";
import { decimal } from "@/modules/inventory/decimal";
export { parseCountQuantity } from "./quantities";
import { compareCount, summarizeCountReview } from "./comparison";
import { historyRangeFromQuery, recentHistoryRange } from "./history-filters";
import type {
  CountDetail,
  CountCatalog,
  CountFrequency,
  CountPhase,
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
    phase: z.enum(["opening", "closing"]).default("opening"),
    quantities: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            quantity: z.string().max(32),
            measurement: draftSchema.optional(),
          })
          .strict(),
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
  phase: counts.phase,
  actorId: counts.actorId,
  actorName: user.name,
  submittedAt: counts.submittedAt,
};
function summary(row: {
  id: string;
  businessDate: string;
  phase: CountPhase;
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
      method: policies.method,
      gramsPerLiter: policies.gramsPerLiter,
      tareGrams: policies.tareGrams,
      extraPackQuantity: policies.extraPackQuantity,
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
    method: row.method ?? "standard",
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
  phase: CountPhase = "opening",
): Promise<CountCatalog> {
  requireCountAccess(actor);
  const [all, references] = await Promise.all([
    catalog(db, actor.branchId!),
    previousEntries(db, actor, date, phase),
  ]);
  const due = await sessionItems(db, actor, date, phase, all, references);
  const [grouped, totals] = await Promise.all([
    presentationOptions(db, due),
    references.size
      ? movementTotals(db, actor.branchId!)
      : Promise.resolve(new Map<string, Record<string, string>>()),
  ]);
  return {
    items: due.map(
      ({
        itemId,
        name,
        baseUnit,
        frequency,
        method,
        gramsPerLiter,
        tareGrams,
        extraPackQuantity,
      }) => {
        const reference = references.get(itemId);
        const valid =
          reference?.entry.baseUnit === baseUnit ? reference : undefined;
        return {
          itemId,
          name,
          baseUnit,
          frequency,
          method,
          gramsPerLiter,
          tareGrams,
          extraPackQuantity,
          presentations: countPresentations(grouped.get(itemId) ?? [], {
            method,
            gramsPerLiter,
            tareGrams,
            extraPackQuantity,
          }),
          expectedQuantity: compareCount(
            {
              itemId,
              quantity: "0.000000",
              unitCost: null,
              movementTotals: totals.get(itemId) ?? {},
            },
            valid?.entry,
            valid?.date,
          ).expectedQuantity,
          referenceDate: valid?.date ?? null,
        };
      },
    ),
    policies: actor.role === "admin" ? all : null,
  };
}

async function presentationOptions(db: AppDb | Tx, due: CountPolicy[]) {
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
  return grouped;
}

const policyInput = z
  .array(
    z
      .object({
        itemId: z.uuid(),
        frequency: z.enum(["daily", "weekly", "excluded"]),
        tolerance: z.string().max(32),
        method: z.enum(["standard", "deli", "weight_volume"]).optional(),
        gramsPerLiter: z.string().max(32).optional(),
        tareGrams: z.string().max(32).optional(),
        extraPackQuantity: z.string().max(32).optional(),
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
      const method = change.method ?? item.method;
      if (
        (method === "deli" && item.baseUnit !== "g") ||
        (method === "weight_volume" && item.baseUnit !== "ml")
      )
        throw new AppError(
          "VALIDATION",
          "El método no corresponde a la unidad del insumo.",
          400,
        );
      const gramsPerLiter =
        method === "weight_volume"
          ? change.gramsPerLiter === undefined
            ? item.gramsPerLiter
            : decimal(change.gramsPerLiter, 6, false, true)
          : null;
      const tareGrams =
        method === "weight_volume"
          ? change.tareGrams === undefined
            ? item.tareGrams
            : decimal(change.tareGrams, 6, false)
          : null;
      const extraPackQuantity =
        change.extraPackQuantity === undefined
          ? item.extraPackQuantity
          : change.extraPackQuantity
            ? parseCountQuantity(change.extraPackQuantity, item.baseUnit)
            : null;
      if (extraPackQuantity !== null && Number(extraPackQuantity) <= 0)
        throw new AppError(
          "VALIDATION",
          "El envase adicional debe tener una cantidad positiva.",
          400,
        );
      return {
        itemId: change.itemId,
        frequency: change.frequency,
        method,
        gramsPerLiter,
        tareGrams,
        extraPackQuantity,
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
          method: sql`excluded.method`,
          gramsPerLiter: sql`excluded.grams_per_liter`,
          tareGrams: sql`excluded.tare_grams`,
          extraPackQuantity: sql`excluded.extra_pack_quantity`,
        },
      });
  });
  const today = businessDate(now, actor.timeZone!);
  const opening = await getDailyCount(db, actor, today, "opening");
  return getCountCatalog(db, actor, today, opening ? "closing" : "opening");
}

function precedingDate(date: string) {
  const day = new Date(date + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}
type Reference = { entry: typeof entries.$inferSelect; date: string };
async function previousEntries(
  db: AppDb | Tx,
  actor: Actor,
  date: string,
  phase: CountPhase = "opening",
) {
  const rows = await db
    .selectDistinctOn([entries.itemId], {
      entry: entries,
      date: counts.businessDate,
    })
    .from(entries)
    .innerJoin(counts, eq(entries.countId, counts.id))
    .where(
      and(
        eq(counts.branchId, actor.branchId!),
        phase === "opening"
          ? and(eq(counts.phase, "closing"), lt(counts.businessDate, date))
          : and(eq(counts.phase, "opening"), eq(counts.businessDate, date)),
      ),
    )
    .orderBy(asc(entries.itemId), desc(counts.businessDate));
  return new Map(rows.map((reference) => [reference.entry.itemId, reference]));
}
async function sessionItems(
  db: AppDb | Tx,
  actor: Actor,
  date: string,
  phase: CountPhase,
  all: CountPolicy[],
  references?: Map<string, Reference>,
) {
  if (phase === "opening") return dueItems(db, actor, date, all);
  const opening =
    references ?? (await previousEntries(db, actor, date, "closing"));
  const byItem = new Map(all.map((item) => [item.itemId, item]));
  return Array.from(opening.values(), ({ entry }) => ({
    ...(byItem.get(entry.itemId) ?? defaultCountMethod),
    itemId: entry.itemId,
    name: entry.name,
    baseUnit: entry.baseUnit,
    frequency: byItem.get(entry.itemId)?.frequency ?? "daily",
    tolerance: entry.tolerance,
  })).sort((a, b) => a.name.localeCompare(b.name, "es-AR"));
}
async function movementTotals(db: AppDb | Tx, branchId: string) {
  const movements = await db
    .select({
      itemId: stockMovements.itemId,
      action: stockMovements.action,
      total: sql<string>`sum(${stockMovements.quantity})::text`,
    })
    .from(stockMovements)
    .where(eq(stockMovements.branchId, branchId))
    .groupBy(stockMovements.itemId, stockMovements.action);
  const totals = new Map<string, Record<string, string>>();
  for (const movement of movements) {
    const values = totals.get(movement.itemId) ?? {};
    values[movement.action] = movement.total;
    totals.set(movement.itemId, values);
  }
  return totals;
}
function compareEntries(
  rows: (typeof entries.$inferSelect)[],
  previous: Map<string, Reference>,
) {
  const comparisons = rows.map((row) => {
    const reference = previous.get(row.itemId);
    return compareCount(
      row,
      reference?.entry.baseUnit === row.baseUnit ? reference.entry : undefined,
      reference?.entry.baseUnit === row.baseUnit ? reference.date : null,
    );
  });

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
    .orderBy(desc(counts.businessDate), asc(counts.phase));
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
  let openings = new Map<string, Reference>();
  let date = "";
  return [...headers]
    .reverse()
    .map((header) => {
      if (date !== header.businessDate) {
        date = header.businessDate;
        openings = new Map();
      }
      const rows = grouped.get(header.id) ?? [];
      const review = compareEntries(
        rows,
        header.phase === "opening" ? previous : openings,
      );
      const target = header.phase === "opening" ? openings : previous;
      for (const entry of rows) target.set(entry.itemId, { entry, date });
      return { ...summary(header), comparison: summarizeCountReview(review) };
    })
    .reverse();
}

export async function getDailyCount(
  db: AppDb,
  actor: Actor,
  date: string,
  phase: CountPhase = "opening",
): Promise<CountDetail | null> {
  requireCountAccess(actor);
  const [header] = await db
    .select(summaryFields)
    .from(counts)
    .innerJoin(user, eq(counts.actorId, user.id))
    .where(
      and(
        eq(counts.branchId, actor.branchId!),
        eq(counts.businessDate, date),
        eq(counts.phase, phase),
      ),
    );
  if (!header) return null;
  const publicFields = {
    itemId: entries.itemId,
    name: entries.name,
    baseUnit: entries.baseUnit,
    quantity: entries.quantity,
    measurement: entries.measurement,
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
    previousEntries(db, actor, date, phase),
  ]);
  return {
    summary: summary(header),
    entries: rows.map(({ itemId, name, baseUnit, quantity, measurement }) => ({
      itemId,
      name,
      baseUnit,
      quantity,
      measurement,
    })),
    review: compareEntries(rows, previous),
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
  const yesterday = precedingDate(today);
  const [opening, closing, history, yesterdaySessions] = await Promise.all([
    getDailyCount(db, actor, today, "opening"),
    getDailyCount(db, actor, today, "closing"),
    getCountHistory(db, actor, historyRange),
    db
      .select({ phase: counts.phase })
      .from(counts)
      .where(
        and(
          eq(counts.branchId, actor.branchId!),
          eq(counts.businessDate, yesterday),
        ),
      ),
  ]);
  const phase: CountPhase = opening ? "closing" : "opening";
  const options = await getCountCatalog(db, actor, today, phase);
  return {
    today,
    ...options,
    history,
    historyRange,
    canReview: actor.role === "admin",
    current: closing,
    opening,
    phase,
    previousClosingDate:
      !opening &&
      yesterdaySessions.length === 1 &&
      yesterdaySessions[0].phase === "opening"
        ? yesterday
        : null,
  };
}
export async function getSessionCatalog(
  db: AppDb,
  actor: Actor,
  date: string,
  phase: CountPhase,
  now = new Date(),
) {
  requireCountAccess(actor);
  const today = businessDate(now, actor.timeZone!);
  if (
    date !== today &&
    !(
      phase === "closing" &&
      date === precedingDate(today) &&
      !(await getDailyCount(db, actor, today, "opening"))
    )
  )
    throw new AppError(
      "COUNT_DATE_CHANGED",
      "Esta jornada ya no está disponible.",
      409,
    );
  if (phase === "closing" && !(await getDailyCount(db, actor, date, "opening")))
    throw new AppError(
      "COUNT_OPENING_REQUIRED",
      "Registrá primero la apertura.",
      409,
    );
  return getCountCatalog(db, actor, date, phase);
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
            eq(counts.phase, input.phase),
          ),
        );
      const quantities = new Map(
        input.quantities.map((row) => [row.itemId, row.quantity]),
      );
      const drafts = new Map(
        input.quantities.map((row) => [row.itemId, row.measurement]),
      );
      if (existing?.id === input.requestId && existing.actorId === actor.id) {
        const saved = await tx
          .select({
            itemId: entries.itemId,
            baseUnit: entries.baseUnit,
            quantity: entries.quantity,
            measurement: entries.measurement,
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
                row.quantity &&
              isDeepStrictEqual(
                drafts.get(row.itemId) ?? null,
                row.measurement?.draft ?? null,
              ),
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
          "Ya se registró este control. Consultá el historial.",
          409,
        );
      const today = businessDate(now, actor.timeZone!);
      // A closing after midnight belongs to the preceding opening, only
      // while the new date has not yet been opened.
      const [todayOpening] = await tx
        .select({ id: counts.id })
        .from(counts)
        .where(
          and(
            eq(counts.branchId, branchId),
            eq(counts.businessDate, today),
            eq(counts.phase, "opening"),
          ),
        );
      if (
        input.date !== today &&
        !(
          input.phase === "closing" &&
          input.date === precedingDate(today) &&
          !todayOpening
        )
      )
        throw new AppError(
          "COUNT_DATE_CHANGED",
          "Cambió la fecha. Volvé a abrir la planilla para el día actual.",
          409,
        );
      const scope = await sessionItems(
        tx,
        actor,
        input.date,
        input.phase,
        await catalog(tx, branchId),
      );
      if (input.phase === "closing" && !scope.length)
        throw new AppError(
          "COUNT_OPENING_REQUIRED",
          "Registrá primero la apertura.",
          409,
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
      const presentations = await presentationOptions(tx, scope);
      const normalized = scope.map((item) => {
        try {
          const draft = drafts.get(item.itemId);
          const { method, gramsPerLiter, tareGrams, extraPackQuantity } = item;
          const config = {
            method,
            gramsPerLiter,
            tareGrams,
            extraPackQuantity,
          };
          const packs = countPresentations(
            presentations.get(item.itemId) ?? [],
            config,
          );
          const quantity = parseCountQuantity(
            quantities.get(item.itemId)!,
            item.baseUnit,
          );
          if (
            draft &&
            measuredQuantity(
              { ...config, baseUnit: item.baseUnit, presentations: packs },
              draft,
            ) !== quantity
          )
            throw new AppError(
              "VALIDATION",
              "Las cantidades o la configuración cambiaron. Revisá el conteo.",
              409,
            );
          if (!draft && method !== "standard")
            throw new AppError(
              "VALIDATION",
              "Completá los datos del método de conteo.",
              400,
            );
          return {
            itemId: item.itemId,
            name: item.name,
            baseUnit: item.baseUnit,
            tolerance: item.tolerance,
            quantity,
            measurement: draft ? { draft, config, presentations: packs } : null,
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
          phase: input.phase,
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
      const [totals, costs] = await Promise.all([
        movementTotals(tx, branchId),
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
  return getDailyCount(db, actor, input.date, input.phase);
}
