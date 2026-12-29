import { expect, it } from "vitest";
import {
  breakEven,
  compareReceipts,
  projectMonth,
  salesByProduct,
  salesWeek,
} from "@/modules/fudo/break-even";

it("uses cash for the average and keeps the product difference visible", () => {
  const report = { amount: 1200000, units: 5, days: 2 };
  expect(compareReceipts(report, 3, "12500.00", "5000.00")).toEqual({
    average: "4166.67",
    perDay: "1.50",
    perTicket: "1.67",
    discrepancy: "500.00",
    targetChange: "20.00",
  });
  expect(compareReceipts(report, 3, "9900.00", "2970.00")).toMatchObject({
    discrepancy: "-2100.00",
    targetChange: "-10.00",
  });
  expect(compareReceipts(report, 3, "12000.00", null)?.targetChange).toBeNull();
  expect(compareReceipts(report, 0, "100.00", null)).toBeNull();
  expect(compareReceipts(report, 2, "0.00", null)).toBeNull();
});

const groups = [
  { id: "a", amount: 1210000, units: 2 },
  { id: "b", amount: 500000, units: 1 },
  { id: "", amount: 900000, units: 3 },
];
const quotes = [
  { id: "a", cost: "3000.000000", vatRate: "21.00" },
  { id: "b", cost: null, vatRate: "21.00" },
];

it("weights only linked sales with a known cost and separates transactions from products", () => {
  // 12100 / 1.21 - 400 tax - 242 fee - 2 x 3000 = 3358.
  expect(
    breakEven(groups, quotes, "33580.00", "4.00", "2.00", "12000.00", 10),
  ).toEqual({
    gross: "12100.00",
    units: 2,
    ratio: "27.75",
    revenue: "121000.00",
    tickets: "11",
    minimumTicket: "12100.00",
  });
});
it("does not invent rates, sales mix, ticket values or a finite target at a loss", () => {
  expect(
    breakEven(groups, quotes, "500.00", null, "0.00", null, null),
  ).toBeNull();
  expect(
    breakEven(groups, [], "500.00", "0.00", "0.00", null, null),
  ).toBeNull();
  expect(
    breakEven(groups, quotes, "500.00", "0.00", "0.00", null, null),
  ).toMatchObject({ tickets: null, minimumTicket: null });
  expect(
    breakEven(groups, quotes, "500.00", "0.00", "50.00", "12000.00", 20),
  ).toMatchObject({ revenue: null, tickets: null, minimumTicket: null });
});
it("rounds a required total up to a cent and a ticket count up to a whole sale", () => {
  const single = [{ id: "sale", amount: 100, units: 1 }];
  expect(
    breakEven(
      single,
      [{ id: "sale", cost: "0.700000", vatRate: "0.00" }],
      "1.00",
      "0.00",
      "0.00",
      "3.33",
      3,
    ),
  ).toMatchObject({
    ratio: "30.00",
    revenue: "3.34",
    tickets: "2",
    minimumTicket: "1.12",
  });
});

