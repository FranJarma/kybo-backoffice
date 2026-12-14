import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { createDataModelTestContext } from "./helpers/data-model-database";
import { user, operationalUsers } from "@/db/auth-schema";
import { branches, branchMemberships, locations } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import { inventoryLots } from "@/db/inventory-schema";
import {
  inventoryValuations,
  locationStockBalances,
  lotLocationBalances,
  stockOperations,
} from "@/db/stock-schema";
import {
  inventoryCountEntries as entries,
  inventoryCountSessions as sessions,
  inventoryCountManifests as manifests,
  inventoryCountSnapshots as snapshots,
  inventoryCountObservations as observations,
} from "@/db/inventory-count-schema";
import {
  getCountSettings,
  saveCountSettings,
} from "@/modules/inventory-counts/settings";
import {
  ensureOpeningSession,
  assignCountSession,
  refreshCountScope,
  readCountScope,
} from "@/modules/inventory-counts/scope";
import {
  getCountCapture,
  getCountCaptureIndex,
} from "@/modules/inventory-counts/capture-queries";
import {
  startCountMeasurement,
  saveCountDraft,
  saveCountDeclaration,
  revalidateCountSession,
  submitCountSession,
} from "@/modules/inventory-counts/commands";
import type { Actor } from "@/lib/access";
import type { CountCaptureDTO } from "@/modules/inventory-counts/types";

vi.mock("server-only", () => ({}));
let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
const admin: Actor = { id: "capture-admin", role: "admin" };
const manager: Actor = { id: "capture-manager", role: "manager" };
const second: Actor = { id: "capture-second", role: "manager" };
const staff: Actor = { id: "capture-staff", role: "staff" };
beforeAll(async () => {
  ctx = await createDataModelTestContext();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
  for (const actor of [admin, manager, second, staff]) {
    await ctx.db.insert(user).values({
      id: actor.id,
      name: actor.id,
      email: `${actor.id}@test.invalid`,
    });
    await ctx.db
      .insert(operationalUsers)
      .values({ userId: actor.id, role: actor.role });
  }
}, 60000);
afterAll(async () => {
  vi.useRealTimers();
  await ctx?.close();
});

async function setup(options: { stock?: boolean } = {}) {
  const branchId = uid(),
    locationId = uid(),
    itemId = uid(),
    lotId = uid();
  await ctx.db.insert(branches).values({
    id: branchId,
    code: `C-${branchId.toUpperCase()}`,
    name: "Sucursal de captura",
    timeZone: "UTC",
  });
  await ctx.db
    .insert(locations)
    .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
  for (const actor of [manager, second, staff])
    await ctx.db.insert(branchMemberships).values({
      branchId,
      userId: actor.id,
      role: actor.role === "staff" ? "staff" : "manager",
    });
  await ctx.db.insert(items).values({
    id: itemId,
    code: `I-${itemId.toUpperCase()}`,
    name: `Medible ${itemId}`,
    class: "food",
    baseUnit: "unit",
    purchasable: true,
    recipeUsable: true,
  });
  if (options.stock !== false) {
    await ctx.db.insert(inventoryLots).values({
      id: lotId,
      itemId,
      receivedOn: "2026-12-01",
      initialQuantity: "8.000000",
      remainingQuantity: "8.000000",
    });
    await ctx.db
      .insert(lotLocationBalances)
      .values({ branchId, locationId, lotId, quantity: "8.000000" });
    await ctx.db
      .insert(locationStockBalances)
      .values({ branchId, locationId, itemId, quantity: "8.000000" });
    await ctx.db
      .insert(inventoryValuations)
      .values({ branchId, itemId, quantity: "8.000000", value: null });
  }
  const settings = {
    requestId: uid(),
    expectedSettingsRevision: 0,
    mode: "monitor",
    timeZone: "UTC",
    effectiveFrom: "2026-12-01",
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "08:00",
    deadlineTime: "10:00",
    dayBoundary: "04:00",
    locationIds: [locationId],
    reason: "Piloto de captura",
  };
  const actor = { ...admin, branchId },
    responsible = { ...manager, branchId };
  await saveCountSettings(ctx.db, actor, settings);
  const opened = await ensureOpeningSession(ctx.db, responsible, {
    requestId: uid(),
    expectedSettingsRevision: 1,
  });
  const capture = await getCountCapture(
    ctx.db,
    responsible,
    opened.result.sessionId,
  );
  return {
    actor,
    responsible,
    replacement: { ...second, branchId },
    branchId,
    locationId,
    itemId,
    lotId,
    settings,
    capture,
  };
}
type Fixture = Awaited<ReturnType<typeof setup>>;
const action = (capture: CountCaptureDTO) => ({
  requestId: uid(),
  sessionId: capture.sessionId,
  expectedRevision: capture.revision,
  expectedManifestRevision: capture.manifestRevision,
});
async function measure(
  f: Fixture,
  capture: CountCaptureDTO,
  entryId: string,
  input: string,
  actor: Actor = f.responsible,
) {
  const entry = capture.entries.find((row) => row.entryId === entryId)!;
  const started = await startCountMeasurement(ctx.db, actor, {
    requestId: uid(),
    sessionId: capture.sessionId,
    entryId,
    expectedRevision: entry.revision,
    expectedSessionRevision: capture.revision,
  });
  const payload = {
    requestId: uid(),
    sessionId: capture.sessionId,
    entryId,
    expectedRevision: started.result.revision,
    expectedSessionRevision: started.result.sessionRevision,
    stockToken: started.result.stockToken,
    input,
    inputUnit: entry.baseUnit,
    remainderInput: "",
    note: "Declaración física",
    conversionRevision: 1,
  };
  const saved = await saveCountDraft(ctx.db, actor, payload);
  expect(saved.result.status).toBe("saved");
  return { capture: saved.result.capture, payload, started };
}
async function finish(
  f: Fixture,
  source = f.capture,
  actor: Actor = f.responsible,
) {
  let capture = source;
  for (const entry of source.entries.filter(
    (row) => row.required && row.input === null,
  ))
    capture = (
      await measure(
        f,
        capture,
        entry.entryId,
        entry.itemId === f.itemId ? "8" : "0",
        actor,
      )
    ).capture;
  return (
    await saveCountDeclaration(ctx.db, actor, {
      requestId: uid(),
      sessionId: capture.sessionId,
      expectedRevision: capture.revision,
      pendingMovements: false,
      pendingMovementsNote: "",
    })
  ).result;
}
async function stockState() {
  const state: Record<string, unknown> = {};
  for (const table of [
    "inventory_lots",
    "inventory_valuations",
    "location_stock_balances",
    "lot_location_balances",
    "stock_movements",
    "stock_reservations",
    "reservation_allocations",
  ])
    state[table] = (
      await ctx.client.query(
        `select row_to_json(t) as row from ${table} t order by row_to_json(t)::text`,
      )
    ).rows;
  return state;
}

