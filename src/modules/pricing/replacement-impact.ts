import { compareNames } from "@/lib/name-order";
import { integer, six } from "@/modules/inventory/decimal";
import type { SaleChannel } from "@/modules/sales/types";
import { factor } from "./invoices";
import { percentInput } from "./recommend";
import {
  analyzeRecipe,
  type CostProduct,
  type CostSnapshot,
} from "./recipe-analysis";
import {
  quoteShipments,
  unitLabel,
  type Ingredient,
  type CostSettings,
} from "./shipments";

export function displayCost(item: Ingredient, price: string | null) {
  return price === null ? null : six(integer(price) * factor(item.unit));
}
type Quote = ReturnType<typeof quoteShipments>;
export function replacement(item: Ingredient, quote: Quote) {
  return displayCost(
    item,
    quote.overrides.has(item.id)
      ? (quote.overrides.get(item.id) ?? null)
      : item.cost,
  );
}
function figures({ advice: a }: ReturnType<typeof analyzeRecipe>) {
  return {
    cost: a.cost,
    price: a.price,
    gross: a.grossMargin,
    percent: a.grossMarginPercent,
    markup: a.markupPercent,
    contribution: a.contribution,
  };
}
type Result = ReturnType<typeof figures>;
type Impact = {
  id: string;
  name: string;
  channel: SaleChannel;
  variant: string;
  before: Result;
  after: Result;
  pending: string[];
  references: string[];
};
export function replacementImpact(
  snapshot: CostSnapshot,
  settings: CostSettings,
) {
  const { items, products } = snapshot;
  const old = quoteShipments(snapshot.settings, items),
    next = quoteShipments(settings, items);
  const changes = items
    .flatMap((i) => {
      const before = replacement(i, old),
        after = replacement(i, next);
      if (
        before === after &&
        old.overrides.has(i.id) === next.overrides.has(i.id) &&
        old.importSources.get(i.id) === next.importSources.get(i.id)
      )
        return [];
      return [
        {
          id: i.id,
          name: i.pack === "cup" ? "Vaso de 500 ml con tapa" : i.name,
          unit: unitLabel(i.unit),
          before,
          after,
          explicit: next.overrides.has(i.id),
          source: next.importSources.get(i.id),
        },
      ];
    })
    .sort((a, b) => compareNames(a.name, b.name));
  const changed = new Set(changes.map((i) => i.id));
  const byId = new Map(items.map((i) => [i.id, i]));
  // Include an ingredient used several levels below the final recipe.
  function touches(id: string, path: string[] = []): boolean {
    if (changed.has(id)) return true;
    if (path.includes(id)) return false;
    return (
      byId
        .get(id)
        ?.preparation?.parts.some((p) => touches(p.itemId, [...path, id])) ??
      false
    );
  }
  const affected = (p: { itemId: string }) => touches(p.itemId);
  const rows: Impact[] = [];
  const defaults = (p: CostProduct) =>
    !!(p.direct
      ? affected(p.direct)
      : p.recipe?.fixed.some(affected) ||
        p.recipe?.groups.some((g) =>
          g.options.some(
            (o) =>
              o.enabled && o.defaultCount > 0 && o.components.some(affected),
          ),
        ));
  const overhead = (s: CostSettings) => ({
    ...snapshot.overhead,
    iibbRate:
      snapshot.overhead.iibbRate ?? percentInput(s.estimate?.iibb ?? ""),
  });
  const beforeBasis = overhead(snapshot.settings),
    afterBasis = overhead(settings);
  for (const product of products) {
    const show = (
      catalog: CostProduct[],
      variant = "",
      choices: Record<string, string> = {},
    ) => {
      for (const sale of product.channels) {
        if (!sale.enabled) continue;
        const channel = sale.id,
          p = catalog.find((i) => i.id === product.id)!;
        const estimate = (
          s: CostSettings,
          q: Quote,
          basis: typeof beforeBasis,
        ) =>
          analyzeRecipe(
            {
              ...snapshot,
              products: catalog,
              perListing: true,
              overhead: basis,
            },
            p,
            channel,
            channel === "counter" ? "0.00" : percentInput(s[channel]),
            q.overrides,
            s.target,
            choices,
            undefined,
            q.unpriced,
          );
        const a = estimate(snapshot.settings, old, beforeBasis),
          b = estimate(settings, next, afterBasis);
        rows.push({
          id: p.id,
          name: p.name,
          variant: variant || b.labels.join(" · "),
          channel,
          before: figures(a),
          after: figures(b),
          references: b.recipe.references,
          pending: [
            ...new Set([
              ...a.issues,
              ...b.issues,
              ...a.recipe.missing,
              ...b.recipe.missing,
            ]),
          ],
        });
      }
    };
    // Avoid a cartesian product. Price one optional choice at a time, with the
    // other choices left at their published costing defaults.
    function variants(
      child: CostProduct,
      choices: Record<string, string>,
      label: string,
    ) {
      const recipe = child.recipe;
      if (!recipe || child.direct) return;
      for (const group of recipe.groups)
        for (const option of group.options) {
          if (
            !option.enabled ||
            !option.maxCount ||
            option.defaultCount ||
            !group.max ||
            !option.components.some(affected)
          )
            continue;
          const total = group.options.reduce(
            (n, o) => n + (o.enabled ? o.defaultCount : 0),
            0,
          );
          const swap =
            total >= group.max
              ? group.options.find((o) => o.enabled && o.defaultCount > 0)
              : undefined;
          const options = group.options.map((o) =>
            o.id === option.id
              ? { ...o, defaultCount: 1 }
              : o === swap
                ? { ...o, defaultCount: o.defaultCount - 1 }
                : o,
          );
          const copy = {
            ...child,
            recipe: {
              ...recipe,
              groups: recipe.groups.map((g) =>
                g === group ? { ...g, options } : g,
              ),
            },
          };
          show(
            products.map((p) => (p.id === child.id ? copy : p)),
            label + group.name + " · " + option.name,
            choices,
          );
        }
    }
    if (!product.combo) {
      if (defaults(product)) show(products);
      variants(product, {}, "");
    } else {
      let standard = false;
      for (const g of product.combo)
        for (const [index, opt] of g.options.entries()) {
          const child = products.find((p) => p.id === opt.id);
          if (!child) continue;
          const choices = { [g.id]: child.id },
            label = g.name + " · " + child.name;
          if (defaults(child)) {
            if (index === 0) standard = true;
            else show(products, label, choices);
          }
          variants(child, choices, label + " · ");
        }
      if (standard) show(products);
    }
  }
  rows.sort(
    (a, b) =>
      compareNames(a.name, b.name) ||
      compareNames(a.variant, b.variant) ||
      a.channel.localeCompare(b.channel),
  );
  return {
    changes,
    rows,
    beforeIibb: beforeBasis.iibbRate,
    afterIibb: afterBasis.iibbRate,
  };
}
export type PriceReview = ReturnType<typeof replacementImpact> & {
  confirmation: string;
};
