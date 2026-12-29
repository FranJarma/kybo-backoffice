import { ingredientUsage } from "../fudo/consumption";
import { matchProducts } from "../fudo/report";
import { cents, integer, roundedDivision, six } from "../inventory/decimal";
import type { auditPeriod } from "./invoice-service";
import type { Ingredient } from "./shipments";
import type { RecipeResult } from "./comparison";
import { factor } from "./invoices";
export type Period = Awaited<ReturnType<typeof auditPeriod>>;
const family = (i: Ingredient) =>
  i.pack === "pearls" || i.pack === "iceCream" || i.pack === "frozenFruit"
    ? i.pack
    : i.id;
export function reconcile(
  period: Period,
  results: RecipeResult[],
  items: Ingredient[],
  rates: Map<string, string | null>,
) {
  const sales = matchProducts(
    period.groups,
    results.map((r) => r.product),
    period.links,
  );
  const theory = ingredientUsage(sales, results, items, rates, null);
  const receipts = period.invoices.filter((i) => i.kind !== "expense");
  const count = new Map(period.counts.map((x) => [x.id + "-" + x.opening, x]));
  const bought = new Map<string, bigint>();
  const conflicts = new Set<string>();
  let spent = 0n,
    valued = 0,
    estimated = 0n,
    actual = 0n,
    comparable = 0n,
    actualCompared = 0n,
    measured = 0,
    compared = 0,
    counted = 0;
  for (const inv of receipts) {
    if (inv.total !== null) {
      spent += integer(inv.total);
      valued++;
    }
    for (const l of inv.lines) {
      if (items.find((i) => i.id === l.itemId)?.unit !== l.unit)
        conflicts.add(l.itemId);
      bought.set(
        l.itemId,
        (bought.get(l.itemId) ?? 0n) + integer(l.baseQuantity),
      );
    }
  }
  // An opening and closing count can measure consumption even without Fudo.
  // Do not infer zero sales for an ingredient absent from an incomplete report.
  const inputs = theory.rows
    .filter((r) => !r.included)
    .map((row) => ({ ...row, quantity: row.quantity as string | null }));
  const covered = new Set(theory.rows.map((r) => r.id));
  const paired = items.some((i) => i.pack === "cup" && rates.has(i.id));
  for (const i of items) {
    if (
      i.preparation ||
      covered.has(family(i)) ||
      (paired && i.pack === "lid") ||
      (!bought.has(i.id) &&
        !count.has(i.id + "-true") &&
        !count.has(i.id + "-false"))
    )
      continue;
    inputs.push({
      id: i.id,
      name: i.name,
      unit: i.unit === "ml" ? "L" : i.unit === "g" ? "kg" : "un.",
      quantity: null,
      cost: null,
      sources: [],
      included: false,
    });
  }
  const rows = inputs.map((row) => {
    const parts = items.filter(
      (i) =>
        (row.quantity === null ? i.id : family(i)) === row.id && !i.preparation,
    );
    const inventory = (start: boolean) => {
      let total = 0n;
      for (const item of parts) {
        const reading = count.get(item.id + "-" + start);
        if (
          !reading?.qty ||
          reading.unit !== item.unit ||
          conflicts.has(item.id)
        )
          return null;
        total += integer(reading.qty);
      }
      return parts.length ? total : null;
    };
    const first = inventory(true),
      last = inventory(false);
    const purchases = parts.reduce((t, i) => t + (bought.get(i.id) ?? 0n), 0n);
    const scale = factor(parts[0]?.unit ?? "unit");
    const convert = (n: bigint | null) =>
      n === null ? null : six(roundedDivision(n, scale));
    const usage =
      first === null || last === null ? null : first + purchases - last;
    const valid = usage !== null && usage >= 0n;
    if (valid) counted++;
    const expected =
      row.quantity === null ? null : integer(row.quantity) * scale;
    const diff =
      valid && expected !== null
        ? six(
            usage < expected
              ? -roundedDivision(expected - usage, scale)
              : roundedDivision(usage - expected, scale),
          )
        : null;
    if (row.cost !== null) estimated += integer(row.cost);
    let amount = null,
      delta = null;
    if (valid && row.cost !== null && expected !== null && expected > 0n) {
      const cost = integer(row.cost);
      const value = roundedDivision(cost * usage, expected);
      comparable += cost;
      actualCompared += value;
      actual += value;
      measured++;
      compared++;
      amount = cents(value);
      delta = cents(value - cost);
    } else if (valid && row.quantity === null && parts.length === 1) {
      const item = parts[0];
      const price = rates.has(item.id) ? rates.get(item.id) : item.cost;
      if (price != null) {
        const value = roundedDivision(integer(price) * usage, 10n ** 10n);
        actual += value;
        measured++;
        amount = cents(value);
      }
    }
    return {
      ...row,
      first: convert(first),
      last: convert(last),
      bought: convert(purchases),
      used: valid ? convert(usage) : null,
      diff,
      amount,
      delta,
      negative: usage !== null && usage < 0n,
    };
  });
  const priced = rows.filter((r) => r.cost != null).length;
  return {
    rows,
    measured,
    compared,
    counted,
    priced,
    covered: theory.covered,
    skipped: theory.skipped,
    spent: valued ? cents(spent) : null,
    receipts: receipts.length,
    valued,
    estimated: priced ? cents(estimated) : null,
    actual: measured ? cents(actual) : null,
    comparable: compared ? cents(comparable) : null,
    difference: compared ? cents(actualCompared - comparable) : null,
  };
}
