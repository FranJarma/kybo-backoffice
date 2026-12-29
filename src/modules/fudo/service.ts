import { createHash } from "node:crypto";
import { items, purchasePresentations, suppliers } from "@/db/business-schema";
import { inventoryLots } from "@/db/inventory-schema";
import { lotLocationBalances } from "@/db/stock-schema";
import { businessDate } from "../operations/business-date";
import { availableQuantity } from "../inventory/availability";
import { integer, six } from "../inventory/decimal";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  min,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/lib/access";
import type { AppDb } from "@/db/client";
import { terminalInput } from "./payments";
import {
  fudoReports as reports,
  terminalSettings as terminals,
} from "@/db/fudo-schema";
import { branchProducts } from "@/db/branch-schema";
import { AppError } from "@/lib/errors";
import { expensePeriods, expenseClosures } from "@/db/overhead-schema";
import { summarizeExpenses } from "../overheads/calculation";
import {
  periodBounds,
  summarizePeriod,
  type MonthCost,
  type PeriodRequest,
  type ReportSource,
} from "./period";
import { salesWeek } from "./break-even";
import { requireCostingAdmin } from "../pricing/costing-service";
import {
  mappingInput,
  reportInput,
  summarizeReport,
  type SavedReport,
} from "./report";

const summary = {
  id: reports.id,
  kind: reports.kind,
  from: reports.from,
  to: reports.to,
  units: reports.units,
  amount: reports.amount,
  revision: reports.revision,
};
function asSaved(row: typeof reports.$inferSelect): SavedReport {
  const { id, kind, from, to, units, amount, revision, rows, links } = row;
  return {
    header: { id, kind, from, to, units, amount, revision },
    report: { kind, rows, ...(row.payments ? { payments: row.payments } : {}) },
    links,
  };
}
// Only purchase sizes and usable stock leave the branch. Don't apply the
// interactive inventory list's pagination or expose lot details.
export async function getSupplyInputs(db: AppDb, actor: Actor) {
  const { branchId, timeZone } = await requireCostingAdmin(db, actor);
  const today = businessDate(new Date(), timeZone);
  return db.transaction(
    async (tx) => {
      const catalog = await tx
        .select({ id: items.id, purchasable: items.purchasable })
        .from(items)
        .where(isNull(items.archivedAt));
      const options = await tx
        .select({
          id: purchasePresentations.itemId,
          size: min(purchasePresentations.baseQuantity),
          supplier: suppliers.name,
        })
        .from(purchasePresentations)
        .innerJoin(
          suppliers,
          eq(suppliers.id, purchasePresentations.supplierId),
        )
        .where(
          and(
            isNull(purchasePresentations.archivedAt),
            isNull(suppliers.archivedAt),
          ),
        )
        .groupBy(purchasePresentations.itemId, suppliers.id, suppliers.name);
      const lots = await tx
        .select({ lot: inventoryLots, balance: lotLocationBalances })
        .from(lotLocationBalances)
        .innerJoin(
          inventoryLots,
          eq(inventoryLots.id, lotLocationBalances.lotId),
        )
        .where(eq(lotLocationBalances.branchId, branchId));
      const vendors = new Map<
        string,
        { size: string | null; supplier: string }
      >();
      for (const option of options) {
        const previous = vendors.get(option.id);
        vendors.set(option.id, {
          size:
            previous?.size &&
            (!option.size || integer(previous.size) < integer(option.size))
              ? previous.size
              : option.size,
          supplier: previous ? "Varios proveedores" : option.supplier,
        });
      }
      const stock = new Map<string, bigint>();
      for (const { lot, balance } of lots) {
        const available = availableQuantity(
          {
            ...lot,
            locationBlocked: balance.blocked,
            quantity: integer(balance.quantity),
            reserved: integer(balance.reserved),
          },
          today,
        );
        stock.set(lot.itemId, (stock.get(lot.itemId) ?? 0n) + available);
      }
      return catalog.map((i) => ({
        ...i,
        available: six(stock.get(i.id) ?? 0n),
        size: vendors.get(i.id)?.size ?? null,
        supplier: vendors.get(i.id)?.supplier ?? null,
        today,
      }));
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

const fields = { settings: terminals.settings, revision: terminals.revision };
export async function getTerminal(db: AppDb, actor: Actor) {
  const { branchId } = await requireCostingAdmin(db, actor);
  const [saved] = await db
    .select(fields)
    .from(terminals)
    .where(eq(terminals.branchId, branchId));
  return saved ?? null;
}
export async function saveTerminal(db: AppDb, actor: Actor, raw: unknown) {
  const { branchId } = await requireCostingAdmin(db, actor);
  const { settings, revision } = z
    .object({
      settings: terminalInput,
      revision: z.number().int().min(0).max(2147483646),
    })
    .strict()
    .parse(raw);
  const values = {
    settings,
    updatedBy: actor.id,
    revision: revision + 1,
    updatedAt: new Date(),
  };
  const [saved] =
    revision === 0
      ? await db
          .insert(terminals)
          .values({ ...values, branchId })
          .onConflictDoNothing()
          .returning(fields)
      : await db
          .update(terminals)
          .set(values)
          .where(
            and(
              eq(terminals.branchId, branchId),
              eq(terminals.revision, revision),
            ),
          )
          .returning(fields);
  if (!saved)
    throw new AppError(
      "CONFLICT",
      "Cambió la configuración del posnet. Volvé a abrirla antes de guardar.",
      409,
    );
  return saved;
}

export async function getSalesPeriod(
  db: AppDb,
  actor: Actor,
  request: PeriodRequest,
) {
  const { branchId, timeZone } = await requireCostingAdmin(db, actor);
  const range = periodBounds(businessDate(new Date(), timeZone), request);
  return db.transaction(
    async (tx) => {
      const sources = await tx
        .select({
          kind: reports.kind,
          payments: reports.payments,
          rows: reports.rows,
          links: reports.links,
        })
        .from(reports)
        .where(
          and(
            eq(reports.branchId, branchId),
            lte(reports.from, range.to),
            gte(reports.to, range.from),
          ),
        )
        .orderBy(desc(reports.updatedAt), desc(reports.id));
      const months = await tx
        .select({
          id: expensePeriods.id,
          month: expensePeriods.month,
          status: expensePeriods.status,
          entries: expensePeriods.entries,
        })
        .from(expensePeriods)
        .where(
          and(
            eq(expensePeriods.branchId, branchId),
            gte(expensePeriods.month, range.from.slice(0, 7) + "-01"),
            lte(expensePeriods.month, range.to),
          ),
        );
      const closed = months
        .filter((m) => m.status === "closed")
        .map((m) => m.id);
      const snapshots = closed.length
        ? await tx
            .selectDistinctOn([expenseClosures.periodId], {
              periodId: expenseClosures.periodId,
              entries: expenseClosures.entries,
            })
            .from(expenseClosures)
            .where(inArray(expenseClosures.periodId, closed))
            .orderBy(expenseClosures.periodId, desc(expenseClosures.sequence))
        : [];
      const costs: MonthCost[] = [];
      for (const m of months) {
        const actual = snapshots.find((c) => c.periodId === m.id);
        const entries = actual?.entries ?? m.entries;
        if (!entries.length) continue;
        const totals = summarizeExpenses(entries, null, 0);
        const month = m.month.slice(0, 7);
        if (actual && !totals.actualPending)
          costs.push({ month, amount: totals.actualTotal, source: "actual" });
        else if (!totals.budgetPending)
          costs.push({ month, amount: totals.budgetTotal, source: "budget" });
      }
      const [terminal] = await tx
        .select(fields)
        .from(terminals)
        .where(eq(terminals.branchId, branchId));
      return summarizePeriod(
        range,
        sources as ReportSource[],
        costs,
        terminal?.settings,
      );
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function getSalesWeek(db: AppDb, actor: Actor) {
  const { branchId } = await requireCostingAdmin(db, actor);
  const latest = async (kind: "products" | "sales", end?: string) => {
    const [report] = await db
      .select({ rows: reports.rows, links: reports.links, to: reports.to })
      .from(reports)
      .where(
        and(
          eq(reports.branchId, branchId),
          eq(reports.kind, kind),
          end ? eq(reports.to, end) : undefined,
        ),
      )
      .orderBy(desc(reports.to), desc(reports.updatedAt), desc(reports.id))
      .limit(1);
    return report;
  };
  const products = await latest("products");
  if (!products) return null;
  const sales = await latest("sales", products.to);
  return salesWeek(products.rows, sales?.rows ?? [], products.links);
}
export async function getReports(db: AppDb, actor: Actor, id?: string) {
  const { branchId } = await requireCostingAdmin(db, actor);
  if (id === undefined)
    return db
      .select(summary)
      .from(reports)
      .where(eq(reports.branchId, branchId))
      .orderBy(desc(reports.updatedAt), desc(reports.id));
  const [report] = await db
    .select()
    .from(reports)
    .where(
      and(eq(reports.branchId, branchId), eq(reports.id, z.uuid().parse(id))),
    );
  if (!report)
    throw new AppError(
      "NOT_FOUND",
      "No se encontró el informe de esta sucursal.",
      404,
    );
  return asSaved(report);
}
const input = z
  .object({
    report: reportInput,
    links: mappingInput,
    revision: z.number().int().nonnegative().max(2147483646),
  })
  .strict();
export async function saveReport(db: AppDb, actor: Actor, raw: unknown) {
  const { report, links, revision } = input.parse(raw);
  const { kind, rows } = report;
  const { from, to, units, amount, groups } = summarizeReport(report);
  const names = new Set(groups.map((g) => g.name));
  const ids = [...new Set(links.flatMap((l) => (l.id ? [l.id] : [])))];
  if (
    (kind === "sales" && links.length) ||
    links.some((l) => !names.has(l.name)) ||
    new Set(links.map((l) => l.name)).size !== links.length
  )
    throw new AppError(
      "VALIDATION",
      "Revisá los vínculos entre Fudo y el catálogo.",
      400,
    );
  // Rows have a fixed key order after validation. Row order and Excel styling do not identify a sale.
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([kind, rows.map((r) => JSON.stringify(r)).sort()]))
    .digest("hex");
  return db.transaction(async (tx) => {
    const { branchId } = await requireCostingAdmin(tx, actor);
    const filter = and(
      eq(reports.branchId, branchId),
      eq(reports.fingerprint, fingerprint),
    );
    if (ids.length) {
      const available = await tx
        .select({ id: branchProducts.productId })
        .from(branchProducts)
        .where(
          and(
            eq(branchProducts.branchId, branchId),
            eq(branchProducts.enabled, true),
            inArray(branchProducts.productId, ids),
          ),
        );
      if (available.length !== ids.length)
        throw new AppError(
          "VALIDATION",
          "Hay productos que ya no están activos en la sucursal.",
          400,
        );
    }
    if (!revision) {
      const [created] = await tx
        .insert(reports)
        .values({
          branchId,
          fingerprint,
          kind,
          from,
          to,
          units,
          amount,
          rows,
          payments: report.payments,
          links,
          updatedBy: actor.id,
        })
        .onConflictDoNothing()
        .returning();
      if (created) return { ...asSaved(created), duplicate: false };
      // Enrich an older export in place without changing which export owns a day.
      if (report.payments) {
        const [enriched] = await tx
          .update(reports)
          .set({
            payments: report.payments,
            updatedBy: actor.id,
            revision: sql`${reports.revision} + 1`,
          })
          .where(and(filter, isNull(reports.payments)))
          .returning();
        if (enriched) return { ...asSaved(enriched), duplicate: false };
      }
      const [existing] = await tx.select().from(reports).where(filter);
      return { ...asSaved(existing), duplicate: true };
    }
    const [changed] = await tx
      .update(reports)
      .set({
        links,
        updatedBy: actor.id,
        payments: report.payments,
        updatedAt: kind === "products" ? new Date() : undefined,
        revision: revision + 1,
      })
      .where(and(filter, eq(reports.revision, revision)))
      .returning();
    if (!changed)
      throw new AppError(
        "CONFLICT",
        "El informe cambió. Abrí la última versión antes de guardar.",
        409,
      );
    return { ...asSaved(changed), duplicate: false };
  });
}
