import "server-only";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Tx } from "@/db/types";
import {
  inventoryCountEntries as entries,
  inventoryCountSessions as sessions,
  inventoryCountObservations as observations,
  inventoryCountReviewEvents as events,
} from "@/db/inventory-count-schema";
import type { OperationalContext } from "@/modules/operations/types";
import { AppError } from "@/lib/errors";
import { lockCountSettings } from "./settings";
import { buildCountComparison } from "./comparison";

export type CountObservation = typeof observations.$inferSelect;
export type CountReviewContext = Awaited<
  ReturnType<typeof lockCountReviewContext>
>;

export function countReviewConflict(
  message: string,
  code = "COUNT_REVIEW_CHANGED",
): never {
  throw new AppError(code, message, 409);
}
function notFound(): never {
  throw new AppError(
    "NOT_FOUND",
    "La declaración no está disponible en este control.",
    404,
  );
}

/** A fresh UI frontier covers the subject and its linked physical baseline.
 * Explicit action endpoints add their sessions only, never their ancestors.
 * It is separate from the historical frontier sealed in a comparison version. */
export async function readCountReviewSequence(
  tx: Tx,
  branchId: string,
  selected: readonly CountObservation[],
  sessionId: string,
  additionalSessionIds: readonly string[] = [],
): Promise<string> {
  const baselineIds = [
    ...new Set(
      selected.flatMap((row) =>
        row.previousObservationId ? [row.previousObservationId] : [],
      ),
    ),
  ];
  const baselineSessions = baselineIds.length
    ? await tx
        .select({ sessionId: observations.sessionId })
        .from(observations)
        .where(
          and(
            eq(observations.branchId, branchId),
            inArray(observations.id, baselineIds),
          ),
        )
    : [];
  const sessionIds = [
    ...new Set([
      sessionId,
      ...selected.map((row) => row.sessionId),
      ...baselineSessions.map((row) => row.sessionId),
      ...additionalSessionIds,
    ]),
  ];
  const [row] = await tx
    .select({
      sequence: sql<string>`coalesce(max(${events.sequence}),0)::text`,
    })
    .from(events)
    .where(
      and(eq(events.branchId, branchId), inArray(events.sessionId, sessionIds)),
    );
  return row.sequence;
}

/** The branch policy lock serializes discovery with capture and other count
 * writers. Acquire the complete sorted session/entry set before any builder or
 * stock lock; source documents are never locked here. */
