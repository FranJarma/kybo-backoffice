import { randomUUID as uid } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { cashSessions, cashSettings } from "@/db/cash-schema";
import { createSalesService } from "@/modules/sales/service";
import { runCashCommand } from "@/modules/cash/service";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  openingFixture,
  configureOpening,
  saleInput,
  submitOpening,
  createOpening,
} from "./helpers/inventory-count-opening";
import * as opening from "@/modules/inventory-counts/opening-gate";
import { inventoryCountReviewEvents } from "@/db/inventory-count-schema";
import { dailyOperationTasks } from "@/db/daily-operation-schema";
import { reconcileDailyOperations } from "@/modules/daily-operations/reconcile";
import { getDailyOperationSnapshot } from "@/modules/daily-operations/queries";
import { runTaskCommand } from "@/modules/daily-operations/commands";
import { executeCommand } from "@/modules/operations/command";
import { deliverLines } from "@/modules/fulfillment/service";
import { createPreparationService } from "@/modules/preparation/service";

vi.mock("server-only", () => ({}));
let c: Awaited<ReturnType<typeof createDataModelTestContext>>;
beforeAll(async () => {
  c = await createDataModelTestContext();
  vi.useFakeTimers({ toFake: ["Date"] });
}, 60000);
beforeEach(() => vi.setSystemTime(new Date("2026-12-14T08:00:00Z")));
afterAll(async () => {
  vi.useRealTimers();
  await c?.close();
});

it("leaves an unconfigured installation disabled for existing sales and cash", async () => {
  const f = await openingFixture(c.db, c.itemId);
  expect(
    (await createSalesService(c.db).create(f.staff, saleInput(f))).id,
  ).toBeTruthy();
  await expect(
    runCashCommand(c.db, f.manager, uid(), {
      action: "open",
      amount: "0",
      reason: "Primera apertura",
    }),
  ).resolves.toBeTruthy();
});

it.each([false, true])(
  "blocks every new sale channel and added table orders with required opening and cash active=%s",
  async (active) => {
    const f = await openingFixture(c.db, c.itemId),
      service = createSalesService(c.db);
    const table = await service.create(f.staff, saleInput(f, "table"));
    if (active) {
      await c.db
        .insert(cashSettings)
        .values({ branchId: f.branchId, activatedAt: new Date() });
      await c.db.insert(cashSessions).values({
        branchId: f.branchId,
        businessDate: "2026-12-14",
        openingCash: "0",
        closeTime: "23:00",
        timeZone: "UTC",
        openedBy: f.admin.id,
      });
    }
    await configureOpening(f, "required");
    for (const channel of [
      "counter",
      "table",
      "pedidosya",
      "ubereats",
    ] as const)
      await expect(
        service.create(f.staff, saleInput(f, channel)),
      ).rejects.toMatchObject({ code: "COUNT_OPENING_REQUIRED", status: 409 });
    await expect(
      service.addOrder(f.staff, table.id, {
        requestId: uid(),
        revision: table.revision,
        locatorMode: "automatic",
        lines: saleInput(f).lines,
      }),
    ).rejects.toMatchObject({ code: "COUNT_OPENING_REQUIRED", status: 409 });
    expect(
      await c.db.select().from(s.sales).where(eq(s.sales.branchId, f.branchId)),
    ).toHaveLength(1);
    expect(
      await c.db
        .select()
        .from(s.saleOrders)
        .where(eq(s.saleOrders.saleId, table.id)),
    ).toHaveLength(1);
  },
);

it("blocks cash opening before it activates cash or writes a session", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await configureOpening(f, "required");
  await expect(
    runCashCommand(c.db, f.manager, uid(), {
      action: "open",
      amount: "0",
      reason: "Primera apertura",
    }),
  ).rejects.toMatchObject({ code: "COUNT_OPENING_REQUIRED", status: 409 });
  expect(
    await c.db
      .select()
      .from(cashSettings)
      .where(eq(cashSettings.branchId, f.branchId)),
  ).toEqual([]);
  expect(
    await c.db
      .select()
      .from(cashSessions)
      .where(eq(cashSessions.branchId, f.branchId)),
  ).toEqual([]);
});

