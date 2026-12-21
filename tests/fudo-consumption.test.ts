import { expect, it } from "vitest";
import { compareStock, ingredientUsage } from "@/modules/fudo/consumption";
import { simulatePortions, emptyPortions } from "@/modules/pricing/portions";
import {
  analyzeRecipe,
  type CostProduct,
  type CostSnapshot,
} from "@/modules/pricing/recipe-analysis";
import type { Ingredient } from "@/modules/pricing/shipments";
import {
  defaultSelections,
  resolveComposition,
} from "@/modules/recipes/composition";

const milk: Ingredient = {
  id: "milk",
  unit: "ml",
  cost: "1.000000",
  source: "inventory",
  name: "Milk",
};
const product: CostProduct = {
  id: "combo",
  name: "Combo",
  channels: [],
  vatRate: null,
};
const part = (itemId: string, n: number) => ({
  itemId,
  quantity: n.toFixed(6),
});
const sale = { id: product.id, name: "Box", units: 2 };

it("expands preparation yields, keeps unpriced quantities and charges a quoted cup/lid kit only once", () => {
  const items: Ingredient[] = [
    milk,
    { ...milk, id: "flour", unit: "g", name: "Flour", cost: null },
    {
      ...milk,
      id: "mix",
      unit: "g",
      name: "Mix",
      preparation: {
        yieldQuantity: "100.000000",
        parts: [part("milk", 50), part("flour", 25)],
      },
    },
    {
      ...milk,
      id: "base",
      unit: "unit",
      name: "Base",
      preparation: { yieldQuantity: "4.000000", parts: [part("mix", 200)] },
    },
    { ...milk, id: "cup", unit: "unit", name: "Cup", pack: "cup" },
    { ...milk, id: "lid", unit: "unit", name: "Lid", pack: "lid" },
  ];
  const r = ingredientUsage(
    [
      sale,
      { ...sale, name: "Alias", units: 1 },
      { ...sale, id: "", name: "Unknown" },
    ],
    [
      {
        product,
        parts: [
          part("base", 2),
          part("milk", 50),
          part("cup", 1),
          part("lid", 1),
        ],
        issues: [],
      },
    ],
    items,
    new Map([
      ["cup", "50.000000"],
      ["milk", "2.000000"],
    ]),
    null,
  );
  expect(r.covered).toBe(3);
  expect(r.skipped).toEqual(["Unknown"]);
  expect(r.rows).toHaveLength(4);
  expect(r.rows.find((x) => x.id === "milk")).toMatchObject({
    unit: "L",
    quantity: "0.300000",
    cost: "600.00",
    sources: [
      { name: "Alias", quantity: "0.100000" },
      { name: "Box", quantity: "0.200000" },
    ],
  });
  expect(r.rows.find((x) => x.id === "flour")).toMatchObject({
    quantity: "0.075000",
    cost: null,
  });
  expect(r.rows.find((x) => x.id === "cup")).toMatchObject({
    quantity: "3.000000",
    cost: "150.00",
  });
  expect(r.rows.find((x) => x.id === "lid")).toMatchObject({
    quantity: "3.000000",
    included: true,
    cost: null,
  });
});
it("skips an incomplete product or cyclic preparation without leaking partial ingredient totals", () => {
  const bad = {
    ...milk,
    id: "cycle",
    preparation: { yieldQuantity: "1.000000", parts: [part("cycle", 1)] },
  };
  for (const result of [
    { parts: [part("milk", 10)], issues: ["missing"] },
    { parts: [part("milk", 10), part("cycle", 2)], issues: [] },
  ]) {
    expect(
      ingredientUsage(
        [sale],
        [{ product, ...result }],
        [milk, bad],
        new Map(),
        null,
      ),
    ).toEqual({ covered: 0, skipped: ["Box"], rows: [] });
  }
});
it("does not infer opening or ending stock and distinguishes a real zero from missing input", () => {
  const draft = { opening: "0", bought: "3,5", closing: "" };
  expect(compareStock("3.000000", draft).actual).toBeNull();
  expect(compareStock("3.000000", { ...draft, closing: "0" })).toMatchObject({
    actual: "3.500000",
    difference: "0.500000",
  });
  expect(
    compareStock("3.000000", { ...draft, closing: "1,25" }).difference,
  ).toBe("-0.750000");
  for (const closing of ["4", "-1", "oops"])
    expect(compareStock("3.000000", { ...draft, closing }).error).toBeTruthy();
});

