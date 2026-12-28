import { isDeepStrictEqual } from "node:util";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  isNotNull,
  notExists,
  or,
  lt,
  lte,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { user } from "@/db/auth-schema";
import { items } from "@/db/item-schema";
import { branches, locations } from "@/db/branch-schema";
import { readReplenishmentSnapshot } from "@/modules/replenishment/service";
import { purchasePresentations, suppliers } from "@/db/business-schema";
import { nameOrderKeySql } from "@/db/name-order";
import {
  dailyInventoryCounts as counts,
  dailyInventoryEntries as entries,
  dailyInventoryPolicies as policies,
  dailyInventoryAlertReads as alertReads,
  inventoryInitializations,
} from "@/db/daily-inventory-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import { inventoryValuations } from "@/db/stock-schema";
import {
  pendingSaleChecks,
  reconcileSaleChecks,
} from "../inventory/sale-recounts";
import { AppError } from "@/lib/errors";
import { requireCatalogAccess, type Actor } from "@/lib/access";
import { businessDate } from "@/modules/operations/business-date";
import {
  parseCountQuantity,
  draftSchema,
  defaultCountMethod,
  measuredQuantity,
  locationQuantity,
  countLocations,
  countPresentations,
  locationPresentations,
} from "./quantities";
import { cupCode, lidCode } from "./packaging";
import {
  latestOpening,
  notCounted,
  notifyOwner,
  pendingInitial,
  queueInventoryAlerts,
} from "./alerts";
import { recommendedThresholds } from "./thresholds";
import {
  decimal,
  integer,
  safeQuantity,
  six,
} from "@/modules/inventory/decimal";
export { parseCountQuantity } from "./quantities";
import {
  compareCount,
  summarizeCountReview,
  summarizeCountResult,
} from "./comparison";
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
  CountAlerts,
  CountThresholds,
  CountLocationEntry,
  CountReplenishment,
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
            quantity: z.string().max(32).nullable(),
            measurement: draftSchema.optional(),
            locations: z
              .array(
                z
                  .object({
                    locationId: z.uuid(),
                    saleCheck: z
                      .string()
                      .regex(/^[a-f0-9]{64}$/)
                      .optional(),
                    measurement: draftSchema,
                  })
                  .strict(),
              )
              .min(1)
              .max(100)
              .optional(),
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
  const { id, businessDate, phase, actorId, actorName, submittedAt } = row;
  return {
    id,
    businessDate,
    phase,
    actorId,
    actorName,
    submittedAt: submittedAt.toISOString(),
  };
}

