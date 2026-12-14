import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import {
  inventoryCountEntries as entries,
  inventoryCountObservations as observations,
  inventoryCountReviewEvents as events,
  inventoryCountMovementAttributions as attributions,
} from "@/db/inventory-count-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { executeCommand } from "@/modules/operations/command";
import { integer } from "@/modules/inventory/decimal";
import { countSessionSummary } from "./access";
import { createRecountScope } from "./scope";
import { readCountSettings } from "./settings";
import { normalizeCountQuantity } from "./validation";
import {
  lockCountReviewContext,
  assertCountReviewSequence,
  requireCurrentCountObservation,
  rebuildCountReviewComparisons,
  countReviewConflict,
  readCountReviewSequence,
} from "./review-context";

const reason = z.string().trim().min(3).max(2000);
const evidence = z.string().trim().min(3).max(4000);
const sequence = z
  .string()
  .regex(/^(?:0|[1-9]\d*)$/)
  .max(30);
const command = z.object({ requestId: z.uuid(), sessionId: z.uuid() }).strict();
const selectedEntries = z
  .array(z.uuid())
  .min(1)
  .max(1000)
  .refine((ids) => new Set(ids).size === ids.length, "No repitas filas.");
const observedCommand = command
  .extend({
    observationId: z.uuid(),
    expectedRevision: z.number().int().positive(),
    expectedReviewSequence: sequence,
  })
  .strict();
export const recordCountReviewSchema = observedCommand
  .extend({
    status: z.enum(["reviewed", "resolved", "unresolved", "disputed"]),
    reason,
    evidence: evidence.optional(),
  })
  .strict();
export const requestCountCorrectionSchema = command
  .extend({
    entryIds: selectedEntries,
    expectedRevision: z.number().int().positive(),
    reason,
  })
  .strict();
export const amendCountTranscriptionSchema = observedCommand
  .extend({
    input: z.string().min(1).max(80),
    inputUnit: z.string().min(1).max(100),
    conversionRevision: z.number().int().positive(),
    remainderInput: z.string().max(80).default(""),
    note: z.string().max(2000).default(""),
    reason,
    evidence,
  })
  .strict();
export const createRecountSessionSchema = command
  .extend({
    entryIds: z
      .array(z.uuid())
      .max(1000)
      .refine((ids) => new Set(ids).size === ids.length, "No repitas filas.")
      .default([]),
    additionalScopes: z
      .array(z.object({ itemId: z.uuid(), locationId: z.uuid() }).strict())
      .max(1000)
      .refine(
        (rows) =>
          new Set(rows.map((row) => `${row.itemId}/${row.locationId}`)).size ===
          rows.length,
        "No repitas insumos y ubicaciones.",
      )
      .default([]),
    expectedRevision: z.number().int().positive(),
    expectedReviewSequence: sequence,
    assignedTo: z.string().min(1).max(255),
    reason,
  })
  .strict()
  .refine(
    (input) => input.entryIds.length + input.additionalScopes.length > 0,
    "Elegí al menos una fila o un insumo nuevo.",
  );
const timingBase = command.extend({
  expectedReviewSequence: sequence,
  endpointReviewSequences: z
    .array(
      z
        .object({ sessionId: z.uuid(), expectedReviewSequence: sequence })
        .strict(),
    )
    .max(2)
    .refine(
      (rows) => new Set(rows.map((row) => row.sessionId)).size === rows.length,
      "No repitas sesiones de referencia.",
    )
    .optional(),
  movements: z
    .array(
      z
        .object({
          movementId: z.uuid(),
          expectedVersion: z.number().int().nonnegative(),
        })
        .strict(),
    )
    .min(1)
    .max(500)
    .refine(
      (rows) => new Set(rows.map((row) => row.movementId)).size === rows.length,
      "No repitas movimientos.",
    ),
  reason,
  evidence,
  physicalClassification: z.literal("receipt").optional(),
});
export const classifyMovementTimingSchema = z.discriminatedUnion("assignment", [
  timingBase
    .extend({
      assignment: z.literal("covered_by_observation"),
      coveredObservationId: z.uuid(),
    })
    .strict(),
  timingBase
    .extend({
      assignment: z.literal("physical_interval"),
      intervalStartObservationId: z.uuid(),
      intervalEndObservationId: z.uuid(),
    })
    .strict(),
]);