it("accepts explicit zero and equal physical quantities without changing stock, reservations, value or ledger", async () => {
  const f = await setup(),
    before = await stockState();
  const capture = await finish(f);
  const input = action(capture);
  const submitted = await submitCountSession(ctx.db, f.responsible, input);
  expect(submitted.result).toEqual({
    sessionId: capture.sessionId,
    status: "submitted",
    revision: capture.revision + 1,
    coverage: {
      required: capture.entries.length,
      observed: capture.entries.length,
      excluded: 0,
      complete: true,
    },
  });
  const replay = await submitCountSession(ctx.db, f.responsible, input);
  expect(replay.replayed).toBe(true);
  expect(replay.result).toEqual(submitted.result);
  expect(await stockState()).toEqual(before);
  const saved = await ctx.db
    .select()
    .from(observations)
    .where(eq(observations.sessionId, capture.sessionId));
  expect(saved).toHaveLength(capture.entries.length);
  expect(saved.find((row) => row.itemId === f.itemId)?.quantity).toBe(
    "8.000000",
  );
  expect(saved.find((row) => row.itemId !== f.itemId)?.quantity).toBe(
    "0.000000",
  );
  const [snap] = await ctx.db
    .select()
    .from(snapshots)
    .where(
      eq(
        snapshots.id,
        saved.find((row) => row.itemId === f.itemId)!.snapshotId,
      ),
    );
  expect(snap.cutoffSequence).toBe(0n);
  expect(snap.stockSnapshot.valuation).toMatchObject({
    quantity: "8.000000",
    value: null,
    unitCost: null,
    method: "unknown",
  });
  const publicJson = JSON.stringify([
    submitted,
    await getCountCapture(ctx.db, f.responsible, capture.sessionId),
    await getCountCaptureIndex(ctx.db, f.responsible),
  ]);
  expect(publicJson).not.toMatch(
    /expectedQuantity|cutoffSequence|stockSnapshot|bookVariance|periodVariance|unitCost|comparison|toleranc|hasAlert|needsReview/,
  );
  const results = await ctx.db
    .select({ result: stockOperations.result })
    .from(stockOperations)
    .where(
      and(
        eq(stockOperations.branchId, f.branchId),
        sql`${stockOperations.action} like 'inventory-count-%'`,
      ),
    );
  expect(JSON.stringify(results)).not.toMatch(
    /expectedQuantity|cutoffSequence|stockSnapshot|bookVariance|periodVariance|unitCost|comparison|toleranc|hasAlert|needsReview/,
  );
});

