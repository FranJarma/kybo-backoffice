/** Capture contracts intentionally contain no private comparison or stock data. */
export type CountMode = "disabled" | "monitor" | "required";
export type CountSessionKind = "opening" | "recount";
export type CountCaptureStatus = "draft" | "submitted" | "cancelled";
export type CountBaseUnit = "g" | "ml" | "unit";
export type CountSchedulePolicy = {
  mode: CountMode;
  timeZone: string;
  effectiveFrom: string | null;
  effectiveThrough: string | null;
  /** ISO weekdays, Monday=1 through Sunday=7. */
  openingWeekdays: number[];
  openingTime: string | null;
  deadlineTime: string | null;
  dayBoundary: string | null;
  policyVersion: number;
};
export type CountSchedule = {
  openingDate: string | null;
  state: "disabled" | "inactive" | "closed" | "pending" | "overdue";
  /** Whether this date has an opening obligation; monitor still permits operation. */
  required: boolean;
  mode: CountMode;
  opensAt: string | null;
  deadlineAt: string | null;
  endsAt: string | null;
};
export type CountConversion = {
  kind: "base" | "metric" | "presentation";
  unit: string;
  label: string;
  factor: string;
  revision: number;
  presentationId?: string;
};
export type CountScopeExclusion = {
  itemId: string;
  locationId: string | null;
  reason: string;
};
export type CountSettings = CountSchedulePolicy & {
  branchId: string;
  revision: number;
  locationIds: string[];
  exclusions: CountScopeExclusion[];
  /** Canonical decimals; an absent item has zero absolute/relative tolerance. */
  itemTolerances: {
    itemId: string;
    absolute: string;
    relativePercent: string;
  }[];
};
export type CountScopeIssue =
  | "archived_item_with_stock"
  | "archived_location_with_stock"
  | "unconfigured_location_with_stock"
  | "excluded_item_with_stock"
  | "retained_draft_row"
  | "stock_not_tracked";
/** Internal manifest contract. Never serialize this as the capture DTO. */
export type CountScopeRow = {
  itemId: string;
  locationId: string;
  itemCode: string;
  itemName: string;
  itemClass: string;
  itemRevision: number;
  locationName: string;
  locationRevision: number;
  baseUnit: CountBaseUnit;
  stockTracked: boolean;
  conversions: CountConversion[];
  required: boolean;
  exclusionReason: string | null;
  configurationIssues: CountScopeIssue[];
};
export type CountManifestRow = CountScopeRow & {
  entryId: string;
  entryRevision: number;
};
/** Private and immutable: no bare hash/token computed from guessable quantities. */
export type CountStockSnapshot = {
  version: 1;
  /** Preserve aggregate presence as well as lot detail; absence is not a write. */
  locationBalance?: { quantity: string; reserved: string } | null;
  /** Missing/unknown is never coerced to a zero cost. */
  valuation?: {
    quantity: string;
    value: string | null;
    unitCost: string | null;
    method: "weighted_average_at_cutoff" | "unknown";
    asOf: string;
  };
  lots: {
    lotId: string;
    lotRevision: number;
    lotBlocked: boolean;
    locationRevision: number;
    locationBlocked: boolean;
    quantity: string;
    reserved: string;
  }[];
  /** Includes settled allocations so reserve→release is still detectable. */
  reservations: {
    allocationId: string;
    reservationId: string;
    lotId: string;
    state: string;
    allocated: string;
    consumed: string;
    released: string;
  }[];
};
export type CountSessionSummary = {
  sessionId: string;
  branchId: string;
  openingDate: string;
  kind: CountSessionKind;
  status: CountCaptureStatus;
  assignedTo: string;
  revision: number;
  manifestRevision: number;
};
export type CountCaptureEntryDTO = {
  entryId: string;
  itemId: string;
  locationId: string;
  itemName: string;
  locationName: string;
  baseUnit: CountBaseUnit;
  conversions: CountConversion[];
  required: boolean;
  exclusionReason: string | null;
  input: string | null;
  inputUnit: string | null;
  remainderInput: string | null;
  note: string;
  measuredBy: string | null;
  measuredAt: string | null;
  revision: number;
};
export type CountCaptureDTO = CountSessionSummary & {
  entries: CountCaptureEntryDTO[];
  pendingMovements: boolean | null;
  pendingMovementsNote: string;
  submittedAt: string | null;
};
export type CountComparisonStatus =
  "initial" | "provisional" | "conclusive" | "not_comparable";
/** Separate administrator-only surface, never spread into CountCaptureDTO. */
export type CountReviewDTO = {
  sessionId: string;
  branchId: string;
  comparisons: {
    comparisonId: string;
    entryId: string;
    version: number;
    observationId: string;
    baselineObservationId: string | null;
    status: CountComparisonStatus;
    expectedQuantity: string | null;
    observedQuantity: string;
    bookQuantity: string | null;
    periodVariance: string | null;
    bookVariance: string | null;
    unitCost: string | null;
    limitations: string[];
  }[];
};
export type CountReviewEventKind =
  | "settings_saved"
  | "session_created"
  | "session_assigned"
  | "scope_revised"
  | "session_submitted"
  | "session_cancelled"
  | "correction_requested"
  | "transcription_amended"
  | "recount_created"
  | "movement_timing_classified"
  | "review_recorded"
  | "opening_override"
  | "reconciled";
export type CountMovementDisposition =
  | "physical"
  | "accounting"
  | "covered_by_observation"
  | "physical_interval"
  | "excluded";
export type CountComparisonCoverage = {
  complete: boolean;
  pendingMovements: boolean;
  provisionalBaseline: boolean;
  limitations: string[];
};
