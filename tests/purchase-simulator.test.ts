import { expect, it } from "vitest";
import {
  groupWeeklySpend,
  weeklyPurchases,
  type WeeklyPlan,
} from "@/modules/pricing/purchase-simulator";
import type { Ingredient } from "@/modules/pricing/shipments";
import { recommendPrice } from "@/modules/pricing/recommend";
import { salesByProduct } from "@/modules/fudo/break-even";

const raw: Ingredient = {
  id: "milk",
  name: "Leche",
  unit: "ml",
  cost: "1.690000",
  source: "inventory",
};
const opts = (x: Partial<WeeklyPlan> = {}): WeeklyPlan => ({
  sales: [{ id: "drink", name: "Bebida", units: 100 }],
  results: [
    {
      product: { id: "drink", name: "Bebida", vatRate: "21.00", channels: [] },
      parts: [{ itemId: "milk", quantity: "200.000000" }],
      issues: [],
    },
  ],
  items: [raw],
  rates: new Map(),
  settings: {
    rate: "168",
    target: "10",
    boxPrice: "150000",
    pedidosya: "",
    ubereats: "",
    shipments: [],
  },
  inputs: [
    {
      id: "milk",
      available: "3000.000000",
      purchasable: true,
      size: "12000.000000",
    },
  ],
  expected: "100",
  buffer: "0",
  useStock: false,
  edits: {},
  ...x,
});
it("separa consumo de compra, redistribuye por volumen y descuenta solo cuando se pide", () => {
  expect(weeklyPurchases(opts())).toMatchObject({
    cost: "33800.00",
    spend: "40560.00",
    rows: [{ packs: "2", usage: "20.000000", buy: "24.000000" }],
  });
  const plan = opts({
    expected: "50",
    useStock: true,
    buffer: "20",
    edits: { milk: { pack: "5", stock: "2" } },
  });
  expect(weeklyPurchases(plan)).toMatchObject({
    spend: "16900.00",
    cost: "16900.00",
    rows: [{ target: "12.000000", packs: "2", buy: "10.000000" }],
  });
  expect(weeklyPurchases({ ...plan, buffer: "-2" })).toBeNull();
  expect(
    weeklyPurchases({ ...plan, edits: { milk: { pack: "0" } } })?.invalid,
  ).toBe(1);
});
it("calcula cobertura, fecha de pedido con reserva y subtotales sin inventar proveedor ni costo", () => {
  const plan = opts({
    inputs: [
      {
        ...opts().inputs[0],
        today: "2026-12-29",
        supplier: "Lácteos",
        available: "40000.000000",
      },
    ],
    buffer: "20",
  });
  const all = weeklyPurchases(plan)!;
  expect(all.rows[0]).toMatchObject({
    coverage: null,
    orderOn: null,
    supplier: "Lácteos",
  });
  const net = weeklyPurchases({ ...plan, useStock: true })!;
  expect(net.rows[0]).toMatchObject({
    coverage: 14,
    orderOn: "2027-01-07",
    buy: "0.000000",
  });
  expect(
    weeklyPurchases({ ...plan, useStock: true, leadDays: "-1" }),
  ).toBeNull();
  expect(
    weeklyPurchases({
      ...plan,
      useStock: true,
      edits: { milk: { stock: "0" } },
    })?.rows[0],
  ).toMatchObject({ coverage: 0, orderOn: "2026-12-29" });
  const unknown = weeklyPurchases(opts({ rates: new Map([["milk", null]]) }))!;
  const totals = groupWeeklySpend([...all.rows, ...unknown.rows, ...net.rows]);
  expect(totals.get("Lácteos")).toEqual({ total: 4056000n, partial: false });
  expect(totals.get("Sin proveedor")).toEqual({ total: 0n, partial: true });
});

