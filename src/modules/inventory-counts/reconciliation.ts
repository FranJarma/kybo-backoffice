import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import {
  inventoryCountObservations as observations,
  inventoryCountSnapshots as snapshots,
  inventoryCountReviewEvents as events,
  inventoryCountReconciliations as reconciliations,
  inventoryCountReconciliationLots as reconciliationLots,
} from "@/db/inventory-count-schema";
import { inventoryLots } from "@/db/inventory-schema";
import {
  stockAdjustments,
  stockDocuments,
} from "@/db/inventory-document-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import type { OperationalContext } from "@/modules/operations/types";
import { executeCommand } from "@/modules/operations/command";
import { businessDate } from "@/modules/operations/business-date";
import {
  decimal,
  integer,
  roundedDivision,
  safeQuantity,
  safeScaled,
  SCALE,
  six,
} from "@/modules/inventory/decimal";
import { postMovement, type PostingLeg } from "@/modules/inventory/ledger";
import { requireCountAdministrator } from "./access";
import { countInvestigationState } from "./comparison";
import {
  lockCountReviewContext,
  requireCurrentCountObservation,
  assertCountReviewSequence,
  countReviewConflict,
  type CountReviewContext,
  type CountObservation,
} from "./review-context";
import {
  countSnapshotMatches,
  readCountStockStates,
  type CountStockState,
} from "./snapshot";
import type { CountBaseUnit } from "./types";

const quantityInput = z.string().min(1).max(80);
const reason = z.string().trim().min(3).max(2000);
const previewSchema = z
  .object({ sessionId: z.uuid(), observationId: z.uuid() })
  .strict();
