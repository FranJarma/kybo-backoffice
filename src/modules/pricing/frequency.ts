import { cents, integer } from "@/modules/inventory/decimal";
import { readAmount } from "./shipments";
export function freightComparison(one: string, two: string, weekly: string) {
  const a = readAmount(one),
    b = readAmount(two),
    c = readAmount(weekly);
  if (!a || !b || !c) return null;
  const limit = integer(a) + integer(b);
  const saving = limit - integer(c);
  return {
    limit: cents(limit),
    week: cents(saving),
    fourWeeks: cents(4n * saving),
  };
}
export function coverage(
  purchased: number,
  daily: number,
  lead: number,
  safety: number,
  pack: number,
) {
  if (
    ![purchased, daily, lead, safety, pack].every(
      (n) => Number.isFinite(n) && n >= 0,
    ) ||
    !daily ||
    !purchased ||
    !pack
  )
    return null;
  return {
    days: Math.floor(purchased / daily + 1e-9),
    required: Math.ceil((daily * 7) / pack - 1e-9) * pack,
    reorder: Math.ceil(daily * (lead + safety) * 1000 - 1e-8) / 1000,
  };
}
