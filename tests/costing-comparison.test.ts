import { expect, it } from "vitest";
import {
  applyChoice,
  choiceValue,
  compareResults,
  scenarioTaxes,
  marginSignal,
  sharedChoices,
  type RecipeResult,
} from "@/modules/pricing/comparison";
import {
  costRecipe,
  withCostingPearls,
  type CostProduct,
} from "@/modules/pricing/recipe-analysis";
import {
  defaultSelections,
  resolveComposition,
} from "@/modules/recipes/composition";
import type { Ingredient } from "@/modules/pricing/shipments";

function drink(name: string, disabled = false): CostProduct {
  return {
    id: name,
    name,
    channels: [],
    vatRate: null,
    recipe: {
      recipeVersionId: name,
      revision: 1,
      model: "configurable",
      yieldQuantity: "1.000000",
      fixed: [],
      groups: [
        {
          groupId: "pearls",
          id: name,
          groupVersionId: name,
          name: "Perlas",
          min: 1,
          max: 1,
          factor: "1.000000",
          options: ["none", "fruit", "tapioca"].map((key) => ({
            key,
            name: key,
            id: name + key,
            kind: "composition",
            instruction: null,
            enabled: key !== "tapioca" || !disabled,
            maxCount: 1,
            defaultCount: key === "none" ? 1 : 0,
            mode: "inherit",
            components: [],
            prices: {},
          })),
        },
      ],
    },
  };
}
it("uses common enabled choices, preserves unrelated selections and restores published defaults", () => {
  const [group] = sharedChoices([drink("a"), drink("b", true)]);
  expect(group.options.map((o) => o.key)).toEqual(["none", "fruit"]);
  const prior = { size: 1 };
  expect(applyChoice(group.bindings, "tapioca", prior)).toEqual(prior);
  const next = applyChoice(group.bindings, "fruit", prior);
  expect(next).toMatchObject({
    anone: 0,
    afruit: 1,
    bnone: 0,
    bfruit: 1,
    size: 1,
  });
  expect(choiceValue(group.bindings, next)).toBe("fruit");
  expect(choiceValue(group.bindings, { ...next, bnone: 1, bfruit: 0 })).toBe(
    "mixed",
  );
  expect(applyChoice(group.bindings, "", next)).toEqual(prior);
  expect(choiceValue(group.bindings, prior)).toBe("");
});

it("sorts losses and zeroes numerically and keeps pending results last", () => {
  const entries = ["12.00", null, "-2.00", "0.00", "120.00"].map(
    (margin) => ({ advice: { margin } }) as RecipeResult,
  );
  const sorted = (asc: boolean) =>
    [...entries]
      .sort((a, b) => compareResults(a, b, "margin", asc))
      .map((x) => x.advice.margin);
  expect(sorted(true)).toEqual(["-2.00", "0.00", "12.00", "120.00", null]);
  expect(sorted(false)).toEqual(["120.00", "12.00", "0.00", "-2.00", null]);
});

it("estimates an unvalued preparation only from complete inputs and labels it provisional", () => {
  const raw: Ingredient = {
    id: "raw",
    name: "Té",
    unit: "g",
    source: "inventory",
    cost: "25.000000",
  };
  const base: Ingredient = {
    id: "base",
    name: "Chai",
    unit: "ml",
    source: "inventory",
    cost: null,
    preparation: {
      yieldQuantity: "1000.000000",
      parts: [{ itemId: "raw", quantity: "12.000000" }],
    },
  };
  const recipe = [{ itemId: "base", quantity: "200.000000" }];
  const result = costRecipe(recipe, [base, raw], new Map());
  expect(result).toMatchObject({
    cost: "60.000000",
    base: null,
    missing: [],
    references: ["Chai"],
  });
  expect(result.lines[0].source).toBe("preparation");
  expect(
    costRecipe(recipe, [base, { ...raw, cost: null }], new Map()),
  ).toMatchObject({ cost: null, missing: ["Té"] });
  expect(
    costRecipe(recipe, [base, raw], new Map([["base", null]])).cost,
  ).toBeNull();
  expect(
    costRecipe(recipe, [{ ...base, cost: "1.000000" }, raw], new Map()).cost,
  ).toBe("200.000000");
});

