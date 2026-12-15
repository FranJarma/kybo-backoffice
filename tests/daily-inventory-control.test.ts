import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  historyRangeFromQuery,
  historyRangeSchema,
  historyRowsMatching,
  recentHistoryRange,
} from "../src/modules/daily-inventory/history-filters";
import { compareCount } from "../src/modules/daily-inventory/comparison";
import {
  getDailyInventory,
  getDailyCount,
  getCountHistory,
  submitDailyCount,
  parseCountQuantity,
} from "../src/modules/daily-inventory/service";
import { postMovement } from "../src/modules/inventory/ledger";
import type { Actor } from "../src/lib/access";

let fixture: Awaited<ReturnType<typeof createDataModelTestContext>>;
let manager: Actor, admin: Actor;
let secondItem: string;
const dayOne = new Date("2026-12-15T16:00:00Z"); // 13:00 in Argentina, after the suggested deadline
const dayTwo = new Date("2026-12-16T13:00:00Z");
beforeAll(async () => {
  fixture = await createDataModelTestContext();
  await fixture.client.exec(
    await readFile("drizzle/0038_daily_inventory_control.sql", "utf8"),
  );
  const branchId = fixture.mapping.initialBranch.id;
  manager = {
    id: randomUUID(),
    role: "manager",
    branchId,
    timeZone: "America/Argentina/Buenos_Aires",
    accountKind: "personal",
  };
  admin = { ...manager, id: randomUUID(), role: "admin" };
  await fixture.db.insert(schema.user).values(
    [manager, admin].map((actor) => ({
      id: actor.id,
      name: actor.role,
      email: `${actor.id}@example.invalid`,
    })),
  );
  await fixture.db
    .update(schema.items)
    .set({ unitCost: "10.000000" })
    .where(eq(schema.items.id, fixture.itemId));
  const [extra] = await fixture.db
    .insert(schema.items)
    .values({
      name: "Agua",
      code: "COUNT-WATER",
      baseUnit: "ml",
      class: "beverage",
      recipeUsable: true,
      purchasable: true,
    })
    .returning();
  secondItem = extra.id;
}, 30_000);
afterAll(async () => {
  await fixture?.close();
});

it("compares recorded sales and receipts without counting a later bookkeeping adjustment twice", () => {
  const previous = {
    quantity: "100.000000",
    movementTotals: { sale_consume: "-12.000000" },
  };
  expect(
    compareCount(
      {
        itemId: "x",
        quantity: "89.000000",
        unitCost: "10.000000",
        movementTotals: {
          sale_consume: "-32.000000",
          receipt: "10.000000",
          count: "-8.000000",
        },
      },
      previous,
    ),
  ).toMatchObject({
    expectedQuantity: "90.000000",
    difference: "-1.000000",
    estimatedLoss: "10.000000",
  });
  expect(parseCountQuantity("1,250", "g")).toBe("1250.000000");
  expect(parseCountQuantity("0", "unit")).toBe("0.000000");
});

