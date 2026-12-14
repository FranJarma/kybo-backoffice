import type {
  CountCaptureDTO,
  CountComparisonStatus,
  CountReviewDTO,
} from "@/modules/inventory-counts/types";
import type { CountReviewDetailsDTO } from "@/modules/inventory-counts/review-queries";

export type CountReviewDocument = {
  id: string;
  label: string;
  kind: string;
  quantity: string | null;
  occurredAt: string | null;
  href: string | null;
};
export type CountReviewRow = {
  comparisonId: string;
  entryId: string;
  itemId: string;
  itemName: string;
  locationName: string;
  unit: string;
  version: number;
  status: CountComparisonStatus;
  expectedQuantity: string | null;
  observedQuantity: string;
  bookQuantity: string | null;
  periodVariance: string | null;
  bookVariance: string | null;
  unitCost: string | null;
  costMethod: string | null;
  costAsOf: string | null;
  limitations: string[];
  measuredAt: string | null;
  measuredBy: string | null;
  baseline: {
    quantity: string;
    measuredAt: string | null;
    measuredBy: string | null;
  } | null;
  documents: CountReviewDocument[] | null;
  documentedWaste: string | null;
  documentedInternalUse: string | null;
};
export type CountReviewView = {
  sessionId: string;
  branchId: string;
  openingDate: string;
  kind: "opening" | "recount";
  status: "draft" | "submitted" | "cancelled";
  pendingMovements: boolean | null;
  pendingMovementsNote: string;
  rows: CountReviewRow[];
};
export type CountReviewFilters = {
  dateFrom: string;
  dateTo: string;
  itemId: string;
  branchId: string;
};
export type CountReviewListItem = {
  sessionId: string;
  openingDate: string;
  branchId: string;
  branchName: string;
  kind: "opening" | "recount";
  status: "draft" | "submitted" | "cancelled";
  comparable: number;
  total: number;
  shortages: number;
  surpluses: number;
  unknownCost: number;
};

/** Administrative adapter only. Never import this module from capture routes. */
export function reviewViewFromDTO(
  review: CountReviewDTO,
  capture: CountCaptureDTO,
  actors: { id: string; name: string }[] = [],
): CountReviewView {
  return {
    sessionId: review.sessionId,
    branchId: review.branchId,
    openingDate: capture.openingDate,
    kind: capture.kind,
    status: capture.status,
    pendingMovements: capture.pendingMovements,
    pendingMovementsNote: capture.pendingMovementsNote,
    rows: review.comparisons.map((comparison) => {
      const entry = capture.entries.find(
        (row) => row.entryId === comparison.entryId,
      );
      return {
        comparisonId: comparison.comparisonId,
        entryId: comparison.entryId,
        itemId: entry?.itemId ?? "",
        itemName: entry?.itemName ?? "Insumo no disponible",
        locationName: entry?.locationName ?? "Ubicación no disponible",
        unit: entry?.baseUnit ?? "",
        version: comparison.version,
        status: comparison.status,
        expectedQuantity: comparison.expectedQuantity,
        observedQuantity: comparison.observedQuantity,
        bookQuantity: comparison.bookQuantity,
        periodVariance: comparison.periodVariance,
        bookVariance: comparison.bookVariance,
        unitCost: comparison.unitCost,
        costMethod: null,
        costAsOf: null,
        limitations: comparison.limitations,
        measuredAt: entry?.measuredAt ?? null,
        measuredBy: entry?.measuredBy
          ? actorLabel(entry.measuredBy, actors)
          : null,
        baseline: null,
        documents: null,
        documentedWaste: null,
        documentedInternalUse: null,
      };
    }),
  };
}

export const comparisonStatusLabels: Record<CountComparisonStatus, string> = {
  initial: "Primer conteo de referencia",
  provisional: "Comparación provisional",
  conclusive: "Comparación completa",
  not_comparable: "Datos insuficientes para comparar",
};

export function reviewDocumentHref(value: string | null) {
  return value &&
    /^\/(?:inventory|sales|kitchen|products|operations)(?:\/(?!\/)|\?|$)/.test(
      value,
    )
    ? value
    : null;
}

export const investigationLabels = {
  pending: "Pendiente de revisión",
  reviewed: "Medición revisada",
  resolved: "Investigación resuelta",
  unresolved: "Investigación sin resolver",
  disputed: "Medición cuestionada",
} as const;

