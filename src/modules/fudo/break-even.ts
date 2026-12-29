import { cents, integer, roundedDivision } from "@/modules/inventory/decimal";

import {
  summarizeReport,
  type Report,
  type Mapping,
  type HistoricalCost,
} from "./report";

type SalesGroup = {
  id: string;
  units: number;
  amount: number;
  history?: HistoricalCost;
};
const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;
type Quote = { id: string; cost: string | null; vatRate: string | null };

// Keep the receipt total separate from item sales, even for the same dates.
export function compareReceipts(
  report: { amount: number; units: number; days: number },
  count: number,
  receipts: string,
  target: string | null,
) {
  if (!Number.isSafeInteger(count) || count < 1 || !report.days) return null;
  const total = integer(receipts);
  if (total <= 0n) return null;
  const tickets = BigInt(count);
  function percentage(value: bigint) {
    const rounded = roundedDivision(
      (value < 0n ? -value : value) * 10000n,
      total,
    );
    return cents(value < 0n ? -rounded : rounded);
  }
  return {
    average: cents(roundedDivision(total, tickets)),
    perDay: cents(roundedDivision(tickets * 100n, BigInt(report.days))),
    perTicket: cents(roundedDivision(BigInt(report.units) * 100n, tickets)),
    discrepancy: cents(total - BigInt(report.amount)),
    targetChange:
      target === null ? null : percentage(integer(target) * tickets - total),
  };
}

// Fudo reports final revenue in cents. Keep replacement costs at six
// decimals, and apply the selected collection fee to gross receipts.
export function breakEven(
  groups: SalesGroup[],
  quotes: Quote[],
  budget: string | null,
  iibb: string | null,
  fee: string | null,
  ticket: string | null,
  monthlyTickets: number | null,
) {
  if (budget === null || iibb === null || fee === null) return null;
  const byId = new Map(quotes.map((q) => [q.id, q]));
  const scale = 10000n;
  let gross = 0n,
    contribution = 0n,
    units = 0;
  for (const group of groups) {
    const q = group.history ?? byId.get(group.id);
    if (!q || q.cost === null || q.vatRate === null) continue;
    const amount = BigInt(group.amount);
    const afterTax = roundedDivision(
      amount * scale * (scale - integer(iibb)),
      scale + integer(q.vatRate),
    );
    contribution +=
      afterTax - amount * integer(fee) - integer(q.cost) * BigInt(group.units);
    gross += amount;
    units += group.units;
  }
  if (!gross || !units) return null;
  const rate = cents(
    roundedDivision(contribution < 0n ? -contribution : contribution, gross),
  );
  const ratio = contribution < 0n ? "-" + rate : rate;
  if (contribution <= 0n)
    return {
      units,
      gross: cents(gross),
      ratio,
      revenue: null,
      tickets: null,
      minimumTicket: null,
    };
  const revenue = ceil(integer(budget) * gross * scale, contribution);
  return {
    units,
    gross: cents(gross),
    ratio,
    revenue: cents(revenue),
    tickets:
      ticket && integer(ticket) > 0n
        ? ceil(revenue, integer(ticket)).toString()
        : null,
    minimumTicket:
      monthlyTickets && monthlyTickets > 0
        ? cents(ceil(revenue, BigInt(monthlyTickets)))
        : null,
  };
}

// Only combine receipts and products for the same trading days.
export function salesWeek(
  products: Report["rows"],
  sales: Report["rows"],
  links: Mapping = [],
) {
  const to = products.reduce(
    (last, row) => (row.day > last ? row.day : last),
    "",
  );
  if (!to) throw new Error("Faltan productos de Fudo.");
  const from = new Date(Date.parse(to) - 6 * 86400000)
    .toISOString()
    .slice(0, 10);
  const mix = summarizeReport({ kind: "products", rows: products }, from, to);
  const allSales = summarizeReport({ kind: "sales", rows: sales });
  const receipts = summarizeReport({ kind: "sales", rows: sales }, from, to);
  const match =
    receipts.days === mix.days &&
    receipts.daily.every((r, i) => r.name === mix.daily[i].name);
  const ticket =
    match && receipts.units && receipts.amount
      ? cents(roundedDivision(BigInt(receipts.amount), BigInt(receipts.units)))
      : null;
  return {
    trend: allSales.daily.slice(-14).map((d) => ({
      day: d.name,
      gross: cents(BigInt(d.amount)),
      tickets: d.units,
    })),
    recorded: allSales.units
      ? {
          from: allSales.from,
          to: allSales.to,
          tickets: allSales.units,
          gross: cents(BigInt(allSales.amount)),
          ticket: cents(
            roundedDivision(BigInt(allSales.amount), BigInt(allSales.units)),
          ),
        }
      : null,
    from: mix.from,
    to,
    days: mix.days,
    groups: mix.groups,
    units: mix.units,
    links,
    tickets: match ? receipts.units : null,
    ticket,
  };
}
export type SalesWeek = ReturnType<typeof salesWeek>;
type CurrentPrice = {
  id: string;
  price: string | null;
  netPrice: string | null;
  contribution: string | null;
  iibb?: string | null;
  commission?: string | null;
};