it("reports missing monitor openings to the owner even when nobody created a session", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await configureOpening(f, "monitor");
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    openingDate: "2026-12-14",
    state: "pending",
    blocked: false,
    sessionId: null,
    complete: false,
    override: null,
  });
  vi.setSystemTime(new Date("2026-12-14T09:01:00Z"));
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    state: "overdue",
    blocked: false,
    sessionId: null,
  });
  await expect(
    opening.getCountOpeningStatus(c.db, f.manager),
  ).rejects.toMatchObject({ status: 403 });
  for (const channel of ["counter", "table", "pedidosya", "ubereats"] as const)
    expect(
      (await createSalesService(c.db).create(f.staff, saleInput(f, channel)))
        .id,
    ).toBeTruthy();
});

it("uses submitted physical coverage without requiring administrative review or re-counting later scope changes", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await configureOpening(f, "required");
  const submitted = await submitOpening(f);
  expect(submitted.result).toMatchObject({
    status: "submitted",
    coverage: { complete: true },
  });
  await configureOpening(f, "required", {
    itemTolerances: [
      { itemId: f.itemId, absolute: "5", relativePercent: "10" },
    ],
  });
  const id = uid();
  await c.db.insert(s.items).values({
    id,
    code: `NEW-${id.toUpperCase()}`,
    name: "Insumo incorporado después del envío",
    class: "food",
    baseUnit: "g",
    purchasable: true,
    recipeUsable: true,
  });
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    state: "complete",
    complete: true,
    blocked: false,
    configurationChanged: true,
  });
  expect(
    (await createSalesService(c.db).create(f.staff, saleInput(f))).id,
  ).toBeTruthy();
  await expect(
    runCashCommand(c.db, f.manager, uid(), {
      action: "open",
      amount: "0",
      reason: "Primera apertura",
    }),
  ).resolves.toBeTruthy();
});

it("keeps a submitted opening within its original physical day after midnight and never extends it by a timezone change", async () => {
  const f = await openingFixture(c.db, c.itemId),
    service = createSalesService(c.db);
  await configureOpening(f, "required");
  await submitOpening(f);
  const input = saleInput(f);
  const original = await service.create(f.staff, input);
  vi.setSystemTime(new Date("2026-12-15T03:59:59Z"));
  expect((await service.create(f.staff, saleInput(f))).businessDate).toBe(
    "2026-12-15",
  );
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    openingDate: "2026-12-14",
    complete: true,
  });
  await configureOpening(f, "required", {
    timeZone: "America/Argentina/Buenos_Aires",
  });
  vi.setSystemTime(new Date("2026-12-15T04:00:00Z"));
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    openingDate: "2026-12-14",
    complete: true,
    physicalDayMatches: false,
    blocked: true,
  });
  await expect(service.create(f.staff, saleInput(f))).rejects.toMatchObject({
    code: "COUNT_OPENING_REQUIRED",
  });
  expect((await service.create(f.staff, input)).id).toBe(original.id);
  expect((await service.create(f.staff, input)).businessDate).toBe(
    "2026-12-14",
  );
  await configureOpening(f, "required");
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    openingDate: "2026-12-15",
    complete: false,
    sessionId: null,
  });
});

it.each([
  { openingWeekdays: [2], state: "closed" },
  { effectiveFrom: "2026-12-15", state: "inactive" },
  { effectiveThrough: "2026-12-13", state: "inactive" },
])(
  "does not invent an obligation on $state dates",
  async ({ state, ...policy }) => {
    const f = await openingFixture(c.db, c.itemId);
    await configureOpening(f, "required", policy);
    expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
      scheduleState: state,
      state: "not_required",
      blocked: false,
    });
    expect(
      (await createSalesService(c.db).create(f.staff, saleInput(f))).id,
    ).toBeTruthy();
  },
);

