import "server-only";
import { and, desc, eq, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import {
  inventoryCountEntries as entries,
  inventoryCountSessions as sessions,
  inventoryCountSnapshots as snapshots,
  inventoryCountObservations as observations,
  inventoryCountReviewEvents as events,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { executeCommand } from "@/modules/operations/command";
import type { OperationalContext } from "@/modules/operations/types";
import { readCountCapture } from "./capture-queries";
import { assertCurrentCountManifest } from "./scope";
import {
  countSnapshotMatches,
  isCurrentCountDay,
  lockCountCapture,
  readCountStockStates,
  startCountEntry,
  type CountEntry,
  type CountSession,
  type CountSnapshot,
  type CountStockState,
} from "./snapshot";
import { normalizeCountQuantity } from "./validation";
import type { CountCaptureDTO } from "./types";

export const startCountMeasurementSchema = z
  .object({
    requestId: z.uuid(),
    sessionId: z.uuid(),
    entryId: z.uuid(),
    expectedRevision: z.number().int().positive(),
    expectedSessionRevision: z.number().int().positive(),
  })
  .strict();
export const saveCountDraftSchema = startCountMeasurementSchema
  .extend({
    stockToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    input: z.string().max(80),
    inputUnit: z.string().min(1).max(100),
    remainderInput: z.string().max(80).default(""),
    note: z.string().max(2000).default(""),
    conversionRevision: z.number().int().positive(),
  })
  .strict();
export const saveCountDeclarationSchema = z
  .object({
    requestId: z.uuid(),
    sessionId: z.uuid(),
    expectedRevision: z.number().int().positive(),
    pendingMovements: z.boolean().nullable(),
    pendingMovementsNote: z.string().max(2000),
  })
  .strict();
export const validateCountSessionSchema = z
  .object({
    requestId: z.uuid(),
    sessionId: z.uuid(),
    expectedRevision: z.number().int().positive(),
    expectedManifestRevision: z.number().int().positive(),
  })
  .strict();
export type StartCountMeasurementInput = z.infer<
  typeof startCountMeasurementSchema
>;
export type SaveCountDraftInput = z.infer<typeof saveCountDraftSchema>;
export type SaveCountDeclarationInput = z.infer<
  typeof saveCountDeclarationSchema
>;
export type ValidateCountSessionInput = z.infer<
  typeof validateCountSessionSchema
>;
export type CountRecountRequired = {
  status: "recount_required";
  affectedEntryIds: string[];
  capture: CountCaptureDTO;
};
export type SaveCountDraftResult =
  { status: "saved"; capture: CountCaptureDTO } | CountRecountRequired;
export type RevalidateCountSessionResult = {
  status: "valid" | "recount_required";
  affectedEntryIds: string[];
  capture: CountCaptureDTO;
};
export type CountCaptureCoverage = {
  required: number;
  observed: number;
  excluded: number;
  complete: boolean;
};
export type SubmitCountSessionResult =
  | {
      sessionId: string;
      status: "submitted";
      revision: number;
      coverage: CountCaptureCoverage;
    }
  | CountRecountRequired;

export async function startCountMeasurement(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = startCountMeasurementSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-start",
    input,
    (tx, ctx) => startCountEntry(tx, ctx, input.entryId, input),
    { isolationLevel: "read committed" },
  );
}

async function advanceSession(tx: Tx, session: CountSession) {
  const [saved] = await tx
    .update(sessions)
    .set({ revision: session.revision + 1, updatedAt: new Date() })
    .where(
      and(eq(sessions.id, session.id), eq(sessions.branchId, session.branchId)),
    )
    .returning();
  return saved;
}

export async function saveCountDraft(db: AppDb, actor: Actor, raw: unknown) {
  const input = saveCountDraftSchema.parse(raw);
  return executeCommand<SaveCountDraftResult>(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-draft",
    input,
    async (tx, ctx) => {
      const locked = await lockCountCapture(
        tx,
        ctx,
        input.sessionId,
        input.expectedSessionRevision,
      );
      const entry = locked.entries.find((row) => row.id === input.entryId);
      if (!entry)
        throw new AppError(
          "NOT_FOUND",
          "La fila no está disponible en este control.",
          404,
        );
      if (entry.revision !== input.expectedRevision)
        throw new AppError(
          "COUNT_ENTRY_CHANGED",
          "La fila cambió. Actualizá antes de guardar.",
          409,
        );
      const [snapshot] = await tx
        .select()
        .from(snapshots)
        .where(
          and(
            eq(snapshots.token, input.stockToken),
            eq(snapshots.entryId, entry.id),
            eq(snapshots.sessionId, locked.session.id),
            eq(snapshots.branchId, ctx.branchId),
            eq(snapshots.actorId, ctx.actorId),
          ),
        );
      if (
        !snapshot ||
        snapshot.entryRevision !== entry.revision ||
        snapshot.id === entry.currentSnapshotId
      )
        throw new AppError(
          "COUNT_MEASUREMENT_REQUIRED",
          "Iniciá una medición nueva antes de cambiar esta fila.",
          409,
        );
      const conversion = entry.conversions.find(
        (row) =>
          row.unit === input.inputUnit &&
          row.revision === input.conversionRevision,
      );
      if (!conversion)
        throw new AppError(
          "COUNT_CONVERSION_CHANGED",
          "La unidad o presentación cambió. Actualizá la fila antes de medir.",
          409,
        );
      const quantity = normalizeCountQuantity(
        input.input,
        input.inputUnit,
        entry.baseUnit,
        conversion,
        input.remainderInput,
      );
      const states = await readCountStockStates(
        tx,
        ctx,
        [entry],
        locked.entries,
      );
      const valid =
        countSnapshotMatches(snapshot, states.get(entry.id)!) &&
        (await isCurrentCountDay(tx, ctx, locked.session));
      await tx
        .update(entries)
        .set({
          draftQuantity: quantity,
          draftInput: input.input,
          draftUnit: input.inputUnit,
          draftConversion: conversion,
          draftRemainder: input.remainderInput,
          note: input.note,
          measuredBy: quantity === null ? null : ctx.actorId,
          measuredAt: quantity === null ? null : new Date(),
          currentSnapshotId: snapshot.id,
          revision: entry.revision + 1,
          updatedAt: new Date(),
        })
        .where(
          and(eq(entries.id, entry.id), eq(entries.branchId, ctx.branchId)),
        );
      if (!valid)
        // Bind the explicitly supplied measurement first (required by the DB
        // evidence guard), then mark it stale without changing its saved text.
        await tx
          .update(entries)
          .set({ currentSnapshotId: null })
          .where(
            and(eq(entries.id, entry.id), eq(entries.branchId, ctx.branchId)),
          );
      const session = await advanceSession(tx, locked.session);
      const capture = await readCountCapture(tx, ctx, session);
      return valid
        ? { status: "saved", capture }
        : { status: "recount_required", affectedEntryIds: [entry.id], capture };
    },
    { isolationLevel: "read committed" },
  );
}

export async function saveCountDeclaration(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = saveCountDeclarationSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-declaration",
    input,
    async (tx, ctx) => {
      const { session } = await lockCountCapture(
        tx,
        ctx,
        input.sessionId,
        input.expectedRevision,
      );
      const [saved] = await tx
        .update(sessions)
        .set({
          pendingMovements: input.pendingMovements,
          pendingMovementsNote: input.pendingMovementsNote,
          revision: session.revision + 1,
          updatedAt: new Date(),
        })
        .where(
          and(eq(sessions.id, session.id), eq(sessions.branchId, ctx.branchId)),
        )
        .returning();
      return readCountCapture(tx, ctx, saved);
    },
    { isolationLevel: "read committed" },
  );
}

