import { describe, expect, it } from "vitest";
import { buildReplenishmentAlerts } from "@/modules/replenishment/engine";
import {
  transferPackQuantity,
  countedPackQuantity,
} from "@/modules/replenishment/transfer-packs";
import {
  defaultCountMethod,
  emptyDraft,
} from "@/modules/daily-inventory/quantities";
import type { ReplenishmentPolicy } from "@/modules/replenishment/types";

const policy: ReplenishmentPolicy = {
  id: "policy",
  revision: 1,
  itemId: "milk",
  itemName: "Leche",
  baseUnit: "ml",
  locationId: "bar",
  locationName: "Barra",
  minimumQuantity: "1000.000000",
  targetQuantity: "5000.000000",
  preparationMinutes: null,
  enabled: true,
};
const lot = (locationId: string, quantity: string, extra = {}) => ({
  id: locationId,
  itemId: "milk",
  locationId,
  locationName: locationId,
  receivedOn: "2026-10-01",
  expiresOn: null,
  blocked: false,
  locationBlocked: false,
  quantity,
  reserved: "0.000000",
  ...extra,
});
const build = (
  overrides: Partial<Parameters<typeof buildReplenishmentAlerts>[0]> = {},
) =>
  buildReplenishmentAlerts({
    policies: [policy],
    lots: [],
    preparationItemIds: [],
    activeProduction: [],
    today: "2026-10-18",
    ...overrides,
  });

describe("reposición por ubicación", () => {
  it("avisa al llegar al mínimo y sugiere la diferencia hasta el objetivo", () => {
    expect(build({ lots: [lot("bar", "1000.000000")] })[0]).toMatchObject({
      kind: "purchase",
      severity: "low",
      availableQuantity: "1000.000000",
      suggestedQuantity: "4000.000000",
    });
    expect(build({ lots: [lot("bar", "1000.000001")] })).toEqual([]);
  });
  it("excluye reservas, vencidos, bloqueados globales y bloqueados locales", () => {
    const alerts = build({
      lots: [
        lot("bar", "1000.000000", { reserved: "900.000000" }),
        lot("bar", "3000.000000", { expiresOn: "2026-10-18" }),
        lot("bar", "3000.000000", { blocked: true }),
        lot("bar", "3000.000000", { locationBlocked: true }),
      ],
    });
    expect(alerts[0].availableQuantity).toBe("100.000000");
  });
  it("prioriza reponer desde otra ubicación aun cuando solo alcance parcialmente", () => {
    expect(
      build({
        lots: [lot("deposit", "2000.000000")],
        preparationItemIds: ["milk"],
      })[0],
    ).toMatchObject({
      kind: "transfer",
      severity: "empty",
      suggestedQuantity: "2000.000000",
      sources: [{ locationId: "deposit", availableQuantity: "2000.000000" }],
    });
  });
  it("no propone trasladar más que el objetivo cuando varias ubicaciones tienen stock", () => {
    expect(
      build({
        lots: [
          lot("bar", "1000.000000"),
          lot("deposit", "3000.000000"),
          lot("kitchen", "3000.000000"),
        ],
      })[0],
    ).toMatchObject({
      kind: "transfer",
      suggestedQuantity: "4000.000000",
      sources: [
        { locationId: "deposit", availableQuantity: "3000.000000" },
        { locationId: "kitchen", availableQuantity: "3000.000000" },
      ],
    });
  });
  it("sugiere producir si existe una receta y muestra órdenes activas sin sumarlas al stock", () => {
    expect(
      build({
        preparationItemIds: ["milk"],
        activeProduction: [
          {
            itemId: "milk",
            locationId: "bar",
            id: "order",
            plannedQuantity: "5000.000000",
            state: "planned",
            assignedToName: "Abi",
          },
        ],
      })[0],
    ).toMatchObject({
      kind: "production",
      availableQuantity: "0.000000",
      suggestedQuantity: "5000.000000",
      activeProduction: [{ id: "order", assignedToName: "Abi" }],
    });
  });
  it("omite reglas deshabilitadas y permite mínimo cero para avisar solo al agotarse", () => {
    expect(build({ policies: [{ ...policy, enabled: false }] })).toEqual([]);
    expect(
      build({ policies: [{ ...policy, minimumQuantity: "0.000000" }] })[0]
        .severity,
    ).toBe("empty");
  });
  it("distingue órdenes confirmadas sin comenzar de las que ya empezaron", () => {
    const alerts = build({
      preparationItemIds: ["milk"],
      activeProduction: [
        {
          itemId: "milk",
          locationId: "bar",
          id: "not-started",
          plannedQuantity: "5000.000000",
          state: "confirmed",
          assignedToName: "Abi",
          startedAt: null,
        },
        {
          itemId: "milk",
          locationId: "bar",
          id: "started",
          plannedQuantity: "5000.000000",
          state: "confirmed",
          assignedToName: "Abi",
          startedAt: "2026-10-18T12:00:00.000Z",
        },
      ],
    });
    expect(alerts[0].activeProduction).toMatchObject([
      { id: "not-started", startedAt: null },
      { id: "started", startedAt: "2026-10-18T12:00:00.000Z" },
    ]);
  });
});

