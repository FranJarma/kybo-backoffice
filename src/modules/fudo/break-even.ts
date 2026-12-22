import { cents, integer, roundedDivision } from "@/modules/inventory/decimal";

import { summarizeReport, type Report, type Mapping } from "./report";

type SalesGroup = { id: string; units: number; amount: number };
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
    const q = byId.get(group.id);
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
  const receipts = summarizeReport({ kind: "sales", rows: sales }, from, to);
  const match =
    receipts.days === mix.days &&
    receipts.daily.every((r, i) => r.name === mix.daily[i].name);
  const ticket =
    match && receipts.units && receipts.amount
      ? cents(roundedDivision(BigInt(receipts.amount), BigInt(receipts.units)))
      : null;
  return {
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
};

// Fudo supplies quantities. Current channel prices, costs, taxes and commissions
// determine the contribution per peso, before any allocation of fixed expenses.
export function projectMonth(
  groups: Pick<SalesGroup, "id" | "units">[],
  quotes: CurrentPrice[],
  budget: string | null,
  ticket: string | null,
  visits: number | null,
  days: number | null,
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
    days > 31
  )
    return null;
  const prices = new Map(quotes.map((q) => [q.id, q]));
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
  }
  if (!units || sales <= 0n || net <= 0n) return null;
  const round = (v: bigint, d: bigint) =>
    v < 0n ? -roundedDivision(-v, d) : roundedDivision(v, d);
  const target = integer(budget),
    avg = integer(ticket),
    open = BigInt(days),
    orders = BigInt(visits) * open;
  const gross = avg * orders,
    profit = gross * contribution - target * sales;
  const required =
    contribution > 0n ? ceil(target * sales, contribution) : null;
  const count = required === null ? null : ceil(required, avg);
  const quantity =
    contribution > 0n ? ceil(target * BigInt(units), contribution) : null;
  return {
    units,
    average: cents(round(contribution, BigInt(units))),
    gross: cents(gross),
    totalContribution: cents(round(gross * contribution, sales)),
    profit: cents(round(profit, sales)),
    margin: cents(round(profit * 10000n, gross * net)),
    revenue: required === null ? null : cents(required),
    minimumTicket: required === null ? null : cents(ceil(required, orders)),
    monthlyTickets: count?.toString() ?? null,
    dailyTickets: count === null ? null : ceil(count, open).toString(),
    monthlyUnits: quantity?.toString() ?? null,
    dailyUnits: quantity === null ? null : ceil(quantity, open).toString(),
  };
}
