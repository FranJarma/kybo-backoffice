import { it, expect } from "vitest";
import { replacementImpact } from "@/modules/pricing/replacement-impact";
import { purchaseTrend, variation } from "@/modules/pricing/purchase-trend";
import { sameReplacement } from "@/modules/pricing/invoices";
import type {
  CostProduct,
  CostSnapshot,
} from "@/modules/pricing/recipe-analysis";
import type { PurchasePoint } from "@/modules/pricing/price-history";

const channels: CostProduct["channels"] = [
  { id: "counter", finalBase: "1210.00", enabled: true },
  { id: "pedidosya", finalBase: "1452.00", enabled: true },
  { id: "ubereats", enabled: false, finalBase: null },
];
function direct(id: string, itemId: string): CostProduct {
  return {
    name: id,
    id,
    vatRate: "21.00",
    direct: { itemId, quantity: "100.000000" },
    channels,
  };
}
const option = (id: string) => ({
  id,
  name: id,
  counter: "0.00",
  pedidosya: "0.00",
  ubereats: "0.00",
});
const drink: CostProduct = {
  name: "Batido",
  id: "shake",
  channels,
  vatRate: "21.00",
  recipe: {
    recipeVersionId: "v",
    revision: 1,
    model: "configurable",
    yieldQuantity: "1.000000",
    fixed: [],
    groups: [
      {
        name: "Sabor",
        id: "g",
        groupVersionId: "g1",
        factor: "1.000000",
        min: 1,
        max: 1,
        options: ["water", "milk"].map((id, i) => ({
          name: id,
          id,
          key: id,
          kind: "composition",
          instruction: null,
          enabled: true,
          maxCount: 1,
          defaultCount: i ? 0 : 1,
          mode: "inherit",
          prices: { counter: "0.00", pedidosya: "0.00" },
          components: [
            {
              itemId: id,
              name: id,
              baseUnit: "ml",
              archived: false,
              quantity: "95.000000",
              wastePercent: "5.00",
            },
          ],
        })),
      },
    ],
  },
};
const combo: CostProduct = {
  name: "Dos batidos",
  id: "combo",
  channels,
  vatRate: "21.00",
  combo: [
    {
      id: "cg",
      name: "Bebidas",
      quantity: 2,
      options: [option("another"), option("shake")],
    },
  ],
};
const settings = {
  rate: "168",
  boxPrice: "",
  target: "10",
  pedidosya: "30",
  ubereats: "",
  shipments: [],
  estimate: { budget: "", units: "", iibb: "4" },
};
const snapshot: CostSnapshot = {
  branchId: "branch",
  branchName: "Centro",
  revision: 1,
  history: [],
  methods: [],
  settings,
  overhead: {
    month: "2026-12",
    budgetTotal: null,
    expectedUnits: null,
    iibbRate: null,
  },
  items: [
    {
      id: "milk",
      unit: "ml",
      name: "Leche",
      source: "reference",
      cost: "1.500000",
    },
    {
      id: "water",
      unit: "ml",
      name: "Agua",
      source: "inventory",
      cost: "0.000000",
    },
    {
      id: "prepared",
      name: "Preparado",
      unit: "ml",
      cost: "0.750000",
      source: "preparation",
      preparation: {
        yieldQuantity: "200.000000",
        parts: [{ itemId: "milk", quantity: "100.000000" }],
      },
    },
  ],
  products: [
    direct("another", "water"),
    direct("simple", "milk"),
    direct("base", "prepared"),
    drink,
    combo,
  ],
};
const proposed = {
  ...settings,
  local: [
    { itemId: "milk", amount: "1800", quantity: "1", currency: "ARS" as const },
  ],
};
it("compara venta directa, preparaciones, merma, sabores y combos incluso opcionales, por canal", () => {
  const result = replacementImpact(snapshot, proposed);
  expect(result.changes).toMatchObject([
    { id: "milk", before: "1500.000000", after: "1800.000000" },
  ]);
  expect(result.rows).toHaveLength(8);
  const byId = (id: string) =>
    result.rows.find((r) => r.id === id && r.channel === "counter")!;
  expect(byId("simple").before).toMatchObject({
    cost: "150.000000",
    gross: "850.00",
    percent: "85.00",
    markup: "566.67",
    contribution: "810.00",
  });
  expect(byId("simple").after).toMatchObject({
    cost: "180.000000",
    gross: "820.00",
    percent: "82.00",
    markup: "455.56",
    contribution: "780.00",
  });
  expect(byId("base").after.cost).toBe("90.000000");
  expect(byId("shake").after.cost).toBe("180.000000");
  expect(byId("combo").after.cost).toBe("360.000000");
  expect(byId("combo").variant).toContain("milk");
  expect(
    result.rows.find((r) => r.id === "simple" && r.channel === "pedidosya")!
      .after.contribution,
  ).toBe("536.40");
  expect(
    result.rows.some((r) => r.id === "another" || r.channel === "ubereats"),
  ).toBe(false);
  expect(replacementImpact(snapshot, settings).rows).toHaveLength(0);
});
it("preserva faltantes y detecta cambios de tipo de cambio sin tocar el precio de venta", () => {
  const quote = {
    ...settings,
    shipments: [
      {
        boxes: "0",
        lines: [
          {
            itemId: "milk",
            quantity: "1",
            currency: "BOB" as const,
            amount: "10",
          },
        ],
      },
    ],
  };
  const change = replacementImpact(
    { ...snapshot, settings: quote },
    { ...quote, rate: "170" },
  );
  expect(change.changes[0]).toMatchObject({
    before: "1680.000000",
    after: "1700.000000",
  });
  const missing = replacementImpact(
    {
      ...snapshot,
      items: snapshot.items.map((i) =>
        i.id === "milk" ? { ...i, cost: null } : i,
      ),
    },
    proposed,
  ).rows.find((r) => r.id === "simple" && r.channel === "counter")!;
  expect(missing.before.gross).toBeNull();
  expect(missing.after.gross).toBe("820.00");
  expect(missing.before.price).toBe(missing.after.price);
});
function buy(
  day: string,
  vendor: string,
  liters: number,
  price: number | null,
): PurchasePoint {
  return {
    day,
    vendor,
    id: day,
    number: day,
    historical: false,
    photoId: null,
    price: price?.toFixed(6) ?? null,
    line: {
      unit: "ml",
      itemId: "milk",
      name: "Milk",
      amount: price === null ? null : (liters * price - 100).toFixed(2),
      freight: "100.00",
      baseQuantity: (liters * 1000).toFixed(6),
    },
  };
}
it("pondera los litros, cuenta flete una vez y compara meses consecutivos incluyendo enero", () => {
  const v = purchaseTrend(
    [
      buy("2027-01-08", "A", 5, null),
      buy("2027-01-07", "A", 3, 2000),
      buy("2027-01-06", "B", 1, 1000),
      buy("2026-12-02", "A", 1, 1400),
    ],
    "2027-01",
  );
  expect(v.current).toBe("1750.000000");
  expect(v.average).toBe("1680.000000");
  expect(v.monthChange).toBeCloseTo(25);
  expect(v.lastChange).toBeCloseTo(100);
  expect(v.cumulative).toBeCloseTo(42.857, 2);
  expect(v.vendors.map((p) => p.vendor)).toEqual(["B", "A"]);
  expect(variation("0.000000", "100.00")).toBeNull();
  expect(purchaseTrend([], "2027-01").average).toBeNull();
  expect(sameReplacement("ml", "1666.667000", "1666.666667")).toBe(true);
});
