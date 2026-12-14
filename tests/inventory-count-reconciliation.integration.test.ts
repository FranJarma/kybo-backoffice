import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { AppDb } from "../src/db/client";
import type { Tx } from "../src/db/types";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  prepareReviewFixture,
  captureReviewCount,
  reviewLots,
  writeReviewWaste,
  reviewFrontier,
  type ReviewTestDatabase,
} from "./helpers/inventory-count-review";
import {
  getCountReconciliationPreview,
  reconcileCountObservation,
} from "../src/modules/inventory-counts/reconciliation";
import {
  recordCountReview,
  requestCountCorrection,
  createRecountSession,
  amendCountTranscription,
} from "../src/modules/inventory-counts/review-commands";
import { getCountReview } from "../src/modules/inventory-counts/review-queries";
import {
  reserveStock,
  settleReservation,
} from "../src/modules/inventory/reservations";
import { postMovement } from "../src/modules/inventory/ledger";
import { createInventoryCountPostgresContext } from "./helpers/inventory-count-postgres";
import {
  operationalUsers,
  stockOperations,
  stockMovements,
  stockAdjustments,
  stockDocuments,
  inventoryValuations,
  inventoryCountReconciliations as reconciliations,
  inventoryCountReconciliationLots as reconciliationLots,
  inventoryCountReviewEvents as events,
} from "../src/db/schema";

vi.mock("server-only", () => ({}));
let c: ReviewTestDatabase;
let pg:
  Awaited<ReturnType<typeof createInventoryCountPostgresContext>> | undefined;
beforeAll(async () => {
  c = await createDataModelTestContext();
  if (process.env.KYBO_TEST_DATABASE_URL)
    pg = await createInventoryCountPostgresContext();
  vi.useFakeTimers({ toFake: ["Date"] });
}, 60000);
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
});
afterAll(async () => {
  vi.useRealTimers();
  await c?.close();
  await pg?.close();
});