export async function lockCountReviewContext(
  tx: Tx,
  ctx: OperationalContext,
  input: {
    sessionId: string;
    observationId?: string;
    entryIds?: readonly string[];
    allowEmptySelection?: boolean;
  },
  impact: "dependents" | "scope" = "dependents",
) {
  await lockCountSettings(tx, ctx.branchId);
  const [source] = await tx
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.id, input.sessionId),
        eq(sessions.branchId, ctx.branchId),
      ),
    );
  if (!source) notFound();
  if (source.status !== "submitted")
    countReviewConflict(
      "El control todavía no fue enviado.",
      "COUNT_NOT_SUBMITTED",
    );
  const [identified] = input.observationId
    ? await tx
        .select()
        .from(observations)
        .where(
          and(
            eq(observations.id, input.observationId),
            eq(observations.sessionId, source.id),
            eq(observations.branchId, ctx.branchId),
          ),
        )
    : [];
  if (input.observationId && !identified) notFound();
  const selectedIds = identified
    ? [identified.entryId]
    : [...new Set(input.entryIds ?? [])];
  if (!selectedIds.length && !input.allowEmptySelection) notFound();
  const selected = selectedIds.length
    ? await tx
        .select()
        .from(entries)
        .where(
          and(
            eq(entries.branchId, ctx.branchId),
            eq(entries.sessionId, source.id),
            inArray(entries.id, selectedIds),
          ),
        )
    : [];
  if (selected.length !== selectedIds.length) notFound();
  const scoped = selected.length
    ? await tx
        .select()
        .from(observations)
        .where(
          and(
            eq(observations.branchId, ctx.branchId),
            or(
              ...selected.map((row) =>
                and(
                  eq(observations.itemId, row.itemId),
                  eq(observations.locationId, row.locationId),
                ),
              ),
            ),
          ),
        )
        .orderBy(desc(observations.version))
    : [];
  const lineageIds = new Set(
    scoped
      .filter((row) => selectedIds.includes(row.entryId))
      .map((row) => row.id),
  );
  const affected = scoped.filter(
    (row) =>
      impact === "scope" ||
      selectedIds.includes(row.entryId) ||
      (row.previousObservationId !== null &&
        lineageIds.has(row.previousObservationId)),
  );
  const baselineIds = new Set(
    affected.flatMap((row) =>
      row.previousObservationId ? [row.previousObservationId] : [],
    ),
  );
  const related = [
    ...affected,
    ...scoped.filter((row) => baselineIds.has(row.id)),
  ];
  const sessionIds = [
    ...new Set([source.id, ...related.map((row) => row.sessionId)]),
  ];
  const lockedSessions = await tx
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.branchId, ctx.branchId),
        inArray(sessions.id, sessionIds),
      ),
    )
    .orderBy(asc(sessions.id))
    .for("update");
  const entryIds = [
    ...new Set([...selectedIds, ...related.map((row) => row.entryId)]),
  ];
  const lockedEntries = entryIds.length
    ? await tx
        .select()
        .from(entries)
        .where(
          and(
            eq(entries.branchId, ctx.branchId),
            inArray(entries.id, entryIds),
          ),
        )
        .orderBy(asc(entries.id))
        .for("update")
    : [];
  const current = entryIds.length
    ? await tx
        .select()
        .from(observations)
        .where(
          and(
            eq(observations.branchId, ctx.branchId),
            inArray(observations.entryId, entryIds),
          ),
        )
        .orderBy(desc(observations.version))
    : [];
  const latest = new Map<string, CountObservation>();
  for (const row of current)
    if (!latest.has(row.entryId)) latest.set(row.entryId, row);
  const affectedIds = new Set(affected.map((row) => row.entryId));
  const selectedObservations = selectedIds.flatMap((id) =>
    latest.has(id) ? [latest.get(id)!] : [],
  );
  return {
    source: lockedSessions.find((row) => row.id === source.id)!,
    selected: lockedEntries.filter((row) => selectedIds.includes(row.id)),
    observations: current,
    selectedObservations,
    affectedObservations: [...latest.values()]
      .filter((row) => affectedIds.has(row.entryId))
      .sort((a, b) => a.entryId.localeCompare(b.entryId)),
    latest,
    reviewSequence: await readCountReviewSequence(
      tx,
      ctx.branchId,
      selectedObservations,
      source.id,
    ),
  };
}

export function assertCountReviewSequence(
  locked: Pick<CountReviewContext, "reviewSequence">,
  expected: string,
): void {
  if (locked.reviewSequence !== expected)
    countReviewConflict(
      "Se agregó información a la revisión. Actualizá antes de confirmar esta decisión.",
    );
}

export function requireCurrentCountObservation(
  locked: CountReviewContext,
  observationId: string,
  expectedRevision: number,
): CountObservation {
  const selected = locked.selectedObservations.find(
    (row) => row.id === observationId,
  );
  if (!selected || selected.version !== expectedRevision)
    countReviewConflict(
      "La declaración tiene una versión nueva. Actualizá antes de continuar.",
      "COUNT_OBSERVATION_CHANGED",
    );
  return selected;
}

export async function rebuildCountReviewComparisons(
  tx: Tx,
  ctx: OperationalContext,
  locked: CountReviewContext,
): Promise<void> {
  for (const row of locked.affectedObservations)
    await buildCountComparison(tx, ctx, row.id);
}