it("records complete counts, preserves stock, compares actual movements and restricts private data", async () => {
  const { db, itemId, lotId } = fixture;
  const first = await getDailyInventory(db, manager, dayOne);
  expect(first.items.map((item) => item.name)).toEqual([
    "Agua",
    "Artículo histórico",
  ]);
  const input = {
    actorId: manager.id,
    requestId: randomUUID(),
    date: first.today,
    quantities: [
      { itemId, quantity: "12" },
      { itemId: secondItem, quantity: "0" },
    ],
  };
  const before = await db.select().from(schema.locationStockBalances);
  await expect(
    submitDailyCount(
      db,
      manager,
      { ...input, quantities: input.quantities.slice(0, 1) },
      dayOne,
    ),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_CHANGED" });
  const baseline = await submitDailyCount(db, manager, input, dayOne);
  expect(baseline?.review).toBeNull();
  expect(await submitDailyCount(db, manager, input, dayOne)).toEqual(baseline);
  await expect(
    submitDailyCount(
      db,
      manager,
      {
        ...input,
        quantities: [{ itemId, quantity: "11" }, input.quantities[1]],
      },
      dayOne,
    ),
  ).rejects.toMatchObject({ code: "COUNT_EXISTS" });
  expect(await db.select().from(schema.locationStockBalances)).toEqual(before);
  expect(
    (await getDailyCount(db, admin, first.today))?.review?.rows.every(
      (row) => row.difference === null,
    ),
  ).toBe(true);
  const branchId = manager.branchId!;
  await db.transaction(async (tx) => {
    const [operation] = await tx
      .insert(schema.stockOperations)
      .values({
        requestId: randomUUID(),
        actorId: admin.id,
        branchId,
        action: "waste",
        fingerprint: "test",
      })
      .returning();
    const [adjustment] = await tx
      .insert(schema.stockAdjustments)
      .values({
        branchId,
        actorId: admin.id,
        kind: "waste",
        reason: "Test waste",
      })
      .returning();
    const [document] = await tx
      .insert(schema.stockDocuments)
      .values({ branchId, kind: "adjustment", adjustmentId: adjustment.id })
      .returning();
    await postMovement(
      tx,
      { actorId: admin.id, role: "admin", branchId, timeZone: admin.timeZone! },
      {
        operationId: operation.id,
        documentId: document.id,
        action: "waste",
        reason: "Test waste",
        legs: [
          {
            itemId,
            lotId,
            locationId: fixture.mapping.initialLocation.id,
            direction: "out",
            quantity: "2.000000",
            incomingValue: null,
          },
        ],
      },
    );
  });
  const afterMovement = await db.select().from(schema.locationStockBalances);
  const nextInput = {
    ...input,
    date: "2026-12-16",
    requestId: randomUUID(),
    quantities: [
      { itemId, quantity: "9" },
      { itemId: secondItem, quantity: "1" },
    ],
  };
  const next = await submitDailyCount(db, manager, nextInput, dayTwo);
  expect(next?.review).toBeNull();
  expect(
    next?.entries.every(
      (row) =>
        Object.keys(row).sort().join() === "baseUnit,itemId,name,quantity",
    ),
  ).toBe(true);
  const review = await getDailyCount(db, admin, nextInput.date);
  expect(
    review?.review?.rows.find((row) => row.itemId === itemId),
  ).toMatchObject({
    previousQuantity: "12.000000",
    expectedQuantity: "10.000000",
    difference: "-1.000000",
    estimatedLoss: "10.000000",
    movements: { waste: "-2.000000" },
  });
  const range = { dateFrom: "2026-12-15", dateTo: "2026-12-16" };
  const history = await getCountHistory(db, admin, range);
  expect(history.map((row) => row.businessDate)).toEqual([
    "2026-12-16",
    "2026-12-15",
  ]);
  expect(history[0]).toMatchObject({
    actorId: manager.id,
    actorName: manager.role,
    submittedAt: dayTwo.toISOString(),
    comparison: {
      previousDate: "2026-12-15",
      missingCount: 1,
      excessCount: 1,
      comparedCount: 2,
      uncomparedCount: 0,
      estimatedLoss: "10.000000",
      missingCostCount: 0,
    },
  });
  expect(history[1].comparison).toMatchObject({
    previousDate: null,
    comparedCount: 0,
    uncomparedCount: 2,
  });
  // Selecting only the second day must not reset its comparison baseline.
  expect(
    await getCountHistory(db, admin, {
      dateFrom: "2026-12-16",
      dateTo: "2026-12-16",
    }),
  ).toEqual([history[0]]);
  expect(
    await getCountHistory(db, admin, {
      dateFrom: "2026-12-15",
      dateTo: "2026-12-15",
    }),
  ).toEqual([history[1]]);
  const managerHistory = await getCountHistory(db, manager, range);
  expect(managerHistory).toEqual(
    history.map((row) => ({ ...row, comparison: null })),
  );
  expect(
    historyRowsMatching(managerHistory, manager.id, "different", false),
  ).toEqual(managerHistory);
  expect(
    await getCountHistory(db, { ...admin, branchId: randomUUID() }, range),
  ).toEqual([]);
  const third = await submitDailyCount(
    db,
    admin,
    {
      ...nextInput,
      actorId: admin.id,
      date: "2026-12-17",
      requestId: randomUUID(),
    },
    new Date("2026-12-17T13:00:00Z"),
  );
  const three = await getCountHistory(db, admin, {
    ...range,
    dateTo: "2026-12-17",
  });
  expect(three[0].id).toEqual(third?.summary.id);
  expect(historyRowsMatching(three, manager.id, "different", true)).toEqual([
    history[0],
  ]);
  expect(historyRowsMatching(three, admin.id, "equal", true)).toEqual([
    three[0],
  ]);
  expect(historyRowsMatching(three, manager.id, "equal", true)).toEqual([]);
  expect(await db.select().from(schema.locationStockBalances)).toEqual(
    afterMovement,
  );
  await expect(
    getDailyCount(db, { ...manager, role: "staff" }, nextInput.date),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    getDailyCount(db, { ...admin, accountKind: "store" }, nextInput.date),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await getDailyCount(
      db,
      { ...admin, branchId: randomUUID() },
      nextInput.date,
    ),
  ).toBeNull();
}, 30_000);

it("defaults to an inclusive 30-day range and restores valid date filters", () => {
  const today = "2026-12-15";
  expect(recentHistoryRange(today)).toEqual({
    dateFrom: "2026-11-16",
    dateTo: today,
  });
  expect(recentHistoryRange(today, 7)).toEqual({
    dateFrom: "2026-12-09",
    dateTo: today,
  });
  const query = new URLSearchParams("dateFrom=2026-11-01&dateTo=2026-11-30");
  expect(historyRangeFromQuery(query, today)).toEqual({
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
  });
  expect(
    historyRangeSchema.safeParse({ dateFrom: today, dateTo: "2026-12-01" })
      .success,
  ).toBe(false);
  expect(
    historyRangeFromQuery(new URLSearchParams("dateFrom=invalid"), today),
  ).toEqual(recentHistoryRange(today));
});
