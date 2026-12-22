import { expect, it } from "vitest";
import { recommendPrice, percentInput } from "@/modules/pricing/recommend";
import {
  estimateProfitability,
  type ProfitabilityData,
} from "@/modules/pricing/product-profitability";
const data: ProfitabilityData = {
  productId: "kybo-tea",
  vatRate: "21.00",
  finalUnits: 1,
  methods: [],
  channels: [
    { id: "counter", enabled: true, finalBase: "12100.00" },
    { id: "pedidosya", enabled: true, finalBase: "15500.00" },
  ],
  basis: {
    cost: "5000.000000",
    extras: { counter: "0.00", pedidosya: "0.00" },
    labels: [],
  },
  groups: [],
  overhead: {
    month: "2026-12",
    budgetTotal: "3000000.00",
    expectedUnits: 3000,
    iibbRate: "2.00",
  },
};
it("calcula el objetivo sobre el neto y no sugiere bajar un precio que lo cumple", () => {
  const advice = recommendPrice(data, "counter", "3.00", "20.00");
  expect(advice).toMatchObject({
    status: "keep",
    price: "12100.00",
    margin: "3437.00",
    marginPercent: "34.37",
    costLimit: "6437.00",
    floor: "7700.00",
    suggestedBase: "12100.00",
  });
});
it("ofrece dos acciones y verifica el resultado con el motor del catálogo", () => {
  const sample = { ...data, basis: { ...data.basis, cost: "8000.000000" } };
  const advice = recommendPrice(sample, "counter", "3.00", "20.00");
  expect(advice).toMatchObject({
    status: "review",
    saving: "1563.00",
    suggestedBase: "14700.00",
    margin: "437.00",
  });
  const projected = estimateProfitability(
    {
      ...sample,
      methods: [{ id: "debit", name: "Débito", percent: "3.00" }],
      channels: [
        { id: "counter", enabled: true, finalBase: advice.suggestedBase },
      ],
    },
    "counter",
    {},
  );
  expect(
    Number(projected.methods[0].marginAfterOverhead),
  ).toBeGreaterThanOrEqual(Number(projected.netPrice) * 0.2);
  expect(advice.projectedMargin).toBe(projected.methods[0].marginAfterOverhead);
});
it("informa una pérdida aunque todavía no se haya definido el margen objetivo", () => {
  const sample = { ...data, basis: { ...data.basis, cost: "10000.000000" } };
  expect(recommendPrice(sample, "counter", "3.00", null)).toMatchObject({
    margin: "-1563.00",
    status: "loss",
    suggestedFinal: null,
  });
});
it("una comisión de plataforma se aplica una vez y nunca se infiere de la tarjeta", () => {
  expect(recommendPrice(data, "pedidosya", null, "20.00").status).toBe(
    "pending",
  );
  expect(recommendPrice(data, "pedidosya", "30.00", "20.00")).toMatchObject({
    commission: "4650.00",
    price: "15500.00",
  });
  expect(recommendPrice(data, "pedidosya", "80.00", "20.00").status).toBe(
    "unreachable",
  );
});
it("deja explícitos los datos pendientes y conserva solo las estimaciones posibles", () => {
  for (const partial of [
    { overhead: undefined },
    { vatRate: null },
    { basis: { ...data.basis, cost: null } },
    { overhead: { ...data.overhead!, expectedUnits: null } },
    { overhead: { ...data.overhead!, iibbRate: null } },
  ])
    expect(
      recommendPrice({ ...data, ...partial }, "counter", "0.00", "20.00"),
    ).toMatchObject({ status: "pending", suggestedBase: null });
  expect(
    recommendPrice(
      { ...data, overhead: undefined },
      "counter",
      "0.00",
      "20.00",
    ),
  ).toMatchObject({ cost: "5000.000000", margin: null, price: "12100.00" });
  expect(
    recommendPrice({ ...data, vatRate: null }, "counter", "0.00", "20.00")
      .price,
  ).toBe("12100.00");
  expect(
    recommendPrice(data, "counter", "0.00", null).suggestedBase,
  ).toBeNull();
});
it("un combo computa unidades, recargos y costos de cada alternativa sin sumarlos dos veces", () => {
  const combo = {
    ...data,
    finalUnits: 2,
    channels: [{ id: "counter" as const, enabled: true, finalBase: "3000.00" }],
    basis: { cost: "0.000000", extras: { counter: "0.00" }, labels: [] },
    groups: [
      {
        id: "drinks",
        name: "Bebida",
        quantity: 2,
        options: [
          {
            id: "shake",
            name: "Shake",
            basis: {
              cost: "2000.000000",
              extras: { counter: "500.00" },
              labels: [],
            },
          },
        ],
      },
    ],
  };
  expect(recommendPrice(combo, "counter", "3.00", "20.00")).toMatchObject({
    status: "loss",
    cost: "4000.000000",
    overhead: "2000.000000",
    price: "4000.00",
    suggestedBase: "8800.00",
    suggestedFinal: "9800.00",
  });
});
it("respeta ceros explícitos, redondeo hacia arriba y coma decimal", () => {
  expect(percentInput("0")).toBe("0.00");
  expect(percentInput("18,25")).toBe("18.25");
  for (const value of ["", "-5", "1,999", "100,1", "abc"])
    expect(percentInput(value)).toBeNull();
  const simple = {
    ...data,
    basis: { ...data.basis, cost: "800.000001" },
    vatRate: "0.00",
    channels: [{ id: "counter" as const, enabled: true, finalBase: "0.00" }],
    overhead: { ...data.overhead!, budgetTotal: "0.00", iibbRate: "0.00" },
  };
  expect(recommendPrice(simple, "counter", "0.00", "20.00")).toMatchObject({
    status: "loss",
    marginPercent: null,
    suggestedBase: "1100.00",
  });
});

it("distingue un aporte positivo de un resultado negativo por el reparto de gastos", () => {
  const can = {
    ...data,
    channels: [{ id: "counter" as const, enabled: true, finalBase: "1700.00" }],
    basis: { ...data.basis, cost: "800.000000" },
    overhead: {
      month: "2026-12",
      budgetTotal: "15000000.00",
      expectedUnits: 3000,
      iibbRate: "4.00",
    },
  };
  const advice = recommendPrice(can, "counter", "0.00", "10.00");
  expect(advice).toMatchObject({
    contribution: "548.76",
    contributionPercent: "39.06",
    margin: "-4451.24",
  });
  expect(
    recommendPrice(
      { ...can, overhead: { ...can.overhead, expectedUnits: null } },
      "counter",
      "0.00",
      null,
    ),
  ).toMatchObject({ contribution: "548.76", margin: null });
  expect(
    recommendPrice(
      { ...can, overhead: { ...can.overhead, iibbRate: null } },
      "counter",
      "0.00",
      null,
    ).contribution,
  ).toBeNull();
});
