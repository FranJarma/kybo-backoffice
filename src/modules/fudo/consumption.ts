import { sortByName } from "@/lib/name-order";
import {
  cents,
  integer,
  roundedDivision,
  SCALE,
  six,
} from "@/modules/inventory/decimal";
import {
  costRecipe,
  type analyzeRecipe,
} from "@/modules/pricing/recipe-analysis";
import { readAmount, type Ingredient } from "@/modules/pricing/shipments";

type Sale = { id: string; name: string; units: number };
type Allocation = Map<string, bigint>;
const families = {
  iceCream: "Helado en balde",
  frozenFruit: "Frutas congeladas para smoothie",
  pearls: "Perlas explosivas",
};

type Resolved = Pick<
  ReturnType<typeof analyzeRecipe>,
  "product" | "parts" | "issues"
>;
export function expandUsage(
  sales: Sale[],
  results: Resolved[],
  items: Ingredient[],
  scale = { numerator: 1n, denominator: 1n },
  available?: ReadonlyMap<string, bigint>,
) {
  const remaining = new Map(available);
  const used = new Map<string, bigint>();
  const catalog = new Map(results.map((r) => [r.product.id, r]));
  const ingredients = new Map(items.map((item) => [item.id, item]));
  const totals: Allocation = new Map();
  // Track demand for prepared items separately from their raw ingredients.
  const preparations: Allocation = new Map();
  const batch: Allocation = new Map();
  const sources = new Map<string, Allocation>();
  const add = (map: Allocation, key: string, value: bigint) =>
    map.set(key, (map.get(key) ?? 0n) + value);
  // Expand a preparation into its purchase ingredients, never counting
  // both the output and its inputs. A broken branch invalidates that sale.
  function expand(
    out: Allocation,
    id: string,
    qty: bigint,
    path: string[],
  ): boolean {
    const item = ingredients.get(id);
    if (!item || path.includes(id)) return false;
    if (!item.preparation) {
      add(out, id, qty);
      return true;
    }
    add(batch, id, qty);
    const prepared = remaining.get(id) ?? 0n;
    if (prepared > 0n) {
      const take = qty < prepared ? qty : prepared;
      used.set(id, (used.get(id) ?? 0n) + take);
      remaining.set(id, prepared - take);
      qty -= take;
    }
    const { yieldQuantity, parts } = item.preparation;
    const yieldQty = integer(yieldQuantity);
    return (
      yieldQty > 0n &&
      parts.length > 0 &&
      parts.every((p) =>
        expand(
          out,
          p.itemId,
          roundedDivision(qty * integer(p.quantity), yieldQty),
          [...path, id],
        ),
      )
    );
  }
  let covered = 0;
  const skipped: string[] = [];
  for (const sale of sales) {
    used.clear();
    batch.clear();
    const r = catalog.get(sale.id);
    const parts: Allocation = new Map();
    if (
      !r ||
      r.issues.length ||
      !r.parts.length ||
      !r.parts.every((p) =>
        expand(
          parts,
          p.itemId,
          roundedDivision(
            integer(p.quantity) * BigInt(sale.units) * scale.numerator,
            scale.denominator,
          ),
          [],
        ),
      )
    ) {
      for (const [id, qty] of used) add(remaining, id, qty);
      skipped.push(sale.name);
      continue;
    }
    covered += sale.units;
    for (const [id, qty] of batch) add(preparations, id, qty);
    for (const [id, qty] of parts) {
      add(totals, id, qty);
      const map = sources.get(id) ?? new Map<string, bigint>();
      add(map, sale.name, qty);
      sources.set(id, map);
    }
  }
  return { totals, preparations, sources, covered, skipped };
}

export function ingredientUsage(
  sales: Sale[],
  results: Resolved[],
  items: Ingredient[],
  overrides: Map<string, string | null>,
  bucketLiters: string | null,
) {
  const { totals, sources, covered, skipped } = expandUsage(
    sales,
    results,
    items,
  );
  const ingredients = new Map(items.map((item) => [item.id, item]));
  const add = (map: Allocation, key: string, value: bigint) =>
    map.set(key, (map.get(key) ?? 0n) + value);
  const rates = costRecipe(
    [...totals].map(([itemId, q]) => ({ itemId, quantity: six(q) })),
    items,
    overrides,
  );
  const lines = new Map(rates.lines.map((l) => [l.itemId, l]));
  type Row = {
    id: string;
    name: string;
    unit: string;
    qty: bigint;
    cost: bigint | null;
    included: boolean;
    sources: Allocation;
    scale: bigint;
  };
  const groups = new Map<string, Row>();
  for (const [id, total] of totals) {
    const item = ingredients.get(id)!;
    const family =
      item.pack === "iceCream" ||
      item.pack === "pearls" ||
      item.pack === "frozenFruit"
        ? item.pack
        : null;
    const key = family ?? id;
    const line = lines.get(id);
    const bucket =
      family === "iceCream" && bucketLiters ? integer(bucketLiters) : null;
    const row: Row = groups.get(key) ?? {
      id: key,
      name: family ? families[family] : item.name,
      unit: bucket
        ? "baldes"
        : item.unit === "ml"
          ? "L"
          : item.unit === "g"
            ? "kg"
            : "un.",
      scale: bucket
        ? bucket * 1000n
        : item.unit === "unit"
          ? SCALE
          : SCALE * 1000n,
      qty: 0n,
      cost: 0n,
      included: item.pack === "lid" && !line,
      sources: new Map(),
    };
    row.qty += total;
    row.cost =
      row.cost !== null && line?.cost != null && !line.missing.length
        ? row.cost + integer(line.cost)
        : null;
    for (const [name, q] of sources.get(id)!) add(row.sources, name, q);
    groups.set(key, row);
  }
  const rows = sortByName([...groups.values()]).map((row) => {
    const convert = (q: bigint) => six(roundedDivision(q * SCALE, row.scale));
    return {
      id: row.id,
      name: row.name,
      unit: row.unit,
      quantity: convert(row.qty),
      included: row.included,
      cost: row.cost === null ? null : cents(roundedDivision(row.cost, 10000n)),
      sources: sortByName(
        [...row.sources].map(([name, q]) => ({ name, quantity: convert(q) })),
      ),
    };
  });
  return { rows, covered, skipped };
}

export type StockInput = { opening: string; bought: string; closing: string };
export function compareStock(theoretical: string, input: StockInput) {
  const values = [input.opening, input.bought, input.closing];
  const parsed = values.map((v) => readAmount(v, 6));
  const empty = { actual: null, difference: null, error: "" };
  if (parsed.some((v, i) => v === null && values[i].trim()))
    return {
      ...empty,
      error: "Usá cantidades de cero en adelante y coma decimal.",
    };
  const [opening, bought, closing] = parsed;
  if (!opening || !bought || !closing) return empty;
  const actual = integer(opening) + integer(bought) - integer(closing);
  if (actual < 0n)
    return {
      ...empty,
      error:
        "El stock final supera al inicial más las compras. Revisá si faltan ingresos.",
    };
  return {
    actual: six(actual),
    difference: six(actual - integer(theoretical)),
    error: "",
  };
}
