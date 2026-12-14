import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  prepareReviewFixture,
  captureReviewCount,
  writeReviewWaste,
  reviewLots,
  reviewFrontier,
  type ReviewFixture,
  type ReviewTestDatabase,
} from "./helpers/inventory-count-review";
import {
  operationalUsers,
  stockMovements,
  stockDocuments,
  stockOperations,
  items,
  branches,
  locations,
  inventoryCountSessions as sessions,
  inventoryCountObservations as observations,
  inventoryCountComparisons as comparisons,
  inventoryCountComparisonMovements as members,
  inventoryCountReviewEvents as events,
  inventoryCountEntries as entries,
  inventoryCountSnapshots as snapshots,
  inventoryCountMovementAttributions as attributions,
} from "../src/db/schema";
import {
  recordCountReview,
  requestCountCorrection,
  amendCountTranscription,
  createRecountSession,
  classifyMovementTiming,
} from "../src/modules/inventory-counts/review-commands";
import {
  getCountReview,
  listCountReviews,
  readCountComparisonEvidence,
} from "../src/modules/inventory-counts/review-queries";
import { getCountCapture } from "../src/modules/inventory-counts/capture-queries";
import {
  startCountMeasurement,
  saveCountDraft,
  saveCountDeclaration,
  submitCountSession,
} from "../src/modules/inventory-counts/commands";
import type { CountCaptureDTO } from "../src/modules/inventory-counts/types";
import type { PersistedCountComparisonEvidence } from "../src/modules/inventory-counts/comparison";

vi.mock("server-only", () => ({}));
let c: ReviewTestDatabase;
beforeAll(async () => {
  c = await createDataModelTestContext();
  vi.useFakeTimers({ toFake: ["Date"] });
}, 60000);
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
});
afterAll(async () => {
  vi.useRealTimers();
  await c?.close();
});

it("keeps review private, records equality without a movement and rejects a demoted replay", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  const input = {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Verificación física de referencia",
  };
  const before = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId));
  await expect(recordCountReview(c.db, f.manager, input)).rejects.toMatchObject(
    { code: "FORBIDDEN" },
  );
  const reviewed = await recordCountReview(c.db, f.admin, input);
  expect(reviewed.result).toMatchObject({
    sessionId: a.sessionId,
    observationId: a.observation.id,
    status: "reviewed",
  });
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId)),
  ).toEqual(before);
  const replay = await recordCountReview(c.db, f.admin, input);
  expect(replay.replayed).toBe(true);
  expect(
    (await getCountReview(c.db, f.admin, a.sessionId)).comparisons[0]
      .investigationState,
  ).toBe("reviewed");
  await c.db
    .update(operationalUsers)
    .set({ role: "manager" })
    .where(eq(operationalUsers.userId, f.admin.id));
  await expect(recordCountReview(c.db, f.admin, input)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});

it("appends transcription corrections at the original cut and rebuilds dependent versions without changing stock", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Referencia revisada",
  });
  await writeReviewWaste(f, "30");
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "65");
  const old = (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0];
  expect(old.periodDifference).toBe("-5.000000");
  const movements = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId));
  const amended = await amendCountTranscription(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    input: "98",
    inputUnit: "unit",
    conversionRevision: 1,
    remainderInput: "",
    note: "Corrección del número transcripto",
    reason: "Se ingresaron dos unidades de más",
    evidence: "Planilla firmada de la misma medición:98 unidades",
  });
  expect(amended.result).toMatchObject({ status: "amended", revision: 2 });
  const lineage = await c.db
    .select()
    .from(observations)
    .where(eq(observations.entryId, a.observation.entryId))
    .orderBy(observations.version);
  expect(lineage).toHaveLength(2);
  expect(lineage[0]).toEqual(a.observation);
  expect(lineage[1]).toMatchObject({
    kind: "transcription_amendment",
    quantity: "98.000000",
    snapshotId: a.observation.snapshotId,
    cutoffSequence: a.observation.cutoffSequence,
    measuredAt: a.observation.measuredAt,
    measuredBy: f.manager.id,
    recordedBy: f.admin.id,
    originalObservationId: a.observation.id,
  });
  const current = await getCountReview(c.db, f.admin, b.sessionId);
  expect(current.comparisons[0].periodDifference).toBe("-3.000000");
  expect(old).toMatchObject(
    current.history.find((row) => row.comparisonId === old.comparisonId)!,
  );
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId)),
  ).toEqual(movements);
});

it("keeps manager correction results neutral and invalidates private dependent coverage until an administrator rereads", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Referencia revisada",
  });
  await writeReviewWaste(f, "30");
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "70");
  const old = (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0];
  expect(old.status).toBe("conclusive");
  const before = await c.db
    .select()
    .from(comparisons)
    .where(eq(comparisons.branchId, f.branchId));
  const input = {
    requestId: uid(),
    sessionId: a.sessionId,
    expectedRevision: a.revision,
    entryIds: [a.observation.entryId],
    reason: "Quiero informar un error en mi declaración",
  };
  await expect(
    requestCountCorrection(c.db, f.second, input),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  const requested = await requestCountCorrection(c.db, f.manager, input);
  expect(requested.result).toEqual({
    sessionId: a.sessionId,
    status: "requested",
  });
  expect(
    await c.db
      .select()
      .from(comparisons)
      .where(eq(comparisons.branchId, f.branchId)),
  ).toEqual(before);
  const [operation] = await c.db
    .select()
    .from(stockOperations)
    .where(eq(stockOperations.id, requested.operationId));
  expect(operation.result).toEqual(requested.result);
  const list = await listCountReviews(c.db, f.admin);
  expect(list.rows.find((row) => row.sessionId === b.sessionId)).toMatchObject({
    conclusiveCount: 0,
    pendingComparisonCount: 1,
  });
  expect(
    await c.db
      .select()
      .from(comparisons)
      .where(eq(comparisons.branchId, f.branchId)),
  ).toEqual(before);
  const changed = await getCountReview(c.db, f.admin, b.sessionId);
  expect(changed.comparisons[0]).toMatchObject({
    status: "provisional",
    coverage: { provisionalBaseline: true },
  });
  expect(old).toMatchObject(
    changed.history.find((row) => row.comparisonId === old.comparisonId)!,
  );
  expect((await getCountCapture(c.db, f.manager, a.sessionId)).status).toBe(
    "submitted",
  );
});