export const reconcileCountObservationSchema = previewSchema
  .extend({
    requestId: z.uuid(),
    /** Immutable observation version, never the session revision. */
    expectedRevision: z.number().int().positive(),
    expectedReviewSequence: z
      .string()
      .regex(/^(?:0|[1-9]\d*)$/)
      .max(30),
    reason,
    lots: z
      .array(
        z
          .object({
            lotId: z.uuid(),
            revision: z.number().int().positive(),
            lotRevision: z.number().int().positive(),
            countedQuantity: quantityInput,
            origin: reason.optional(),
          })
          .strict(),
      )
      .max(10000)
      .refine(
        (rows) => new Set(rows.map((row) => row.lotId)).size === rows.length,
        "No repitas lotes.",
      ),
    excess: z
      .object({
        quantity: quantityInput,
        receivedOn: z.iso.date(),
        expiresOn: z.iso.date().nullable(),
        lotCode: z.string().trim().min(1).max(120).nullable(),
        origin: reason,
        unitCost: quantityInput.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ReconcileCountObservationInput = z.infer<
  typeof reconcileCountObservationSchema
>;
export type CountReconciliationStatus =
  | "ready"
  | "stale"
  | "already_reconciled"
  | "no_adjustment"
  | "disputed"
  | "untracked";
export type CountReconciliationPreview = {
  sessionId: string;
  entryId: string;
  observationId: string;
  expectedRevision: number;
  reviewSequence: string;
  observedQuantity: string;
  bookQuantity: string;
  adjustmentNeeded: string;
  baseUnit: CountBaseUnit;
  status: CountReconciliationStatus;
  canReconcile: boolean;
  lots: {
    lotId: string;
    revision: number;
    lotRevision: number;
    quantity: string;
    reserved: string;
    receivedOn: string;
    expiresOn: string | null;
    lotCode: string | null;
    blocked: boolean;
  }[];
};

const publicReason = "Conciliación de inventario autorizada.";
function distributionConflict(): never {
  countReviewConflict(
    "Indicá la cantidad física de cada lote y el origen de los excedentes. Las correcciones positivas y negativas entre lotes requieren revisar su identificación antes de conciliar.",
    "COUNT_LOT_DISTRIBUTION",
  );
}
function originalId(row: CountObservation): string {
  return row.originalObservationId ?? row.id;
}

/** The complete count context is locked before this function takes the stock
 * scope. A READ COMMITTED statement after the wait sees committed reservations
 * and movements, including reserve/release cycles and net-zero movements. */
async function readReconciliationState(
  tx: Tx,
  ctx: OperationalContext,
  locked: CountReviewContext,
  observation: CountObservation,
) {
  const entry = locked.selected.find((row) => row.id === observation.entryId)!;
  const lineage = locked.observations.filter(
    (row) => originalId(row) === originalId(observation),
  );
  const [existing] = await tx
    .select()
    .from(reconciliations)
    .where(
      and(
        eq(reconciliations.branchId, ctx.branchId),
        inArray(
          reconciliations.observationId,
          lineage.map((row) => row.id),
        ),
      ),
    );
  const [snapshot] = await tx
    .select()
    .from(snapshots)
    .where(
      and(
        eq(snapshots.id, observation.snapshotId),
        eq(snapshots.entryId, entry.id),
        eq(snapshots.branchId, ctx.branchId),
      ),
    );
  if (!snapshot)
    countReviewConflict(
      "La evidencia del corte necesita revisión.",
      "COUNT_EVIDENCE_INVALID",
    );
  const [newestPhysical] = await tx
    .select()
    .from(observations)
    .where(
      and(
        eq(observations.branchId, ctx.branchId),
        eq(observations.itemId, entry.itemId),
        eq(observations.locationId, entry.locationId),
        eq(observations.kind, "measurement"),
      ),
    )
    .orderBy(desc(observations.measuredAt), desc(observations.sequence))
    .limit(1);
  const reviewRows = await tx
    .select()
    .from(events)
    .where(
      and(
        eq(events.branchId, ctx.branchId),
        eq(events.sessionId, observation.sessionId),
      ),
    );
  const state = (await readCountStockStates(tx, ctx, [entry])).get(entry.id)!;
  const lots = state.stockSnapshot.lots.length
    ? await tx
        .select()
        .from(inventoryLots)
        .where(
          and(
            eq(inventoryLots.itemId, entry.itemId),
            inArray(
              inventoryLots.id,
              state.stockSnapshot.lots.map((lot) => lot.lotId),
            ),
          ),
        )
        .orderBy(asc(inventoryLots.id))
    : [];
  const bookQuantity =
    state.stockSnapshot.locationBalance?.quantity ?? "0.000000";
  const adjustment = integer(observation.quantity) - integer(bookQuantity);
  const current =
    countSnapshotMatches(snapshot, state) &&
    newestPhysical?.id === originalId(observation);
  const status: CountReconciliationStatus = existing
    ? "already_reconciled"
    : !entry.stockTracked
      ? "untracked"
      : countInvestigationState(reviewRows, observation) === "disputed"
        ? "disputed"
        : !current
          ? "stale"
          : adjustment === 0n
            ? "no_adjustment"
            : "ready";
  const preview: CountReconciliationPreview = {
    sessionId: observation.sessionId,
    entryId: entry.id,
    observationId: observation.id,
    expectedRevision: observation.version,
    reviewSequence: locked.reviewSequence,
    observedQuantity: observation.quantity,
    bookQuantity,
    adjustmentNeeded: six(adjustment),
    baseUnit: entry.baseUnit,
    status,
    canReconcile: status === "ready",
    lots: state.stockSnapshot.lots.map((row) => {
      const lot = lots.find((candidate) => candidate.id === row.lotId)!;
      return {
        lotId: row.lotId,
        revision: row.locationRevision,
        lotRevision: row.lotRevision,
        quantity: row.quantity,
        reserved: row.reserved,
        receivedOn: lot.receivedOn,
        expiresOn: lot.expiresOn,
        lotCode: lot.lotCode,
        blocked: row.lotBlocked || row.locationBlocked,
      };
    }),
  };
  return { preview, state, entry, existing };
}

/** Private, current stock eligibility. This does not publish or rewrite a
 * historical comparison; it is a separate, explicit administrator action. */
export async function getCountReconciliationPreview(
  db: AppDb,
  actor: Actor,
  raw: unknown,
): Promise<CountReconciliationPreview> {
  const input = previewSchema.parse(raw);
  return db.transaction(
    async (tx) => {
      const ctx = await requireCountAdministrator(tx, actor);
      const locked = await lockCountReviewContext(tx, ctx, input, "scope");
      const observation = locked.selectedObservations.find(
        (row) => row.id === input.observationId,
      );
      if (!observation)
        countReviewConflict(
          "La declaración tiene una versión nueva. Actualizá antes de continuar.",
          "COUNT_OBSERVATION_CHANGED",
        );
      return (await readReconciliationState(tx, ctx, locked, observation))
        .preview;
    },
    { isolationLevel: "read committed" },
  );
}

function incomingForExisting(
  state: CountStockState,
  delta: bigint,
): string | null {
  const valuation = state.stockSnapshot.valuation;
  return !valuation ||
    valuation.value === null ||
    integer(valuation.quantity) === 0n
    ? null
    : six(
        safeScaled(
          roundedDivision(
            integer(valuation.value) * delta,
            integer(valuation.quantity),
          ),
          24,
        ),
      );
}

/** The caller owns one READ COMMITTED command transaction. No top-level adjust
 * command, nested transaction, automatic lot allocation or reservation release. */
export async function reconcileCountEntry(
  tx: Tx,
  adminCtx: OperationalContext,
  operationId: string,
  input: Omit<ReconcileCountObservationInput, "requestId">,
) {
  const ctx = await requireCountAdministrator(tx, {
    id: adminCtx.actorId,
    role: adminCtx.role,
    branchId: adminCtx.branchId,
    accountKind: adminCtx.accountKind,
    sessionId: adminCtx.sessionId,
  });
  const locked = await lockCountReviewContext(tx, ctx, input, "scope");
  const observation = requireCurrentCountObservation(
    locked,
    input.observationId,
    input.expectedRevision,
  );
  // A different idempotency key cannot reconcile an amended copy of the same
  // physical measurement a second time either.
  const lineage = locked.observations.filter(
    (row) => originalId(row) === originalId(observation),
  );
  const [already] = await tx
    .select({ id: reconciliations.id })
    .from(reconciliations)
    .where(
      and(
        eq(reconciliations.branchId, ctx.branchId),
        inArray(
          reconciliations.observationId,
          lineage.map((row) => row.id),
        ),
      ),
    );
  if (already)
    countReviewConflict(
      "Esta medición ya tiene una conciliación. Registrá un recuento físico si necesitás otra medición.",
      "COUNT_ALREADY_RECONCILED",
    );
  assertCountReviewSequence(locked, input.expectedReviewSequence);
  const { preview, state, entry } = await readReconciliationState(
    tx,
    ctx,
    locked,
    observation,
  );
  if (preview.status === "disputed")
    countReviewConflict(
      "Primero revisá la solicitud de corrección o el recuento pendiente.",
      "COUNT_OBSERVATION_DISPUTED",
    );
  if (preview.status === "untracked")
    countReviewConflict(
      "Este insumo no controla existencias en el libro.",
      "COUNT_STOCK_UNTRACKED",
    );
  if (preview.status !== "ready" && preview.status !== "no_adjustment")
    countReviewConflict(
      "La medición ya no representa el stock actual. Solicitá un recuento físico antes de conciliar.",
      "COUNT_RECONCILIATION_STALE",
    );
  if (preview.status === "no_adjustment")
    countReviewConflict(
      "No hay cantidad para ajustar. Registrá la revisión de esta declaración.",
      "COUNT_NO_ADJUSTMENT",
    );
  const delta = integer(preview.adjustmentNeeded);
  const declared = input.lots.map((row) => ({
    ...row,
    countedQuantity: decimal(row.countedQuantity, 6)!,
  }));
  if (
    declared.some(
      (row) => !preview.lots.some((lot) => lot.lotId === row.lotId),
    ) ||
    preview.lots.some(
      (lot) =>
        (integer(lot.quantity) > 0n || integer(lot.reserved) > 0n) &&
        !declared.some((row) => row.lotId === lot.lotId),
    )
  )
    distributionConflict();
  const excess = input.excess
    ? {
        ...input.excess,
        quantity: decimal(input.excess.quantity, 6, true, true)!,
        unitCost:
          input.excess.unitCost === undefined
            ? null
            : decimal(input.excess.unitCost, 6)!,
      }
    : undefined;
  if (
    excess &&
    (excess.receivedOn > businessDate(new Date(), ctx.timeZone) ||
      (excess.expiresOn !== null && excess.expiresOn < excess.receivedOn))
  )
    throw new AppError(
      "VALIDATION",
      "Revisá las fechas del lote identificado.",
      400,
    );
  const total = declared.reduce(
    (sum, row) => sum + integer(row.countedQuantity),
    excess ? integer(excess.quantity) : 0n,
  );
  if (total !== integer(observation.quantity)) distributionConflict();
  const plans: {
    lotId: string;
    delta: bigint;
    incomingValue: string | null;
  }[] = [];
  for (const row of declared) {
    const lot = preview.lots.find(
      (candidate) => candidate.lotId === row.lotId,
    )!;
    if (lot.revision !== row.revision || lot.lotRevision !== row.lotRevision)
      countReviewConflict(
        "Un lote cambió. Volvé a revisar la distribución.",
        "COUNT_RECONCILIATION_STALE",
      );
    if (integer(row.countedQuantity) < integer(lot.reserved))
      countReviewConflict(
        "La cantidad física de un lote es menor que su reserva. Resolvé la reserva documentada antes de conciliar y realizá un recuento nuevo.",
        "COUNT_RESERVED_STOCK",
      );
    const lotDelta = integer(row.countedQuantity) - integer(lot.quantity);
    if (lotDelta === 0n) continue;
    if (lotDelta > 0n !== delta > 0n || (lotDelta > 0n && !row.origin))
      distributionConflict();
    plans.push({
      lotId: row.lotId,
      delta: lotDelta,
      incomingValue:
        lotDelta > 0n ? incomingForExisting(state, lotDelta) : null,
    });
  }
  if (excess && delta < 0n) distributionConflict();
  if (
    plans.reduce(
      (sum, plan) => sum + plan.delta,
      excess ? integer(excess.quantity) : 0n,
    ) !== delta
  )
    distributionConflict();
  // All allocations have been validated before any stock document or lot write.
  const [adjustment] = await tx
    .insert(stockAdjustments)
    .values({
      branchId: ctx.branchId,
      actorId: ctx.actorId,
      kind: "count",
      reason: publicReason,
    })
    .returning();
  const [document] = await tx
    .insert(stockDocuments)
    .values({
      branchId: ctx.branchId,
      kind: "adjustment",
      adjustmentId: adjustment.id,
    })
    .returning();
  if (excess) {
    const [lot] = await tx
      .insert(inventoryLots)
      .values({
        itemId: entry.itemId,
        receivedOn: excess.receivedOn,
        expiresOn: excess.expiresOn,
        lotCode: excess.lotCode,
        initialQuantity: excess.quantity,
        remainingQuantity: excess.quantity,
      })
      .returning();
    const quantity = integer(excess.quantity);
    plans.push({
      lotId: lot.id,
      delta: quantity,
      incomingValue:
        excess.unitCost === null
          ? null
          : six(
              safeScaled(
                roundedDivision(quantity * integer(excess.unitCost), SCALE),
                24,
              ),
            ),
    });
  }
  const legs: PostingLeg[] = plans.map((plan) => ({
    itemId: entry.itemId,
    locationId: entry.locationId,
    lotId: plan.lotId,
    quantity: safeQuantity(plan.delta < 0n ? -plan.delta : plan.delta),
    direction: plan.delta > 0n ? "in" : "out",
    incomingValue: plan.incomingValue,
  }));
  const valued = await postMovement(tx, ctx, {
    operationId,
    documentId: document.id,
    action: "count",
    reason: publicReason,
    legs,
  });
  const [reconciliation] = await tx
    .insert(reconciliations)
    .values({
      branchId: ctx.branchId,
      sessionId: observation.sessionId,
      entryId: entry.id,
      itemId: entry.itemId,
      locationId: entry.locationId,
      observationId: observation.id,
      operationId,
      documentId: document.id,
      adjustmentId: adjustment.id,
      quantity: six(delta),
      actorId: ctx.actorId,
      reason: input.reason,
    })
    .returning();
  await tx
    .insert(reconciliationLots)
    .values(
      plans.map((plan, index) => ({
        reconciliationId: reconciliation.id,
        lotId: plan.lotId,
        branchId: ctx.branchId,
        itemId: entry.itemId,
        locationId: entry.locationId,
        quantity: six(plan.delta),
        value: valued[index].value,
      })),
    );
  const [event] = await tx
    .insert(events)
    .values({
      branchId: ctx.branchId,
      sessionId: observation.sessionId,
      entryId: entry.id,
      observationId: observation.id,
      operationId,
      kind: "reconciled",
      actorId: ctx.actorId,
      reason: input.reason,
      data: {
        reconciliationId: reconciliation.id,
        documentId: document.id,
        quantity: six(delta),
        lots: declared.map((row) => ({
          lotId: row.lotId,
          countedQuantity: row.countedQuantity,
          origin: row.origin ?? null,
        })),
        excess: excess ? { ...excess, lotId: plans.at(-1)!.lotId } : null,
      },
    })
    .returning();
  // Investigation state and the comparison's frozen book gap remain historical.
  return {
    sessionId: observation.sessionId,
    observationId: observation.id,
    reconciliationId: reconciliation.id,
    documentId: document.id,
    status: "reconciled" as const,
    quantity: six(delta),
    reviewSequence: event.sequence.toString(),
  };
}

export async function reconcileCountObservation(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = reconcileCountObservationSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-reconcile",
    input,
    (tx, ctx, operationId) => reconcileCountEntry(tx, ctx, operationId, input),
    { isolationLevel: "read committed" },
  );
}
