import { expect, it } from "vitest";
import {
  quoteShipments,
  type CostSettings,
  type Ingredient,
} from "@/modules/pricing/shipments";
import { costRecipe } from "@/modules/pricing/recipe-analysis";
import { canQuoteLocally } from "@/modules/pricing/invoices";

const items: Ingredient[] = [
  {
    id: "cup",
    name: "Vaso",
    unit: "unit",
    source: "reference",
    cost: "390.000000",
    pack: "cup",
  },
  {
    id: "lid",
    name: "Tapa",
    unit: "unit",
    source: "missing",
    cost: null,
    pack: "lid",
  },
  {
    id: "pearls",
    name: "Perlas",
    unit: "g",
    source: "inventory",
    cost: "15.000000",
  },
  {
    id: "raw",
    name: "Cruda",
    unit: "g",
    source: "reference",
    cost: "9.000000",
  },
  {
    id: "cooked",
    name: "Cocida",
    unit: "g",
    source: "preparation",
    cost: "4.500000",
    preparation: {
      yieldQuantity: "2000.000000",
      parts: [{ itemId: "raw", quantity: "1000.000000" }],
    },
  },
];
const scenario: CostSettings = {
  rate: "168",
  boxPrice: "150000",
  target: "20",
  pedidosya: "",
  ubereats: "",
  shipments: [
    {
      boxes: "2",
      lines: [
        { itemId: "cup", quantity: "1000", amount: "2600", currency: "BOB" },
      ],
    },
  ],
};
const cup = { itemId: "cup", quantity: "1.000000" },
  lid = { itemId: "lid", quantity: "1.000000" };

const imports: Ingredient[] = [
  ...items,
  { ...items[2], id: "mango", pack: "pearls" },
  { ...items[2], id: "mora", pack: "pearls" },
];
const previous: CostSettings = {
  ...scenario,
  pearlsBobPerKg: "82,50",
  shipments: [
    {
      boxes: "5",
      free: "1",
      freight: "390000",
      totalBob: "4700",
      lines: [
        ...scenario.shipments[0].lines,
        { itemId: "all-pearls", quantity: "24", currency: "BOB", amount: "" },
      ],
    },
  ],
};
const finalPearls = {
  itemId: "all-pearls",
  mode: "final" as const,
  arsPerUnit: "25.000",
};

const pearlBox = {
  itemId: "all-pearls",
  mode: "box",
  kgPerBox: "24",
  freightArs: "",
} as const;

it("la caja exclusiva suma el flete por kg de todos los sabores sin volver a repartir el pedido mixto", () => {
  const settings = { ...previous, importCosts: [pearlBox] };
  const old = quoteShipments(
    { ...previous, importCosts: [finalPearls] },
    imports,
  );
  const q = quoteShipments(settings, imports);
  expect(q.errors).toEqual([]);
  expect(q.shipments).toEqual(old.shipments);
  expect(q.overrides.get("cup")).toBe("652.544680");
  expect(q.pearlBox).toEqual({
    goods: "332640.00",
    freight: "150000.00",
    total: "482640.00",
    freightPerKg: "6250.00",
    perKg: "20110.00",
  });
  for (const itemId of ["mango", "mora"]) {
    expect(q.importSources.get(itemId)).toBe("box");
    expect(q.overrides.get(itemId)).toBe("20.110000");
    expect(q.unpriced.has(itemId)).toBe(false);
    expect(
      costRecipe(
        [{ itemId, quantity: "31.578948" }],
        imports,
        q.overrides,
        q.unpriced,
      ).cost,
    ).toBe("635.052644");
  }
  const price = (patch: Partial<CostSettings>) =>
    quoteShipments({ ...settings, ...patch }, imports).overrides.get("mango");
  expect(price({ rate: "180" })).toBe("21.100000");
  expect(price({ pearlsBobPerKg: "90" })).toBe("21.370000");
  expect(price({ boxPrice: "120000" })).toBe("18.860000");
  expect(
    price({ shipments: [], importCosts: [{ ...pearlBox, kgPerBox: "12" }] }),
  ).toBe("26.360000");
  expect(
    price({
      boxPrice: "90000",
      importCosts: [{ ...pearlBox, freightArs: "120.000" }],
    }),
  ).toBe("18.860000");
  expect(price({ importCosts: [{ ...pearlBox, freightArs: "0" }] })).toBe(
    "13.860000",
  );
});
it("bloquea cajas sin peso, precio, cambio o flete y evita solapamientos", () => {
  const settings = { ...previous, shipments: [], importCosts: [pearlBox] };
  const cases: Partial<CostSettings>[] = [
    { rate: "" },
    { pearlsBobPerKg: "" },
    { boxPrice: "" },
    ...["", "0", "-1", "1,1111111"].map((kgPerBox) => ({
      importCosts: [{ ...pearlBox, kgPerBox }],
    })),
    { importCosts: [{ ...pearlBox, freightArs: "-10" }] },
    { importCosts: [pearlBox, { ...finalPearls, itemId: "mora" }] },
  ];
  for (const patch of cases)
    expect(
      quoteShipments({ ...settings, ...patch }, imports).errors.length,
    ).toBeGreaterThan(0);
});

