import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { createDataModelTestContext } from "./helpers/data-model-database";
import { user, operationalUsers } from "@/db/auth-schema";
import { branches, branchMemberships, locations } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import { locationStockBalances } from "@/db/stock-schema";
import {
  inventoryCountSessions as sessions,
  inventoryCountEntries as entries,
  inventoryCountManifests as manifests,
  inventoryCountReviewEvents as events,
  inventoryCountSnapshots as snapshots,
  inventoryCountSettingsVersions as versions,
} from "@/db/inventory-count-schema";
import {
  getCountSettings,
  saveCountSettings,
} from "@/modules/inventory-counts/settings";
import {
  ensureOpeningSession,
  refreshCountScope,
  assertCurrentCountManifest,
  assignCountSession,
} from "@/modules/inventory-counts/scope";
import { requireCountSessionAccess } from "@/modules/inventory-counts/access";
import type { Actor } from "@/lib/access";

vi.mock("server-only", () => ({}));
let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
const admin: Actor = { id: "count-admin", role: "admin" };
const manager: Actor = { id: "count-manager", role: "manager" };
const second: Actor = { id: "count-second", role: "manager" };
const staff: Actor = { id: "count-staff", role: "staff" };
beforeAll(async () => {
  ctx = await createDataModelTestContext();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
  for (const a of [admin, manager, second, staff]) {
    await ctx.db
      .insert(user)
      .values({ id: a.id, name: a.id, email: `${a.id}@test.local` });
    await ctx.db
      .insert(operationalUsers)
      .values({ userId: a.id, role: a.role });
  }
}, 60000);
afterAll(async () => {
  vi.useRealTimers();
  await ctx?.close();
});

async function setup() {
  const branchId = uid(),
    locationId = uid();
  await ctx.db
    .insert(branches)
    .values({
      id: branchId,
      code: `COUNT-${branchId.toUpperCase()}`,
      name: "Sucursal conteos",
      timeZone: "UTC",
    });
  await ctx.db
    .insert(locations)
    .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
  for (const a of [manager, second, staff])
    await ctx.db
      .insert(branchMemberships)
      .values({
        branchId,
        userId: a.id,
        role: a.role === "staff" ? "staff" : "manager",
      });
  const actor = { ...admin, branchId };
  const settings = {
    requestId: uid(),
    expectedSettingsRevision: 0,
    mode: "monitor",
    timeZone: "UTC",
    effectiveFrom: "2026-12-01",
    effectiveThrough: null,
    openingWeekdays: [1, 2, 3, 4, 5, 6],
    openingTime: "10:00",
    deadlineTime: "10:00",
    dayBoundary: "04:00",
    policyVersion: 1,
    locationIds: [locationId],
    exclusions: [],
    reason: "Piloto confirmado por administración",
  };
  await saveCountSettings(ctx.db, actor, settings);
  return {
    branchId,
    locationId,
    actor,
    settings,
    manager: { ...manager, branchId },
    second: { ...second, branchId },
  };
}
async function addItem(
  name: string,
  extras: Partial<typeof items.$inferInsert> = {},
) {
  const [item] = await ctx.db
    .insert(items)
    .values({
      code: `COUNT-${uid().toUpperCase()}`,
      name,
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
      ...extras,
    })
    .returning();
  return item;
}
const open = (actor: Actor) =>
  ensureOpeningSession(ctx.db, actor, {
    requestId: uid(),
    expectedSettingsRevision: 1,
  });

