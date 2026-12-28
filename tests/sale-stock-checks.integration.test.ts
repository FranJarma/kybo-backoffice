import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { createDataModelTestContext } from "./helpers/data-model-database";
import { createSalesService } from "@/modules/sales/service";
import { pendingSaleChecks } from "@/modules/inventory/sale-recounts";
import { SaleStockWarning } from "@/modules/inventory/stock-shortages";
import { deliverLines } from "@/modules/fulfillment/service";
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
const productId = randomUUID(),
  versionId = randomUUID(),
  methodId = randomUUID();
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
  await c.db.insert(s.products).values({ id: productId, name: "Gaseosa" });
  await c.db.insert(s.branchProducts).values({
    branchId,
    productId,
    enabled: true,
    dispatchLocationId: locationId,
  });
  await c.db
    .insert(s.productPrices)
    .values({ productId, channel: "counter", amount: "100" });
  await c.db.insert(s.productFulfillmentVersions).values({
    id: versionId,
    productId,
    version: 1,
    mode: "direct",
    itemId: c.itemId,
    quantity: "1",
  });
  await c.db.insert(s.productFulfillments).values({ productId, versionId });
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
function order(quantity: number, stockConfirmation?: string) {
  return {
    requestId: randomUUID(),
    origin: "counter",
    channel: "counter",
    fulfillment: "takeaway",
    locatorMode: "automatic",
    lines: [
      {
        productId,
        quantity,
        price: "100",
        expectedPrice: "100.00",
        expectedFulfillmentVersionId: versionId,
      },
    ],
    payments: [
      { collector: "local", methodId, amount: String(100 * quantity) },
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
        quantity: value,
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
it("protects blocked and expired lots even if the cashier has a previous confirmation", async () => {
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
  const service = createSalesService(c.db);
  const first = await service.create(staff, order(15)).catch((e) => e);
  expect(first.message).toContain("faltan 3 unid.");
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
  await deliver(sale.orders[0], 15);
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

async function deliver(
  order: { id: string; lines: { id: string }[] },
  quantity: number,
) {
  const operationId = randomUUID();
  await c.db.transaction(async (tx) => {
    await tx.insert(s.stockOperations).values({
      id: operationId,
      requestId: operationId,
      actorId: actor.id,
      branchId,
      action: "deliver",
      fingerprint: "test",
    });
    await deliverLines(
      tx,
      { actorId: actor.id, branchId, role: "admin", timeZone: "UTC" },
      {
        operationId,
        orderId: order.id,
        lines: [{ saleLineId: order.lines[0].id, quantity }],
      },
    );
  });
}

it("defers a stale count, accepts a fresh zero and supports another sale at zero", async () => {
  const service = createSalesService(c.db);
  const warning = await service.create(staff, order(15)).catch((e) => e);
  const sale = await service.create(
    staff,
    order(15, warning.stockConfirmation),
  );
  const stale = await count("opening", "15");
  await deliver(sale.orders[0], 15);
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
  await deliver(again.orders[0], 1);
  expect(await balance()).toMatchObject({
    quantity: "0.000000",
    reserved: "0.000000",
  });
  expect(await pendingSaleChecks(c.db, branchId)).toHaveLength(1);
});