it("keeps empty input pending and never manufactures a zero observation for an omitted row", async () => {
  const f = await setup();
  const blank = await measure(f, f.capture, f.capture.entries[0].entryId, "");
  const declared = (
    await saveCountDeclaration(ctx.db, f.responsible, {
      requestId: uid(),
      sessionId: blank.capture.sessionId,
      expectedRevision: blank.capture.revision,
      pendingMovements: false,
      pendingMovementsNote: "",
    })
  ).result;
  await expect(
    submitCountSession(ctx.db, f.responsible, action(declared)),
  ).rejects.toMatchObject({ code: "COUNT_INCOMPLETE" });
  expect(
    await ctx.db
      .select()
      .from(observations)
      .where(eq(observations.sessionId, declared.sessionId)),
  ).toHaveLength(0);
  const [row] = await ctx.db
    .select()
    .from(entries)
    .where(eq(entries.id, f.capture.entries[0].entryId));
  expect(row.draftQuantity).toBeNull();
  expect(row.draftInput).toBe("");
});

it("requires current assignment and branch permissions before replay and rejects forged trusted fields", async () => {
  const f = await setup(),
    entry = f.capture.entries[0];
  const start = {
    requestId: uid(),
    sessionId: f.capture.sessionId,
    entryId: entry.entryId,
    expectedRevision: entry.revision,
    expectedSessionRevision: f.capture.revision,
  };
  for (const forged of [
    { actorId: admin.id },
    { expectedQuantity: "8" },
    { measuredAt: "2026-01-01" },
  ])
    await expect(
      startCountMeasurement(ctx.db, f.responsible, { ...start, ...forged }),
    ).rejects.toThrow();
  for (const actor of [
    f.replacement,
    { ...staff, branchId: f.branchId },
    { ...f.responsible, accountKind: "store" as const },
    { ...f.responsible, branchId: ctx.mapping.initialBranch.id },
  ])
    await expect(startCountMeasurement(ctx.db, actor, start)).rejects.toThrow();
  const issued = await startCountMeasurement(ctx.db, f.responsible, start);
  expect(issued.result.stockToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(
    (await startCountMeasurement(ctx.db, f.responsible, start)).result,
  ).toEqual(issued.result);
  await assignCountSession(ctx.db, f.actor, {
    requestId: uid(),
    sessionId: f.capture.sessionId,
    expectedRevision: f.capture.revision,
    assignedTo: second.id,
    reason: "Relevo autorizado",
  });
  await expect(
    startCountMeasurement(ctx.db, f.responsible, start),
  ).rejects.toMatchObject({ status: 403 });
  await ctx.db
    .update(branchMemberships)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(branchMemberships.branchId, f.branchId),
        eq(branchMemberships.userId, second.id),
      ),
    );
  await expect(
    getCountCapture(
      ctx.db,
      { ...f.replacement, role: "admin" },
      f.capture.sessionId,
    ),
  ).rejects.toMatchObject({ status: 403 });
});

it("binds saved measurements to immutable snapshots and requires a new token to change typed quantity", async () => {
  const f = await setup(),
    entryId = f.capture.entries[0].entryId;
  const saved = await measure(f, f.capture, entryId, "3");
  const [row] = await ctx.db
    .select()
    .from(entries)
    .where(eq(entries.id, entryId));
  const [snap] = await ctx.db
    .select()
    .from(snapshots)
    .where(eq(snapshots.token, saved.started.result.stockToken));
  expect(row.currentSnapshotId).toBe(snap.id);
  expect(row.measuredBy).toBe(manager.id);
  expect(
    (await saveCountDraft(ctx.db, f.responsible, saved.payload)).replayed,
  ).toBe(true);
  await expect(
    saveCountDraft(ctx.db, f.responsible, {
      ...saved.payload,
      requestId: uid(),
      input: "4",
    }),
  ).rejects.toMatchObject({ code: "COUNT_SESSION_CHANGED" });
  await expect(
    saveCountDraft(ctx.db, f.responsible, {
      ...saved.payload,
      requestId: uid(),
      expectedSessionRevision: saved.capture.revision,
      expectedRevision: row.revision,
      input: "4",
    }),
  ).rejects.toMatchObject({ code: "COUNT_MEASUREMENT_REQUIRED" });
  const changed = await measure(f, saved.capture, entryId, "4");
  expect(
    changed.capture.entries.find((e) => e.entryId === entryId)?.input,
  ).toBe("4");
  expect(
    await ctx.db.select().from(snapshots).where(eq(snapshots.entryId, entryId)),
  ).toHaveLength(2);
  await expect(
    ctx.db
      .update(snapshots)
      .set({ cutoffSequence: 900n })
      .where(eq(snapshots.id, snap.id)),
  ).rejects.toThrow();
});

