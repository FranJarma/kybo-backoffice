import type { Component } from "@/modules/modifiers/types";
import {
  integer,
  roundedDivision,
  SCALE,
  six,
} from "@/modules/inventory/decimal";
import type { CostSnapshot } from "./recipe-analysis";
import { percentInput } from "./recommend";
import { readAmount } from "./shipments";

export const emptyPortions = {
  optional: "",
  share: "",
  fixed: "",
  liters: "",
  kilograms: "",
  grams: "",
  price: "",
};
export type Portions = typeof emptyPortions;

// These are replacement quantities in the costing view only. Stock, catalog
// versions and the customer's actual modifier selection remain unchanged.
export function simulatePortions(
  snapshot: CostSnapshot,
  overrides: Map<string, string | null>,
  draft: Portions,
) {
  const original = {
    products: snapshot.products,
    overrides,
    liters: null as string | null,
    error: "",
  };
  if (!Object.values(draft).some(Boolean)) return original;
  const { optional, share, fixed, liters, kilograms, grams, price } = draft;
  const amount = (v: string) => readAmount(v, 6, true);
  const ratio = share ? percentInput(share) : "100.00";
  if (
    ratio === null ||
    [optional, fixed, liters, kilograms, grams].some((v) => v && !amount(v)) ||
    (price && !readAmount(price, 2, true))
  )
    return {
      ...original,
      error:
        "Usá cantidades positivas, un precio mayor a cero y un porcentaje de 0 a 100.",
    };
  if ((grams || kilograms) && !(grams && liters && kilograms))
    return {
      ...original,
      error:
        "Para calcular por peso, completá los litros y kilos del balde y los gramos por porción.",
    };
  if (price && !liters)
    return {
      ...original,
      error: "Completá los litros por balde para calcular el precio.",
    };
  const volume = liters ? integer(amount(liters)!) * 1000n : null;
  const ice =
    volume && grams
      ? roundedDivision(
          integer(amount(grams)!) * volume,
          integer(amount(kilograms)!) * 1000n,
        )
      : null;
  const rate =
    volume && price
      ? roundedDivision(
          integer(readAmount(price, 2, true)!) * 10000n * SCALE,
          volume,
        )
      : null;
  if (
    (ice !== null && (ice <= 0n || ice > volume!)) ||
    (rate !== null && (rate <= 0n || rate >= 10n ** 24n))
  )
    return {
      ...original,
      error: "Revisá la porción, el peso neto y el precio del balde.",
    };

  const packs = new Map(snapshot.items.map((i) => [i.id, i.pack]));
  const costs = new Map(overrides);
  if (rate !== null)
    for (const [id, pack] of packs)
      if (pack === "iceCream") costs.set(id, six(rate));
  const serving = optional ? integer(amount(optional)!) : null;
  const fixedQty = fixed ? integer(amount(fixed)!) : null;
  const percent = integer(ratio);
  // resolveComposition applies yields, group factors and waste exactly once.
  const products = snapshot.products.map((product) => {
    const recipe = product.recipe;
    if (!recipe) return product;
    function adjust(c: Component, group: boolean, scale: bigint) {
      if (scale <= 0n) return c;
      const pack = packs.get(c.itemId);
      let net: bigint | null = null;
      if (pack === "iceCream" && c.baseUnit === "ml") net = ice;
      if (pack === "pearls" && c.baseUnit === "g")
        net = group ? serving : fixedQty;
      if (net === null && !(pack === "pearls" && group && percent !== 10000n))
        return c;
      const raw =
        net === null
          ? integer(c.quantity)
          : group
            ? roundedDivision(net * SCALE, scale)
            : roundedDivision(net * scale, SCALE);
      const qty =
        group && pack === "pearls"
          ? roundedDivision(raw * percent, 10000n)
          : raw;
      return { ...c, quantity: six(qty) };
    }
    return {
      ...product,
      recipe: {
        ...recipe,
        fixed: recipe.fixed.map((c) =>
          adjust(c, false, integer(recipe.yieldQuantity)),
        ),
        groups: recipe.groups.map((g) => ({
          ...g,
          options: g.options.map((o) => ({
            ...o,
            components: o.components.map((c) =>
              adjust(c, true, o.mode === "inherit" ? integer(g.factor) : SCALE),
            ),
          })),
        })),
      },
    };
  });
  return { products, overrides: costs, liters: amount(liters), error: "" };
}
