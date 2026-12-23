import type { ProductSales } from "../fudo/break-even";
import { compareNames } from "@/lib/name-order";
import type { ConfiguredGroup } from "@/modules/modifiers/types";
import type { CostProduct, analyzeRecipe } from "./recipe-analysis";

export type RecipeResult = ReturnType<typeof analyzeRecipe>;
export type SortColumn =
  | "name"
  | "sold"
  | "total"
  | "price"
  | "cost"
  | "grossMargin"
  | "grossMarginPercent"
  | "markupPercent"
  | "contribution"
  | "contributionPercent"
  | "margin"
  | "marginPercent"
  | "suggestedFinal";

export function compareResults(
  a: RecipeResult,
  b: RecipeResult,
  column: SortColumn,
  ascending: boolean,
  sales?: ReadonlyMap<string, ProductSales>,
) {
  const byName = () => compareNames(a.product.name, b.product.name);
  if (column === "name") return ascending ? byName() : -byName();
  const get = (r: RecipeResult) =>
    column === "sold" || column === "total"
      ? (sales?.get(r.product.id)?.[column] ?? null)
      : r.advice[column];
  const x = get(a),
    y = get(b);
  if (x === y) return byName();
  // Incomplete results stay at the bottom in either direction.
  if (x === null) return 1;
  if (y === null) return -1;
  return ascending ? Number(x) - Number(y) : Number(y) - Number(x);
}

// Published versions have their own binding IDs. Only offer choices that
// share a stable key and are enabled in every participating recipe.
export function sharedChoices(products: CostProduct[]) {
  const groups = new Map<string, ConfiguredGroup[]>();
  for (const product of products) {
    if (product.combo || product.direct) continue;
    for (const group of product.recipe?.groups ?? []) {
      if (!group.groupId || group.max !== 1) continue;
      const bucket = groups.get(group.groupId) ?? [];
      bucket.push(group);
      groups.set(group.groupId, bucket);
    }
  }
  return [...groups]
    .flatMap(([id, bindings]) => {
      if (bindings.length < 2) return [];
      const options = bindings[0].options.filter((option) =>
        bindings.every((g) =>
          g.options.some(
            (o) => o.key === option.key && o.enabled && o.maxCount >= 1,
          ),
        ),
      );
      return options.length
        ? [{ id, name: bindings[0].name, bindings, options }]
        : [];
    })
    .sort(
      (a, b) =>
        b.bindings.length - a.bindings.length ||
        a.name.localeCompare(b.name, "es-AR"),
    );
}

type Counts = Record<string, number>;
export function choiceValue(bindings: ConfiguredGroup[], counts: Counts) {
  if (bindings.every((g) => g.options.every((o) => counts[o.id] === undefined)))
    return "";
  const keys = new Set(
    bindings.map(
      (g) =>
        g.options.find((o) => o.enabled && (counts[o.id] ?? o.defaultCount) > 0)
          ?.key,
    ),
  );
  return keys.size === 1 ? ([...keys][0] ?? "mixed") : "mixed";
}

export function applyChoice(
  bindings: ConfiguredGroup[],
  key: string,
  counts: Counts,
) {
  const next = { ...counts };
  for (const group of bindings) {
    if (
      key &&
      !group.options.some((o) => o.key === key && o.enabled && o.maxCount >= 1)
    )
      return counts;
    for (const option of group.options) {
      if (key) next[option.id] = option.key === key ? 1 : 0;
      else delete next[option.id];
    }
  }
  return next;
}