async function validateSavedMeasurements(
  tx: Tx,
  rows: readonly CountEntry[],
  states: Map<string, CountStockState>,
  currentDay: boolean,
): Promise<{
  affectedEntryIds: string[];
  bySnapshot: Map<string, CountSnapshot>;
}> {
  const ids = rows.flatMap((row) =>
    row.currentSnapshotId ? [row.currentSnapshotId] : [],
  );
  const savedSnapshots = ids.length
    ? await tx.select().from(snapshots).where(inArray(snapshots.id, ids))
    : [];
  const bySnapshot = new Map(
    savedSnapshots.map((snapshot) => [snapshot.id, snapshot]),
  );
  const affectedEntryIds = rows
    .filter((row) => {
      if (row.draftQuantity === null) return false;
      const snapshot = row.currentSnapshotId
        ? bySnapshot.get(row.currentSnapshotId)
        : undefined;
      return (
        !currentDay ||
        !snapshot ||
        snapshot.actorId !== row.measuredBy ||
        !countSnapshotMatches(snapshot, states.get(row.id)!)
      );
    })
    .map((row) => row.id);
  return { affectedEntryIds, bySnapshot };
}

async function retainStaleDrafts(
  tx: Tx,
  ctx: OperationalContext,
  session: CountSession,
  rows: readonly CountEntry[],
  affectedEntryIds: readonly string[],
) {
  const changed = rows.filter(
    (row) =>
      affectedEntryIds.includes(row.id) && row.currentSnapshotId !== null,
  );
  for (const row of changed)
    await tx
      .update(entries)
      .set({
        currentSnapshotId: null,
        revision: row.revision + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(entries.id, row.id), eq(entries.branchId, ctx.branchId)));
  const current = changed.length ? await advanceSession(tx, session) : session;
  return readCountCapture(tx, ctx, current);
}

export async function revalidateCountSession(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = validateCountSessionSchema.parse(raw);
  return executeCommand<RevalidateCountSessionResult>(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-revalidate",
    input,
    async (tx, ctx) => {
      const locked = await lockCountCapture(
        tx,
        ctx,
        input.sessionId,
        input.expectedRevision,
      );
      if (locked.session.manifestRevision !== input.expectedManifestRevision)
        throw new AppError(
          "COUNT_SCOPE_CHANGED",
          "Actualizá la lista del control antes de continuar.",
          409,
        );
      const states = await readCountStockStates(tx, ctx, locked.entries);
      const { affectedEntryIds } = await validateSavedMeasurements(
        tx,
        locked.entries,
        states,
        await isCurrentCountDay(tx, ctx, locked.session),
      );
      const capture = await retainStaleDrafts(
        tx,
        ctx,
        locked.session,
        locked.entries,
        affectedEntryIds,
      );
      return {
        status: affectedEntryIds.length ? "recount_required" : "valid",
        affectedEntryIds,
        capture,
      };
    },
    { isolationLevel: "read committed" },
  );
}

