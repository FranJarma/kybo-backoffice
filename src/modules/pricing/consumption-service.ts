import {
  and,
  between,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { AppDb } from "@/db/client";
import { items } from "@/db/business-schema";
import {
  dailyInventoryCounts as counts,
  dailyInventoryEntries as entries,
  dailyInventoryPolicies as policies,
} from "@/db/daily-inventory-schema";
import { fudoReports as reports } from "@/db/fudo-schema";
import type { Actor } from "@/lib/access";
import { businessDate } from "@/modules/operations/business-date";
import { requireCostingAdmin } from "./costing-service";
import {
  countIntervals,
  measureCounts,
  reportDays,
  shiftDay,
  type ConsumptionInput,
} from "./consumption-control";
import { checkRange, invoiceHistory } from "./invoice-service";

export async function readConsumption(
  db: AppDb,
  actor: Actor,
  from = "",
  to = "",
): Promise<ConsumptionInput> {
  const { branchId, timeZone } = await requireCostingAdmin(db, actor);
  const today = businessDate(new Date(), timeZone);
  if (from || to) checkRange(from, to);
  const range = from ? { from, to } : undefined;
  const previous = from ? shiftDay(from, -1) : shiftDay(today, -365);
  const after = shiftDay(to || today, 1);
  // A boundary can have both the previous close and the following opening.
  // Four records suffice to find the two most recent distinct boundaries.
  const ranked = db
    .select({
      id: entries.itemId,
      day: counts.businessDate,
      phase: counts.phase,
      unit: entries.baseUnit,
      qty: entries.quantity,
      thresholds: entries.thresholds,
      movements: entries.movementTotals,
      station:
        sql<boolean>`coalesce((${entries.locationCounts}->0->'measurement'->'config'->>'stationOnly')::boolean,false)`.as(
          "station",
        ),
      index:
        sql<number>`row_number() over(partition by ${entries.itemId} order by ${counts.businessDate} desc, ${counts.phase} asc)`.as(
          "rank",
        ),
    })
    .from(counts)
    .innerJoin(entries, eq(entries.countId, counts.id))
    .where(
      and(
        eq(counts.branchId, branchId),
        lte(counts.businessDate, today),
        range
          ? inArray(counts.businessDate, [previous, from, to, after])
          : between(counts.businessDate, previous, today),
      ),
    )
    .as("ranked");
  const [tracked, readings, latest] = await Promise.all([
    db
      .select({ id: items.id })
      .from(items)
      .leftJoin(
        policies,
        and(eq(policies.branchId, branchId), eq(policies.itemId, items.id)),
      )
      .where(
        and(
          isNull(items.archivedAt),
          eq(items.stockTracked, true),
          or(isNull(policies.frequency), ne(policies.frequency, "excluded")),
        ),
      ),
    db
      .select()
      .from(ranked)
      .where(range ? undefined : lte(ranked.index, 4)),
    db
      .select({ to: reports.to })
      .from(reports)
      .where(and(eq(reports.branchId, branchId), eq(reports.kind, "products")))
      .orderBy(desc(reports.to))
      .limit(1),
  ]);
  const catalog = tracked.map((row) => row.id);
  const allowed = new Set(catalog);
  const intervals = countIntervals(
    readings.filter((r) => allowed.has(r.id)),
    range,
  );
  const windows = intervals.filter((w) => w.to && w.first && w.last);
  const start = windows.map((x) => x.from).sort()[0],
    end = windows
      .map((x) => x.to!)
      .sort()
      .at(-1);
  const [invoices, exports] =
    start && end
      ? await Promise.all([
          invoiceHistory(db, actor, start, end),
          db
            .select({
              from: reports.from,
              to: reports.to,
              rows: reports.rows,
              links: reports.links,
            })
            .from(reports)
            .where(
              and(
                eq(reports.kind, "products"),
                eq(reports.branchId, branchId),
                lte(reports.from, end),
                gte(reports.to, start),
              ),
            )
            .orderBy(desc(reports.updatedAt), desc(reports.id)),
        ])
      : [[], []];
  return {
    today,
    catalog,
    latestReport: latest[0]?.to ?? null,
    measurements: measureCounts(intervals, invoices),
    days: start && end ? reportDays(exports, start, end) : [],
  };
}
