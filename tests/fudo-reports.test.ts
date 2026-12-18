import { expect, it } from "vitest";
import {
  parseFudoRows,
  summarizeReport,
  matchProducts,
  salesImpact,
} from "@/modules/fudo/report";
const products = [
  [
    "Fecha",
    "Categoría",
    "Sub categoría",
    "Producto",
    "Cantidades vendidas",
    "Monto total",
  ],
  ["46143", "Bubble", "Café", "Latte", "2", "10200.5"],
  ["02/05/2026", "Bubble", "Otro", "Frozen", "1", "4.900,50"],
  ["02/05/2026", "Bubble", "Café", "Latte", "1", "5100"],
];
const hours = [
  ["Fecha", "Día de la semana", "Hora", "Ventas", "Cantidad de ventas"],
  ["46235", "Saturday", "9", "16500", "1"],
  ["2026-08-01", "Saturday", "10", "45000", "2"],
];
it("reads product detail in cents, consolidates dates and isolates filters", () => {
  const data = parseFudoRows(products);
  expect(data.kind).toBe("products");
  const s = summarizeReport(data);
  expect(s).toMatchObject({
    from: "2026-05-01",
    to: "2026-05-02",
    amount: 2020100,
    units: 4,
    days: 2,
  });
  expect(s.groups[0]).toMatchObject({
    name: "Latte",
    units: 3,
    amount: 1530050,
  });
  expect(summarizeReport(data, "2026-05-02", "2026-05-02")).toMatchObject({
    amount: 1000050,
    days: 1,
    units: 2,
  });
});
it("keeps transactions separate from product quantities and rejects ambiguous or broken input", () => {
  const data = parseFudoRows(hours);
  expect(data.kind).toBe("sales");
  expect(summarizeReport(data)).toMatchObject({
    amount: 6150000,
    units: 3,
    days: 1,
    from: "2026-08-01",
  });
  for (const rows of [
    [hours[0]],
    [products[0], [...products[1].slice(0, 5), ""]],
    [products[0], ["31/02/2026", ...products[1].slice(1)]],
    [products[0], [...products[1].slice(0, 4), "1.2", "300"]],
    [["Fecha", "Medio de pago", "Ventas", "Cantidad de ventas"], hours[1]],
  ])
    expect(() => parseFudoRows(rows)).toThrow();
});
it("accepts a unique exact match, never guesses ambiguous matches, and marks uncovered sales", () => {
  const s = summarizeReport(parseFudoRows(products));
  const options = [
    { id: "A", name: "  Latté " },
    { id: "B", name: "Frozen" },
    { id: "C", name: "Frozen" },
  ];
  const matches = matchProducts(s.groups, options, []);
  expect(matches.map((m) => m.id)).toEqual(["A", ""]);
  const change = salesImpact(matches, [
    { id: "A", cost: "1400.000000", suggested: "6000.00" },
  ]);
  expect(change).toMatchObject({
    covered: 3,
    cost: "4200.00",
    gross: "15300.50",
    suggested: "18000.00",
    difference: "2699.50",
  });
  expect(
    matchProducts(s.groups, options, [
      { name: "Frozen", id: "B" },
      { name: "Latte", id: "" },
    ]).map((m) => m.id),
  ).toEqual(["", "B"]);
  expect(salesImpact(matches, [])).toMatchObject({
    covered: 0,
    cost: null,
    suggested: null,
  });
});