export async function recordCountReview(db: AppDb, actor: Actor, raw: unknown) {
  const input = recordCountReviewSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-review",
    input,
    async (tx, ctx, operationId) => {
      const locked = await lockCountReviewContext(tx, ctx, input);
      const observation = requireCurrentCountObservation(
        locked,
        input.observationId,
        input.expectedRevision,
      );
      assertCountReviewSequence(locked, input.expectedReviewSequence);
      const [event] = await tx
        .insert(events)
        .values({
          branchId: ctx.branchId,
          sessionId: locked.source.id,
          entryId: observation.entryId,
          observationId: observation.id,
          operationId,
          kind: "review_recorded",
          actorId: ctx.actorId,
          reason: input.reason,
          evidence: input.evidence ?? null,
          data: { status: input.status },
        })
        .returning();
      await rebuildCountReviewComparisons(tx, ctx, locked);
      return {
        sessionId: locked.source.id,
        observationId: observation.id,
        eventId: event.id,
        status: input.status,
        reviewSequence: event.sequence.toString(),
      };
    },
    { isolationLevel: "read committed" },
  );
}

/** This result is safe for capture operations and never carries review state. */
export async function requestCountCorrection(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = requestCountCorrectionSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-correction",
    input,
    async (tx, ctx, operationId) => {
      const locked = await lockCountReviewContext(tx, ctx, input);
      if (locked.source.revision !== input.expectedRevision)
        countReviewConflict(
          "La declaración cambió. Actualizá antes de enviar la solicitud.",
          "COUNT_SESSION_CHANGED",
        );
      for (const row of locked.selectedObservations) {
        await tx.insert(events).values({
          branchId: ctx.branchId,
          sessionId: locked.source.id,
          entryId: row.entryId,
          observationId: row.id,
          operationId,
          kind: "correction_requested",
          actorId: ctx.actorId,
          reason: input.reason,
          data: { entryIds: [row.entryId] },
        });
      }
      // The next actual admin read publishes new versions. No manufactured admin
      // context and no expected/difference/private status in the stored result.
      return { sessionId: locked.source.id, status: "requested" as const };
    },
    { isolationLevel: "read committed" },
  );
}

export async function amendCountTranscription(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = amendCountTranscriptionSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-amend",
    input,
    async (tx, ctx, operationId) => {
      const locked = await lockCountReviewContext(tx, ctx, input);
      const previous = requireCurrentCountObservation(
        locked,
        input.observationId,
        input.expectedRevision,
      );
      assertCountReviewSequence(locked, input.expectedReviewSequence);
      const original = locked.observations.find(
        (row) => row.id === (previous.originalObservationId ?? previous.id),
      )!;
      const entry = locked.selected.find((row) => row.id === previous.entryId)!;
      const conversion = entry.conversions.find(
        (row) =>
          row.unit === input.inputUnit &&
          row.revision === input.conversionRevision,
      );
      if (!conversion)
        countReviewConflict(
          "Usá una unidad y conversión conservadas en la medición original.",
          "COUNT_CONVERSION_CHANGED",
        );
      const quantity = normalizeCountQuantity(
        input.input,
        input.inputUnit,
        entry.baseUnit,
        conversion,
        input.remainderInput,
      );
      if (quantity === null)
        throw new AppError(
          "VALIDATION",
          "Completá la cantidad que se midió originalmente.",
          400,
        );
      if (
        quantity === previous.quantity &&
        input.input === previous.inputText &&
        input.inputUnit === previous.inputUnit &&
        input.remainderInput === previous.remainderInput
      )
        countReviewConflict(
          "La corrección debe identificar un cambio de transcripción.",
          "COUNT_AMENDMENT_UNCHANGED",
        );
      const [amended] = await tx
        .insert(observations)
        .values({
          entryId: original.entryId,
          sessionId: original.sessionId,
          branchId: ctx.branchId,
          itemId: original.itemId,
          locationId: original.locationId,
          snapshotId: original.snapshotId,
          manifestRevision: original.manifestRevision,
          kind: "transcription_amendment",
          version: previous.version + 1,
          originalObservationId: original.id,
          supersedesObservationId: previous.id,
          previousObservationId: original.previousObservationId,
          quantity,
          inputText: input.input,
          inputUnit: input.inputUnit,
          conversion,
          remainderInput: input.remainderInput,
          measuredBy: original.measuredBy,
          measuredAt: original.measuredAt,
          recordedBy: ctx.actorId,
          cutoffSequence: original.cutoffSequence,
          reason: input.reason,
          evidence: input.evidence,
          note: input.note,
        })
        .returning();
      const [event] = await tx
        .insert(events)
        .values({
          branchId: ctx.branchId,
          sessionId: original.sessionId,
          entryId: original.entryId,
          observationId: amended.id,
          operationId,
          kind: "transcription_amended",
          actorId: ctx.actorId,
          reason: input.reason,
          evidence: input.evidence,
          data: {
            originalObservationId: original.id,
            supersedesObservationId: previous.id,
            version: amended.version,
          },
        })
        .returning();
      await rebuildCountReviewComparisons(tx, ctx, locked);
      return {
        sessionId: original.sessionId,
        observationId: amended.id,
        revision: amended.version,
        status: "amended" as const,
        reviewSequence: event.sequence.toString(),
      };
    },
    { isolationLevel: "read committed" },
  );
}

