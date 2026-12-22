import { expect, it } from "vitest";
import {
  quoteShipments,
  type CostSettings,
  type Ingredient,
} from "@/modules/pricing/shipments";
import { costRecipe } from "@/modules/pricing/recipe-analysis";

const items: Ingredient[] = [
  {
    id: "cup",
    name: "Vaso",
    unit: "unit",
    source: "reference",
    cost: "390.000000",
    pack: "cup",
  },
  {
    id: "lid",
    name: "Tapa",
    unit: "unit",
    source: "missing",
    cost: null,
    pack: "lid",
  },
  {
    id: "pearls",
    name: "Perlas",
    unit: "g",
    source: "inventory",
    cost: "15.000000",
  },
  {
    id: "raw",
    name: "Cruda",
    unit: "g",
    source: "reference",
    cost: "9.000000",
  },
  {
    id: "cooked",
    name: "Cocida",
    unit: "g",
    source: "preparation",
    cost: "4.500000",
    preparation: {
      yieldQuantity: "2000.000000",
      parts: [{ itemId: "raw", quantity: "1000.000000" }],
    },
  },
];
const scenario: CostSettings = {
  rate: "168",
  boxPrice: "150000",
  target: "20",
  pedidosya: "",
  ubereats: "",
  shipments: [
    {
      boxes: "2",
      lines: [
        { itemId: "cup", quantity: "1000", amount: "2600", currency: "BOB" },
      ],
    },
  ],
};
const cup = { itemId: "cup", quantity: "1.000000" },
  lid = { itemId: "lid", quantity: "1.000000" };

it("converts 2600 Bs once and charges shipping by box, even before the packaging split", () => {
  const q = quoteShipments(scenario, items);
  expect(q.errors).toEqual([]);
  expect(q.shipments[0]).toMatchObject({
    goods: "436800.00",
    freight: "300000.00",
    total: "736800.00",
  });
  for (const parts of [[cup], [cup, lid]])
    expect(costRecipe(parts, items, q.overrides)).toMatchObject({
      cost: "736.800000",
      base: parts.length === 1 ? "390.000000" : null,
    });
  expect(costRecipe([lid], items, q.overrides).cost).toBeNull();
  expect(
    costRecipe([cup, { ...lid, quantity: "2.000000" }], items, q.overrides)
      .cost,
  ).toBeNull();
  expect(
    costRecipe(
      [cup, lid],
      items,
      quoteShipments({ ...scenario, rate: "170" }, items).overrides,
    ).cost,
  ).toBe("742.000000");
});