it("creates only requested recount rows with fresh physical cuts and retains the disputed original", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Referencia revisada",
  });
  await writeReviewWaste(f, "10");
  vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
  const created = await createRecountSession(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    entryIds: [a.observation.entryId],
    expectedRevision: a.revision,
    assignedTo: f.second.id,
    reason: "Verificar otra vez este insumo",
  });
  const draft = await getCountCapture(c.db, f.second, created.result.sessionId);
  expect(draft.kind).toBe("recount");
  expect(draft.entries).toHaveLength(1);
  expect(draft.entries[0]).toMatchObject({
    itemId: f.itemId,
    input: null,
    measuredAt: null,
  });
  const b = await captureReviewCount(f, "89", draft.sessionId, f.second);
  expect(b.observation.cutoffSequence).toBeGreaterThan(
    a.observation.cutoffSequence,
  );
  expect(b.observation.snapshotId).not.toBe(a.observation.snapshotId);
  expect(b.observation.previousObservationId).toBe(a.observation.id);
  const [original] = await c.db
    .select()
    .from(observations)
    .where(eq(observations.id, a.observation.id));
  expect(original).toEqual(a.observation);
  const [row] = await c.db
    .select()
    .from(entries)
    .where(eq(entries.id, b.observation.entryId));
  expect(row.originalEntryId).toBe(a.observation.entryId);
  expect(
    (await getCountReview(c.db, f.admin, a.sessionId)).comparisons[0]
      .investigationState,
  ).toBe("disputed");
  expect(
    (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0],
  ).toMatchObject({ status: "provisional", periodDifference: "-1.000000" });
  const [freshSnapshot] = await c.db
    .select()
    .from(snapshots)
    .where(eq(snapshots.id, b.observation.snapshotId));
  expect(freshSnapshot.actorId).toBe(f.second.id);
});

it("versions a late receipt attribution without altering movements or inventing a physical timestamp", async () => {
  const f = await prepareReviewFixture(c, ["90"]);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "La referencia incluye la entrega pendiente de registrar",
  });
  await f.inventory.receive(f.admin, {
    requestId: uid(),
    supplierId: f.supplierId,
    locationId: f.locationId,
    receivedOn: "2026-12-14",
    lines: [{ itemId: f.itemId, quantity: "10", unitPrice: "2" }],
  });
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "100");
  const old = (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0];
  expect(old.periodDifference).toBe("-10.000000");
  const movements = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId))
    .orderBy(stockMovements.sequence);
  const late = movements[movements.length - 1];
  const result = await classifyMovementTiming(c.db, f.admin, {
    ...(await reviewFrontier(f, b.observation.id)),
    requestId: uid(),
    sessionId: b.sessionId,
    movements: [{ movementId: late.id, expectedVersion: 0 }],
    assignment: "covered_by_observation",
    coveredObservationId: a.observation.id,
    reason: "La entrega ya estaba en la primera medición",
    evidence:
      "Remito y planilla firmada identifican las diez unidades incluidas en A",
  });
  expect(result.result.status).toBe("classified");
  const next = await getCountReview(c.db, f.admin, b.sessionId);
  expect(next.comparisons[0]).toMatchObject({
    expectedFromPreviousObservation: "100.000000",
    periodDifference: "0.000000",
  });
  expect(old).toMatchObject(
    next.history.find((row) => row.comparisonId === old.comparisonId)!,
  );
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId))
      .orderBy(stockMovements.sequence),
  ).toEqual(movements);
  const decisions = await c.db
    .select()
    .from(events)
    .where(
      and(
        eq(events.branchId, f.branchId),
        eq(events.kind, "movement_timing_classified"),
      ),
    );
  expect(decisions[0].data).not.toHaveProperty("occurredAt");
});

