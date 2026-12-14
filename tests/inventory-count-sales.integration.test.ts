import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  user,
  operationalUsers,
  branches,
  locations,
  branchMemberships,
  items,
  suppliers,
  products,
  productPrices,
  paymentMethods,
  branchProducts,
  productFulfillmentVersions,
  productFulfillments,
  preparationStations,
  preparationRoutes,
  preparationTasks,
  inventoryLots,
  lotLocationBalances,
  inventoryValuations,
  stockOperations,
  stockMovements,
  stockDocuments,
  stockAdjustments,
  stockReservations,
  reservationAllocations,
  saleLineComponents,
  saleLineFulfillments,
  fulfillmentEvents,
  sales,
  saleOrders,
  saleLines,
  inventoryCountSettingsVersions as settingsVersions,
  inventoryCountSessions as sessions,
  inventoryCountManifests as manifests,
  inventoryCountEntries as entries,
  inventoryCountSnapshots as snapshots,
  inventoryCountObservations as observations,
  inventoryCountReviewEvents as events,
  inventoryCountComparisons as comparisons,
  inventoryCountComparisonMovements as members,
  inventoryCountMovementAttributions as attributions,
} from "../src/db/schema";
import { createInventoryService } from "../src/modules/inventory/service";
import { createSalesService } from "../src/modules/sales/service";
import { createRecipeService } from "../src/modules/recipes/service";
import { createModifierService } from "../src/modules/modifiers/service";
import {
  completePreparation,
  deliverLines,
} from "../src/modules/fulfillment/service";
import { returnResale } from "../src/modules/fulfillment/returns";
import { publishCombo } from "../src/modules/combos/service";
import {
  confirmProduction,
  finishProduction,
} from "../src/modules/production/orders";
import { postMovement } from "../src/modules/inventory/ledger";
import {
  integer,
  roundedDivision,
  SCALE,
  six,
} from "../src/modules/inventory/decimal";
import { buildCountComparison } from "../src/modules/inventory-counts/comparison";
import {
  getCountReview,
  listCountReviews,
  readCountComparisonEvidence,
} from "../src/modules/inventory-counts/review-queries";
import type { Actor } from "../src/lib/access";
import type { Tx } from "../src/db/types";
import type { OperationalContext } from "../src/modules/operations/types";
import type {
  CountConversion,
  CountSettings,
  CountStockSnapshot,
} from "../src/modules/inventory-counts/types";

vi.mock("server-only", () => ({}));
let c: Awaited<ReturnType<typeof createDataModelTestContext>>;
const admin: Actor = { id: "count-comparison-admin", role: "admin" };
const manager: Actor = { id: "count-comparison-manager", role: "manager" };
const staff: Actor = { id: "count-comparison-staff", role: "staff" };

beforeAll(async () => {
  c = await createDataModelTestContext();
  for (const actor of [admin, manager, staff]) {
    await c.db.insert(user).values({
      id: actor.id,
      name: actor.id,
      email: `${actor.id}@test.local`,
    });
    await c.db
      .insert(operationalUsers)
      .values({ userId: actor.id, role: actor.role });
  }
}, 60000);
afterAll(async () => {
  await c?.close();
});

async function setup() {
  const branchId = uid(),
    locationId = uid();
  await c.db.insert(branches).values({
    id: branchId,
    code: `CMP-${branchId.toUpperCase()}`,
    name: "Comparación descartable",
    timeZone: "UTC",
  });
  await c.db
    .insert(locations)
    .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
  for (const actor of [manager, staff])
    await c.db.insert(branchMemberships).values({
      branchId,
      userId: actor.id,
      role: actor.role === "staff" ? "staff" : "manager",
    });
  const policy: CountSettings = {
    branchId,
    revision: 1,
    mode: "monitor",
    timeZone: "UTC",
    effectiveFrom: "2026-12-01",
    effectiveThrough: null,
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "08:00",
    deadlineTime: "09:00",
    dayBoundary: "04:00",
    policyVersion: 1,
    locationIds: [locationId],
    exclusions: [],
    itemTolerances: [],
  };
  await c.db
    .insert(settingsVersions)
    .values({ branchId, revision: 1, policy, createdBy: admin.id });
  const [supplier] = await c.db
    .insert(suppliers)
    .values({ name: "Proveedor de pruebas" })
    .returning();
  const [payment] = await c.db
    .insert(paymentMethods)
    .values({ name: `Efectivo ${uid()}`, kind: "cash" })
    .returning();
  const actor = { ...admin, branchId };
  const context: OperationalContext = {
    actorId: actor.id,
    branchId,
    timeZone: "UTC",
    role: "admin",
    accountKind: "personal",
  };
  return {
    branchId,
    locationId,
    policy,
    supplierId: supplier.id,
    paymentId: payment.id,
    actor,
    context,
    locator: 0,
  };
}
type Fixture = Awaited<ReturnType<typeof setup>>;
async function item(
  name: string,
  extra: Partial<typeof items.$inferInsert> = {},
) {
  return (
    await c.db
      .insert(items)
      .values({
        code: uid().toUpperCase(),
        name,
        class: "food",
        baseUnit: "unit",
        purchasable: true,
        recipeUsable: true,
        ...extra,
      })
      .returning()
  )[0];
}
async function operation(tx: Tx, f: Fixture, action = "count-test-evidence") {
  return (
    await tx
      .insert(stockOperations)
      .values({
        requestId: uid(),
        branchId: f.branchId,
        actorId: admin.id,
        action,
        fingerprint: uid(),
      })
      .returning()
  )[0].id;
}
async function receive(
  f: Fixture,
  itemId: string,
  quantity: string,
  receivedOn = "2026-12-12",
  unitPrice: string | null = "2",
) {
  return createInventoryService(
    c.db,
    () => new Date("2026-12-20T09:00:00Z"),
  ).receive(f.actor, {
    requestId: uid(),
    supplierId: f.supplierId,
    locationId: f.locationId,
    receivedOn,
    lines: [{ itemId, quantity, unitPrice }],
  });
}

/** These fixtures seed only submitted count evidence. Production ledger writers
 * below remain real; capture/token concurrency has its own Task 2 tests. */
