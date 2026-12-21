import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { countSections } from "@/modules/daily-inventory/sections";
import { previewInitialStock } from "@/modules/daily-inventory/initial-stock";
import { CountFields } from "@/components/daily-inventory/count-fields";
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
import {
  countTotal,
  measuredQuantity,
  emptyDraft,
  defaultCountMethod,
  countPresentations,
  locationPresentations,
  countLocations,
} from "../src/modules/daily-inventory/quantities";
import { recommendedThresholds } from "../src/modules/daily-inventory/thresholds";
import { compareCount } from "../src/modules/daily-inventory/comparison";
import {
  getDailyInventory,
  getCountAlerts,
  readCountAlert,
  getCountCatalog,
  updateCountPolicies,
  getDailyCount,
  getCountHistory,
  submitDailyCount,
  parseCountQuantity,
} from "../src/modules/daily-inventory/service";
import { postMovement } from "../src/modules/inventory/ledger";
import { consolidateWorkLocations } from "../src/modules/branches/consolidate-work-locations";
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
  await fixture.client.exec(
    await readFile("drizzle/0039_daily_inventory_policies.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0040_daily_inventory_sessions.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0041_daily_inventory_deviations.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0042_daily_inventory_locations.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0043_daily_inventory_presentations.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0044_daily_inventory_volume_fractions.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0045_daily_inventory_count_scope.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0046_initial_inventory_and_push.sql", "utf8"),
  );
  await fixture.client.exec(
    await readFile("drizzle/0049_daily_inventory_station.sql", "utf8"),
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
}, 90_000);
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
  await updateCountPolicies(
    db,
    admin,
    [
      {
        itemId,
        frequency: "daily",
        tolerance: "0",
        normalPercent: "2",
        criticalPercent: "5",
      },
    ],
    dayOne,
  );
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
  await expect(
    submitDailyCount(db, manager, { ...input, phase: "closing" }, dayOne),
  ).rejects.toMatchObject({ code: "COUNT_OPENING_REQUIRED" });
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
  const closingDate = new Date("2026-12-16T03:05:00Z"); // after local midnight
  const pending = await getDailyInventory(db, manager, closingDate);
  expect(pending.previousClosingDate).toBe(input.date);
  const blind = await getCountCatalog(db, manager, input.date, "closing");
  expect(
    blind.items.every(
      (row) =>
        !("expectedQuantity" in row) &&
        !("referenceDate" in row) &&
        !("thresholds" in row),
    ),
  ).toBe(true);
  const expected = await getCountCatalog(db, admin, input.date, "closing");
  expect(
    expected.items.find((row) => row.itemId === itemId)?.expectedQuantity,
  ).toBe("10.000000");
  expect(blind.policies).toBeNull();
  expect(
    expected.items.every(
      (row) => !("tolerance" in row) && !("difference" in row),
    ),
  ).toBe(true);
  const closingInput = {
    ...input,
    phase: "closing",
    requestId: randomUUID(),
    quantities: [
      { itemId, quantity: "9" },
      { itemId: secondItem, quantity: "1" },
    ],
  };
  const closed = await submitDailyCount(db, manager, closingInput, closingDate);
  expect(closed?.summary).toMatchObject({
    businessDate: input.date,
    phase: "closing",
  });
  expect(closed?.review).toBeNull();
  expect(closed?.entries).toEqual([]);
  expect(closed?.result).toMatchObject({
    criticalCount: 2,
    severity: "critical",
  });
  expect(
    await submitDailyCount(db, manager, closingInput, closingDate),
  ).toEqual(closed);
  const review = await getDailyCount(db, admin, input.date, "closing");
  expect(
    review?.review?.rows.find((row) => row.itemId === itemId),
  ).toMatchObject({
    previousQuantity: "12.000000",
    expectedQuantity: "10.000000",
    difference: "-1.000000",
    estimatedLoss: "10.000000",
    movements: { waste: "-2.000000" },
  });
  const newDay = await getDailyInventory(db, manager, dayTwo);
  expect(newDay.previousClosingDate).toBeNull();
  expect(newDay.phase).toBe("opening");
  expect(
    (await getCountCatalog(db, admin, newDay.today, "opening")).items.find(
      (row) => row.itemId === itemId,
    )?.expectedQuantity,
  ).toBe("9.000000");
  const nextInput = {
    ...input,
    date: "2026-12-16",
    requestId: randomUUID(),
    quantities: closingInput.quantities,
  };
  const next = await submitDailyCount(db, manager, nextInput, dayTwo);
  expect(next?.review).toBeNull();
  expect(next?.entries).toEqual([]);
  expect(next?.result).toMatchObject({ normalCount: 2, severity: "normal" });
  expect(
    (await getDailyCount(db, admin, nextInput.date))?.review?.rows.every(
      (row) => row.difference === "0.000000",
    ),
  ).toBe(true);
  const normalClose = await submitDailyCount(
    db,
    manager,
    { ...nextInput, phase: "closing", requestId: randomUUID() },
    new Date("2026-12-16T23:00:00Z"),
  );
  const range = { dateFrom: input.date, dateTo: nextInput.date };
  const history = await getCountHistory(db, admin, range);
  expect(history.map((row) => [row.businessDate, row.phase])).toEqual([
    ["2026-12-16", "closing"],
    ["2026-12-16", "opening"],
    ["2026-12-15", "closing"],
    ["2026-12-15", "opening"],
  ]);
  expect(history[2]).toMatchObject({
    actorId: manager.id,
    actorName: manager.role,
    submittedAt: closingDate.toISOString(),
    comparison: {
      previousDate: input.date,
      missingCount: 1,
      excessCount: 1,
      comparedCount: 2,
      uncomparedCount: 0,
      estimatedLoss: "10.000000",
      missingCostCount: 0,
    },
  });
  expect(history[3].comparison).toMatchObject({
    previousDate: null,
    comparedCount: 0,
    uncomparedCount: 2,
  });
  expect(
    await getCountHistory(db, admin, {
      dateFrom: nextInput.date,
      dateTo: nextInput.date,
    }),
  ).toEqual(history.slice(0, 2));
  expect(
    await getCountHistory(db, admin, {
      dateFrom: input.date,
      dateTo: input.date,
    }),
  ).toEqual(history.slice(2));
  const managerHistory = await getCountHistory(db, manager, range);
  expect(managerHistory).toEqual(
    history.map((row) => ({ ...row, comparison: null })),
  );
  expect(
    historyRowsMatching(managerHistory, manager.id, "critical", false),
  ).toEqual([managerHistory[2]]);
  await expect(getCountAlerts(db, manager)).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    readCountAlert(db, manager, closed!.summary.id),
  ).rejects.toMatchObject({ status: 403 });
  const alerts = await getCountAlerts(db, admin);
  expect(alerts).toMatchObject({
    total: 2,
    alerts: [
      { id: normalClose!.summary.id, criticalItems: [] },
      {
        id: closed!.summary.id,
        criticalItems: [expect.any(Object), expect.any(Object)],
      },
    ],
  });
  expect((await readCountAlert(db, admin, normalClose!.summary.id)).total).toBe(
    1,
  );
  expect(
    await getCountAlerts(db, { ...admin, branchId: randomUUID() }),
  ).toEqual({ total: 0, alerts: [] });
  await expect(
    readCountAlert(
      db,
      { ...admin, branchId: randomUUID() },
      closed!.summary.id,
    ),
  ).rejects.toMatchObject({ status: 404 });
  const otherAdmin = { ...admin, id: randomUUID() };
  await db.insert(schema.user).values({
    id: otherAdmin.id,
    name: "Otro administrador",
    email: `${otherAdmin.id}@example.invalid`,
  });
  expect(await readCountAlert(db, admin, closed!.summary.id)).toEqual({
    total: 0,
    alerts: [],
  });
  expect(await readCountAlert(db, admin, closed!.summary.id)).toEqual({
    total: 0,
    alerts: [],
  });
  expect((await getCountAlerts(db, otherAdmin)).total).toBe(2);
  expect(
    historyRowsMatching(managerHistory, manager.id, "different", false),
  ).toEqual(managerHistory);
  expect(
    await getCountHistory(db, { ...admin, branchId: randomUUID() }, range),
  ).toEqual([]);
  const third = {
    ...nextInput,
    actorId: admin.id,
    date: "2026-12-17",
    requestId: randomUUID(),
  };
  await submitDailyCount(db, admin, third, new Date("2026-12-17T13:00:00Z"));
  await submitDailyCount(
    db,
    admin,
    { ...third, phase: "closing", requestId: randomUUID() },
    new Date("2026-12-17T23:00:00Z"),
  );
  const three = await getCountHistory(db, admin, {
    ...range,
    dateTo: third.date,
  });
  expect(historyRowsMatching(three, manager.id, "different", true)).toEqual([
    history[2],
  ]);
  expect(historyRowsMatching(three, admin.id, "equal", true)).toEqual(
    three.slice(0, 2),
  );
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