it("freezes the full catalog beyond 100 rows, including zero-stock, untracked and archived physical stock", async () => {
  const f = await setup();
  await ctx.db
    .insert(items)
    .values(
      Array.from({ length: 271 }, (_, n) => ({
        code: `FULL-${uid().toUpperCase()}`,
        name: `Insumo ${String(n).padStart(3, "0")}`,
        class: "food",
        baseUnit: "unit",
        purchasable: true,
        recipeUsable: true,
      })),
    );
  const untracked = await addItem("Sin seguimiento", { stockTracked: false });
  const archived = await addItem("Archivado con saldo", {
    archivedAt: new Date(),
  });
  const extra = uid();
  await ctx.db
    .insert(locations)
    .values({
      id: extra,
      branchId: f.branchId,
      code: "OLD",
      name: "Ubicación archivada",
      archivedAt: new Date(),
    });
  await ctx.db
    .insert(locationStockBalances)
    .values({
      branchId: f.branchId,
      locationId: extra,
      itemId: archived.id,
      quantity: "4.000000",
    });
  const before = (
    await ctx.client.query(
      "select * from location_stock_balances order by item_id,location_id",
    )
  ).rows;
  const opened = await open(f.manager);
  const rows = await ctx.db
    .select()
    .from(entries)
    .where(eq(entries.sessionId, opened.result.sessionId));
  expect(rows.length).toBeGreaterThan(271);
  expect(rows.filter((e) => e.itemName.startsWith("Insumo "))).toHaveLength(
    271,
  );
  expect(rows.find((e) => e.itemId === untracked.id)).toMatchObject({
    stockTracked: false,
    required: true,
    draftQuantity: null,
  });
  expect(rows.find((e) => e.itemId === archived.id)).toMatchObject({
    locationId: extra,
    required: true,
  });
  expect(rows.every((e) => e.draftQuantity === null)).toBe(true);
  expect(
    (
      await ctx.client.query(
        "select * from location_stock_balances order by item_id,location_id",
      )
    ).rows,
  ).toEqual(before);
  expect(JSON.stringify(opened)).not.toMatch(
    /expectedQuantity|stockTracked|bookQuantity|comparison|cost|alert|reviewState/,
  );
  expect(
    (
      await ctx.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, opened.result.sessionId))
    )[0].assignedTo,
  ).toBe(manager.id);
  expect((await open(f.manager)).result.sessionId).toBe(
    opened.result.sessionId,
  );
});