it("keeps -5 as historical loss after reconciliation and starts the next interval from65 for a new -3", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Referencia inicial verificada",
  });
  await writeReviewWaste(f, "30");
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "65");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, b.observation.id)),
    requestId: uid(),
    sessionId: b.sessionId,
    observationId: b.observation.id,
    expectedRevision: 1,
    status: "unresolved",
    reason: "La declaración física es válida; investigar el faltante",
  });
  const original = (await getCountReview(c.db, f.admin, b.sessionId))
    .comparisons[0];
  expect(original).toMatchObject({
    periodDifference: "-5.000000",
    bookAdjustmentNeeded: "-5.000000",
  });
  const preview = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: b.sessionId,
    observationId: b.observation.id,
  });
  expect(preview).toMatchObject({
    status: "ready",
    canReconcile: true,
    bookQuantity: "70.000000",
    adjustmentNeeded: "-5.000000",
  });
  const lot = preview.lots[0];
  const input = {
    requestId: uid(),
    sessionId: b.sessionId,
    observationId: b.observation.id,
    expectedRevision: preview.expectedRevision,
    expectedReviewSequence: preview.reviewSequence,
    reason: "Nota privada: investigación abierta por diferencia de5",
    lots: [
      {
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "65",
      },
    ],
  };
  await expect(
    reconcileCountObservation(c.db, f.manager, input),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    getCountReconciliationPreview(c.db, f.manager, {
      sessionId: b.sessionId,
      observationId: b.observation.id,
    }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  const applied = await reconcileCountObservation(c.db, f.admin, input);
  expect(applied.result).toMatchObject({
    status: "reconciled",
    quantity: "-5.000000",
  });
  expect((await reviewLots(f))[0].balance.quantity).toBe("65.000000");
  const replay = await reconcileCountObservation(c.db, f.admin, input);
  expect(replay.replayed).toBe(true);
  expect(replay.result).toEqual(applied.result);
  await expect(
    reconcileCountObservation(c.db, f.admin, { ...input, requestId: uid() }),
  ).rejects.toMatchObject({ code: "COUNT_ALREADY_RECONCILED" });
  const links = await c.db
    .select()
    .from(reconciliations)
    .where(eq(reconciliations.branchId, f.branchId));
  expect(links).toHaveLength(1);
  const corrections = await c.db
    .select()
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.branchId, f.branchId),
        eq(stockMovements.action, "count"),
      ),
    );
  expect(corrections).toHaveLength(1);
  expect(corrections[0].reason).not.toContain("investigación");
  expect(corrections[0].reason).not.toContain("diferencia");
  const published = await getCountReview(c.db, f.admin, b.sessionId);
  expect(original).toMatchObject(
    published.history.find(
      (row) => row.comparisonId === original.comparisonId,
    )!,
  );
  expect(published.comparisons[0].investigationState).toBe("unresolved");
  await writeReviewWaste(f, "20");
  vi.setSystemTime(new Date("2026-12-16T09:00:00Z"));
  const d = await captureReviewCount(f, "42");
  expect(
    (await getCountReview(c.db, f.admin, d.sessionId)).comparisons[0],
  ).toMatchObject({
    expectedFromPreviousObservation: "45.000000",
    periodDifference: "-3.000000",
    bookAdjustmentNeeded: "-3.000000",
  });
  await c.db
    .update(operationalUsers)
    .set({ role: "manager" })
    .where(eq(operationalUsers.userId, f.admin.id));
  await expect(
    reconcileCountObservation(c.db, f.admin, input),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("rolls back the first lot and every document when the second lot posting fails", async () => {
  const f = await prepareReviewFixture(c, ["50", "50"]);
  const a = await captureReviewCount(f, "90");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  const before = await reviewLots(f);
  const beforeMovements = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId));
  const second = p.lots[1].lotId;
  await c.client.exec(
    `CREATE FUNCTION task4_reject_second_lot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.lot_id='${second}'::uuid AND NEW.action='count' THEN RAISE EXCEPTION 'Injected second lot failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER task4_reject_second_lot BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION task4_reject_second_lot();`,
  );
  try {
    await expect(
      reconcileCountObservation(c.db, f.admin, {
        requestId: uid(),
        sessionId: a.sessionId,
        observationId: a.observation.id,
        expectedRevision: p.expectedRevision,
        expectedReviewSequence: p.reviewSequence,
        reason: "Conciliación atómica de dos lotes",
        lots: p.lots.map((lot) => ({
          lotId: lot.lotId,
          revision: lot.revision,
          lotRevision: lot.lotRevision,
          countedQuantity: "45",
        })),
      }),
    ).rejects.toMatchObject({
      cause: { message: "Injected second lot failure" },
    });
  } finally {
    await c.client.exec(
      "DROP TRIGGER task4_reject_second_lot ON stock_movements; DROP FUNCTION task4_reject_second_lot();",
    );
  }
  expect(await reviewLots(f)).toEqual(before);
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId)),
  ).toEqual(beforeMovements);
  expect(
    await c.db
      .select()
      .from(reconciliations)
      .where(eq(reconciliations.branchId, f.branchId)),
  ).toHaveLength(0);
  expect(
    await c.db
      .select()
      .from(stockAdjustments)
      .where(eq(stockAdjustments.branchId, f.branchId)),
  ).toHaveLength(0);
  expect(
    await c.db
      .select()
      .from(events)
      .where(
        and(eq(events.branchId, f.branchId), eq(events.kind, "reconciled")),
      ),
  ).toHaveLength(0);
});

