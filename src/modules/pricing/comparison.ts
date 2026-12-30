import { vatRates } from "./amounts";
import { cents, integer, roundedDivision } from "@/modules/inventory/decimal";
import { percentInput, recommendPrice } from "./recommend";
import type { ProductSales } from "../fudo/break-even";
import { compareNames } from "@/lib/name-order";
import type { ConfiguredGroup } from "@/modules/modifiers/types";
import type { SaleChannel } from "@/modules/sales/types";
import type { OverheadBasis } from "@/modules/overheads/types";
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
  | "overhead"
  | "floor"
  | "markupPercent"
  | "contribution"
  | "contributionPercent"
  | "margin"
  | "marginPercent"
  | "suggestedFinal";

export type TaxDraft = { vat?: string; iibb?: string };

// A scenario can override mixed catalog rates, but an untouched field keeps
// each product's own rate (including a missing value).
export function scenarioTaxes(
  products: CostProduct[],
  iibb: string,
  draft: TaxDraft,
) {
  const common = products[0]?.vatRate;
  const vat = draft.vat === undefined ? undefined : percentInput(draft.vat);
  const iibbRate = percentInput(draft.iibb ?? iibb);
  const badVat = vat !== undefined && !vatRates.some((rate) => rate === vat);
  return {
    vatText:
      draft.vat ??
      (common && products.every((p) => p.vatRate === common)
        ? String(Number(common)).replace(".", ",")
        : ""),
    iibbText: draft.iibb ?? iibb,
    iibbRate,
    error: badVat
      ? "Usá una tasa de IVA admitida (0, 2,5, 5, 10,5, 21 o 27 %)."
      : draft.iibb !== undefined && iibbRate === null
        ? "Ingresá IIBB entre 0 y 100 %, con hasta dos decimales."
        : "",
    products:
      vat && !badVat ? products.map((p) => ({ ...p, vatRate: vat })) : products,
  };
}

// A profitable contribution can coexist with a loss after the allocation.
export function marginSignal({
  contribution,
}: Pick<RecipeResult["advice"], "contribution">) {
  if (contribution === null) return "pending";
  return integer(contribution) > 0n
    ? "positive"
    : integer(contribution) < 0n
      ? "negative"
      : "zero";
}

// Commercial bands use the same percentage shown in the table, before fixed costs.
export const contributionLimits = {
  improving: 30,
  acceptable: 45,
  good: 55,
  excellent: 65,
} as const;

export function contributionBand({
  contributionPercent,
}: Pick<RecipeResult["advice"], "contributionPercent">) {
  if (contributionPercent === null) return "pending";
  const percent = Number(contributionPercent);
  if (percent < contributionLimits.improving) return "low";
  if (percent < contributionLimits.acceptable) return "improving";
  if (percent < contributionLimits.good) return "acceptable";
  if (percent <= contributionLimits.excellent) return "good";
  return "excellent";
}

// Coverage compares the amounts per sale, independent of the target percentage.
// A negative contribution is conclusive even when the monthly budget is missing.
export function coverageSignal({
  contribution,
  margin,
}: Pick<RecipeResult["advice"], "contribution" | "margin">) {
  if (contribution === null) return "pending";
  if (integer(contribution) < 0n) return "negative";
  if (margin === null) return "pending";
  return integer(margin) < 0n ? "short" : "covered";
}

export function targetSignal(
  a: Pick<RecipeResult["advice"], "status" | "suggestedFinal">,
) {
  if (a.status === "unreachable") return "unreachable";
  if (a.suggestedFinal === null) return "pending";
  return a.status === "keep" ? "meets" : "below";
}

export type PriceScenario = {
  overhead: OverheadBasis;
  perListing: boolean;
  channel: SaleChannel;
  fee: string | null;
  goal: string | null;
};

// The trial amount is the final price of this configuration, including extras.
// Keep the original base/extra split so the same rounding rules apply as in the recipe.
export function trialPrice(
  row: RecipeResult,
  scenario: PriceScenario,
  price: string | null,
) {
  const { product, advice } = row;
  const { overhead, channel, goal, fee, perListing } = scenario;
  const base = product.channels.find(
    (c) => c.enabled && c.id === channel,
  )?.finalBase;
  const extra =
    base && advice.price ? integer(advice.price) - integer(base) : 0n;
  const finalBase =
    price &&
    advice.price &&
    base &&
    integer(price) > 0n &&
    integer(price) > extra
      ? cents(integer(price) - extra)
      : null;
  const units = product.combo?.reduce((n, g) => n + g.quantity, 0) ?? 1;
  return recommendPrice(
    {
      productId: product.id,
      vatRate: product.vatRate,
      channels: [{ id: channel, enabled: true, finalBase }],
      finalUnits: perListing && units > 0 ? 1 : units,
      overhead,
      methods: [],
      groups: [],
      basis: {
        cost: advice.cost,
        labels: row.labels,
        extras: { [channel]: cents(extra) },
      },
    },
    channel,
    fee,
    goal,
  );
}

export function commercialTotals(
  sales: ReadonlyMap<string, ProductSales>,
  fixed: string | null,
) {
  let amount = 0n,
    covered = 0;
  const positive: { id: string; sold: number; total: string }[] = [];
  for (const [id, { sold, total }] of sales) {
    if (!id || total === null || !sold) continue;
    covered += sold;
    amount += integer(total);
    if (integer(total) > 0n) positive.push({ id, sold, total });
  }
  const top = positive
    .sort(
      (a, b) =>
        Number(integer(b.total) - integer(a.total)) || a.id.localeCompare(b.id),
    )
    .slice(0, 3);
  const costs = fixed === null ? null : integer(fixed);
  const balance = costs !== null && covered ? amount - costs : null;
  return {
    top,
    covered,
    contribution: covered ? cents(amount) : null,
    balance: balance === null ? null : cents(balance),
    coverage:
      covered && costs !== null && costs > 0n
        ? cents(roundedDivision((amount > 0n ? amount : 0n) * 10000n, costs))
        : null,
  };
}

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
