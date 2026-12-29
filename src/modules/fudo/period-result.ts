import { cents, integer, roundedDivision } from "../inventory/decimal";
import type { SalesPeriod } from "./period";
import type { HistoricalCost } from "./report";

type Mix = {
  id: string;
  name?: string;
  units: number;
  amount: number;
  history?: HistoricalCost;
};
type Cost = { id: string; cost: string | null; vatRate: string | null };
type Settings = {
  budget: string | null;
  iibb: string | null;
  fee: string | null;
  paymentFee?: string;
  includeEmptyDays?: boolean;
  estimateMissing?: boolean;
  vatOverride?: string;
};

export function fixedExpenses(
  period: SalesPeriod,
  { budget, includeEmptyDays }: Pick<Settings, "budget" | "includeEmptyDays">,
) {
  const months = new Map<string, number>();
  for (const day of period.productDates) {
    const month = day.slice(0, 7);
    months.set(month, (months.get(month) ?? 0) + 1);
  }
  if (includeEmptyDays) {
    months.clear();
    for (
      let day = Date.parse(period.from);
      day <= Date.parse(period.to);
      day += 86400000
    ) {
      const month = new Date(day).toISOString().slice(0, 7);
      months.set(month, (months.get(month) ?? 0) + 1);
    }
  }
  const parts = [...months].map(([month, days]) => {
    const stored = period.costs.find((m) => m.month === month);
    const total = stored?.amount ?? budget;
    const length = new Date(month + "-01T00:00:00Z");
    length.setUTCMonth(length.getUTCMonth() + 1, 0);
    const calendar = length.getUTCDate();
    return {
      month,
      days,
      calendar,
      total,
      source: stored?.source ?? "estimate",
      amount:
        total === null
          ? null
          : cents(
              roundedDivision(integer(total) * BigInt(days), BigInt(calendar)),
            ),
    };
  });
  const amount =
    parts.length && parts.every((m) => m.amount !== null)
      ? cents(parts.reduce((s, m) => s + integer(m.amount!), 0n))
      : null;
  return { amount, parts };
}

// The historical price comes from each Fudo product line. Never multiply
// a contemporary list price by past quantities to reconstruct receipts.
export function periodResult(
  period: SalesPeriod,
  groups: Mix[],
  quotes: Cost[],
  settings: Settings,
) {
  const fixed = fixedExpenses(period, settings);
  const byId = new Map(quotes.map((q) => [q.id, q]));
  const scale = 10000n;
  const historical: (Mix & { history: HistoricalCost })[] = [];
  const unresolved: (Mix & { reason: string })[] = [];
  let covered = 0,
    gross = 0n,
    netPrecise = 0n,
    costPrecise = 0n;
  for (const g of groups) {
    const q = g.history ?? byId.get(g.id);
    const vat = settings.vatOverride ?? q?.vatRate;
    if (!q || q.cost === null || vat == null) {
      unresolved.push({
        ...g,
        reason: !q
          ? "Sin vínculo en este canal"
          : q.cost === null
            ? "Sin costo"
            : "IVA pendiente",
      });
      continue;
    }
    if (g.history) historical.push({ ...g, history: g.history });
    const amount = BigInt(g.amount);
    gross += amount;
    netPrecise += roundedDivision(amount * scale * scale, scale + integer(vat));
    costPrecise += integer(q.cost) * BigInt(g.units);
    covered += g.units;
  }
  const missing = period.units - covered;
  const extrapolated = !!settings.estimateMissing && missing > 0 && gross > 0n;
  const total = integer(period.gross);
  const summary = {
    historical,
    unresolved,
    fixed,
    covered,
    missing,
    extrapolated,
    knownGross: cents(gross),
  };
  if (!covered || settings.fee === null || settings.iibb === null)
    return { ...summary, figures: null };
  // An optional extrapolation uses only the uncosted revenue share.
  const factor = extrapolated ? total : 1n;
  const divisor = extrapolated ? gross : 1n;
  const sales = extrapolated ? total : gross;
  const net = roundedDivision(netPrecise * factor, divisor * scale);
  const supplies = roundedDivision(costPrecise * factor, divisor * scale);
  // The payment sheet is in pesos collected. Do not multiply it by the
  // product revenue a second time. Prorate only for a partial cost basis.
  const commission =
    settings.paymentFee !== undefined && total > 0n
      ? roundedDivision(sales * integer(settings.paymentFee), total)
      : roundedDivision(sales * integer(settings.fee), scale);
  const iibb = roundedDivision(
    netPrecise * factor * integer(settings.iibb),
    divisor * scale * scale,
  );
  const contribution = net - supplies - commission - iibb;
  const profit =
    (!missing || extrapolated) && fixed.amount !== null
      ? contribution - integer(fixed.amount)
      : null;
  const margin =
    profit === null || !net
      ? null
      : cents(
          (profit < 0n ? -1n : 1n) *
            roundedDivision((profit < 0n ? -profit : profit) * scale, net),
        );
  return {
    ...summary,
    figures: {
      sales: cents(sales),
      net: cents(net),
      vat: cents(sales - net),
      supplies: cents(supplies),
      commission: cents(commission),
      iibb: cents(iibb),
      contribution: cents(contribution),
      profit: profit === null ? null : cents(profit),
      margin,
    },
  };
}
