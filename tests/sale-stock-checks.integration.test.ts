import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { createDataModelTestContext } from "./helpers/data-model-database";
import { createSalesService } from "@/modules/sales/service";
import { pendingSaleChecks } from "@/modules/inventory/sale-recounts";
import { SaleStockWarning } from "@/modules/inventory/stock-shortages";
import { createPreparationService } from "@/modules/preparation/service";
import { formatTransferAmount } from "@/modules/transfers/quantities";
import { emptyDraft } from "@/modules/daily-inventory/quantities";
import {
  getCountCatalog,
  submitDailyCount,
} from "@/modules/daily-inventory/service";
import type { Actor } from "@/lib/access";
let c: Awaited<ReturnType<typeof createDataModelTestContext>>;
let branchId: string, locationId: string;
const actor: Actor = {
  id: randomUUID(),
  role: "admin",
  timeZone: "UTC",
  accountKind: "personal",
};
const staff: Actor = { ...actor, id: randomUUID(), role: "staff" };
const methodId = randomUUID();
let drink: Awaited<ReturnType<typeof addProduct>>;
const now = new Date("2026-12-28T12:00:00Z"),
  date = "2026-12-28";
beforeEach(async () => {
  c = await createDataModelTestContext();
  const journal = JSON.parse(
    await readFile("drizzle/meta/_journal.json", "utf8"),
  );
  for (const row of journal.entries.slice(38, 50))
    await c.client.exec(await readFile("drizzle/" + row.tag + ".sql", "utf8"));
  branchId = c.mapping.initialBranch.id;
  locationId = c.mapping.initialLocation.id;
  for (const a of [actor, staff]) {
    a.branchId = branchId;
    await c.db
      .insert(s.user)
      .values({ id: a.id, name: a.role, email: a.id + "@example.invalid" });
    await c.db
      .insert(s.operationalUsers)
      .values({ userId: a.id, role: a.role });
    if (a.role !== "admin")
      await c.db
        .insert(s.branchMemberships)
        .values({ branchId, userId: a.id, role: a.role });
  }
  await c.db
    .insert(s.paymentMethods)
    .values({ id: methodId, name: "Efectivo", kind: "cash" });
  await c.db
    .insert(s.dailyInventoryPolicies)
    .values({ itemId: c.itemId, branchId, frequency: "weekly", tolerance: "0" })
    .onConflictDoUpdate({
      target: [
        s.dailyInventoryPolicies.branchId,
        s.dailyInventoryPolicies.itemId,
      ],
      set: { frequency: "weekly" },
    });
}, 90000);
afterEach(async () => {
  await c?.close();
});

async function setupLatte() {
  await c.db
    .update(s.items)
    .set({ name: "Leche", baseUnit: "ml" })
    .where(eq(s.items.id, c.itemId));
  drink = await addProduct("Latte", "recipe", c.itemId);
}

