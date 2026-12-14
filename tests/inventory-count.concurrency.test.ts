import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { createInventoryCountPostgresContext } from "./helpers/inventory-count-postgres";
import type { Tx } from "@/db/types";
import type { AppDb } from "@/db/client";
import { user, operationalUsers } from "@/db/auth-schema";
import { branches, branchMemberships, locations } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import { inventoryLots } from "@/db/inventory-schema";
import {
  stockAdjustments,
  stockDocuments,
} from "@/db/inventory-document-schema";
import { stockTransfers } from "@/db/transfer-schema";
import {
  stockOperations,
  lotLocationBalances,
  locationStockBalances,
  inventoryValuations,
} from "@/db/stock-schema";
import {
  inventoryCountEntries as entries,
  inventoryCountSessions as sessions,
  inventoryCountSnapshots as snapshots,
} from "@/db/inventory-count-schema";
import { postMovement } from "@/modules/inventory/ledger";
import {
  reserveStock,
  settleReservation,
} from "@/modules/inventory/reservations";
import { reserveStockBatch } from "@/modules/inventory/reservation-batch";
import { adjustAt } from "@/modules/inventory/scoped-adjustments";
import { saveCountSettings } from "@/modules/inventory-counts/settings";
import {
  ensureOpeningSession,
  refreshCountScope,
  assignCountSession,
} from "@/modules/inventory-counts/scope";
import { startCountMeasurement } from "@/modules/inventory-counts/commands";
import {
  getCountCapture,
  getCountCaptureIndex,
} from "@/modules/inventory-counts/capture-queries";
import {
  countSnapshotMatches,
  lockCountCapture,
  readCountStockStates,
  startCountEntry,
  type CountSnapshot,
} from "@/modules/inventory-counts/snapshot";
import {
  assertCountCutoffProtocol,
  readCountCutoffProtocol,
} from "@/modules/inventory-counts/cutoff-protocol";
import type { OperationalContext } from "@/modules/operations/types";

vi.mock("server-only", () => ({}));
let ctx: Awaited<ReturnType<typeof createInventoryCountPostgresContext>>;
const admin = { id: "count-concurrency-admin", role: "admin" as const };
beforeAll(async () => {
  ctx = await createInventoryCountPostgresContext();
  await ctx.db.insert(user).values({
    id: admin.id,
    name: "Administrador de prueba",
    email: "count-pg@test.invalid",
  });
  await ctx.db
    .insert(operationalUsers)
    .values({ userId: admin.id, role: "admin" });
}, 60000);
afterAll(async () => {
  await ctx?.close();
});