it("audits a bounded administrator override without resolving the overdue control", async () => {
  const f = await openingFixture(c.db, c.itemId),
    service = createSalesService(c.db);
  await configureOpening(f, "required");
  vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
  const input = {
    requestId: uid(),
    expectedSettingsRevision: 1,
    openingDate: "2026-12-14",
    validUntil: "2026-12-14T11:00:00Z",
    reason: "Apertura excepcional por ausencia de la encargada",
  };
  await expect(
    opening.authorizeOpeningOverride(c.db, f.manager, input),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    opening.authorizeOpeningOverride(c.db, f.admin, {
      ...input,
      openingDate: "2026-12-13",
    }),
  ).rejects.toMatchObject({ code: "COUNT_OPENING_CHANGED" });
  await expect(
    opening.authorizeOpeningOverride(c.db, f.admin, {
      ...input,
      validUntil: "2026-12-15T04:00:01Z",
    }),
  ).rejects.toMatchObject({ code: "COUNT_OVERRIDE_INVALID" });
  await expect(
    opening.authorizeOpeningOverride(c.db, f.admin, {
      ...input,
      validUntil: "2026-12-14T10:00:00Z",
    }),
  ).rejects.toMatchObject({ code: "COUNT_OVERRIDE_INVALID" });
  const authorized = await opening.authorizeOpeningOverride(
    c.db,
    f.admin,
    input,
  );
  expect(authorized.result).toMatchObject({
    openingDate: "2026-12-14",
    validUntil: "2026-12-14T11:00:00.000Z",
  });
  expect(
    (await opening.authorizeOpeningOverride(c.db, f.admin, input)).replayed,
  ).toBe(true);
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    state: "overdue",
    blocked: false,
    complete: false,
    sessionId: null,
    override: { authorizedBy: f.admin.id, reason: input.reason },
  });
  expect((await service.create(f.staff, saleInput(f))).id).toBeTruthy();
  vi.setSystemTime(new Date("2026-12-14T11:00:00Z"));
  await expect(service.create(f.staff, saleInput(f))).rejects.toMatchObject({
    code: "COUNT_OPENING_REQUIRED",
  });
  await c.db
    .update(s.operationalUsers)
    .set({ disabled: true })
    .where(eq(s.operationalUsers.userId, f.admin.id));
  await expect(
    opening.authorizeOpeningOverride(c.db, f.admin, input),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await c.db
      .select()
      .from(inventoryCountReviewEvents)
      .where(eq(inventoryCountReviewEvents.kind, "opening_override")),
  ).toHaveLength(1);
});

it("invalidates an existing override when an administrator changes its policy revision", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await configureOpening(f, "required");
  await opening.authorizeOpeningOverride(c.db, f.admin, {
    requestId: uid(),
    expectedSettingsRevision: 1,
    openingDate: "2026-12-14",
    validUntil: "2026-12-14T10:00:00Z",
    reason: "Autorización de apertura temporal",
  });
  await configureOpening(f, "required", { deadlineTime: "10:00" });
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    blocked: true,
    override: null,
    settingsRevision: 2,
  });
  await expect(
    createSalesService(c.db).create(f.staff, saleInput(f)),
  ).rejects.toMatchObject({ code: "COUNT_OPENING_REQUIRED" });
});

