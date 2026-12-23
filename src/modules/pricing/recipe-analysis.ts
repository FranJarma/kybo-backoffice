import {
  cents,
  integer,
  roundedDivision,
  SCALE,
  six,
} from "@/modules/inventory/decimal";
import {
  defaultSelections,
  resolveComposition,
} from "@/modules/recipes/composition";
import type { Configuration, Selection } from "@/modules/modifiers/types";
import type { SaleChannel } from "@/modules/sales/types";
import type { OverheadBasis } from "@/modules/overheads/types";
import type { ProfitabilityData } from "./product-profitability";
import { percentInput, recommendPrice } from "./recommend";
import type { Ingredient, Part, CostSettings } from "./shipments";

type ComboGroup = {
  id: string;
  name: string;
  quantity: number;
  options: {
    id: string;
    name: string;
    counter: string;
    pedidosya: string;
    ubereats: string;
  }[];
};
export type CostProduct = {
  id: string;
  name: string;
  vatRate: string | null;
  channels: ProfitabilityData["channels"];
  direct?: Part;
  recipe?: Configuration;
  guide?: import("@/modules/recipes/preparation-guide").PreparationGuide | null;
  notes?: string | null;
  combo?: ComboGroup[];
};
export type CostRevision = {
  revision: number;
  rate: string;
  updatedAt: string;
};
export type CostSnapshot = {
  /** Local scenario for reports that count a sold combo as one product. */
  perListing?: boolean;
  history: CostRevision[];
  branchId: string;
  branchName: string;
  overhead: OverheadBasis;
  methods: ProfitabilityData["methods"];
  items: Ingredient[];
  products: CostProduct[];
  settings: CostSettings;
  revision: number;
};
// Defaults for the costing dashboard only. Never change the POS configuration.
export function withCostingPearls(
  products: CostProduct[],
  items: Ingredient[],
): CostProduct[] {
  const pearls = new Set(
    items.filter((i) => i.pack === "pearls").map((i) => i.id),
  );
  const cooked = new Set(
    items.filter((i) => i.pack === "cooked").map((i) => i.id),
  );
  return products.map((product) => {
    const { recipe } = product;
    if (
      product.direct ||
      product.combo?.length ||
      recipe?.model !== "configurable" ||
      recipe.fixed.some((c) => pearls.has(c.itemId) || cooked.has(c.itemId))
    )
      return product;
    const groups = recipe.groups.map((group) => {
      const current = group.options.find(
        (o) => o.enabled && o.defaultCount > 0,
      );
      if (
        group.max !== 1 ||
        current?.kind !== "instruction" ||
        current.components.length ||
        Object.values(current.prices).some((price) => price !== "0.00")
      )
        return group;
      const choice = group.options.find(
        (o) =>
          o.enabled &&
          o.maxCount > 0 &&
          o.kind === "composition" &&
          o.components.length === 1 &&
          !o.components[0].archived &&
          pearls.has(o.components[0].itemId) &&
          Object.values(o.prices).every((price) => price === "0.00"),
      );
      if (!choice) return group;
      return {
        ...group,
        options: group.options.map((o) => ({
          ...o,
          defaultCount: o === choice ? 1 : 0,
        })),
      };
    });
    return { ...product, recipe: { ...recipe, groups } };
  });
}