it("preserves reservations and unknown valuation instead of freeing stock to make an adjustment fit", async () => {
  const f = await prepareReviewFixture(c, ["10"], null);
  await c.db.transaction(async (tx) => {
    const [operation] = await tx
      .insert(stockOperations)
      .values({
        requestId: uid(),
        branchId: f.branchId,
        actorId: f.admin.id,
        action: "fixture-reservation",
        fingerprint: uid(),
      })
      .returning();
    const [adjustment] = await tx
      .insert(stockAdjustments)
      .values({
        branchId: f.branchId,
        actorId: f.admin.id,
        kind: "count",
        reason: "Documento ficticio de reserva",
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
    await reserveStock(
      tx,
      {
        actorId: f.admin.id,
        branchId: f.branchId,
        role: "admin",
        accountKind: "personal",
        timeZone: "UTC",
      },
      {
        operationId: operation.id,
        documentId: document.id,
        demands: [
          { itemId: f.itemId, locationId: f.locationId, quantity: "8.000000" },
        ],
      },
    );
  });
  const a = await captureReviewCount(f, "7");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  const lot = p.lots[0];
  const input = {
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: p.expectedRevision,
    expectedReviewSequence: p.reviewSequence,
    reason: "No puede consumir cantidades reservadas",
    lots: [
      {
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "7",
      },
    ],
  };
  await expect(
    reconcileCountObservation(c.db, f.admin, input),
  ).rejects.toMatchObject({ code: "COUNT_RESERVED_STOCK" });
  expect((await reviewLots(f))[0].balance).toMatchObject({
    quantity: "10.000000",
    reserved: "8.000000",
  });
  const [value] = await c.db
    .select()
    .from(inventoryValuations)
    .where(
      and(
        eq(inventoryValuations.branchId, f.branchId),
        eq(inventoryValuations.itemId, f.itemId),
      ),
    );
  expect(value.value).toBeNull();
});

it("rejects a stale snapshot after movement and an expired historical day", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "98");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  await writeReviewWaste(f, "1");
  const input = {
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: p.expectedRevision,
    expectedReviewSequence: p.reviewSequence,
    reason: "Esta cifra ya no es vigente",
    lots: [
      {
        lotId: p.lots[0].lotId,
        revision: p.lots[0].revision,
        lotRevision: p.lots[0].lotRevision,
        countedQuantity: "98",
      },
    ],
  };
  await expect(
    reconcileCountObservation(c.db, f.admin, input),
  ).rejects.toMatchObject({ code: "COUNT_RECONCILIATION_STALE" });
  expect((await reviewLots(f))[0].balance.quantity).toBe("99.000000");
  expect(
    (
      await getCountReconciliationPreview(c.db, f.admin, {
        sessionId: a.sessionId,
        observationId: a.observation.id,
      })
    ).status,
  ).toBe("stale");
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "99");
  const current = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: b.sessionId,
    observationId: b.observation.id,
  });
  expect(current.status).toBe("no_adjustment");
  expect(
    (
      await getCountReconciliationPreview(c.db, f.admin, {
        sessionId: a.sessionId,
        observationId: a.observation.id,
      })
    ).canReconcile,
  ).toBe(false);
});

it("does not apply a physical observation superseded by another count even without an intervening movement", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "98");
  const created = await createRecountSession(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    entryIds: [a.observation.entryId],
    expectedRevision: a.revision,
    assignedTo: f.second.id,
    reason: "Segunda medición física del mismo día",
  });
  vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
  const b = await captureReviewCount(
    f,
    "99",
    created.result.sessionId,
    f.second,
  );
  expect(b.observation.cutoffSequence).toBe(a.observation.cutoffSequence);
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "unresolved",
    reason: "Conservar la declaración previa como evidencia",
  });
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  expect(p.status).toBe("stale");
  await expect(
    reconcileCountObservation(c.db, f.admin, {
      requestId: uid(),
      sessionId: a.sessionId,
      observationId: a.observation.id,
      expectedRevision: 1,
      expectedReviewSequence: p.reviewSequence,
      reason: "No sobrescribir la medición nueva",
      lots: p.lots.map((lot) => ({
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "98",
      })),
    }),
  ).rejects.toMatchObject({ code: "COUNT_RECONCILIATION_STALE" });
});

it("preserves an unreconciled book gap without charging the same physical shortage again the next morning", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Referencia inicial confirmada",
  });
  await writeReviewWaste(f, "30");
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "65");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, b.observation.id)),
    requestId: uid(),
    sessionId: b.sessionId,
    observationId: b.observation.id,
    expectedRevision: 1,
    status: "unresolved",
    reason: "Investigar sin conciliar todavía",
  });
  await writeReviewWaste(f, "20");
  vi.setSystemTime(new Date("2026-12-16T09:00:00Z"));
  const d = await captureReviewCount(f, "42");
  expect(
    (await getCountReview(c.db, f.admin, d.sessionId)).comparisons[0],
  ).toMatchObject({
    expectedFromPreviousObservation: "45.000000",
    periodDifference: "-3.000000",
    bookAdjustmentNeeded: "-8.000000",
  });
  expect(
    (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0]
      .periodDifference,
  ).toBe("-5.000000");
});