it("normalizes closed packages and loose amounts without treating blanks as zero counts", () => {
  expect(countTotal("35", "5", "100.000000", "g")).toBe("0,535");
  expect(countTotal("400", "12", "1000.000000", "ml")).toBe("12,4");
  expect(countTotal("23", "10", "50.000000", "unit")).toBe("523");
  expect(countTotal("", "", "50.000000", "unit")).toBeNull();
  expect(countTotal("", "0", "50.000000", "unit")).toBe("0");
  expect(() => countTotal("0", "1,5", "50.000000", "unit")).toThrow();
});

it("schedules weekly counts, uses earlier item reference and keeps tolerance private and immutable", async () => {
  const { db, itemId } = fixture;
  const [supplier] = await db
    .insert(schema.suppliers)
    .values({ name: "Proveedor de prueba" })
    .returning();
  await db.insert(schema.purchasePresentations).values({
    itemId: secondItem,
    supplierId: supplier.id,
    name: "Botella",
    baseQuantity: "1000.000000",
  });
  const date = new Date("2026-12-18T13:00:00Z");
  const changes = [
    { itemId: secondItem, frequency: "weekly", tolerance: "0,15" },
  ];
  await expect(
    updateCountPolicies(db, manager, changes, date),
  ).rejects.toMatchObject({ status: 403 });
  const updated = await updateCountPolicies(db, admin, changes, date);
  expect(updated.items.map((item) => item.itemId)).toEqual([itemId]);
  expect(
    updated.policies?.find((item) => item.itemId === secondItem),
  ).toMatchObject({ frequency: "weekly", tolerance: "150.000000" });
  const section = await getCountCatalog(db, manager, "2026-12-18");
  expect(section.policies).toBeNull();
  await submitDailyCount(
    db,
    manager,
    {
      actorId: manager.id,
      requestId: randomUUID(),
      date: "2026-12-18",
      quantities: [{ itemId, quantity: "9" }],
    },
    date,
  );
  await submitDailyCount(
    db,
    manager,
    {
      actorId: manager.id,
      requestId: randomUUID(),
      date: "2026-12-18",
      phase: "closing",
      quantities: [{ itemId, quantity: "9" }],
    },
    new Date("2026-12-18T23:00:00Z"),
  );
  const due = await getCountCatalog(db, manager, "2026-12-24");
  expect(due.items.find((item) => item.itemId === secondItem)).toMatchObject({
    frequency: "weekly",
    presentations: [{ name: "Botella", baseQuantity: "1000.000000" }],
  });
  expect(due.items.every((item) => !("tolerance" in item))).toBe(true);
  const countDate = new Date("2026-12-24T13:00:00Z");
  const raw = {
    actorId: manager.id,
    requestId: randomUUID(),
    date: "2026-12-24",
    quantities: [
      { itemId, quantity: "9" },
      { itemId: secondItem, quantity: "0,9" },
    ],
  };
  await expect(
    submitDailyCount(
      db,
      manager,
      { ...raw, quantities: raw.quantities.slice(0, 1) },
      countDate,
    ),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_CHANGED" });
  expect(
    (await submitDailyCount(db, manager, raw, countDate))?.review,
  ).toBeNull();
  const closing = await getCountCatalog(db, manager, raw.date, "closing");
  expect(closing.items.map((row) => row.itemId)).toEqual([itemId]);
  const nextDay = await getCountCatalog(db, manager, "2026-12-25");
  expect(nextDay.items.some((row) => row.itemId === secondItem)).toBe(false);
  const nextWeek = await getCountCatalog(db, admin, "2026-12-31");
  expect(nextWeek.items.find((row) => row.itemId === secondItem)).toMatchObject(
    {
      referenceDate: raw.date,
      expectedQuantity: "900.000000",
    },
  );
  const detail = await getDailyCount(db, admin, raw.date);
  expect(
    detail?.review?.rows.find((row) => row.itemId === secondItem),
  ).toMatchObject({
    previousDate: "2026-12-17",
    difference: "-100.000000",
    tolerance: "150.000000",
    outsideTolerance: false,
  });
  expect(
    detail?.review?.rows.find((row) => row.itemId === itemId)?.previousDate,
  ).toBe("2026-12-18");
  const history = await getCountHistory(db, admin, {
    dateFrom: raw.date,
    dateTo: raw.date,
  });
  expect(history[0].comparison).toMatchObject({
    missingCount: 1,
    outsideToleranceCount: 0,
  });
  await updateCountPolicies(
    db,
    admin,
    [
      {
        itemId: secondItem,
        frequency: "excluded",
        tolerance: "0",
        normalPercent: "0",
        criticalPercent: "0",
      },
    ],
    countDate,
  );
  expect(await getDailyCount(db, admin, raw.date)).toEqual(detail);
  expect(
    (await getCountCatalog(db, manager, "2027-01-02")).items.map(
      (row) => row.itemId,
    ),
  ).toEqual([itemId]);
}, 30_000);

it("counts standard weighed ingredients in kg without changing historical gram inputs", () => {
  const item = {
    ...defaultCountMethod,
    baseUnit: "g",
    presentations: [{ id: "bag", name: "Bolsa", baseQuantity: "1000.000000" }],
  };
  expect(
    measuredQuantity(item, {
      ...emptyDraft(),
      packs: { bag: "2" },
      looseKg: "0,035",
    }),
  ).toBe("2035.000000");
  expect(measuredQuantity(item, { ...emptyDraft(), looseKg: "0" })).toBe(
    "0.000000",
  );
  expect(measuredQuantity(item, { ...emptyDraft(), loose: "35" })).toBe(
    "35.000000",
  );
  expect(() =>
    measuredQuantity(item, { ...emptyDraft(), loose: "35", looseKg: "0,035" }),
  ).toThrow();
  expect(() =>
    measuredQuantity(
      { ...item, baseUnit: "ml" },
      { ...emptyDraft(), looseKg: "0,035" },
    ),
  ).toThrow();
});

it("counts only the requested locations without treating a missing depot as zero", () => {
  const places = [
    { id: "d", name: "Depósito" },
    { id: "s", name: "Estación de Trabajo" },
  ];
  expect(countLocations({ stationOnly: true }, places)).toEqual([places[1]]);
  expect(countLocations({ stationOnly: false }, places)).toEqual(places);
});

it("offers sizes without a supplier brand and adds mixed sizes to the weighed amount", () => {
  const item = {
    ...defaultCountMethod,
    itemId: "ice",
    name: "Helado americana",
    frequency: "daily" as const,
    method: "weight_volume" as const,
    baseUnit: "ml",
    gramsPerLiter: "520.000000",
    tareGrams: "0.000000",
    presentations: [
      {
        id: "a",
        name: "Tacho de 10 litros marca Mundial",
        baseQuantity: "10000.000000",
      },
      {
        id: "b",
        name: "Tacho de 5 litros Otra marca",
        baseQuantity: "5000.000000",
      },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(CountFields, {
      item,
      draft: emptyDraft(),
      locationName: "Depósito",
      disabled: false,
      showExpected: false,
      onChange: () => {},
    }),
  );
  expect(html).not.toContain("Mundial");
  expect(html).toContain("Tacho de 10 L");
  expect(html).toContain("Tacho de 5 L");
  expect(html).toContain("Presentación de Helado americana");
  expect(
    measuredQuantity(item, {
      ...emptyDraft(),
      packs: { a: "1", b: "2" },
      openContainers: "1",
      grossKg: "2,6",
    }),
  ).toBe("25000.000000");
});

it("combines egg trays with individual eggs in both locations", () => {
  const method = {
    ...defaultCountMethod,
    extraPackQuantity: "30.000000",
    presentationMode: "both" as const,
  };
  for (const location of ["Depósito", "Estación de Trabajo"]) {
    const presentations = locationPresentations(
      countPresentations([], method),
      method,
      location,
    );
    const item = {
      ...method,
      itemId: "e",
      frequency: "weekly" as const,
      name: "Huevo",
      baseUnit: "unit",
      presentations,
    };
    expect(
      measuredQuantity(
        item,
        { ...emptyDraft(), packs: { extra: "2" }, loose: "7" },
        location,
      ),
    ).toBe("67.000000");
    const html = renderToStaticMarkup(
      createElement(CountFields, {
        item,
        draft: emptyDraft(),
        locationName: location,
        disabled: false,
        showExpected: false,
        onChange: () => {},
      }),
    );
    expect(html).toContain("Maple de 30");
    expect(html).toContain("Huevos sueltos");
  }
});

it("counts 5.2 kg per 10 L of ice cream on a tared scale and only asks for gross weight with a nonzero tare", () => {
  const item = {
    ...defaultCountMethod,
    itemId: "ice",
    name: "Helado americana",
    frequency: "daily" as const,
    method: "weight_volume" as const,
    baseUnit: "ml",
    gramsPerLiter: "520.000000",
    tareGrams: "0.000000",
    presentations: [{ id: "tub", name: "Tacho", baseQuantity: "10000.000000" }],
  };
  const draft = { ...emptyDraft(), openContainers: "1", grossKg: "2,6" };
  const render = (tareGrams: string | null) =>
    renderToStaticMarkup(
      createElement(CountFields, {
        item: { ...item, tareGrams },
        draft,
        disabled: false,
        showExpected: false,
        locationName: "Estación de Trabajo",
        onChange: () => {},
      }),
    );
  expect(render(item.tareGrams)).toContain(
    "Peso neto total de Helado americana",
  );
  expect(render(item.tareGrams)).not.toContain("Peso bruto total");
  expect(render("300.000000")).toContain("Peso bruto total");
  expect(render(null)).toContain("hasta calibrar");
  expect(measuredQuantity(item, draft)).toBe("5000.000000");
  expect(measuredQuantity(item, { ...draft, packs: { tub: "1" } })).toBe(
    "15000.000000",
  );
  expect(
    measuredQuantity(item, { ...draft, openContainers: "2", grossKg: "5,2" }),
  ).toBe("10000.000000");
});

it("converts net opened ice cream weight, multiple packages and deli pieces without guessing density or piece weight", () => {
  const packs = [
    { id: "case", name: "Caja", baseQuantity: "12000.000000" },
    { id: "carton", name: "Cartón", baseQuantity: "1000.000000" },
  ];
  expect(
    measuredQuantity(
      { ...defaultCountMethod, baseUnit: "ml", presentations: packs },
      { ...emptyDraft(), packs: { case: "2", carton: "7" }, loose: "350" },
    ),
  ).toBe("31350.000000");
  const ice = {
    ...defaultCountMethod,
    method: "weight_volume" as const,
    baseUnit: "ml",
    gramsPerLiter: "600.000000",
    tareGrams: "300.000000",
    presentations: [
      { id: "bucket", name: "Tacho", baseQuantity: "10000.000000" },
    ],
  };
  expect(
    measuredQuantity(ice, {
      ...emptyDraft(),
      packs: { bucket: "1" },
      openContainers: "2",
      grossKg: "3,3",
    }),
  ).toBe("14500.000000");
  expect(() =>
    measuredQuantity(ice, {
      ...emptyDraft(),
      openContainers: "2",
      grossKg: "0,1",
    }),
  ).toThrow();
  expect(
    measuredQuantity(
      { ...ice, gramsPerLiter: null, tareGrams: null },
      { ...emptyDraft(), packs: { bucket: "1" }, loose: "4200" },
    ),
  ).toBe("14200.000000");
  const deli = {
    ...defaultCountMethod,
    method: "deli" as const,
    baseUnit: "g",
    presentations: [],
  };
  expect(
    measuredQuantity(deli, {
      ...emptyDraft(),
      pieces: "2",
      sealedKg: "5,8",
      openKg: "0,85",
      slicedKg: "0,4",
    }),
  ).toBe("7050.000000");
  expect(() =>
    measuredQuantity(deli, {
      ...emptyDraft(),
      pieces: "2",
      sealedKg: "0",
      openKg: "0",
      slicedKg: "0",
    }),
  ).toThrow();
});

it("recomputes and snapshots physical measurements server-side", async () => {
  const { db, itemId } = fixture;
  const now = new Date("2027-01-02T13:00:00Z");
  await updateCountPolicies(
    db,
    admin,
    [
      {
        itemId: secondItem,
        frequency: "daily",
        tolerance: "0",
        method: "weight_volume",
        gramsPerLiter: "600",
        tareGrams: "300",
      },
    ],
    now,
  );
  const workspace = await getDailyInventory(db, manager, now);
  const water = workspace.items.find((item) => item.itemId === secondItem)!;
  const draft = {
    ...emptyDraft(),
    packs: { [water.presentations[0].id]: "1" },
    openContainers: "1",
    grossKg: "0,9",
  };
  const input = {
    actorId: manager.id,
    requestId: randomUUID(),
    date: workspace.today,
    phase: "opening",
    quantities: [
      { itemId, quantity: "9" },
      { itemId: secondItem, quantity: "3", measurement: draft },
    ],
  };
  await expect(submitDailyCount(db, manager, input, now)).rejects.toMatchObject(
    { code: "VALIDATION" },
  );
  input.quantities[1].quantity = "2";
  const recorded = await submitDailyCount(db, manager, input, now);
  expect(
    (await getDailyCount(db, admin, workspace.today))?.entries.find(
      (row) => row.itemId === secondItem,
    ),
  ).toMatchObject({
    quantity: "2000.000000",
    measurement: {
      draft,
      config: { gramsPerLiter: "600.000000", tareGrams: "300.000000" },
    },
  });
  expect(await submitDailyCount(db, manager, input, now)).toEqual(recorded);
});

it("applies exact percentage and absolute limits, prioritizes overnight deviations and handles zero or missing references", () => {
  const evaluate = (
    name: string,
    baseUnit: string,
    expected: string | null,
    real: string,
    phase: "opening" | "closing" = "closing",
  ) =>
    compareCount(
      {
        itemId: "x",
        quantity: real,
        unitCost: null,
        movementTotals: {},
        thresholds: recommendedThresholds(name, baseUnit),
      },
      expected === null
        ? undefined
        : { quantity: expected, movementTotals: {} },
      "2026-12-15",
      phase,
    );
  expect(
    evaluate("Perlas explosivas de mango", "g", "3000.000000", "2880.000000"),
  ).toMatchObject({ deviationPercent: "-4.000000", severity: "critical" });
  expect(
    evaluate("Jamon cocido", "g", "3000.000000", "2900.000000"),
  ).toMatchObject({ severity: "warning", deviationPercent: "-3.333333" });
  expect(evaluate("Leche", "ml", "10000.000000", "9000.000000")).toMatchObject({
    severity: "warning",
  });
  expect(evaluate("Leche", "ml", "10000.000000", "8500.000000")).toMatchObject({
    severity: "warning",
  });
  expect(evaluate("Leche", "ml", "10000.000000", "8499.000000")).toMatchObject({
    severity: "critical",
  });
  expect(
    evaluate(
      "Vaso descartable de 500ml con tapa",
      "unit",
      "300.000000",
      "297.000000",
    ),
  ).toMatchObject({ severity: "critical" });
  expect(
    evaluate("Matcha en polvo verde", "g", "150.000000", "149.000000"),
  ).toMatchObject({ severity: "normal" });
  expect(
    evaluate(
      "Matcha en polvo verde",
      "g",
      "150.000000",
      "149.000000",
      "opening",
    ),
  ).toMatchObject({ severity: "warning" });
  expect(evaluate("Leche", "ml", null, "9000.000000")).toMatchObject({
    severity: "uncompared",
    deviationPercent: null,
  });
  expect(evaluate("Leche", "ml", "0.000000", "0.000000")).toMatchObject({
    severity: "normal",
    deviationPercent: "0.000000",
  });
  expect(evaluate("Leche", "ml", "0.000000", "1.000000")).toMatchObject({
    severity: "critical",
    deviationPercent: null,
  });
  expect(evaluate("Leche", "ml", "-1.000000", "1.000000")).toMatchObject({
    severity: "critical",
    deviationPercent: null,
  });
});

it("consolidates work locations with a real stock transfer, then validates blind counts in both locations", async () => {
  const { db, itemId } = fixture;
  const branchId = admin.branchId!;
  const kitchenId = fixture.mapping.initialLocation.id;
  await db
    .insert(schema.operationalUsers)
    .values({ userId: admin.id, role: "admin" });
  await db
    .update(schema.locations)
    .set({ name: "Cocina" })
    .where(eq(schema.locations.id, kitchenId));
  const [bar, depot] = await db
    .insert(schema.locations)
    .values([
      { branchId, code: "BAR", name: "Barra" },
      { branchId, code: "DEP", name: "Depósito principal" },
    ])
    .returning();
  const [station] = await db
    .insert(schema.preparationStations)
    .values({ branchId, name: "Cocina", consumptionLocationId: kitchenId })
    .returning();
  await db.insert(schema.replenishmentPolicies).values({
    branchId,
    itemId,
    locationId: kitchenId,
    minimumQuantity: "2.000000",
    targetQuantity: "5.000000",
    updatedBy: admin.id,
  });
  const [suggestion] = await db
    .insert(schema.dailyOperationTasks)
    .values({
      branchId,
      kind: "transfer",
      state: "pending",
      title: "Reposición sugerida",
      locationId: kitchenId,
      originLocationId: depot.id,
      itemId,
      needKey: "test:transfer",
    })
    .returning();
  const before = await db.select().from(schema.inventoryValuations);
  const stock = (await db.select().from(schema.locationStockBalances)).find(
    (row) => row.itemId === itemId && row.locationId === kitchenId,
  )!;
  expect(Number(stock.quantity)).toBeGreaterThan(0);
  await expect(
    consolidateWorkLocations(db, manager, { requestId: randomUUID() }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  const requestId = randomUUID();
  await consolidateWorkLocations(db, admin, { requestId });
  expect(
    (await consolidateWorkLocations(db, admin, { requestId })).replayed,
  ).toBe(true);
  expect(
    (
      await db
        .select()
        .from(schema.dailyOperationTasks)
        .where(eq(schema.dailyOperationTasks.id, suggestion.id))
    )[0].state,
  ).toBe("superseded");
  expect(await db.select().from(schema.inventoryValuations)).toEqual(before);
  expect(
    (await db.select().from(schema.locationStockBalances)).find(
      (row) => row.itemId === itemId && row.locationId === bar.id,
    )?.quantity,
  ).toBe(stock.quantity);
  expect(
    (
      await db
        .select()
        .from(schema.preparationStations)
        .where(eq(schema.preparationStations.id, station.id))
    )[0].consumptionLocationId,
  ).toBe(bar.id);
  expect(
    (
      await db
        .select()
        .from(schema.replenishmentPolicies)
        .where(eq(schema.replenishmentPolicies.itemId, itemId))
    )[0].locationId,
  ).toBe(bar.id);
  const transfers = await db.select().from(schema.stockTransfers);
  expect(
    transfers.find(
      (row) =>
        row.originLocationId === kitchenId &&
        row.destinationLocationId === bar.id,
    )?.state,
  ).toBe("received");
  const now = new Date("2027-01-04T13:00:00Z");
  await updateCountPolicies(
    db,
    admin,
    [
      {
        itemId: secondItem,
        frequency: "daily",
        method: "standard",
        tolerance: "0",
      },
    ],
    now,
  );
  const catalog = await getCountCatalog(db, manager, "2027-01-04");
  expect(catalog.locations.map((row) => row.name)).toEqual([
    "Depósito",
    "Estación de Trabajo",
  ]);
  expect(
    catalog.items.every((row) => !Object.hasOwn(row, "expectedByLocation")),
  ).toBe(true);
  const rows = (depotQty: string, stationQty: string) => [
    {
      itemId,
      quantity: "10",
      locations: [
        {
          locationId: depot.id,
          measurement: { ...emptyDraft(), loose: depotQty },
        },
        {
          locationId: bar.id,
          measurement: { ...emptyDraft(), loose: stationQty },
        },
      ],
    },
    {
      itemId: secondItem,
      quantity: "0",
      locations: [
        { locationId: depot.id, measurement: { ...emptyDraft(), loose: "0" } },
        { locationId: bar.id, measurement: { ...emptyDraft(), loose: "0" } },
      ],
    },
  ];
  const input = {
    actorId: manager.id,
    requestId: randomUUID(),
    date: "2027-01-04",
    quantities: rows("8", "2"),
  };
  await expect(
    submitDailyCount(
      db,
      manager,
      {
        ...input,
        quantities: [
          {
            ...input.quantities[0],
            locations: input.quantities[0].locations.slice(0, 1),
          },
          input.quantities[1],
        ],
      },
      now,
    ),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_CHANGED" });
  const saved = await submitDailyCount(db, manager, input, now);
  expect(saved?.entries).toEqual([]);
  expect(saved?.review).toBeNull();
  expect(await submitDailyCount(db, manager, input, now)).toEqual(saved);
  const app = await getDailyCount(db, admin, input.date);
  expect(
    app?.entries.find((row) => row.itemId === itemId)?.locationCounts,
  ).toHaveLength(2);
  await submitDailyCount(
    db,
    manager,
    {
      ...input,
      requestId: randomUUID(),
      phase: "closing",
      quantities: rows("6", "4"),
    },
    new Date("2027-01-04T23:00:00Z"),
  );
  const detail = await getDailyCount(db, admin, input.date, "closing");
  expect(
    detail?.review?.rows.find((row) => row.itemId === itemId),
  ).toMatchObject({
    difference: "0.000000",
    severity: "warning",
    possibleTransfer: true,
    estimatedLoss: "0.000000",
  });
  const history = await getCountHistory(db, admin, {
    dateFrom: input.date,
    dateTo: input.date,
  });
  expect(
    history.find((row) => row.phase === "closing")?.comparison
      ?.possibleTransferCount,
  ).toBe(1);
}, 30_000);

it("counts packages by location and rejects hidden packages", () => {
  const coffee = [
    { id: "coffee", name: "Paquete", baseQuantity: "1000.000000" },
  ];
  const loose = {
    ...defaultCountMethod,
    presentationMode: "loose_station" as const,
  };
  expect(locationPresentations(coffee, loose, "Depósito")).toEqual(coffee);
  expect(locationPresentations(coffee, loose, "Estación de Trabajo")).toEqual(
    [],
  );
  expect(() =>
    measuredQuantity(
      { ...loose, baseUnit: "g", presentations: [] },
      { ...emptyDraft(), packs: { coffee: "1" } },
    ),
  ).toThrow();
  expect(
    measuredQuantity(
      { ...loose, baseUnit: "g", presentations: [] },
      { ...emptyDraft(), looseKg: "0,350" },
    ),
  ).toBe("350.000000");
  const cups = {
    ...defaultCountMethod,
    presentationMode: "groups_station" as const,
    extraPackQuantity: "100.000000",
  };
  const packs = countPresentations(
    [{ id: "case", name: "Bulto", baseQuantity: "1000.000000" }],
    cups,
  );
  expect(
    locationPresentations(packs, cups, "Depósito").map((p) => p.baseQuantity),
  ).toEqual(["1000.000000", "100.000000"]);
  expect(
    locationPresentations(packs, cups, "Estación de Trabajo").map(
      (p) => p.baseQuantity,
    ),
  ).toEqual(["100.000000"]);
  const pearls = {
    ...defaultCountMethod,
    presentationMode: "both" as const,
    extraPackQuantity: "4000.000000",
  };
  expect(
    locationPresentations(countPresentations([], pearls), pearls, "Depósito")[0]
      .baseQuantity,
  ).toBe("4000.000000");
  expect(
    locationPresentations(
      countPresentations([], pearls),
      pearls,
      "Estación de Trabajo",
    )[0].baseQuantity,
  ).toBe("4000.000000");
  expect(
    locationPresentations(
      countPresentations([], {
        ...defaultCountMethod,
        extraPackQuantity: "400.000000",
      }),
      defaultCountMethod,
      "Depósito",
    ),
  ).toEqual([]);
});

it("counts sealed containers and open quarter fractions without using weight or double-counting", () => {
  const milk = {
    ...defaultCountMethod,
    method: "volume_fraction" as const,
    baseUnit: "ml",
    extraPackQuantity: "1000.000000",
    presentations: [
      { id: "unit", name: "Sachet", baseQuantity: "1000.000000" },
    ],
  };
  expect(
    measuredQuantity(milk, {
      ...emptyDraft(),
      packs: { unit: "6" },
      openFraction: "0,5",
    }),
  ).toBe("6500.000000");
  expect(
    measuredQuantity(milk, { ...emptyDraft(), openFraction: "1,25" }),
  ).toBe("1250.000000");
  expect(
    measuredQuantity(milk, {
      ...emptyDraft(),
      packs: { unit: "2" },
      loose: "360",
    }),
  ).toBe("2360.000000");
  expect(measuredQuantity(milk, { ...emptyDraft(), openFraction: "0" })).toBe(
    "0.000000",
  );
  expect(
    measuredQuantity(
      { ...milk, extraPackQuantity: "5000.000000" },
      { ...emptyDraft(), openFraction: "0,75" },
    ),
  ).toBe("3750.000000");
  expect(() =>
    measuredQuantity(milk, { ...emptyDraft(), openFraction: "0,3" }),
  ).toThrow();
  expect(() =>
    measuredQuantity(milk, {
      ...emptyDraft(),
      openFraction: "0,5",
      loose: "500",
    }),
  ).toThrow();
  expect(() =>
    measuredQuantity(
      { ...milk, method: "standard" },
      { ...emptyDraft(), openFraction: "0,5" },
    ),
  ).toThrow();
});

it("validates and persists the fractional count method per location", async () => {
  const { db, itemId } = fixture;
  const now = new Date("2027-01-05T13:00:00Z");
  const base = {
    itemId: secondItem,
    frequency: "daily",
    method: "volume_fraction",
    tolerance: "0",
  };
  await expect(
    updateCountPolicies(db, admin, [base], now),
  ).rejects.toMatchObject({ code: "VALIDATION" });
  await expect(
    updateCountPolicies(
      db,
      admin,
      [{ ...base, itemId, extraPackQuantity: "1" }],
      now,
    ),
  ).rejects.toMatchObject({ code: "VALIDATION" });
  await updateCountPolicies(
    db,
    admin,
    [{ ...base, extraPackQuantity: "1", presentationMode: "both" }],
    now,
  );
  const catalog = await getCountCatalog(db, manager, "2027-01-05");
  const water = catalog.items.find((item) => item.itemId === secondItem)!;
  expect(water).toMatchObject({
    method: "volume_fraction",
    extraPackQuantity: "1000.000000",
  });
  const quantities = catalog.items.map((item) => ({
    itemId: item.itemId,
    quantity: item.itemId === secondItem ? "6,5" : "0",
    locations: catalog.locations.map((location) => ({
      locationId: location.id,
      measurement:
        item.itemId === secondItem && location.name === "Estación de Trabajo"
          ? {
              ...emptyDraft(),
              packs: {
                [water.presentations.find(
                  (pack) => pack.baseQuantity === "1000.000000",
                )!.id]: "6",
              },
              openFraction: "0,5",
            }
          : { ...emptyDraft(), loose: "0" },
    })),
  }));
  const key = {
    actorId: manager.id,
    requestId: randomUUID(),
    date: "2027-01-05",
  };
  await expect(
    submitDailyCount(
      db,
      manager,
      {
        ...key,
        quantities: quantities.map((item) =>
          item.itemId === secondItem ? { ...item, quantity: "7" } : item,
        ),
      },
      now,
    ),
  ).rejects.toMatchObject({ code: "VALIDATION" });
  await submitDailyCount(
    db,
    manager,
    { ...key, requestId: randomUUID(), quantities },
    now,
  );
  const result = await getDailyCount(db, admin, key.date);
  expect(
    result?.entries.find((item) => item.itemId === secondItem),
  ).toMatchObject({
    quantity: "6500.000000",
    locationCounts: expect.arrayContaining([
      expect.objectContaining({
        quantity: "6500.000000",
        measurement: expect.objectContaining({
          draft: expect.objectContaining({ openFraction: "0,5" }),
        }),
      }),
    ]),
  });
});

it("accepts closed-only depot counts for every applicable method and keeps open exceptions additive", () => {
  const deli = {
    ...defaultCountMethod,
    method: "deli" as const,
    baseUnit: "g",
    presentations: [],
  };
  const closedDeli = { ...emptyDraft(), pieces: "2", sealedKg: "5,8" };
  expect(measuredQuantity(deli, closedDeli, "Depósito")).toBe("5800.000000");
  expect(
    measuredQuantity(deli, { ...closedDeli, openKg: "0,2" }, "Depósito"),
  ).toBe("6000.000000");
  expect(() =>
    measuredQuantity(deli, closedDeli, "Estación de Trabajo"),
  ).toThrow();
  const ice = {
    ...defaultCountMethod,
    method: "weight_volume" as const,
    baseUnit: "ml",
    gramsPerLiter: "470.000000",
    tareGrams: "300.000000",
    presentations: [{ id: "tub", name: "Tacho", baseQuantity: "10000.000000" }],
  };
  const closedIce = { ...emptyDraft(), packs: { tub: "2" } };
  expect(measuredQuantity(ice, closedIce, "Depósito")).toBe("20000.000000");
  expect(
    measuredQuantity(
      ice,
      { ...closedIce, openContainers: "1", grossKg: "0,77" },
      "Depósito",
    ),
  ).toBe("21000.000000");
  expect(() =>
    measuredQuantity(ice, { ...closedIce, openContainers: "1" }, "Depósito"),
  ).toThrow();
  expect(() =>
    measuredQuantity(ice, closedIce, "Estación de Trabajo"),
  ).toThrow();
  const milk = {
    ...defaultCountMethod,
    method: "volume_fraction" as const,
    baseUnit: "ml",
    extraPackQuantity: "1000.000000",
    presentations: [
      { id: "sachet", name: "Sachet", baseQuantity: "1000.000000" },
    ],
  };
  expect(
    measuredQuantity(
      milk,
      { ...emptyDraft(), packs: { sachet: "6" } },
      "Depósito",
    ),
  ).toBe("6000.000000");
  expect(
    measuredQuantity(
      milk,
      { ...emptyDraft(), packs: { sachet: "6" }, openFraction: "0,5" },
      "Depósito",
    ),
  ).toBe("6500.000000");
  expect(
    measuredQuantity(
      { ...defaultCountMethod, baseUnit: "unit", presentations: [] },
      { ...emptyDraft(), loose: "7" },
      "Depósito",
    ),
  ).toBe("7.000000");
  expect(() => measuredQuantity(milk, emptyDraft(), "Depósito")).toThrow();
});

it("shows only master packages by default in the depot without losing a recorded exception", () => {
  const item = {
    ...defaultCountMethod,
    itemId: "cups",
    name: "Vasos",
    baseUnit: "unit",
    frequency: "daily" as const,
    presentationMode: "groups_station" as const,
    extraPackQuantity: "100.000000",
    presentations: [
      { id: "case", name: "Bulto", baseQuantity: "1000.000000" },
      { id: "extra", name: "Grupo", baseQuantity: "100.000000" },
    ],
  };
  const markup = (locationName: string, draft = emptyDraft()) =>
    renderToStaticMarkup(
      createElement(CountFields, {
        item: {
          ...item,
          presentations: locationPresentations(
            item.presentations,
            item,
            locationName,
          ),
        },
        locationName,
        draft,
        disabled: false,
        showExpected: false,
        onChange: () => {},
      }),
    );
  const depot = markup("Depósito");
  expect(depot).toContain("Envases cerrados de Vasos — Bulto");
  expect(depot).toContain("Registrar abierto / suelto de Vasos");
  expect(depot).not.toContain("Envases cerrados de Vasos — Grupo");
  expect(depot).not.toContain("Cantidad de Vasos");
  const exception = markup("Depósito", {
    ...emptyDraft(),
    packs: { case: "1", extra: "2" },
  });
  expect(exception).toContain("Envases cerrados de Vasos — Grupo");
  expect(exception).toContain("Cantidad de Vasos");
  const station = markup("Estación de Trabajo");
  expect(station).not.toContain("Envases cerrados de Vasos — Bulto");
  expect(station).toContain("Envases cerrados de Vasos — Grupo");
  expect(station).toContain("Cantidad de Vasos");
});

it("counts sauce containers by units and fractions, preserving recipe grams", async () => {
  const { db } = fixture;
  const [sauce] = await db
    .insert(schema.items)
    .values({
      name: "Salsa de chocolate",
      code: "COUNT-SAUCE",
      baseUnit: "g",
      class: "food",
      recipeUsable: true,
      purchasable: true,
    })
    .returning();
  await updateCountPolicies(db, admin, [
    {
      itemId: sauce.id,
      frequency: "daily",
      tolerance: "0",
      method: "volume_fraction",
      presentationMode: "both",
      extraPackQuantity: "0,9",
    },
  ]);
  const catalog = await getCountCatalog(db, manager, "2027-01-06");
  const item = catalog.items.find((row) => row.itemId === sauce.id)!;
  expect(item).toMatchObject({
    method: "volume_fraction",
    extraPackQuantity: "900.000000",
  });
  const station = {
    ...item,
    presentations: locationPresentations(
      item.presentations,
      item,
      "Estación de Trabajo",
    ),
  };
  expect(
    measuredQuantity(
      station,
      {
        ...emptyDraft(),
        packs: { extra: "2" },
        openFraction: "0,5",
      },
      "Estación de Trabajo",
    ),
  ).toBe("2250.000000");
  expect(
    measuredQuantity(station, { ...emptyDraft(), openFraction: "0" }),
  ).toBe("0.000000");
  expect(() =>
    measuredQuantity(station, {
      ...emptyDraft(),
      openFraction: "0,5",
      looseKg: "0,2",
    }),
  ).toThrow();
  const html = renderToStaticMarkup(
    createElement(CountFields, {
      item: station,
      locationName: "Estación de Trabajo",
      draft: emptyDraft(),
      disabled: false,
      showExpected: false,
      onChange: () => {},
    }),
  );
  expect(html).toContain("Envases cerrados de Salsa de chocolate");
  expect(html).toContain("Envases abiertos (estimado) de Salsa de chocolate");
  expect(html).not.toContain("Peso neto de Salsa de chocolate");
  expect(html).not.toContain("O medir el volumen restante");
});

it("keeps a justified NC out of losses, expected stock and replenishment, without disclosing details to a manager", async () => {
  const { db, itemId } = fixture;
  const date = "2027-01-12";
  const now = new Date(date + "T13:00:00Z");
  const catalog = await getCountCatalog(db, manager, date);
  const quantities = catalog.items.map((item) => ({
    itemId: item.itemId,
    quantity: item.itemId === itemId ? null : "0",
    locations: catalog.locations.map((location, index) => ({
      locationId: location.id,
      measurement:
        item.itemId === itemId && index === 0
          ? {
              ...emptyDraft(),
              notCounted: true,
              note: "Faltó la llave del depósito",
            }
          : { ...emptyDraft(), loose: "0", note: "Revisado" },
    })),
  }));
  const input = {
    actorId: manager.id,
    requestId: randomUUID(),
    date,
    quantities,
  };
  const skipped = quantities.find((row) => row.itemId === itemId)!;
  const original = skipped.locations[0].measurement;
  skipped.locations[0].measurement = { ...original, note: "   " };
  await expect(submitDailyCount(db, manager, input, now)).rejects.toMatchObject(
    { code: "VALIDATION" },
  );
  skipped.locations[0].measurement = { ...original, loose: "0" };
  await expect(submitDailyCount(db, manager, input, now)).rejects.toMatchObject(
    { code: "VALIDATION" },
  );
  skipped.locations[0].measurement = original;
  const saved = await submitDailyCount(db, manager, input, now);
  expect(saved?.result?.notCountedCount).toBe(1);
  expect(saved?.entries).toEqual([]);
  expect(saved?.replenishment?.some((row) => row.itemId === itemId)).toBe(
    false,
  );
  expect(await submitDailyCount(db, manager, input, now)).toEqual(saved);
  const adminView = await getDailyCount(db, admin, date);
  expect(adminView?.entries.find((row) => row.itemId === itemId)).toMatchObject(
    {
      quantity: null,
      locationCounts: expect.arrayContaining([
        expect.objectContaining({
          quantity: null,
          measurement: expect.objectContaining({
            draft: expect.objectContaining({ note: original.note }),
          }),
        }),
      ]),
    },
  );
  expect(
    adminView?.review?.rows.find((row) => row.itemId === itemId),
  ).toMatchObject({
    difference: null,
    estimatedLoss: null,
    severity: "uncompared",
  });
  expect(
    (await getCountCatalog(db, admin, date, "closing")).items.find(
      (row) => row.itemId === itemId,
    )?.expectedQuantity,
  ).toBeNull();
});

it("groups the daily sheet ahead of weekly stock and supports accent-insensitive category searches", () => {
  const item = {
    ...defaultCountMethod,
    itemId: "test",
    baseUnit: "unit",
    presentations: [],
    frequency: "daily" as const,
  };
  const rows = [
    { ...item, name: "Tapa para vaso de 500 ml", frequency: "weekly" as const },
    { ...item, name: "Paso de los Toros en lata" },
    { ...item, name: "Paso de los Toros 500 ml" },
    { ...item, name: "Leche" },
    { ...item, name: "Café Cabrales", frequency: "weekly" as const },
  ];
  expect(countSections(rows, "").map((group) => group.title)).toEqual([
    "Leche, café y jugos",
    "Gaseosas en lata",
    "Gaseosas en botella",
    "Semanal · Leche, café y jugos",
    "Semanal · Descartables · Vasos y tapas de 500 ml",
  ]);
  expect(countSections(rows, "gaseosas")).toHaveLength(2);
  expect(countSections(rows, "cafe cabrales")[0].items).toEqual([rows[4]]);
  expect(recommendedThresholds("Paso de los Toros en lata", "unit")).toEqual(
    recommendedThresholds("Pepsi en lata", "unit"),
  );
});

it("estimates one 500 ml lid per sold cup until a sale records its own lids, without posting any stock", async () => {
  const { db } = fixture;
  const date = "2027-01-18";
  const [cup, lid] = await db
    .insert(schema.items)
    .values(
      ["VASO-DESCARTABLE-DE-500ML-CON-TAPA", "TAPA-VASO-500ML"].map((code) => ({
        code,
        name: code,
        baseUnit: "unit" as const,
        class: "packaging" as const,
        recipeUsable: true,
        purchasable: true,
      })),
    )
    .returning();
  await updateCountPolicies(
    db,
    admin,
    [cup, lid].map(({ id }) => ({
      itemId: id,
      frequency: "weekly" as const,
      tolerance: "0",
    })),
  );
  const catalog = await getCountCatalog(db, manager, date);
  expect(catalog.items.find((row) => row.itemId === lid.id)?.packaging500).toBe(
    "lid",
  );
  const locationId = catalog.locations[0].id;
  const input = {
    actorId: manager.id,
    requestId: randomUUID(),
    date,
    quantities: catalog.items.map(({ itemId }) => {
      const quantity =
        itemId === cup.id ? "130" : itemId === lid.id ? "110" : "0";
      return {
        itemId,
        quantity,
        locations: catalog.locations.map((location) => ({
          locationId: location.id,
          measurement: {
            ...emptyDraft(),
            loose: location.id === locationId ? quantity : "0",
          },
        })),
      };
    }),
  };
  await submitDailyCount(db, manager, input, new Date(date + "T13:00:00Z"));
  const branchId = manager.branchId!;
  const actorId = admin.id;
  const [product] = await db
    .insert(schema.products)
    .values({ name: "Bebida 500 ml" })
    .returning();
  const [sale] = await db
    .insert(schema.sales)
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
  const [order] = await db
    .insert(schema.saleOrders)
    .values({
      branchId,
      saleId: sale.id,
      sequence: 1,
      totalAmount: "0",
      actorId,
    })
    .returning();
  const [line] = await db
    .insert(schema.saleLines)
    .values({
      branchId,
      orderId: order.id,
      position: 0,
      productId: product.id,
      name: product.name,
      quantity: 3,
      unitPrice: "0",
      lineTotal: "0",
    })
    .returning();
  const [{ id: documentId }] = await db
    .insert(schema.stockDocuments)
    .values({ branchId, kind: "sale", saleLineId: line.id })
    .returning();
  const [{ id: operationId }] = await db
    .insert(schema.stockOperations)
    .values({
      requestId: randomUUID(),
      actorId,
      branchId,
      action: "sale",
      fingerprint: "test",
    })
    .returning();
  const book = async (itemId: string, action: string, quantity: string) => {
    const [lot] = await db
      .insert(schema.inventoryLots)
      .values({
        itemId,
        initialQuantity: "150",
        remainingQuantity: "140",
        receivedOn: date,
      })
      .returning();
    await db
      .insert(schema.lotLocationBalances)
      .values({ branchId, locationId, lotId: lot.id });
    await db.insert(schema.stockMovements).values({
      operationId,
      documentId,
      branchId,
      itemId,
      lotId: lot.id,
      locationId,
      action,
      quantity,
    });
  };
  const readLids = async () =>
    (await getCountCatalog(db, admin, "2027-01-25")).items.find(
      (x) => x.itemId === lid.id,
    );
  await book(cup.id, "sale_consume", "-3");
  await book(cup.id, "waste", "-1");
  const before = await db.select().from(schema.stockMovements);
  expect(await readLids()).toMatchObject({
    expectedQuantity: "107.000000",
    expectedByLocation: { [locationId]: "107.000000" },
  });
  expect(await db.select().from(schema.stockMovements)).toEqual(before);
  await book(lid.id, "sale_consume", "-3");
  expect((await readLids())?.expectedQuantity).toBe("107.000000");
});

it("enforces station-only counts at submission, initial approval and closing", async () => {
  const testDb = await createDataModelTestContext();
  const { db, client, mapping, itemId } = testDb;
  try {
    const journal = JSON.parse(
      await readFile("drizzle/meta/_journal.json", "utf8"),
    );
    for (const row of journal.entries.slice(38, 50))
      await client.exec(await readFile("drizzle/" + row.tag + ".sql", "utf8"));
    const branchId = mapping.initialBranch.id;
    const owner = {
      ...admin,
      id: randomUUID(),
      branchId,
      role: "admin" as const,
      accountKind: "personal" as const,
      timeZone: "UTC",
    };
    const station = randomUUID();
    await db
      .insert(schema.user)
      .values({ id: owner.id, name: "Admin", email: "admin@example.invalid" });
    await db
      .insert(schema.operationalUsers)
      .values({ userId: owner.id, role: "admin" });
    await db
      .insert(schema.locations)
      .values({
        branchId,
        id: station,
        name: "Estación de Trabajo",
        code: "WORK",
      });
    const date = "2026-12-18",
      now = new Date(date + "T13:00:00Z");
    const policy = {
      itemId,
      stationOnly: true,
      frequency: "daily",
      tolerance: "0",
    };
    await expect(
      updateCountPolicies(db, { ...owner, role: "manager" }, [policy], now),
    ).rejects.toMatchObject({ status: 403 });
    const catalog = await updateCountPolicies(db, owner, [policy], now);
    expect(catalog.items[0].stationOnly).toBe(true);
    const measurement = { ...emptyDraft(), loose: "5" };
    const send = (locationId: string) =>
      submitDailyCount(
        db,
        owner,
        {
          requestId: randomUUID(),
          date,
          actorId: owner.id,
          quantities: [
            { itemId, quantity: "5", locations: [{ locationId, measurement }] },
          ],
        },
        now,
      );
    await expect(send(mapping.initialLocation.id)).rejects.toMatchObject({
      code: "COUNT_SCOPE_CHANGED",
    });
    const saved = await send(station);
    expect(saved?.result?.notCountedCount ?? 0).toBe(0);
    expect(saved?.entries[0]?.locationCounts).toMatchObject([
      { locationId: station, quantity: "5.000000" },
    ]);
    const review = await previewInitialStock(db, owner, saved!.summary.id);
    expect(review.rows).toMatchObject([
      { itemId, locationId: station, counted: "5.000000" },
    ]);
    const closing = await updateCountPolicies(
      db,
      owner,
      [{ ...policy, stationOnly: false }],
      now,
    );
    expect(closing.items[0].stationOnly).toBe(true);
    expect(closing.items[0].expectedByLocation).toEqual({
      [station]: "5.000000",
    });
    expect(
      (await getCountCatalog(db, owner, "2026-12-19")).items[0].stationOnly,
    ).toBe(false);
  } finally {
    await testDb.close();
  }
}, 60000);
