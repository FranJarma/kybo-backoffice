import { cents, integer, roundedDivision } from "@/modules/inventory/decimal";

type SalesGroup = { id: string; units: number; amount: number };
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
  const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;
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