const ingredient = (itemId: string, baseUnit: string, q: number) => ({
  ...part(itemId, q),
  name: itemId,
  baseUnit,
  archived: false,
});
const drink: CostProduct = {
  ...product,
  channels: [{ id: "counter", enabled: true, finalBase: "1000.00" }],
  vatRate: "21.00",
  recipe: {
    model: "configurable",
    recipeVersionId: "recipe",
    revision: 1,
    yieldQuantity: "1.000000",
    fixed: [
      { ...ingredient("ice", "ml", 100), wastePercent: "2.00" },
      ingredient("red", "g", 10),
    ],
    groups: [
      {
        id: "g",
        name: "Choice",
        groupVersionId: "gv",
        min: 1,
        max: 1,
        factor: "1.000000",
        options: [
          {
            id: "p",
            key: "p",
            name: "Pearls",
            kind: "composition",
            mode: "inherit",
            enabled: true,
            maxCount: 1,
            defaultCount: 1,
            instruction: null,
            prices: { counter: "0.00" },
            components: [
              { ...ingredient("green", "g", 40), wastePercent: "5.00" },
            ],
          },
        ],
      },
    ],
  },
};
const snapshot: CostSnapshot = {
  branchId: "b",
  branchName: "Local",
  revision: 1,
  methods: [],
  history: [],
  settings: {
    rate: "",
    target: "",
    boxPrice: "",
    shipments: [],
    pedidosya: "",
    ubereats: "",
  },
  overhead: {
    month: "2026-01",
    budgetTotal: null,
    expectedUnits: null,
    iibbRate: null,
  },
  products: [drink],
  items: [
    { ...milk, id: "ice", name: "Ice", pack: "iceCream" },
    { ...milk, id: "red", name: "Red", unit: "g", pack: "pearls" },
    {
      ...milk,
      id: "green",
      name: "Green",
      unit: "g",
      pack: "pearls",
      cost: null,
    },
  ],
};
it("converts grams with the bucket density and applies the same simulation to sales costs and usage", () => {
  const prices = new Map([["ice", "3.000000"]]);
  const s = simulatePortions(snapshot, prices, {
    ...emptyPortions,
    grams: "100",
    kilograms: "5",
    liters: "10",
    price: "10.000",
    fixed: "15",
    optional: "20",
    share: "50",
  });
  expect(s.error).toBe("");
  const result = analyzeRecipe(
    { ...snapshot, products: s.products },
    s.products[0],
    "counter",
    "0.00",
    s.overrides,
    "",
  );
  const usage = ingredientUsage(
    [sale],
    [result],
    snapshot.items,
    s.overrides,
    s.liters,
  );
  expect(usage.rows.find((x) => x.id === "iceCream")).toMatchObject({
    quantity: "0.040816",
    unit: "baldes",
    cost: "408.16",
  });
  expect(usage.rows.find((x) => x.id === "pearls")).toMatchObject({
    quantity: "0.051053",
    unit: "kg",
    cost: null,
  });
  expect(result.parts.find((p) => p.itemId === "ice")?.quantity).toBe(
    "204.081633",
  );
  expect(prices.get("ice")).toBe("3.000000");
  expect(drink.recipe!.fixed[0].quantity).toBe("100.000000");
  const reset = simulatePortions(snapshot, prices, emptyPortions);
  expect(reset.products).toBe(snapshot.products);
  const zero = simulatePortions(snapshot, prices, {
    ...emptyPortions,
    share: "0",
  }).products[0].recipe!;
  expect(
    resolveComposition(zero, defaultSelections(zero)).components.map(
      (c) => c.itemId,
    ),
  ).toEqual(["ice", "red"]);
});
it("rejects missing or invalid portion data instead of erasing the original recipe", () => {
  for (const patch of [
    { grams: "100" },
    { kilograms: "0" },
    { liters: "1", kilograms: "1", grams: "1100" },
    { price: "1000" },
    { share: "101" },
    { optional: "-1" },
  ]) {
    const result = simulatePortions(snapshot, new Map(), {
      ...emptyPortions,
      ...patch,
    });
    expect(result.error).toBeTruthy();
    expect(result.products).toBe(snapshot.products);
  }
});