it("el final en pesos reemplaza al mayorista para cada sabor sin tocar la factura ni sumar flete otra vez", () => {
  for (const rate of ["168", "190"]) {
    const settings = { ...previous, rate, importCosts: [finalPearls] };
    const q = quoteShipments(settings, imports);
    const original = quoteShipments({ ...previous, rate }, imports);
    expect(q.errors).toEqual([]);
    expect(q.shipments).toEqual(original.shipments);
    expect(q.overrides.get("cup")).toBe(original.overrides.get("cup"));
    for (const itemId of ["mango", "mora"]) {
      expect(q.overrides.get(itemId)).toBe("25.000000");
      expect(q.unpriced.has(itemId)).toBe(false);
      expect(q.importSources.get(itemId)).toBe("final");
      const cost = costRecipe(
        [{ itemId, quantity: "40.000000" }],
        imports,
        q.overrides,
        q.unpriced,
      );
      expect(cost.cost).toBe("1000.000000");
      expect(cost.references).toEqual([]);
    }
  }
});

it("permite finales sin pedido en kg, L o unidad, incluso el juego de vaso y tapa", () => {
  const stock = [...imports, { ...items[2], id: "milk", unit: "ml" }];
  const settings = {
    ...scenario,
    shipments: [],
    rate: "",
    importCosts: [
      { ...finalPearls, itemId: "raw", arsPerUnit: "15.500,50" },
      { ...finalPearls, itemId: "milk", arsPerUnit: "1700" },
      { ...finalPearls, itemId: "cup", arsPerUnit: "565,75" },
    ],
  };
  const q = quoteShipments(settings, stock);
  expect(q.errors).toEqual([]);
  expect(q.overrides.get("raw")).toBe("15.500500");
  expect(q.overrides.get("milk")).toBe("1.700000");
  expect(canQuoteLocally(stock.at(-1)!, settings)).toBe(false);
  expect(costRecipe([cup, lid], stock, q.overrides).cost).toBe("565.750000");
});

it("calcula por valor, conserva el precio final de otra línea y suma cada tramo y gasto una sola vez", () => {
  const settings: CostSettings = {
    ...previous,
    rate: "100",
    shipments: [
      {
        boxes: "2",
        freight: "3500",
        domesticFreight: "400",
        otherCosts: "100",
        lines: [
          { itemId: "cup", amount: "100", quantity: "50", currency: "BOB" },
          {
            itemId: "all-pearls",
            amount: "300",
            quantity: "2",
            currency: "BOB",
          },
        ],
      },
    ],
    importCosts: [
      { itemId: "all-pearls", mode: "shipment" },
      { ...finalPearls, itemId: "cup", arsPerUnit: "250" },
    ],
  };
  const q = quoteShipments(settings, imports);
  expect(q.errors).toEqual([]);
  expect(q.shipments[0]).toMatchObject({
    freight: "4000.00",
    total: "44000.00",
  });
  expect(q.shipments[0].lines.map((l) => l.shipping)).toEqual([
    "1000.00",
    "3000.00",
  ]);
  expect(q.overrides.get("cup")).toBe("250.000000");
  expect(q.overrides.get("mango")).toBe("16.500000");
  expect(q.importSources.get("mango")).toBe("shipment");
  expect(q.unpriced.size).toBe(0);
  const adjusted = quoteShipments({ ...settings, rate: "200" }, imports);
  expect(adjusted.overrides.get("mora")).toBe("31.500000");
  expect(adjusted.overrides.get("cup")).toBe("250.000000");
});

it("con perlas pendientes usa la proporción del envío sobre el mayorista solo si se elige y lo marca estimado", () => {
  const q = quoteShipments(
    { ...previous, importCosts: [{ itemId: "all-pearls", mode: "shipment" }] },
    imports,
  );
  const old = quoteShipments(previous, imports);
  expect(old.overrides.get("mora")).toBe("13.860000");
  expect(q.errors).toEqual([]);
  expect(q.shipments).toEqual(old.shipments);
  expect(Number(q.overrides.get("mora")) * 1000).toBeCloseTo(
    13860 * (1 + 390000 / 789600),
    2,
  );
  expect(q.importSources.get("mora")).toBe("estimated");
  expect(q.unpriced.has("mora")).toBe(true);
});

