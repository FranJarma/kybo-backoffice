import "server-only";
import { and, asc, desc, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import type { Tx } from "@/db/types";
import {
  inventoryCountSessions as sessions,
  inventoryCountEntries as entries,
  inventoryCountSnapshots as snapshots,
  inventoryCountObservations as observations,
  inventoryCountReviewEvents as reviewEvents,
  inventoryCountMovementAttributions as attributions,
  inventoryCountComparisons as comparisons,
  inventoryCountComparisonMovements as members,
} from "@/db/inventory-count-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import { stockDocuments, stockReturns } from "@/db/inventory-document-schema";
import { purchaseReceipts } from "@/db/inventory-schema";
import { productionOrders } from "@/db/production-order-schema";
import { saleLines, saleOrders, sales } from "@/db/sales-schema";
import { saleLineComponents, saleLineModifiers } from "@/db/modifier-schema";
import {
  saleLineFulfillments,
  fulfillmentEvents,
} from "@/db/fulfillment-event-schema";
import { stockReservations } from "@/db/reservation-schema";
import { stockResolutions } from "@/db/stock-resolution-schema";
import { items } from "@/db/item-schema";
import type { OperationalContext } from "@/modules/operations/types";
import { businessDate } from "@/modules/operations/business-date";
import { integer, six, safeScaled } from "@/modules/inventory/decimal";
import { AppError } from "@/lib/errors";
import { requireCountAdministrator } from "./access";
import {
  calculateCountComparison,
  type CountComparisonCalculation,
  type CountComparisonEvidence,
  type CountPhysicalObservation,
} from "./comparison-calculation";
import {
  classifyCountMovement,
  latestCountAttributions,
  type CountLedgerMovement,
  type CountTimingAttribution,
} from "./movement-classification";
import {
  inspectCountSaleEvidence,
  type CountSaleEvidence,
  type CountSalesInspection,
} from "./sales-evidence";
import type { CountBaseUnit, CountStockSnapshot } from "./types";

export type CountInvestigationState =
  "pending" | "reviewed" | "resolved" | "unresolved" | "disputed";
export type CountObservationReference = {
  observationId: string;
  originalObservationId: string;
  observedQuantity: string;
  measuredAt: string;
  measuredBy: string;
  reviewState: CountInvestigationState;
};
export type CountDocumentEvidence = {
  documentId: string;
  kind: string;
  receiptId: string | null;
  receivedOn: string | null;
  saleLineId: string | null;
  saleId: string | null;
  productionOrderId: string | null;
  transferId: string | null;
  adjustmentId: string | null;
  internalUseId: string | null;
  returnId: string | null;
  production: {
    recipeVersionId: string;
    outputItemId: string;
    plannedQuantity: string;
    actualQuantity: string | null;
    stateAtRead: string;
    components: { itemId: string; quantity: string }[];
  } | null;
};
export type PersistedCountComparisonEvidence = CountComparisonEvidence & {
  evidenceReadAt: string;
  subject: {
    entryId: string;
    itemId: string;
    locationId: string;
    itemName: string;
    locationName: string;
    baseUnit: CountBaseUnit;
  };
  observation: CountObservationReference;
  baseline: CountObservationReference | null;
  latestReviewEventSequence: string | null;
  sales: CountSalesInspection;
  documents: CountDocumentEvidence[];
};
/** Private admin DTO. No tokens, mutable stock balances or capture projection. */
export type CountReviewComparisonDTO = Omit<
  CountComparisonCalculation,
  "coverage"
> & {
  comparisonId: string;
  entryId: string;
  observationId: string;
  baselineObservationId: string | null;
  itemId: string;
  locationId: string;
  itemName: string;
  locationName: string;
  baseUnit: CountBaseUnit;
  measuredAt: string;
  measuredBy: string;
  baseline: CountObservationReference | null;
  reviewState: CountInvestigationState;
  unitCost: string | null;
  tolerance: string | null;
  createdAt: string;
  publishedAt: string | null;
  coverage: PersistedCountComparisonEvidence;
  /** Existing shared admin contract aliases; never used on the capture surface. */
  version: number;
  expectedQuantity: string | null;
  bookQuantity: string | null;
  periodVariance: string | null;
  bookVariance: string | null;
};

function unavailable(): never {
  throw new AppError(
    "NOT_FOUND",
    "El control no está disponible en esta sucursal.",
    404,
  );
}
function invalidEvidence(): never {
  throw new AppError(
    "COUNT_EVIDENCE_INVALID",
    "La evidencia del control requiere revisión.",
    409,
  );
}
type ObservationRow = typeof observations.$inferSelect;
type EffectiveObservation = ObservationRow & { measurementSequence: bigint };
type ReviewEventRow = typeof reviewEvents.$inferSelect;
type EntryRow = typeof entries.$inferSelect;
type SessionRow = typeof sessions.$inferSelect;

/** Event order is the database sequence under the count writer locks, not a
 * transaction-start timestamp or a random UUID. An open investigation can use
 * a reviewed physical measurement without declaring that shortage resolved. */
export function countInvestigationState(
  events: readonly ReviewEventRow[],
  observation: ObservationRow,
): CountInvestigationState {
  const applicable = events
    .filter((event) => {
      if (event.entryId === observation.entryId) return true;
      if (
        event.observationId !== null &&
        (event.observationId === observation.id ||
          event.observationId === observation.originalObservationId)
      )
        return true;
      return (
        event.sessionId === observation.sessionId &&
        !event.entryId &&
        !event.observationId &&
        Array.isArray(event.data.entryIds) &&
        event.data.entryIds.includes(observation.entryId)
      );
    })
    .sort((a, b) =>
      a.sequence > b.sequence ? -1 : a.sequence < b.sequence ? 1 : 0,
    );
  for (const event of applicable) {
    if (["correction_requested", "recount_created"].includes(event.kind))
      return "disputed";
    if (
      event.kind === "review_recorded" &&
      ["reviewed", "resolved", "unresolved", "disputed"].includes(
        String(event.data.status),
      )
    )
      return event.data.status as CountInvestigationState;
  }
  return "pending";
}
function observationReference(
  observation: ObservationRow,
  state: CountInvestigationState,
): CountObservationReference {
  return {
    observationId: observation.id,
    originalObservationId: observation.originalObservationId ?? observation.id,
    observedQuantity: observation.quantity,
    measuredAt: observation.measuredAt.toISOString(),
    measuredBy: observation.measuredBy,
    reviewState: state,
  };
}
function physicalObservation(
  row: EffectiveObservation,
  entry: EntryRow,
  session: SessionRow,
  state: CountInvestigationState,
): CountPhysicalObservation {
  return {
    branchId: row.branchId,
    itemId: row.itemId,
    locationId: row.locationId,
    observationId: row.id,
    canonicalObservationId: row.originalObservationId ?? row.id,
    observationSequence: row.measurementSequence.toString(),
    cutoffSequence: row.cutoffSequence,
    measuredAt: row.measuredAt.toISOString(),
    localDate: businessDate(row.measuredAt, session.policySnapshot.timeZone),
    baseUnit: entry.baseUnit,
    observedQuantity: row.quantity,
    pendingMovements: session.pendingMovements !== false,
    pendingMovementsNote: session.pendingMovementsNote,
    reviewState:
      state === "pending"
        ? "pending"
        : state === "disputed"
          ? "disputed"
          : "reviewed",
  };
}
async function effectiveObservation(
  tx: Tx,
  branchId: string,
  observationId: string,
): Promise<EffectiveObservation> {
  const [selected] = await tx
    .select()
    .from(observations)
    .where(
      and(
        eq(observations.id, observationId),
        eq(observations.branchId, branchId),
      ),
    );
  if (!selected) unavailable();
  const [effective] = await tx
    .select()
    .from(observations)
    .where(
      and(
        eq(observations.entryId, selected.entryId),
        eq(observations.branchId, branchId),
      ),
    )
    .orderBy(desc(observations.version))
    .limit(1);
  if (!effective.originalObservationId)
    return { ...effective, measurementSequence: effective.sequence };
  const [original] = await tx
    .select()
    .from(observations)
    .where(
      and(
        eq(observations.id, effective.originalObservationId),
        eq(observations.branchId, branchId),
        eq(observations.entryId, effective.entryId),
      ),
    );
  if (!original || original.kind !== "measurement") invalidEvidence();
  return { ...effective, measurementSequence: original.sequence };
}
async function readAttributions(
  tx: Tx,
  observation: ObservationRow,
): Promise<CountTimingAttribution[]> {
  const rows = await tx
    .select({ attribution: attributions, event: reviewEvents })
    .from(attributions)
    .innerJoin(
      reviewEvents,
      and(
        eq(reviewEvents.id, attributions.eventId),
        eq(reviewEvents.branchId, attributions.branchId),
      ),
    )
    .where(
      and(
        eq(attributions.branchId, observation.branchId),
        eq(attributions.itemId, observation.itemId),
        eq(attributions.locationId, observation.locationId),
      ),
    )
    .orderBy(attributions.movementId, attributions.version);
  const referencedIds = [
    ...new Set(
      rows.flatMap(({ attribution: row }) =>
        [
          row.coveredObservationId,
          row.intervalStartObservationId,
          row.intervalEndObservationId,
        ].filter((id): id is string => id !== null),
      ),
    ),
  ];
  const references = referencedIds.length
    ? await tx
        .select()
        .from(observations)
        .where(
          and(
            inArray(observations.id, referencedIds),
            eq(observations.branchId, observation.branchId),
            eq(observations.itemId, observation.itemId),
            eq(observations.locationId, observation.locationId),
          ),
        )
    : [];
  const originalIds = [
    ...new Set(
      references.flatMap((row) =>
        row.originalObservationId &&
        !references.some(
          (reference) => reference.id === row.originalObservationId,
        )
          ? [row.originalObservationId]
          : [],
      ),
    ),
  ];
  if (originalIds.length)
    references.push(
      ...(await tx
        .select()
        .from(observations)
        .where(
          and(
            inArray(observations.id, originalIds),
            eq(observations.branchId, observation.branchId),
            eq(observations.itemId, observation.itemId),
            eq(observations.locationId, observation.locationId),
          ),
        )),
    );
  const reference = (id: string) => {
    const found = references.find((row) => row.id === id);
    if (!found) invalidEvidence();
    return found;
  };
  return rows.map(({ attribution: row, event }) => {
    if (
      event.kind !== "movement_timing_classified" ||
      !event.reason.trim() ||
      !event.evidence?.trim()
    )
      invalidEvidence();
    const covered = row.coveredObservationId
      ? reference(row.coveredObservationId)
      : null;
    return {
      attributionId: row.id,
      movementId: row.movementId,
      version: row.version,
      assignment: row.assignment,
      ...(covered
        ? {
            coveredObservation: {
              observationId: covered.originalObservationId ?? covered.id,
              measuredAt: covered.measuredAt.toISOString(),
              observationSequence: reference(
                covered.originalObservationId ?? covered.id,
              ).sequence.toString(),
            },
          }
        : {}),
      ...(row.intervalStartObservationId
        ? {
            intervalStartObservationId:
              reference(row.intervalStartObservationId).originalObservationId ??
              row.intervalStartObservationId,
          }
        : {}),
      ...(row.intervalEndObservationId
        ? {
            intervalEndObservationId:
              reference(row.intervalEndObservationId).originalObservationId ??
              row.intervalEndObservationId,
          }
        : {}),
      ...(event.data.physicalClassification === "receipt"
        ? { physicalClassification: "receipt" as const }
        : {}),
    };
  });
}

const movementSelection = {
  movementId: stockMovements.id,
  branchId: stockMovements.branchId,
  itemId: stockMovements.itemId,
  locationId: stockMovements.locationId,
  operationId: stockMovements.operationId,
  documentId: stockMovements.documentId,
  documentKind: stockDocuments.kind,
  action: stockMovements.action,
  quantity: stockMovements.quantity,
  reason: stockMovements.reason,
  sequence: sql<string>`${stockMovements.sequence}::text`,
  recordedAt: stockMovements.createdAt,
};
async function readMovementInterval(
  tx: Tx,
  baseline: CountPhysicalObservation | null,
  observation: CountPhysicalObservation,
  timing: CountTimingAttribution[],
) {
  if (!baseline) return [];
  const latest = latestCountAttributions(timing);
  const attributed = [...latest.values()]
    .filter(
      (row) =>
        row.assignment === "physical_interval" &&
        row.intervalStartObservationId ===
          (baseline.canonicalObservationId ?? baseline.observationId) &&
        row.intervalEndObservationId ===
          (observation.canonicalObservationId ?? observation.observationId),
    )
    .map((row) => row.movementId);
  const result = await tx
    .select({ ...movementSelection, receivedOn: purchaseReceipts.receivedOn })
    .from(stockMovements)
    .innerJoin(
      stockDocuments,
      and(
        eq(stockDocuments.id, stockMovements.documentId),
        eq(stockDocuments.branchId, stockMovements.branchId),
      ),
    )
    .leftJoin(
      purchaseReceipts,
      and(
        eq(purchaseReceipts.id, stockDocuments.receiptId),
        eq(purchaseReceipts.branchId, stockMovements.branchId),
      ),
    )
    .where(
      and(
        eq(stockMovements.branchId, observation.branchId),
        eq(stockMovements.itemId, observation.itemId),
        eq(stockMovements.locationId, observation.locationId),
        or(
          and(
            sql`${stockMovements.sequence}>${baseline.cutoffSequence.toString()}::bigint`,
            sql`${stockMovements.sequence}<=${observation.cutoffSequence.toString()}::bigint`,
          ),
          attributed.length
            ? inArray(stockMovements.id, attributed)
            : undefined,
        ),
      ),
    )
    .orderBy(asc(stockMovements.sequence), asc(stockMovements.id));
  return result.map((row): CountLedgerMovement => ({
    ...row,
    sequence: BigInt(row.sequence),
    recordedAt: row.recordedAt.toISOString(),
  }));
}
function productionComponents(
  value: unknown,
): { itemId: string; quantity: string }[] {
  if (
    !value ||
    typeof value !== "object" ||
    !("components" in value) ||
    !Array.isArray(value.components)
  )
    return [];
  return value.components.flatMap((row: unknown) =>
    row &&
    typeof row === "object" &&
    "itemId" in row &&
    "quantity" in row &&
    typeof row.itemId === "string" &&
    typeof row.quantity === "string"
      ? [{ itemId: row.itemId, quantity: row.quantity }]
      : [],
  );
}
async function readDocuments(
  tx: Tx,
  branchId: string,
  movementRows: readonly CountLedgerMovement[],
): Promise<CountDocumentEvidence[]> {
  const ids = [...new Set(movementRows.map((row) => row.documentId))];
  if (!ids.length) return [];
  const documents = await tx
    .select({
      document: stockDocuments,
      receivedOn: purchaseReceipts.receivedOn,
      returnLineId: stockReturns.saleLineId,
      production: productionOrders,
    })
    .from(stockDocuments)
    .leftJoin(
      purchaseReceipts,
      and(
        eq(purchaseReceipts.id, stockDocuments.receiptId),
        eq(purchaseReceipts.branchId, stockDocuments.branchId),
      ),
    )
    .leftJoin(
      stockReturns,
      and(
        eq(stockReturns.id, stockDocuments.returnId),
        eq(stockReturns.branchId, stockDocuments.branchId),
      ),
    )
    .leftJoin(
      productionOrders,
      and(
        eq(productionOrders.id, stockDocuments.productionOrderId),
        eq(productionOrders.branchId, stockDocuments.branchId),
      ),
    )
    .where(
      and(
        eq(stockDocuments.branchId, branchId),
        inArray(stockDocuments.id, ids),
      ),
    )
    .orderBy(stockDocuments.id);
  return documents.map(
    ({ document, receivedOn, returnLineId, production }) => ({
      documentId: document.id,
      kind: document.kind,
      receiptId: document.receiptId,
      receivedOn,
      saleLineId: document.saleLineId ?? returnLineId,
      saleId: null,
      productionOrderId: document.productionOrderId,
      transferId: document.transferId,
      adjustmentId: document.adjustmentId,
      internalUseId: document.internalUseId,
      returnId: document.returnId,
      production: production
        ? {
            recipeVersionId: production.recipeVersionId,
            outputItemId: production.outputItemId,
            plannedQuantity: production.plannedQuantity,
            actualQuantity: production.actualQuantity,
            stateAtRead: production.state,
            components: productionComponents(production.composition),
          }
        : null,
    }),
  );
}

async function readSalesEvidence(
  tx: Tx,
  observation: ObservationRow,
  baseline: ObservationRow | null,
  snapshot: CountStockSnapshot,
  baselineSnapshot: CountStockSnapshot | null,
  movementRows: CountLedgerMovement[],
  documents: CountDocumentEvidence[],
) {
  const lineIds = new Set(
    documents.flatMap((document) =>
      document.saleLineId ? [document.saleLineId] : [],
    ),
  );
  const reservationIds = [
    ...new Set(
      [...snapshot.reservations, ...(baselineSnapshot?.reservations ?? [])].map(
        (row) => row.reservationId,
      ),
    ),
  ];
  if (reservationIds.length) {
    const reservedLines = await tx
      .select({ saleLineId: stockDocuments.saleLineId })
      .from(stockReservations)
      .innerJoin(
        stockDocuments,
        and(
          eq(stockDocuments.id, stockReservations.documentId),
          eq(stockDocuments.branchId, stockReservations.branchId),
        ),
      )
      .where(
        and(
          eq(stockReservations.branchId, observation.branchId),
          inArray(stockReservations.id, reservationIds),
        ),
      );
    for (const row of reservedLines)
      if (row.saleLineId) lineIds.add(row.saleLineId);
  }
  // This timestamp window only discovers legacy/missing document context. It
  // never selects a movement or changes the physical sequence interval.
  const contextualLineIds = new Set<string>();
  if (baseline) {
    const contextual = await tx
      .select({ id: saleLines.id })
      .from(saleLines)
      .innerJoin(
        saleOrders,
        and(
          eq(saleOrders.id, saleLines.orderId),
          eq(saleOrders.branchId, saleLines.branchId),
        ),
      )
      .leftJoin(
        saleLineComponents,
        eq(saleLineComponents.saleLineId, saleLines.id),
      )
      .where(
        and(
          eq(saleLines.branchId, observation.branchId),
          gt(saleOrders.createdAt, baseline.measuredAt),
          lte(saleOrders.createdAt, observation.measuredAt),
          or(
            eq(saleLineComponents.itemId, observation.itemId),
            eq(saleLines.compositionStatus, "legacy_unknown"),
          ),
        ),
      );
    for (const row of contextual) {
      lineIds.add(row.id);
      contextualLineIds.add(row.id);
    }
  }
  if (!lineIds.size) return inspectCountSaleEvidence([], []);
  const children = await tx
    .select({ parentLineId: saleLines.parentLineId })
    .from(saleLines)
    .where(
      and(
        eq(saleLines.branchId, observation.branchId),
        inArray(saleLines.id, [...lineIds]),
      ),
    );
  for (const row of children)
    if (row.parentLineId) lineIds.add(row.parentLineId);
  const rows = await tx
    .select({
      line: saleLines,
      order: saleOrders,
      sale: sales,
      fulfillment: saleLineFulfillments,
    })
    .from(saleLines)
    .innerJoin(
      saleOrders,
      and(
        eq(saleOrders.id, saleLines.orderId),
        eq(saleOrders.branchId, saleLines.branchId),
      ),
    )
    .innerJoin(
      sales,
      and(
        eq(sales.id, saleOrders.saleId),
        eq(sales.branchId, saleOrders.branchId),
      ),
    )
    .leftJoin(
      saleLineFulfillments,
      and(
        eq(saleLineFulfillments.saleLineId, saleLines.id),
        eq(saleLineFulfillments.branchId, saleLines.branchId),
      ),
    )
    .where(
      and(
        eq(saleLines.branchId, observation.branchId),
        inArray(saleLines.id, [...lineIds]),
      ),
    )
    .orderBy(saleOrders.id, saleLines.position);
  const components = await tx
    .select({ component: saleLineComponents, stockTracked: items.stockTracked })
    .from(saleLineComponents)
    .innerJoin(items, eq(items.id, saleLineComponents.itemId))
    .where(inArray(saleLineComponents.saleLineId, [...lineIds]));
  const modifiers = await tx
    .select()
    .from(saleLineModifiers)
    .where(inArray(saleLineModifiers.saleLineId, [...lineIds]));
  // Discover execution provenance from candidate lines, independently of stock
  // movements. An incomplete historical dispatch may have only frozen counter
  // changes and a fulfillment event. Its physical quantity still comes only
  // from the ledger, and an unanchored event remains explicitly uncertain.
  const executions = await tx
    .select()
    .from(fulfillmentEvents)
    .where(
      and(
        eq(fulfillmentEvents.branchId, observation.branchId),
        inArray(fulfillmentEvents.saleLineId, [...lineIds]),
      ),
    );
  const operationIds = [
    ...new Set(
      [
        ...movementRows.filter((row) =>
          ["sale_consume", "direct_dispatch"].includes(row.action),
        ),
        ...executions,
      ].map((row) => row.operationId),
    ),
  ];
  const saleDocumentIds = rows.flatMap((row) =>
    row.fulfillment ? [row.fulfillment.documentId] : [],
  );
  // Companion components belong to the same atomic fulfillment operation. They
  // check consistency only; they are never added to this count's movement set.
  const companionRows =
    operationIds.length && saleDocumentIds.length
      ? await tx
          .select(movementSelection)
          .from(stockMovements)
          .innerJoin(
            stockDocuments,
            and(
              eq(stockDocuments.id, stockMovements.documentId),
              eq(stockDocuments.branchId, stockMovements.branchId),
            ),
          )
          .where(
            and(
              eq(stockMovements.branchId, observation.branchId),
              inArray(stockMovements.operationId, operationIds),
              inArray(stockMovements.documentId, saleDocumentIds),
            ),
          )
      : [];
  const companions = companionRows.map((row): CountLedgerMovement => ({
    ...row,
    sequence: BigInt(row.sequence),
    recordedAt: row.recordedAt.toISOString(),
  }));
  const saleIds = [...new Set(rows.map((row) => row.sale.id))];
  const resolutions = saleIds.length
    ? await tx
        .select()
        .from(stockResolutions)
        .where(
          and(
            eq(stockResolutions.branchId, observation.branchId),
            inArray(stockResolutions.saleId, saleIds),
          ),
        )
    : [];
  const evidence = rows.map(
    ({ line, order, sale, fulfillment }): CountSaleEvidence => {
      const frozenReservations = (stock: CountStockSnapshot) =>
        stock.reservations
          .filter((row) => row.reservationId === fulfillment?.reservationId)
          .map((row) => ({
            allocationId: row.allocationId,
            itemId: observation.itemId,
            allocated: row.allocated,
            consumed: row.consumed,
            released: row.released,
          }));
      const current = frozenReservations(snapshot);
      const previous = baselineSnapshot
        ? frozenReservations(baselineSnapshot)
        : null;
      const subjectRows = movementRows.filter(
        (row) => row.documentId === fulfillment?.documentId,
      );
      const consumptionRows = subjectRows.filter((row) =>
        ["sale_consume", "direct_dispatch"].includes(row.action),
      );
      // Frozen counters follow ledger recording, not the physical timing an
      // administrator later attributes. Keep that frontier separate: an old
      // attributed dispatch cannot satisfy a new missing consumption change.
      const recordedRows = baseline
        ? subjectRows.filter(
            (row) =>
              row.sequence > baseline.cutoffSequence &&
              row.sequence <= observation.cutoffSequence,
          )
        : [];
      const recordedConsumption = -recordedRows
        .filter((row) =>
          ["sale_consume", "direct_dispatch"].includes(row.action),
        )
        .reduce((sum, row) => sum + integer(row.quantity), 0n);
      const consumptionChange =
        previous === null
          ? null
          : current.reduce((sum, row) => sum + integer(row.consumed), 0n) -
            previous.reduce((sum, row) => sum + integer(row.consumed), 0n);
      const intervalOperations = new Set(
        consumptionRows.map((row) => row.operationId),
      );
      // Known subject-scope consumption outside the member set belongs to some
      // other interval. It must not be reverified as this interval's execution.
      const anchoredOperations = new Set(
        companions
          .filter(
            (row) =>
              row.documentId === fulfillment?.documentId &&
              row.itemId === observation.itemId &&
              row.locationId === observation.locationId &&
              ["sale_consume", "direct_dispatch"].includes(row.action),
          )
          .map((row) => row.operationId),
      );
      const missingConsumption =
        consumptionChange !== null && consumptionChange > recordedConsumption;
      const uncertainLegacy =
        contextualLineIds.has(line.id) && !current.length && !previous?.length;
      const ambiguous = executions.filter(
        (event) =>
          event.saleLineId === line.id &&
          ((fulfillment?.mode === "recipe" && event.action === "complete") ||
            (fulfillment?.mode === "direct" && event.action === "deliver")) &&
          !anchoredOperations.has(event.operationId) &&
          (missingConsumption || uncertainLegacy),
      );
      const ambiguousIds = new Set(ambiguous.map((event) => event.id));
      const returnDocumentIds = documents
        .filter(
          (document) =>
            document.kind === "return" && document.saleLineId === line.id,
        )
        .map((document) => document.documentId);
      return {
        saleId: sale.id,
        saleNumber: sale.number,
        orderId: order.id,
        saleLineId: line.id,
        name: line.name,
        lineKind: line.lineKind,
        parentLineId: line.parentLineId,
        recipeVersionId: line.recipeVersionId,
        compositionStatus: line.compositionStatus,
        quantity: line.quantity,
        documentId: fulfillment?.documentId ?? null,
        mode:
          fulfillment?.mode === "recipe" || fulfillment?.mode === "direct"
            ? fulfillment.mode
            : null,
        financialStatus: sale.status,
        components: components
          .filter((row) => row.component.saleLineId === line.id)
          .map(({ component, stockTracked }) => ({
            itemId: component.itemId,
            name: component.name,
            baseUnit: component.baseUnit,
            quantity: component.quantity,
            stockTracked,
          })),
        modifiers: modifiers
          .filter((modifier) => modifier.saleLineId === line.id)
          .map((modifier) => ({
            groupName: modifier.groupName,
            optionName: modifier.optionName,
            count: modifier.count,
            instruction: modifier.instruction,
          })),
        events: executions
          .filter(
            (event) =>
              event.saleLineId === line.id &&
              (intervalOperations.has(event.operationId) ||
                ambiguousIds.has(event.id)),
          )
          .map((event) => ({
            eventId: event.id,
            operationId: event.operationId,
            action: event.action,
            quantity: event.quantity,
            revision: event.revision,
          })),
        reservationsAtCutoff: current,
        interval: {
          reservationsAtBaseline: previous,
          movementIds: [
            ...subjectRows,
            ...movementRows.filter((row) =>
              returnDocumentIds.includes(row.documentId),
            ),
          ].map((row) => row.movementId),
          recordedMovementIds: recordedRows.map((row) => row.movementId),
          legacyContext: contextualLineIds.has(line.id),
          ambiguousExecutionIds: [...ambiguousIds],
        },
        returnDocumentIds,
        unresolvedCancellation: resolutions.some(
          (resolution) =>
            resolution.saleId === sale.id && resolution.state === "pending",
        ),
      };
    },
  );
  for (const document of documents)
    document.saleId =
      evidence.find((line) => line.saleLineId === document.saleLineId)
        ?.saleId ?? null;
  const inspectedOperations = new Set(
    evidence.flatMap((line) => line.events.map((event) => event.operationId)),
  );
  const inspectionRows = new Map(
    [
      ...companions.filter((row) => inspectedOperations.has(row.operationId)),
      ...movementRows,
    ].map((row) => [row.movementId, row]),
  );
  return inspectCountSaleEvidence(evidence, [...inspectionRows.values()]);
}

export function projectCountComparison(
  row: typeof comparisons.$inferSelect,
  evidence: PersistedCountComparisonEvidence,
): CountReviewComparisonDTO {
  return {
    comparisonId: row.id,
    entryId: row.entryId,
    observationId: row.observationId,
    baselineObservationId: row.baselineObservationId,
    itemId: row.itemId,
    locationId: row.locationId,
    itemName: evidence.subject.itemName,
    locationName: evidence.subject.locationName,
    baseUnit: evidence.subject.baseUnit,
    measuredAt: evidence.observation.measuredAt,
    measuredBy: evidence.observation.measuredBy,
    baseline: evidence.baseline,
    reviewState: evidence.observation.reviewState,
    expectedFromPreviousObservation: row.expectedQuantity,
    observedQuantity: row.observedQuantity,
    bookPhysicalAtCutoff: row.bookQuantity,
    periodDifference: row.periodVariance,
    bookAdjustmentNeeded: row.bookVariance,
    status: row.status,
    coverage: evidence,
    limitations: [...evidence.limitations],
    movementIds: evidence.movements.map((movement) => movement.movementId),
    movements: evidence.movements,
    comparisonVersion: row.version,
    unitCost: row.unitCost,
    tolerance: row.tolerance,
    physicalNetMovement: evidence.physicalNetMovement,
    accountingNetMovement: evidence.accountingNetMovement,
    documentedWaste: evidence.documentedWaste,
    documentedInternalUse: evidence.documentedInternalUse,
    estimatedPeriodDifferenceValue: evidence.estimatedPeriodDifferenceValue,
    estimatedBookAdjustmentValue: evidence.estimatedBookAdjustmentValue,
    effectiveTolerance: evidence.effectiveTolerance,
    withinTolerance: evidence.withinTolerance,
    createdAt: row.createdAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    version: row.version,
    expectedQuantity: row.expectedQuantity,
    bookQuantity: row.bookQuantity,
    periodVariance: row.periodVariance,
    bookVariance: row.bookVariance,
  };
}

/** Call in a READ COMMITTED transaction. Only count rows are locked; source
 * sales/production documents are read without locks after the count scope. */
export async function buildCountComparison(
  tx: Tx,
  adminCtx: OperationalContext,
  observationId: string,
): Promise<CountReviewComparisonDTO> {
  const ctx = await requireCountAdministrator(tx, {
    id: adminCtx.actorId,
    role: adminCtx.role,
    branchId: adminCtx.branchId,
    accountKind: adminCtx.accountKind,
    sessionId: adminCtx.sessionId,
  });
  const selected = await effectiveObservation(tx, ctx.branchId, observationId);
  const [session] = await tx
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.id, selected.sessionId),
        eq(sessions.branchId, ctx.branchId),
      ),
    )
    .for("update");
  if (!session) unavailable();
  if (session.status !== "submitted")
    throw new AppError(
      "COUNT_NOT_SUBMITTED",
      "El control todavía no fue enviado.",
      409,
    );
  const [entry] = await tx
    .select()
    .from(entries)
    .where(
      and(eq(entries.id, selected.entryId), eq(entries.branchId, ctx.branchId)),
    )
    .for("update");
  if (!entry) unavailable();
  // Resolve again after waiting: an amendment may have committed under the same session lock.
  const observation = await effectiveObservation(
    tx,
    ctx.branchId,
    observationId,
  );
  const baseline = observation.previousObservationId
    ? await effectiveObservation(
        tx,
        ctx.branchId,
        observation.previousObservationId,
      )
    : null;
  const [baselineEntry] = baseline
    ? await tx
        .select()
        .from(entries)
        .where(
          and(
            eq(entries.id, baseline.entryId),
            eq(entries.branchId, ctx.branchId),
          ),
        )
    : [];
  const [baselineSession] = baseline
    ? await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.id, baseline.sessionId),
            eq(sessions.branchId, ctx.branchId),
          ),
        )
    : [];
  if (
    baseline &&
    (!baselineEntry ||
      !baselineSession ||
      baselineSession.status !== "submitted")
  )
    invalidEvidence();
  const storedSnapshots = await tx
    .select()
    .from(snapshots)
    .where(
      and(
        eq(snapshots.branchId, ctx.branchId),
        inArray(snapshots.id, [
          observation.snapshotId,
          ...(baseline ? [baseline.snapshotId] : []),
        ]),
      ),
    );
  const snapshot = storedSnapshots.find(
    (row) =>
      row.id === observation.snapshotId && row.entryId === observation.entryId,
  );
  const baselineSnapshot = baseline
    ? storedSnapshots.find(
        (row) =>
          row.id === baseline.snapshotId && row.entryId === baseline.entryId,
      )
    : null;
  if (
    !snapshot ||
    snapshot.stockSnapshot.version !== 1 ||
    !Array.isArray(snapshot.stockSnapshot.lots) ||
    !Array.isArray(snapshot.stockSnapshot.reservations) ||
    (baseline &&
      (!baselineSnapshot ||
        baselineSnapshot.stockSnapshot.version !== 1 ||
        !Array.isArray(baselineSnapshot.stockSnapshot.lots) ||
        !Array.isArray(baselineSnapshot.stockSnapshot.reservations)))
  )
    invalidEvidence();
  const relatedSessions = [
    ...new Set([session.id, ...(baseline ? [baseline.sessionId] : [])]),
  ];
  const reviews = await tx
    .select()
    .from(reviewEvents)
    .where(
      and(
        eq(reviewEvents.branchId, ctx.branchId),
        inArray(reviewEvents.sessionId, relatedSessions),
      ),
    )
    .orderBy(desc(reviewEvents.sequence));
  const state = countInvestigationState(reviews, observation);
  const baselineState = baseline
    ? countInvestigationState(reviews, baseline)
    : "pending";
  const observedPhysical = physicalObservation(
    observation,
    entry,
    session,
    state,
  );
  const baselinePhysical = baseline
    ? physicalObservation(
        baseline,
        baselineEntry!,
        baselineSession!,
        baselineState,
      )
    : null;
  const timing = await readAttributions(tx, observation);
  const movementRows = await readMovementInterval(
    tx,
    baselinePhysical,
    observedPhysical,
    timing,
  );
  const latestTiming = latestCountAttributions(timing);
  const relevantRows = baselinePhysical
    ? movementRows.filter(
        (row) =>
          classifyCountMovement(
            row,
            baselinePhysical,
            observedPhysical,
            latestTiming.get(row.movementId),
          ) !== null,
      )
    : [];
  const documents = await readDocuments(tx, ctx.branchId, relevantRows);
  const salesEvidence = await readSalesEvidence(
    tx,
    observation,
    baseline,
    snapshot.stockSnapshot,
    baselineSnapshot?.stockSnapshot ?? null,
    relevantRows,
    documents,
  );
  const [lastVersion] = await tx
    .select({ version: sql<number>`coalesce(max(${comparisons.version}),0)` })
    .from(comparisons)
    .where(
      and(
        eq(comparisons.entryId, entry.id),
        eq(comparisons.branchId, ctx.branchId),
      ),
    );
  const tolerance = session.policySnapshot.itemTolerances?.find(
    (row) => row.itemId === observation.itemId,
  );
  const valuation = snapshot.stockSnapshot.valuation;
  const calculation = calculateCountComparison({
    baseline: baselinePhysical,
    observation: observedPhysical,
    bookPhysicalAtCutoff: six(
      safeScaled(
        snapshot.stockSnapshot.lots.reduce(
          (total, lot) => total + integer(lot.quantity),
          0n,
        ),
        18,
      ),
    ),
    movements: relevantRows,
    attributions: timing,
    comparisonVersion: lastVersion.version + 1,
    costReference: valuation
      ? {
          unitCost: valuation.unitCost,
          method: valuation.method,
          asOf: valuation.asOf,
        }
      : { unitCost: null, method: "unknown", asOf: null },
    toleranceReference: {
      absoluteQuantity: tolerance?.absolute ?? "0.000000",
      relativePercent: tolerance?.relativePercent ?? "0.000000",
      settingsRevision: session.settingsRevision,
    },
    stockTracked: entry.stockTracked,
    limitations: [
      ...salesEvidence.limitations,
      ...entry.configurationIssues,
      ...documents
        .filter(
          (document) => document.kind === "production" && !document.production,
        )
        .map(() => "production_document_missing"),
    ],
  });
  const evidence: PersistedCountComparisonEvidence = {
    ...calculation.coverage,
    evidenceReadAt: new Date().toISOString(),
    subject: {
      entryId: entry.id,
      itemId: entry.itemId,
      locationId: entry.locationId,
      itemName: entry.itemName,
      locationName: entry.locationName,
      baseUnit: entry.baseUnit,
    },
    observation: observationReference(observation, state),
    baseline: baseline ? observationReference(baseline, baselineState) : null,
    latestReviewEventSequence: reviews[0]?.sequence.toString() ?? null,
    sales: salesEvidence,
    documents,
  };
  const [created] = await tx
    .insert(comparisons)
    .values({
      branchId: ctx.branchId,
      sessionId: session.id,
      entryId: entry.id,
      itemId: entry.itemId,
      locationId: entry.locationId,
      observationId: observation.id,
      baselineObservationId: baseline?.id ?? null,
      version: calculation.comparisonVersion,
      cutoffStart: baseline?.cutoffSequence ?? null,
      cutoffEnd: observation.cutoffSequence,
      movementCount: calculation.movements.length,
      status: calculation.status,
      expectedQuantity: calculation.expectedFromPreviousObservation,
      observedQuantity: calculation.observedQuantity,
      bookQuantity: calculation.bookPhysicalAtCutoff,
      periodVariance: calculation.periodDifference,
      bookVariance: calculation.bookAdjustmentNeeded,
      unitCost: evidence.costReference.unitCost,
      tolerance: calculation.effectiveTolerance,
      coverage: evidence,
      createdBy: ctx.actorId,
    })
    .returning();
  for (let offset = 0; offset < calculation.movements.length; offset += 200) {
    await tx.insert(members).values(
      calculation.movements.slice(offset, offset + 200).map((movement) => ({
        comparisonId: created.id,
        movementId: movement.movementId,
        branchId: ctx.branchId,
        itemId: entry.itemId,
        locationId: entry.locationId,
        sequence: BigInt(movement.sequence),
        disposition: movement.disposition,
        attributionId: movement.attributionId,
      })),
    );
  }
  const [published] = await tx
    .update(comparisons)
    .set({ publishedAt: new Date() })
    .where(
      and(
        eq(comparisons.id, created.id),
        eq(comparisons.branchId, ctx.branchId),
      ),
    )
    .returning();
  return projectCountComparison(published, evidence);
}