async function observe(
  f: Fixture,
  rows: { itemId: string; quantity: string; previousObservationId?: string }[],
  openingDate: string,
  options: {
    pending?: boolean;
    note?: string;
    reviewed?: boolean;
    unknownCost?: boolean;
  } = {},
) {
  return c.db.transaction(async (tx) => {
    const sessionId = uid(),
      measuredAt = new Date(`${openingDate}T09:00:00.000Z`);
    await tx.insert(sessions).values({
      id: sessionId,
      branchId: f.branchId,
      openingDate,
      settingsRevision: 1,
      policySnapshot: f.policy,
      assignedTo: admin.id,
      createdBy: admin.id,
    });
    await tx.insert(manifests).values({
      sessionId,
      branchId: f.branchId,
      revision: 1,
      settingsRevision: 1,
      fingerprint: uid(),
      rows: [],
      createdBy: admin.id,
    });
    const result = [];
    for (const row of rows) {
      const [catalogItem] = await tx
        .select()
        .from(items)
        .where(eq(items.id, row.itemId));
      const entryId = uid(),
        snapshotId = uid(),
        observationId = uid();
      const conversion: CountConversion = {
        kind: "base",
        unit: catalogItem.baseUnit,
        label: catalogItem.baseUnit,
        factor: "1.000000",
        revision: 1,
      };
      await tx.insert(entries).values({
        id: entryId,
        sessionId,
        branchId: f.branchId,
        itemId: row.itemId,
        locationId: f.locationId,
        itemCode: catalogItem.code,
        itemName: catalogItem.name,
        itemClass: catalogItem.class,
        itemRevision: catalogItem.revision,
        locationName: "Depósito",
        locationRevision: 1,
        baseUnit: catalogItem.baseUnit as "g" | "ml" | "unit",
        stockTracked: catalogItem.stockTracked,
        conversions: [conversion],
        manifestRevision: 1,
      });
      const lots = await tx
        .select({ lot: inventoryLots, balance: lotLocationBalances })
        .from(lotLocationBalances)
        .innerJoin(
          inventoryLots,
          eq(inventoryLots.id, lotLocationBalances.lotId),
        )
        .where(
          and(
            eq(lotLocationBalances.branchId, f.branchId),
            eq(lotLocationBalances.locationId, f.locationId),
            eq(inventoryLots.itemId, row.itemId),
          ),
        );
      const allocations = await tx
        .select({
          allocation: reservationAllocations,
          state: stockReservations.state,
        })
        .from(reservationAllocations)
        .innerJoin(
          stockReservations,
          eq(stockReservations.id, reservationAllocations.reservationId),
        )
        .where(
          and(
            eq(reservationAllocations.branchId, f.branchId),
            eq(reservationAllocations.itemId, row.itemId),
            eq(reservationAllocations.locationId, f.locationId),
          ),
        );
      const [valuation] = await tx
        .select()
        .from(inventoryValuations)
        .where(
          and(
            eq(inventoryValuations.branchId, f.branchId),
            eq(inventoryValuations.itemId, row.itemId),
          ),
        );
      const stockSnapshot: CountStockSnapshot = {
        version: 1,
        lots: lots.map(({ lot, balance }) => ({
          lotId: lot.id,
          lotRevision: lot.revision,
          lotBlocked: lot.blocked,
          locationRevision: balance.revision,
          locationBlocked: balance.blocked,
          quantity: balance.quantity,
          reserved: balance.reserved,
        })),
        reservations: allocations.map(({ allocation: a, state }) => ({
          allocationId: a.id,
          reservationId: a.reservationId,
          lotId: a.lotId,
          state,
          allocated: a.allocated,
          consumed: a.consumed,
          released: a.released,
        })),
        ...(!options.unknownCost && valuation
          ? {
              valuation: {
                quantity: valuation.quantity,
                value: valuation.value,
                unitCost:
                  valuation.value !== null && integer(valuation.quantity) > 0n
                    ? six(
                        roundedDivision(
                          integer(valuation.value) * SCALE,
                          integer(valuation.quantity),
                        ),
                      )
                    : null,
                method: "weighted_average_at_cutoff" as const,
                asOf: measuredAt.toISOString(),
              },
            }
          : {}),
      };
      const [frontier] = await tx
        .select({
          sequence: sql<string>`coalesce(max(${stockMovements.sequence}),0)::text`,
        })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.branchId, f.branchId),
            eq(stockMovements.itemId, row.itemId),
            eq(stockMovements.locationId, f.locationId),
          ),
        );
      const cutoffSequence = BigInt(frontier.sequence);
      await tx.insert(snapshots).values({
        id: snapshotId,
        entryId,
        sessionId,
        branchId: f.branchId,
        itemId: row.itemId,
        locationId: f.locationId,
        token: uid(),
        actorId: admin.id,
        entryRevision: 1,
        manifestRevision: 1,
        cutoffSequence,
        stockSnapshot,
        scopeFingerprint: uid(),
        capturedAt: measuredAt,
      });
      await tx.insert(observations).values({
        id: observationId,
        entryId,
        sessionId,
        branchId: f.branchId,
        itemId: row.itemId,
        locationId: f.locationId,
        snapshotId,
        manifestRevision: 1,
        previousObservationId: row.previousObservationId,
        quantity: row.quantity,
        inputText: row.quantity,
        inputUnit: catalogItem.baseUnit,
        conversion,
        measuredBy: admin.id,
        measuredAt,
        recordedBy: admin.id,
        cutoffSequence,
      });
      result.push({
        observationId,
        entryId,
        sessionId,
        itemId: row.itemId,
        measuredAt,
        cutoffSequence,
      });
    }
    await tx
      .update(sessions)
      .set({
        status: "submitted",
        submittedBy: admin.id,
        submittedAt: measuredAt,
        pendingMovements: options.pending ?? false,
        pendingMovementsNote: options.note ?? "",
      })
      .where(eq(sessions.id, sessionId));
    if (options.reviewed)
      for (const row of result)
        await tx.insert(events).values({
          branchId: f.branchId,
          sessionId,
          entryId: row.entryId,
          observationId: row.observationId,
          operationId: await operation(tx, f),
          kind: "review_recorded",
          actorId: admin.id,
          reason: "Referencia supervisada",
          data: { status: "reviewed" },
        });
    return result;
  });
}
async function build(f: Fixture, observationId: string) {
  return c.db.transaction(
    (tx) => buildCountComparison(tx, f.context, observationId),
    { isolationLevel: "read committed" },
  );
}
async function adjust(
  f: Fixture,
  itemId: string,
  quantity: string,
  kind: "count" | "waste",
) {
  await c.db.transaction(async (tx) => {
    const [lot] = await tx
      .select()
      .from(inventoryLots)
      .where(eq(inventoryLots.itemId, itemId));
    const [adjustment] = await tx
      .insert(stockAdjustments)
      .values({
        branchId: f.branchId,
        actorId: admin.id,
        kind,
        reason: "Evidencia de prueba",
      })
      .returning();
    const [document] = await tx
      .insert(stockDocuments)
      .values({
        branchId: f.branchId,
        kind: "adjustment",
        adjustmentId: adjustment.id,
      })
      .returning();
    await postMovement(tx, f.context, {
      operationId: await operation(tx, f),
      documentId: document.id,
      action: kind,
      reason: "Evidencia de prueba",
      legs: [
        {
          itemId,
          lotId: lot.id,
          locationId: f.locationId,
          quantity,
          direction: "out",
          incomingValue: null,
        },
      ],
    });
  });
}
async function directSale(f: Fixture, itemId: string, quantity: number) {
  const [product] = await c.db
    .insert(products)
    .values({ name: "Producto directo" })
    .returning();
  await c.db
    .insert(productPrices)
    .values({ productId: product.id, channel: "counter", amount: "1.00" });
  await c.db.insert(branchProducts).values({
    branchId: f.branchId,
    productId: product.id,
    enabled: true,
    dispatchLocationId: f.locationId,
  });
  const [version] = await c.db
    .insert(productFulfillmentVersions)
    .values({
      productId: product.id,
      version: 1,
      mode: "direct",
      itemId,
      quantity: "1.000000",
    })
    .returning();
  await c.db
    .insert(productFulfillments)
    .values({ productId: product.id, versionId: version.id });
  const sale = await createSalesService(c.db).create(f.actor, {
    requestId: uid(),
    locatorNumber: ++f.locator,
    origin: "counter",
    channel: "counter",
    fulfillment: "takeaway",
    lines: [
      {
        productId: product.id,
        quantity,
        price: "1",
        expectedPrice: "1.00",
        expectedFulfillmentVersionId: version.id,
        expectedRecipeVersionId: null,
        modifiers: [],
      },
    ],
    payments: [
      { collector: "local", methodId: f.paymentId, amount: String(quantity) },
    ],
  });
  return sale;
}
async function deliver(
  f: Fixture,
  sale: Awaited<ReturnType<typeof directSale>>,
) {
  return c.db.transaction(async (tx) =>
    deliverLines(tx, f.context, {
      operationId: await operation(tx, f),
      orderId: sale.orders[0].id,
      lines: sale.orders[0].lines
        .filter((line) => line.lineKind !== "combo")
        .map((line) => ({ saleLineId: line.id, quantity: line.quantity })),
    }),
  );
}