export const movementLabels: Record<string, string> = {
  receipt: "Recepción de compra",
  sale_consumption: "Consumo por preparación vendida",
  direct_dispatch: "Entrega directa",
  physical_return: "Devolución física",
  production_input: "Insumo de producción",
  production_output: "Producción terminada",
  transfer_in: "Entrada por traslado",
  transfer_out: "Salida por traslado",
  waste: "Merma declarada",
  internal_use: "Consumo interno",
  accounting: "Ajuste contable",
  unclassified: "Movimiento por clasificar",
};
const limitationLabels: Record<string, string> = {
  stock_not_tracked: "El insumo no lleva control de existencias.",
  base_unit_changed: "La unidad base cambió entre mediciones.",
  book_snapshot_missing: "Falta el saldo contable al momento de medir.",
  baseline_disputed: "La medición de referencia está cuestionada.",
  baseline_pending_review:
    "La medición de referencia está pendiente de revisión.",
  declared_pending_movements:
    "Se declararon movimientos físicos aún sin registrar.",
  observation_disputed: "La medición actual está cuestionada.",
  negative_expected_quantity:
    "Los movimientos registrados producirían una cantidad esperada negativa.",
  receipt_date_missing: "Una recepción no tiene fecha física documentada.",
  receipt_predates_baseline:
    "Hay una recepción registrada después cuyo día físico es anterior a la referencia.",
  receipt_time_unknown_on_baseline_day:
    "Una recepción del mismo día necesita evidencia de su hora física.",
  covered_observation_does_not_establish_baseline_timing:
    "La medición que cubre un movimiento no permite ubicarlo respecto de la referencia.",
  sale_composition_missing: "Falta la composición histórica de una venta.",
  sale_fulfillment_missing: "Falta el detalle de ejecución de una venta.",
  untracked_sale_component:
    "Una composición vendida incluye insumos sin control de stock.",
  sale_fulfillment_pending: "Hay preparación o entrega física pendiente.",
  sale_cancellation_unresolved:
    "Hay una cancelación pendiente de resolución física.",
  sale_execution_timing_uncertain:
    "No está confirmado cuándo se ejecutó físicamente una venta.",
  sale_reservation_consumption_mismatch:
    "Las reservas de una venta no coinciden con su consumo registrado.",
  fulfillment_event_missing: "Falta evidencia de una ejecución física.",
  sale_reservation_history_incomplete:
    "El historial de reservas de una venta está incompleto.",
  unexpected_sale_consumption:
    "Hay consumo de venta sin una ejecución física correspondiente.",
  movement_component_missing:
    "Falta identificar un componente de un movimiento.",
  fulfillment_quantity_inconsistent:
    "La cantidad ejecutada no coincide con su evidencia.",
  sale_consumption_mismatch:
    "El consumo registrado de una venta no coincide con su composición histórica.",
};

export function actorLabel(
  id: string | null,
  actors: { id: string; name: string }[],
) {
  return id
    ? (actors.find((actor) => actor.id === id)?.name ??
        "Cuenta histórica no disponible")
    : "Autor no disponible";
}
export function reviewViewFromDetails(
  detail: CountReviewDetailsDTO,
  capture: CountCaptureDTO,
  actors: { id: string; name: string }[],
): CountReviewView {
  return {
    sessionId: detail.sessionId,
    branchId: detail.branchId,
    openingDate: detail.openingDate,
    kind: capture.kind,
    status: detail.status,
    pendingMovements: capture.pendingMovements,
    pendingMovementsNote: capture.pendingMovementsNote,
    rows: detail.comparisons.map((row) => ({
      comparisonId: row.comparisonId,
      entryId: row.entryId,
      itemId: row.itemId,
      itemName: row.itemName,
      locationName: row.locationName,
      unit: row.baseUnit,
      version: row.version,
      status: row.status,
      expectedQuantity: row.expectedQuantity,
      observedQuantity: row.observedQuantity,
      bookQuantity: row.bookQuantity,
      periodVariance: row.periodVariance,
      bookVariance: row.bookVariance,
      unitCost: row.unitCost,
      costMethod:
        row.coverage.costReference.method === "weighted_average_at_cutoff"
          ? "Promedio ponderado documentado al momento de medir"
          : "Sin valoración histórica disponible",
      costAsOf: row.coverage.costReference.asOf,
      limitations: row.limitations.map(
        (code) =>
          limitationLabels[code] ??
          "Hay evidencia pendiente de revisar antes de concluir esta comparación.",
      ),
      measuredAt: row.measuredAt,
      measuredBy: actorLabel(row.measuredBy, actors),
      baseline: row.baseline
        ? {
            quantity: row.baseline.observedQuantity,
            measuredAt: row.baseline.measuredAt,
            measuredBy: actorLabel(row.baseline.measuredBy, actors),
          }
        : null,
      documentedWaste: row.documentedWaste,
      documentedInternalUse: row.documentedInternalUse,
      documents: row.movements.map((movement, index) => {
        const document = row.coverage.documents.find(
          (doc) => doc.documentId === movement.documentId,
        );
        const sale = row.coverage.sales.lines.find(
          (line) => line.saleId === document?.saleId,
        );
        return {
          id: movement.movementId,
          label: sale
            ? `Venta ${sale.saleNumber} · ${sale.name}`
            : `${movementLabels[movement.category] ?? "Movimiento registrado"} ${index + 1}`,
          kind:
            movement.disposition === "accounting"
              ? "Contable"
              : movement.disposition === "covered_by_observation"
                ? "Incluido en una medición"
                : movement.disposition === "excluded"
                  ? "Fuera del intervalo físico"
                  : "Físico",
          quantity: movement.quantity,
          occurredAt: movement.recordedAt ?? null,
          href: document?.saleId
            ? `/sales?selectedTab=history&account=${encodeURIComponent(document.saleId)}`
            : `/inventory?record=${encodeURIComponent(row.itemId)}&editorTab=movements`,
        };
      }),
    })),
  };
}

export function selectedReviewSequence(
  detail: CountReviewDetailsDTO,
  entryIds: string[],
) {
  return detail.comparisons
    .filter((row) => entryIds.includes(row.entryId))
    .reduce(
      (highest, row) =>
        BigInt(row.reviewSequence) > BigInt(highest)
          ? row.reviewSequence
          : highest,
      detail.reviewSequence,
    );
}