async function prepareOutOfOrderRecounts() {
  const f = await prepareReviewFixture(c, ["90"]);
  const source = await captureReviewCount(f, "90");
  async function createRecount() {
    const detail = await getCountReview(c.db, f.admin, source.sessionId);
    return (
      await createRecountSession(c.db, f.admin, {
        requestId: uid(),
        sessionId: source.sessionId,
        entryIds: [source.observation.entryId],
        expectedRevision: detail.revision,
        expectedReviewSequence: detail.comparisons[0].reviewSequence,
        assignedTo: f.manager.id,
        reason: "Medición complementaria del mismo ámbito físico",
      })
    ).result.sessionId;
  }
  async function saveMeasurement(sessionId: string) {
    const capture = await getCountCapture(c.db, f.manager, sessionId);
    const entry = capture.entries[0];
    const token = await startCountMeasurement(c.db, f.manager, {
      requestId: uid(),
      sessionId,
      entryId: entry.entryId,
      expectedRevision: entry.revision,
      expectedSessionRevision: capture.revision,
    });
    const saved = await saveCountDraft(c.db, f.manager, {
      requestId: uid(),
      sessionId,
      entryId: entry.entryId,
      expectedRevision: entry.revision,
      expectedSessionRevision: capture.revision,
      stockToken: token.result.stockToken,
      input: "100",
      inputUnit: "unit",
      conversionRevision: 1,
      remainderInput: "",
      note: "Declaración física de prueba",
    });
    if (saved.result.status !== "saved")
      throw new Error("The physical measurement must remain valid.");
    return (
      await saveCountDeclaration(c.db, f.manager, {
        requestId: uid(),
        sessionId,
        expectedRevision: saved.result.capture.revision,
        pendingMovements: false,
        pendingMovementsNote: "",
      })
    ).result;
  }
  async function submitMeasurement(capture: CountCaptureDTO) {
    const submitted = await submitCountSession(c.db, f.manager, {
      requestId: uid(),
      sessionId: capture.sessionId,
      expectedRevision: capture.revision,
      expectedManifestRevision: capture.manifestRevision,
    });
    if (submitted.result.status !== "submitted")
      throw new Error("Submission order must not invalidate unchanged stock.");
    const [observation] = await c.db
      .select()
      .from(observations)
      .where(eq(observations.sessionId, capture.sessionId));
    return {
      sessionId: capture.sessionId,
      observation,
      revision: submitted.result.revision,
    };
  }
  const aSessionId = await createRecount();
  const xSessionId = await createRecount();
  vi.setSystemTime(new Date("2026-12-14T09:01:00Z"));
  const aDraft = await saveMeasurement(aSessionId);
  vi.setSystemTime(new Date("2026-12-14T09:02:00Z"));
  const xDraft = await saveMeasurement(xSessionId);
  vi.setSystemTime(new Date("2026-12-14T09:03:00Z"));
  const x = await submitMeasurement(xDraft);
  vi.setSystemTime(new Date("2026-12-14T09:04:00Z"));
  const a = await submitMeasurement(aDraft);
  expect(a.observation.measuredAt.getTime()).toBeLessThan(
    x.observation.measuredAt.getTime(),
  );
  expect(a.observation.sequence).toBeGreaterThan(x.observation.sequence);
  expect(a.observation.cutoffSequence).toBe(x.observation.cutoffSequence);
  await reviewPublicDeclaration(f, x, "Referencia física posterior revisada");
  vi.setSystemTime(new Date("2026-12-14T09:05:00Z"));
  await f.inventory.receive(f.admin, {
    requestId: uid(),
    supplierId: f.supplierId,
    locationId: f.locationId,
    receivedOn: "2026-12-13",
    lines: [{ itemId: f.itemId, quantity: "10", unitPrice: "2" }],
  });
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "100");
  expect(b.observation.previousObservationId).toBe(x.observation.id);
  const movementRows = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId))
    .orderBy(stockMovements.sequence);
  return { f, a, x, b, movementRows };
}

it("absorbs a late receipt covered by an older physical recount submitted after its newer baseline", async () => {
  const { f, a, x, b, movementRows } = await prepareOutOfOrderRecounts();
  const before = (await getCountReview(c.db, f.admin, b.sessionId))
    .comparisons[0];
  expect(before).toMatchObject({
    expectedFromPreviousObservation: "110.000000",
    periodDifference: "-10.000000",
  });
  const [oldComparison] = await c.db
    .select()
    .from(comparisons)
    .where(eq(comparisons.id, before.comparisonId));
  const oldMembership = await c.db
    .select()
    .from(members)
    .where(eq(members.comparisonId, before.comparisonId));
  const lots = await reviewLots(f);
  const endpoint = await getCountReview(c.db, f.admin, a.sessionId);
  const late = movementRows.at(-1)!;
  const classified = await classifyMovementTiming(c.db, f.admin, {
    requestId: uid(),
    sessionId: b.sessionId,
    expectedReviewSequence: before.reviewSequence,
    endpointReviewSequences: [
      {
        sessionId: a.sessionId,
        expectedReviewSequence: endpoint.reviewSequence,
      },
    ],
    movements: [{ movementId: late.id, expectedVersion: 0 }],
    assignment: "covered_by_observation",
    coveredObservationId: a.observation.id,
    reason: "La entrega ya estaba incluida antes de la referencia física X",
    evidence: "Remito y medición A identifican las diez unidades incluidas",
  });
  expect(classified.result.status).toBe("classified");
  const after = await getCountReview(c.db, f.admin, b.sessionId);
  expect(after.comparisons[0]).toMatchObject({
    baselineObservationId: x.observation.id,
    expectedFromPreviousObservation: "100.000000",
    periodDifference: "0.000000",
    status: "conclusive",
    comparisonVersion: before.comparisonVersion + 1,
    movements: [
      {
        movementId: late.id,
        disposition: "covered_by_observation",
        physicalQuantity: "0.000000",
      },
    ],
  });
  expect(
    after.history.find((row) => row.comparisonId === before.comparisonId)
      ?.coverage,
  ).toEqual(before.coverage);
  expect(
    await c.db
      .select()
      .from(comparisons)
      .where(eq(comparisons.id, oldComparison.id)),
  ).toEqual([oldComparison]);
  expect(
    await c.db
      .select()
      .from(members)
      .where(eq(members.comparisonId, oldComparison.id)),
  ).toEqual(oldMembership);
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId))
      .orderBy(stockMovements.sequence),
  ).toEqual(movementRows);
  expect(await reviewLots(f)).toEqual(lots);
});

