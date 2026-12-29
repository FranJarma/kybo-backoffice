import { expect, it } from "vitest";
import {
  periodBounds,
  summarizePeriod,
  type ReportSource,
} from "@/modules/fudo/period";
import { periodResult } from "@/modules/fudo/period-result";
import { matchProducts } from "@/modules/fudo/report";
import { projectMonth } from "@/modules/fudo/break-even";

const today = "2026-12-29";
const range = periodBounds(today, { period: "month" });
const product = (day: string, amount = 12100, units = 1) => ({
  name: "Latte",
  day,
  amount,
  units,
});
const source = (
  kind: ReportSource["kind"],
  rows: ReportSource["rows"],
  link?: string,
): ReportSource => ({
  kind,
  rows,
  links: link === undefined ? [] : [{ name: "Latte", id: link }],
});
const quotes = [{ id: "latte", cost: "20.000000", vatRate: "21.00" }];
const settings = { budget: "310.00", fee: "2.00", iibb: "4.00" };
const products = [
  { id: "latte", name: "Latte" },
  { id: "special", name: "Otro" },
];
const first = "2026-12-04",
  last = "2026-12-21";
const data = summarizePeriod(
  range,
  [
    source("products", [product(first), product(last)]),
    source("sales", [product(first, 12000), product(last, 12000)]),
  ],
  [],
);
const groups = matchProducts(data.groups, products, data.links);

it("resolves branch-local inclusive ranges across years and leap days", () => {
  expect(range).toEqual({ from: "2026-12-01", to: today, today });
  expect(periodBounds(today, { period: "7d" }).from).toBe("2026-12-23");
  expect(periodBounds(today, { period: "30d" }).from).toBe("2026-11-30");
  expect(periodBounds("2027-01-01", { period: "previous" })).toMatchObject({
    from: "2026-12-01",
    to: "2026-12-31",
  });
  expect(periodBounds("2024-03-10", { period: "previous" }).to).toBe(
    "2024-02-29",
  );
  expect(
    periodBounds(today, { period: "custom", from: first, to: first }).to,
  ).toBe(first);
  for (const [from, to] of [
    [last, first],
    ["2026-02-29", today],
    [first, "2026-12-30"],
    ["2024-01-01", today],
    ["", today],
  ]) {
    expect(() => periodBounds(today, { period: "custom", from, to })).toThrow();
  }
  expect(() => periodBounds(today, { period: "unknown" })).toThrow();
});
it("takes all rows of the latest export per day and preserves its own mapping", () => {
  const report = summarizePeriod(
    range,
    [
      source("products", [product(last), product(last)], "special"),
      source(
        "products",
        [
          product("2026-11-30"),
          product(first),
          product(last, 5000, 20),
          product("2026-12-30"),
        ],
        "latte",
      ),
      source("sales", [product(first, 15000, 2)]),
      source("sales", [product(first, 30000, 4), product(last, 20000, 3)]),
    ],
    [],
  );
  expect(report).toMatchObject({
    units: 3,
    days: 2,
    tickets: 5,
    ticket: "70.00",
    gross: "363.00",
    recorded: { gross: "350.00" },
    calendarDays: 29,
  });
  expect(matchProducts(report.groups, products, report.links)).toMatchObject([
    { id: "special", units: 2 },
    { id: "latte", units: 1 },
  ]);
  expect(report.productDates).toEqual([first, last]);
  expect(report.trend).toHaveLength(2);
});
it("never synthesizes a ticket from unmatched days or missing reports", () => {
  const p = summarizePeriod(
    range,
    [source("products", [product(first)]), source("sales", [product(last)])],
    [],
  );
  expect(p.ticket).toBeNull();
  expect(p.recorded?.gross).toBe("121.00");
  expect(summarizePeriod(range, [], [])).toMatchObject({
    days: 0,
    units: 0,
    tickets: null,
    recorded: null,
  });
  expect(periodResult(p, [], [], settings).figures).toBeNull();
});
it("uses historical product receipts, six-decimal costs and prorates only covered days by default", () => {
  const result = periodResult(data, groups, quotes, settings);
  expect(data.recorded?.gross).toBe("240.00");
  expect(result).toMatchObject({
    covered: 2,
    fixed: { amount: "20.00" },
    figures: {
      sales: "242.00",
      net: "200.00",
      vat: "42.00",
      supplies: "40.00",
      iibb: "8.00",
      commission: "4.84",
      contribution: "147.16",
      profit: "127.16",
      margin: "63.58",
    },
  });
  expect(
    periodResult(data, groups, quotes, { ...settings, includeEmptyDays: true })
      .figures?.profit,
  ).toBe("-142.84");
  expect(
    periodResult(data, groups, quotes, { ...settings, budget: null }).figures
      ?.profit,
  ).toBeNull();
  expect(
    periodResult(data, groups, quotes, { ...settings, fee: null }).figures,
  ).toBeNull();
});
it("uses closures and budgets for their own months across a month boundary", () => {
  const p = summarizePeriod(
    periodBounds(today, { period: "30d" }),
    [source("products", [product("2026-11-30"), product(first)])],
    [
      { month: "2026-11", source: "actual", amount: "600.00" },
      { month: "2026-12", source: "budget", amount: "930.00" },
    ],
  );
  expect(periodResult(p, groups, quotes, settings).fixed.amount).toBe("50.00");
});
it("does not assign zero cost to unmapped products and only extrapolates on request", () => {
  const partial = [
    { id: "latte", units: 1, amount: 12100 },
    { id: "", units: 1, amount: 12100 },
  ];
  expect(periodResult(data, partial, quotes, settings)).toMatchObject({
    missing: 1,
    figures: { profit: null, contribution: "73.58" },
  });
  expect(
    periodResult(data, partial, quotes, { ...settings, estimateMissing: true }),
  ).toMatchObject({ extrapolated: true, figures: { profit: "127.16" } });
});
it("projects the exact daily pace before rounding and keeps simulated tickets separate", () => {
  const prices = [
    { id: "latte", price: "100.00", netPrice: "80.00", contribution: "40.00" },
  ];
  const pace = { tickets: 5, days: 3 };
  const model = projectMonth(groups, prices, "1000.00", "100.00", 2, 30, null, {
    ...pace,
    gross: "500.01",
  });
  expect(model).toMatchObject({
    gross: "5000.10",
    profit: "1000.04",
    minimumTicket: "50.00",
  });
  expect(
    projectMonth(groups, prices, "1000.00", "150.00", 2, 30, null, pace)?.gross,
  ).toBe("7500.00");
  expect(projectMonth(groups, prices, "1000.00", "150.00", 2, 30)?.gross).toBe(
    "9000.00",
  );
});