it("rejects reservation-release changes after measurement even when the balance and lot revisions return unchanged", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "98");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  const before = await reviewLots(f);
  await c.db.transaction(async (tx) => {
    const scope = {
      actorId: f.admin.id,
      branchId: f.branchId,
      role: "admin" as const,
      accountKind: "personal" as const,
      timeZone: "UTC",
    };
    const [operation] = await tx
      .insert(stockOperations)
      .values({
        requestId: uid(),
        branchId: f.branchId,
        actorId: f.admin.id,
        action: "fixture-reservation-cycle",
        fingerprint: uid(),
      })
      .returning();
    const [adjustment] = await tx
      .insert(stockAdjustments)
      .values({
        branchId: f.branchId,
        actorId: f.admin.id,
        kind: "count",
        reason: "Reserva temporal documentada de prueba",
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
    const booked = await reserveStock(tx, scope, {
      operationId: operation.id,
      documentId: document.id,
      demands: [
        { itemId: f.itemId, locationId: f.locationId, quantity: "2.000000" },
      ],
    });
    await settleReservation(tx, scope, {
      operationId: operation.id,
      reservationId: booked.reservationId,
      consume: [],
      release: booked.allocations,
    });
  });
  expect(await reviewLots(f)).toEqual(before);
  await expect(
    reconcileCountObservation(c.db, f.admin, {
      requestId: uid(),
      sessionId: a.sessionId,
      observationId: a.observation.id,
      expectedRevision: 1,
      expectedReviewSequence: p.reviewSequence,
      reason: "No aplicar después de una reserva",
      lots: p.lots.map((lot) => ({
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "98",
      })),
    }),
  ).rejects.toMatchObject({ code: "COUNT_RECONCILIATION_STALE" });
});