it("publishes exact physical membership and keeps 100+20−40−2→73 separate from book adjustments", async () => {
  const f = await setup(),
    tracked = await item("Tapas");
  await receive(f, tracked.id, "100");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "100.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  await receive(f, tracked.id, "20", "2026-12-14");
  const sale = await directSale(f, tracked.id, 40);
  await deliver(f, sale);
  await adjust(f, tracked.id, "2.000000", "waste");
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "73.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
  );
  const ledgerBefore = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId));
  const result = await build(f, b.observationId);
  expect(result).toMatchObject({
    expectedFromPreviousObservation: "78.000000",
    observedQuantity: "73.000000",
    periodDifference: "-5.000000",
    bookPhysicalAtCutoff: "78.000000",
    bookAdjustmentNeeded: "-5.000000",
    documentedWaste: "2.000000",
    comparisonVersion: 1,
    status: "conclusive",
  });
  expect(result.movementIds).toHaveLength(3);
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId)),
  ).toEqual(ledgerBefore);
  const [stored] = await c.db
    .select()
    .from(comparisons)
    .where(eq(comparisons.id, result.comparisonId));
  expect(stored.publishedAt).toBeInstanceOf(Date);
  expect(
    await c.db
      .select()
      .from(members)
      .where(eq(members.comparisonId, stored.id)),
  ).toHaveLength(3);
  const review = await getCountReview(c.db, f.actor, b.sessionId);
  expect(review.comparisons[0]).toMatchObject({
    entryId: b.entryId,
    itemName: "Tapas",
    expectedFromPreviousObservation: "78.000000",
    periodDifference: "-5.000000",
    estimatedPeriodDifferenceValue: "-10.000000",
  });
  expect(
    review.comparisons[0].coverage.sales.lines[0].executions[0].components[0],
  ).toMatchObject({
    expectedQuantity: "40.000000",
    recordedQuantity: "40.000000",
    coherent: true,
  });
  await expect(
    c.db
      .update(comparisons)
      .set({ periodVariance: "0.000000" })
      .where(eq(comparisons.id, stored.id)),
  ).rejects.toThrow();
  await expect(
    c.db.delete(members).where(eq(members.comparisonId, stored.id)),
  ).rejects.toThrow();
});

it("uses prior physical baselines after accounting corrections and preserves earlier comparison versions", async () => {
  const f = await setup(),
    tracked = await item("Insumo conciliado");
  await receive(f, tracked.id, "100");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "100.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  await deliver(f, await directSale(f, tracked.id, 30));
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "65.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
    { reviewed: true },
  );
  const first = await build(f, b.observationId);
  await adjust(f, tracked.id, "5.000000", "count");
  await deliver(f, await directSale(f, tracked.id, 20));
  const [next] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "42.000000",
        previousObservationId: b.observationId,
      },
    ],
    "2026-12-18",
  );
  const second = await build(f, next.observationId);
  expect(first.periodDifference).toBe("-5.000000");
  expect(second).toMatchObject({
    expectedFromPreviousObservation: "45.000000",
    periodDifference: "-3.000000",
    accountingNetMovement: "-5.000000",
  });
  expect(
    (await getCountReview(c.db, f.actor, b.sessionId)).comparisons[0],
  ).toMatchObject({
    comparisonId: first.comparisonId,
    periodDifference: "-5.000000",
    bookPhysicalAtCutoff: "70.000000",
  });
});

it("appends an attributed late-receipt comparison without changing original movements or conclusions", async () => {
  const f = await setup(),
    tracked = await item("Recepción tardía");
  await receive(f, tracked.id, "90");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "100.000000" }],
    "2026-12-13",
    {
      reviewed: true,
      pending: true,
      note: "Diez unidades recibidas e incluidas; falta registrar.",
    },
  );
  await receive(f, tracked.id, "10", "2026-12-12");
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "100.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
  );
  const first = await build(f, b.observationId);
  expect(first).toMatchObject({
    status: "provisional",
    expectedFromPreviousObservation: "110.000000",
    periodDifference: "-10.000000",
  });
  const [late] = await c.db
    .select()
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.branchId, f.branchId),
        eq(stockMovements.quantity, "10.000000"),
      ),
    );
  const attributionId = uid();
  await c.db.transaction(async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({
        branchId: f.branchId,
        sessionId: a.sessionId,
        entryId: a.entryId,
        observationId: a.observationId,
        operationId: await operation(tx, f),
        kind: "movement_timing_classified",
        actorId: admin.id,
        reason: "Incluido antes del corte",
        evidence: "Remito contrastado con la declaración física",
        data: {},
      })
      .returning();
    await tx.insert(attributions).values({
      id: attributionId,
      eventId: event.id,
      movementId: late.id,
      branchId: f.branchId,
      itemId: tracked.id,
      locationId: f.locationId,
      version: 1,
      assignment: "covered_by_observation",
      coveredObservationId: a.observationId,
    });
  });
  const revised = await build(f, b.observationId);
  expect(revised).toMatchObject({
    comparisonVersion: 2,
    expectedFromPreviousObservation: "100.000000",
    periodDifference: "0.000000",
    status: "provisional",
  });
  expect(revised.movements[0]).toMatchObject({
    attributionId,
    disposition: "covered_by_observation",
    physicalQuantity: "0.000000",
  });
  expect(
    (
      await c.db
        .select()
        .from(stockMovements)
        .where(eq(stockMovements.id, late.id))
    )[0],
  ).toEqual(late);
  const versions = await c.db
    .select()
    .from(comparisons)
    .where(eq(comparisons.entryId, b.entryId))
    .orderBy(comparisons.version);
  expect(versions.map((row) => row.periodVariance)).toEqual([
    "-10.000000",
    "0.000000",
  ]);
});