it("invalidates only changed rows and preserves text without issuing replacement tokens", async () => {
  const f = await setup(),
    complete = await finish(f);
  const target = complete.entries.find((row) => row.itemId === f.itemId)!;
  const before = await ctx.db
    .select()
    .from(snapshots)
    .where(eq(snapshots.sessionId, complete.sessionId));
  await ctx.db
    .update(lotLocationBalances)
    .set({ blocked: false, revision: 3 })
    .where(
      and(
        eq(lotLocationBalances.lotId, f.lotId),
        eq(lotLocationBalances.locationId, f.locationId),
      ),
    );
  const input = action(complete);
  const stale = await submitCountSession(ctx.db, f.responsible, input);
  expect(stale.result).toMatchObject({
    status: "recount_required",
    affectedEntryIds: [target.entryId],
  });
  if (stale.result.status !== "recount_required")
    throw new Error("Expected recount");
  expect(
    stale.result.capture.entries.find((row) => row.entryId === target.entryId)
      ?.input,
  ).toBe("8");
  expect(
    (
      await ctx.db.select().from(entries).where(eq(entries.id, target.entryId))
    )[0].currentSnapshotId,
  ).toBeNull();
  expect(
    await ctx.db
      .select()
      .from(snapshots)
      .where(eq(snapshots.sessionId, complete.sessionId)),
  ).toEqual(before);
  expect(
    await ctx.db
      .select()
      .from(observations)
      .where(eq(observations.sessionId, complete.sessionId)),
  ).toHaveLength(0);
  expect(
    (await submitCountSession(ctx.db, f.responsible, input)).result,
  ).toEqual(stale.result);
  const checked = await revalidateCountSession(
    ctx.db,
    f.responsible,
    action(stale.result.capture),
  );
  expect(checked.result.affectedEntryIds).toEqual([target.entryId]);
  const recounted = await measure(
    f,
    checked.result.capture,
    target.entryId,
    "8",
  );
  expect(
    (await submitCountSession(ctx.db, f.responsible, action(recounted.capture)))
      .result.status,
  ).toBe("submitted");
});

it("persists a typed draft when stock changes after start and requires an explicit new measurement", async () => {
  const f = await setup(),
    entry = f.capture.entries.find((row) => row.itemId === f.itemId)!;
  const started = await startCountMeasurement(ctx.db, f.responsible, {
    requestId: uid(),
    sessionId: f.capture.sessionId,
    entryId: entry.entryId,
    expectedRevision: entry.revision,
    expectedSessionRevision: f.capture.revision,
  });
  await ctx.db
    .update(inventoryLots)
    .set({ revision: 3 })
    .where(eq(inventoryLots.id, f.lotId));
  const saved = await saveCountDraft(ctx.db, f.responsible, {
    requestId: uid(),
    sessionId: f.capture.sessionId,
    entryId: entry.entryId,
    expectedRevision: entry.revision,
    expectedSessionRevision: f.capture.revision,
    stockToken: started.result.stockToken,
    input: "7",
    inputUnit: "unit",
    remainderInput: "",
    note: "Texto que debe sobrevivir",
    conversionRevision: 1,
  });
  expect(saved.result).toMatchObject({
    status: "recount_required",
    affectedEntryIds: [entry.entryId],
  });
  const fresh = await getCountCapture(
    ctx.db,
    f.responsible,
    f.capture.sessionId,
  );
  expect(
    fresh.entries.find((row) => row.entryId === entry.entryId),
  ).toMatchObject({ input: "7", note: "Texto que debe sobrevivir" });
  expect(
    (
      await ctx.db.select().from(entries).where(eq(entries.id, entry.entryId))
    )[0].currentSnapshotId,
  ).toBeNull();
  expect(
    await ctx.db
      .select()
      .from(snapshots)
      .where(eq(snapshots.entryId, entry.entryId)),
  ).toHaveLength(1);
});

it("shows former assignees only their own submitted declarations", async () => {
  const f = await setup(),
    target = f.capture.entries.find((row) => row.itemId === f.itemId)!;
  const first = await measure(f, f.capture, target.entryId, "8");
  await assignCountSession(ctx.db, f.actor, {
    requestId: uid(),
    sessionId: first.capture.sessionId,
    expectedRevision: first.capture.revision,
    assignedTo: second.id,
    reason: "Continuar apertura",
  });
  const handed = await getCountCapture(
    ctx.db,
    f.replacement,
    first.capture.sessionId,
  );
  const completed = await finish(f, handed, f.replacement);
  await submitCountSession(ctx.db, f.replacement, action(completed));
  const own = await getCountCapture(ctx.db, f.responsible, handed.sessionId);
  expect(own.entries.map((row) => row.entryId)).toEqual([target.entryId]);
  expect(
    (await getCountCapture(ctx.db, f.actor, handed.sessionId)).entries.length,
  ).toBeGreaterThan(1);
  const index = await getCountCaptureIndex(ctx.db, f.responsible);
  expect(
    index.history
      .find((capture) => capture.sessionId === handed.sessionId)
      ?.entries.map((row) => row.entryId),
  ).toEqual([target.entryId]);
});

