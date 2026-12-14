import type {
  CountCaptureDTO,
  CountComparisonStatus,
  CountReviewDTO,
} from "@/modules/inventory-counts/types";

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
        measuredBy: entry?.measuredBy ?? null,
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
    /^\/(?:inventory|sales|kitchen|products|operations)\/(?!\/)/.test(value)
    ? value
    : null;
}