it("keeps published policy-1 history readable and refreshes stale analysis once under policy 2", async () => {
  const { f, a, x, b, movementRows } = await prepareOutOfOrderRecounts();
  const late = movementRows.at(-1)!;
  const [entry] = await c.db
    .select()
    .from(entries)
    .where(eq(entries.id, b.observation.entryId));
  const [document] = await c.db
    .select()
    .from(stockDocuments)
    .where(eq(stockDocuments.id, late.documentId));
  // Seed the immutable timing decision and the result published by policy 1.
  // The command's current behavior is exercised separately above.
  const timing = await c.db.transaction(async (tx) => {
    const [operation] = await tx
      .insert(stockOperations)
      .values({
        requestId: uid(),
        branchId: f.branchId,
        actorId: f.admin.id,
        action: "inventory-count-timing",
        fingerprint: uid(),
      })
      .returning();
    const [event] = await tx
      .insert(events)
      .values({
        branchId: f.branchId,
        sessionId: b.sessionId,
        entryId: entry.id,
        observationId: b.observation.id,
        operationId: operation.id,
        kind: "movement_timing_classified",
        actorId: f.admin.id,
        reason: "La entrega ya estaba incluida antes de la referencia física X",
        evidence: "Remito y medición A identifican las diez unidades incluidas",
        data: { movementIds: [late.id], assignment: "covered_by_observation" },
      })
      .returning();
    const [attribution] = await tx
      .insert(attributions)
      .values({
        eventId: event.id,
        movementId: late.id,
        branchId: f.branchId,
        itemId: f.itemId,
        locationId: f.locationId,
        version: 1,
        assignment: "covered_by_observation",
        coveredObservationId: a.observation.id,
      })
      .returning();
    return attribution;
  });
  const legacyLimitations = [
    "covered_observation_does_not_establish_baseline_timing",
    "receipt_predates_baseline",
  ];
  // A frozen supported historical shape, seeded through the real publication
  // constraints. Do not create it with the current calculation or mutate a seal.
  const legacyEvidence: PersistedCountComparisonEvidence = {
    complete: false,
    pendingMovements: false,
    provisionalBaseline: false,
    limitations: legacyLimitations,
    classificationPolicyVersion: 1,
    interval: {
      baselineObservationId: x.observation.id,
      observationId: b.observation.id,
      cutoffStart: x.observation.cutoffSequence.toString(),
      cutoffEnd: b.observation.cutoffSequence.toString(),
      startAt: x.observation.measuredAt.toISOString(),
      endAt: b.observation.measuredAt.toISOString(),
      elapsedDays: 1438 / 1440,
    },
    valuationKnown: true,
    costReference: {
      unitCost: "2.000000",
      method: "weighted_average_at_cutoff",
      asOf: b.observation.measuredAt.toISOString(),
    },
    toleranceReference: {
      absoluteQuantity: "0.000000",
      relativePercent: "0.000000",
      settingsRevision: 1,
    },
    movements: [
      {
        branchId: f.branchId,
        itemId: f.itemId,
        locationId: f.locationId,
        movementId: late.id,
        sequence: late.sequence.toString(),
        operationId: late.operationId,
        documentId: late.documentId,
        documentKind: "receipt",
        action: "receipt",
        quantity: "10.000000",
        reason: late.reason,
        receivedOn: "2026-12-13",
        recordedAt: late.createdAt.toISOString(),
        category: "receipt",
        disposition: "physical",
        physicalQuantity: "10.000000",
        attributionId: timing.id,
        attributionVersion: 1,
        limitations: legacyLimitations,
      },
    ],
    baselinePendingMovementsNote: null,
    pendingMovementsNote: null,
    physicalNetMovement: "10.000000",
    accountingNetMovement: "0.000000",
    documentedWaste: "0.000000",
    documentedInternalUse: "0.000000",
    estimatedPeriodDifferenceValue: "-20.000000",
    estimatedBookAdjustmentValue: "0.000000",
    effectiveTolerance: "0.000000",
    withinTolerance: false,
    evidenceReadAt: new Date().toISOString(),
    subject: {
      entryId: entry.id,
      itemId: f.itemId,
      locationId: f.locationId,
      itemName: entry.itemName,
      locationName: entry.locationName,
      baseUnit: "unit",
    },
    observation: {
      observationId: b.observation.id,
      originalObservationId: b.observation.id,
      observedQuantity: "100.000000",
      measuredAt: b.observation.measuredAt.toISOString(),
      measuredBy: b.observation.measuredBy,
      reviewState: "pending",
    },
    baseline: {
      observationId: x.observation.id,
      originalObservationId: x.observation.id,
      observedQuantity: "100.000000",
      measuredAt: x.observation.measuredAt.toISOString(),
      measuredBy: x.observation.measuredBy,
      reviewState: "reviewed",
    },
    latestReviewEventSequence: (await reviewFrontier(f, b.observation.id))
      .expectedReviewSequence,
    sales: { lines: [], limitations: [] },
    documents: [
      {
        documentId: document.id,
        kind: document.kind,
        receiptId: document.receiptId,
        receivedOn: "2026-12-13",
        saleLineId: null,
        saleId: null,
        productionOrderId: null,
        transferId: null,
        adjustmentId: null,
        internalUseId: null,
        returnId: null,
        production: null,
      },
    ],
  };
  const legacy = await c.db.transaction(async (tx) => {
    const [draft] = await tx
      .insert(comparisons)
      .values({
        branchId: f.branchId,
        sessionId: b.sessionId,
        entryId: entry.id,
        itemId: f.itemId,
        locationId: f.locationId,
        observationId: b.observation.id,
        baselineObservationId: x.observation.id,
        version: 1,
        cutoffStart: x.observation.cutoffSequence,
        cutoffEnd: b.observation.cutoffSequence,
        movementCount: 1,
        status: "provisional",
        expectedQuantity: "110.000000",
        observedQuantity: "100.000000",
        bookQuantity: "100.000000",
        periodVariance: "-10.000000",
        bookVariance: "0.000000",
        unitCost: "2.000000",
        tolerance: "0.000000",
        coverage: legacyEvidence,
        createdBy: f.admin.id,
      })
      .returning();
    await tx.insert(members).values({
      comparisonId: draft.id,
      movementId: late.id,
      branchId: f.branchId,
      itemId: f.itemId,
      locationId: f.locationId,
      sequence: BigInt(late.sequence),
      disposition: "physical",
      attributionId: timing.id,
    });
    const [published] = await tx
      .update(comparisons)
      .set({ publishedAt: new Date() })
      .where(eq(comparisons.id, draft.id))
      .returning();
    return published;
  });
  const legacyMembers = await c.db
    .select()
    .from(members)
    .where(eq(members.comparisonId, legacy.id));
  expect(readCountComparisonEvidence(legacy.coverage)).toEqual(legacyEvidence);
  expect(() =>
    readCountComparisonEvidence({
      ...legacyEvidence,
      classificationPolicyVersion: 999,
    }),
  ).toThrow(expect.objectContaining({ code: "COUNT_EVIDENCE_INVALID" }));
  const before = await listCountReviews(c.db, f.admin);
  expect
    .soft(before.rows.find((row) => row.sessionId === b.sessionId))
    .toMatchObject({
      pendingComparisonCount: 1,
      comparableCount: 0,
      provisionalCount: 0,
    });
  expect(
    await c.db
      .select()
      .from(comparisons)
      .where(eq(comparisons.sessionId, b.sessionId)),
  ).toEqual([legacy]);
  const refreshed = await getCountReview(c.db, f.admin, b.sessionId);
  expect.soft(refreshed.comparisons[0]).toMatchObject({
    comparisonVersion: 2,
    expectedFromPreviousObservation: "100.000000",
    periodDifference: "0.000000",
    status: "conclusive",
    coverage: { classificationPolicyVersion: 2 },
    movements: [
      {
        movementId: late.id,
        disposition: "covered_by_observation",
        physicalQuantity: "0.000000",
      },
    ],
  });
  expect.soft(refreshed.history).toHaveLength(2);
  expect(
    refreshed.history.find((row) => row.comparisonId === legacy.id),
  ).toMatchObject({
    comparisonVersion: 1,
    expectedFromPreviousObservation: "110.000000",
    periodDifference: "-10.000000",
    status: "provisional",
    coverage: legacyEvidence,
  });
  const repeated = await getCountReview(c.db, f.admin, b.sessionId);
  expect(repeated.comparisons[0].comparisonId).toBe(
    refreshed.comparisons[0].comparisonId,
  );
  expect.soft(repeated.history).toHaveLength(2);
  expect(
    await c.db.select().from(comparisons).where(eq(comparisons.id, legacy.id)),
  ).toEqual([legacy]);
  expect(
    await c.db
      .select()
      .from(members)
      .where(eq(members.comparisonId, legacy.id)),
  ).toEqual(legacyMembers);
  expect(
    (await listCountReviews(c.db, f.admin)).rows.find(
      (row) => row.sessionId === b.sessionId,
    ),
  ).toMatchObject({
    pendingComparisonCount: 0,
    comparableCount: 1,
    conclusiveCount: 1,
  });
});

