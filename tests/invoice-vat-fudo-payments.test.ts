import { expect, it } from "vitest";
import { parseFudoRows, reportInput } from "@/modules/fudo/report";
import { summarizePeriod, periodBounds } from "@/modules/fudo/period";
import { periodResult } from "@/modules/fudo/period-result";
import { projectMonth } from "@/modules/fudo/break-even";
import {
  referenceRates,
  terminalInput,
  type TerminalSettings,
} from "@/modules/fudo/payments";
import {
  invoiceLines,
  landed,
  totalOf,
  priceFromInvoice,
} from "@/modules/pricing/invoices";
import {
  splitInvoiceVat,
  vatInput,
  type VatDraft,
} from "@/modules/pricing/invoice-vat";
import type { CostSettings, Ingredient } from "@/modules/pricing/shipments";

const vat: VatDraft = {
  basis: "gross",
  rate: "21.00",
  rates: ["21.00"],
  creditable: true,
  shippingRate: "21.00",
};
const milk = { name: "Leche", id: "milk", unit: "ml" } as Ingredient;
const lines = invoiceLines(
  [{ itemId: "milk", quantity: "12", unit: "ml", amount: "14520" }],
  [milk],
  "1452.00",
);
it("Factura A conserva el bruto y separa insumo y flete al cotizar", () => {
  const gross = splitInvoiceVat(lines, "1452.00", "15972.00", vat);
  expect(gross.vat).toMatchObject({
    net: "13200.00",
    shippingTax: "252.00",
    tax: "2772.00",
    cost: "13200.00",
  });
  expect(totalOf(gross.lines, gross.shipping)).toBe("15972.00");
  expect(landed(gross.lines[0])).toBe("1100.000000");
  expect(
    priceFromInvoice(
      gross.lines[0],
      { shipments: [] } as unknown as CostSettings,
      milk,
    )?.[0].amount,
  ).toBe("13200");
  const without = splitInvoiceVat(lines, "1452.00", null, {
    ...vat,
    creditable: false,
  });
  expect(landed(without.lines[0])).toBe(landed(lines[0]));
  expect(without.vat?.credit).toBe("0.00");
  expect(splitInvoiceVat(lines, "1452.00", null).vat).toBeNull();
  expect(() =>
    splitInvoiceVat(lines, "1452.00", null, { ...vat, printed: "4000" }),
  ).toThrow(/IVA/);
  expect(vatInput.safeParse({ ...vat, credit: "900.00" }).success).toBe(false);
});
it("calcula tasas mixtas y conserva cada centavo del envío", () => {
  const detail = ["100", "100", "100"].map((amount, i) => ({
    ...lines[0],
    itemId: String(i),
    amount: amount + ".00",
  }));
  const split = splitInvoiceVat(detail, "1.00", null, {
    ...vat,
    basis: "net",
    rates: ["21.00", "10.50", "0.00"],
  });
  expect(split.vat).toMatchObject({
    net: "301.00",
    tax: "31.71",
    cost: "301.00",
  });
  expect(totalOf(split.lines, split.shipping)).toBe("332.71");
  expect(
    split.lines.reduce(
      (s, l) => s + Math.round(Number(l.vat?.credit) * 100),
      0,
    ),
  ).toBe(3171);
  expect(
    splitInvoiceVat([], "0.00", "121.00", { ...vat, rates: [] }).vat?.tax,
  ).toBe("21.00");
  expect(() =>
    splitInvoiceVat([], "0.00", "121.00", { ...vat, rates: [], printed: "31" }),
  ).toThrow();
});
const config: TerminalSettings = {
  since: "2026-12-09",
  rates: referenceRates,
  debitTerm: "2",
  creditTerm: "2",
};
const bounds = periodBounds("2026-12-29", { period: "month" });
const time = [
  ["Fecha", "Hora", "Ventas", "Cantidad de ventas"],
  ["08/12/2026", "14", "200", "1"],
  ["09/12/2026", "13", "800", "2"],
];
const details = [
  ["Fecha", "Medio de pago", "Ventas", "Cantidad de ventas"],
  ["08/12/2026", "Qr", "200", "1"],
  ["09/12/2026", "QR", "100", "1"],
  ["09/12/2026", "Tarj. Débito", "100", "1"],
  ["09/12/2026", "Tarj. Crédito", "100", "1"],
  ["09/12/2026", "Efectivo", "500", "1"],
];
const source = { ...parseFudoRows(time, details), links: [] };
it("no suma los tickets partidos ni aplica arancel al efectivo o a fechas anteriores", () => {
  const p = summarizePeriod(bounds, [source, source], [], config);
  expect(p.recorded).toMatchObject({ gross: "1000.00", tickets: 3 });
  expect(p.payments).toMatchObject({
    prior: "200.00",
    processed: "300.00",
    fee: "9.28",
    vat: "1.95",
    charge: "11.23",
    pending: "0.00",
    reconciled: true,
  });
  expect(
    terminalInput.safeParse({
      ...config,
      rates: { ...referenceRates, qr: "-3" },
    }).success,
  ).toBe(false);
  expect(
    reportInput.safeParse({
      kind: "products",
      rows: source.rows,
      payments: source.payments,
    }).success,
  ).toBe(false);
  expect(() =>
    parseFudoRows(time, [details[0], ["15/12/2026", "QR", "200", "2"]]),
  ).toThrow();
  expect(parseFudoRows(time).payments).toBeUndefined();
});
it("detecta días sin medios, cortes cruzados y cobros por identificar", () => {
  const updated = { ...parseFudoRows(time.slice(0, 2)), links: [] };
  expect(
    summarizePeriod(bounds, [updated, source], [], config).payments,
  ).toMatchObject({ covered: 1, reconciled: false });
  const partial = { ...parseFudoRows(time, details.slice(0, 4)), links: [] };
  expect(
    summarizePeriod(bounds, [partial], [], config).payments?.reconciled,
  ).toBe(false);
  const other = {
    ...parseFudoRows(time, [
      ...details.slice(0, 5),
      ["09/12/2026", "Tarjeta", "500", "1"],
    ]),
    links: [],
  };
  expect(summarizePeriod(bounds, [other], [], config).payments?.pending).toBe(
    "500.00",
  );
  const shifted = {
    ...parseFudoRows(time, [
      details[0],
      ["08/12/2026", "Qr", "201", "1"],
      ...details.slice(2, 5),
      ["09/12/2026", "Efectivo", "499", "1"],
    ]),
    links: [],
  };
  expect(summarizePeriod(bounds, [shifted], [], config).payments).toMatchObject(
    { reconciled: true, differences: [{ delta: "1.00" }, { delta: "-1.00" }] },
  );
  expect(
    summarizePeriod({ ...bounds, from: config.since }, [shifted], [], config)
      .payments?.reconciled,
  ).toBe(false);
});
it("sustituye una sola vez la comisión del simulador, con proyección proporcional", () => {
  const groups = [{ id: "c", name: "Cafe", units: 1, amount: 10000 }];
  const period = summarizePeriod(
    bounds,
    [
      {
        kind: "products",
        rows: [{ ...groups[0], day: config.since }],
        links: [],
      },
    ],
    [],
    config,
  );
  expect(
    periodResult(
      period,
      groups,
      [{ id: "c", cost: "10.000000", vatRate: "0.00" }],
      { fee: "9.00", iibb: "0.00", budget: "0.00", paymentFee: "2.00" },
    ).figures,
  ).toMatchObject({ commission: "2.00", contribution: "88.00" });
  const model = projectMonth(
    groups,
    [
      {
        id: "c",
        price: "100.00",
        netPrice: "100.00",
        iibb: "0.00",
        commission: "9.00",
        contribution: "81.00",
      },
    ],
    "0.00",
    "100.00",
    2,
    30,
    null,
    undefined,
    { fee: "2.00", gross: "100.00" },
  );
  expect(model?.breakdown).toMatchObject({
    commission: "120.00",
    supplies: "600.00",
  });
});
