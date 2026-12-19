import {
  getOwnerOverview,
  nextActions,
} from "@/modules/operations/owner-overview";
import { randomUUID, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "../src/db/schema";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  previewInitialStock,
  approveInitialStock,
} from "@/modules/daily-inventory/initial-stock";
import { cupCode, lidCode } from "@/modules/daily-inventory/packaging";
import { emptyDraft } from "@/modules/daily-inventory/quantities";
import { generateVAPIDKeys, generateRequestDetails } from "web-push";
import {
  deviceSettings,
  sendInventoryPush,
  drainInventoryPush,
} from "@/modules/daily-inventory/push";
import {
  getCountAlerts,
  getDailyCount,
  submitDailyCount,
} from "@/modules/daily-inventory/service";
import { resolveFulfillmentComposition } from "@/modules/products/fulfillment";
import { reserveStock } from "@/modules/inventory/reservations";
import { consumeReservations } from "@/modules/inventory/consume-reservations";
import type { Actor } from "@/lib/access";
let fx: Awaited<ReturnType<typeof createDataModelTestContext>>;
const now = new Date("2026-12-18T13:00:00Z"),
  date = "2026-12-18",
  actorId = randomUUID(),
  countId = randomUUID(),
  station = randomUUID(),
  productId = randomUUID();
const owner: Actor = {
  id: actorId,
  role: "admin",
  accountKind: "personal",
  timeZone: "UTC",
};
const vapid = generateVAPIDKeys();
function device() {
  return {
    endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
    keys: {
      p256dh: generateVAPIDKeys().publicKey,
      auth: randomBytes(16).toString("base64url"),
    },
  };
}
const mine = device(),
  second = device(),
  expired = device(),
  revoked = device(),
  inactive = device();