async function addProduct(
  name: string,
  mode: "recipe" | "direct",
  itemId: string,
  amount = "1",
) {
  const productId = randomUUID(),
    versionId = randomUUID();
  await c.db.insert(s.products).values({ id: productId, name });
  await c.db.insert(s.branchProducts).values({
    branchId,
    productId,
    enabled: true,
    dispatchLocationId: locationId,
  });
  await c.db
    .insert(s.productPrices)
    .values({ productId, channel: "counter", amount: "100" });
  let recipeVersionId: string | null = null;
  if (mode === "recipe") {
    const [item] = await c.db
      .select()
      .from(s.items)
      .where(eq(s.items.id, itemId));
    const [station] = await c.db
      .insert(s.preparationStations)
      .values({
        branchId,
        name,
        consumptionLocationId: locationId,
      })
      .returning();
    await c.db
      .insert(s.preparationRoutes)
      .values({ branchId, productId, stationId: station.id });
    const [recipe] = await c.db
      .insert(s.recipes)
      .values({ kind: "product", productId })
      .returning();
    const [version] = await c.db
      .insert(s.recipeVersions)
      .values({
        recipeId: recipe.id,
        version: 1,
        compositionModel: "configurable",
        outputName: name,
        outputUnit: "unit",
        yieldQuantity: "1",
        actorId: actor.id,
      })
      .returning();
    recipeVersionId = version.id;
    const [line] = await c.db
      .insert(s.recipeLines)
      .values({ versionId: version.id, position: 0 })
      .returning();
    await c.db.insert(s.recipeOptions).values({
      lineId: line.id,
      position: 0,
      itemId,
      itemName: item.name,
      baseUnit: item.baseUnit,
      quantity: amount,
    });
  }
  await c.db.insert(s.productFulfillmentVersions).values({
    id: versionId,
    productId,
    version: 1,
    mode,
    ...(mode === "recipe" ? { recipeVersionId } : { itemId, quantity: amount }),
  });
  await c.db.insert(s.productFulfillments).values({ productId, versionId });
  return {
    productId,
    expectedFulfillmentVersionId: versionId,
    expectedRecipeVersionId: recipeVersionId,
  };
}
function order(
  quantity: number,
  stockConfirmation?: string,
  products = [drink],
) {
  return {
    requestId: randomUUID(),
    origin: "counter",
    channel: "counter",
    fulfillment: "takeaway",
    locatorMode: "automatic",
    lines: products.map((product) => ({
      ...product,
      quantity,
      price: "100",
      expectedPrice: "100.00",
    })),
    payments: [
      {
        collector: "local",
        methodId,
        amount: String(100 * quantity * products.length),
      },
    ],
    stockConfirmation,
  };
}
async function balance() {
  return (
    await c.db
      .select()
      .from(s.locationStockBalances)
      .where(eq(s.locationStockBalances.itemId, c.itemId))
  )[0];
}
async function count(
  phase: "opening" | "closing",
  quantity: string,
  day = date,
) {
  const catalog = await getCountCatalog(c.db, actor, day, phase);
  return {
    actorId: actor.id,
    requestId: randomUUID(),
    phase,
    date: day,
    quantities: catalog.items.map((item) => {
      const value = item.itemId === c.itemId ? quantity : "0";
      return {
        itemId: item.itemId,
        quantity: formatTransferAmount(value + ".000000", item.baseUnit),
        locations: [
          {
            locationId,
            saleCheck: item.saleChecks?.[locationId],
            measurement: { ...emptyDraft(), loose: value },
          },
        ],
      };
    }),
  };
}
it.each([
  ["Pepsi en lata", "direct", "unit"],
  ["Tapa de waffle de chipá", "recipe", "unit"],
  ["Bebida de venta directa", "direct", "ml"],
] as const)(
  "blocks %s by itself and alongside a confirmed ingredient shortage",
  async (name, mode, baseUnit) => {
    await setupLatte();
    const [item] = await c.db
      .insert(s.items)
      .values({
        code: "STRICT",
        name,
        class: "food",
        baseUnit,
        purchasable: true,
        recipeUsable: mode === "recipe",
      })
      .returning();
    const strict = await addProduct("Producto", mode, item.id);
    const service = createSalesService(c.db);
    const milk = await service.create(staff, order(15)).catch((e) => e);
    expect(milk).toBeInstanceOf(SaleStockWarning);
    for (const products of [[strict], [drink, strict]]) {
      const error = await service
        .create(staff, order(15, milk.stockConfirmation, products))
        .catch((e) => e);
      expect(error).toMatchObject({ code: "INSUFFICIENT_STOCK", status: 409 });
      expect(error.message).toContain(name);
      expect(error.message).toContain("Necesitás stock registrado de " + name);
      expect(error.stockConfirmation).toBeUndefined();
    }
    expect(await balance()).toMatchObject({
      quantity: "12.000000",
      reserved: "0.000000",
    });
    expect(await pendingSaleChecks(c.db, branchId)).toHaveLength(0);
    expect(await c.db.select().from(s.salePayments)).toHaveLength(0);
    expect(await c.db.select().from(s.stockAdjustments)).toHaveLength(0);
  },
);

it("allows weighed pearls and measured juice alongside an in-stock can", async () => {
  await c.db
    .update(s.items)
    .set({ name: "Pepsi en lata", class: "beverage", recipeUsable: false })
    .where(eq(s.items.id, c.itemId));
  const [pearls, juice] = await c.db
    .insert(s.items)
    .values([
      {
        code: "PEARLS",
        name: "Perlas explosivas",
        class: "food",
        baseUnit: "g",
        purchasable: true,
        recipeUsable: true,
      },
      {
        code: "JUICE",
        name: "Jugo de naranja",
        class: "food",
        baseUnit: "ml",
        purchasable: true,
        recipeUsable: true,
      },
    ])
    .returning();
  const products = [
    await addProduct("Perlas", "recipe", pearls.id, "40"),
    await addProduct("Jugo", "recipe", juice.id, "175"),
    await addProduct("Pepsi en lata", "direct", c.itemId),
  ];
  const service = createSalesService(c.db);
  const warning = await service
    .create(staff, order(1, undefined, products))
    .catch((e) => e);
  expect(warning).toBeInstanceOf(SaleStockWarning);
  expect(warning.message).toContain("faltan 40 g");
  expect(warning.message).toContain("faltan 175 ml");
  await service.create(staff, order(1, warning.stockConfirmation, products));
  expect(await balance()).toMatchObject({
    quantity: "12.000000",
    reserved: "1.000000",
  });
  expect(await pendingSaleChecks(c.db, branchId)).toHaveLength(2);
  expect(await c.db.select().from(s.salePayments)).toHaveLength(1);
});