it("bloquea finales incompletos, destinos ambiguos y cálculos sin datos", () => {
  const proposals: Partial<CostSettings>[] = [
    ...["", "0", "-25", "1,234"].map((arsPerUnit) => ({
      importCosts: [{ ...finalPearls, arsPerUnit }],
    })),
    ...["bad", "lid", "bags", "cooked"].map((itemId) => ({
      importCosts: [{ ...finalPearls, itemId }],
    })),
    { importCosts: [finalPearls, { ...finalPearls, itemId: "mango" }] },
    { importCosts: [{ itemId: "raw", mode: "shipment" }] },
    {
      importCosts: [finalPearls],
      local: [
        { itemId: "mora", currency: "ARS", amount: "200", quantity: "1" },
      ],
    },
    { shipments: [{ ...previous.shipments[0], domesticFreight: "-1" }] },
    { shipments: [{ ...previous.shipments[0], otherCosts: "oops" }] },
    {
      pearlsBobPerKg: "",
      importCosts: [{ itemId: "all-pearls", mode: "shipment" }],
    },
  ];
  for (const patch of proposals)
    expect(
      quoteShipments({ ...previous, ...patch }, imports).errors.length,
    ).toBeGreaterThan(0);
});

it("converts 2600 Bs once and charges shipping by box, even before the packaging split", () => {
  const q = quoteShipments(scenario, items);
  expect(q.errors).toEqual([]);
  expect(q.shipments[0]).toMatchObject({
    goods: "436800.00",
    freight: "300000.00",
    total: "736800.00",
  });
  for (const parts of [[cup], [cup, lid]])
    expect(costRecipe(parts, items, q.overrides)).toMatchObject({
      cost: "736.800000",
      base: parts.length === 1 ? "390.000000" : null,
    });
  expect(costRecipe([lid], items, q.overrides).cost).toBeNull();
  expect(
    costRecipe([cup, { ...lid, quantity: "2.000000" }], items, q.overrides)
      .cost,
  ).toBeNull();
  expect(
    costRecipe(
      [cup, lid],
      items,
      quoteShipments({ ...scenario, rate: "170" }, items).overrides,
    ).cost,
  ).toBe("742.000000");
});