it("cotiza el kilo de explosivas sin flete sin alterar el pedido ni el reparto del vaso", () => {
  const stock: Ingredient[] = [
    ...items,
    { ...items[2], id: "mango", pack: "pearls" },
    { ...items[2], id: "mora", pack: "pearls", cost: null },
  ];
  const saved: CostSettings = {
    ...scenario,
    shipments: [
      {
        boxes: "5",
        free: "1",
        freight: "390000",
        totalBob: "4700",
        lines: [
          ...scenario.shipments[0].lines,
          { itemId: "all-pearls", quantity: "24", amount: "", currency: "BOB" },
        ],
      },
    ],
  };
  const prior = quoteShipments(saved, stock);
  for (const pearlsBobPerKg of ["82,50", "82.5"]) {
    const q = quoteShipments({ ...saved, pearlsBobPerKg }, stock);
    expect(q.errors).toEqual([]);
    expect(q.pearlsArsPerKg).toBe("13860.00");
    expect(q.shipments).toEqual(prior.shipments);
    expect(q.shipments[0].lines[0]).toMatchObject({
      goodsPerUnit: "436.800000",
      freightPerUnit: "215.744680",
      perUnit: "652.544680",
    });
    expect(q.overrides.get("cup")).toBe("652.544680");
    expect(q.overrides.has("raw")).toBe(false);
    for (const itemId of ["mango", "mora"]) {
      expect(q.overrides.get(itemId)).toBe("13.860000");
      const cost = costRecipe(
        [{ itemId, quantity: "42.105264" }],
        stock,
        q.overrides,
        q.unpriced,
      );
      expect(cost.cost).toBe("583.578959");
      expect(cost.references).toContain("Perlas");
    }
  }
  expect(
    quoteShipments(
      { ...saved, pearlsBobPerKg: "82,50", rate: "170" },
      stock,
    ).overrides.get("mora"),
  ).toBe("14.025000");
  expect(quoteShipments({ ...saved, pearlsBobPerKg: "" }, stock)).toEqual(
    prior,
  );
  for (const [rate, pearlsBobPerKg] of [
    ["", "82"],
    ["168", "-1"],
    ["168", "0"],
    ["168", "1,234"],
  ])
    expect(
      quoteShipments({ ...saved, rate, pearlsBobPerKg }, stock).errors.length,
    ).toBeGreaterThan(0);
});
it("prorates a mixed box by value, respects kg and propagates through cooked yields", () => {
  const q = quoteShipments(
    {
      ...scenario,
      boxPrice: "150",
      shipments: [
        {
          boxes: "1",
          lines: [
            { itemId: "raw", quantity: "1", amount: "100", currency: "BOB" },
            {
              itemId: "pearls",
              quantity: "4",
              amount: "33600",
              currency: "ARS",
            },
          ],
        },
      ],
    },
    items,
  );
  expect(q.errors).toEqual([]);
  expect(q.shipments[0].lines.map((l) => l.shipping)).toEqual([
    "50.00",
    "100.00",
  ]);
  expect(
    costRecipe(
      [{ itemId: "cooked", quantity: "30.000000" }],
      items,
      q.overrides,
    ),
  ).toMatchObject({ cost: "252.750000", base: "135.000000" });
  expect(
    costRecipe(
      [{ itemId: "pearls", quantity: "30.000000" }],
      items,
      q.overrides,
    ).cost,
  ).toBe("252.750000");
});
it("rejects ambiguous prices and missing inputs without pretending they were zero", () => {
  for (const settings of [
    { ...scenario, rate: "" },
    { ...scenario, boxPrice: "" },
    { ...scenario, shipments: [{ ...scenario.shipments[0], boxes: "" }] },
    { ...scenario, shipments: [...scenario.shipments, ...scenario.shipments] },
  ]) {
    const q = quoteShipments(settings, items);
    expect(q.errors.length).toBeGreaterThan(0);
    expect(q.overrides.get("cup")).toBeNull();
  }
  expect(
    quoteShipments(
      { ...scenario, shipments: [{ ...scenario.shipments[0], boxes: "0" }] },
      items,
    ).overrides.get("cup"),
  ).toBe("436.800000");
});
it("concilia un envío mixto real con una caja bonificada y un remanente sin distribuir", () => {
  const settings = {
    ...scenario,
    shipments: [
      {
        boxes: "5",
        large: "2",
        free: "1",
        freight: "390000",
        totalBob: "4700",
        purchaseRate: "168",
        lines: [
          ...scenario.shipments[0].lines,
          {
            itemId: "raw",
            amount: "",
            quantity: "3",
            currency: "BOB" as const,
          },
        ],
      },
    ],
  };
  const q = quoteShipments(settings, items);
  expect(q.errors).toEqual([]);
  expect(q.shipments[0]).toMatchObject({
    goods: "789600.00",
    freight: "390000.00",
    total: "1179600.00",
    unassignedBob: "2100.00",
    unassignedShipping: "174255.32",
    historicalTotal: "1179600.00",
  });
  expect(q.overrides.get("cup")).toBe("652.544680");
  expect(q.overrides.has("raw")).toBe(false);
  expect(q.unpriced.has("raw")).toBe(true);
  const portion = [{ itemId: "cooked", quantity: "30.000000" }];
  const fromStock = items.map((i) =>
    i.id === "raw" ? { ...i, source: "inventory" } : i,
  );
  expect(
    costRecipe(portion, fromStock, q.overrides, q.unpriced).references,
  ).toEqual(["Cruda"]);
  expect(
    costRecipe(portion, items, new Map([["raw", "12.000000"]])).references,
  ).toEqual([]);
  const replacement = quoteShipments({ ...settings, rate: "170" }, items);
  expect(replacement.shipments[0].historicalTotal).toBe("1179600.00");
  expect(replacement.shipments[0].total).toBe("1189000.00");
  expect(
    quoteShipments(
      {
        ...settings,
        shipments: [{ ...settings.shipments[0], totalBob: "2500" }],
      },
      items,
    ).errors.length,
  ).toBeGreaterThan(0);
});
it("costea el contenido del envase en litros y no aplica el cambio a una compra local", () => {
  const local = [
    {
      itemId: "milk",
      amount: "3000",
      currency: "ARS" as const,
      quantity: "1,5",
    },
  ];
  const stock = [
    ...items,
    {
      id: "milk",
      name: "Leche",
      cost: "1.000000",
      unit: "ml",
      source: "inventory",
    },
  ];
  for (const rate of ["168", "220"]) {
    const q = quoteShipments({ ...scenario, local, rate }, stock);
    expect(q.errors).toEqual([]);
    expect(
      costRecipe(
        [{ itemId: "milk", quantity: "200.000000" }],
        stock,
        q.overrides,
      ),
    ).toMatchObject({ base: "200.000000", cost: "400.000000" });
  }
});