it("authorizes current personal admins before creating or reading private comparisons", async () => {
  const f = await setup(),
    tracked = await item("Privado");
  await receive(f, tracked.id, "10");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "9.000000" }],
    "2026-12-13",
  );
  await build(f, a.observationId);
  for (const actor of [
    { ...manager, branchId: f.branchId },
    { ...staff, branchId: f.branchId },
    { ...f.actor, accountKind: "store" as const },
  ]) {
    await expect(
      getCountReview(c.db, actor, a.sessionId),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      c.db.transaction((tx) =>
        buildCountComparison(
          tx,
          { ...f.context, actorId: actor.id, accountKind: actor.accountKind },
          a.observationId,
        ),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  const other = await setup();
  await expect(
    getCountReview(c.db, other.actor, a.sessionId),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await c.db
    .update(operationalUsers)
    .set({ role: "manager" })
    .where(eq(operationalUsers.userId, admin.id));
  try {
    await expect(
      getCountReview(c.db, f.actor, a.sessionId),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(build(f, a.observationId)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  } finally {
    await c.db
      .update(operationalUsers)
      .set({ role: "admin" })
      .where(eq(operationalUsers.userId, admin.id));
  }
});

it("does not fill an unknown snapshot cost from today's catalog or valuation", async () => {
  const f = await setup(),
    tracked = await item("Costo no conocido", { unitCost: "50.000000" });
  await receive(f, tracked.id, "10", "2026-12-12", "3");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "10.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "9.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
    { unknownCost: true },
  );
  expect(await build(f, b.observationId)).toMatchObject({
    periodDifference: "-1.000000",
    unitCost: null,
    estimatedPeriodDifferenceValue: null,
  });
});

it("explains production, partial preparation, modifiers and packaging from historical evidence without re-exploding raw ingredients", async () => {
  const f = await setup();
  const raw = await item("Tapioca cruda", { baseUnit: "g" });
  const prepared = await item("Tapioca preparada", {
    baseUnit: "g",
    purchasable: false,
  });
  const cup = await item("Vaso");
  const water = await item("Agua no controlada", {
    baseUnit: "ml",
    stockTracked: false,
    purchasable: false,
  });
  await receive(f, raw.id, "100");
  await receive(f, cup.id, "20");
  const baseline = await observe(
    f,
    [
      { itemId: raw.id, quantity: "100.000000" },
      { itemId: prepared.id, quantity: "0.000000" },
      { itemId: cup.id, quantity: "20.000000" },
    ],
    "2026-12-13",
    { reviewed: true },
  );
  const preparation = await createRecipeService(c.db).save(f.actor, {
    requestId: uid(),
    kind: "preparation",
    targetId: prepared.id,
    yieldQuantity: "50",
    lines: [
      { options: [{ itemId: raw.id, quantity: "20", wastePercent: "0" }] },
    ],
  });
  const production = await c.db.transaction(async (tx) =>
    confirmProduction(tx, f.context, await operation(tx, f), {
      recipeVersionId: preparation.versionId,
      locationId: f.locationId,
      plannedQuantity: "50.000000",
      selections: preparation.lines.map((line) => ({
        lineId: line.id,
        optionId: line.options[0].id,
      })),
    }),
  );
  await c.db.transaction(async (tx) =>
    finishProduction(tx, f.context, await operation(tx, f), production.id, {
      expectedRevision: production.revision,
      actualQuantity: "50.000000",
      expiresOn: null,
      lotCode: null,
      reason: "Cocción real",
      consumption: [{ itemId: raw.id, quantity: "20.000000" }],
    }),
  );

  const [product] = await c.db
    .insert(products)
    .values({ name: "Bebida con preparado" })
    .returning();
  await c.db
    .insert(productPrices)
    .values({ productId: product.id, channel: "counter", amount: "1.00" });
  await c.db
    .insert(branchProducts)
    .values({ branchId: f.branchId, productId: product.id, enabled: true });
  const modifier = await createModifierService(c.db).save(f.actor, {
    requestId: uid(),
    name: "Extra de preparado",
    options: [
      {
        key: "extra",
        name: "Cinco gramos extra",
        kind: "composition",
        components: [{ itemId: prepared.id, quantity: "5" }],
      },
    ],
  });
  const recipeInput = {
    kind: "product",
    targetId: product.id,
    yieldQuantity: "1",
    compositionModel: "configurable",
    lines: [
      { options: [{ itemId: prepared.id, quantity: "10", wastePercent: "0" }] },
      { options: [{ itemId: cup.id, quantity: "1", wastePercent: "0" }] },
      { options: [{ itemId: water.id, quantity: "50", wastePercent: "0" }] },
    ],
    groups: [
      {
        groupVersionId: modifier.versionId,
        name: "Extra",
        min: 1,
        max: 1,
        factor: "1",
        options: [
          {
            optionId: modifier.options[0].id,
            enabled: true,
            defaultCount: 1,
            maxCount: 1,
            mode: "inherit",
            prices: { counter: "0" },
          },
        ],
      },
    ],
  };
  const recipe = await createRecipeService(c.db).save(f.actor, {
    ...recipeInput,
    requestId: uid(),
  });
  const [station] = await c.db
    .insert(preparationStations)
    .values({
      branchId: f.branchId,
      name: "Barra",
      consumptionLocationId: f.locationId,
    })
    .returning();
  await c.db.insert(preparationRoutes).values({
    branchId: f.branchId,
    productId: product.id,
    stationId: station.id,
  });
  const [physical] = await c.db
    .select()
    .from(productFulfillments)
    .where(eq(productFulfillments.productId, product.id));
  const sale = await createSalesService(c.db).create(f.actor, {
    requestId: uid(),
    locatorNumber: ++f.locator,
    origin: "counter",
    channel: "counter",
    fulfillment: "takeaway",
    lines: [
      {
        productId: product.id,
        quantity: 2,
        price: "1",
        expectedPrice: "1.00",
        expectedRecipeVersionId: recipe.versionId,
        expectedFulfillmentVersionId: physical.versionId,
        modifiers: [
          {
            recipeModifierOptionId:
              recipe.configuration!.groups[0].options[0].id,
            count: 1,
          },
        ],
      },
    ],
    payments: [{ collector: "local", methodId: f.paymentId, amount: "2" }],
  });
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.branchId, f.branchId),
          eq(stockMovements.action, "sale_consume"),
        ),
      ),
  ).toHaveLength(0);
  const [task] = await c.db
    .update(preparationTasks)
    .set({ status: "preparing", startedAt: new Date(), assigneeId: admin.id })
    .where(eq(preparationTasks.orderId, sale.orders[0].id))
    .returning();
  await c.db.transaction(async (tx) =>
    completePreparation(tx, f.context, {
      operationId: await operation(tx, f),
      taskId: task.id,
      expectedRevision: task.revision,
      lines: [{ saleLineId: sale.orders[0].lines[0].id, quantity: 1 }],
    }),
  );
  const [partial] = await observe(
    f,
    [
      {
        itemId: prepared.id,
        quantity: "35.000000",
        previousObservationId: baseline.find(
          (row) => row.itemId === prepared.id,
        )!.observationId,
      },
    ],
    "2026-12-14",
    { reviewed: true },
  );
  const partialResult = await build(f, partial.observationId);
  expect(partialResult).toMatchObject({
    periodDifference: "0.000000",
    status: "provisional",
  });
  expect(partialResult.limitations).toContain("sale_fulfillment_pending");
  expect(
    partialResult.coverage.sales.lines[0].executions[0].components.find(
      (row) => row.itemId === prepared.id,
    ),
  ).toMatchObject({
    expectedQuantity: "15.000000",
    recordedQuantity: "15.000000",
    coherent: true,
  });

  const [updatedTask] = await c.db
    .select()
    .from(preparationTasks)
    .where(eq(preparationTasks.id, task.id));
  await c.db.transaction(async (tx) =>
    completePreparation(tx, f.context, {
      operationId: await operation(tx, f),
      taskId: task.id,
      expectedRevision: updatedTask.revision,
      lines: [{ saleLineId: sale.orders[0].lines[0].id, quantity: 1 }],
    }),
  );
  const beforeDelivery = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId));
  await deliver(f, sale);
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId)),
  ).toEqual(beforeDelivery);
  await createRecipeService(c.db).save(f.actor, {
    ...recipeInput,
    id: recipe.id,
    revision: recipe.revision,
    requestId: uid(),
    lines: [
      { options: [{ itemId: prepared.id, quantity: "99", wastePercent: "0" }] },
    ],
  });
  const finalCounts = await observe(
    f,
    [
      {
        itemId: raw.id,
        quantity: "80.000000",
        previousObservationId: baseline.find((row) => row.itemId === raw.id)!
          .observationId,
      },
      {
        itemId: prepared.id,
        quantity: "20.000000",
        previousObservationId: partial.observationId,
      },
      {
        itemId: cup.id,
        quantity: "18.000000",
        previousObservationId: baseline.find((row) => row.itemId === cup.id)!
          .observationId,
      },
    ],
    "2026-12-15",
  );
  const results = [];
  for (const count of finalCounts)
    results.push(await build(f, count.observationId));
  expect(results.map((result) => result.periodDifference)).toEqual([
    "0.000000",
    "0.000000",
    "0.000000",
  ]);
  expect(results[0].movements.map((row) => row.category)).toEqual([
    "production_input",
  ]);
  expect(results[1].coverage.sales.lines[0]).toMatchObject({
    recipeVersionId: recipe.versionId,
    modifiers: [{ optionName: "Cinco gramos extra" }],
  });
  expect(
    results[1].coverage.sales.lines[0].components.find(
      (row) => row.itemId === prepared.id,
    )?.quantity,
  ).toBe("15.000000");
  expect(results[1].limitations).toContain("untracked_sale_component");
  expect(results[2].movements.map((row) => row.physicalQuantity)).toEqual([
    "-1.000000",
    "-1.000000",
  ]);
  expect(
    (await getCountReview(c.db, f.actor, partial.sessionId)).comparisons[0]
      .comparisonId,
  ).toBe(partialResult.comparisonId);
  expect(
    (
      await c.db
        .select()
        .from(saleLineComponents)
        .where(eq(saleLineComponents.saleLineId, sale.orders[0].lines[0].id))
    ).find((row) => row.itemId === prepared.id)?.quantity,
  ).toBe("15.000000");
});