it("el costeo incluye las explosivas con merma una sola vez sin cambiar la opción de caja", () => {
  const p = drink("frozen");
  const group = p.recipe!.groups[0];
  const component = {
    itemId: "p",
    name: "Perlas",
    quantity: "40.000000",
    wastePercent: "5.00",
    baseUnit: "g",
    archived: false,
  };
  group.options[0].kind = "instruction";
  group.options[1].components = [component];
  group.options.forEach((o) => (o.prices = { counter: "0.00" }));
  const items: Ingredient[] = [
    {
      id: "p",
      name: "Perlas",
      unit: "g",
      cost: "15.000000",
      pack: "pearls",
      source: "inventory",
    },
  ];
  const [product] = withCostingPearls([p], items);
  const config = product.recipe!;
  expect(defaultSelections(p.recipe!)).toEqual([
    { recipeModifierOptionId: "frozennone", count: 1 },
  ]);
  const base = resolveComposition(config, defaultSelections(config), "counter");
  expect(base.components.map((c) => c.quantity)).toEqual(["42.105264"]);
  expect(base.surcharge).toBe("0.00");
  expect(
    resolveComposition(config, defaultSelections(p.recipe!), "counter")
      .components,
  ).toEqual([]);
  expect(withCostingPearls([product], items)).toEqual([product]);
  const fixed = { ...p, recipe: { ...p.recipe!, fixed: [component] } };
  expect(withCostingPearls([fixed], items)).toEqual([fixed]);
  group.options[1].enabled = false;
  expect(withCostingPearls([p], items)).toEqual([p]);
  group.options[1].enabled = true;
  group.options[1].prices.counter = "500.00";
  expect(withCostingPearls([p], items)).toEqual([p]);
  group.options[1].prices.counter = "0.00";
  group.options[0].defaultCount = 0;
  group.options[2].defaultCount = 1;
  group.options[2].components = [{ ...component, itemId: "tapioca" }];
  expect(withCostingPearls([p], items)).toEqual([p]);
});

it("ordena por aporte total y deja los productos sin vínculo al final", () => {
  const rows = ["b", "a", "c"].map(
    (id) => ({ product: { id, name: id } }) as RecipeResult,
  );
  const sales = new Map([
    ["b", { sold: 4, total: "80.00" }],
    ["a", { sold: 1, total: "100.00" }],
  ]);
  expect(
    rows
      .sort((a, b) => compareResults(a, b, "total", false, sales))
      .map((r) => r.product.id),
  ).toEqual(["a", "b", "c"]);
  expect(
    rows
      .sort((a, b) => compareResults(a, b, "sold", false, sales))
      .map((r) => r.product.id),
  ).toEqual(["b", "a", "c"]);
});

it("preserva alícuotas mixtas, admite coma y 0 explícito y no modifica el catálogo", () => {
  const products = [
    { ...drink("A"), vatRate: "21.00" },
    { ...drink("B"), vatRate: "10.50" },
  ];
  expect(scenarioTaxes(products, "4", {})).toMatchObject({
    vatText: "",
    products,
    iibbRate: "4.00",
  });
  expect(
    scenarioTaxes(products, "4", { vat: "10,5", iibb: "0" }),
  ).toMatchObject({
    products: [{ vatRate: "10.50" }, { vatRate: "10.50" }],
    iibbRate: "0.00",
  });
  expect(scenarioTaxes(products, "4", { vat: "0" }).products[0].vatRate).toBe(
    "0.00",
  );
  expect(products[0].vatRate).toBe("21.00");
  for (const draft of [
    { vat: "13" },
    { vat: "" },
    { iibb: "-1" },
    { iibb: "101" },
  ])
    expect(scenarioTaxes(products, "4", draft).error).not.toBe("");
});
it("distingue un aporte positivo bajo objetivo de perder en cada venta", () => {
  expect(marginSignal({ status: "loss", contribution: "1562.13" })).toBe(
    "below",
  );
  expect(marginSignal({ status: "keep", contribution: "1.00" })).toBe("meets");
  expect(marginSignal({ status: "loss", contribution: "0.00" })).toBe("zero");
  expect(marginSignal({ status: "loss", contribution: "-0.01" })).toBe(
    "negative",
  );
  expect(marginSignal({ status: "pending", contribution: null })).toBe(
    "pending",
  );
});
