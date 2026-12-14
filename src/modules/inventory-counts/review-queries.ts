import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import {
  inventoryCountSessions as sessions,
  inventoryCountEntries as entries,
  inventoryCountObservations as observations,
  inventoryCountComparisons as comparisons,
  inventoryCountComparisonMovements as members,
  inventoryCountReviewEvents as events,
} from "@/db/inventory-count-schema";
import { requireCountAdministrator } from "./access";
import {
  buildCountComparison,
  projectCountComparison,
  countInvestigationState,
  type CountReviewComparisonDTO,
  type PersistedCountComparisonEvidence,
  type CountInvestigationState,
} from "./comparison";
import type { CountCaptureStatus, CountReviewEventKind } from "./types";
import { integer, safeScaled, six } from "@/modules/inventory/decimal";

const decimal = z.string().regex(/^-?\d+\.\d{6}$/);
const sequence = z.string().regex(/^\d+$/);
const nullableId = z.string().nullable();
const investigation = z.enum([
  "pending",
  "reviewed",
  "resolved",
  "unresolved",
  "disputed",
]);
const reference = z.object({
  observationId: z.string(),
  originalObservationId: z.string(),
  observedQuantity: decimal,
  measuredAt: z.iso.datetime(),
  measuredBy: z.string(),
  reviewState: investigation,
});
const movement = z.object({
  movementId: z.string(),
  branchId: z.string(),
  itemId: z.string(),
  locationId: z.string(),
  sequence,
  operationId: z.string(),
  documentId: z.string(),
  documentKind: z.string(),
  action: z.string(),
  quantity: decimal,
  reason: z.string().nullable(),
  receivedOn: z.string().nullable().optional(),
  recordedAt: z.iso.datetime().optional(),
  category: z.enum([
    "receipt",
    "sale_consumption",
    "direct_dispatch",
    "physical_return",
    "production_input",
    "production_output",
    "transfer_in",
    "transfer_out",
    "waste",
    "internal_use",
    "accounting",
    "unclassified",
  ]),
  disposition: z.enum([
    "physical",
    "accounting",
    "covered_by_observation",
    "physical_interval",
    "excluded",
  ]),
  physicalQuantity: decimal,
  attributionId: nullableId,
  attributionVersion: z.number().int().positive().nullable(),
  limitations: z.array(z.string()),
});
const saleEvent = z.object({
  eventId: z.string(),
  operationId: z.string(),
  action: z.string(),
  quantity: z.number().int(),
  revision: z.number().int(),
});
const saleReservation = z.object({
  allocationId: z.string(),
  itemId: z.string(),
  allocated: decimal,
  consumed: decimal,
  released: decimal,
});
const saleEvidence = z.object({
  saleId: z.string(),
  saleNumber: z.number().int(),
  orderId: z.string(),
  saleLineId: z.string(),
  name: z.string(),
  lineKind: z.string(),
  parentLineId: nullableId,
  recipeVersionId: nullableId,
  compositionStatus: z.string(),
  quantity: z.number().int(),
  documentId: nullableId,
  mode: z.enum(["recipe", "direct"]).nullable(),
  financialStatus: z.string(),
  components: z.array(
    z.object({
      itemId: z.string(),
      name: z.string(),
      baseUnit: z.string(),
      quantity: decimal,
      stockTracked: z.boolean(),
    }),
  ),
  modifiers: z.array(
    z.object({
      groupName: z.string(),
      optionName: z.string(),
      count: z.number().int(),
      instruction: z.string().nullable(),
    }),
  ),
  events: z.array(saleEvent),
  reservationsAtCutoff: z.array(saleReservation),
  interval: z
    .object({
      reservationsAtBaseline: z.array(saleReservation).nullable(),
      movementIds: z.array(z.string()),
      legacyContext: z.boolean(),
      ambiguousExecutionIds: z.array(z.string()),
    })
    .optional(),
  returnDocumentIds: z.array(z.string()),
  unresolvedCancellation: z.boolean(),
  executions: z.array(
    saleEvent.extend({
      consumes: z.boolean(),
      components: z.array(
        z.object({
          itemId: z.string(),
          expectedQuantity: decimal.nullable(),
          recordedQuantity: decimal,
          coherent: z.boolean().nullable(),
          movementIds: z.array(z.string()),
        }),
      ),
    }),
  ),
  pendingQuantity: decimal,
  physicalReturns: z.array(
    z.object({ movementId: z.string(), itemId: z.string(), quantity: decimal }),
  ),
  limitations: z.array(z.string()),
});
const documentEvidence = z.object({
  documentId: z.string(),
  kind: z.string(),
  receiptId: nullableId,
  receivedOn: z.string().nullable(),
  saleLineId: nullableId,
  saleId: nullableId,
  productionOrderId: nullableId,
  transferId: nullableId,
  adjustmentId: nullableId,
  internalUseId: nullableId,
  returnId: nullableId,
  production: z
    .object({
      recipeVersionId: z.string(),
      outputItemId: z.string(),
      plannedQuantity: decimal,
      actualQuantity: decimal.nullable(),
      stateAtRead: z.string(),
      components: z.array(z.object({ itemId: z.string(), quantity: decimal })),
    })
    .nullable(),
});
const evidenceSchema = z.object({
  complete: z.boolean(),
  pendingMovements: z.boolean(),
  provisionalBaseline: z.boolean(),
  limitations: z.array(z.string()),
  classificationPolicyVersion: z.literal(1),
  interval: z.object({
    baselineObservationId: nullableId,
    observationId: z.string(),
    cutoffStart: sequence.nullable(),
    cutoffEnd: sequence,
    startAt: z.iso.datetime().nullable(),
    endAt: z.iso.datetime(),
    elapsedDays: z.number().nonnegative().nullable(),
  }),
  valuationKnown: z.boolean(),
  costReference: z.object({
    unitCost: decimal.nullable(),
    method: z.enum(["weighted_average_at_cutoff", "unknown"]),
    asOf: z.iso.datetime().nullable(),
  }),
  toleranceReference: z.object({
    absoluteQuantity: decimal,
    relativePercent: decimal,
    settingsRevision: z.number().int().positive(),
  }),
  movements: z.array(movement),
  baselinePendingMovementsNote: z.string().nullable(),
  pendingMovementsNote: z.string().nullable(),
  physicalNetMovement: decimal,
  accountingNetMovement: decimal,
  documentedWaste: decimal,
  documentedInternalUse: decimal,
  estimatedPeriodDifferenceValue: decimal.nullable(),
  estimatedBookAdjustmentValue: decimal.nullable(),
  effectiveTolerance: decimal.nullable(),
  withinTolerance: z.boolean().nullable(),
  evidenceReadAt: z.iso.datetime(),
  subject: z.object({
    entryId: z.string(),
    itemId: z.string(),
    locationId: z.string(),
    itemName: z.string(),
    locationName: z.string(),
    baseUnit: z.enum(["g", "ml", "unit"]),
  }),
  observation: reference,
  baseline: reference.nullable(),
  latestReviewEventSequence: sequence.nullable(),
  sales: z.object({
    lines: z.array(saleEvidence),
    limitations: z.array(z.string()),
  }),
  documents: z.array(documentEvidence),
});