it("keeps cancellation before dispatch, refunds after dispatch, and physical returns separate", async () => {
  const f = await setup(),
    tracked = await item("Botella");
  await receive(f, tracked.id, "20");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "20.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  const pending = await directSale(f, tracked.id, 3);
  const beforeCancel = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId));
  await createSalesService(c.db).cancel(f.actor, pending.id, {
    requestId: uid(),
    revision: pending.revision,
    reason: "Cancelación antes de despacho",
    refundConfirmed: true,
  });
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId)),
  ).toEqual(beforeCancel);
  const delivered = await directSale(f, tracked.id, 4);
  await deliver(f, delivered);
  await createSalesService(c.db).cancel(f.actor, delivered.id, {
    requestId: uid(),
    revision: delivered.revision,
    reason: "Reembolso sin devolución física",
    refundConfirmed: true,
  });
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "16.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
    { reviewed: true },
  );
  const consumed = await build(f, b.observationId);
  expect(consumed).toMatchObject({
    periodDifference: "0.000000",
    physicalNetMovement: "-4.000000",
  });
  expect(consumed.movements.map((row) => row.category)).toEqual([
    "direct_dispatch",
  ]);
  const [lot] = await c.db
    .select()
    .from(inventoryLots)
    .where(eq(inventoryLots.itemId, tracked.id));
  await c.db.transaction(async (tx) =>
    returnResale(tx, f.context, {
      operationId: await operation(tx, f),
      saleLineId: delivered.orders[0].lines[0].id,
      lotId: lot.id,
      locationId: f.locationId,
      quantity: "2.000000",
      reason: "Dos botellas regresaron físicamente",
    }),
  );
  const [next] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "18.000000",
        previousObservationId: b.observationId,
      },
    ],
    "2026-12-16",
  );
  const returned = await build(f, next.observationId);
  expect(returned).toMatchObject({
    periodDifference: "0.000000",
    physicalNetMovement: "2.000000",
  });
  expect(returned.movements.map((row) => row.category)).toEqual([
    "physical_return",
  ]);
});

it("consumes physical combo children once and retains a genuine zero cost", async () => {
  const f = await setup(),
    tracked = await item("Combo directo");
  await receive(f, tracked.id, "20", "2026-12-12", "0");
  const temporary = await directSale(f, tracked.id, 1);
  await createSalesService(c.db).cancel(f.actor, temporary.id, {
    requestId: uid(),
    revision: temporary.revision,
    reason: "Preparación de catálogo de prueba",
    refundConfirmed: true,
  });
  const childId = temporary.orders[0].lines[0].productId;
  const [childPhysical] = await c.db
    .select()
    .from(productFulfillments)
    .where(eq(productFulfillments.productId, childId));
  const [combo] = await c.db
    .insert(products)
    .values({ name: "Combo doble", kind: "combo" })
    .returning();
  await c.db
    .insert(productPrices)
    .values({ productId: combo.id, channel: "counter", amount: "2.00" });
  await c.db.insert(branchProducts).values({
    branchId: f.branchId,
    productId: combo.id,
    enabled: true,
    dispatchLocationId: f.locationId,
  });
  const definition = await publishCombo(c.db, f.actor, combo.id, {
    requestId: uid(),
    revision: 0,
    groups: [
      {
        name: "Incluidos",
        quantity: 2,
        options: [{ productId: childId, counter: "0" }],
      },
    ],
  });
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "20.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  const sale = await createSalesService(c.db).create(f.actor, {
    requestId: uid(),
    locatorNumber: ++f.locator,
    origin: "counter",
    channel: "counter",
    fulfillment: "takeaway",
    lines: [
      {
        productId: combo.id,
        quantity: 1,
        price: "2",
        expectedPrice: "2.00",
        expectedComboVersionId: definition.id,
        comboChoices: [
          {
            groupId: definition.groups[0].id,
            optionId: definition.groups[0].options[0].id,
            expectedFulfillmentVersionId: childPhysical.versionId,
            expectedRecipeVersionId: null,
            modifiers: [],
          },
        ],
      },
    ],
    payments: [{ collector: "local", methodId: f.paymentId, amount: "2" }],
  });
  await deliver(f, sale);
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "17.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
  );
  const result = await build(f, b.observationId);
  expect(result).toMatchObject({
    expectedFromPreviousObservation: "18.000000",
    periodDifference: "-1.000000",
    unitCost: "0.000000",
    estimatedPeriodDifferenceValue: "0.000000",
  });
  expect(result.movements).toHaveLength(1);
  expect(
    result.coverage.sales.lines.some(
      (line) =>
        line.lineKind === "combo_component" &&
        line.parentLineId === sale.orders[0].lines[0].id,
    ),
  ).toBe(true);
});