it("counts a new catalogue item in a complementary selection without changing or disputing the submitted opening", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Referencia original revisada",
  });
  const old = await getCountReview(c.db, f.admin, a.sessionId);
  const originalEntries = await c.db
    .select()
    .from(entries)
    .where(eq(entries.sessionId, a.sessionId));
  const [newItem] = await c.db
    .insert(items)
    .values({
      code: `N-${uid().toUpperCase()}`,
      name: "Insumo incorporado después del envío",
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  const changed = await getCountReview(c.db, f.admin, a.sessionId);
  expect(changed.scopeChangeNote).toMatch(/cambió/i);
  expect(changed.recountOptions.additionalScopes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        itemId: newItem.id,
        locationId: f.locationId,
        baseUnit: "unit",
      }),
    ]),
  );
  expect(changed.history).toEqual(old.history);
  const input = {
    requestId: uid(),
    sessionId: a.sessionId,
    entryIds: [],
    additionalScopes: [{ itemId: newItem.id, locationId: f.locationId }],
    expectedRevision: a.revision,
    expectedReviewSequence: changed.reviewSequence,
    assignedTo: f.second.id,
    reason: "Incorporar el insumo nuevo al control físico",
  };
  const result = await createRecountSession(c.db, f.admin, input);
  const capture = await getCountCapture(
    c.db,
    f.second,
    result.result.sessionId,
  );
  expect(capture.entries).toHaveLength(1);
  expect(capture.entries[0]).toMatchObject({
    itemId: newItem.id,
    required: true,
    input: null,
    measuredAt: null,
  });
  const b = await captureReviewCount(
    { ...f, itemId: newItem.id },
    "7",
    result.result.sessionId,
    f.second,
  );
  expect(b.observation).toMatchObject({
    quantity: "7.000000",
    previousObservationId: null,
    measuredBy: f.second.id,
  });
  const [newEntry] = await c.db
    .select()
    .from(entries)
    .where(eq(entries.id, b.observation.entryId));
  expect(newEntry.originalEntryId).toBeNull();
  expect(
    await c.db.select().from(entries).where(eq(entries.sessionId, a.sessionId)),
  ).toEqual(originalEntries);
  const original = await getCountReview(c.db, f.admin, a.sessionId);
  expect(original.comparisons[0].investigationState).toBe("reviewed");
  expect(original.history).toEqual(old.history);
});