it("cotiza el kilo de explosivas sin flete sin alterar el pedido ni el reparto del vaso", () => {
  const stock: Ingredient[] = [
    ...items,
    { ...items[2], id: "mango", pack: "pearls" },
    { ...items[2], id: "mora", pack: "pearls", cost: null },
  ];
  const saved: CostSettings = {
    ...scenario,
    shipments: [
      {
        boxes: "5",
        free: "1",
        freight: "390000",
        totalBob: "4700",
        lines: [
          ...scenario.shipments[0].lines,
          { itemId: "all-pearls", quantity: "24", amount: "", currency: "BOB" },
        ],
      },
    ],
  };
  const prior = quoteShipments(saved, stock);
  for (const pearlsBobPerKg of ["82,50", "82.5"]) {
    const q = quoteShipments({ ...saved, pearlsBobPerKg }, stock);
    expect(q.errors).toEqual([]);
    expect(q.pearlsArsPerKg).toBe("13860.00");
    expect(q.shipments).toEqual(prior.shipments);
    expect(q.shipments[0].lines[0]).toMatchObject({
      goodsPerUnit: "436.800000",
      freightPerUnit: "215.744680",
      perUnit: "652.544680",
    });
    expect(q.overrides.get("cup")).toBe("652.544680");
    expect(q.overrides.has("raw")).toBe(false);
    for (const itemId of ["mango", "mora"]) {
      expect(q.overrides.get(itemId)).toBe("13.860000");
      const cost = costRecipe(
        [{ itemId, quantity: "42.105264" }],
        stock,
        q.overrides,
        q.unpriced,
      );
      expect(cost.cost).toBe("583.578959");
      expect(cost.references).toContain("Perlas");
    }
  }
  expect(
    quoteShipments(
      { ...saved, pearlsBobPerKg: "82,50", rate: "170" },
      stock,
    ).overrides.get("mora"),
  ).toBe("14.025000");
  expect(quoteShipments({ ...saved, pearlsBobPerKg: "" }, stock)).toEqual(
    prior,
  );
  for (const [rate, pearlsBobPerKg] of [
    ["", "82"],
    ["168", "-1"],
    ["168", "0"],
    ["168", "1,234"],
  ])
    expect(
      quoteShipments({ ...saved, rate, pearlsBobPerKg }, stock).errors.length,
    ).toBeGreaterThan(0);
});
it("prorates a mixed box by value, respects kg and propagates through cooked yields", () => {
  const q = quoteShipments(
    {
      ...scenario,
      boxPrice: "150",
      shipments: [
        {
          boxes: "1",
          lines: [
            { itemId: "raw", quantity: "1", amount: "100", currency: "BOB" },
            {
              itemId: "pearls",
              quantity: "4",
              amount: "33600",
              currency: "ARS",
            },
          ],
        },
      ],
    },
    items,
  );
  expect(q.errors).toEqual([]);
  expect(q.shipments[0].lines.map((l) => l.shipping)).toEqual([
    "50.00",
    "100.00",
  ]);
  expect(
    costRecipe(
      [{ itemId: "cooked", quantity: "30.000000" }],
      items,
      q.overrides,
    ),
  ).toMatchObject({ cost: "252.750000", base: "135.000000" });
  expect(
    costRecipe(
      [{ itemId: "pearls", quantity: "30.000000" }],
      items,
      q.overrides,
    ).cost,
  ).toBe("252.750000");
});
it("rejects ambiguous prices and missing inputs without pretending they were zero", () => {
  for (const settings of [
    { ...scenario, rate: "" },
    { ...scenario, boxPrice: "" },
    { ...scenario, shipments: [{ ...scenario.shipments[0], boxes: "" }] },
    { ...scenario, shipments: [...scenario.shipments, ...scenario.shipments] },
  ]) {
    const q = quoteShipments(settings, items);
    expect(q.errors.length).toBeGreaterThan(0);
    expect(q.overrides.get("cup")).toBeNull();
  }
  expect(
    quoteShipments(
      { ...scenario, shipments: [{ ...scenario.shipments[0], boxes: "0" }] },
      items,
    ).overrides.get("cup"),
  ).toBe("436.800000");
});
it("concilia un envío mixto real con una caja bonificada y un remanente sin distribuir", () => {
  const settings = {
    ...scenario,
    shipments: [
      {
        boxes: "5",
        large: "2",
        free: "1",
        freight: "390000",
        totalBob: "4700",
        purchaseRate: "168",
        lines: [
          ...scenario.shipments[0].lines,
          {
            itemId: "raw",
            amount: "",
            quantity: "3",
            currency: "BOB" as const,
          },
        ],
      },
    ],
  };
  const q = quoteShipments(settings, items);
  expect(q.errors).toEqual([]);
  expect(q.shipments[0]).toMatchObject({
    goods: "789600.00",
    freight: "390000.00",
    total: "1179600.00",
    unassignedBob: "2100.00",
    unassignedShipping: "174255.32",
    historicalTotal: "1179600.00",
  });
  expect(q.overrides.get("cup")).toBe("652.544680");
  expect(q.overrides.has("raw")).toBe(false);
  expect(q.unpriced.has("raw")).toBe(true);
  const portion = [{ itemId: "cooked", quantity: "30.000000" }];
  const fromStock = items.map((i) =>
    i.id === "raw" ? { ...i, source: "inventory" } : i,
  );
  expect(
    costRecipe(portion, fromStock, q.overrides, q.unpriced).references,
  ).toEqual(["Cruda"]);
  expect(
    costRecipe(portion, items, new Map([["raw", "12.000000"]])).references,
  ).toEqual([]);
  const replacement = quoteShipments({ ...settings, rate: "170" }, items);
  expect(replacement.shipments[0].historicalTotal).toBe("1179600.00");
  expect(replacement.shipments[0].total).toBe("1189000.00");
  expect(
    quoteShipments(
      {
        ...settings,
        shipments: [{ ...settings.shipments[0], totalBob: "2500" }],
      },
      items,
    ).errors.length,
  ).toBeGreaterThan(0);
});
it("costea el contenido del envase en litros y no aplica el cambio a una compra local", () => {
  const local = [
    {
      itemId: "milk",
      amount: "3000",
      currency: "ARS" as const,
      quantity: "1,5",
    },
  ];
  const stock = [
    ...items,
    {
      id: "milk",
      name: "Leche",
      cost: "1.000000",
      unit: "ml",
      source: "inventory",
    },
  ];
  for (const rate of ["168", "220"]) {
    const q = quoteShipments({ ...scenario, local, rate }, stock);
    expect(q.errors).toEqual([]);
    expect(
      costRecipe(
        [{ itemId: "milk", quantity: "200.000000" }],
        stock,
        q.overrides,
      ),
    ).toMatchObject({ base: "200.000000", cost: "400.000000" });
  }
});