it("projects one neutral task per session and refuses generic task changes to a count", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await configureOpening(f, "monitor");
  const capture = await createOpening(f);
  await reconcileDailyOperations(c.db, f.manager, { requestId: uid() });
  await reconcileDailyOperations(c.db, f.manager, { requestId: uid() });
  const rows = await c.db
    .select()
    .from(dailyOperationTasks)
    .where(eq(dailyOperationTasks.documentId, capture.sessionId));
  expect(rows).toHaveLength(1);
  const task = rows[0];
  expect(task).toMatchObject({
    kind: "count",
    state: "pending",
    assignedTo: f.manager.id,
    quantity: null,
    unit: null,
    itemId: null,
  });
  for (const action of ["cancel", "report_blocked", "start"])
    await expect(
      runTaskCommand(c.db, f.manager, task.id, {
        requestId: uid(),
        expectedRevision: task.revision,
        action,
        reason: "Gestionar desde la tarea",
      }),
    ).rejects.toMatchObject({ status: 403 });
  expect(
    (
      await getDailyOperationSnapshot(c.db, f.staff, { mine: true })
    ).tasks.filter((row) => row.kind === "count"),
  ).toEqual([]);
  expect(
    (
      await getDailyOperationSnapshot(c.db, f.manager, { mine: true })
    ).tasks.find((row) => row.id === task.id),
  ).toMatchObject({ state: "pending", quantity: null });
  await submitOpening(f, capture);
  // A delayed task reconciliation must never expose private review state or an
  // old observed quantity through the shared daily board.
  await c.db
    .update(dailyOperationTasks)
    .set({
      state: "awaiting_review",
      quantity: "65",
      reason: "PRIVATE_VARIANCE",
    })
    .where(eq(dailyOperationTasks.id, task.id));
  const snapshot = await getDailyOperationSnapshot(c.db, f.manager, {
    mine: true,
    history: true,
  });
  expect(snapshot.tasks.find((row) => row.id === task.id)).toMatchObject({
    state: "done",
    quantity: null,
    unit: null,
    itemId: null,
    title: "Control de Inventario Diario",
  });
  expect(JSON.stringify(snapshot.tasks)).not.toContain("PRIVATE_VARIANCE");
  expect(JSON.stringify(snapshot.tasks)).not.toContain("awaiting_review");
  await reconcileDailyOperations(c.db, f.manager, { requestId: uid() });
  expect(
    await c.db
      .select()
      .from(dailyOperationTasks)
      .where(eq(dailyOperationTasks.documentId, capture.sessionId)),
  ).toHaveLength(1);
});

it("keeps an all-excluded partial submission incomplete even though it has zero mandatory rows", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await c.db
    .update(s.lotLocationBalances)
    .set({ quantity: "0" })
    .where(eq(s.lotLocationBalances.branchId, f.branchId));
  await c.db
    .update(s.locationStockBalances)
    .set({ quantity: "0" })
    .where(eq(s.locationStockBalances.branchId, f.branchId));
  await c.db
    .update(s.inventoryValuations)
    .set({ quantity: "0" })
    .where(eq(s.inventoryValuations.branchId, f.branchId));
  const catalog = await c.db.select({ id: s.items.id }).from(s.items);
  await configureOpening(f, "required", {
    exclusions: catalog.map((item) => ({
      itemId: item.id,
      locationId: f.locationId,
      reason: "Artículo sin uso durante la prueba",
    })),
  });
  const submitted = await submitOpening(f);
  expect(submitted.result).toMatchObject({
    status: "submitted",
    coverage: { required: 0, observed: 0, complete: false },
  });
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    complete: false,
    blocked: true,
    coverage: { required: 0, observed: 0, complete: false },
  });
  await expect(
    createSalesService(c.db).create(f.staff, saleInput(f)),
  ).rejects.toMatchObject({ code: "COUNT_OPENING_REQUIRED" });
});