function barrier<T = void>() {
  let release!: (value: T) => void;
  const reached = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { reached, release };
}
async function waitForNativeLock(backend: number) {
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    const state = await pg!.pool.query(
      "select wait_event_type from pg_stat_activity where pid=$1",
      [backend],
    );
    if (state.rows[0]?.wait_event_type === "Lock") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(
    "Reconciliation never waited for the competing PostgreSQL writer",
  );
}
it.skipIf(!process.env.KYBO_TEST_DATABASE_URL)(
  "PostgreSQL: rechecks a pending physical writer after waiting and rolls back the stale adjustment",
  async () => {
    const f = await prepareReviewFixture(pg!);
    const a = await captureReviewCount(f, "98");
    const p = await getCountReconciliationPreview(pg!.db, f.admin, {
      sessionId: a.sessionId,
      observationId: a.observation.id,
    });
    const ready = barrier(),
      release = barrier(),
      waitingPid = barrier<number>();
    const writer = pg!.db.transaction(async (tx) => {
      const [operation] = await tx
        .insert(stockOperations)
        .values({
          requestId: uid(),
          branchId: f.branchId,
          actorId: f.admin.id,
          action: "fixture-writer",
          fingerprint: uid(),
        })
        .returning();
      const [adjustment] = await tx
        .insert(stockAdjustments)
        .values({
          branchId: f.branchId,
          actorId: f.admin.id,
          kind: "waste",
          reason: "Salida documentada concurrente",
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
      await postMovement(
        tx,
        {
          actorId: f.admin.id,
          branchId: f.branchId,
          role: "admin",
          accountKind: "personal",
          timeZone: "UTC",
        },
        {
          operationId: operation.id,
          documentId: document.id,
          action: "waste",
          reason: "Salida concurrente",
          legs: [
            {
              itemId: f.itemId,
              lotId: p.lots[0].lotId,
              locationId: f.locationId,
              quantity: "1.000000",
              direction: "out",
              incomingValue: null,
            },
          ],
        },
      );
      ready.release();
      await release.reached;
    });
    await ready.reached;
    const waitingDb = Object.create(pg!.secondDb) as AppDb;
    waitingDb.transaction = (async (run, config) =>
      pg!.secondDb.transaction(async (tx: Tx) => {
        waitingPid.release(
          Number(
            (await tx.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid,
          ),
        );
        return run(tx);
      }, config)) as AppDb["transaction"];
    const applying = reconcileCountObservation(waitingDb, f.admin, {
      requestId: uid(),
      sessionId: a.sessionId,
      observationId: a.observation.id,
      expectedRevision: 1,
      expectedReviewSequence: p.reviewSequence,
      reason: "Conteo anterior a la salida concurrente",
      lots: p.lots.map((lot) => ({
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "98",
      })),
    }).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    try {
      await waitForNativeLock(await waitingPid.reached);
    } finally {
      release.release();
    }
    await writer;
    expect(await applying).toMatchObject({
      error: { code: "COUNT_RECONCILIATION_STALE" },
    });
    expect((await reviewLots(f))[0].balance.quantity).toBe("99.000000");
    expect(
      await pg!.db
        .select()
        .from(reconciliations)
        .where(eq(reconciliations.branchId, f.branchId)),
    ).toHaveLength(0);
  },
);

it.skipIf(!process.env.KYBO_TEST_DATABASE_URL)(
  "PostgreSQL: two keys competing for one observation create exactly one reconciliation",
  async () => {
    const f = await prepareReviewFixture(pg!);
    const a = await captureReviewCount(f, "98");
    const p = await getCountReconciliationPreview(pg!.db, f.admin, {
      sessionId: a.sessionId,
      observationId: a.observation.id,
    });
    const input = {
      sessionId: a.sessionId,
      observationId: a.observation.id,
      expectedRevision: 1,
      expectedReviewSequence: p.reviewSequence,
      reason: "Conciliación concurrente autorizada",
      lots: p.lots.map((lot) => ({
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "98",
      })),
    };
    const results = await Promise.allSettled([
      reconcileCountObservation(pg!.db, f.admin, {
        ...input,
        requestId: uid(),
      }),
      reconcileCountObservation(pg!.secondDb, f.admin, {
        ...input,
        requestId: uid(),
      }),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: { code: "COUNT_ALREADY_RECONCILED" } });
    expect((await reviewLots(f))[0].balance.quantity).toBe("98.000000");
    expect(
      await pg!.db
        .select()
        .from(reconciliations)
        .where(eq(reconciliations.branchId, f.branchId)),
    ).toHaveLength(1);
  },
);

it("does not let an administrator decision opened before a new correction request supersede the dispute", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "98");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  await requestCountCorrection(c.db, f.manager, {
    requestId: uid(),
    sessionId: a.sessionId,
    expectedRevision: a.revision,
    entryIds: [a.observation.entryId],
    reason: "Necesito corregir mi cifra antes de que se use",
  });
  const stale = {
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: p.expectedRevision,
    expectedReviewSequence: p.reviewSequence,
    reason: "Decisión anterior a la solicitud",
  };
  await expect(
    recordCountReview(c.db, f.admin, { ...stale, status: "resolved" }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  await expect(
    reconcileCountObservation(c.db, f.admin, {
      ...stale,
      lots: [
        {
          lotId: p.lots[0].lotId,
          revision: p.lots[0].revision,
          lotRevision: p.lots[0].lotRevision,
          countedQuantity: "98",
        },
      ],
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  expect(
    (
      await getCountReconciliationPreview(c.db, f.admin, {
        sessionId: a.sessionId,
        observationId: a.observation.id,
      })
    ).status,
  ).toBe("disputed");
  expect((await reviewLots(f))[0].balance.quantity).toBe("100.000000");
});

it("requires explicit excess origin and lot metadata, retaining unknown cost", async () => {
  const f = await prepareReviewFixture(c, ["10"], null);
  const a = await captureReviewCount(f, "12");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  const input = {
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: p.expectedRevision,
    expectedReviewSequence: p.reviewSequence,
    reason: "Se identificó un paquete sin registrar",
    lots: [
      {
        lotId: p.lots[0].lotId,
        revision: p.lots[0].revision,
        lotRevision: p.lots[0].lotRevision,
        countedQuantity: "10",
      },
    ],
  };
  await expect(
    reconcileCountObservation(c.db, f.admin, input),
  ).rejects.toMatchObject({ code: "COUNT_LOT_DISTRIBUTION" });
  const result = await reconcileCountObservation(c.db, f.admin, {
    ...input,
    requestId: uid(),
    excess: {
      quantity: "2",
      receivedOn: "2026-12-01",
      expiresOn: null,
      lotCode: "ENVASE-IDENTIFICADO",
      origin: "Paquete identificado en el remito archivado",
    },
  });
  expect(result.result).toMatchObject({
    status: "reconciled",
    quantity: "2.000000",
  });
  const links = await c.db
    .select()
    .from(reconciliationLots)
    .where(eq(reconciliationLots.branchId, f.branchId));
  expect(links).toHaveLength(1);
  expect(links[0].value).toBeNull();
  const [value] = await c.db
    .select()
    .from(inventoryValuations)
    .where(
      and(
        eq(inventoryValuations.branchId, f.branchId),
        eq(inventoryValuations.itemId, f.itemId),
      ),
    );
  expect(value).toMatchObject({ quantity: "12.000000", value: null });
});

it("rejects mixed opposing lot corrections without guessing a net allocation", async () => {
  const f = await prepareReviewFixture(c, ["50", "50"]);
  const a = await captureReviewCount(f, "99");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  await expect(
    reconcileCountObservation(c.db, f.admin, {
      requestId: uid(),
      sessionId: a.sessionId,
      observationId: a.observation.id,
      expectedRevision: p.expectedRevision,
      expectedReviewSequence: p.reviewSequence,
      reason: "No compensar diferencias entre lotes",
      lots: p.lots.map((lot, index) => ({
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: index === 0 ? "48" : "51",
        origin: "Se verificó la identificación del lote",
      })),
    }),
  ).rejects.toMatchObject({ code: "COUNT_LOT_DISTRIBUTION" });
  expect((await reviewLots(f)).map((row) => row.balance.quantity)).toEqual([
    "50.000000",
    "50.000000",
  ]);
});

it("keeps an unknown shortage value null and prevents an amendment from reconciling the same physical measurement twice", async () => {
  const f = await prepareReviewFixture(c, ["10"], null);
  const a = await captureReviewCount(f, "8");
  const p = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: a.observation.id,
  });
  await reconcileCountObservation(c.db, f.admin, {
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    expectedReviewSequence: p.reviewSequence,
    reason: "Diferencia con costo de origen desconocido",
    lots: p.lots.map((lot) => ({
      lotId: lot.lotId,
      revision: lot.revision,
      lotRevision: lot.lotRevision,
      countedQuantity: "8",
    })),
  });
  const [link] = await c.db
    .select()
    .from(reconciliationLots)
    .where(eq(reconciliationLots.branchId, f.branchId));
  expect(link).toMatchObject({ quantity: "-2.000000", value: null });
  const [valuation] = await c.db
    .select()
    .from(inventoryValuations)
    .where(
      and(
        eq(inventoryValuations.branchId, f.branchId),
        eq(inventoryValuations.itemId, f.itemId),
      ),
    );
  expect(valuation).toMatchObject({ quantity: "8.000000", value: null });
  const amended = await amendCountTranscription(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    input: "7",
    inputUnit: "unit",
    conversionRevision: 1,
    reason: "Transcripción revisada posteriormente",
    evidence: "La planilla original permite leer siete unidades",
  });
  const newPreview = await getCountReconciliationPreview(c.db, f.admin, {
    sessionId: a.sessionId,
    observationId: amended.result.observationId,
  });
  expect(newPreview.status).toBe("already_reconciled");
  await expect(
    reconcileCountObservation(c.db, f.admin, {
      requestId: uid(),
      sessionId: a.sessionId,
      observationId: amended.result.observationId,
      expectedRevision: 2,
      expectedReviewSequence: newPreview.reviewSequence,
      reason: "Debe requerir otra medición física",
      lots: newPreview.lots.map((lot) => ({
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "7",
      })),
    }),
  ).rejects.toMatchObject({ code: "COUNT_ALREADY_RECONCILED" });
  expect((await reviewLots(f))[0].balance.quantity).toBe("8.000000");
});
