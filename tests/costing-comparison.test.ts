import { expect, it } from "vitest";
import {
  applyChoice,
  choiceValue,
  compareResults,
  scenarioTaxes,
  marginSignal,
  commercialTotals,
  contributionBand,
  coverageSignal,
  targetSignal,
  trialPrice,
  type PriceScenario,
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
it.each([
  [null, null, "pending"],
  ["35.10", null, "pending"],
  ["-0.01", null, "negative"],
  ["-0.01", "-500.01", "negative"],
  ["0.00", "-500.00", "short"],
  ["499.99", "-0.01", "short"],
  ["500.00", "0.00", "covered"],
  ["500.01", "0.01", "covered"],
] as const)(
  "muestra la cobertura con aporte %s y saldo %s",
  (contribution, margin, signal) => {
    expect(coverageSignal({ contribution, margin })).toBe(signal);
  },
);

it.each([
  [null, "pending"],
  ["-1.00", "low"],
  ["0.00", "low"],
  ["29.99", "low"],
  ["30.00", "improving"],
  ["44.99", "improving"],
  ["45.00", "acceptable"],
  ["54.99", "acceptable"],
  ["55.00", "good"],
  ["65.00", "good"],
  ["65.01", "excellent"],
] as const)(
  "clasifica el margen de aporte %s como %s",
  (contributionPercent, band) => {
    expect(contributionBand({ contributionPercent })).toBe(band);
  },
);

it("distingue el aporte comercial de la meta tras repartir fijos", () => {
  expect(marginSignal({ contribution: null })).toBe("pending");
  expect(marginSignal({ contribution: "0.00" })).toBe("zero");
  expect(marginSignal({ contribution: "-0.01" })).toBe("negative");
  const product = {
    ...drink("Té"),
    vatRate: "21.00",
    channels: [{ id: "counter" as const, enabled: true, finalBase: "5400.00" }],
  };
  const row = {
    product,
    advice: { cost: "1841.496369", price: "5400.00" },
    labels: [],
  } as unknown as RecipeResult;
  const scenario: PriceScenario = {
    channel: "counter",
    perListing: true,
    overhead: {
      month: "2026-12",
      budgetTotal: "15000000.00",
      expectedUnits: 6360,
      iibbRate: "4.00",
    },
    goal: "10.00",
    fee: "0.00",
  };
  const current = trialPrice(row, scenario, "5400.00");
  expect(current).toMatchObject({
    contribution: "2442.80",
    contributionPercent: "54.74",
    margin: "84.31",
    marginPercent: "1.89",
    floor: "5300.00",
    suggestedFinal: "6000.00",
  });
  expect(contributionBand(current)).toBe("acceptable");
  expect(marginSignal(current)).toBe("positive");
  expect(coverageSignal(current)).toBe("covered");
  expect(targetSignal(current)).toBe("below");
  const highTarget = trialPrice(row, { ...scenario, goal: "99.00" }, "5400.00");
  expect(coverageSignal(highTarget)).toBe("covered");
  expect(targetSignal(highTarget)).toBe("unreachable");
  const higher = trialPrice(row, scenario, "6000.00");
  expect(higher.marginPercent).toBe("11.30");
  expect(targetSignal(higher)).toBe("meets");
  const few = trialPrice(
    row,
    { ...scenario, overhead: { ...scenario.overhead, expectedUnits: 4073 } },
    "5400.00",
  );
  expect(contributionBand(few)).toBe("acceptable");
  expect(coverageSignal(few)).toBe("short");
  expect(targetSignal(few)).toBe("below");
  const withoutGoal = trialPrice(
    row,
    {
      ...scenario,
      goal: null,
      overhead: { ...scenario.overhead, expectedUnits: 4073 },
    },
    "5400.00",
  );
  expect(coverageSignal(withoutGoal)).toBe("short");
  expect(targetSignal(withoutGoal)).toBe("pending");
  expect(marginSignal(few)).toBe("positive");
  expect(few.contribution).toBe(current.contribution);
  expect(targetSignal(trialPrice(row, scenario, null))).toBe("pending");
  expect(
    targetSignal(trialPrice(row, { ...scenario, goal: null }, "5400.00")),
  ).toBe("pending");
  expect(product.channels[0].finalBase).toBe("5400.00");
});

it("suma aportes negativos y omite importes pendientes en el total del catálogo", () => {
  const sales = new Map([
    ["a", { sold: 2, total: "250.00" }],
    ["b", { sold: 20, total: "180.00" }],
    ["c", { sold: 3, total: "-25.02" }],
    ["d", { sold: 1, total: null }],
    ["e", { sold: 7, total: "0.00" }],
    ["f", { sold: 1, total: "401.02" }],
    ["g", { sold: 1, total: "24.00" }],
  ]);
  const summary = commercialTotals(sales, "1000.00");
  expect(summary).toMatchObject({
    covered: 34,
    contribution: "830.00",
    balance: "-170.00",
    coverage: "83.00",
  });
  expect(summary.top.map((x) => x.id)).toEqual(["f", "a", "b"]);
  expect(commercialTotals(sales, "830.00").balance).toBe("0.00");
  expect(commercialTotals(sales, "0.00")).toMatchObject({
    balance: "830.00",
    coverage: null,
  });
  expect(commercialTotals(sales, null).balance).toBeNull();
  expect(commercialTotals(new Map(), "10.00")).toMatchObject({
    contribution: null,
    balance: null,
    top: [],
    coverage: null,
  });
  expect(
    commercialTotals(new Map([["x", { sold: 1, total: "-1.50" }]]), "20.00"),
  ).toMatchObject({ balance: "-21.50", coverage: "0.00", top: [] });
});

it("conserva recargos del combo, comisiones y unidades según el reparto elegido", () => {
  const product: CostProduct = {
    id: "combo",
    name: "Combo",
    channels: [{ id: "counter", enabled: true, finalBase: "4900.00" }],
    vatRate: "0.00",
    combo: [{ id: "bebida", name: "Bebida", quantity: 2, options: [] }],
  };
  const row = {
    product,
    advice: { cost: "2500.000000", price: "5050.00" },
    labels: [],
  } as unknown as RecipeResult;
  const scenario: PriceScenario = {
    channel: "counter",
    perListing: true,
    overhead: {
      month: "2026-12",
      budgetTotal: "10000.00",
      expectedUnits: 10,
      iibbRate: "0.00",
    },
    fee: "5.00",
    goal: "10.00",
  };
  const advice = trialPrice(row, scenario, "4150.00");
  expect(advice).toMatchObject({
    price: "4150.00",
    commission: "207.50",
    overhead: "1000.000000",
    margin: "442.50",
    suggestedBase: "4000.00",
    suggestedFinal: "4150.00",
  });
  const two = trialPrice(row, { ...scenario, perListing: false }, "4150.00");
  expect(two).toMatchObject({
    margin: "-557.50",
    overhead: "2000.000000",
    suggestedFinal: "5350.00",
    suggestedBase: "5200.00",
  });
  expect(
    targetSignal(trialPrice(row, { ...scenario, goal: "96.00" }, "4150.00")),
  ).toBe("unreachable");
  expect(trialPrice(row, scenario, "150.00").price).toBeNull();
  expect(
    trialPrice(
      { ...row, advice: { ...row.advice, price: null } },
      scenario,
      "4150.00",
    ).price,
  ).toBeNull();
});