it("permits delivery, collection and refund of existing orders and replays their successful sale/order keys", async () => {
  const f = await openingFixture(c.db, c.itemId),
    service = createSalesService(c.db);
  const input = saleInput(f, "table"),
    first = await service.create(f.staff, input);
  const orderInput = {
    requestId: uid(),
    revision: first.revision,
    locatorMode: "automatic",
    lines: saleInput(f).lines,
  };
  const table = await service.addOrder(f.staff, first.id, orderInput);
  await configureOpening(f, "required");
  expect((await service.create(f.staff, input)).id).toBe(first.id);
  expect(
    (await service.addOrder(f.staff, table.id, orderInput)).orderCount,
  ).toBe(2);
  const delivery = {
    requestId: uid(),
    orderId: table.orders[0].id,
    lines: table.orders[0].lines.map((line) => ({
      saleLineId: line.id,
      quantity: 1,
    })),
  };
  await expect(
    executeCommand(
      c.db,
      f.admin,
      f.branchId,
      delivery,
      "deliver",
      delivery,
      async (tx, ctx, operationId) => {
        await deliverLines(tx, ctx, { ...delivery, operationId });
        return { delivered: true };
      },
    ),
  ).resolves.toBeTruthy();
  const paid = await service.pay(f.manager, table.id, {
    requestId: uid(),
    revision: table.revision,
    payments: [{ collector: "local", methodId: f.methodId, amount: "200" }],
  });
  expect(paid.status).toBe("closed");
  const refunded = await service.cancel(f.manager, table.id, {
    requestId: uid(),
    revision: paid.revision,
    refundConfirmed: true,
    reason: "Devolución de una operación existente",
  });
  expect(refunded.status).toBe("cancelled");
  expect(refunded.payments.some((row) => row.kind === "refund")).toBe(true);
  expect(
    await c.db.select().from(s.sales).where(eq(s.sales.branchId, f.branchId)),
  ).toHaveLength(1);
});

it("preserves sale operation on an older schema before the count migration is installed", async () => {
  const legacy = await createDataModelTestContext({
    legacyInventoryCounts: true,
  });
  try {
    const f = await openingFixture(legacy.db, legacy.itemId);
    expect(
      (await createSalesService(legacy.db).create(f.staff, saleInput(f))).id,
    ).toBeTruthy();
    await expect(
      runCashCommand(legacy.db, f.manager, uid(), {
        action: "open",
        amount: "0",
        reason: "Apertura anterior a migración",
      }),
    ).resolves.toBeTruthy();
  } finally {
    await legacy.close();
  }
});

it("fails closed on a partial count installation instead of silently disabling a required policy", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await configureOpening(f, "required");
  await c.client.exec(
    "alter table inventory_count_branch_settings rename to inventory_count_branch_settings_unavailable",
  );
  try {
    await expect(
      createSalesService(c.db).create(f.staff, saleInput(f)),
    ).rejects.toMatchObject({ code: "COUNT_UNAVAILABLE", status: 503 });
    await expect(
      runCashCommand(c.db, f.manager, uid(), {
        action: "open",
        amount: "0",
        reason: "Apertura con configuración inaccesible",
      }),
    ).rejects.toMatchObject({ code: "COUNT_UNAVAILABLE", status: 503 });
    await expect(
      opening.getCountOpeningStatus(c.db, f.admin),
    ).rejects.toMatchObject({ code: "COUNT_UNAVAILABLE", status: 503 });
    expect(
      await c.db.select().from(s.sales).where(eq(s.sales.branchId, f.branchId)),
    ).toHaveLength(0);
  } finally {
    await c.client.exec(
      "alter table inventory_count_branch_settings_unavailable rename to inventory_count_branch_settings",
    );
  }
});

it("provides a neutral daily reminder before a manager has created today's session", async () => {
  const f = await openingFixture(c.db, c.itemId);
  await configureOpening(f, "monitor");
  expect(await opening.getCountOpeningReminder(c.db, f.manager)).toEqual({
    openingDate: "2026-12-14",
    sessionId: null,
    status: "pending",
    href: "/operations/inventory-control",
  });
  await expect(
    opening.getCountOpeningReminder(c.db, f.staff),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    (await getDailyOperationSnapshot(c.db, f.manager, {})).countReminder,
  ).toEqual({
    openingDate: "2026-12-14",
    sessionId: null,
    status: "pending",
    href: "/operations/inventory-control",
  });
  expect(
    (await getDailyOperationSnapshot(c.db, f.staff, { mine: true }))
      .countReminder,
  ).toBeNull();
  await submitOpening(f);
  expect(
    (await getDailyOperationSnapshot(c.db, f.manager, {})).countReminder,
  ).toMatchObject({ status: "submitted" });
});

