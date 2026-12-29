import { it, expect } from "vitest";
import {
  compareConsumption,
  countIntervals,
  measureCounts,
  reportDays,
  type Reading,
} from "@/modules/pricing/consumption-control";
import { six } from "@/modules/inventory/decimal";
import type { Ingredient } from "@/modules/pricing/shipments";
import type { Invoice } from "@/modules/pricing/invoices";

const milk: Ingredient = {
  id: "m",
  name: "Leche",
  unit: "ml",
  cost: "1.690000",
  source: "inventory",
};
const reading = (
  day: string,
  qty: number,
  phase: Reading["phase"] = "opening",
  patch: Partial<Reading> = {},
): Reading => ({
  id: "m",
  day,
  phase,
  qty: six(BigInt(qty) * 1000000n),
  station: false,
  unit: "ml",
  thresholds: null,
  movements: {},
  ...patch,
});
const purchase: Invoice = {
  id: "c",
  vendor: "Cosalta",
  day: "2026-12-22",
  kind: "historical",
  number: "1",
  concept: "",
  photo: false,
  total: "202800.00",
  shipping: "0.00",
  lines: [
    {
      itemId: "m",
      unit: "ml",
      name: "Leche",
      baseQuantity: "120000.000000",
      amount: "202800.00",
      freight: "0.00",
    },
  ],
};
const start = reading("2026-12-22", 5000);
it("elige los extremos exactos del período sin usar lecturas vecinas ni cruzar insumos", () => {
  const bounds = { from: start.day, to: "2026-12-29" };
  const controls = [
    reading("2026-12-21", 5000, "closing"),
    start,
    reading("2026-12-29", 4000, "opening", { id: "other" }),
    reading("2026-12-29", 6000, "opening"),
    reading("2026-12-29", 3000, "closing"),
    reading("2026-12-30", 2000, "opening"),
  ];
  expect(
    measureCounts(countIntervals(controls, bounds), [purchase]),
  ).toMatchObject([
    {
      id: "m",
      from: start.day,
      to: bounds.to,
      used: "122000.000000",
      problem: "",
    },
  ]);
  expect(countIntervals(controls)[0]).toMatchObject({
    from: "2026-12-29",
    to: "2026-12-29",
  });
});
const latte = {
  product: { id: "p", name: "Latte", channels: [], vatRate: "21.00" },
  issues: [],
  parts: [{ itemId: "m", quantity: "200.000000" }],
};
it("sólo considera cerrado un día vacío dentro del informe cuando se confirma", () => {
  const days = reportDays(
    [
      {
        from: "2026-12-24",
        to: "2026-12-26",
        links: [],
        rows: ["2026-12-24", "2026-12-26"].map((day) => ({
          day,
          name: "Latte",
          units: 10,
          amount: 1,
        })),
      },
    ],
    "2026-12-23",
    "2026-12-27",
  );
  expect(days).toHaveLength(3);
  expect(days.find((d) => d.day === "2026-12-25")?.rows).toEqual([]);
  const readings = [
    reading("2026-12-24", 5000),
    reading("2026-12-26", 1000, "closing"),
  ];
  const input = {
    catalog: ["m"],
    latestReport: "2026-12-26",
    today: "2026-12-29",
    days,
    measurements: measureCounts(countIntervals(readings), []),
  };
  const compare = (closed: string[]) =>
    compareConsumption(input, [milk], [latte], new Map(), closed)[0];
  expect(compare([])).toMatchObject({ diff: null, missingDays: 1 });
  expect(compare(["2026-12-25"])).toMatchObject({
    used: "4.000000",
    expected: "4.000000",
    diff: "0.000000",
  });
});
const day = (day: string, units = 100, name = "Latte") => ({
  day,
  rows: [{ name, units }],
});
function run(
  readings: Reading[],
  invoices: Invoice[] = [purchase],
  days = [day(start.day)],
) {
  const measurements = measureCounts(countIntervals(readings), invoices);
  return compareConsumption(
    {
      today: "2026-12-29",
      latestReport: null,
      catalog: ["m"],
      measurements,
      days,
    },
    [milk],
    [latte],
    new Map(),
  )[0];
}