it("rejects obsolete manifests and previous-day tokens without silently adopting new configuration", async () => {
  const f = await setup(),
    complete = await finish(f);
  await ctx.db
    .update(items)
    .set({ revision: 2, name: "Nombre actualizado" })
    .where(eq(items.id, f.itemId));
  await expect(
    submitCountSession(ctx.db, f.responsible, action(complete)),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_CHANGED" });
  const refreshed = await refreshCountScope(
    ctx.db,
    f.responsible,
    action(complete),
  );
  const capture = await getCountCapture(
    ctx.db,
    f.responsible,
    complete.sessionId,
  );
  expect(capture.manifestRevision).toBe(refreshed.result.manifestRevision);
  const changed = await revalidateCountSession(
    ctx.db,
    f.responsible,
    action(capture),
  );
  expect(changed.result.affectedEntryIds).toEqual([
    capture.entries.find((row) => row.itemId === f.itemId)!.entryId,
  ]);
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  try {
    const expired = await revalidateCountSession(
      ctx.db,
      f.responsible,
      action(changed.result.capture),
    );
    expect(expired.result.affectedEntryIds.sort()).toEqual(
      capture.entries.map((row) => row.entryId).sort(),
    );
  } finally {
    vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
  }
});

it("closes only explicitly admin-excluded rows as partial coverage without advancing their baseline", async () => {
  const f = await setup();
  const excluded = f.capture.entries.find((row) => row.itemId === ctx.itemId)!;
  const settings = {
    ...f.settings,
    requestId: uid(),
    expectedSettingsRevision: 1,
    exclusions: [
      {
        itemId: excluded.itemId,
        locationId: null,
        reason: "No aplica en esta sucursal",
      },
    ],
  };
  await expect(
    saveCountSettings(ctx.db, f.responsible, settings),
  ).rejects.toMatchObject({ status: 403 });
  await saveCountSettings(ctx.db, f.actor, settings);
  await refreshCountScope(ctx.db, f.responsible, action(f.capture));
  const current = await getCountCapture(
    ctx.db,
    f.responsible,
    f.capture.sessionId,
  );
  const complete = await finish(f, current);
  const submitted = await submitCountSession(
    ctx.db,
    f.responsible,
    action(complete),
  );
  expect(submitted.result).toMatchObject({
    status: "submitted",
    coverage: {
      required: complete.entries.length - 1,
      observed: complete.entries.length - 1,
      excluded: 1,
      complete: false,
    },
  });
  expect(
    await ctx.db
      .select()
      .from(observations)
      .where(eq(observations.entryId, excluded.entryId)),
  ).toHaveLength(0);
});

it.each([
  { name: "unobserved", measured: false, complete: false },
  { name: "voluntarily measured", measured: true, complete: true },
])(
  "submits a nonempty all-excluded manifest when its rows are $name",
  async ({ measured, complete }) => {
    const f = await setup({ stock: false });
    expect(f.capture.entries.length).toBeGreaterThan(0);
    await saveCountSettings(ctx.db, f.actor, {
      ...f.settings,
      requestId: uid(),
      expectedSettingsRevision: 1,
      exclusions: f.capture.entries.map((row) => ({
        itemId: row.itemId,
        locationId: row.locationId,
        reason: "Exclusión administrativa de este insumo sin existencias",
      })),
    });
    await refreshCountScope(ctx.db, f.responsible, action(f.capture));
    let capture = await getCountCapture(
      ctx.db,
      f.responsible,
      f.capture.sessionId,
    );
    const entryIds = capture.entries.map((row) => row.entryId).sort();
    expect(
      capture.entries.every((row) => !row.required && row.input === null),
    ).toBe(true);
    const before = await stockState();
    if (measured)
      for (const entryId of entryIds)
        capture = (await measure(f, capture, entryId, "0")).capture;
    capture = await finish(f, capture);
    const submitted = await submitCountSession(
      ctx.db,
      f.responsible,
      action(capture),
    );
    expect(submitted.result).toMatchObject({
      status: "submitted",
      coverage: {
        required: 0,
        observed: measured ? entryIds.length : 0,
        excluded: measured ? 0 : entryIds.length,
        complete,
      },
    });
    const recorded = await ctx.db
      .select()
      .from(observations)
      .where(eq(observations.sessionId, capture.sessionId));
    expect(recorded.map((row) => row.entryId).sort()).toEqual(
      measured ? entryIds : [],
    );
    for (const row of recorded)
      expect(row).toMatchObject({
        quantity: "0.000000",
        inputText: "0",
        measuredBy: f.responsible.id,
        cutoffSequence: 0n,
        previousObservationId: null,
      });
    expect(await stockState()).toEqual(before);
  },
);

it("rejects a truly empty manifest instead of submitting vacuous complete coverage", async () => {
  const isolated = await createDataModelTestContext();
  try {
    const branchId = uid(),
      locationId = uid(),
      sessionId = uid();
    await isolated.db.insert(user).values({
      id: admin.id,
      name: admin.id,
      email: `${admin.id}@test.invalid`,
    });
    await isolated.db
      .insert(operationalUsers)
      .values({ userId: admin.id, role: "admin" });
    await isolated.db.insert(branches).values({
      id: branchId,
      code: `E-${branchId.toUpperCase()}`,
      name: "Sin insumos activos",
      timeZone: "UTC",
    });
    await isolated.db
      .insert(locations)
      .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
    await isolated.db
      .update(items)
      .set({ archivedAt: new Date() })
      .where(eq(items.id, isolated.itemId));
    const actor = { ...admin, branchId };
    await saveCountSettings(isolated.db, actor, {
      requestId: uid(),
      expectedSettingsRevision: 0,
      mode: "monitor",
      timeZone: "UTC",
      effectiveFrom: "2026-12-01",
      openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
      openingTime: "08:00",
      deadlineTime: "10:00",
      dayBoundary: "04:00",
      locationIds: [locationId],
      reason: "Ensayo del alcance vacío",
    });
    await expect(
      ensureOpeningSession(isolated.db, actor, {
        requestId: uid(),
        expectedSettingsRevision: 1,
      }),
    ).rejects.toMatchObject({ code: "COUNT_SCOPE_EMPTY" });
    const settings = await getCountSettings(isolated.db, actor);
    const scope = await readCountScope(isolated.db, settings);
    expect(scope.rows).toEqual([]);
    // A valid legacy/externally inserted empty manifest must also fail at submit.
    // Keep all database guards enabled and use the real current scope fingerprint.
    await isolated.db.insert(sessions).values({
      id: sessionId,
      branchId,
      openingDate: "2026-12-14",
      kind: "opening",
      settingsRevision: 1,
      policySnapshot: settings,
      assignedTo: actor.id,
      createdBy: actor.id,
      pendingMovements: false,
    });
    await isolated.db.insert(manifests).values({
      sessionId,
      branchId,
      revision: 1,
      settingsRevision: 1,
      fingerprint: scope.fingerprint,
      rows: [],
      createdBy: actor.id,
    });
    const capture = await getCountCapture(isolated.db, actor, sessionId);
    const input = action(capture);
    await expect(
      isolated.client.query(
        "update inventory_count_sessions set status='submitted',submitted_by=$2,submitted_at=now(),revision=revision+1 where id=$1",
        [sessionId, actor.id],
      ),
    ).rejects.toThrow(
      "Every required inventory count row needs an observation",
    );
    await expect(
      submitCountSession(isolated.db, actor, input),
    ).rejects.toMatchObject({
      code: "COUNT_INCOMPLETE",
      status: 409,
    });
    expect((await getCountCapture(isolated.db, actor, sessionId)).status).toBe(
      "draft",
    );
    expect(
      await isolated.db
        .select()
        .from(observations)
        .where(eq(observations.sessionId, sessionId)),
    ).toHaveLength(0);
    expect(
      await isolated.db
        .select()
        .from(stockOperations)
        .where(eq(stockOperations.requestId, input.requestId)),
    ).toHaveLength(0);
  } finally {
    await isolated.close();
  }
}, 60000);

/** Full-scope recount fixtures only. Task4 owns selected-row recount manifests. */
async function recount(f: Fixture) {
  const [source] = await ctx.db
    .select()
    .from(sessions)
    .where(eq(sessions.id, f.capture.sessionId));
  const [manifest] = await ctx.db
    .select()
    .from(manifests)
    .where(
      and(
        eq(manifests.sessionId, source.id),
        eq(manifests.revision, source.manifestRevision),
      ),
    );
  const sourceRows = await ctx.db
    .select()
    .from(entries)
    .where(eq(entries.sessionId, source.id));
  const sessionId = uid();
  const rowIds = new Map(sourceRows.map((row) => [row.id, uid()]));
  await ctx.db.transaction(async (tx) => {
    await tx.insert(sessions).values({
      id: sessionId,
      branchId: f.branchId,
      openingDate: source.openingDate,
      kind: "recount",
      openingSessionId: source.id,
      settingsRevision: source.settingsRevision,
      policySnapshot: source.policySnapshot,
      assignedTo: f.responsible.id,
      createdBy: admin.id,
    });
    await tx.insert(manifests).values({
      sessionId,
      branchId: f.branchId,
      revision: 1,
      settingsRevision: source.settingsRevision,
      fingerprint: manifest.fingerprint,
      rows: manifest.rows.map((row) => ({
        ...row,
        entryId: rowIds.get(row.entryId)!,
        entryRevision: 1,
      })),
      createdBy: admin.id,
    });
    await tx.insert(entries).values(
      sourceRows.map((row) => ({
        id: rowIds.get(row.id)!,
        sessionId,
        branchId: f.branchId,
        itemId: row.itemId,
        locationId: row.locationId,
        originalEntryId: row.id,
        itemCode: row.itemCode,
        itemName: row.itemName,
        itemClass: row.itemClass,
        itemRevision: row.itemRevision,
        locationName: row.locationName,
        locationRevision: row.locationRevision,
        baseUnit: row.baseUnit,
        stockTracked: row.stockTracked,
        conversions: row.conversions,
        required: row.required,
        exclusionReason: row.exclusionReason,
        configurationIssues: row.configurationIssues,
        manifestRevision: 1,
      })),
    );
  });
  return getCountCapture(ctx.db, f.responsible, sessionId);
}
async function targetObservation(f: Fixture, sessionId: string) {
  return (
    await ctx.db
      .select()
      .from(observations)
      .where(
        and(
          eq(observations.sessionId, sessionId),
          eq(observations.itemId, f.itemId),
          eq(observations.kind, "measurement"),
        ),
      )
  )[0];
}

it("selects the prior physical count instead of a later amendment or a later measurement submitted first", async () => {
  const f = await setup();
  try {
    const a = await finish(f);
    await submitCountSession(ctx.db, f.responsible, action(a));
    const observationA = await targetObservation(f, a.sessionId);
    vi.setSystemTime(new Date("2026-12-14T09:30:00Z"));
    const b = await finish(f, await recount(f));
    await submitCountSession(ctx.db, f.responsible, action(b));
    const observationB = await targetObservation(f, b.sessionId);
    expect(observationB.previousObservationId).toBe(observationA.id);
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    await ctx.db.insert(observations).values({
      ...observationA,
      id: undefined,
      sequence: undefined,
      recordedAt: undefined,
      kind: "transcription_amendment",
      version: 2,
      originalObservationId: observationA.id,
      supersedesObservationId: observationA.id,
      quantity: "7.000000",
      inputText: "7",
      recordedBy: admin.id,
      reason: "Transcripción documentada",
      evidence: "Planilla de la medición original",
    });
    vi.setSystemTime(new Date("2026-12-14T10:30:00Z"));
    const c = await finish(f, await recount(f));
    await submitCountSession(ctx.db, f.responsible, action(c));
    const observationC = await targetObservation(f, c.sessionId);
    expect(observationC.previousObservationId).toBe(observationB.id);
    vi.setSystemTime(new Date("2026-12-14T11:00:00Z"));
    const earlierPhysical = await finish(f, await recount(f));
    vi.setSystemTime(new Date("2026-12-14T11:30:00Z"));
    const laterPhysical = await finish(f, await recount(f));
    await submitCountSession(ctx.db, f.responsible, action(laterPhysical));
    vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
    await submitCountSession(ctx.db, f.responsible, action(earlierPhysical));
    expect(
      (await targetObservation(f, earlierPhysical.sessionId))
        .previousObservationId,
    ).toBe(observationC.id);
  } finally {
    vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
  }
});

it("discovers assigned draft recounts without exposing another manager's pending control", async () => {
  const f = await setup(),
    draft = await recount(f);
  expect(
    (await getCountCaptureIndex(ctx.db, f.responsible)).pendingRecounts,
  ).toEqual([expect.objectContaining({ sessionId: draft.sessionId })]);
  expect(
    (await getCountCaptureIndex(ctx.db, f.actor)).pendingRecounts.map(
      (row) => row.sessionId,
    ),
  ).toEqual([draft.sessionId]);
  expect(
    (await getCountCaptureIndex(ctx.db, f.replacement)).pendingRecounts,
  ).toEqual([]);
  await expect(
    getCountCapture(ctx.db, f.replacement, draft.sessionId),
  ).rejects.toMatchObject({ status: 403 });
  await assignCountSession(ctx.db, f.actor, {
    requestId: uid(),
    sessionId: draft.sessionId,
    expectedRevision: draft.revision,
    assignedTo: second.id,
    reason: "Nuevo responsable del recuento",
  });
  expect(
    (await getCountCaptureIndex(ctx.db, f.responsible)).pendingRecounts,
  ).toEqual([]);
  const discovered = await getCountCaptureIndex(ctx.db, f.replacement);
  expect(discovered.pendingRecounts.map((row) => row.sessionId)).toEqual([
    draft.sessionId,
  ]);
  expect(JSON.stringify(discovered)).not.toMatch(
    /expectedQuantity|cutoffSequence|stockSnapshot|bookVariance|periodVariance|unitCost|reviewState|toleranc/,
  );
});

it("preserves measurements for tolerance changes but requires new measurements when the count timezone changes", async () => {
  const f = await setup(),
    measured = await finish(f);
  const toleranceSettings = {
    ...f.settings,
    requestId: uid(),
    expectedSettingsRevision: 1,
    itemTolerances: [{ itemId: f.itemId, absolute: "1", relativePercent: "0" }],
  };
  await saveCountSettings(ctx.db, f.actor, toleranceSettings);
  await refreshCountScope(ctx.db, f.responsible, action(measured));
  const tolerated = await getCountCapture(
    ctx.db,
    f.responsible,
    f.capture.sessionId,
  );
  const same = await revalidateCountSession(
    ctx.db,
    f.responsible,
    action(tolerated),
  );
  expect(same.result).toMatchObject({ status: "valid", affectedEntryIds: [] });
  await saveCountSettings(ctx.db, f.actor, {
    ...toleranceSettings,
    requestId: uid(),
    expectedSettingsRevision: 2,
    timeZone: "America/Argentina/Buenos_Aires",
  });
  await refreshCountScope(ctx.db, f.responsible, action(same.result.capture));
  const changed = await getCountCapture(
    ctx.db,
    f.responsible,
    f.capture.sessionId,
  );
  const stale = await revalidateCountSession(
    ctx.db,
    f.responsible,
    action(changed),
  );
  expect(stale.result.status).toBe("recount_required");
  expect(stale.result.affectedEntryIds.sort()).toEqual(
    measured.entries.map((row) => row.entryId).sort(),
  );
  expect(stale.result.capture.entries.map((row) => row.input)).toEqual(
    measured.entries.map((row) => row.input),
  );
  expect((await getCountCaptureIndex(ctx.db, f.responsible)).timeZone).toBe(
    "America/Argentina/Buenos_Aires",
  );
});

it("marks an existing measured opening stale when a new day boundary assigns the current instant to another date", async () => {
  const f = await setup(),
    measured = await finish(f);
  await saveCountSettings(ctx.db, f.actor, {
    ...f.settings,
    requestId: uid(),
    expectedSettingsRevision: 1,
    dayBoundary: "10:00",
    openingTime: "10:00",
    deadlineTime: "12:00",
  });
  await refreshCountScope(ctx.db, f.responsible, action(measured));
  const changed = await getCountCapture(
    ctx.db,
    f.responsible,
    f.capture.sessionId,
  );
  const stale = await revalidateCountSession(
    ctx.db,
    f.responsible,
    action(changed),
  );
  expect(stale.result.affectedEntryIds.sort()).toEqual(
    measured.entries.map((row) => row.entryId).sort(),
  );
  expect(stale.result.capture.entries.map((row) => row.input)).toEqual(
    measured.entries.map((row) => row.input),
  );
  const entry = stale.result.capture.entries[0];
  await expect(
    startCountMeasurement(ctx.db, f.responsible, {
      requestId: uid(),
      sessionId: f.capture.sessionId,
      entryId: entry.entryId,
      expectedRevision: entry.revision,
      expectedSessionRevision: stale.result.capture.revision,
    }),
  ).rejects.toMatchObject({ code: "COUNT_MEASUREMENT_EXPIRED" });
});

it("does not truncate capture or revalidation to the first 100 catalogue rows", async () => {
  const f = await setup();
  await ctx.db.insert(items).values(
    Array.from({ length: 115 }, (_, n) => ({
      code: `CAP-${uid().toUpperCase()}`,
      name: `Captura completa ${n}`,
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    })),
  );
  await refreshCountScope(ctx.db, f.responsible, action(f.capture));
  const capture = await getCountCapture(
    ctx.db,
    f.responsible,
    f.capture.sessionId,
  );
  expect(
    capture.entries.filter((row) =>
      row.itemName.startsWith("Captura completa "),
    ),
  ).toHaveLength(115);
  const checked = await revalidateCountSession(
    ctx.db,
    f.responsible,
    action(capture),
  );
  expect(checked.result.capture.entries).toHaveLength(capture.entries.length);
  await expect(
    submitCountSession(ctx.db, f.responsible, action(checked.result.capture)),
  ).rejects.toMatchObject({ code: "COUNT_INCOMPLETE" });
});