type Rate = {
  value: string | null;
  changed: boolean;
  missing: string[];
  derived?: boolean;
};
function sum(values: (string | null)[]) {
  return values.some((x) => x === null)
    ? null
    : six(values.reduce((a, x) => a + integer(x!), 0n));
}
function amount(price: string | null, qty: string) {
  return price === null
    ? null
    : six(roundedDivision(integer(price) * integer(qty), SCALE));
}
export function costRecipe(
  parts: Part[],
  items: Ingredient[],
  overrides: Map<string, string | null>,
  unpriced?: ReadonlySet<string>,
) {
  const references = new Set<string>();
  const byId = new Map(items.map((item) => [item.id, item]));
  const inputs = new Map<string, bigint>();
  for (const p of parts)
    inputs.set(p.itemId, (inputs.get(p.itemId) ?? 0n) + integer(p.quantity));
  const cup = items.find((item) => item.pack === "cup"),
    lid = items.find((item) => item.pack === "lid");
  const paired = !!cup && overrides.has(cup.id) && inputs.has(cup.id);
  const hasLid = !!lid && inputs.has(lid.id);
  const mismatch =
    paired && hasLid && inputs.get(lid.id) !== inputs.get(cup.id);
  const cache = new Map<string, Rate>();
  function rate(id: string, seen: string[] = []): Rate {
    const item = byId.get(id);
    if (!item || seen.includes(id))
      return {
        value: null,
        changed: false,
        missing: [item?.name ?? "Insumo no disponible"],
      };
    if (cache.has(id)) return cache.get(id)!;
    const override = overrides.has(id);
    if (
      unpriced?.has(id) ||
      (!override && item.cost !== null && item.source === "reference")
    )
      references.add(item.name);
    let value: Rate = {
      value: override ? overrides.get(id)! : item.cost,
      changed: override,
      missing: [],
    };
    if (!override && item.preparation) {
      const parts = item.preparation.parts.map((part) => ({
        ...part,
        rate: rate(part.itemId, [...seen, id]),
      }));
      const repriced = parts.some((p) => p.rate.changed);
      // A prepared item can have unvalued stock. Estimate its replacement
      // from the published yield without changing the inventory valuation.
      if (
        (repriced || item.cost === null) &&
        parts.length &&
        integer(item.preparation.yieldQuantity) > 0n
      ) {
        const total = sum(parts.map((p) => amount(p.rate.value, p.quantity)));
        if (total !== null && item.cost === null) references.add(item.name);
        value = {
          value:
            total === null
              ? null
              : six(
                  roundedDivision(
                    integer(total) * SCALE,
                    integer(item.preparation.yieldQuantity),
                  ),
                ),
          changed: repriced,
          derived: !repriced,
          missing: parts.flatMap((p) => p.rate.missing),
        };
      } else if (item.cost === null && item.source === "preparation")
        value.missing = parts.flatMap((p) => p.rate.missing);
    }
    if (value.value === null && !value.missing.length)
      value.missing = [item.name];
    cache.set(id, value);
    return value;
  }
  const lines = [...inputs].flatMap(([itemId, qty]) => {
    const item = byId.get(itemId);
    if (paired && hasLid && !mismatch && itemId === lid.id) return [];
    const kit = paired && itemId === cup.id;
    const chosen = rate(itemId);
    const quantity = six(qty);
    return [
      {
        itemId,
        name: kit
          ? "Vaso de 500 ml con tapa"
          : (item?.name ?? "Insumo no disponible"),
        unit: item?.unit ?? "unit",
        quantity,
        source: chosen.changed
          ? "quote"
          : chosen.derived
            ? "preparation"
            : (item?.source ?? "missing"),
        missing:
          kit && mismatch
            ? ["Revisá la cantidad de vasos y tapas"]
            : chosen.missing,
        unitCost: chosen.value,
        cost: kit && mismatch ? null : amount(chosen.value, quantity),
      },
    ];
  });
  const base = sum(
    [...inputs].map(([id, q]) => amount(byId.get(id)?.cost ?? null, six(q))),
  );
  return {
    base: parts.length ? base : null,
    cost: parts.length ? sum(lines.map((l) => l.cost)) : null,
    lines,
    references: [...references],
    missing: [...new Set(lines.flatMap((l) => l.missing))],
  };
}

export function analyzeRecipe(
  snapshot: CostSnapshot,
  product: CostProduct,
  channel: SaleChannel,
  fee: string | null,
  overrides: Map<string, string | null>,
  target: string,
  choices: Record<string, string> = {},
  selections?: Selection[],
  unpriced?: ReadonlySet<string>,
) {
  const parts: Part[] = [],
    labels: string[] = [],
    issues: string[] = [];
  let units = 0,
    surcharge = 0n;
  function include(option: CostProduct | undefined, count: number) {
    units += count;
    if (!option) {
      issues.push("Completá las opciones del combo.");
      return;
    }
    const add = (p: Part) =>
      parts.push({
        itemId: p.itemId,
        quantity: six(integer(p.quantity) * BigInt(count)),
      });
    if (option.direct) {
      add(option.direct);
      return;
    }
    if (!option.recipe) {
      issues.push("Falta la receta o la venta directa de " + option.name + ".");
      return;
    }
    try {
      const recipe = option.recipe;
      const selected =
        option === product && selections
          ? selections
          : defaultSelections(recipe);
      const resolved = resolveComposition(
        recipe,
        selected,
        recipe.model === "legacy" ? undefined : channel,
      );
      if (
        resolved.components.some((c) => c.archived) ||
        !resolved.components.length
      )
        issues.push("Revisá los ingredientes de " + option.name + ".");
      resolved.components.forEach(add);
      labels.push(
        ...resolved.modifiers.map((m) => m.count + " × " + m.optionName),
      );
      surcharge += integer(resolved.surcharge) * BigInt(count);
    } catch (error) {
      issues.push(
        error instanceof Error ? error.message : "Revisá los modificadores.",
      );
    }
  }
  if (product.combo) {
    if (!product.combo.length)
      issues.push("Publicá los componentes del combo.");
    for (const group of product.combo) {
      const choice = group.options.find(
        (o) => o.id === (choices[group.id] ?? group.options[0]?.id),
      );
      if (choice) {
        labels.push(group.quantity + " × " + choice.name);
        surcharge += integer(choice[channel]) * BigInt(group.quantity);
      }
      include(
        snapshot.products.find((o) => o.id === choice?.id),
        group.quantity,
      );
    }
  } else include(product, 1);
  const recipe = costRecipe(parts, snapshot.items, overrides, unpriced);
  const advice = recommendPrice(
    {
      productId: product.id,
      vatRate: product.vatRate,
      channels: product.channels,
      finalUnits: snapshot.perListing && units > 0 ? 1 : units,
      overhead: snapshot.overhead,
      methods: [],
      basis: {
        cost: issues.length ? null : recipe.cost,
        labels,
        extras: { [channel]: issues.length ? null : cents(surcharge) },
      },
      groups: [],
    },
    channel,
    fee,
    percentInput(target),
  );
  // Stock counts the cup and lid separately even when the price is a kit.
  return { product, recipe, parts, labels, issues, advice };
}