it("refreshes changed draft manifests, preserves unaffected author/input, and rejects a stale manifest", async () => {
  const f = await setup();
  const observed = await addItem("Con autor original");
  const opened = await open(f.manager);
  const sessionId = opened.result.sessionId;
  const [entry] = await ctx.db
    .select()
    .from(entries)
    .where(
      and(eq(entries.sessionId, sessionId), eq(entries.itemId, observed.id)),
    );
  await ctx.db
    .update(entries)
    .set({
      draftQuantity: "3.000000",
      draftInput: "3",
      measuredBy: manager.id,
      measuredAt: new Date(),
    })
    .where(eq(entries.id, entry.id));
  const added = await addItem("Nuevo requerido");
  await expect(
    ctx.db.transaction((tx) =>
      assertCurrentCountManifest(tx, f.branchId, sessionId, 1),
    ),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_CHANGED" });
  const refreshed = await refreshCountScope(ctx.db, f.manager, {
    requestId: uid(),
    sessionId,
    expectedRevision: opened.result.revision,
    expectedManifestRevision: 1,
  });
  expect(refreshed.result.manifestRevision).toBe(2);
  expect(
    (await ctx.db.select().from(entries).where(eq(entries.id, entry.id)))[0],
  ).toMatchObject({
    draftQuantity: "3.000000",
    measuredBy: manager.id,
    revision: entry.revision,
  });
  expect(
    (
      await ctx.db
        .select()
        .from(entries)
        .where(
          and(eq(entries.sessionId, sessionId), eq(entries.itemId, added.id)),
        )
    )[0],
  ).toMatchObject({ required: true, draftQuantity: null });
  expect(
    await ctx.db
      .select()
      .from(manifests)
      .where(eq(manifests.sessionId, sessionId)),
  ).toHaveLength(2);
  await expect(
    ctx.db.transaction((tx) =>
      assertCurrentCountManifest(tx, f.branchId, sessionId, 1),
    ),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_CHANGED" });
  const [snapshot] = await ctx.db
    .insert(snapshots)
    .values({
      entryId: entry.id,
      sessionId,
      branchId: f.branchId,
      itemId: entry.itemId,
      locationId: entry.locationId,
      token: uid(),
      entryRevision: entry.revision,
      manifestRevision: 2,
      actorId: manager.id,
      cutoffSequence: 0n,
      scopeFingerprint: "fixture",
      stockSnapshot: { version: 1, lots: [], reservations: [] },
    })
    .returning();
  await ctx.db
    .update(entries)
    .set({ currentSnapshotId: snapshot.id })
    .where(eq(entries.id, entry.id));
  await ctx.db
    .update(items)
    .set({ name: "Nombre actualizado", revision: observed.revision + 1 })
    .where(eq(items.id, observed.id));
  const changed = await refreshCountScope(ctx.db, f.manager, {
    requestId: uid(),
    sessionId,
    expectedRevision: refreshed.result.revision,
    expectedManifestRevision: 2,
  });
  expect(changed.result.manifestRevision).toBe(3);
  expect(
    (await ctx.db.select().from(entries).where(eq(entries.id, entry.id)))[0],
  ).toMatchObject({
    currentSnapshotId: null,
    draftQuantity: "3.000000",
    draftInput: "3",
    measuredBy: manager.id,
    revision: entry.revision + 1,
  });
  const [firstManifest] = await ctx.db
    .select()
    .from(manifests)
    .where(and(eq(manifests.sessionId, sessionId), eq(manifests.revision, 1)));
  expect(firstManifest.rows.find((r) => r.entryId === entry.id)?.itemName).toBe(
    "Con autor original",
  );
});

it("assigns an admin-created opening to its creator and audits handoff without rewriting row authors", async () => {
  const f = await setup();
  const opened = await open(f.actor);
  const sessionId = opened.result.sessionId;
  const [entry] = await ctx.db
    .select()
    .from(entries)
    .where(eq(entries.sessionId, sessionId));
  await ctx.db
    .update(entries)
    .set({
      draftQuantity: "0.000000",
      draftInput: "0",
      measuredBy: admin.id,
      measuredAt: new Date(),
    })
    .where(eq(entries.id, entry.id));
  expect(opened.result.assignedTo).toBe(admin.id);
  const assigned = await assignCountSession(ctx.db, f.actor, {
    requestId: uid(),
    sessionId,
    expectedRevision: opened.result.revision,
    assignedTo: manager.id,
    reason: "Relevo de apertura",
  });
  expect(assigned.result.assignedTo).toBe(manager.id);
  expect(
    (await ctx.db.select().from(entries).where(eq(entries.id, entry.id)))[0]
      .measuredBy,
  ).toBe(admin.id);
  await expect(
    requireCountSessionAccess(ctx.db, f.second, sessionId, "edit"),
  ).rejects.toMatchObject({ status: 403 });
  const handed = await assignCountSession(ctx.db, f.actor, {
    requestId: uid(),
    sessionId,
    expectedRevision: assigned.result.revision,
    assignedTo: second.id,
    reason: "Segundo relevo",
  });
  expect(handed.result.assignedTo).toBe(second.id);
  await expect(
    requireCountSessionAccess(ctx.db, f.manager, sessionId, "edit"),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    (
      await ctx.db.select().from(events).where(eq(events.sessionId, sessionId))
    ).filter((e) => e.kind === "session_assigned"),
  ).toHaveLength(2);
  await expect(
    assignCountSession(ctx.db, f.manager, {
      requestId: uid(),
      sessionId,
      expectedRevision: handed.result.revision,
      assignedTo: manager.id,
      reason: "No autorizado",
    }),
  ).rejects.toMatchObject({ status: 403 });
});

it("requires current personal permissions before settings replay and protects branch ownership", async () => {
  const f = await setup();
  for (const a of [
    { ...staff, branchId: f.branchId },
    { ...f.manager, accountKind: "store" as const },
  ])
    await expect(open(a)).rejects.toMatchObject({ status: 403 });
  await expect(
    saveCountSettings(ctx.db, f.manager, {
      ...f.settings,
      requestId: uid(),
      expectedSettingsRevision: 1,
    }),
  ).rejects.toMatchObject({ status: 403 });
  const first = await getCountSettings(ctx.db, f.actor);
  expect(first.revision).toBe(1);
  const request = {
    ...f.settings,
    requestId: uid(),
    expectedSettingsRevision: 1,
    reason: "Cambiar política",
  };
  const changed = await saveCountSettings(ctx.db, f.actor, request);
  expect((await saveCountSettings(ctx.db, f.actor, request)).replayed).toBe(
    true,
  );
  await ctx.db
    .update(operationalUsers)
    .set({ role: "manager" })
    .where(eq(operationalUsers.userId, admin.id));
  await ctx.db
    .insert(branchMemberships)
    .values({ branchId: f.branchId, userId: admin.id, role: "manager" });
  try {
    await expect(
      saveCountSettings(ctx.db, f.actor, request),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    await ctx.db
      .update(operationalUsers)
      .set({ role: "admin" })
      .where(eq(operationalUsers.userId, admin.id));
  }
  expect(changed.result.revision).toBe(2);
  await expect(
    saveCountSettings(ctx.db, f.actor, {
      ...request,
      requestId: uid(),
      expectedSettingsRevision: 2,
      locationIds: [ctx.mapping.initialLocation.id],
    }),
  ).rejects.toMatchObject({ code: "COUNT_LOCATION_INVALID" });
});

it("does not hide physical stock with a location or item exclusion", async () => {
  const f = await setup();
  const item = await addItem("Saldo por resolver");
  await ctx.db
    .insert(locationStockBalances)
    .values({
      branchId: f.branchId,
      locationId: f.locationId,
      itemId: item.id,
      quantity: "2.000000",
    });
  await expect(
    saveCountSettings(ctx.db, f.actor, {
      ...f.settings,
      requestId: uid(),
      expectedSettingsRevision: 1,
      exclusions: [{ itemId: item.id, locationId: null, reason: "No aplica" }],
    }),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_HAS_STOCK" });
  const another = uid();
  await ctx.db
    .insert(locations)
    .values({
      id: another,
      branchId: f.branchId,
      code: "SECOND",
      name: "Otro depósito",
    });
  await expect(
    saveCountSettings(ctx.db, f.actor, {
      ...f.settings,
      requestId: uid(),
      expectedSettingsRevision: 1,
      locationIds: [another],
    }),
  ).rejects.toMatchObject({ code: "COUNT_SCOPE_HAS_STOCK" });
});

it("rechecks the assignee and current branch membership before replaying an opening", async () => {
  const f = await setup();
  const input = { requestId: uid(), expectedSettingsRevision: 1 };
  const opened = await ensureOpeningSession(ctx.db, f.manager, input);
  await assignCountSession(ctx.db, f.actor, {
    requestId: uid(),
    sessionId: opened.result.sessionId,
    expectedRevision: opened.result.revision,
    assignedTo: second.id,
    reason: "Cambio de turno",
  });
  await expect(
    ensureOpeningSession(ctx.db, f.manager, input),
  ).rejects.toMatchObject({ status: 403 });
  const secondInput = { requestId: uid(), expectedSettingsRevision: 1 };
  await ensureOpeningSession(ctx.db, f.second, secondInput);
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
    ensureOpeningSession(ctx.db, { ...f.second, role: "admin" }, secondInput),
  ).rejects.toMatchObject({ status: 403 });
});

/** Deliberately inserts test evidence directly; no capture/submit service belongs
 * to Task 1. Each row has a distinct server snapshot and immutable observation. */
async function submitFixture(sessionId: string, actorId: string) {
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`insert into inventory_count_snapshots(entry_id,session_id,branch_id,item_id,location_id,token,entry_revision,manifest_revision,actor_id,cutoff_sequence,scope_fingerprint,stock_snapshot)
      select id,session_id,branch_id,item_id,location_id,gen_random_uuid()::text,revision,manifest_revision,${actorId},0,'fixture','{"version":1,"lots":[],"reservations":[]}'::jsonb from inventory_count_entries where session_id=${sessionId} and required`);
    await tx.execute(sql`insert into inventory_count_observations(entry_id,session_id,branch_id,item_id,location_id,snapshot_id,manifest_revision,quantity,input_text,input_unit,conversion,measured_by,measured_at,recorded_by,cutoff_sequence)
      select e.id,e.session_id,e.branch_id,e.item_id,e.location_id,s.id,e.manifest_revision,0,'0',e.base_unit,e.conversions->0,${actorId},s.captured_at,${actorId},s.cutoff_sequence
      from inventory_count_entries e join inventory_count_snapshots s on s.entry_id=e.id where e.session_id=${sessionId} and e.required`);
    await tx
      .update(sessions)
      .set({
        status: "submitted",
        submittedBy: actorId,
        submittedAt: new Date(),
        pendingMovements: false,
      })
      .where(eq(sessions.id, sessionId));
  });
}