it("allows preparation and delivery of an existing recipe order while new sales are blocked", async () => {
  const f = await openingFixture(c.db, c.itemId);
  const [item] = await c.db
    .select()
    .from(s.items)
    .where(eq(s.items.id, f.itemId));
  const [product] = await c.db
    .insert(s.products)
    .values({ name: `Preparación ${uid()}`, vatRate: "0" })
    .returning();
  await c.db
    .insert(s.branchProducts)
    .values({ branchId: f.branchId, productId: product.id, enabled: true });
  await c.db
    .insert(s.productPrices)
    .values({ productId: product.id, channel: "counter", amount: "100" });
  const [recipe] = await c.db
    .insert(s.recipes)
    .values({ kind: "product", productId: product.id })
    .returning();
  const [version] = await c.db
    .insert(s.recipeVersions)
    .values({
      recipeId: recipe.id,
      version: 1,
      compositionModel: "configurable",
      outputName: product.name,
      outputUnit: "unit",
      yieldQuantity: "1",
      actorId: f.admin.id,
    })
    .returning();
  const [line] = await c.db
    .insert(s.recipeLines)
    .values({ versionId: version.id, position: 0 })
    .returning();
  await c.db.insert(s.recipeOptions).values({
    lineId: line.id,
    position: 0,
    itemId: item.id,
    itemName: item.name,
    baseUnit: item.baseUnit,
    quantity: "1",
  });
  const [fulfillment] = await c.db
    .insert(s.productFulfillmentVersions)
    .values({
      productId: product.id,
      version: 1,
      mode: "recipe",
      recipeVersionId: version.id,
    })
    .returning();
  await c.db
    .insert(s.productFulfillments)
    .values({ productId: product.id, versionId: fulfillment.id });
  const [station] = await c.db
    .insert(s.preparationStations)
    .values({
      branchId: f.branchId,
      name: "Barra",
      consumptionLocationId: f.locationId,
    })
    .returning();
  await c.db.insert(s.preparationRoutes).values({
    branchId: f.branchId,
    productId: product.id,
    stationId: station.id,
  });
  const sale = await createSalesService(c.db).create(f.admin, {
    ...saleInput(f),
    lines: [
      {
        productId: product.id,
        quantity: 1,
        price: "100",
        expectedPrice: "100.00",
        expectedFulfillmentVersionId: fulfillment.id,
        expectedRecipeVersionId: version.id,
      },
    ],
  });
  const [task] = await c.db
    .select()
    .from(s.preparationTasks)
    .where(eq(s.preparationTasks.orderId, sale.orders[0].id));
  await configureOpening(f, "required");
  const preparation = createPreparationService(c.db);
  const started = await preparation.act(f.admin, task.id, {
    requestId: uid(),
    revision: task.revision,
    action: "start",
  });
  const ready = await preparation.act(f.admin, task.id, {
    requestId: uid(),
    revision: started.task.revision,
    action: "ready",
  });
  const delivered = await preparation.act(f.admin, task.id, {
    requestId: uid(),
    revision: ready.task.revision,
    action: "deliver",
  });
  expect(delivered.task.status).toBe("delivered");
  expect(await opening.getCountOpeningStatus(c.db, f.admin)).toMatchObject({
    blocked: true,
    sessionId: null,
  });
  expect(
    (
      await c.db
        .select()
        .from(s.locationStockBalances)
        .where(eq(s.locationStockBalances.branchId, f.branchId))
    )[0].quantity,
  ).toBe("99.000000");
});