it.each([
  {
    timing: "early-recorded",
    beforeBaseline: true,
    baselineQuantity: "10.000000",
    physicalNet: "-2.000000",
    initialDifference: "-2.000000",
  },
  {
    timing: "late-recorded",
    beforeBaseline: false,
    baselineQuantity: "8.000000",
    physicalNet: "0.000000",
    initialDifference: "2.000000",
  },
])(
  "keeps $timing dispatch counter coherence separate from its audited physical timing",
  async ({
    beforeBaseline,
    baselineQuantity,
    physicalNet,
    initialDifference,
  }) => {
    const f = await setup(),
      tracked = await item("Despacho con momento físico auditado");
    await receive(f, tracked.id, "10");
    const sale = await directSale(f, tracked.id, 2);
    const saleLineId = sale.orders[0].lines[0].id;
    await c.db
      .update(saleOrders)
      .set({ createdAt: new Date("2026-12-12T12:00:00Z") })
      .where(eq(saleOrders.id, sale.orders[0].id));
    if (beforeBaseline) await deliver(f, sale);
    const [a] = await observe(
      f,
      [{ itemId: tracked.id, quantity: baselineQuantity }],
      "2026-12-13",
      { reviewed: true },
    );
    if (!beforeBaseline) await deliver(f, sale);
    const [b] = await observe(
      f,
      [
        {
          itemId: tracked.id,
          quantity: "8.000000",
          previousObservationId: a.observationId,
        },
      ],
      "2026-12-14",
    );
    const original = await build(f, b.observationId);
    expect(original.periodDifference).toBe(initialDifference);
    const [dispatch] = await c.db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.branchId, f.branchId),
          eq(stockMovements.action, "direct_dispatch"),
        ),
      );
    const [originalRow] = await c.db
      .select()
      .from(comparisons)
      .where(eq(comparisons.id, original.comparisonId));
    await c.db.transaction(async (tx) => {
      const [event] = await tx
        .insert(events)
        .values({
          branchId: f.branchId,
          sessionId: b.sessionId,
          entryId: b.entryId,
          observationId: b.observationId,
          operationId: await operation(tx, f),
          kind: "movement_timing_classified",
          actorId: admin.id,
          reason: "Momento físico contrastado con el registro",
          evidence: "Comprobante y declaración física supervisados",
          data: {},
        })
        .returning();
      await tx.insert(attributions).values({
        eventId: event.id,
        movementId: dispatch.id,
        branchId: f.branchId,
        itemId: tracked.id,
        locationId: f.locationId,
        version: 1,
        ...(beforeBaseline
          ? {
              assignment: "physical_interval" as const,
              intervalStartObservationId: a.observationId,
              intervalEndObservationId: b.observationId,
            }
          : {
              assignment: "covered_by_observation" as const,
              coveredObservationId: a.observationId,
            }),
      });
    });
    const revised = await build(f, b.observationId);
    expect(revised).toMatchObject({
      comparisonVersion: 2,
      expectedFromPreviousObservation: "8.000000",
      observedQuantity: "8.000000",
      bookPhysicalAtCutoff: "8.000000",
      bookAdjustmentNeeded: "0.000000",
      periodDifference: "0.000000",
      physicalNetMovement: physicalNet,
      status: "conclusive",
      limitations: [],
      coverage: { complete: true },
    });
    const line = revised.coverage.sales.lines.find(
      (row) => row.saleLineId === saleLineId,
    );
    expect(line).toMatchObject({
      pendingQuantity: "0.000000",
      reservationsAtCutoff: [{ consumed: "2.000000" }],
      interval: {
        reservationsAtBaseline: [
          { consumed: beforeBaseline ? "2.000000" : "0.000000" },
        ],
        recordedMovementIds: beforeBaseline ? [] : [dispatch.id],
      },
      limitations: [],
    });
    expect(revised.movements[0]).toMatchObject({
      movementId: dispatch.id,
      disposition: beforeBaseline
        ? "physical_interval"
        : "covered_by_observation",
      physicalQuantity: physicalNet,
    });
    expect(
      (
        await c.db
          .select()
          .from(stockMovements)
          .where(eq(stockMovements.id, dispatch.id))
      )[0],
    ).toEqual(dispatch);
    expect(
      (
        await c.db
          .select()
          .from(comparisons)
          .where(eq(comparisons.id, original.comparisonId))
      )[0],
    ).toEqual(originalRow);
    expect(
      (await getCountReview(c.db, f.actor, b.sessionId)).comparisons[0]
        .coverage,
    ).toEqual(revised.coverage);
  },
);

it("does not let an attributed old dispatch hide a new missing consumption movement", async () => {
  const f = await setup(),
    tracked = await item("Despachos con registro incompleto");
  await receive(f, tracked.id, "10");
  const sale = await directSale(f, tracked.id, 4);
  const saleLineId = sale.orders[0].lines[0].id;
  await c.db
    .update(saleOrders)
    .set({ createdAt: new Date("2026-12-12T12:00:00Z") })
    .where(eq(saleOrders.id, sale.orders[0].id));
  await c.db.transaction(async (tx) =>
    deliverLines(tx, f.context, {
      operationId: await operation(tx, f),
      orderId: sale.orders[0].id,
      lines: [{ saleLineId, quantity: 2 }],
    }),
  );
  const [early] = await c.db
    .select()
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.branchId, f.branchId),
        eq(stockMovements.action, "direct_dispatch"),
      ),
    );
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "10.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  const [fulfillment] = await c.db
    .select()
    .from(saleLineFulfillments)
    .where(eq(saleLineFulfillments.saleLineId, saleLineId));
  const missingExecution = await c.db.transaction(async (tx) => {
    await tx
      .update(saleLineFulfillments)
      .set({ delivered: 4, revision: 3 })
      .where(eq(saleLineFulfillments.saleLineId, saleLineId));
    await tx
      .update(reservationAllocations)
      .set({ consumed: "4.000000" })
      .where(
        eq(reservationAllocations.reservationId, fulfillment.reservationId),
      );
    await tx
      .update(stockReservations)
      .set({ state: "settled" })
      .where(eq(stockReservations.id, fulfillment.reservationId));
    await tx
      .update(lotLocationBalances)
      .set({ reserved: "0.000000" })
      .where(eq(lotLocationBalances.locationId, f.locationId));
    return (
      await tx
        .insert(fulfillmentEvents)
        .values({
          branchId: f.branchId,
          saleLineId,
          operationId: await operation(tx, f, "legacy-dispatch"),
          action: "deliver",
          quantity: 2,
          revision: 3,
        })
        .returning()
    )[0];
  });
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "6.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-14",
  );
  await c.db.transaction(async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({
        branchId: f.branchId,
        sessionId: b.sessionId,
        entryId: b.entryId,
        observationId: b.observationId,
        operationId: await operation(tx, f),
        kind: "movement_timing_classified",
        actorId: admin.id,
        reason: "Primera entrega física después del corte",
        evidence: "Registro adelantado contrastado con entrega",
        data: {},
      })
      .returning();
    await tx.insert(attributions).values({
      eventId: event.id,
      movementId: early.id,
      branchId: f.branchId,
      itemId: tracked.id,
      locationId: f.locationId,
      version: 1,
      assignment: "physical_interval",
      intervalStartObservationId: a.observationId,
      intervalEndObservationId: b.observationId,
    });
  });
  const result = await build(f, b.observationId);
  expect(result).toMatchObject({
    physicalNetMovement: "-2.000000",
    expectedFromPreviousObservation: "8.000000",
    observedQuantity: "6.000000",
    periodDifference: "-2.000000",
    status: "provisional",
    coverage: { complete: false },
  });
  const line = result.coverage.sales.lines.find(
    (row) => row.saleLineId === saleLineId,
  );
  expect(line?.events.map((event) => event.eventId)).toContain(
    missingExecution.id,
  );
  expect(line?.interval?.ambiguousExecutionIds).toContain(missingExecution.id);
  expect(line?.interval?.recordedMovementIds).toEqual([]);
  expect(result.limitations).toEqual(
    expect.arrayContaining([
      "sale_reservation_consumption_mismatch",
      "sale_consumption_mismatch",
      "sale_execution_timing_uncertain",
    ]),
  );
  expect(result.movementIds).toEqual([early.id]);
});