it("keeps submitted coverage immutable and applies a new item only to the next opening", async () => {
  const f = await setup();
  const opened = await open(f.manager);
  await submitFixture(opened.result.sessionId, manager.id);
  const before = await ctx.db
    .select()
    .from(manifests)
    .where(eq(manifests.sessionId, opened.result.sessionId));
  const added = await addItem("Agregado después del envío");
  const refreshed = await refreshCountScope(ctx.db, f.manager, {
    requestId: uid(),
    sessionId: opened.result.sessionId,
    expectedRevision: opened.result.revision,
    expectedManifestRevision: opened.result.manifestRevision,
  });
  expect(refreshed.result).toMatchObject({
    status: "submitted",
    manifestRevision: 1,
  });
  expect(
    await ctx.db
      .select()
      .from(manifests)
      .where(eq(manifests.sessionId, opened.result.sessionId)),
  ).toEqual(before);
  expect(
    await ctx.db
      .select()
      .from(entries)
      .where(
        and(
          eq(entries.sessionId, opened.result.sessionId),
          eq(entries.itemId, added.id),
        ),
      ),
  ).toHaveLength(0);
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  try {
    const next = await open(f.manager);
    expect(next.result.sessionId).not.toBe(opened.result.sessionId);
    expect(
      (
        await ctx.db
          .select()
          .from(entries)
          .where(
            and(
              eq(entries.sessionId, next.result.sessionId),
              eq(entries.itemId, added.id),
            ),
          )
      )[0],
    ).toMatchObject({ required: true, draftQuantity: null });
  } finally {
    vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
  }
});

