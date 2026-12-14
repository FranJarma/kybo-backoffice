import "server-only";
import { and, asc, eq, exists, or } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import {
  inventoryCountEntries as entries,
  inventoryCountObservations as observations,
  inventoryCountSessions as sessions,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import type { OperationalContext } from "@/modules/operations/types";
import {
  countSessionSummary,
  requireCountContext,
  requireCountSessionAccess,
} from "./access";
import { deriveCountSchedule } from "./schedule";
import { readCountSettings } from "./settings";
import type {
  CountCaptureDTO,
  CountCaptureEntryDTO,
  CountSchedule,
} from "./types";

/** The only entry projection used by capture, including persisted command DTOs. */
function captureEntry(row: typeof entries.$inferSelect): CountCaptureEntryDTO {
  return {
    entryId: row.id,
    itemId: row.itemId,
    locationId: row.locationId,
    itemName: row.itemName,
    locationName: row.locationName,
    baseUnit: row.baseUnit,
    conversions: row.conversions.map((conversion) => ({
      kind: conversion.kind,
      unit: conversion.unit,
      label: conversion.label,
      factor: conversion.factor,
      revision: conversion.revision,
      ...(conversion.presentationId
        ? { presentationId: conversion.presentationId }
        : {}),
    })),
    required: row.required,
    exclusionReason: row.exclusionReason,
    input: row.draftInput,
    inputUnit: row.draftUnit,
    remainderInput: row.draftRemainder,
    note: row.note,
    measuredBy: row.measuredBy,
    measuredAt: row.measuredAt?.toISOString() ?? null,
    revision: row.revision,
  };
}

/** Internal: ctx and session must already be authorized by the current command. */
export async function readCountCapture(
  db: AppDb | Tx,
  ctx: OperationalContext,
  session: typeof sessions.$inferSelect,
): Promise<CountCaptureDTO> {
  const formerAssignee =
    ctx.role !== "admin" && session.assignedTo !== ctx.actorId;
  const rows = await db
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.sessionId, session.id),
        eq(entries.branchId, ctx.branchId),
        formerAssignee
          ? exists(
              db
                .select({ id: observations.id })
                .from(observations)
                .where(
                  and(
                    eq(observations.entryId, entries.id),
                    eq(observations.branchId, ctx.branchId),
                    eq(observations.kind, "measurement"),
                    eq(observations.measuredBy, ctx.actorId),
                  ),
                ),
            )
          : undefined,
      ),
    )
    .orderBy(asc(entries.itemName), asc(entries.locationName), asc(entries.id));
  return {
    ...countSessionSummary(session),
    entries: rows.map(captureEntry),
    pendingMovements:
      formerAssignee && session.submittedBy !== ctx.actorId
        ? null
        : session.pendingMovements,
    pendingMovementsNote:
      formerAssignee && session.submittedBy !== ctx.actorId
        ? ""
        : session.pendingMovementsNote,
    submittedAt: session.submittedAt?.toISOString() ?? null,
  };
}

export async function getCountCapture(
  db: AppDb,
  actor: Actor,
  sessionId: string,
): Promise<CountCaptureDTO> {
  return db.transaction(
    async (tx) => {
      const current = await requireCountContext(tx, actor);
      // Keep assignment and draft contents stable across authorization and the
      // separate DTO query. Re-check access after any wait for the session lock.
      await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(
          and(
            eq(sessions.id, sessionId),
            eq(sessions.branchId, current.branchId),
          ),
        )
        .for("share");
      const { ctx, session } = await requireCountSessionAccess(
        tx,
        actor,
        sessionId,
        "declaration",
      );
      return readCountCapture(tx, ctx, session);
    },
    { isolationLevel: "read committed" },
  );
}

export type CountCaptureIndex = {
  timeZone: string;
  schedule: CountSchedule;
  settingsRevision: number;
  current: CountCaptureDTO | null;
  pendingRecounts: CountCaptureDTO[];
  history: CountCaptureDTO[];
};

/** Schedule and own declarations only; settings tolerances never cross here. */
export async function getCountCaptureIndex(
  db: AppDb,
  actor: Actor,
): Promise<CountCaptureIndex> {
  return db.transaction(
    async (tx) => {
      const ctx = await requireCountContext(tx, actor);
      const settings = await readCountSettings(tx, ctx);
      const schedule = deriveCountSchedule(settings, new Date());
      const ownObservation = exists(
        tx
          .select({ id: observations.id })
          .from(observations)
          .where(
            and(
              eq(observations.sessionId, sessions.id),
              eq(observations.branchId, ctx.branchId),
              eq(observations.kind, "measurement"),
              eq(observations.measuredBy, ctx.actorId),
            ),
          ),
      );
      const rows = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.branchId, ctx.branchId),
            ctx.role === "admin"
              ? undefined
              : or(eq(sessions.assignedTo, ctx.actorId), ownObservation),
            or(
              eq(sessions.status, "submitted"),
              and(
                eq(sessions.status, "draft"),
                eq(sessions.openingDate, schedule.openingDate ?? "0001-01-01"),
              ),
              and(eq(sessions.status, "draft"), eq(sessions.kind, "recount")),
            ),
          ),
        )
        // Multi-session review writers use this same ID order. Display order
        // must not determine lock order, including for read-only history.
        .orderBy(asc(sessions.id))
        .for("share");
      rows.sort(
        (a, b) =>
          b.openingDate.localeCompare(a.openingDate) ||
          b.createdAt.getTime() - a.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
      const currentSession = rows.find(
        (row) =>
          row.kind === "opening" &&
          row.openingDate === schedule.openingDate &&
          (ctx.role === "admin" || row.assignedTo === ctx.actorId),
      );
      const history: CountCaptureDTO[] = [];
      for (const row of rows.filter(
        (session) => session.status === "submitted",
      ))
        history.push(await readCountCapture(tx, ctx, row));
      const pendingRecounts: CountCaptureDTO[] = [];
      for (const row of rows.filter(
        (session) =>
          session.status === "draft" &&
          session.kind === "recount" &&
          (ctx.role === "admin" || session.assignedTo === ctx.actorId),
      ))
        pendingRecounts.push(await readCountCapture(tx, ctx, row));
      return {
        timeZone: settings.timeZone,
        schedule,
        settingsRevision: settings.revision,
        current: currentSession
          ? await readCountCapture(tx, ctx, currentSession)
          : null,
        pendingRecounts,
        history,
      };
    },
    { isolationLevel: "read committed" },
  );
}