function barrier<T = void>() {
  let release!: (value: T) => void;
  const reached = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { reached, release };
}
async function pid(tx: Tx) {
  return Number(
    (await tx.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid,
  );
}
async function waitForLock(backend: number) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const state = await ctx.pool.query(
      "select wait_event_type from pg_stat_activity where pid=$1",
      [backend],
    );
    if (state.rows[0]?.wait_event_type === "Lock") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Backend ${backend} never waited on a PostgreSQL lock`);
}
async function operationDocument(tx: Tx, scope: OperationalContext) {
  const operationId = uid(),
    adjustmentId = uid(),
    documentId = uid();
  await tx.insert(stockOperations).values({
    id: operationId,
    requestId: uid(),
    branchId: scope.branchId,
    actorId: scope.actorId,
    action: "test-count-writer",
    fingerprint: uid(),
  });
  await tx.insert(stockAdjustments).values({
    id: adjustmentId,
    branchId: scope.branchId,
    actorId: scope.actorId,
    kind: "opening",
    reason: "Movimiento de prueba",
  });
  await tx.insert(stockDocuments).values({
    id: documentId,
    branchId: scope.branchId,
    kind: "adjustment",
    adjustmentId,
  });
  return { operationId, documentId };
}
async function setup(
  initialQuantity = "10.000000",
  withSecondLocation = false,
) {
  const branchId = uid(),
    locationId = uid(),
    secondLocationId = uid(),
    itemId = uid(),
    lotId = uid();
  const scope: OperationalContext = {
    actorId: admin.id,
    branchId,
    role: "admin",
    accountKind: "personal",
    timeZone: "UTC",
  };
  const actor = { ...admin, branchId };
  await ctx.db.insert(branches).values({
    id: branchId,
    code: `P-${branchId.toUpperCase()}`,
    name: "Sucursal concurrente",
    timeZone: "UTC",
  });
  await ctx.db
    .insert(locations)
    .values([
      { id: locationId, branchId, code: "A", name: "Depósito A" },
      ...(withSecondLocation
        ? [{ id: secondLocationId, branchId, code: "B", name: "Depósito B" }]
        : []),
    ]);
  await ctx.db.insert(items).values({
    id: itemId,
    code: `P-${itemId.toUpperCase()}`,
    name: `Artículo ${itemId}`,
    class: "food",
    baseUnit: "unit",
    purchasable: true,
    recipeUsable: true,
  });
  await ctx.db.insert(inventoryLots).values({
    id: lotId,
    itemId,
    receivedOn: "2026-01-01",
    initialQuantity,
    remainingQuantity: initialQuantity,
  });
  const partial = {
    scope,
    actor,
    branchId,
    itemId,
    lotId,
    locationId,
    secondLocationId,
  };
  if (initialQuantity !== "0.000000")
    await ctx.db.transaction(async (tx) => {
      const origin = await operationDocument(tx, scope);
      await postMovement(tx, scope, {
        ...origin,
        action: "opening",
        reason: "Apertura de prueba",
        legs: [
          {
            itemId,
            lotId,
            locationId,
            direction: "in",
            quantity: initialQuantity,
            incomingValue: null,
          },
        ],
      });
    });
  await saveCountSettings(ctx.db, actor, {
    requestId: uid(),
    expectedSettingsRevision: 0,
    mode: "monitor",
    timeZone: "UTC",
    effectiveFrom: "2020-01-01",
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "00:00",
    deadlineTime: "23:59",
    dayBoundary: "00:00",
    locationIds: [
      locationId,
      ...(withSecondLocation ? [secondLocationId] : []),
    ],
    reason: "Piloto en base descartable",
  });
  const opened = await ensureOpeningSession(ctx.db, actor, {
    requestId: uid(),
    expectedSettingsRevision: 1,
  });
  const rows = await ctx.db
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.sessionId, opened.result.sessionId),
        eq(entries.itemId, itemId),
      ),
    );
  return {
    ...partial,
    sessionId: opened.result.sessionId,
    entry: rows.find((row) => row.locationId === locationId)!,
    destinationEntry: rows.find((row) => row.locationId === secondLocationId),
  };
}
type Fixture = Awaited<ReturnType<typeof setup>>;
async function move(
  tx: Tx,
  f: Fixture,
  direction: "in" | "out",
  quantity = "1.000000",
  locationId = f.locationId,
) {
  const origin = await operationDocument(tx, f.scope);
  await postMovement(tx, f.scope, {
    ...origin,
    action: "opening",
    reason: "Movimiento de prueba",
    legs: [
      {
        itemId: f.itemId,
        lotId: f.lotId,
        locationId,
        direction,
        quantity,
        incomingValue: null,
      },
    ],
  });
}
async function issue(f: Fixture, entryId = f.entry.id) {
  const result = await ctx.db.transaction(
    (tx) => startCountEntry(tx, f.scope, entryId),
    { isolationLevel: "read committed" },
  );
  const [snapshot] = await ctx.db
    .select()
    .from(snapshots)
    .where(eq(snapshots.token, result.stockToken));
  return snapshot;
}
async function current(f: Fixture, entryIds = [f.entry.id]) {
  return ctx.db.transaction(
    async (tx) => {
      const locked = await lockCountCapture(tx, f.scope, f.sessionId);
      return readCountStockStates(
        tx,
        f.scope,
        locked.entries.filter((row) => entryIds.includes(row.id)),
        locked.entries,
      );
    },
    { isolationLevel: "read committed" },
  );
}

for (const outcome of ["commit", "rollback"] as const)
  it(`waits for a preexisting uncommitted writer and captures the ${outcome} result in a fresh statement`, async () => {
    const f = await setup(),
      initial = await issue(f);
    const inserted = barrier(),
      release = barrier(),
      capturePid = barrier<number>();
    const writer = ctx.db
      .transaction(async (tx) => {
        await move(tx, f, "in");
        inserted.release();
        await release.reached;
        if (outcome === "rollback") throw new Error("Intentional rollback");
      })
      .then(
        () => "committed",
        () => "rolled back",
      );
    await inserted.reached;
    const capture = ctx.secondDb.transaction(
      async (tx) => {
        capturePid.release(await pid(tx));
        return startCountEntry(tx, f.scope, f.entry.id);
      },
      { isolationLevel: "read committed" },
    );
    try {
      await waitForLock(await capturePid.reached);
    } finally {
      release.release();
    }
    expect(await writer).toBe(
      outcome === "commit" ? "committed" : "rolled back",
    );
    const result = await capture;
    const [snapshot] = await ctx.db
      .select()
      .from(snapshots)
      .where(eq(snapshots.token, result.stockToken));
    expect(snapshot.stockSnapshot.lots[0].quantity).toBe(
      outcome === "commit" ? "11.000000" : "10.000000",
    );
    if (outcome === "commit")
      expect(snapshot.cutoffSequence).toBeGreaterThan(initial.cutoffSequence);
    else expect(snapshot.cutoffSequence).toBe(initial.cutoffSequence);
  });

it("makes a subsequent writer wait until the snapshot transaction releases the stock locks", async () => {
  const f = await setup(),
    snapshotReady = barrier<string>(),
    release = barrier(),
    writerPid = barrier<number>();
  const capture = ctx.db.transaction(
    async (tx) => {
      const result = await startCountEntry(tx, f.scope, f.entry.id);
      snapshotReady.release(result.stockToken);
      await release.reached;
    },
    { isolationLevel: "read committed" },
  );
  const token = await snapshotReady.reached;
  const writer = ctx.secondDb.transaction(async (tx) => {
    writerPid.release(await pid(tx));
    await move(tx, f, "out");
  });
  try {
    await waitForLock(await writerPid.reached);
  } finally {
    release.release();
  }
  await Promise.all([capture, writer]);
  const [snapshot] = await ctx.db
    .select()
    .from(snapshots)
    .where(eq(snapshots.token, token));
  expect(snapshot.stockSnapshot.lots[0].quantity).toBe("10.000000");
  expect(
    countSnapshotMatches(snapshot, (await current(f)).get(f.entry.id)!),
  ).toBe(false);
});

it("captures zero with no balance inserts and serializes the very first movement", async () => {
  const f = await setup("0.000000"),
    captured = barrier<string>(),
    release = barrier(),
    writerPid = barrier<number>();
  const capture = ctx.db.transaction(
    async (tx) => {
      const result = await startCountEntry(tx, f.scope, f.entry.id);
      expect(
        await tx
          .select()
          .from(inventoryValuations)
          .where(
            and(
              eq(inventoryValuations.branchId, f.branchId),
              eq(inventoryValuations.itemId, f.itemId),
            ),
          ),
      ).toHaveLength(0);
      expect(
        await tx
          .select()
          .from(locationStockBalances)
          .where(
            and(
              eq(locationStockBalances.branchId, f.branchId),
              eq(locationStockBalances.itemId, f.itemId),
            ),
          ),
      ).toHaveLength(0);
      captured.release(result.stockToken);
      await release.reached;
    },
    { isolationLevel: "read committed" },
  );
  const token = await captured.reached;
  const writer = ctx.secondDb.transaction(async (tx) => {
    writerPid.release(await pid(tx));
    await move(tx, f, "in");
  });
  try {
    await waitForLock(await writerPid.reached);
  } finally {
    release.release();
  }
  await Promise.all([capture, writer]);
  const [snapshot] = await ctx.db
    .select()
    .from(snapshots)
    .where(eq(snapshots.token, token));
  expect(snapshot.cutoffSequence).toBe(0n);
  expect(snapshot.stockSnapshot.lots).toEqual([]);
  expect(snapshot.stockSnapshot.locationBalance).toBeNull();
  expect((await current(f)).get(f.entry.id)!.cutoffSequence).toBeGreaterThan(
    0n,
  );
});

it("uses the scope cutoff when different items commit their allocated sequences out of order", async () => {
  const earlier = await setup(),
    later = await setup(),
    inserted = barrier(),
    release = barrier();
  await refreshCountScope(ctx.db, earlier.actor, {
    requestId: uid(),
    sessionId: earlier.sessionId,
    expectedRevision: 1,
    expectedManifestRevision: 1,
  });
  let lowerSequence = 0n;
  const first = ctx.db.transaction(async (tx) => {
    await move(tx, earlier, "in");
    lowerSequence = BigInt(
      String(
        (
          await tx.execute(
            sql`select max(sequence)::text as cutoff from stock_movements where branch_id=${earlier.branchId}::uuid and item_id=${earlier.itemId}::uuid and location_id=${earlier.locationId}::uuid`,
          )
        ).rows[0].cutoff,
      ),
    );
    inserted.release();
    await release.reached;
  });
  await inserted.reached;
  let high: CountSnapshot;
  try {
    await ctx.secondDb.transaction((tx) => move(tx, later, "in"));
    high = await issue(later);
    expect(high.cutoffSequence).toBeGreaterThan(lowerSequence);
  } finally {
    release.release();
  }
  await first;
  const low = await issue(earlier);
  expect(low.cutoffSequence).toBe(lowerSequence);
  expect(low.cutoffSequence).toBeLessThan(high!.cutoffSequence);
});

it("detects net-zero movements from the ledger cutoff even with equal final quantities and revisions", async () => {
  const f = await setup(),
    snapshot = await issue(f);
  await ctx.secondDb.transaction(async (tx) => {
    await move(tx, f, "out");
    await move(tx, f, "in");
    // Model a writer whose final versions match: the ledger is independently
    // required to reject this ABA, even if a revision check alone would pass.
    await tx
      .update(lotLocationBalances)
      .set({ revision: snapshot.stockSnapshot.lots[0].locationRevision })
      .where(
        and(
          eq(lotLocationBalances.lotId, f.lotId),
          eq(lotLocationBalances.locationId, f.locationId),
        ),
      );
  });
  const state = (await current(f)).get(f.entry.id)!;
  expect(state.stockSnapshot.lots).toEqual(snapshot.stockSnapshot.lots);
  expect(state.stockSnapshot.locationBalance).toEqual(
    snapshot.stockSnapshot.locationBalance,
  );
  expect(state.cutoffSequence).toBeGreaterThan(snapshot.cutoffSequence);
  expect(countSnapshotMatches(snapshot, state)).toBe(false);
});

it("retains settled reservation allocations so reserve-release ABA invalidates an unchanged balance", async () => {
  const f = await setup(),
    snapshot = await issue(f),
    reserved = barrier(),
    release = barrier(),
    capturePid = barrier<number>();
  const writer = ctx.secondDb.transaction(async (tx) => {
    const origin = await operationDocument(tx, f.scope);
    const booked = await reserveStock(tx, f.scope, {
      ...origin,
      demands: [
        { itemId: f.itemId, locationId: f.locationId, quantity: "2.000000" },
      ],
    });
    await settleReservation(tx, f.scope, {
      operationId: origin.operationId,
      reservationId: booked.reservationId,
      consume: [],
      release: booked.allocations,
    });
    reserved.release();
    await release.reached;
  });
  await reserved.reached;
  const capture = ctx.db.transaction(
    async (tx) => {
      capturePid.release(await pid(tx));
      return startCountEntry(tx, f.scope, f.entry.id);
    },
    { isolationLevel: "read committed" },
  );
  try {
    await waitForLock(await capturePid.reached);
  } finally {
    release.release();
  }
  await Promise.all([writer, capture]);
  const state = (await current(f)).get(f.entry.id)!;
  expect(state.cutoffSequence).toBe(snapshot.cutoffSequence);
  expect(state.stockSnapshot.lots).toEqual(snapshot.stockSnapshot.lots);
  expect(state.stockSnapshot.reservations).toMatchObject([
    {
      state: "settled",
      allocated: "2.000000",
      consumed: "0.000000",
      released: "2.000000",
    },
  ]);
  expect(countSnapshotMatches(snapshot, state)).toBe(false);
});

it("detects local block-unblock and global recall-release separately", async () => {
  const f = await setup(),
    original = await issue(f);
  const localRevision = original.stockSnapshot.lots[0].locationRevision;
  for (const [blocked, revision] of [
    [true, localRevision],
    [false, localRevision + 1],
  ] as const)
    await adjustAt(
      ctx.secondDb,
      f.actor,
      {
        requestId: uid(),
        kind: "block",
        locationId: f.locationId,
        lotId: f.lotId,
        revision,
        blocked,
        reason: "Bloqueo local de prueba",
      },
      new Date(),
    );
  const afterLocal = await issue(f);
  expect(afterLocal.stockSnapshot.lots[0]).toMatchObject({
    lotRevision: original.stockSnapshot.lots[0].lotRevision,
    lotBlocked: false,
    locationBlocked: false,
    locationRevision: localRevision + 2,
  });
  expect(
    countSnapshotMatches(original, (await current(f)).get(f.entry.id)!),
  ).toBe(false);
  await ctx.secondDb.transaction(async (tx) => {
    // Global recall uses this same common item lock before its global lot lock.
    await tx.select().from(items).where(eq(items.id, f.itemId)).for("update");
    await tx
      .update(inventoryLots)
      .set({ blocked: true, revision: 2 })
      .where(eq(inventoryLots.id, f.lotId));
    await tx
      .update(inventoryLots)
      .set({ blocked: false, revision: 3 })
      .where(eq(inventoryLots.id, f.lotId));
  });
  const state = (await current(f)).get(f.entry.id)!;
  expect(state.stockSnapshot.lots[0]).toMatchObject({
    lotRevision: 3,
    lotBlocked: false,
    locationRevision: localRevision + 2,
    locationBlocked: false,
  });
  expect(countSnapshotMatches(afterLocal, state)).toBe(false);
});

it("captures both transfer locations under one ordered stock lock with their own cutoffs", async () => {
  const f = await setup("10.000000", true),
    origin = await issue(f),
    destination = await issue(f, f.destinationEntry!.id);
  const inserted = barrier(),
    release = barrier(),
    capturePid = barrier<number>();
  const transfer = ctx.secondDb.transaction(async (tx) => {
    const operationId = uid(),
      transferId = uid(),
      documentId = uid();
    await tx.insert(stockOperations).values({
      id: operationId,
      requestId: uid(),
      branchId: f.branchId,
      actorId: admin.id,
      action: "transfer",
      fingerprint: uid(),
    });
    await tx.insert(stockTransfers).values({
      id: transferId,
      originBranchId: f.branchId,
      destinationBranchId: f.branchId,
      originLocationId: f.locationId,
      destinationLocationId: f.secondLocationId,
      reason: "Traslado interno",
    });
    await tx.insert(stockDocuments).values({
      id: documentId,
      branchId: f.branchId,
      kind: "transfer",
      transferId,
    });
    await postMovement(tx, f.scope, {
      operationId,
      documentId,
      action: "transfer",
      reason: "Traslado interno",
      legs: [
        {
          itemId: f.itemId,
          lotId: f.lotId,
          locationId: f.locationId,
          direction: "out",
          quantity: "3.000000",
          incomingValue: null,
        },
        {
          itemId: f.itemId,
          lotId: f.lotId,
          locationId: f.secondLocationId,
          direction: "in",
          quantity: "3.000000",
          incomingValue: null,
        },
      ],
    });
    inserted.release();
    await release.reached;
  });
  await inserted.reached;
  const capture = ctx.db.transaction(
    async (tx) => {
      capturePid.release(await pid(tx));
      const locked = await lockCountCapture(tx, f.scope, f.sessionId);
      return readCountStockStates(
        tx,
        f.scope,
        locked.entries.filter((row) => row.itemId === f.itemId),
        locked.entries,
      );
    },
    { isolationLevel: "read committed" },
  );
  try {
    await waitForLock(await capturePid.reached);
  } finally {
    release.release();
  }
  const [, states] = await Promise.all([transfer, capture]);
  const from = states.get(f.entry.id)!,
    to = states.get(f.destinationEntry!.id)!;
  expect(from.stockSnapshot.lots[0].quantity).toBe("7.000000");
  expect(to.stockSnapshot.lots[0].quantity).toBe("3.000000");
  expect(to.cutoffSequence).toBe(from.cutoffSequence + 1n);
  expect(countSnapshotMatches(origin, from)).toBe(false);
  expect(countSnapshotMatches(destination, to)).toBe(false);
});

it("does not invalidate unchanged physical state when time or another location's valuation changes", async () => {
  const f = await setup("10.000000", true),
    snapshot = await issue(f);
  expect(
    countSnapshotMatches(
      snapshot,
      (await current(f)).get(f.entry.id)!,
      new Date(snapshot.capturedAt.getTime() + 1),
    ),
  ).toBe(true);
  await ctx.secondDb.transaction((tx) =>
    move(tx, f, "in", "2.000000", f.secondLocationId),
  );
  const state = (await current(f)).get(f.entry.id)!;
  expect(state.cutoffSequence).toBe(snapshot.cutoffSequence);
  expect(state.stockSnapshot.valuation!.quantity).toBe("12.000000");
  expect(snapshot.stockSnapshot.valuation!.quantity).toBe("10.000000");
  expect(countSnapshotMatches(snapshot, state)).toBe(true);
});

it("fails closed for repeatable-read snapshots and nonstandard sequence caching", async () => {
  const f = await setup();
  await expect(
    ctx.db.transaction((tx) => startCountEntry(tx, f.scope, f.entry.id), {
      isolationLevel: "repeatable read",
    }),
  ).rejects.toMatchObject({ code: "COUNT_CUTOFF_UNSAFE" });
  await ctx.pool.query("alter sequence stock_movements_sequence_seq cache 2");
  try {
    expect(await readCountCutoffProtocol(ctx.db)).toMatchObject({
      safe: false,
      cache: "2",
      issues: ["sequence_cache"],
    });
    await expect(
      ctx.db.transaction((tx) => assertCountCutoffProtocol(tx), {
        isolationLevel: "read committed",
      }),
    ).rejects.toMatchObject({ code: "COUNT_CUTOFF_UNSAFE" });
  } finally {
    await ctx.pool.query("alter sequence stock_movements_sequence_seq cache 1");
  }
});

it("rechecks assignment after waiting on an in-flight idempotency key before returning the saved token", async () => {
  const f = await setup(),
    managerId = uid(),
    replacementId = uid();
  for (const id of [managerId, replacementId]) {
    await ctx.db
      .insert(user)
      .values({ id, name: "Encargada", email: `${id}@test.invalid` });
    await ctx.db
      .insert(operationalUsers)
      .values({ userId: id, role: "manager" });
    await ctx.db
      .insert(branchMemberships)
      .values({ userId: id, branchId: f.branchId, role: "manager" });
  }
  const assigned = await assignCountSession(ctx.db, f.actor, {
    requestId: uid(),
    sessionId: f.sessionId,
    expectedRevision: 1,
    assignedTo: managerId,
    reason: "Responsable de prueba",
  });
  const manager = {
    id: managerId,
    role: "manager" as const,
    branchId: f.branchId,
  };
  const input = {
    requestId: uid(),
    sessionId: f.sessionId,
    entryId: f.entry.id,
    expectedRevision: f.entry.revision,
    expectedSessionRevision: assigned.result.revision,
  };
  await startCountMeasurement(ctx.db, manager, input);
  const [originalOperation] = await ctx.db
    .select()
    .from(stockOperations)
    .where(eq(stockOperations.requestId, input.requestId));
  // Recreate the known real result as an in-flight claim, so the request waits
  // only on the unique key and the handoff can commit while it is waiting.
  await ctx.db
    .delete(stockOperations)
    .where(eq(stockOperations.id, originalOperation.id));
  const claimed = barrier(),
    release = barrier();
  const competing = ctx.db.transaction(async (tx) => {
    await tx.insert(stockOperations).values(originalOperation);
    claimed.release();
    await release.reached;
  });
  await claimed.reached;
  const waitingPid = barrier<number>();
  const waitingDb = Object.create(ctx.secondDb) as AppDb;
  waitingDb.transaction = (async (run, config) =>
    ctx.secondDb.transaction(async (tx) => {
      waitingPid.release(await pid(tx));
      return run(tx);
    }, config)) as AppDb["transaction"];
  const retry = startCountMeasurement(waitingDb, manager, input).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  try {
    await waitForLock(await waitingPid.reached);
    await assignCountSession(ctx.db, f.actor, {
      requestId: uid(),
      sessionId: f.sessionId,
      expectedRevision: assigned.result.revision,
      assignedTo: replacementId,
      reason: "Relevo mientras espera la clave",
    });
  } finally {
    release.release();
  }
  await competing;
  expect(await retry).toMatchObject({ error: { status: 403 } });
  expect(
    await ctx.db
      .select()
      .from(snapshots)
      .where(eq(snapshots.entryId, f.entry.id)),
  ).toHaveLength(1);
});

it("rolls back token evidence after a real deadlock and creates exactly one snapshot on retry", async () => {
  const f = await setup(),
    countReady = barrier(),
    otherReady = barrier();
  const input = {
    requestId: uid(),
    sessionId: f.sessionId,
    entryId: f.entry.id,
    expectedRevision: 1,
    expectedSessionRevision: 1,
  };
  const lockName = `count-test-deadlock:${uid()}`;
  const failingDb = Object.create(ctx.db) as AppDb;
  failingDb.transaction = (async (run, config) =>
    ctx.db.transaction(async (tx) => {
      await tx.execute(sql`set local deadlock_timeout='50ms'`);
      const result = await run(tx);
      countReady.release();
      await otherReady.reached;
      // Test-only cycle after the real command has written its snapshot/result.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${lockName},0))`,
      );
      return result;
    }, config)) as AppDb["transaction"];
  const first = startCountMeasurement(failingDb, f.actor, input).then(
    (result) => ({ result }),
    (error: unknown) => ({ error }),
  );
  const other = ctx.secondDb.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${lockName},0))`,
    );
    otherReady.release();
    await countReady.reached;
    await tx.select().from(items).where(eq(items.id, f.itemId)).for("update");
  });
  const failed = await first;
  await other;
  expect(failed).toHaveProperty("error");
  let cause: unknown = "error" in failed ? failed.error : undefined;
  while (cause && typeof cause === "object" && "cause" in cause)
    cause = cause.cause;
  expect(cause).toMatchObject({ code: "40P01" });
  expect(
    await ctx.db
      .select()
      .from(snapshots)
      .where(eq(snapshots.entryId, f.entry.id)),
  ).toHaveLength(0);
  expect(
    await ctx.db
      .select()
      .from(stockOperations)
      .where(eq(stockOperations.requestId, input.requestId)),
  ).toHaveLength(0);
  const retry = await startCountMeasurement(ctx.db, f.actor, input);
  expect(retry.replayed).toBe(false);
  expect((await startCountMeasurement(ctx.db, f.actor, input)).replayed).toBe(
    true,
  );
  expect(
    await ctx.db
      .select()
      .from(snapshots)
      .where(eq(snapshots.entryId, f.entry.id)),
  ).toHaveLength(1);
});

it("reads every settled historical allocation through the scoped query without a 100-row limit", async () => {
  const f = await setup(),
    count = 151;
  await ctx.secondDb.transaction(async (tx) => {
    const origins = [];
    for (let i = 0; i < count; i++)
      origins.push(await operationDocument(tx, f.scope));
    const reserved = await reserveStockBatch(
      tx,
      f.scope,
      origins[0].operationId,
      origins.map((origin) => ({
        documentId: origin.documentId,
        demands: [
          { itemId: f.itemId, locationId: f.locationId, quantity: "0.010000" },
        ],
      })),
    );
    for (const reservation of reserved)
      await settleReservation(tx, f.scope, {
        reservationId: reservation.reservationId,
        operationId: origins[0].operationId,
        consume: [],
        release: [
          {
            itemId: f.itemId,
            lotId: f.lotId,
            locationId: f.locationId,
            quantity: "0.010000",
          },
        ],
      });
  });
  const snapshot = await issue(f);
  expect(snapshot.stockSnapshot.reservations).toHaveLength(count);
  expect(
    snapshot.stockSnapshot.reservations.every(
      (row) => row.state === "settled" && row.released === "0.010000",
    ),
  ).toBe(true);
  const plan = await ctx.pool.query(
    "explain (analyze,buffers,format json) select a.id,a.reservation_id,a.lot_id,r.state,a.allocated,a.consumed,a.released from reservation_allocations a join stock_reservations r on r.id=a.reservation_id and r.branch_id=a.branch_id where a.branch_id=$1 and a.item_id=$2 and a.location_id=$3 order by a.id",
    [f.branchId, f.itemId, f.locationId],
  );
  const measured = plan.rows[0]["QUERY PLAN"][0];
  expect(measured.Plan["Actual Rows"]).toBe(count);
  type PlanNode = { "Index Name"?: string; Plans?: PlanNode[] };
  const nodes: PlanNode[] = [measured.Plan];
  const usedIndexes: string[] = [];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node["Index Name"]) usedIndexes.push(node["Index Name"]);
    nodes.push(...(node.Plans ?? []));
  }
  // Emit bounded measured evidence for the report, never an optimization that
  // drops settled rows. Planner may prefer a scan in this tiny disposable DB.
  console.info(
    `Count reservation history: ${count} rows; PostgreSQL execution ${measured["Execution Time"]} ms; indexes: ${usedIndexes.join(", ") || "planner selected scan"}.`,
  );
});

for (const surface of ["capture", "index"] as const)
  it(`keeps ${surface} authorization stable until its neutral DTO transaction finishes during handoff`, async () => {
    const f = await setup(),
      managerId = uid(),
      replacementId = uid();
    for (const id of [managerId, replacementId]) {
      await ctx.db.insert(user).values({
        id,
        name: "Encargada de lectura",
        email: `${id}@test.invalid`,
      });
      await ctx.db
        .insert(operationalUsers)
        .values({ userId: id, role: "manager" });
      await ctx.db
        .insert(branchMemberships)
        .values({ userId: id, branchId: f.branchId, role: "manager" });
    }
    const assigned = await assignCountSession(ctx.db, f.actor, {
      requestId: uid(),
      sessionId: f.sessionId,
      expectedRevision: 1,
      assignedTo: managerId,
      reason: "Responsable antes de leer",
    });
    const manager = {
      id: managerId,
      role: "manager" as const,
      branchId: f.branchId,
    };
    const readDone = barrier(),
      release = barrier();
    const readingDb = Object.create(ctx.db) as AppDb;
    readingDb.transaction = (async (run, config) =>
      ctx.db.transaction(async (tx) => {
        const result = await run(tx);
        readDone.release();
        await release.reached;
        return result;
      }, config)) as AppDb["transaction"];
    const reading =
      surface === "capture"
        ? getCountCapture(readingDb, manager, f.sessionId)
        : getCountCaptureIndex(readingDb, manager);
    await readDone.reached;
    const handoffPid = barrier<number>();
    const assigningDb = Object.create(ctx.secondDb) as AppDb;
    assigningDb.transaction = (async (run, config) =>
      ctx.secondDb.transaction(async (tx) => {
        handoffPid.release(await pid(tx));
        return run(tx);
      }, config)) as AppDb["transaction"];
    const handoff = assignCountSession(assigningDb, f.actor, {
      requestId: uid(),
      sessionId: f.sessionId,
      expectedRevision: assigned.result.revision,
      assignedTo: replacementId,
      reason: "Relevo durante lectura",
    });
    try {
      await waitForLock(await handoffPid.reached);
    } finally {
      release.release();
    }
    await Promise.all([reading, handoff]);
    await expect(
      getCountCapture(ctx.db, manager, f.sessionId),
    ).rejects.toMatchObject({ status: 403 });
    expect((await getCountCaptureIndex(ctx.db, manager)).current).toBeNull();
  });

it("locks an indexed history by session ID before a review writer needs a later session", async () => {
  const f = await setup();
  const [base] = await ctx.db
    .select()
    .from(sessions)
    .where(eq(sessions.id, f.sessionId));
  const firstId = `00000000-0000-4000-8000-${uid().slice(-12)}`;
  const lastId = `ffffffff-ffff-4fff-8fff-${uid().slice(-12)}`;
  await ctx.db.insert(sessions).values(
    [firstId, lastId].map((id, n) => ({
      id,
      branchId: f.branchId,
      openingDate: base.openingDate,
      kind: "recount" as const,
      openingSessionId: base.id,
      settingsRevision: base.settingsRevision,
      policySnapshot: base.policySnapshot,
      assignedTo: admin.id,
      createdBy: admin.id,
      createdAt: new Date(Date.now() + (n + 1) * 1000),
    })),
  );
  const firstLocked = barrier(),
    continueWriter = barrier();
  const writer = ctx.secondDb
    .transaction(async (tx) => {
      await tx
        .select()
        .from(sessions)
        .where(eq(sessions.id, firstId))
        .for("update");
      firstLocked.release();
      await continueWriter.reached;
      // The count read must be waiting at firstId without retaining lastId. NOWAIT
      // exposes a reversed order immediately instead of hanging in a deadlock.
      await tx.execute(
        sql`select id from inventory_count_sessions where id=${lastId}::uuid for update nowait`,
      );
    })
    .then(
      () => ({ ordered: true }),
      () => ({ ordered: false }),
    );
  await firstLocked.reached;
  const readPid = barrier<number>();
  const readingDb = Object.create(ctx.db) as AppDb;
  readingDb.transaction = (async (run, config) =>
    ctx.db.transaction(async (tx) => {
      readPid.release(await pid(tx));
      return run(tx);
    }, config)) as AppDb["transaction"];
  const read = getCountCaptureIndex(readingDb, f.actor);
  try {
    await waitForLock(await readPid.reached);
  } finally {
    continueWriter.release();
  }
  const [outcome, index] = await Promise.all([writer, read]);
  expect(outcome).toEqual({ ordered: true });
  expect(index.pendingRecounts.map((row) => row.sessionId)).toEqual([
    lastId,
    firstId,
  ]);
});