it("protects blocked and expired lots even if the cashier has a previous confirmation", async () => {
  await setupLatte();
  const service = createSalesService(c.db);
  const first = await service.create(staff, order(15)).catch((e) => e);
  expect(first).toBeInstanceOf(SaleStockWarning);
  for (const patch of [
    { blocked: true },
    { blocked: false, expiresOn: "2020-01-01" },
  ]) {
    await c.db
      .update(s.inventoryLots)
      .set(patch)
      .where(eq(s.inventoryLots.id, c.lotId));
    const err = await service
      .create(staff, order(15, first.stockConfirmation))
      .catch((e) => e);
    expect(err).toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect(err.stockConfirmation).toBeUndefined();
  }
  await c.db
    .update(s.inventoryLots)
    .set({ expiresOn: null })
    .where(eq(s.inventoryLots.id, c.lotId));
  expect(await balance()).toMatchObject({
    quantity: "12.000000",
    reserved: "0.000000",
  });
  expect(await c.db.select().from(s.salePayments)).toHaveLength(0);
});
it("reserves only the confirmed gap, records one payment, protects pending orders, then reconciles by location once", async () => {
  await setupLatte();
  const service = createSalesService(c.db);
  const first = await service.create(staff, order(15)).catch((e) => e);
  expect(first.message).toContain("faltan 3 ml");
  await expect(
    service.create(staff, order(16, first.stockConfirmation)),
  ).rejects.toBeInstanceOf(SaleStockWarning);
  await expect(
    service.create(actor, order(15, first.stockConfirmation)),
  ).rejects.toBeInstanceOf(SaleStockWarning);
  const command = order(15, first.stockConfirmation);
  const sale = await service.create(staff, command);
  expect((await service.create(staff, command)).id).toBe(sale.id);
  expect(await c.db.select().from(s.salePayments)).toHaveLength(1);
  expect(await balance()).toMatchObject({
    quantity: "15.000000",
    reserved: "15.000000",
  });
  expect(await pendingSaleChecks(c.db, branchId)).toHaveLength(1);
  expect(await pendingSaleChecks(c.db, randomUUID())).toHaveLength(0);
  const opening = await count("opening", "2");
  await expect(
    submitDailyCount(c.db, staff, { ...opening, actorId: staff.id }, now),
  ).rejects.toMatchObject({ status: 403 });
  const pending = await submitDailyCount(c.db, actor, opening, now);
  expect(pending?.result?.saleChecks).toEqual({ verified: 0, pending: 1 });
  expect(await balance()).toMatchObject({
    quantity: "15.000000",
    reserved: "15.000000",
  });
  await prepare(sale.orders[0].id);
  expect(await balance()).toMatchObject({
    quantity: "0.000000",
    reserved: "0.000000",
  });
  const closing = await count("closing", "7");
  expect(
    closing.quantities.find((i) => i.itemId === c.itemId)?.locations[0]
      .saleCheck,
  ).toBeTruthy();
  for (let i = 0; i < 2; i++) {
    const done = await submitDailyCount(c.db, actor, closing, now);
    expect(done?.result?.saleChecks).toEqual({ verified: 1, pending: 0 });
  }
  expect(await pendingSaleChecks(c.db, branchId)).toHaveLength(0);
  expect(await balance()).toMatchObject({
    quantity: "7.000000",
    reserved: "0.000000",
  });
  const counts = await c.db
    .select()
    .from(s.stockMovements)
    .where(eq(s.stockMovements.action, "count"));
  expect(counts.map((c) => c.quantity)).toEqual(["3.000000", "7.000000"]);
  expect(await c.db.select().from(s.purchaseReceipts)).toHaveLength(0);
});

async function prepare(orderId: string) {
  const [task] = await c.db
    .select()
    .from(s.preparationTasks)
    .where(eq(s.preparationTasks.orderId, orderId));
  const service = createPreparationService(c.db);
  const started = await service.act(actor, task.id, {
    requestId: randomUUID(),
    revision: task.revision,
    action: "start",
  });
  await service.act(actor, task.id, {
    requestId: randomUUID(),
    revision: started.task.revision,
    action: "ready",
  });
}

it("defers a stale count, accepts a fresh zero and supports another sale at zero", async () => {
  await setupLatte();
  const service = createSalesService(c.db);
  const warning = await service.create(staff, order(15)).catch((e) => e);
  const sale = await service.create(
    staff,
    order(15, warning.stockConfirmation),
  );
  const stale = await count("opening", "15");
  await prepare(sale.orders[0].id);
  const opening = await submitDailyCount(c.db, actor, stale, now);
  expect(opening?.result?.saleChecks).toEqual({ verified: 0, pending: 1 });
  expect((await balance()).quantity).toBe("0.000000");
  const closing = await submitDailyCount(
    c.db,
    actor,
    await count("closing", "0"),
    now,
  );
  expect(closing?.result?.saleChecks).toEqual({ verified: 1, pending: 0 });
  expect(await pendingSaleChecks(c.db, branchId)).toHaveLength(0);
  const next = await service.create(staff, order(1)).catch((e) => e);
  expect(next).toBeInstanceOf(SaleStockWarning);
  expect(next.message).toContain("disponibles: 0");
  const again = await service.create(staff, order(1, next.stockConfirmation));
  await prepare(again.orders[0].id);
  expect(await balance()).toMatchObject({
    quantity: "0.000000",
    reserved: "0.000000",
  });
  expect(await pendingSaleChecks(c.db, branchId)).toHaveLength(1);
});