it("rejects duplicate, foreign and inapplicable added scopes without making a complementary session", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  const [newItem] = await c.db
    .insert(items)
    .values({
      code: `N-${uid().toUpperCase()}`,
      name: "Nuevo insumo para validación",
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  const [archived] = await c.db
    .insert(items)
    .values({
      code: `A-${uid().toUpperCase()}`,
      name: "Insumo archivado",
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
      archivedAt: new Date(),
    })
    .returning();
  const foreignBranch = uid(),
    foreignLocation = uid();
  await c.db.insert(branches).values({
    id: foreignBranch,
    code: `F-${foreignBranch.toUpperCase()}`,
    name: "Otra sucursal",
    timeZone: "UTC",
  });
  await c.db.insert(locations).values({
    id: foreignLocation,
    branchId: foreignBranch,
    code: "MAIN",
    name: "Otro depósito",
  });
  const input = {
    ...(await reviewFrontier(f, a.observation.id)),
    sessionId: a.sessionId,
    entryIds: [],
    expectedRevision: a.revision,
    assignedTo: f.second.id,
    reason: "Validar selección explícita de insumos",
  };
  const pair = { itemId: newItem.id, locationId: f.locationId };
  await expect(
    createRecountSession(c.db, f.admin, {
      ...input,
      requestId: uid(),
      additionalScopes: [pair, pair],
    }),
  ).rejects.toBeDefined();
  for (const added of [
    { itemId: newItem.id, locationId: foreignLocation },
    { itemId: archived.id, locationId: f.locationId },
    { itemId: f.itemId, locationId: f.locationId },
  ])
    await expect(
      createRecountSession(c.db, f.admin, {
        ...input,
        requestId: uid(),
        additionalScopes: [added],
      }),
    ).rejects.toMatchObject({ code: "COUNT_SCOPE_CHANGED" });
  expect(
    await c.db
      .select()
      .from(sessions)
      .where(
        and(eq(sessions.branchId, f.branchId), eq(sessions.kind, "recount")),
      ),
  ).toHaveLength(0);
});

it("requires explicit evidenced receipt classification before an accounting opening can become physical input", async () => {
  const f = await prepareReviewFixture(c);
  const a = await captureReviewCount(f, "100");
  await recordCountReview(c.db, f.admin, {
    ...(await reviewFrontier(f, a.observation.id)),
    requestId: uid(),
    sessionId: a.sessionId,
    observationId: a.observation.id,
    expectedRevision: 1,
    status: "reviewed",
    reason: "Referencia física confirmada",
  });
  await f.inventory.adjust(f.admin, {
    requestId: uid(),
    kind: "opening",
    itemId: f.itemId,
    locationId: f.locationId,
    quantity: "10",
    receivedOn: "2026-12-14",
    unitCost: "2",
    reason: "Ingreso cargado como apertura contable",
  });
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const b = await captureReviewCount(f, "110");
  const movementRows = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId))
    .orderBy(stockMovements.sequence);
  const movement = movementRows.at(-1)!;
  expect(
    (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0],
  ).toMatchObject({
    physicalNetMovement: "0.000000",
    periodDifference: "10.000000",
  });
  const common = {
    sessionId: b.sessionId,
    assignment: "physical_interval",
    intervalStartObservationId: a.observation.id,
    intervalEndObservationId: b.observation.id,
    reason: "El remito identifica este ingreso físico",
    evidence: "Remito firmado que ubica el ingreso entre las dos mediciones",
  };
  await classifyMovementTiming(c.db, f.admin, {
    ...common,
    ...(await reviewFrontier(f, b.observation.id)),
    requestId: uid(),
    movements: [{ movementId: movement.id, expectedVersion: 0 }],
  });
  expect(
    (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0]
      .physicalNetMovement,
  ).toBe("0.000000");
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...common,
      ...(await reviewFrontier(f, b.observation.id)),
      requestId: uid(),
      movements: [{ movementId: movement.id, expectedVersion: 0 }],
      physicalClassification: "receipt",
    }),
  ).rejects.toMatchObject({ code: "COUNT_TIMING_CHANGED" });
  await classifyMovementTiming(c.db, f.admin, {
    ...common,
    ...(await reviewFrontier(f, b.observation.id)),
    requestId: uid(),
    movements: [{ movementId: movement.id, expectedVersion: 1 }],
    physicalClassification: "receipt",
  });
  expect(
    (await getCountReview(c.db, f.admin, b.sessionId)).comparisons[0],
  ).toMatchObject({
    physicalNetMovement: "10.000000",
    periodDifference: "0.000000",
  });
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId))
      .orderBy(stockMovements.sequence),
  ).toEqual(movementRows);
});

async function reviewPublicDeclaration(
  f: ReviewFixture,
  declaration: Awaited<ReturnType<typeof captureReviewCount>>,
  reason: string,
) {
  const detail = await getCountReview(c.db, f.admin, declaration.sessionId);
  const comparison = detail.comparisons.find(
    (row) => row.observationId === declaration.observation.id,
  )!;
  return recordCountReview(c.db, f.admin, {
    requestId: uid(),
    sessionId: declaration.sessionId,
    observationId: declaration.observation.id,
    expectedRevision: comparison.observationRevision,
    expectedReviewSequence: comparison.reviewSequence,
    status: "reviewed",
    reason,
  });
}

