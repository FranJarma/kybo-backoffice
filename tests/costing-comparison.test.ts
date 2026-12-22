import { expect, it } from "vitest";
import {
  applyChoice,
  choiceValue,
  compareResults,
  sharedChoices,
  type RecipeResult,
} from "@/modules/pricing/comparison";
import {
  costRecipe,
  type CostProduct,
} from "@/modules/pricing/recipe-analysis";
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