it("uses counted stock, caps real transfers and never restocks the depot from the station", () => {
  const physical = new Map([
    [
      "milk",
      new Map([
        ["bar", "800.000000"],
        ["deposit", "3000.000000"],
      ]),
    ],
  ]);
  const alerts = build({
    policies: [
      policy,
      {
        ...policy,
        id: "depot-rule",
        locationId: "deposit",
        minimumQuantity: "4000.000000",
        targetQuantity: "5000.000000",
      },
    ],
    lots: [lot("bar", "2500.000000"), lot("deposit", "2000.000000")],
    physical,
    transferSourceLocationId: "deposit",
  });
  expect(alerts.find((row) => row.locationId === "bar")).toMatchObject({
    availableQuantity: "800.000000",
    kind: "transfer",
    suggestedQuantity: "2000.000000",
    unverifiedSourceStock: true,
  });
  expect(alerts.find((row) => row.locationId === "deposit")).toMatchObject({
    kind: "purchase",
    suggestedQuantity: "2000.000000",
    sources: [],
  });
});

it("rounds the transfer up to a full package, caps by whole usable packages, and never moves loose stock as a package", () => {
  const groupPolicy = {
    ...policy,
    minimumQuantity: "1000.000000",
    targetQuantity: "4000.000000",
  };
  const calculate = (stock: string, counted?: string) =>
    build({
      policies: [groupPolicy],
      lots: [lot("bar", "800.000000"), lot("deposit", stock)],
      transferPacks: {
        originId: "deposit",
        destinationId: "bar",
        quantities: new Map([["milk", { pack: "4000.000000", counted }]]),
      },
    })[0];
  expect(calculate("8000.000000")).toMatchObject({
    kind: "transfer",
    suggestedQuantity: "4000.000000",
  });
  expect(calculate("3900.000000")).toMatchObject({
    kind: "purchase",
    completePackUnavailable: true,
    sources: [],
  });
  expect(calculate("8000.000000", "0.000000")).toMatchObject({
    kind: "purchase",
    completePackUnavailable: true,
    sources: [],
  });
  expect(calculate("8000.000000", "4000.000000")).toMatchObject({
    kind: "transfer",
    suggestedQuantity: "4000.000000",
  });
});

it("suggests only complete cup groups and keeps the remaining shortage", () => {
  const result = build({
    policies: [
      {
        ...policy,
        minimumQuantity: "100.000000",
        targetQuantity: "300.000000",
      },
    ],
    lots: [lot("bar", "75.000000"), lot("deposit", "250.000000")],
    transferPacks: {
      originId: "deposit",
      destinationId: "bar",
      quantities: new Map([["milk", { pack: "100.000000" }]]),
    },
  })[0];
  expect(result).toMatchObject({
    kind: "transfer",
    suggestedQuantity: "200.000000",
  });
});

it("reuses count groups and original purchase packs without inventing a size", () => {
  expect(
    transferPackQuantity(
      { ...defaultCountMethod, presentationMode: "loose_station" },
      ["1000.000000"],
    ),
  ).toBe("1000.000000");
  expect(
    transferPackQuantity(
      { ...defaultCountMethod, presentationMode: "loose_station" },
      ["500.000000", "1000.000000"],
    ),
  ).toBeUndefined();
  expect(
    transferPackQuantity(
      {
        ...defaultCountMethod,
        presentationMode: "both",
        extraPackQuantity: "4000.000000",
      },
      [],
    ),
  ).toBe("4000.000000");
  expect(
    transferPackQuantity(
      {
        ...defaultCountMethod,
        presentationMode: "groups_station",
        extraPackQuantity: "100.000000",
      },
      ["1000.000000"],
    ),
  ).toBe("100.000000");
  expect(
    countedPackQuantity(
      {
        config: defaultCountMethod,
        draft: {
          ...emptyDraft(),
          packs: { case: "1", group: "2" },
          loose: "70",
        },
        presentations: [
          { id: "case", name: "Bulto", baseQuantity: "1000.000000" },
          { id: "group", name: "Grupo", baseQuantity: "100.000000" },
        ],
      },
      "100.000000",
    ),
  ).toBe("1200.000000");
});
