import { expect, it } from "vitest";
import {
  periodBounds,
  summarizePeriod,
  type ReportSource,
} from "@/modules/fudo/period";
import { periodResult } from "@/modules/fudo/period-result";
import {
  mappingInput,
  matchProducts,
  salesImpact,
  type HistoricalCost,
} from "@/modules/fudo/report";
import { breakEven, projectMonth } from "@/modules/fudo/break-even";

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

it("keeps historical costs local to each import, even when a name is reused or two reports overlap", () => {
  const history: HistoricalCost = {
    cost: "30.000000",
    vatRate: "21.00",
    estimated: true,
    note: "Proveedor",
  };
  const earlier = {
    ...source("products", [product(first), product(last, 50000)]),
    links: [{ name: "Latte", id: "", history }],
  };
  const period = summarizePeriod(
    range,
    [source("products", [product(last)]), earlier],
    [],
  );
  const mix = matchProducts(period.groups, products, period.links);
  expect(mix).toHaveLength(2);
  expect(mix.find((x) => x.history)).toMatchObject({
    id: "",
    units: 1,
    history,
  });
  expect(
    salesImpact(mix, [{ ...quotes[0], suggested: "130.00" }]),
  ).toMatchObject({ covered: 2, cost: "50.00", priced: 1, baseline: "121.00" });
  expect(periodResult(period, mix, quotes, settings)).toMatchObject({
    covered: 2,
    missing: 0,
    extrapolated: false,
    figures: { sales: "242.00", supplies: "50.00", profit: "117.16" },
  });
  expect(
    breakEven(
      mix,
      quotes,
      settings.budget,
      settings.iibb,
      settings.fee,
      null,
      null,
    ),
  ).toMatchObject({ units: 2, gross: "242.00" });
  expect(
    periodResult(period, mix, [{ ...quotes[0], vatRate: "0.00" }], {
      ...settings,
      vatOverride: "0.00",
    }).figures?.vat,
  ).toBe("0.00");
  expect(history.vatRate).toBe("21.00");
});
it("uses a positive six-place historical cost and a valid VAT rate only instead of a catalog link", () => {
  const history: HistoricalCost = {
    cost: "2000.000000",
    vatRate: "21.00",
    estimated: true,
  };
  const link = { name: "Cookie", id: "", history };
  expect(mappingInput.parse([link])).toEqual([link]);
  expect(
    mappingInput.safeParse([
      { ...link, id: "38cbc675-f499-4a25-ac05-35565dcc4462" },
    ]).success,
  ).toBe(false);
  for (const patch of [
    { cost: "0.000000" },
    { cost: "2000" },
    { cost: "-1.000000" },
    { vatRate: "0" },
    { vatRate: "25.00" },
    { estimated: "yes" },
  ])
    expect(
      mappingInput.safeParse([{ ...link, history: { ...history, ...patch } }])
        .success,
    ).toBe(false);
  const sales = [{ name: "Cookie", amount: 750000, units: 2 }];
  const matches = matchProducts(sales, [], [link]);
  expect(salesImpact(matches, [])).toMatchObject({
    covered: 2,
    priced: 0,
    cost: "4000.00",
  });
  expect(matchProducts(sales, [], [])[0].history).toBeUndefined();
});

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
