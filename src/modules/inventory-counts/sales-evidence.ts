import { completionPortion } from "@/modules/fulfillment/quantities";
import { integer, safeScaled, six } from "@/modules/inventory/decimal";
import type { CountLedgerMovement } from "./movement-classification";

/** Stored sale components already include modifiers and combo choices. No
 * recipe service or current catalog composition is an input to this verifier. */
export type CountSaleEvidence = {
  saleId: string;
  saleNumber: number;
  orderId: string;
  saleLineId: string;
  name: string;
  lineKind: string;
  parentLineId: string | null;
  recipeVersionId: string | null;
  compositionStatus: string;
  quantity: number;
  documentId: string | null;
  mode: "recipe" | "direct" | null;
  /** Informational state at evidence-read time; never a stock delta. */
  financialStatus: string;
  components: {
    itemId: string;
    name: string;
    baseUnit: string;
    quantity: string;
    stockTracked: boolean;
  }[];
  modifiers: {
    groupName: string;
    optionName: string;
    count: number;
    instruction: string | null;
  }[];
  events: {
    eventId: string;
    operationId: string;
    action: string;
    quantity: number;
    revision: number;
  }[];
  /** These counters come from the count snapshot, not today's reservation. */
  reservationsAtCutoff: {
    allocationId: string;
    itemId: string;
    allocated: string;
    consumed: string;
    released: string;
  }[];
  returnDocumentIds: string[];
  unresolvedCancellation: boolean;
};
export type CountSaleExecution = CountSaleEvidence["events"][number] & {
  consumes: boolean;
  components: {
    itemId: string;
    expectedQuantity: string | null;
    recordedQuantity: string;
    coherent: boolean | null;
    movementIds: string[];
  }[];
};
export type CountInspectedSale = CountSaleEvidence & {
  executions: CountSaleExecution[];
  pendingQuantity: string;
  physicalReturns: { movementId: string; itemId: string; quantity: string }[];
  limitations: string[];
};
export type CountSalesInspection = {
  lines: CountInspectedSale[];
  limitations: string[];
};

/** Coherence checks explain real ledger rows; their expected component amounts
 * are diagnostics and are never added to a count's physical balance. */
export function inspectCountSaleEvidence(
  lines: readonly CountSaleEvidence[],
  movements: readonly CountLedgerMovement[],
): CountSalesInspection {
  const inspected = lines.map((line): CountInspectedSale => {
    const limitations = new Set<string>();
    const isComboParent = line.lineKind === "combo";
    const lineMovements = movements.filter(
      (row) => row.documentId === line.documentId,
    );
    if (!isComboParent) {
      if (
        !line.components.length ||
        line.compositionStatus === "legacy_unknown"
      )
        limitations.add("sale_composition_missing");
      if (line.mode === null || !line.documentId)
        limitations.add("sale_fulfillment_missing");
      if (line.components.some((component) => !component.stockTracked))
        limitations.add("untracked_sale_component");
    }
    const pending = line.reservationsAtCutoff.reduce(
      (sum, row) =>
        sum +
        integer(row.allocated) -
        integer(row.consumed) -
        integer(row.released),
      0n,
    );
    if (pending > 0n) limitations.add("sale_fulfillment_pending");
    if (line.unresolvedCancellation)
      limitations.add("sale_cancellation_unresolved");
    const executions = isComboParent
      ? []
      : [...line.events]
          .sort((a, b) => a.revision - b.revision)
          .map((event): CountSaleExecution => {
            const consumes =
              (line.mode === "recipe" && event.action === "complete") ||
              (line.mode === "direct" && event.action === "deliver");
            const eventMovements = lineMovements.filter(
              (row) =>
                row.operationId === event.operationId &&
                ["sale_consume", "direct_dispatch"].includes(row.action),
            );
            if (!consumes) {
              const consumingInSameOperation = line.events.some(
                (other) =>
                  other.operationId === event.operationId &&
                  ((line.mode === "recipe" && other.action === "complete") ||
                    (line.mode === "direct" && other.action === "deliver")),
              );
              if (eventMovements.length && !consumingInSameOperation)
                limitations.add("unexpected_sale_consumption");
              return { ...event, consumes: false, components: [] };
            }
            const expectedAction =
              line.mode === "recipe" ? "sale_consume" : "direct_dispatch";
            if (eventMovements.some((row) => row.action !== expectedAction))
              limitations.add("unexpected_sale_consumption");
            if (
              eventMovements.some(
                (row) =>
                  !line.components.some(
                    (component) => component.itemId === row.itemId,
                  ),
              )
            )
              limitations.add("movement_component_missing");
            const validUnits =
              Number.isSafeInteger(line.quantity) &&
              line.quantity > 0 &&
              Number.isSafeInteger(event.quantity) &&
              event.quantity > 0 &&
              event.quantity <= line.quantity;
            if (!validUnits)
              limitations.add("fulfillment_quantity_inconsistent");
            const components = line.components.map((component) => {
              const rows = eventMovements.filter(
                (row) => row.itemId === component.itemId,
              );
              const recorded = -rows.reduce(
                (sum, row) => sum + integer(row.quantity),
                0n,
              );
              const expected =
                component.stockTracked && validUnits
                  ? completionPortion(
                      integer(component.quantity) * BigInt(line.quantity),
                      event.quantity,
                      line.quantity,
                    )
                  : null;
              const coherent =
                expected === null
                  ? null
                  : expected === recorded &&
                    rows.every(
                      (row) =>
                        row.action === expectedAction &&
                        integer(row.quantity) < 0n,
                    );
              if (coherent === false)
                limitations.add("sale_consumption_mismatch");
              return {
                itemId: component.itemId,
                expectedQuantity:
                  expected === null ? null : six(safeScaled(expected, 18)),
                recordedQuantity: six(safeScaled(recorded, 18)),
                coherent,
                movementIds: rows.map((row) => row.movementId),
              };
            });
            return { ...event, consumes, components };
          });
    for (const movement of lineMovements) {
      if (
        ["sale_consume", "direct_dispatch"].includes(movement.action) &&
        !line.events.some((event) => event.operationId === movement.operationId)
      )
        limitations.add("fulfillment_event_missing");
    }
    return {
      ...line,
      components: line.components.map((component) => ({ ...component })),
      modifiers: line.modifiers.map((modifier) => ({ ...modifier })),
      events: line.events.map((event) => ({ ...event })),
      reservationsAtCutoff: line.reservationsAtCutoff.map((row) => ({
        ...row,
      })),
      returnDocumentIds: [...line.returnDocumentIds],
      executions,
      pendingQuantity: six(safeScaled(pending, 18)),
      physicalReturns: movements
        .filter(
          (row) =>
            row.action === "return" &&
            row.documentKind === "return" &&
            line.returnDocumentIds.includes(row.documentId),
        )
        .map((row) => ({
          movementId: row.movementId,
          itemId: row.itemId,
          quantity: row.quantity,
        })),
      limitations: [...limitations].sort(),
    };
  });
  return {
    lines: inspected,
    limitations: [
      ...new Set(inspected.flatMap((line) => line.limitations)),
    ].sort(),
  };
}