it("recovers pre-baseline execution with changed settled counters even when its consumption movement is missing", async () => {
  const f = await setup(),
    tracked = await item("Despacho histórico sin movimiento");
  await receive(f, tracked.id, "10");
  const sale = await directSale(f, tracked.id, 2);
  const saleLineId = sale.orders[0].lines[0].id;
  await c.db
    .update(saleOrders)
    .set({ createdAt: new Date("2026-12-12T12:00:00Z") })
    .where(eq(saleOrders.id, sale.orders[0].id));
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "10.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  const [fulfillment] = await c.db
    .select()
    .from(saleLineFulfillments)
    .where(eq(saleLineFulfillments.saleLineId, saleLineId));

  // Schema-valid incomplete historical evidence: unlike today's atomic writer,
  // this retained dispatch updated counters and an event without a ledger row.
  const execution = await c.db.transaction(async (tx) => {
    await tx
      .update(saleLineFulfillments)
      .set({ delivered: 2, revision: 2 })
      .where(eq(saleLineFulfillments.saleLineId, saleLineId));
    await tx
      .update(reservationAllocations)
      .set({ consumed: "2.000000" })
      .where(
        eq(reservationAllocations.reservationId, fulfillment.reservationId),
      );
    await tx
      .update(stockReservations)
      .set({ state: "settled" })
      .where(eq(stockReservations.id, fulfillment.reservationId));
    await tx
      .update(lotLocationBalances)
      .set({ reserved: "0.000000" })
      .where(eq(lotLocationBalances.locationId, f.locationId));
    return (
      await tx
        .insert(fulfillmentEvents)
        .values({
          branchId: f.branchId,
          saleLineId,
          operationId: await operation(tx, f, "legacy-dispatch"),
          action: "deliver",
          quantity: 2,
          revision: 2,
        })
        .returning()
    )[0];
  });
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "8.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-14",
  );
  const result = await build(f, b.observationId);
  const evidence = result.coverage.sales.lines.find(
    (line) => line.saleLineId === saleLineId,
  );
  expect(evidence?.events.map((event) => event.eventId)).toContain(
    execution.id,
  );
  expect(evidence).toMatchObject({
    pendingQuantity: "0.000000",
    reservationsAtCutoff: [{ consumed: "2.000000", released: "0.000000" }],
    interval: {
      reservationsAtBaseline: [{ consumed: "0.000000", released: "0.000000" }],
      movementIds: [],
      legacyContext: false,
      ambiguousExecutionIds: [execution.id],
    },
  });
  expect(result).toMatchObject({
    expectedFromPreviousObservation: "10.000000",
    physicalNetMovement: "0.000000",
    periodDifference: "-2.000000",
    movements: [],
    status: "provisional",
    coverage: { complete: false },
  });
  expect(result.limitations).toEqual(
    expect.arrayContaining([
      "sale_consumption_mismatch",
      "sale_reservation_consumption_mismatch",
      "sale_execution_timing_uncertain",
    ]),
  );
  const stored = await getCountReview(c.db, f.actor, b.sessionId);
  expect(stored.comparisons[0].coverage).toEqual(result.coverage);
});

it("keeps unchanged settled sales before a reviewed baseline out of current coverage and preserves their history", async () => {
  const f = await setup(),
    tracked = await item("Insumo histórico"),
    water = await item("Agua histórica no controlada", {
      baseUnit: "ml",
      stockTracked: false,
      purchasable: false,
    });
  await receive(f, tracked.id, "10");
  const [earlier] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "10.000000" }],
    "2026-12-11",
    { reviewed: true },
  );
  const [product] = await c.db
    .insert(products)
    .values({ name: "Receta ya entregada" })
    .returning();
  await c.db
    .insert(productPrices)
    .values({ productId: product.id, channel: "counter", amount: "1.00" });
  await c.db
    .insert(branchProducts)
    .values({ branchId: f.branchId, productId: product.id, enabled: true });
  const recipe = await createRecipeService(c.db).save(f.actor, {
    requestId: uid(),
    kind: "product",
    targetId: product.id,
    yieldQuantity: "1",
    compositionModel: "configurable",
    lines: [
      { options: [{ itemId: tracked.id, quantity: "1", wastePercent: "0" }] },
      { options: [{ itemId: water.id, quantity: "50", wastePercent: "0" }] },
    ],
  });
  const [station] = await c.db
    .insert(preparationStations)
    .values({
      branchId: f.branchId,
      name: "Barra histórica",
      consumptionLocationId: f.locationId,
    })
    .returning();
  await c.db.insert(preparationRoutes).values({
    branchId: f.branchId,
    productId: product.id,
    stationId: station.id,
  });
  const [physical] = await c.db
    .select()
    .from(productFulfillments)
    .where(eq(productFulfillments.productId, product.id));
  const sale = await createSalesService(c.db).create(f.actor, {
    requestId: uid(),
    locatorNumber: ++f.locator,
    origin: "counter",
    channel: "counter",
    fulfillment: "takeaway",
    lines: [
      {
        productId: product.id,
        quantity: 1,
        price: "1",
        expectedPrice: "1.00",
        expectedRecipeVersionId: recipe.versionId,
        expectedFulfillmentVersionId: physical.versionId,
        modifiers: [],
      },
    ],
    payments: [{ collector: "local", methodId: f.paymentId, amount: "1" }],
  });
  await c.db
    .update(saleOrders)
    .set({ createdAt: new Date("2026-12-12T12:00:00Z") })
    .where(eq(saleOrders.id, sale.orders[0].id));
  const [task] = await c.db
    .update(preparationTasks)
    .set({ status: "preparing", startedAt: new Date(), assigneeId: admin.id })
    .where(eq(preparationTasks.orderId, sale.orders[0].id))
    .returning();
  await c.db.transaction(async (tx) =>
    completePreparation(tx, f.context, {
      operationId: await operation(tx, f),
      taskId: task.id,
      expectedRevision: task.revision,
      lines: [{ saleLineId: sale.orders[0].lines[0].id, quantity: 1 }],
    }),
  );
  await deliver(f, sale);
  const [a] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "9.000000",
        previousObservationId: earlier.observationId,
      },
    ],
    "2026-12-13",
    { reviewed: true },
  );
  const prior = await build(f, a.observationId);
  expect(prior.limitations).toContain("untracked_sale_component");
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "9.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-14",
  );
  const frozen = await c.db
    .select({ sessionId: snapshots.sessionId, stock: snapshots.stockSnapshot })
    .from(snapshots)
    .where(eq(snapshots.branchId, f.branchId));
  expect(
    frozen.find((row) => row.sessionId === b.sessionId)?.stock.reservations,
  ).toEqual(
    frozen.find((row) => row.sessionId === a.sessionId)?.stock.reservations,
  );
  expect(
    frozen.find((row) => row.sessionId === a.sessionId)?.stock.reservations,
  ).toEqual([
    expect.objectContaining({ state: "settled", consumed: "1.000000" }),
  ]);
  const result = await build(f, b.observationId);
  expect(result).toMatchObject({
    expectedFromPreviousObservation: "9.000000",
    physicalNetMovement: "0.000000",
    periodDifference: "0.000000",
    movements: [],
    status: "conclusive",
    coverage: { complete: true },
    limitations: [],
  });
  expect(result.coverage.sales.lines).toEqual([]);
  const history = await getCountReview(c.db, f.actor, a.sessionId);
  expect(history.comparisons[0].comparisonId).toBe(prior.comparisonId);
  expect(history.history[0].coverage).toEqual(prior.coverage);
  expect(history.history[0].limitations).toContain("untracked_sale_component");
  expect(history.reviewEvents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "review_recorded" }),
    ]),
  );
});

it("appends a comparison for an amended baseline while keeping the original physical link and old explanation", async () => {
  const f = await setup(),
    tracked = await item("Enmienda de referencia");
  await receive(f, tracked.id, "100");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "100.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  await deliver(f, await directSale(f, tracked.id, 30));
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "65.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
  );
  const first = await build(f, b.observationId);
  // A later physical measurement must never replace B's frozen baseline.
  await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "64.000000",
        previousObservationId: b.observationId,
      },
    ],
    "2026-12-16",
  );
  const [original] = await c.db
    .select()
    .from(observations)
    .where(eq(observations.id, a.observationId));
  const amendedId = uid();
  await c.db.insert(observations).values({
    ...original,
    sequence: undefined,
    id: amendedId,
    kind: "transcription_amendment",
    version: 2,
    originalObservationId: original.id,
    supersedesObservationId: original.id,
    quantity: "95.000000",
    inputText: "95",
    reason: "Se transcribió 100 por error",
    evidence: "Planilla firmada que registra 95",
    recordedBy: admin.id,
    recordedAt: new Date(),
  });
  const second = await build(f, b.observationId);
  expect(first).toMatchObject({
    periodDifference: "-5.000000",
    baselineObservationId: original.id,
  });
  expect(second).toMatchObject({
    comparisonVersion: 2,
    expectedFromPreviousObservation: "65.000000",
    periodDifference: "0.000000",
    baselineObservationId: amendedId,
    observationId: b.observationId,
  });
  const review = await getCountReview(c.db, f.actor, b.sessionId);
  expect(review.history.map((row) => row.periodDifference)).toEqual([
    "0.000000",
    "-5.000000",
  ]);
});