it("usa el cierre previo y la apertura equivalente como un solo punto de partida", () => {
  const previous = reading("2026-12-21", 5000, "closing");
  expect(run([previous, start])).toMatchObject({
    first: "5.000000",
    problem: "Falta otro conteo",
    used: null,
    diff: null,
  });
  const end = reading("2026-12-22", 102000, "closing", {
    movements: {
      waste: "-1000.000000",
      internal_use: "-500.000000",
      count: "-120000.000000",
      transfer: "0.000000",
    },
  });
  expect(
    run(
      [previous, end, start],
      [
        purchase,
        { ...purchase, kind: "expense" },
        { ...purchase, day: "2026-12-23" },
      ],
    ),
  ).toMatchObject({
    used: "23.000000",
    expected: "20.000000",
    bought: "120.000000",
    diff: "3.000000",
    pct: "15.00",
    delta: "5070.00",
    level: "critical",
    waste: "1.000000",
    internal: "0.500000",
    opening: { phase: "opening" },
    closing: { phase: "closing" },
  });
  expect(run([previous, end])).toMatchObject({
    opening: { phase: "closing" },
    used: "23.000000",
  });
});
it("recorta las aperturas semanales a días completos y preserva el signo de la diferencia", () => {
  const end = reading("2026-12-29", 6000);
  const days = Array.from({ length: 7 }, (_, i) =>
    day("2026-12-" + (22 + i), i === 0 ? 60 : 90),
  );
  const prior = reading("2026-12-15", 3000);
  expect(
    run([start, end, prior], [purchase, { ...purchase, day: end.day }], days),
  ).toMatchObject({
    from: start.day,
    to: "2026-12-28",
    used: "119.000000",
    expected: "120.000000",
    diff: "-1.000000",
    pct: "-0.83",
    delta: "-1690.00",
    level: "normal",
  });
  expect(run([start, end], [purchase], days.slice(1))).toMatchObject({
    missingDays: 1,
    partial: true,
    diff: null,
    level: "pending",
  });
  expect(run([start, end], [purchase], [])).toMatchObject({
    problem: "Falta Fudo",
    used: "119.000000",
    expected: null,
  });
});
it("no inventa consumos con faltantes, mediciones parciales o ingresos inconsistentes", () => {
  const close = reading(start.day, 1000, "closing");
  expect(run([]).problem).toBe("Sin conteos");
  for (const patch of [{ qty: null }, { station: true }, { unit: "g" }])
    expect(run([start, { ...close, ...patch }]).used).toBeNull();
  expect(run([start, reading(start.day, 6000, "closing")], [])).toMatchObject({
    problem: "Revisar ingresos",
    used: null,
    diff: null,
  });
  expect(
    run([start, close], [], [day(start.day, 2, "Desconocido")]),
  ).toMatchObject({
    used: "4.000000",
    expected: null,
    diff: null,
    skipped: ["Desconocido"],
  });
  expect(run([start, close], [{ ...purchase, kind: "receipt" }])).toMatchObject(
    { problem: "Revisar fechas de recepción", diff: null },
  );
  expect(
    run([start, reading(start.day, 0, "closing")], [], [day(start.day, 25)]),
  ).toMatchObject({ used: "5.000000", diff: "0.000000", level: "normal" });
});
it("selecciona un solo informe por día sin perder los vínculos del archivo", () => {
  const report = {
    from: start.day,
    to: start.day,
    links: [{ id: "p", name: "Leche fría" }],
    rows: [{ day: start.day, name: "Leche fría", amount: 500, units: 90 }],
  };
  const days = reportDays(
    [report, { ...report, rows: [{ ...report.rows[0], units: 500 }] }],
    start.day,
    start.day,
  );
  expect(
    run([start, reading(start.day, 107000, "closing")], [purchase], days),
  ).toMatchObject({
    used: "18.000000",
    expected: "18.000000",
    diff: "0.000000",
  });
});
it("compara preparaciones sin duplicar insumos ni descontar la producción dos veces", () => {
  const prep: Ingredient = {
    ...milk,
    id: "t",
    name: "Base",
    preparation: {
      yieldQuantity: "1000.000000",
      parts: [{ itemId: "m", quantity: "500.000000" }],
    },
  };
  const measurements = measureCounts(
    countIntervals([
      start,
      reading(start.day, 0, "closing", {
        movements: { production: "-5000.000000" },
      }),
      { ...start, id: "t" },
      reading(start.day, 1000, "closing", {
        id: "t",
        movements: { production: "6000.000000" },
      }),
    ]),
    [],
  );
  const rows = compareConsumption(
    {
      catalog: ["m", "t"],
      measurements,
      today: start.day,
      latestReport: null,
      days: [day(start.day, 50)],
    },
    [milk, prep],
    [{ ...latte, parts: [{ itemId: "t", quantity: "200.000000" }] }],
    new Map(),
  );
  expect(rows[0]).toMatchObject({ expected: "5.000000", used: "5.000000" });
  expect(rows[1]).toMatchObject({
    expected: "10.000000",
    made: "6.000000",
    used: "10.000000",
  });
});