it("stores exact per-item tolerances in immutable settings and submitted policy snapshots", async () => {
  const f = await setup();
  const item = await addItem("Con tolerancia administrativa");
  const input = {
    ...f.settings,
    requestId: uid(),
    expectedSettingsRevision: 1,
    itemTolerances: [
      { itemId: item.id, absolute: "0,125000", relativePercent: "2,5" },
    ],
  };
  await saveCountSettings(ctx.db, f.actor, input);
  const expected = [
    { itemId: item.id, absolute: "0.125000", relativePercent: "2.500000" },
  ];
  expect((await getCountSettings(ctx.db, f.actor)).itemTolerances).toEqual(
    expected,
  );
  const opened = await ensureOpeningSession(ctx.db, f.manager, {
    requestId: uid(),
    expectedSettingsRevision: 2,
  });
  await submitFixture(opened.result.sessionId, manager.id);
  for (const [absolute, relativePercent] of [
    ["-1", "1"],
    ["0,0000001", "1"],
    ["0", "100,000001"],
  ])
    await expect(
      saveCountSettings(ctx.db, f.actor, {
        ...input,
        requestId: uid(),
        expectedSettingsRevision: 2,
        itemTolerances: [{ itemId: item.id, absolute, relativePercent }],
      }),
    ).rejects.toThrow();
  await saveCountSettings(ctx.db, f.actor, {
    ...input,
    requestId: uid(),
    expectedSettingsRevision: 2,
    itemTolerances: [],
  });
  expect(
    (
      await ctx.db
        .select()
        .from(versions)
        .where(and(eq(versions.branchId, f.branchId), eq(versions.revision, 2)))
    )[0].policy.itemTolerances,
  ).toEqual(expected);
  expect(
    (
      await ctx.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, opened.result.sessionId))
    )[0].policySnapshot,
  ).toMatchObject({ revision: 2, itemTolerances: expected });
});

it("records motivated zero-stock exceptions and preserves an archived counted draft row", async () => {
  const f = await setup();
  const excluded = await addItem("Exceptuado sin saldo");
  const counted = await addItem("No quitar una fila contada");
  await saveCountSettings(ctx.db, f.actor, {
    ...f.settings,
    requestId: uid(),
    expectedSettingsRevision: 1,
    exclusions: [
      {
        itemId: excluded.id,
        locationId: null,
        reason: "No se utiliza en esta sucursal",
      },
    ],
  });
  const opened = await ensureOpeningSession(ctx.db, f.manager, {
    requestId: uid(),
    expectedSettingsRevision: 2,
  });
  expect(
    (
      await ctx.db
        .select()
        .from(entries)
        .where(
          and(
            eq(entries.sessionId, opened.result.sessionId),
            eq(entries.itemId, excluded.id),
          ),
        )
    )[0],
  ).toMatchObject({
    required: false,
    exclusionReason: "No se utiliza en esta sucursal",
    draftQuantity: null,
  });
  const [row] = await ctx.db
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.sessionId, opened.result.sessionId),
        eq(entries.itemId, counted.id),
      ),
    );
  await ctx.db
    .update(entries)
    .set({
      draftQuantity: "2.000000",
      draftInput: "2",
      measuredBy: manager.id,
      measuredAt: new Date(),
    })
    .where(eq(entries.id, row.id));
  await ctx.db
    .update(items)
    .set({ archivedAt: new Date(), revision: counted.revision + 1 })
    .where(eq(items.id, counted.id));
  await refreshCountScope(ctx.db, f.manager, {
    requestId: uid(),
    sessionId: opened.result.sessionId,
    expectedRevision: opened.result.revision,
    expectedManifestRevision: 1,
  });
  expect(
    (await ctx.db.select().from(entries).where(eq(entries.id, row.id)))[0],
  ).toMatchObject({
    required: true,
    draftQuantity: "2.000000",
    measuredBy: manager.id,
    configurationIssues: ["retained_draft_row"],
  });
});