const future = { ...owner, id: randomUUID() };
let cup: string, lid: string, versionId: string;
beforeAll(async () => {
  fx = await createDataModelTestContext();
  const { db } = fx;
  const journal = JSON.parse(
    await readFile("drizzle/meta/_journal.json", "utf8"),
  );
  for (const row of journal.entries.slice(38, 50))
    await fx.client.exec(await readFile("drizzle/" + row.tag + ".sql", "utf8"));
  const branchId = fx.mapping.initialBranch.id;
  owner.branchId = branchId;
  await db
    .insert(s.user)
    .values({ id: actorId, name: "Dueño", email: "owner@example.invalid" });
  await db
    .insert(s.operationalUsers)
    .values({ userId: actorId, role: "admin" });
  await db.insert(s.locations).values({
    id: station,
    branchId,
    name: "Estación de Trabajo",
    code: "WORK",
  });
  const packs = await db
    .insert(s.items)
    .values(
      [cupCode, lidCode].map((code) => ({
        code,
        name: code,
        class: "packaging",
        baseUnit: "unit",
        unitCost: "5",
        purchasable: true,
        recipeUsable: true,
      })),
    )
    .returning();
  cup = packs[0].id;
  lid = packs[1].id;
  await db.insert(s.products).values({ id: productId, name: "Bebida" });
  const [recipe] = await db
    .insert(s.recipes)
    .values({ productId, kind: "product" })
    .returning();
  const [v] = await db
    .insert(s.recipeVersions)
    .values({
      recipeId: recipe.id,
      version: 1,
      outputName: "Bebida",
      outputUnit: "unit",
      yieldQuantity: "1",
      actorId,
      compositionModel: "configurable",
    })
    .returning();
  versionId = v.id;
  const [line] = await db
    .insert(s.recipeLines)
    .values({ versionId, position: 0 })
    .returning();
  await db.insert(s.recipeOptions).values({
    lineId: line.id,
    position: 0,
    itemId: cup,
    itemName: "Vaso con tapa",
    baseUnit: "unit",
    quantity: "1",
  });
  const [fv] = await db
    .insert(s.productFulfillmentVersions)
    .values({
      productId,
      mode: "recipe",
      recipeVersionId: versionId,
      version: 1,
    })
    .returning();
  await db
    .insert(s.productFulfillments)
    .values({ productId, versionId: fv.id });
  future.branchId = branchId;
  await db
    .insert(s.user)
    .values({ id: future.id, name: "Otro", email: "second@example.invalid" });
  await db
    .insert(s.operationalUsers)
    .values({ userId: future.id, role: "admin" });
  for (const [index, subscription] of [
    mine,
    second,
    expired,
    revoked,
    inactive,
  ].entries()) {
    const actor = index === 1 ? future : { ...owner };
    if (index >= 3) {
      actor.id = randomUUID();
      await db.insert(s.user).values({
        id: actor.id,
        name: "Anterior",
        email: actor.id + "@example.invalid",
      });
      await db
        .insert(s.operationalUsers)
        .values({ userId: actor.id, role: "admin" });
    }
    await deviceSettings(db, actor, { action: "enable", subscription }, vapid);
    if (index === 4)
      await db
        .update(s.operationalUsers)
        .set({ disabled: true })
        .where(eq(s.operationalUsers.userId, actor.id));
  }
  const quantities = [fx.itemId, cup, lid].map((itemId, i) => {
    const values = [
      ["3", "1"],
      ["1000", "130"],
      ["1000", "110"],
    ][i];
    return {
      itemId,
      quantity: String(Number(values[0]) + Number(values[1])),
      locations: [fx.mapping.initialLocation.id, station].map(
        (locationId, j) => ({
          locationId,
          measurement: { ...emptyDraft(), loose: values[j] },
        }),
      ),
    };
  });
  for (let n = 0; n < 2; n++)
    await submitDailyCount(
      db,
      owner,
      { requestId: countId, actorId, date, quantities },
      now,
    );
}, 60000);
afterAll(async () => {
  await fx?.close();
});
it("muestra pendientes privados de la sucursal y distingue una caja anterior", async () => {
  const overview = await getOwnerOverview(fx.db, owner, now);
  expect(overview).toMatchObject({
    approved: false,
    phase: "opening",
    subscribed: true,
    dated: "2026-12-18",
    hasBudget: false,
  });
  const actual = nextActions({ ...overview!, cash: "2026-11-26" });
  expect(actual[0].title).toContain("26/11/2026");
  expect(actual.some((a) => a.title.includes("stock inicial"))).toBe(true);
  expect(
    await getOwnerOverview(fx.db, { ...owner, role: "manager" }, now),
  ).toBeNull();
  expect(
    await getOwnerOverview(fx.db, { ...owner, accountKind: "store" }, now),
  ).toBeNull();
  expect(
    await getOwnerOverview(fx.db, { ...owner, id: randomUUID() }, now),
  ).toBeNull();
});
it("enables only personal administrators and accepts verified browser endpoints", async () => {
  const { db } = fx;
  const status = { action: "status", endpoint: mine.endpoint };
  expect(await deviceSettings(db, owner, status, vapid)).toEqual({
    active: true,
    publicKey: vapid.publicKey,
  });
  expect((await deviceSettings(db, future, status, vapid)).active).toBe(false);
  await expect(
    deviceSettings(db, { ...owner, role: "manager" }, status, vapid),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    deviceSettings(db, { ...owner, accountKind: "store" }, status, vapid),
  ).rejects.toMatchObject({ status: 403 });
  for (const endpoint of [
    "https://127.0.0.1/push",
    "https://fcm.googleapis.com.example.org/fcm/send/123",
    "http://web.push.apple.com/a",
    "https://fcm.googleapis.com/other",
  ]) {
    await expect(
      deviceSettings(
        db,
        owner,
        { action: "enable", subscription: { ...mine, endpoint } },
        vapid,
      ),
    ).rejects.toThrow();
  }
  const attempts: string[] = [];
  const send: typeof sendInventoryPush = async (sub, payload) => {
    attempts.push(sub.endpoint);
    expect(JSON.parse(payload).id).toBe("test");
  };
  await expect(
    deviceSettings(db, future, { ...status, action: "test" }, vapid, send),
  ).rejects.toMatchObject({ status: 404 });
  await deviceSettings(db, owner, { ...status, action: "test" }, vapid, send);
  expect(attempts).toEqual([mine.endpoint]);
  await deviceSettings(db, future, { ...status, action: "disable" }, vapid);
  expect((await deviceSettings(db, owner, status, vapid)).active).toBe(true);
});
it("queues every active admin once, rechecks roles, encrypts, retries and removes expired subscriptions", async () => {
  const { db } = fx;
  expect((await getCountAlerts(db, owner)).alerts[0].pendingInitial).toBe(true);
  expect(await db.select().from(s.inventoryPushDeliveries)).toHaveLength(4);
  const [deviceRow] = await db
    .select()
    .from(s.inventoryPushDevices)
    .where(eq(s.inventoryPushDevices.endpoint, revoked.endpoint));
  await db
    .update(s.operationalUsers)
    .set({ role: "staff" })
    .where(eq(s.operationalUsers.userId, deviceRow.userId));
  const calls: string[] = [];
  const send: typeof sendInventoryPush = async (sub, payload, keys) => {
    calls.push(sub.endpoint);
    expect(JSON.parse(payload)).toMatchObject({
      id: countId,
      date,
      phase: "opening",
    });
    expect(payload).not.toContain("Dueño");
    expect(payload).not.toContain("1130");
    const encrypted = generateRequestDetails(sub, payload, {
      vapidDetails: { ...keys, subject: "https://kybo-backoffice.vercel.app" },
    });
    expect(encrypted.body).toBeTruthy();
    if (sub.endpoint === expired.endpoint) throw { statusCode: 410 };
    if (
      sub.endpoint === second.endpoint &&
      calls.filter((x) => x === sub.endpoint).length === 1
    )
      throw { statusCode: 503 };
  };
  await Promise.all([
    drainInventoryPush(db, vapid, send),
    drainInventoryPush(db, vapid, send),
  ]);
  expect(calls.sort()).toEqual(
    [mine.endpoint, second.endpoint, expired.endpoint, second.endpoint].sort(),
  );
  expect(
    await db
      .select()
      .from(s.inventoryPushDevices)
      .where(eq(s.inventoryPushDevices.endpoint, expired.endpoint)),
  ).toHaveLength(0);
  expect(
    (await db.select().from(s.inventoryPushDeliveries)).filter((x) => x.sentAt),
  ).toHaveLength(2);
  await deviceSettings(
    db,
    owner,
    { action: "disable", endpoint: mine.endpoint },
    vapid,
  );
  expect(
    (
      await deviceSettings(
        db,
        owner,
        { action: "status", endpoint: mine.endpoint },
        vapid,
      )
    ).active,
  ).toBe(false);
}, 15000);
it("reviews by location and refuses managers, stale reviews and double application", async () => {
  const { db } = fx;
  const manager: Actor = { ...owner, role: "manager" };
  await expect(previewInitialStock(db, manager, countId)).rejects.toMatchObject(
    { status: 403 },
  );
  expect(
    (await getDailyCount(db, manager, date))?.initialStock,
  ).toBeUndefined();
  expect((await getDailyCount(db, owner, date))?.initialStock).toBe("pending");
  const review = await previewInitialStock(db, owner, countId);
  expect(review.recipes).toBe(1);
  expect(review.rows).toHaveLength(6);
  expect(
    review.rows.find((x) => x.itemId === fx.itemId && x.locationId !== station),
  ).toMatchObject({ delta: "-9.000000" });
  const input = {
    countId,
    requestId: randomUUID(),
    actorId,
    fingerprint: review.fingerprint,
  };
  await expect(
    approveInitialStock(db, manager, input, now),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    approveInitialStock(
      db,
      owner,
      { ...input, fingerprint: "0".repeat(64) },
      now,
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(await db.select().from(s.inventoryInitializations)).toHaveLength(0);
  const before = await db.select().from(s.locationStockBalances);
  await fx.client.exec(
    "CREATE FUNCTION fail_activation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'rollback'; END $$; CREATE TRIGGER test_failure BEFORE INSERT ON recipe_versions FOR EACH ROW EXECUTE FUNCTION fail_activation()",
  );
  await expect(approveInitialStock(db, owner, input, now)).rejects.toThrow();
  expect(await db.select().from(s.locationStockBalances)).toEqual(before);
  expect(await db.select().from(s.inventoryInitializations)).toHaveLength(0);
  await fx.client.exec("DROP TRIGGER test_failure ON recipe_versions");
  const receipt = await approveInitialStock(db, owner, input, now);
  expect((await getOwnerOverview(db, owner, now))?.approved).toBe(true);
  expect((await getCountAlerts(db, owner)).total).toBe(0);
  expect(receipt).toMatchObject({ changes: 6, recipes: 1 });
  expect(await approveInitialStock(db, owner, input, now)).toEqual(receipt);
  await expect(
    approveInitialStock(db, owner, { ...input, requestId: randomUUID() }, now),
  ).rejects.toMatchObject({ status: 409 });
  expect((await getDailyCount(db, owner, date))?.initialStock).toBe("approved");
  const values = await db.select().from(s.inventoryValuations);
  expect(values.find((v) => v.itemId === cup)).toMatchObject({
    quantity: "1130.000000",
    value: "5650.000000",
  });
  expect(values.find((v) => v.itemId === fx.itemId)).toMatchObject({
    quantity: "4.000000",
    value: null,
  });
  expect(
    await db
      .select()
      .from(s.recipeLines)
      .where(eq(s.recipeLines.versionId, versionId)),
  ).toHaveLength(1);
});
it("reserves and consumes exactly one cup and one lid on the new version", async () => {
  const { db } = fx;
  const branchId = owner.branchId!;
  await db.transaction(async (tx) => {
    const ctx = { branchId, actorId, role: "admin" as const, timeZone: "UTC" };
    const [active] = await tx
      .select()
      .from(s.productFulfillments)
      .where(eq(s.productFulfillments.productId, productId));
    const [v] = await tx
      .select()
      .from(s.productFulfillmentVersions)
      .where(eq(s.productFulfillmentVersions.id, active.versionId));
    const { components } = await resolveFulfillmentComposition(tx, v, {
      productId,
      quantity: "1",
      selections: [],
      expectedVersionId: v.id,
    });
    expect(components).toEqual([
      { itemId: cup, quantity: "1.000000" },
      { itemId: lid, quantity: "1.000000" },
    ]);
    const [sale] = await tx
      .insert(s.sales)
      .values({
        branchId,
        origin: "counter",
        channel: "counter",
        fulfillment: "takeaway",
        status: "closed",
        totalAmount: "0",
        paidAmount: "0",
        businessDate: date,
        actorId,
      })
      .returning();
    const [order] = await tx
      .insert(s.saleOrders)
      .values({
        branchId,
        saleId: sale.id,
        sequence: 1,
        totalAmount: "0",
        actorId,
      })
      .returning();
    const [line] = await tx
      .insert(s.saleLines)
      .values({
        branchId,
        orderId: order.id,
        productId,
        name: "Bebida",
        quantity: 1,
        position: 0,
        unitPrice: "0",
        lineTotal: "0",
      })
      .returning();
    const [{ id: documentId }] = await tx
      .insert(s.stockDocuments)
      .values({ branchId, kind: "sale", saleLineId: line.id })
      .returning();
    const [{ id: operationId }] = await tx
      .insert(s.stockOperations)
      .values({
        branchId,
        action: "sale",
        actorId,
        requestId: randomUUID(),
        fingerprint: "test",
      })
      .returning();
    const reserved = await reserveStock(tx, ctx, {
      operationId,
      documentId,
      demands: components.map((c) => ({ ...c, locationId: station })),
    });
    await consumeReservations(tx, ctx, operationId, [
      {
        documentId,
        action: "sale_consume",
        consume: reserved.allocations,
        reservationId: reserved.reservationId,
      },
    ]);
  });
  const stock = await db
    .select()
    .from(s.locationStockBalances)
    .where(eq(s.locationStockBalances.locationId, station));
  expect(stock.find((x) => x.itemId === cup)?.quantity).toBe("129.000000");
  expect(stock.find((x) => x.itemId === lid)?.quantity).toBe("109.000000");
});

it("sends one closing summary for a critical deviation plus an uncounted item, without double counting the new balances", async () => {
  const { db } = fx;
  const quantities = [fx.itemId, cup, lid].map((itemId, i) => ({
    itemId,
    quantity: [null, "0", "1109"][i],
    locations: [fx.mapping.initialLocation.id, station].map(
      (locationId, j) => ({
        locationId,
        measurement:
          i === 0 && j === 0
            ? { ...emptyDraft(), notCounted: true, note: "No se pudo acceder" }
            : { ...emptyDraft(), loose: i === 2 ? ["1000", "109"][j] : "0" },
      }),
    ),
  }));
  const input = {
    phase: "closing",
    actorId,
    date,
    requestId: randomUUID(),
    quantities,
  };
  const result = await submitDailyCount(db, owner, input, now);
  expect(result?.review?.rows.find((row) => row.itemId === lid)).toMatchObject({
    expectedQuantity: "1109.000000",
    difference: "0.000000",
  });
  expect(result?.result).toMatchObject({
    criticalCount: 1,
    notCountedCount: 1,
  });
  const alerts = await getCountAlerts(db, owner);
  expect(alerts).toMatchObject({
    total: 1,
    alerts: [{ notCounted: 1, pendingInitial: false }],
  });
  const payloads: string[] = [];
  await drainInventoryPush(db, vapid, async (sub, payload) => {
    expect(sub.endpoint).toBe(second.endpoint);
    payloads.push(JSON.parse(payload).body);
  });
  expect(payloads).toEqual(["1 desvío crítico. 1 insumo sin contar."]);
});