function invalidEvidence(): never {
  throw new AppError(
    "COUNT_EVIDENCE_INVALID",
    "La evidencia del control requiere revisión.",
    409,
  );
}
/** Parse the persisted policy version explicitly. Unknown versions or malformed
 * evidence must not silently fall back to current recipes, stock or costs. */
export function readCountComparisonEvidence(
  value: unknown,
): PersistedCountComparisonEvidence {
  const parsed = evidenceSchema.safeParse(value);
  if (!parsed.success) invalidEvidence();
  return parsed.data;
}
export type CountReviewEventDTO = {
  eventId: string;
  sequence: string;
  kind: CountReviewEventKind;
  entryId: string | null;
  observationId: string | null;
  relatedSessionId: string | null;
  actorId: string;
  createdAt: string;
  reason: string;
  evidence: string | null;
  status: CountInvestigationState | null;
};
export type CountReviewDetailsDTO = {
  sessionId: string;
  branchId: string;
  openingDate: string;
  status: CountCaptureStatus;
  comparisons: (CountReviewComparisonDTO & {
    investigationState: CountInvestigationState;
  })[];
  history: CountReviewComparisonDTO[];
  reviewEvents: CountReviewEventDTO[];
};

/** Fresh authorization precedes all private reads and first-view publication.
 * Existing published evidence is projected as stored, never recalculated just
 * because a recipe, book balance, payment or document state changed later. */