it("descuenta una preparación disponible solo una vez antes de requerir sus insumos", () => {
  const plan = opts({ useStock: true });
  plan.items.push({
    ...raw,
    id: "prep",
    preparation: {
      yieldQuantity: "1000.000000",
      parts: [{ itemId: "milk", quantity: "500.000000" }],
    },
  });
  plan.inputs.push({
    id: "prep",
    available: "6000.000000",
    size: null,
    purchasable: false,
  });
  plan.results[0].parts = [{ itemId: "prep", quantity: "200.000000" }];
  plan.sales = [
    { id: "drink", name: "A", units: 20 },
    { id: "drink", name: "B", units: 80 },
  ];
  expect(weeklyPurchases(plan)).toMatchObject({
    rows: [{ usage: "10.000000", target: "7.000000", packs: "1" }],
    cost: "16900.00",
    spend: "20280.00",
  });
  expect(plan.inputs[1].available).toBe("6000.000000");
});
it("respeta los lotes importados y evita sumar la tapa o el flete dos veces", () => {
  const plan = opts();
  plan.settings.shipments = [
    {
      boxes: "2",
      freight: "160000",
      lines: [
        { itemId: "cup", quantity: "1000", currency: "BOB", amount: "2600" },
      ],
    },
  ];
  plan.settings.importCosts = [
    { itemId: "cup", mode: "shipment" },
    { itemId: "all-pearls", mode: "box", kgPerBox: "24", freightArs: "" },
  ];
  plan.items = [
    { ...raw, id: "cup", unit: "unit", pack: "cup" },
    { ...raw, id: "lid", unit: "unit", pack: "lid", cost: null },
    ...["mango", "mora"].map((id) => ({
      ...raw,
      id,
      unit: "g",
      pack: "pearls" as const,
    })),
  ];
  plan.results[0].parts = plan.items.map((i) => ({
    itemId: i.id,
    quantity: i.pack === "pearls" ? "15.000000" : "1.000000",
  }));
  plan.inputs = plan.items.map((i) => ({
    id: i.id,
    available: "0.000000",
    size: null,
    purchasable: true,
  }));
  plan.rates = new Map([
    ["cup", "596.800000"],
    ["mango", "20.110000"],
    ["mora", "20.110000"],
  ]);
  expect(weeklyPurchases(plan)).toMatchObject({
    missing: 0,
    cost: "120010.00",
    spend: "1079440.00",
    rows: [
      { packText: "1000", spend: "596800.00" },
      { id: "all-pearls", packText: "24", spend: "482640.00" },
    ],
  });
  // Two hundred cups only make fifty sets if fifty lids are available.
  plan.inputs[0].available = "200.000000";
  plan.inputs[1].available = "50.000000";
  plan.inputs[2].available = "3000.000000";
  expect(weeklyPurchases({ ...plan, useStock: true })).toMatchObject({
    cost: "120010.00",
    spend: "596800.00",
    rows: [
      { stockText: "50", packs: "1" },
      { id: "all-pearls", stockText: "3", packs: "0" },
    ],
  });
});
it("señala coberturas parciales y costos pendientes", () => {
  const plan = opts({ items: [{ ...raw, cost: null }] });
  plan.sales.push({ id: "", name: "No vinculado", units: 1 });
  expect(weeklyPurchases(plan)).toMatchObject({
    skipped: ["No vinculado"],
    partial: true,
    missing: 1,
    unpricedPurchases: 1,
    rows: [{ spend: null }],
  });
});
it("reproduce el Frozen de Fudo y mantiene el precio final al probar ambas tasas en cero", () => {
  const frozen = (vatRate: string, iibbRate: string) =>
    recommendPrice(
      {
        productId: "f",
        vatRate,
        channels: [{ id: "counter", enabled: true, finalBase: "5400.00" }],
        finalUnits: 1,
        overhead: {
          month: "2026-12",
          budgetTotal: "15000000.00",
          expectedUnits: 6360,
          iibbRate,
        },
        methods: [],
        basis: { cost: "2722.168435", labels: [], extras: { counter: "0.00" } },
        groups: [],
      },
      "counter",
      "0.00",
      "10.00",
    );
  const a = frozen("21.00", "4.00");
  expect(a).toMatchObject({
    netPrice: "4462.81",
    vat: "937.19",
    grossMargin: "1740.64",
    grossMarginPercent: "39.00",
    markupPercent: "63.94",
    iibb: "178.51",
    contribution: "1562.13",
    contributionPercent: "35.00",
  });
  expect(
    salesByProduct(
      [{ id: "f", units: 517 }],
      [{ id: "f", contribution: a.contribution }],
    ).get("f")?.total,
  ).toBe("807621.21");
  expect(frozen("0.00", "0.00")).toMatchObject({
    netPrice: "5400.00",
    price: "5400.00",
    contribution: "2677.83",
  });
});
