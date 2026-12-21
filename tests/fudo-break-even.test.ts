import { expect, it } from "vitest";
import { breakEven } from "@/modules/fudo/break-even";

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