it("usa la última semana, compara los mismos días y separa tickets de productos", () => {
  const row = (day: string, units: number, amount: number) => ({
    name: "A",
    day,
    units,
    amount,
  });
  const sales = [row("2026-12-15", 3, 1200000), row("2026-12-21", 1, 400000)];
  const products = [
    row("2026-12-14", 7, 1400000),
    row("2026-12-15", 6, 1200000),
    row("2026-12-21", 2, 400000),
  ];
  const week = salesWeek(products, [row("2026-12-14", 1, 100000), ...sales]);
  expect(week.trend).toEqual([
    { day: "2026-12-14", tickets: 1, gross: "1000.00" },
    { day: "2026-12-15", tickets: 3, gross: "12000.00" },
    { day: "2026-12-21", tickets: 1, gross: "4000.00" },
  ]);
  expect(salesWeek(products, []).trend).toEqual([]);
  expect(week.recorded).toEqual({
    from: "2026-12-14",
    to: "2026-12-21",
    tickets: 5,
    gross: "17000.00",
    ticket: "3400.00",
  });
  expect(salesWeek(products, []).recorded).toBeNull();
  expect(week).toMatchObject({
    from: "2026-12-15",
    to: "2026-12-21",
    days: 2,
    units: 8,
    tickets: 4,
    ticket: "4000.00",
  });
  expect(salesWeek(products, sales.slice(0, 1)).tickets).toBeNull();
});
it("pondera los aportes, cubre los fijos una vez y redondea el equilibrio hacia arriba", () => {
  const groups = [
    { id: "a", units: 2 },
    { id: "b", units: 1 },
    { id: "", units: 3 },
  ];
  const quotes = [
    { id: "a", price: "100.00", netPrice: "80.00", contribution: "40.00" },
    { id: "b", price: "200.00", netPrice: "160.00", contribution: "20.00" },
  ];
  const calc = (ticket: string, visits: number, days: number) =>
    projectMonth(groups, quotes, "1000.01", ticket, visits, days);
  expect(calc("200.00", 5, 10)).toMatchObject({
    units: 3,
    average: "33.33",
    gross: "10000.00",
    profit: "1499.99",
    margin: "18.75",
    revenue: "4000.04",
    minimumTicket: "80.01",
    monthlyUnits: "31",
    dailyUnits: "4",
    monthlyTickets: "21",
    dailyTickets: "3",
  });
  expect(calc("100.00", 5, 10)?.profit).toBe("249.99");
  expect(calc("200.00", 1, 10)?.profit).toBe("-500.01");
  expect(calc("0.00", 5, 10)).toBeNull();
  expect(calc("200.00", 0, 10)).toBeNull();
  expect(calc("200.00", 1, 32)).toBeNull();
  expect(projectMonth(groups, [], "1000.00", "200.00", 5, 10)).toBeNull();
  expect(
    projectMonth(
      groups,
      quotes.map((q) => ({ ...q, contribution: "-1.00" })),
      "1000.00",
      "200.00",
      5,
      10,
    ),
  ).toMatchObject({
    revenue: null,
    dailyRevenue: null,
    monthlyTickets: null,
    profit: "-1075.00",
  });
});

it("separa el faltante de aporte de la facturación adicional y redondea las metas hacia arriba", () => {
  const groups = [
    { id: "a", units: 5 },
    { id: "b", units: 1 },
  ];
  const quotes = [
    { id: "a", price: "100.00", netPrice: "80.00", contribution: "40.00" },
  ];
  const estimate = (ticket: string, budget: string, goal: string) =>
    projectMonth(groups, quotes, budget, ticket, 2, 5, goal)!;
  const p = estimate("100.00", "500.01", "10.00");
  expect(p).toMatchObject({
    gross: "1000.00",
    netSales: "800.00",
    vat: "200.00",
    variables: "400.00",
    coverage: "80.00",
    totalContribution: "400.00",
    profit: "-100.01",
    dailyContribution: "80.00",
    dailyFixed: "100.01",
    dailyRevenue: "250.01",
    revenueGap: "250.03",
    ticketGap: "25.01",
    dailyGap: "1",
    goalTicket: "156.26",
  });
  expect(
    Number(estimate(p.goalTicket!, "500.01", "10.00").margin),
  ).toBeGreaterThanOrEqual(10);
  expect(estimate("190.00", "500.01", "10.00")).toMatchObject({
    ticketGap: "0.00",
    dailyGap: "0",
    revenueGap: "0.00",
    coverage: "152.00",
  });
  expect(estimate("100.00", "0.00", "10.00").coverage).toBeNull();
  expect(estimate("100.00", "500.01", "50.00").goalTicket).toBeNull();
  expect(estimate("100.00", "500.01", "0.00").goalTicket).toBe(p.minimumTicket);
});
it("agrupa los nombres de Fudo por producto y conserva los costos desconocidos", () => {
  const v = salesByProduct(
    [
      { id: "a", units: 5 },
      { id: "a", units: 2 },
      { id: "b", units: 1 },
      { id: "", units: 3 },
    ],
    [
      { id: "a", contribution: "548.76" },
      { id: "b", contribution: null },
    ],
  );
  expect(v.get("a")).toEqual({ sold: 7, total: "3841.32" });
  expect(v.get("b")).toEqual({ sold: 1, total: null });
  expect(v.has("")).toBe(false);
});