export async function submitCountSession(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = validateCountSessionSchema.parse(raw);
  return executeCommand<SubmitCountSessionResult>(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-submit",
    input,
    async (tx, ctx, operationId) => {
      const locked = await lockCountCapture(
        tx,
        ctx,
        input.sessionId,
        input.expectedRevision,
      );
      const states = await readCountStockStates(tx, ctx, locked.entries);
      await assertCurrentCountManifest(
        tx,
        ctx.branchId,
        locked.session.id,
        input.expectedManifestRevision,
      );
      const { affectedEntryIds, bySnapshot } = await validateSavedMeasurements(
        tx,
        locked.entries,
        states,
        await isCurrentCountDay(tx, ctx, locked.session),
      );
      if (affectedEntryIds.length)
        return {
          status: "recount_required",
          affectedEntryIds,
          capture: await retainStaleDrafts(
            tx,
            ctx,
            locked.session,
            locked.entries,
            affectedEntryIds,
          ),
        };
      const required = locked.entries.filter((row) => row.required);
      if (
        !locked.entries.length ||
        required.some(
          (row) =>
            row.draftQuantity === null ||
            !row.currentSnapshotId ||
            !row.measuredBy ||
            !row.measuredAt ||
            !row.draftConversion ||
            row.draftInput === null ||
            !row.draftUnit,
        )
      )
        throw new AppError(
          "COUNT_INCOMPLETE",
          "Completá todas las filas requeridas antes de enviar.",
          409,
        );
      if (
        locked.session.pendingMovements === null ||
        (locked.session.pendingMovements &&
          locked.session.pendingMovementsNote.trim().length < 3)
      )
        throw new AppError(
          "COUNT_DECLARATION_REQUIRED",
          "Confirmá si quedan movimientos físicos pendientes y describilos si corresponde.",
          400,
        );
      const measured = locked.entries.filter(
        (row) => row.draftQuantity !== null,
      );
      const coverage: CountCaptureCoverage = {
        required: required.length,
        observed: measured.length,
        excluded: locked.entries.filter(
          (row) => !row.required && row.draftQuantity === null,
        ).length,
        complete: measured.length === locked.entries.length,
      };
      for (const entry of measured) {
        const snapshot = bySnapshot.get(entry.currentSnapshotId!)!;
        // A later amendment is not a later physical count. Also exclude physical
        // measurements taken AFTER this row but submitted before it.
        const [previous] = await tx
          .select({ id: observations.id })
          .from(observations)
          .innerJoin(
            sessions,
            and(
              eq(sessions.id, observations.sessionId),
              eq(sessions.branchId, observations.branchId),
            ),
          )
          .where(
            and(
              eq(observations.branchId, ctx.branchId),
              eq(observations.itemId, entry.itemId),
              eq(observations.locationId, entry.locationId),
              eq(observations.kind, "measurement"),
              eq(sessions.status, "submitted"),
              lte(observations.measuredAt, entry.measuredAt!),
              lte(observations.cutoffSequence, snapshot.cutoffSequence),
            ),
          )
          .orderBy(desc(observations.measuredAt), desc(observations.sequence))
          .limit(1);
        await tx.insert(observations).values({
          entryId: entry.id,
          sessionId: locked.session.id,
          branchId: ctx.branchId,
          itemId: entry.itemId,
          locationId: entry.locationId,
          snapshotId: snapshot.id,
          manifestRevision: locked.session.manifestRevision,
          previousObservationId: previous?.id ?? null,
          quantity: entry.draftQuantity!,
          inputText: entry.draftInput!,
          inputUnit: entry.draftUnit!,
          conversion: entry.draftConversion!,
          remainderInput: entry.draftRemainder ?? "",
          measuredBy: entry.measuredBy!,
          measuredAt: entry.measuredAt!,
          recordedBy: ctx.actorId,
          cutoffSequence: snapshot.cutoffSequence,
          note: entry.note,
        });
      }
      const revision = locked.session.revision + 1;
      await tx.insert(events).values({
        branchId: ctx.branchId,
        sessionId: locked.session.id,
        sessionRevision: revision,
        operationId,
        kind: "session_submitted",
        actorId: ctx.actorId,
        reason: "Control enviado",
        data: { manifestRevision: locked.session.manifestRevision, coverage },
      });
      await tx
        .update(sessions)
        .set({
          status: "submitted",
          revision,
          submittedBy: ctx.actorId,
          submittedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(sessions.id, locked.session.id),
            eq(sessions.branchId, ctx.branchId),
          ),
        );
      return {
        sessionId: locked.session.id,
        status: "submitted",
        revision,
        coverage,
      };
    },
    { isolationLevel: "read committed" },
  );
}