async function threePhysicalMeasurements() {
  const f = await prepareReviewFixture(c);
  const x = await captureReviewCount(f, "100");
  await reviewPublicDeclaration(f, x, "Primera referencia física revisada");
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
  const a = await captureReviewCount(f, "100");
  await reviewPublicDeclaration(f, a, "Segunda referencia física revisada");
  await f.inventory.receive(f.admin, {
    requestId: uid(),
    supplierId: f.supplierId,
    locationId: f.locationId,
    receivedOn: "2026-12-15",
    lines: [{ itemId: f.itemId, quantity: "10", unitPrice: "2" }],
  });
  vi.setSystemTime(new Date("2026-12-16T09:00:00Z"));
  const b = await captureReviewCount(f, "110");
  const movements = await c.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId))
    .orderBy(stockMovements.sequence);
  return { f, x, a, b, movements, receipt: movements.at(-1)! };
}

it.each(["physical_interval", "covered_by_observation"] as const)(
  "accepts the public timing frontier for %s after reviewing an older ancestor",
  async (assignment) => {
    const { f, x, a, b, movements, receipt } =
      await threePhysicalMeasurements();
    const before = await getCountReview(c.db, f.admin, b.sessionId);
    const earlier = await reviewPublicDeclaration(
      f,
      x,
      "Revisión posterior de la referencia más antigua",
    );
    const fresh = await getCountReview(c.db, f.admin, b.sessionId);
    expect(fresh.comparisons[0].reviewSequence).toBe(
      before.comparisons[0].reviewSequence,
    );
    expect(BigInt(earlier.result.reviewSequence)).toBeGreaterThan(
      BigInt(fresh.comparisons[0].reviewSequence),
    );
    const input = {
      requestId: uid(),
      sessionId: b.sessionId,
      expectedReviewSequence: fresh.comparisons[0].reviewSequence,
      movements: [{ movementId: receipt.id, expectedVersion: 0 }],
      reason: "Ubicar la entrega según las mediciones elegidas",
      evidence:
        "Planilla y remito firmados identifican las unidades de esta entrega",
      ...(assignment === "physical_interval"
        ? {
            assignment,
            intervalStartObservationId: a.observation.id,
            intervalEndObservationId: b.observation.id,
          }
        : { assignment, coveredObservationId: a.observation.id }),
    };
    expect(
      (await classifyMovementTiming(c.db, f.admin, input)).result.status,
    ).toBe("classified");

    const current = await getCountReview(c.db, f.admin, b.sessionId);
    const disputed = assignment === "physical_interval" ? a : b;
    await requestCountCorrection(c.db, f.manager, {
      requestId: uid(),
      sessionId: disputed.sessionId,
      expectedRevision: disputed.revision,
      entryIds: [disputed.observation.entryId],
      reason: "Revisar esta declaración antes de tomar otra decisión",
    });
    await expect(
      classifyMovementTiming(c.db, f.admin, {
        ...input,
        requestId: uid(),
        expectedReviewSequence: current.comparisons[0].reviewSequence,
        movements: [{ movementId: receipt.id, expectedVersion: 1 }],
      }),
    ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
    const updated = await getCountReview(c.db, f.admin, b.sessionId);
    expect(BigInt(updated.comparisons[0].reviewSequence)).toBeGreaterThan(
      BigInt(current.comparisons[0].reviewSequence),
    );
    expect(
      (
        await classifyMovementTiming(c.db, f.admin, {
          ...input,
          requestId: uid(),
          expectedReviewSequence: updated.comparisons[0].reviewSequence,
          movements: [{ movementId: receipt.id, expectedVersion: 1 }],
        })
      ).result.status,
    ).toBe("classified");
    expect(
      await c.db
        .select()
        .from(stockMovements)
        .where(eq(stockMovements.branchId, f.branchId))
        .orderBy(stockMovements.sequence),
    ).toEqual(movements);
  },
);

it("builds the older-endpoint timing frontier from public details and rejects changes to its exact scope", async () => {
  const { f, x, b, movements, receipt } = await threePhysicalMeasurements();
  await getCountReview(c.db, f.admin, b.sessionId);
  await reviewPublicDeclaration(
    f,
    x,
    "Revisión actual de la referencia elegida como cobertura",
  );
  const publicFrontier = async () => {
    const subject = await getCountReview(c.db, f.admin, b.sessionId);
    const endpoint = await getCountReview(c.db, f.admin, x.sessionId);
    return {
      subject,
      endpointReviewSequences: [
        {
          sessionId: x.sessionId,
          expectedReviewSequence: endpoint.reviewSequence,
        },
      ],
    };
  };
  const initial = await publicFrontier();
  const input = {
    sessionId: b.sessionId,
    assignment: "covered_by_observation" as const,
    coveredObservationId: x.observation.id,
    movements: [{ movementId: receipt.id, expectedVersion: 0 }],
    reason: "La entrega estaba cubierta por la referencia antigua elegida",
    evidence:
      "Remito y planilla de la referencia antigua documentan esta cobertura",
  };
  expect(
    BigInt(initial.endpointReviewSequences[0].expectedReviewSequence),
  ).toBeGreaterThan(BigInt(initial.subject.comparisons[0].reviewSequence));
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence: initial.subject.comparisons[0].reviewSequence,
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence: initial.subject.comparisons[0].reviewSequence,
      endpointReviewSequences: [
        ...initial.endpointReviewSequences,
        ...initial.endpointReviewSequences,
      ],
    }),
  ).rejects.toMatchObject({ name: "ZodError" });
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence: initial.subject.comparisons[0].reviewSequence,
      endpointReviewSequences: [
        ...initial.endpointReviewSequences,
        {
          sessionId: b.sessionId,
          expectedReviewSequence: initial.subject.reviewSequence,
        },
      ],
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  const foreign = await captureReviewCount(
    await prepareReviewFixture(c),
    "100",
  );
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence: initial.subject.comparisons[0].reviewSequence,
      endpointReviewSequences: [
        {
          sessionId: foreign.sessionId,
          expectedReviewSequence:
            initial.endpointReviewSequences[0].expectedReviewSequence,
        },
      ],
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  await requestCountCorrection(c.db, f.manager, {
    requestId: uid(),
    sessionId: x.sessionId,
    expectedRevision: x.revision,
    entryIds: [x.observation.entryId],
    reason: "Corregir la referencia antigua elegida explícitamente",
  });
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence: initial.subject.comparisons[0].reviewSequence,
      endpointReviewSequences: initial.endpointReviewSequences,
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  const endpointUpdated = await publicFrontier();
  expect(endpointUpdated.subject.comparisons[0].reviewSequence).toBe(
    initial.subject.comparisons[0].reviewSequence,
  );
  await requestCountCorrection(c.db, f.manager, {
    requestId: uid(),
    sessionId: b.sessionId,
    expectedRevision: b.revision,
    entryIds: [b.observation.entryId],
    reason: "Corregir la declaración actual antes de clasificar",
  });
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence:
        endpointUpdated.subject.comparisons[0].reviewSequence,
      endpointReviewSequences: endpointUpdated.endpointReviewSequences,
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  const fresh = await publicFrontier();
  expect(
    (
      await classifyMovementTiming(c.db, f.admin, {
        ...input,
        requestId: uid(),
        expectedReviewSequence: fresh.subject.comparisons[0].reviewSequence,
        endpointReviewSequences: fresh.endpointReviewSequences,
      })
    ).result.status,
  ).toBe("classified");
  expect(
    await c.db
      .select()
      .from(attributions)
      .where(eq(attributions.branchId, f.branchId)),
  ).toHaveLength(1);
  expect(
    await c.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, f.branchId))
      .orderBy(stockMovements.sequence),
  ).toEqual(movements);
});