export async function getCountReview(
  db: AppDb,
  actor: Actor,
  sessionId: string,
): Promise<CountReviewDetailsDTO> {
  return db.transaction(
    async (tx) => {
      const ctx = await requireCountAdministrator(tx, actor);
      const [session] = await tx
        .select()
        .from(sessions)
        .where(
          and(eq(sessions.id, sessionId), eq(sessions.branchId, ctx.branchId)),
        )
        .for("update");
      if (!session)
        throw new AppError(
          "NOT_FOUND",
          "El control no está disponible en esta sucursal.",
          404,
        );
      const observationRows = await tx
        .select()
        .from(observations)
        .where(
          and(
            eq(observations.sessionId, session.id),
            eq(observations.branchId, ctx.branchId),
          ),
        )
        .orderBy(asc(observations.entryId), desc(observations.version));
      const effective = new Map<string, typeof observations.$inferSelect>();
      for (const observation of observationRows)
        if (!effective.has(observation.entryId))
          effective.set(observation.entryId, observation);
      let stored = await tx
        .select()
        .from(comparisons)
        .where(
          and(
            eq(comparisons.sessionId, session.id),
            eq(comparisons.branchId, ctx.branchId),
            isNotNull(comparisons.publishedAt),
          ),
        )
        .orderBy(asc(comparisons.entryId), desc(comparisons.version));
      let built = false;
      for (const observation of effective.values()) {
        if (
          !stored.some(
            (comparison) => comparison.observationId === observation.id,
          )
        ) {
          await buildCountComparison(tx, ctx, observation.id);
          built = true;
        }
      }
      if (built)
        stored = await tx
          .select()
          .from(comparisons)
          .where(
            and(
              eq(comparisons.sessionId, session.id),
              eq(comparisons.branchId, ctx.branchId),
              isNotNull(comparisons.publishedAt),
            ),
          )
          .orderBy(asc(comparisons.entryId), desc(comparisons.version));
      const membership = await tx
        .select({ member: members })
        .from(members)
        .innerJoin(
          comparisons,
          and(
            eq(comparisons.id, members.comparisonId),
            eq(comparisons.branchId, members.branchId),
          ),
        )
        .where(
          and(
            eq(comparisons.sessionId, session.id),
            eq(comparisons.branchId, ctx.branchId),
            isNotNull(comparisons.publishedAt),
          ),
        );
      const reviewRows = await tx
        .select()
        .from(events)
        .where(
          and(
            eq(events.sessionId, session.id),
            eq(events.branchId, ctx.branchId),
          ),
        )
        .orderBy(desc(events.sequence));
      const history = stored.map((row) => {
        const evidence = readCountComparisonEvidence(row.coverage);
        const links = membership
          .filter(({ member }) => member.comparisonId === row.id)
          .map(({ member }) => member);
        if (
          evidence.subject.entryId !== row.entryId ||
          evidence.subject.itemId !== row.itemId ||
          evidence.subject.locationId !== row.locationId ||
          evidence.observation.observationId !== row.observationId ||
          evidence.observation.observedQuantity !== row.observedQuantity ||
          evidence.baseline?.observationId !==
            (row.baselineObservationId ?? undefined) ||
          evidence.interval.cutoffStart !==
            (row.cutoffStart?.toString() ?? null) ||
          evidence.interval.cutoffEnd !== row.cutoffEnd.toString() ||
          links.length !== row.movementCount ||
          links.length !== evidence.movements.length ||
          new Set(evidence.movements.map((movement) => movement.movementId))
            .size !== links.length
        )
          invalidEvidence();
        for (const movement of evidence.movements) {
          const link = links.find(
            (member) => member.movementId === movement.movementId,
          );
          if (
            !link ||
            link.sequence.toString() !== movement.sequence ||
            link.disposition !== movement.disposition ||
            link.attributionId !== movement.attributionId ||
            movement.branchId !== row.branchId ||
            movement.itemId !== row.itemId ||
            movement.locationId !== row.locationId
          )
            invalidEvidence();
        }
        return projectCountComparison(row, evidence);
      });
      const latest = new Map<string, CountReviewComparisonDTO>();
      for (const comparison of history)
        if (!latest.has(comparison.entryId))
          latest.set(comparison.entryId, comparison);
      return {
        sessionId: session.id,
        branchId: ctx.branchId,
        openingDate: session.openingDate,
        status: session.status,
        comparisons: [...latest.values()]
          .map((comparison) => ({
            ...comparison,
            investigationState: effective.has(comparison.entryId)
              ? countInvestigationState(
                  reviewRows,
                  effective.get(comparison.entryId)!,
                )
              : "pending",
          }))
          .sort(
            (a, b) =>
              a.itemName.localeCompare(b.itemName) ||
              a.locationName.localeCompare(b.locationName) ||
              a.entryId.localeCompare(b.entryId),
          ),
        history,
        reviewEvents: reviewRows.map((event) => ({
          eventId: event.id,
          sequence: event.sequence.toString(),
          kind: event.kind,
          entryId: event.entryId,
          observationId: event.observationId,
          relatedSessionId: event.relatedSessionId,
          actorId: event.actorId,
          createdAt: event.createdAt.toISOString(),
          reason: event.reason,
          evidence: event.evidence,
          status: investigation.safeParse(event.data.status).success
            ? (event.data.status as CountInvestigationState)
            : null,
        })),
      };
    },
    { isolationLevel: "read committed" },
  );
}

