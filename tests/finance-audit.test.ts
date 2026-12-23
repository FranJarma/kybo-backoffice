import { it, expect } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { readInvoiceText } from "../src/modules/pricing/scan-invoice";
import {
  invoiceLines,
  landed,
  toReceiptLine,
  totalOf,
  priceFromInvoice,
} from "../src/modules/pricing/invoices";
import {
  quoteShipments,
  type Ingredient,
} from "../src/modules/pricing/shipments";
import { type Period, reconcile } from "../src/modules/pricing/reconciliation";
import { recommendPrice } from "../src/modules/pricing/recommend";
import { projectMonth } from "../src/modules/fudo/break-even";
import type { RecipeResult } from "../src/modules/pricing/comparison";
import { workbook } from "../src/lib/xlsx";
import { costBook, recipeBook } from "../src/modules/pricing/excel";

const milk: Ingredient = {
  name: "Leche",
  unit: "ml",
  id: "a",
  cost: "1.690000",
  source: "inventory",
};
const data = {
  productId: "p",
  vatRate: "21.00",
  finalUnits: 1,
  methods: [],
  channels: [{ id: "counter" as const, enabled: true, finalBase: "12100.00" }],
  basis: { cost: "5000.000000", extras: { counter: "0.00" }, labels: [] },
  groups: [],
  overhead: {
    month: "2026-12",
    budgetTotal: "10000.00",
    expectedUnits: 10,
    iibbRate: "4.00",
  },
};
const advice = recommendPrice(data, "counter", "2.00", "10.00");
it("separa margen sin IVA, markup, aporte y ganancia después de fijos", () => {
  expect(advice).toMatchObject({
    grossMargin: "5000.00",
    grossMarginPercent: "50.00",
    markupPercent: "100.00",
    contribution: "4358.00",
    margin: "3358.00",
  });
  for (const cost of [null, "0.000000"])
    expect(
      recommendPrice(
        { ...data, basis: { ...data.basis, cost } },
        "counter",
        "0.00",
        "0.00",
      ).markupPercent,
    ).toBeNull();
  const p = projectMonth(
    [{ id: "a", units: 1 }],
    [{ id: "a", ...advice }],
    "10000.00",
    "12100.00",
    2,
    1,
  )!;
  expect(p.breakdown).toEqual({
    iibb: "800.00",
    commission: "484.00",
    supplies: "10000.00",
  });
  expect(p.variables).toBe("11284.00");
});
it("lee números argentinos sin confundir subtotal, IVA y total ni asumir el contenido de una caja", () => {
  const text =
    "COSALTA\nFactura 0001-00001234\n23/12/2026\n12 L Leche 20.280,00\nSubtotal 20.280,00\nIVA 3.520,00\nTOTAL $ 20.280,00";
  const v = readInvoiceText(text, [milk]);
  expect(v).toMatchObject({
    day: "2026-12-23",
    number: "0001-00001234",
    total: "20280,00",
    vendor: "COSALTA",
    balanced: true,
  });
  expect(
    readInvoiceText("12 L Leche 20.280,00\nEnvio 120,00\nTOTAL 20.400,00", [
      milk,
    ]),
  ).toMatchObject({ shipping: "120,00", balanced: true });
  expect(v.lines[0]).toMatchObject({ itemId: "a", quantity: "12" });
  expect(
    readInvoiceText("1 caja de Leche 1.690,00", [milk]).lines[0].quantity,
  ).toBe("");
  expect(readInvoiceText("TOTAL 12.300,10", [milk]).balanced).toBe(false);
});
const draft = { itemId: "a", unit: "ml", quantity: "12", amount: "20.280,00" };
const [line] = invoiceLines([draft], [milk], "120.00");
it("incluye flete una vez, convierte litros a ml y usa una cotización explícita", () => {
  expect(line.baseQuantity).toBe("12000.000000");
  expect(landed(line)).toBe("1700.000000");
  expect(toReceiptLine(line).unitPrice).toBe("1,69");
  expect(totalOf([line], "120.00")).toBe("20400.00");
  const settings = {
    rate: "168",
    boxPrice: "",
    target: "10",
    pedidosya: "",
    ubereats: "",
    shipments: [],
  };
  const local = priceFromInvoice(line, settings, milk)!;
  expect(
    quoteShipments({ ...settings, local }, [milk]).overrides.get("a"),
  ).toBe("1.700000");
  expect(() =>
    invoiceLines([{ ...draft, unit: "g" }], [milk], "0.00"),
  ).toThrow();
});
const period: Period = {
  from: "2026-12-20",
  to: "2026-12-21",
  today: "2026-12-23",
  groups: [{ name: "Latte", units: 10, amount: 120000 }],
  units: 10,
  days: 2,
  links: [],
  invoices: [
    {
      kind: "historical",
      id: "i",
      vendor: "Cosalta",
      concept: "",
      day: "2026-12-21",
      total: "20400.00",
      number: "abc",
      shipping: "120.00",
      photo: false,
      lines: [line],
    },
    {
      kind: "expense",
      id: "e",
      day: "2026-12-20",
      concept: "Luz",
      vendor: "Otro",
      total: "1000.00",
      number: "b",
      shipping: "0.00",
      photo: false,
      lines: [],
    },
  ],
  counts: [
    { id: "a", opening: true, qty: "1000.000000", unit: "ml" },
    { id: "a", opening: false, qty: "9500.000000", unit: "ml" },
  ],
};
const result: RecipeResult = {
  product: { name: "Latte", channels: [], id: "p", vatRate: "21.00" },
  parts: [{ itemId: "a", quantity: "300.000000" }],
  advice,
  issues: [],
  recipe: { lines: [], cost: null, base: null, missing: [], references: [] },
  labels: [],
};
it("concilia sólo lo contado y separa gastos sin stock", () => {
  const test = (p: Period) => reconcile(p, [result], [milk], new Map());
  expect(test(period)).toMatchObject({
    spent: "20400.00",
    estimated: "5070.00",
    actual: "5915.00",
    difference: "845.00",
    measured: 1,
  });
  expect(test({ ...period, groups: [], units: 0 })).toMatchObject({
    actual: "5915.00",
    estimated: null,
    difference: null,
  });
  expect(test({ ...period, counts: [] })).toMatchObject({
    actual: null,
    difference: null,
  });
  expect(
    test({
      ...period,
      counts: period.counts.map((x) => ({
        ...x,
        qty: x.opening ? x.qty : "20000.000000",
      })),
    }).rows[0].negative,
  ).toBe(true);
});
it("exporta columnas numéricas, guía, opciones y texto literal en libros de Excel", () => {
  const data = unzipSync(workbook(costBook([result], "Mostrador")));
  expect(strFromU8(data["xl/worksheets/sheet1.xml"])).toContain("<v>0.5</v>");
  const info = recipeBook({
    name: "=1+1",
    id: "a",
    versionId: "b",
    revision: 2,
    kind: "product",
    targetId: "p",
    baseUnit: "unit",
    compositionModel: "legacy",
    yieldQuantity: "1.000000",
    archived: false,
    versions: [],
    lines: [],
    notes: null,
    preparation: {
      steps: ["Batir & servir"],
      observations: "",
      estimatedMinutes: 5,
    },
    cost: {
      totalCost: "10.000000",
      unitCost: "10.000000",
      missing: [],
      lines: [],
    },
  });
  const sheet = strFromU8(
    unzipSync(workbook(info))["xl/worksheets/sheet1.xml"],
  );
  expect(sheet).toContain("Batir &amp; servir");
  expect(sheet).not.toContain("<f>");
  expect(sheet).toContain("=1+1");
});