export async function createRecountSession(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = createRecountSessionSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-recount",
    input,
    async (tx, ctx, operationId) => {
      const locked = await lockCountReviewContext(tx, ctx, {
        ...input,
        allowEmptySelection: input.additionalScopes.length > 0,
      });
      if (locked.source.revision !== input.expectedRevision)
        countReviewConflict(
          "La declaración cambió. Actualizá antes de pedir el recuento.",
          "COUNT_SESSION_CHANGED",
        );
      assertCountReviewSequence(locked, input.expectedReviewSequence);
      const created = await createRecountScope(
        tx,
        ctx,
        locked.source,
        locked.selected,
        await readCountSettings(tx, ctx),
        input.assignedTo,
        input.additionalScopes,
      );
      await tx.insert(events).values({
        branchId: ctx.branchId,
        sessionId: locked.source.id,
        relatedSessionId: created.id,
        operationId,
        kind: "recount_created",
        actorId: ctx.actorId,
        assignmentTo: input.assignedTo,
        reason: input.reason,
        data: {
          entryIds: input.entryIds,
          additionalScopes: input.additionalScopes,
        },
      });
      await rebuildCountReviewComparisons(tx, ctx, locked);
      return countSessionSummary(created);
    },
    { isolationLevel: "read committed" },
  );
}