export type ProductSales = { sold: number; total: string | null };
export function salesByProduct(
  groups: Pick<SalesGroup, "id" | "units">[],
  quotes: Pick<CurrentPrice, "id" | "contribution">[],
) {
  const rates = new Map(quotes.map((q) => [q.id, q.contribution]));
  const result = new Map<string, ProductSales>();
  for (const group of groups) {
    if (!group.id) continue;
    const sold = (result.get(group.id)?.sold ?? 0) + group.units;
    const unit = rates.get(group.id);
    result.set(group.id, {
      sold,
      total: unit == null ? null : cents(integer(unit) * BigInt(sold)),
    });
  }
  return result;
}

// Fudo supplies quantities. Current channel prices, costs, taxes and commissions
// determine the contribution per peso, before any allocation of fixed expenses.
export function projectMonth(
  groups: Pick<SalesGroup, "id" | "units">[],
  quotes: CurrentPrice[],
  budget: string | null,
  ticket: string | null,
  visits: number | null,
  days: number | null,
  goal: string | null = null,
  pace?: { tickets: number; days: number; gross?: string },
  payments?: { fee: string; gross: string },
) {
  if (
    !ticket ||
    integer(ticket) <= 0n ||
    budget === null ||
    !visits ||
    !Number.isSafeInteger(visits) ||
    visits < 1 ||
    !days ||
    !Number.isSafeInteger(days) ||
    days < 1 ||
    days > 31 ||
    (pace &&
      (!Number.isSafeInteger(pace.tickets) ||
        pace.tickets < 1 ||
        !Number.isSafeInteger(pace.days) ||
        pace.days < 1))
  )
    return null;
  const prices = new Map(quotes.map((q) => [q.id, q]));
  let tax = 0n,
    fees = 0n,
    split = true;
  let units = 0,
    sales = 0n,
    net = 0n,
    contribution = 0n;
  for (const g of groups) {
    const q = prices.get(g.id);
    if (
      !q ||
      q.price === null ||
      q.netPrice === null ||
      q.contribution === null
    )
      continue;
    const n = BigInt(g.units);
    units += g.units;
    sales += integer(q.price) * n;
    net += integer(q.netPrice) * n;
    contribution += integer(q.contribution) * n;
    if (q.iibb == null || q.commission == null) split = false;
    else {
      tax += integer(q.iibb) * n;
      fees += integer(q.commission) * n;
    }
  }
  if (!units || sales <= 0n || net <= 0n) return null;
  if (payments) {
    if (!split || integer(payments.gross) <= 0n) return null;
    const estimated = roundedDivision(
      sales * integer(payments.fee),
      integer(payments.gross),
    );
    contribution += fees - estimated;
    fees = estimated;
  }
  const round = (v: bigint, d: bigint) =>
    v < 0n ? -roundedDivision(-v, d) : roundedDivision(v, d);
  const target = integer(budget),
    avg = integer(ticket),
    open = BigInt(days),
    orders = BigInt(pace?.tickets ?? visits) * open,
    basis = BigInt(pace?.days ?? 1);
  // Keep the exact observed pace. Rounding tickets per day first distorts
  // both monthly revenue and the ticket needed to break even.
  const gross = roundedDivision(
      pace?.gross ? integer(pace.gross) * open : avg * orders,
      basis,
    ),
    profit = gross * contribution - target * sales;
  const required =
    contribution > 0n ? ceil(target * sales, contribution) : null;
  const count = required === null ? null : ceil(required, avg);
  const quantity =
    contribution > 0n ? ceil(target * BigInt(units), contribution) : null;
  const earned = round(gross * contribution, sales);
  const netSales = round(gross * net, sales);
  const iibb = round(gross * tax, sales),
    commission = round(gross * fees, sales);
  const positive = (v: bigint) => (v < 0n ? 0n : v);
  const goalRate = goal === null ? null : integer(goal);
  // The target is a percentage of net sales, not of the VAT-inclusive ticket.
  const headroom =
    goalRate === null ? null : contribution * 10000n - net * goalRate;
  return {
    dailyContribution: cents(round(gross * contribution, sales * open)),
    dailyFixed: cents(ceil(target, open)),
    dailyRevenue: required === null ? null : cents(ceil(required, open)),
    netSales: cents(netSales),
    vat: cents(gross - netSales),
    variables: cents(netSales - earned),
    breakdown: split
      ? {
          iibb: cents(iibb),
          commission: cents(commission),
          supplies: cents(netSales - earned - iibb - commission),
        }
      : null,
    coverage:
      target > 0n
        ? cents(round(gross * contribution * 10000n, sales * target))
        : null,
    revenueGap: required === null ? null : cents(positive(required - gross)),
    dailyGap:
      count === null
        ? null
        : positive(ceil(count, open) - orders / (basis * open)).toString(),
    ticketGap:
      required === null
        ? null
        : cents(positive(ceil(required * basis, orders) - avg)),
    goalTicket:
      headroom !== null && headroom > 0n
        ? cents(ceil(target * sales * 10000n * basis, headroom * orders))
        : null,
    units,
    average: cents(round(contribution, BigInt(units))),
    gross: cents(gross),
    totalContribution: cents(earned),
    profit: cents(earned - target),
    margin: cents(round(profit * 10000n, gross * net)),
    revenue: required === null ? null : cents(required),
    minimumTicket:
      required === null ? null : cents(ceil(required * basis, orders)),
    monthlyTickets: count?.toString() ?? null,
    dailyTickets: count === null ? null : ceil(count, open).toString(),
    monthlyUnits: quantity?.toString() ?? null,
    dailyUnits: quantity === null ? null : ceil(quantity, open).toString(),
  };
}
