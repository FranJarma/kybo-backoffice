import type { PurchasePoint } from "./price-history";
import { cents, integer, six } from "../inventory/decimal";
import { landed } from "./invoices";

export function variation(
  first: string | null | undefined,
  last: string | null | undefined,
) {
  return first == null || last == null || Number(first) === 0
    ? null
    : (Number(last) / Number(first) - 1) * 100;
}
// Purchases arrive newest first. Weight their landed value by actual quantities.
export function purchaseTrend(points: PurchasePoint[], month: string) {
  const priced = points.filter((p) => p.price !== null);
  function average(rows: PurchasePoint[]) {
    if (!rows.length) return null;
    let amount = 0n,
      freight = 0n,
      qty = 0n;
    for (const { line } of rows) {
      amount += integer(line.amount!);
      freight += integer(line.freight);
      qty += integer(line.baseQuantity);
    }
    return landed({
      ...rows[0].line,
      amount: cents(amount),
      freight: cents(freight),
      baseQuantity: six(qty),
    });
  }
  const previous = new Date(Date.parse(month + "-01") - 86400000)
    .toISOString()
    .slice(0, 7);
  const current = average(priced.filter((p) => p.day.startsWith(month))),
    prior = average(priced.filter((p) => p.day.startsWith(previous)));
  const providers = new Map<string, PurchasePoint>();
  for (const p of priced) {
    const key = p.vendor.trim().toLocaleLowerCase("es");
    if (!providers.has(key)) providers.set(key, p);
  }
  const last = priced[0]?.price ?? null;
  return {
    priced,
    last,
    average: average(priced),
    current,
    prior,
    monthChange: variation(prior, current),
    cumulative: variation(priced.at(-1)?.price, last),
    lastChange: variation(priced[1]?.price, last),
    vendors: [...providers.values()].sort(
      (a, b) => Number(a.price) - Number(b.price),
    ),
  };
}