export async function classifyMovementTiming(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = classifyMovementTimingSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-timing",
    input,
    async (tx, ctx, operationId) => {
      const movementRows = await tx
        .select()
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.branchId, ctx.branchId),
            inArray(
              stockMovements.id,
              input.movements.map((row) => row.movementId),
            ),
          ),
        );
      const first = movementRows[0];
      if (
        movementRows.length !== input.movements.length ||
        !first ||
        movementRows.some(
          (row) =>
            row.itemId !== first.itemId || row.locationId !== first.locationId,
        )
      )
        throw new AppError(
          "VALIDATION",
          "Clasificá movimientos del mismo insumo y ubicación de esta sucursal.",
          400,
        );
      const sourceEntries = await tx
        .select({ id: entries.id })
        .from(entries)
        .where(
          and(
            eq(entries.branchId, ctx.branchId),
            eq(entries.sessionId, input.sessionId),
            eq(entries.itemId, first.itemId),
            eq(entries.locationId, first.locationId),
          ),
        );
      const locked = await lockCountReviewContext(
        tx,
        ctx,
        {
          sessionId: input.sessionId,
          entryIds: sourceEntries.map((row) => row.id),
        },
        "scope",
      );
      const subject = locked.selectedObservations[0];
      if (!subject)
        countReviewConflict(
          "La fila necesita una declaración física enviada.",
          "COUNT_NOT_SUBMITTED",
        );
      const endpointIds =
        input.assignment === "covered_by_observation"
          ? [input.coveredObservationId]
          : [input.intervalStartObservationId, input.intervalEndObservationId];
      const endpoints = endpointIds.map((id) =>
        locked.observations.find((row) => row.id === id),
      );
      if (
        endpoints.some(
          (row) =>
            !row ||
            row.itemId !== first.itemId ||
            row.locationId !== first.locationId ||
            row.kind !== "measurement",
        )
      )
        throw new AppError(
          "VALIDATION",
          "Elegí las mediciones físicas originales del mismo insumo y ubicación.",
          400,
        );
      const physical = endpoints.map((row) => row!);
      // The subject/direct-baseline token came from one atomic detail read.
      // Independently read endpoint tokens must never mask a changed subject.
      assertCountReviewSequence(locked, input.expectedReviewSequence);
      const baseline = subject.previousObservationId
        ? locked.observations.find(
            (row) => row.id === subject.previousObservationId,
          )
        : undefined;
      if (subject.previousObservationId && !baseline)
        countReviewConflict(
          "La evidencia de la referencia física necesita revisión.",
          "COUNT_EVIDENCE_INVALID",
        );
      const subjectSessions = new Set([
        subject.sessionId,
        ...(baseline ? [baseline.sessionId] : []),
      ]);
      const additionalSessions = [
        ...new Set(physical.map((row) => row.sessionId)),
      ].filter((id) => !subjectSessions.has(id));
      const endpointSequences = input.endpointReviewSequences ?? [];
      if (
        endpointSequences.length !== additionalSessions.length ||
        endpointSequences.some(
          (row) => !additionalSessions.includes(row.sessionId),
        )
      )
        countReviewConflict(
          "Actualizá las sesiones de referencia elegidas antes de confirmar esta atribución.",
        );
      for (const endpoint of endpointSequences) {
        const actualSequence = await readCountReviewSequence(
          tx,
          ctx.branchId,
          [],
          endpoint.sessionId,
        );
        assertCountReviewSequence(
          { reviewSequence: actualSequence },
          endpoint.expectedReviewSequence,
        );
      }
      if (input.assignment === "physical_interval") {
        const [start, end] = physical;
        const previous = locked.observations.find(
          (row) => row.id === end.previousObservationId,
        );
        if (
          !previous ||
          (previous.originalObservationId ?? previous.id) !== start.id ||
          start.cutoffSequence > end.cutoffSequence ||
          start.measuredAt > end.measuredAt ||
          (start.measuredAt.getTime() === end.measuredAt.getTime() &&
            start.sequence >= end.sequence)
        )
          throw new AppError(
            "VALIDATION",
            "La atribución debe usar un intervalo físico consecutivo y ordenado.",
            400,
          );
      } else if (
        physical[0].measuredAt > subject.measuredAt ||
        (physical[0].measuredAt.getTime() === subject.measuredAt.getTime() &&
          physical[0].sequence > subject.sequence)
      )
        throw new AppError(
          "VALIDATION",
          "La mercadería debe estar cubierta por una medición anterior o por esta misma medición.",
          400,
        );
      if (
        input.physicalClassification &&
        (input.assignment !== "physical_interval" ||
          movementRows.some(
            (row) =>
              !["count", "opening"].includes(row.action) ||
              integer(row.quantity) <= 0n,
          ))
      )
        throw new AppError(
          "VALIDATION",
          "Solo un ingreso contable positivo documentado puede reclasificarse como recepción física.",
          400,
        );
      const previous = await tx
        .select()
        .from(attributions)
        .where(
          and(
            eq(attributions.branchId, ctx.branchId),
            inArray(
              attributions.movementId,
              input.movements.map((row) => row.movementId),
            ),
          ),
        )
        .orderBy(desc(attributions.version));
      const latest = new Map<string, typeof attributions.$inferSelect>();
      for (const row of previous)
        if (!latest.has(row.movementId)) latest.set(row.movementId, row);
      for (const requested of input.movements)
        if (
          (latest.get(requested.movementId)?.version ?? 0) !==
          requested.expectedVersion
        )
          countReviewConflict(
            "La atribución de un movimiento cambió. Actualizá antes de clasificarlo.",
            "COUNT_TIMING_CHANGED",
          );
      const [event] = await tx
        .insert(events)
        .values({
          branchId: ctx.branchId,
          sessionId: input.sessionId,
          entryId: subject.entryId,
          observationId: subject.id,
          operationId,
          kind: "movement_timing_classified",
          actorId: ctx.actorId,
          reason: input.reason,
          evidence: input.evidence,
          data: {
            movementIds: input.movements.map((row) => row.movementId),
            assignment: input.assignment,
            ...(input.physicalClassification
              ? { physicalClassification: input.physicalClassification }
              : {}),
          },
        })
        .returning();
      const created = await tx
        .insert(attributions)
        .values(
          input.movements.map((row) => ({
            eventId: event.id,
            movementId: row.movementId,
            branchId: ctx.branchId,
            itemId: first.itemId,
            locationId: first.locationId,
            version: (latest.get(row.movementId)?.version ?? 0) + 1,
            supersedesId: latest.get(row.movementId)?.id ?? null,
            assignment: input.assignment,
            coveredObservationId:
              input.assignment === "covered_by_observation"
                ? input.coveredObservationId
                : null,
            intervalStartObservationId:
              input.assignment === "physical_interval"
                ? input.intervalStartObservationId
                : null,
            intervalEndObservationId:
              input.assignment === "physical_interval"
                ? input.intervalEndObservationId
                : null,
          })),
        )
        .returning({ id: attributions.id });
      await rebuildCountReviewComparisons(tx, ctx, locked);
      return {
        sessionId: input.sessionId,
        status: "classified" as const,
        attributionIds: created.map((row) => row.id),
        reviewSequence: event.sequence.toString(),
      };
    },
    { isolationLevel: "read committed" },
  );
}

export { assignCountSession } from "./scope";