async function catalog(
  db: AppDb | Tx,
  branchId: string,
): Promise<CountPolicy[]> {
  const rows = await db
    .select({
      itemId: items.id,
      code: items.code,
      name: items.name,
      baseUnit: items.baseUnit,
      frequency: policies.frequency,
      stationOnly: policies.stationOnly,
      tolerance: policies.tolerance,
      thresholds: policies.thresholds,
      method: policies.method,
      gramsPerLiter: policies.gramsPerLiter,
      tareGrams: policies.tareGrams,
      extraPackQuantity: policies.extraPackQuantity,
      presentationMode: policies.presentationMode,
    })
    .from(items)
    .leftJoin(
      policies,
      and(eq(policies.branchId, branchId), eq(policies.itemId, items.id)),
    )
    .where(and(isNull(items.archivedAt), eq(items.stockTracked, true)))
    .orderBy(nameOrderKeySql(items.name), asc(items.id));
  return rows.map(({ code, ...row }) => ({
    ...row,
    ...(code === cupCode
      ? { packaging500: "cup" as const }
      : code === lidCode
        ? { packaging500: "lid" as const }
        : {}),
    frequency: (row.frequency ?? "daily") as CountFrequency,
    stationOnly: row.stationOnly ?? false,
    method: row.method ?? "standard",
    presentationMode: row.presentationMode ?? "station",
    tolerance: row.tolerance ?? "0.000000",
    thresholds: row.thresholds ?? recommendedThresholds(row.name, row.baseUnit),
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
            isNotNull(entries.quantity),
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

async function activeLocations(db: AppDb | Tx, branchId: string) {
  return db
    .select({ id: locations.id, name: locations.name })
    .from(locations)
    .where(and(eq(locations.branchId, branchId), isNull(locations.archivedAt)))
    .orderBy(nameOrderKeySql(locations.name), locations.id);
}

export async function getCountCatalog(
  db: AppDb,
  actor: Actor,
  date: string,
  phase: CountPhase = "opening",
): Promise<CountCatalog> {
  requireCountAccess(actor);
  const [all, references, branchLocations, checks] = await Promise.all([
    catalog(db, actor.branchId!),
    phase === "closing" || actor.role === "admin"
      ? previousEntries(db, actor, date, phase)
      : Promise.resolve(new Map<string, Reference>()),
    activeLocations(db, actor.branchId!),
    pendingSaleChecks(db, actor.branchId!),
  ]);
  const due = await sessionItems(
    db,
    actor,
    date,
    phase,
    all,
    checks,
    references,
  );
  if (
    due.some(
      (item) =>
        item.stationOnly && !countLocations(item, branchLocations).length,
    )
  )
    throw new AppError(
      "COUNT_SCOPE_CHANGED",
      "Falta una estación de trabajo activa para el conteo.",
      409,
    );
  const [grouped, totals] = await Promise.all([
    presentationOptions(db, due),
    actor.role === "admin" && references.size
      ? movementTotals(db, actor.branchId!)
      : Promise.resolve(new Map<string, Record<string, string>>()),
  ]);
  return {
    locations: branchLocations,
    items: due.map(
      ({
        itemId,
        packaging500,
        name,
        baseUnit,
        frequency,
        stationOnly,
        method,
        gramsPerLiter,
        tareGrams,
        extraPackQuantity,
        presentationMode,
      }) => {
        const reference = references.get(itemId);
        const valid =
          reference?.entry.baseUnit === baseUnit &&
          sameCountScope(reference.entry, !!stationOnly)
            ? reference
            : undefined;
        return {
          itemId,
          packaging500,
          name,
          baseUnit,
          frequency,
          stationOnly,
          method,
          gramsPerLiter,
          tareGrams,
          extraPackQuantity,
          presentationMode,
          ...(checks.some((c) => c.itemId === itemId)
            ? {
                saleChecks: Object.fromEntries(
                  checks
                    .filter((c) => c.itemId === itemId)
                    .map((c) => [c.locationId, c.version]),
                ),
              }
            : {}),
          presentations: countPresentations(grouped.get(itemId) ?? [], {
            method,
            gramsPerLiter,
            tareGrams,
            extraPackQuantity,
            presentationMode,
          }),
          ...(actor.role === "admin"
            ? {
                expectedQuantity: compareCount(
                  {
                    itemId,
                    quantity: "0.000000",
                    unitCost: null,
                    movementTotals: scopedTotals(
                      totals,
                      itemId,
                      stationOnly
                        ? countLocations({ stationOnly }, branchLocations)
                        : undefined,
                    ),
                  },
                  valid?.entry,
                  valid?.date,
                ).expectedQuantity,
                referenceDate: valid?.date ?? null,
                expectedByLocation: Object.fromEntries(
                  countLocations({ stationOnly }, branchLocations).map(
                    (location) => [
                      location.id,
                      compareCount(
                        {
                          itemId,
                          quantity: "0.000000",
                          unitCost: null,
                          movementTotals:
                            totals.get(itemId + ":" + location.id) ?? {},
                        },
                        valid?.entry.locationCounts?.find(
                          (entry) => entry.locationId === location.id,
                        ),
                      ).expectedQuantity,
                    ],
                  ),
                ),
              }
            : {}),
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
        stationOnly: z.boolean().optional(),
        tolerance: z.string().max(32),
        normalPercent: z.string().max(32).optional(),
        criticalPercent: z.string().max(32).optional(),
        criticalQuantity: z.string().max(32).optional(),
        method: z
          .enum(["standard", "deli", "weight_volume", "volume_fraction"])
          .optional(),
        gramsPerLiter: z.string().max(32).optional(),
        tareGrams: z.string().max(32).optional(),
        extraPackQuantity: z.string().max(32).optional(),
        presentationMode: z
          .enum(["station", "both", "loose_station", "groups_station"])
          .optional(),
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
    if (
      changes.some((change) => change.stationOnly) &&
      !countLocations(
        { stationOnly: true },
        await activeLocations(tx, actor.branchId!),
      ).length
    )
      throw new AppError(
        "VALIDATION",
        "Activá una estación de trabajo antes de limitar el conteo.",
        400,
      );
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
        (method === "weight_volume" && item.baseUnit !== "ml") ||
        (method === "volume_fraction" && !["g", "ml"].includes(item.baseUnit))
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
      if (method === "volume_fraction" && extraPackQuantity === null)
        throw new AppError(
          "VALIDATION",
          `Indicá la capacidad del envase de ${item.name}.`,
          400,
        );
      const thresholds: CountThresholds = {
        normalPercent:
          change.normalPercent === undefined
            ? item.thresholds.normalPercent
            : decimal(change.normalPercent, 6)!,
        criticalPercent:
          change.criticalPercent === undefined
            ? item.thresholds.criticalPercent
            : decimal(change.criticalPercent, 6)!,
        criticalQuantity:
          change.criticalQuantity === undefined
            ? item.thresholds.criticalQuantity
            : change.criticalQuantity
              ? parseCountQuantity(change.criticalQuantity, item.baseUnit)
              : null,
      };
      if (
        Number(thresholds.normalPercent) < 0 ||
        Number(thresholds.criticalPercent) < Number(thresholds.normalPercent) ||
        Number(thresholds.criticalPercent) > 100 ||
        (thresholds.criticalQuantity !== null &&
          Number(thresholds.criticalQuantity) <= 0)
      )
        throw new AppError(
          "VALIDATION",
          `Revisá los límites de ${item.name}. Los porcentajes deben estar entre 0 y 100 y el límite absoluto debe ser positivo.`,
          400,
        );
      return {
        thresholds,
        itemId: change.itemId,
        frequency: change.frequency,
        stationOnly: change.stationOnly ?? item.stationOnly ?? false,
        method,
        gramsPerLiter,
        tareGrams,
        extraPackQuantity,
        presentationMode:
          change.presentationMode ?? item.presentationMode ?? "station",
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
          stationOnly: sql`excluded.station_only`,
          tolerance: sql`excluded.tolerance`,
          thresholds: sql`excluded.thresholds`,
          method: sql`excluded.method`,
          gramsPerLiter: sql`excluded.grams_per_liter`,
          tareGrams: sql`excluded.tare_grams`,
          extraPackQuantity: sql`excluded.extra_pack_quantity`,
          presentationMode: sql`excluded.presentation_mode`,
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
          ? and(
              lt(counts.businessDate, date),
              or(eq(counts.phase, "closing"), eq(entries.frequency, "weekly")),
            )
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
  checks: Awaited<ReturnType<typeof pendingSaleChecks>>,
  references?: Map<string, Reference>,
) {
  const includeChecks = (scheduled: CountPolicy[]) => {
    if (!checks.length) return scheduled;
    const ids = new Set(scheduled.map((row) => row.itemId));
    const pending = new Set(checks.map((row) => row.itemId));
    // A one-off check must not modify the regular schedule for this item.
    return [
      ...scheduled,
      ...all
        .filter((row) => pending.has(row.itemId) && !ids.has(row.itemId))
        .map((row) => ({ ...row, frequency: "weekly" as const })),
    ].sort((a, b) => a.name.localeCompare(b.name, "es-AR"));
  };
  if (phase === "opening")
    return includeChecks(await dueItems(db, actor, date, all));
  const opening =
    references ?? (await previousEntries(db, actor, date, "closing"));
  if (!opening.size) return [];
  const byItem = new Map(all.map((item) => [item.itemId, item]));
  // The opening snapshots the schedule. Weekly items are counted just once.
  return includeChecks(
    Array.from(opening.values())
      .filter(({ entry }) => entry.frequency === "daily")
      .map(({ entry }) => ({
        ...(byItem.get(entry.itemId) ?? defaultCountMethod),
        packaging500: byItem.get(entry.itemId)?.packaging500,
        itemId: entry.itemId,
        name: entry.name,
        baseUnit: entry.baseUnit,
        frequency: entry.frequency,
        stationOnly:
          entry.locationCounts?.[0]?.measurement?.config.stationOnly ?? false,
        tolerance: entry.tolerance,
        thresholds:
          entry.thresholds ??
          byItem.get(entry.itemId)?.thresholds ??
          recommendedThresholds(entry.name, entry.baseUnit),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "es-AR")),
  );
}
export async function movementTotals(db: AppDb | Tx, branchId: string) {
  const actual = db
    .select({
      itemId: stockMovements.itemId,
      locationId: stockMovements.locationId,
      action: stockMovements.action,
      total: sql<string>`sum(${stockMovements.quantity})::text`,
    })
    .from(stockMovements)
    .where(eq(stockMovements.branchId, branchId))
    .groupBy(
      stockMovements.itemId,
      stockMovements.locationId,
      stockMovements.action,
    );
  // Legacy drinks consume the cup-and-lid kit. Estimate only for comparison,
  // never post stock or add a second lid to a sale that already consumed one.
  const lids = alias(items, "lids");
  const booked = alias(stockMovements, "booked");
  const estimates = db
    .select({
      itemId: lids.id,
      locationId: stockMovements.locationId,
      action: sql<string>`'estimated_lids'`,
      total: sql<string>`sum(${stockMovements.quantity})::text`,
    })
    .from(stockMovements)
    .innerJoin(items, eq(items.id, stockMovements.itemId))
    .innerJoin(lids, and(eq(lids.code, lidCode), isNull(lids.archivedAt)))
    .where(
      and(
        eq(stockMovements.branchId, branchId),
        eq(items.code, cupCode),
        inArray(stockMovements.action, [
          "sale_consume",
          "direct_dispatch",
          "return",
        ]),
        notExists(
          db
            .select({ id: booked.id })
            .from(booked)
            .where(
              and(
                eq(booked.branchId, stockMovements.branchId),
                eq(booked.documentId, stockMovements.documentId),
                eq(booked.itemId, lids.id),
                inArray(booked.action, [
                  "sale_consume",
                  "direct_dispatch",
                  "return",
                ]),
              ),
            ),
        ),
      ),
    )
    .groupBy(lids.id, stockMovements.locationId);
  const movements = await actual.unionAll(estimates);
  const totals = new Map<string, Record<string, string>>();
  for (const movement of movements) {
    const values = totals.get(movement.itemId) ?? {};
    values[movement.action] = six(
      integer(values[movement.action] ?? "0.000000") + integer(movement.total),
    );
    totals.set(movement.itemId, values);
    const key = movement.itemId + ":" + movement.locationId;
    const local = totals.get(key) ?? {};
    local[movement.action] = movement.total;
    totals.set(key, local);
  }
  return totals;
}
// Transfers between the depot and the station affect station counts only.
function scopedTotals(
  totals: Map<string, Record<string, string>>,
  itemId: string,
  places?: { id: string }[],
) {
  if (!places) return totals.get(itemId) ?? {};
  const result: Record<string, string> = {};
  for (const place of places) {
    const local = totals.get(itemId + ":" + place.id) ?? {};
    for (const [key, value] of Object.entries(local))
      result[key] = six(integer(result[key] ?? "0.000000") + integer(value));
  }
  return result;
}
function sameCountScope(
  row: typeof entries.$inferSelect,
  stationOnly: boolean,
) {
  return (
    !!row.locationCounts?.[0]?.measurement?.config.stationOnly === stationOnly
  );
}
function compareEntries(
  rows: (typeof entries.$inferSelect)[],
  previous: Map<string, Reference>,
  phase: CountPhase,
) {
  const comparisons = rows.map((row) => {
    const old = previous.get(row.itemId);
    const reference =
      old &&
      sameCountScope(
        old.entry,
        !!row.locationCounts?.[0]?.measurement?.config.stationOnly,
      )
        ? old
        : undefined;
    return compareCount(
      row,
      reference?.entry.baseUnit === row.baseUnit ? reference.entry : undefined,
      reference?.entry.baseUnit === row.baseUnit ? reference.date : null,
      phase,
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
    .select({ ...summaryFields, result: counts.result })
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
  if (
    !headers.length ||
    (actor.role !== "admin" &&
      headers.every((header) => header.result !== null))
  )
    return headers.map((header) => ({
      ...summary(header),
      result: header.result,
      comparison: null,
    }));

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
        header.phase,
      );
      for (const entry of rows) {
        const target =
          header.phase === "closing" || entry.frequency === "weekly"
            ? previous
            : openings;
        target.set(entry.itemId, { entry, date });
      }
      return {
        ...summary(header),
        result: header.result ?? summarizeCountResult(review),
        comparison:
          actor.role === "admin" ? summarizeCountReview(review) : null,
      };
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
    .select({
      ...summaryFields,
      result: counts.result,
      replenishment: counts.replenishment,
      ...(actor.role === "admin" && phase === "opening"
        ? {
            initializedBy: sql<
              string | null
            >`(SELECT count_id FROM ${inventoryInitializations} WHERE branch_id = ${counts.branchId})`,
            latest: latestOpening,
          }
        : {}),
    })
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
  // A manager receives only the saved header/result, not past item quantities
  // which would reveal the opening reference even during a blind count.
  if (actor.role !== "admin" && header.result !== null)
    return {
      summary: summary(header),
      result: header.result,
      replenishment: header.replenishment,
      entries: [],
      review: null,
    };
  const [rows, previous] = await Promise.all([
    db
      .select()
      .from(entries)
      .where(eq(entries.countId, header.id))
      .orderBy(nameOrderKeySql(entries.name), asc(entries.itemId)),
    previousEntries(db, actor, date, phase),
  ]);
  const review = compareEntries(rows, previous, phase);
  return {
    summary: summary(header),
    result: header.result ?? summarizeCountResult(review),
    replenishment: header.replenishment,
    entries:
      actor.role === "admin"
        ? rows.map(
            ({
              itemId,
              name,
              baseUnit,
              quantity,
              measurement,
              locationCounts,
            }) => ({
              itemId,
              name,
              baseUnit,
              quantity,
              measurement,
              locationCounts,
            }),
          )
        : [],
    review: actor.role === "admin" ? review : null,
    ...(actor.role === "admin" &&
    phase === "opening" &&
    header.initializedBy === header.id
      ? { initialStock: "approved" as const }
      : actor.role === "admin" && header.latest && !header.initializedBy
        ? { initialStock: "pending" as const }
        : {}),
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
      await tx
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.id, branchId))
        .for("share");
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
            locationCounts: entries.locationCounts,
          })
          .from(entries)
          .where(eq(entries.countId, existing.id));
        if (
          saved.length === quantities.size &&
          quantities.size === input.quantities.length &&
          saved.every(
            (row) =>
              quantities.has(row.itemId) &&
              (quantities.get(row.itemId) === null
                ? row.quantity === null
                : parseCountQuantity(
                    quantities.get(row.itemId)!,
                    row.baseUnit,
                  ) === row.quantity) &&
              isDeepStrictEqual(
                drafts.get(row.itemId) ?? null,
                row.measurement?.draft ?? null,
              ) &&
              isDeepStrictEqual(
                input.quantities
                  .find((entry) => entry.itemId === row.itemId)
                  ?.locations?.map((location) => ({
                    locationId: location.locationId,
                    measurement: location.measurement,
                  }))
                  .sort((a, b) => a.locationId.localeCompare(b.locationId)) ??
                  null,
                row.locationCounts
                  ?.filter((location) => location.measurement !== null)
                  .map((location) => ({
                    locationId: location.locationId,
                    measurement: location.measurement!.draft,
                  }))
                  .sort((a, b) => a.locationId.localeCompare(b.locationId)) ??
                  null,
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
      const checks = await pendingSaleChecks(tx, branchId);
      const scope = await sessionItems(
        tx,
        actor,
        input.date,
        input.phase,
        await catalog(tx, branchId),
        checks,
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
      const [presentations, branchLocations] = await Promise.all([
        presentationOptions(tx, scope),
        activeLocations(tx, branchId),
      ]);
      const submittedByItem = new Map(
        input.quantities.map((row) => [row.itemId, row]),
      );
      if (!branchLocations.length)
        throw new AppError(
          "COUNT_SCOPE_CHANGED",
          "No hay ubicaciones activas para contar.",
          409,
        );
      const normalized = scope.map((item) => {
        try {
          const draft = drafts.get(item.itemId);
          const required = countLocations(item, branchLocations);
          const {
            method,
            gramsPerLiter,
            tareGrams,
            extraPackQuantity,
            presentationMode,
          } = item;
          const config = {
            stationOnly: item.stationOnly ?? false,
            method,
            gramsPerLiter,
            tareGrams,
            extraPackQuantity,
            presentationMode,
          };
          const packs = countPresentations(
            presentations.get(item.itemId) ?? [],
            config,
          );
          const submitted = submittedByItem.get(item.itemId)!;
          const quantity =
            submitted.quantity === null
              ? null
              : parseCountQuantity(submitted.quantity, item.baseUnit);
          if (quantity === null && !submitted.locations)
            throw new AppError(
              "VALIDATION",
              "Falta la cantidad por ubicación.",
              400,
            );
          const measureConfig = {
            ...config,
            baseUnit: item.baseUnit,
            presentations: packs,
          };
          let locationCounts: CountLocationEntry[] | null = null;
          if (submitted.locations) {
            const byLocation = new Map(
              submitted.locations.map((location) => [
                location.locationId,
                location.measurement,
              ]),
            );
            if (
              draft ||
              byLocation.size !== submitted.locations.length ||
              !required.length ||
              byLocation.size !== required.length ||
              required.some((location) => !byLocation.has(location.id))
            )
              throw new AppError(
                "COUNT_SCOPE_CHANGED",
                "Completá todas las ubicaciones activas. Actualizá el control si cambiaron.",
                409,
              );
            locationCounts = required.map((location) => {
              const localDraft = byLocation.get(location.id)!;
              const localPacks = locationPresentations(
                packs,
                config,
                location.name,
              );
              return {
                locationId: location.id,
                locationName: location.name,
                quantity: locationQuantity(
                  { ...measureConfig, presentations: localPacks },
                  localDraft,
                  location.name,
                ),
                measurement: {
                  draft: localDraft,
                  config,
                  presentations: localPacks,
                },
                movementTotals: {},
              };
            });
            const computed = locationCounts.some(
              (location) => location.quantity === null,
            )
              ? null
              : safeQuantity(
                  locationCounts.reduce(
                    (sum, location) => sum + integer(location.quantity!),
                    0n,
                  ),
                );
            if (computed !== quantity)
              throw new AppError(
                "VALIDATION",
                "El total no coincide con las cantidades por ubicación.",
                409,
              );
          } else if (branchLocations.length !== 1 || required.length !== 1) {
            throw new AppError(
              "COUNT_SCOPE_CHANGED",
              "Registrá el stock de cada ubicación.",
              409,
            );
          }
          if (
            draft &&
            measuredQuantity(
              {
                ...config,
                baseUnit: item.baseUnit,
                presentations: locationPresentations(
                  packs,
                  config,
                  branchLocations[0].name,
                ),
              },
              draft,
              branchLocations[0].name,
            ) !== quantity
          )
            throw new AppError(
              "VALIDATION",
              "Las cantidades o la configuración cambiaron. Revisá el conteo.",
              409,
            );
          if (!draft && !locationCounts && method !== "standard")
            throw new AppError(
              "VALIDATION",
              "Completá los datos del método de conteo.",
              400,
            );
          return {
            itemId: item.itemId,
            name: item.name,
            baseUnit: item.baseUnit,
            frequency:
              item.frequency === "weekly"
                ? ("weekly" as const)
                : ("daily" as const),
            tolerance: item.tolerance,
            thresholds: item.thresholds,
            quantity,
            measurement: draft ? { draft, config, presentations: packs } : null,
            locationCounts,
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
      if (!normalized.some((item) => item.quantity !== null))
        throw new AppError(
          "VALIDATION",
          "Completá el conteo de al menos un insumo.",
          400,
        );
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
      const reconciled = await reconcileSaleChecks(
        tx,
        actor,
        inserted.id,
        today,
        checks,
        normalized,
        new Map(
          input.quantities.flatMap((row) =>
            (row.locations ?? []).map(
              (loc) =>
                [row.itemId + ":" + loc.locationId, loc.saleCheck] as const,
            ),
          ),
        ),
      );
      // Snapshot AFTER posting the confirmed differences to avoid double adjustments.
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
      const recorded = normalized.map((item) => ({
        ...item,
        countId: inserted.id,
        movementTotals: scopedTotals(
          totals,
          item.itemId,
          item.locationCounts?.[0]?.measurement?.config.stationOnly
            ? item.locationCounts.map((l) => ({ id: l.locationId }))
            : undefined,
        ),
        locationCounts:
          item.locationCounts?.map((location) => ({
            ...location,
            movementTotals:
              totals.get(item.itemId + ":" + location.locationId) ?? {},
          })) ?? null,
        unitCost: costByItem.get(item.itemId) ?? null,
      }));
      await tx.insert(entries).values(recorded);
      const references = await previousEntries(
        tx,
        actor,
        input.date,
        input.phase,
      );
      const review = compareEntries(recorded, references, input.phase);
      const result = summarizeCountResult(review);
      if (reconciled) result.saleChecks = reconciled;
      const skipped = recorded.filter((item) => item.quantity === null).length;
      if (skipped) result.notCountedCount = skipped;
      const names = new Map(recorded.map((row) => [row.itemId, row.name]));
      const criticalItems = review.rows
        .filter((row) => row.severity === "critical")
        .map((row) => ({
          name: names.get(row.itemId)!,
          deviationPercent: row.deviationPercent,
        }));
      // Replenishment suggestions are independent from the sale recounts.
      const physical = new Map(
        recorded.flatMap((item) =>
          item.locationCounts && item.quantity !== null
            ? [
                [
                  item.itemId,
                  new Map(
                    item.locationCounts.map((location) => [
                      location.locationId,
                      location.quantity!,
                    ]),
                  ),
                ] as const,
              ]
            : [],
        ),
      );
      const depot = branchLocations.find((location) =>
        ["Depósito", "Depósito principal"].includes(location.name),
      );
      const depotMeasurements = new Map(
        recorded.flatMap((item) => {
          const measurement = item.locationCounts?.find(
            (location) => location.locationId === depot?.id,
          )?.measurement;
          return measurement ? [[item.itemId, measurement] as const] : [];
        }),
      );
      const replenishment: CountReplenishment[] = physical.size
        ? (
            await readReplenishmentSnapshot(
              tx,
              {
                actorId: actor.id,
                branchId,
                role: actor.role,
                timeZone: actor.timeZone!,
              },
              now,
              physical,
              depot?.id,
              depotMeasurements,
            )
          ).alerts.map((alert) => ({
            itemId: alert.itemId,
            itemName: alert.itemName,
            baseUnit: alert.baseUnit,
            locationName: alert.locationName,
            kind: alert.kind,
            reviewSource: alert.unverifiedSourceStock,
            completePackUnavailable: alert.completePackUnavailable,
            transferPackQuantity: alert.sources.find(
              (source) => source.transferPackQuantity,
            )?.transferPackQuantity,
            quantity: alert.suggestedQuantity,
            sources: alert.sources.map((source) => source.locationName),
            remainingQuantity: six(
              (() => {
                const remaining =
                  integer(alert.targetQuantity) -
                  integer(alert.availableQuantity) -
                  integer(alert.suggestedQuantity);
                return remaining > 0n ? remaining : 0n;
              })(),
            ),
          }))
        : [];
      await tx
        .update(counts)
        .set({
          result,
          replenishment,
          criticalItems: criticalItems.length ? criticalItems : null,
        })
        .where(eq(counts.id, inserted.id));
      await queueInventoryAlerts(tx, inserted.id);
    },
    { isolationLevel: "repeatable read" },
  );
  return getDailyCount(db, actor, input.date, input.phase);
}

function requireAlertAccess(actor: Actor) {
  requireCountAccess(actor);
  if (actor.role !== "admin")
    throw new AppError(
      "FORBIDDEN",
      "Solo los administradores pueden consultar alertas.",
      403,
    );
}
export async function getCountAlerts(
  db: AppDb,
  actor: Actor,
): Promise<CountAlerts> {
  requireAlertAccess(actor);
  const rows = await db
    .select({
      ...summaryFields,
      criticalItems: counts.criticalItems,
      pendingInitial,
      notCounted,
      total: sql<number>`count(*) over()::int`,
    })
    .from(counts)
    .innerJoin(user, eq(counts.actorId, user.id))
    .leftJoin(
      alertReads,
      and(eq(alertReads.countId, counts.id), eq(alertReads.userId, actor.id)),
    )
    .where(
      and(
        eq(counts.branchId, actor.branchId!),
        notifyOwner,
        isNull(alertReads.countId),
      ),
    )
    .orderBy(desc(counts.submittedAt))
    .limit(20);
  return {
    total: rows[0]?.total ?? 0,
    alerts: rows.map((row) => ({
      ...summary(row),
      criticalItems: row.criticalItems ?? [],
      pendingInitial: row.pendingInitial,
      notCounted: row.notCounted,
    })),
  };
}
export async function readCountAlert(
  db: AppDb,
  actor: Actor,
  countId: string,
  now = new Date(),
) {
  requireAlertAccess(actor);
  const [row] = await db
    .select({ id: counts.id })
    .from(counts)
    .where(
      and(
        eq(counts.id, countId),
        eq(counts.branchId, actor.branchId!),
        notifyOwner,
      ),
    );
  if (!row) throw new AppError("NOT_FOUND", "No encontramos esta alerta.", 404);
  await db
    .insert(alertReads)
    .values({ countId, userId: actor.id, readAt: now })
    .onConflictDoNothing();
  return getCountAlerts(db, actor);
}