it("rejects an unseen subject correction masked by a later endpoint token from a separate public read", async () => {
  const { f, x, b, receipt } = await threePhysicalMeasurements();
  const subjectRead = await getCountReview(c.db, f.admin, b.sessionId);
  await reviewPublicDeclaration(
    f,
    x,
    "Primera revisión posterior de la referencia antigua",
  );
  const correction = await requestCountCorrection(c.db, f.manager, {
    requestId: uid(),
    sessionId: b.sessionId,
    expectedRevision: b.revision,
    entryIds: [b.observation.entryId],
    reason:
      "La declaración actual necesita una corrección no vista por administración",
  });
  await reviewPublicDeclaration(
    f,
    x,
    "Revisión de la referencia antigua posterior a la corrección actual",
  );
  const endpointRead = await getCountReview(c.db, f.admin, x.sessionId);
  const subjectSequence = subjectRead.comparisons[0].reviewSequence;
  const endpointSequence = endpointRead.reviewSequence;
  const combined = [subjectSequence, endpointSequence]
    .map(BigInt)
    .reduce((max, value) => (value > max ? value : max))
    .toString();
  // Inspect the real event only to document the interleaving. Both the legacy
  // maximum and the independent tokens below come from the public DTOs.
  const [correctionEvent] = await c.db
    .select({ sequence: events.sequence })
    .from(events)
    .where(eq(events.operationId, correction.operationId));
  expect(correctionEvent.sequence).toBeGreaterThan(BigInt(subjectSequence));
  expect(BigInt(endpointSequence)).toBeGreaterThan(correctionEvent.sequence);
  const input = {
    sessionId: b.sessionId,
    assignment: "covered_by_observation",
    coveredObservationId: x.observation.id,
    movements: [{ movementId: receipt.id, expectedVersion: 0 }],
    reason:
      "Decisión basada en la declaración actual leída antes de su corrección",
    evidence:
      "Remito y referencia antigua leídos después de la corrección de la declaración actual",
  };
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence: combined,
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  const endpoints = [
    { sessionId: x.sessionId, expectedReviewSequence: endpointSequence },
  ];
  await expect(
    classifyMovementTiming(c.db, f.admin, {
      ...input,
      requestId: uid(),
      expectedReviewSequence: subjectSequence,
      endpointReviewSequences: endpoints,
    }),
  ).rejects.toMatchObject({ code: "COUNT_REVIEW_CHANGED" });
  expect(
    await c.db
      .select()
      .from(attributions)
      .where(eq(attributions.branchId, f.branchId)),
  ).toHaveLength(0);
  const freshSubject = await getCountReview(c.db, f.admin, b.sessionId);
  expect(freshSubject.comparisons[0].investigationState).toBe("disputed");
  expect(
    (
      await classifyMovementTiming(c.db, f.admin, {
        ...input,
        requestId: uid(),
        expectedReviewSequence: freshSubject.comparisons[0].reviewSequence,
        endpointReviewSequences: endpoints,
      })
    ).result.status,
  ).toBe("classified");
  expect(
    await c.db
      .select()
      .from(attributions)
      .where(eq(attributions.branchId, f.branchId)),
  ).toHaveLength(1);
});