it("applies session-wide dispute events only to their listed rows and uses event sequence for later explicit review", async () => {
  const f = await setup(),
    firstItem = await item("Referencia confiable"),
    secondItem = await item("Referencia disputada");
  await receive(f, firstItem.id, "10");
  await receive(f, secondItem.id, "10");
  const a = await observe(
    f,
    [
      { itemId: firstItem.id, quantity: "10.000000" },
      { itemId: secondItem.id, quantity: "10.000000" },
    ],
    "2026-12-13",
    { reviewed: true },
  );
  const b = await observe(
    f,
    [
      {
        itemId: firstItem.id,
        quantity: "10.000000",
        previousObservationId: a[0].observationId,
      },
      {
        itemId: secondItem.id,
        quantity: "10.000000",
        previousObservationId: a[1].observationId,
      },
    ],
    "2026-12-15",
  );
  await c.db.transaction(async (tx) => {
    await tx.insert(events).values({
      branchId: f.branchId,
      sessionId: a[0].sessionId,
      operationId: await operation(tx, f),
      kind: "correction_requested",
      actorId: admin.id,
      reason: "Revisar solo la segunda fila",
      data: { entryIds: [a[1].entryId] },
      createdAt: new Date("2026-12-14T10:00:00Z"),
    });
  });
  expect(await build(f, b[0].observationId)).toMatchObject({
    status: "conclusive",
  });
  expect(await build(f, b[1].observationId)).toMatchObject({
    status: "provisional",
    limitations: expect.arrayContaining(["baseline_disputed"]),
  });
  await c.db.transaction(async (tx) => {
    // The new event deliberately has an earlier declared timestamp: sequence is authoritative.
    await tx.insert(events).values({
      branchId: f.branchId,
      sessionId: a[1].sessionId,
      entryId: a[1].entryId,
      observationId: a[1].observationId,
      operationId: await operation(tx, f),
      kind: "review_recorded",
      actorId: admin.id,
      reason: "Cantidad confirmada; investigación abierta",
      data: { status: "unresolved" },
      createdAt: new Date("2026-12-14T09:00:00Z"),
    });
  });
  expect(await build(f, b[1].observationId)).toMatchObject({
    status: "conclusive",
    comparisonVersion: 2,
  });
});

it("flags an incomplete historical sale without manufacturing consumption", async () => {
  const f = await setup(),
    tracked = await item("Datos históricos incompletos");
  await receive(f, tracked.id, "10");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "10.000000" }],
    "2026-12-13",
    { reviewed: true },
  );
  const [product] = await c.db
    .insert(products)
    .values({ name: "Producto histórico sin composición" })
    .returning();
  const [sale] = await c.db
    .insert(sales)
    .values({
      branchId: f.branchId,
      origin: "counter",
      channel: "counter",
      fulfillment: "takeaway",
      status: "closed",
      totalAmount: "1.00",
      paidAmount: "0.00",
      businessDate: "2026-12-14",
      actorId: admin.id,
      createdAt: new Date("2026-12-14T10:00:00Z"),
    })
    .returning();
  const [order] = await c.db
    .insert(saleOrders)
    .values({
      branchId: f.branchId,
      saleId: sale.id,
      sequence: 1,
      totalAmount: "1.00",
      actorId: admin.id,
      createdAt: new Date("2026-12-14T10:00:00Z"),
    })
    .returning();
  await c.db.insert(saleLines).values({
    branchId: f.branchId,
    orderId: order.id,
    position: 0,
    productId: product.id,
    name: "Sin evidencia de composición",
    quantity: 1,
    unitPrice: "1.00",
    lineTotal: "1.00",
    compositionStatus: "legacy_unknown",
  });
  const [b] = await observe(
    f,
    [
      {
        itemId: tracked.id,
        quantity: "10.000000",
        previousObservationId: a.observationId,
      },
    ],
    "2026-12-15",
  );
  const result = await build(f, b.observationId);
  expect(result).toMatchObject({
    periodDifference: "0.000000",
    physicalNetMovement: "0.000000",
    movementIds: [],
    status: "provisional",
  });
  expect(result.limitations).toEqual(
    expect.arrayContaining([
      "sale_composition_missing",
      "sale_fulfillment_missing",
    ]),
  );
});

it("publishes missing evidence once on authorized review and rejects unknown evidence policies", async () => {
  const f = await setup(),
    tracked = await item("Primera revisión");
  await receive(f, tracked.id, "10");
  const [a] = await observe(
    f,
    [{ itemId: tracked.id, quantity: "9.000000" }],
    "2026-12-13",
  );
  await expect(
    getCountReview(c.db, { ...manager, branchId: f.branchId }, a.sessionId),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(
    await c.db
      .select()
      .from(comparisons)
      .where(eq(comparisons.entryId, a.entryId)),
  ).toHaveLength(0);
  const first = await getCountReview(c.db, f.actor, a.sessionId);
  const again = await getCountReview(c.db, f.actor, a.sessionId);
  expect(again.comparisons[0].comparisonId).toBe(
    first.comparisons[0].comparisonId,
  );
  expect(
    await c.db
      .select()
      .from(comparisons)
      .where(eq(comparisons.entryId, a.entryId)),
  ).toHaveLength(1);
  expect(() =>
    readCountComparisonEvidence({
      ...first.comparisons[0].coverage,
      classificationPolicyVersion: 999,
    }),
  ).toThrow();
  expect(JSON.stringify(first)).not.toMatch(
    /"(?:token|stockSnapshot|currentSnapshotId)"/,
  );
});

it("lists private comparison coverage by date and item without equating unknown valuation with zero", async () => {
  const f = await setup(),
    known = await item("Costo conocido"),
    unknown = await item("Costo no disponible");
  await receive(f, known.id, "10");
  await receive(f, unknown.id, "10");
  const a = await observe(
    f,
    [
      { itemId: known.id, quantity: "10.000000" },
      { itemId: unknown.id, quantity: "10.000000" },
    ],
    "2026-12-13",
    { reviewed: true },
  );
  const [b] = await observe(
    f,
    [
      {
        itemId: known.id,
        quantity: "9.000000",
        previousObservationId: a[0].observationId,
      },
    ],
    "2026-12-15",
  );
  const [next] = await observe(
    f,
    [
      {
        itemId: unknown.id,
        quantity: "9.000000",
        previousObservationId: a[1].observationId,
      },
    ],
    "2026-12-16",
    { unknownCost: true },
  );
  await build(f, b.observationId);
  await build(f, next.observationId);
  await expect(
    listCountReviews(c.db, { ...manager, branchId: f.branchId }, {}),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  const list = await listCountReviews(c.db, f.actor, {
    dateFrom: "2026-12-15",
    dateTo: "2026-12-16",
  });
  expect(list.rows.map((row) => row.sessionId)).toEqual([
    next.sessionId,
    b.sessionId,
  ]);
  expect(list.rows[0]).toMatchObject({
    comparableCount: 1,
    unknownValuedCount: 1,
    estimatedShortageValue: null,
  });
  expect(list.rows[1]).toMatchObject({
    comparableCount: 1,
    unknownValuedCount: 0,
    estimatedShortageValue: "2.000000",
  });
  expect(
    (
      await listCountReviews(c.db, f.actor, {
        itemId: known.id,
        dateFrom: "2026-12-15",
      })
    ).rows.map((row) => row.sessionId),
  ).toEqual([b.sessionId]);
});