export type CountReviewListRow = {
  sessionId: string;
  branchId: string;
  openingDate: string;
  kind: "opening" | "recount";
  status: CountCaptureStatus;
  assignedTo: string;
  submittedAt: string | null;
  requiredCount: number;
  observedCount: number;
  pendingComparisonCount: number;
  comparableCount: number;
  conclusiveCount: number;
  provisionalCount: number;
  shortageCount: number;
  surplusCount: number;
  knownValuedCount: number;
  unknownValuedCount: number;
  /** Known estimated portion; unknownValuedCount identifies missing coverage. */
  estimatedShortageValue: string | null;
};
export type CountReviewListDTO = {
  branchId: string;
  rows: CountReviewListRow[];
  total: number;
};
const listFilters = z
  .object({
    branchId: z.uuid().optional(),
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
    itemId: z.uuid().optional(),
  })
  .strict()
  .refine(
    (filter) =>
      !filter.dateFrom || !filter.dateTo || filter.dateFrom <= filter.dateTo,
  );

/** Private list queries only published analysis; opening the list does not
 * silently create comparisons or turn a draft/exception into a complete count. */
export async function listCountReviews(
  db: AppDb,
  actor: Actor,
  raw: unknown = {},
): Promise<CountReviewListDTO> {
  return db.transaction(
    async (tx) => {
      const ctx = await requireCountAdministrator(tx, actor);
      const parsed = listFilters.safeParse(raw);
      if (!parsed.success)
        throw new AppError(
          "VALIDATION",
          "Revisá los filtros del control.",
          400,
        );
      const filter = parsed.data;
      if (filter.branchId && filter.branchId !== ctx.branchId)
        throw new AppError(
          "NOT_FOUND",
          "El control no está disponible en esta sucursal.",
          404,
        );
      const sessionRows = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.branchId, ctx.branchId),
            filter.dateFrom
              ? gte(sessions.openingDate, filter.dateFrom)
              : undefined,
            filter.dateTo
              ? lte(sessions.openingDate, filter.dateTo)
              : undefined,
            filter.itemId
              ? sql`exists (select 1 from ${entries} where ${entries.sessionId}=${sessions.id} and ${entries.branchId}=${sessions.branchId} and ${entries.itemId}=${filter.itemId})`
              : undefined,
          ),
        )
        .orderBy(
          desc(sessions.openingDate),
          desc(sessions.createdAt),
          asc(sessions.id),
        );
      if (!sessionRows.length)
        return { branchId: ctx.branchId, rows: [], total: 0 };
      const sessionIds = sessionRows.map((session) => session.id);
      const entryRows = await tx
        .select()
        .from(entries)
        .where(
          and(
            eq(entries.branchId, ctx.branchId),
            inArray(entries.sessionId, sessionIds),
            filter.itemId ? eq(entries.itemId, filter.itemId) : undefined,
          ),
        );
      const observationRows = await tx
        .select()
        .from(observations)
        .where(
          and(
            eq(observations.branchId, ctx.branchId),
            inArray(observations.sessionId, sessionIds),
            filter.itemId ? eq(observations.itemId, filter.itemId) : undefined,
          ),
        )
        .orderBy(desc(observations.version));
      const comparisonRows = await tx
        .select()
        .from(comparisons)
        .where(
          and(
            eq(comparisons.branchId, ctx.branchId),
            inArray(comparisons.sessionId, sessionIds),
            isNotNull(comparisons.publishedAt),
            filter.itemId ? eq(comparisons.itemId, filter.itemId) : undefined,
          ),
        )
        .orderBy(desc(comparisons.version));
      const latestObservations = new Map<
        string,
        typeof observations.$inferSelect
      >();
      const latestComparisons = new Map<
        string,
        typeof comparisons.$inferSelect
      >();
      for (const row of observationRows)
        if (!latestObservations.has(row.entryId))
          latestObservations.set(row.entryId, row);
      for (const row of comparisonRows)
        if (!latestComparisons.has(row.entryId))
          latestComparisons.set(row.entryId, row);
      const rows = sessionRows.map((session): CountReviewListRow => {
        const scopedEntries = entryRows.filter(
          (row) => row.sessionId === session.id,
        );
        const observed = scopedEntries.filter((row) =>
          latestObservations.has(row.id),
        );
        const current = observed.flatMap((row) => {
          const comparison = latestComparisons.get(row.id);
          return comparison &&
            comparison.observationId === latestObservations.get(row.id)?.id
            ? [comparison]
            : [];
        });
        const comparable = current.filter((row) => row.periodVariance !== null);
        const known = comparable.filter((row) => row.unitCost !== null);
        const shortages = comparable.filter(
          (row) => integer(row.periodVariance!) < 0n,
        );
        const knownShortages = shortages.filter((row) => row.unitCost !== null);
        const shortageValue = knownShortages.reduce((total, row) => {
          const evidence = readCountComparisonEvidence(row.coverage);
          if (evidence.estimatedPeriodDifferenceValue === null)
            invalidEvidence();
          return total - integer(evidence.estimatedPeriodDifferenceValue);
        }, 0n);
        return {
          sessionId: session.id,
          branchId: ctx.branchId,
          openingDate: session.openingDate,
          kind: session.kind,
          status: session.status,
          assignedTo: session.assignedTo,
          submittedAt: session.submittedAt?.toISOString() ?? null,
          requiredCount: scopedEntries.filter((row) => row.required).length,
          observedCount: observed.length,
          pendingComparisonCount: observed.length - current.length,
          comparableCount: comparable.length,
          conclusiveCount: current.filter((row) => row.status === "conclusive")
            .length,
          provisionalCount: current.filter(
            (row) => row.status === "provisional",
          ).length,
          shortageCount: shortages.length,
          surplusCount: comparable.filter(
            (row) => integer(row.periodVariance!) > 0n,
          ).length,
          knownValuedCount: known.length,
          unknownValuedCount: comparable.length - known.length,
          estimatedShortageValue:
            shortages.length > 0 && knownShortages.length === 0
              ? null
              : six(safeScaled(shortageValue, 24)),
        };
      });
      return { branchId: ctx.branchId, rows, total: rows.length };
    },
    { isolationLevel: "read committed" },
  );
}
