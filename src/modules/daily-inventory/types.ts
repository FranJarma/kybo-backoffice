export type CountItem = {
  itemId: string;
  name: string;
  baseUnit: string;
  packaging500?: "cup" | "lid";
};
export type CountPhase = "opening" | "closing";
export type CountFrequency = "daily" | "weekly" | "excluded";
export type CountPresentation = {
  id: string;
  name: string;
  baseQuantity: string;
};
export type CountMethod =
  "standard" | "deli" | "weight_volume" | "volume_fraction";
export type CountPresentationMode =
  "station" | "both" | "loose_station" | "groups_station";
export type CountMethodConfig = {
  stationOnly?: boolean;
  presentationMode?: CountPresentationMode;
  method: CountMethod;
  gramsPerLiter: string | null;
  tareGrams: string | null;
  extraPackQuantity: string | null;
};
export type QuantityDraft = {
  note?: string;
  notCounted?: boolean;
  loose: string;
  /** Explicit kilogram input; older measurements retain loose in the base unit. */
  looseKg?: string;
  /** Estimated contents in equivalent open containers, in quarter increments. */
  openFraction?: string;
  packs: Record<string, string>;
  pieces: string;
  sealedKg: string;
  openKg: string;
  slicedKg: string;
  openContainers: string;
  grossKg: string;
};
export type CountMeasurement = {
  draft: QuantityDraft;
  config: CountMethodConfig;
  presentations: CountPresentation[];
};
export type CountCatalogItem = CountItem &
  CountMethodConfig & {
    saleChecks?: Record<string, string>;
    frequency: CountFrequency;
    presentations: CountPresentation[];
    expectedQuantity?: string | null;
    referenceDate?: string | null;
    expectedByLocation?: Record<string, string | null>;
  };
export type CountSeverity = "normal" | "warning" | "critical" | "uncompared";
export type CountThresholds = {
  normalPercent: string;
  criticalPercent: string;
  criticalQuantity: string | null;
};
export type CountResult = {
  saleChecks?: { verified: number; pending: number };
  notCountedCount?: number;
  normalCount: number;
  warningCount: number;
  criticalCount: number;
  uncomparedCount: number;
  severity: CountSeverity;
};
export type CountCriticalItem = {
  name: string;
  deviationPercent: string | null;
};
export type CountAlert = CountSummary & {
  criticalItems: CountCriticalItem[];
  pendingInitial: boolean;
  notCounted: number;
};
export type CountAlerts = { total: number; alerts: CountAlert[] };
export type CountPolicy = CountItem &
  CountMethodConfig & {
    frequency: CountFrequency;
    tolerance: string;
    thresholds: CountThresholds;
  };
export type CountLocation = { id: string; name: string };
export type CountLocationEntry = {
  locationId: string;
  locationName: string;
  quantity: string | null;
  measurement: CountMeasurement | null;
  movementTotals: Record<string, string>;
};
export type CountLocationDifference = {
  locationId: string;
  expectedQuantity: string | null;
  difference: string | null;
};
export type CountReplenishment = {
  itemId: string;
  itemName: string;
  baseUnit: string;
  locationName: string;
  kind: "transfer" | "production" | "purchase";
  quantity: string;
  sources: string[];
  remainingQuantity: string;
  reviewSource?: boolean;
  completePackUnavailable?: boolean;
  transferPackQuantity?: string;
};
export type CountCatalog = {
  locations: CountLocation[];
  items: CountCatalogItem[];
  policies: CountPolicy[] | null;
};
export type CountEntry = CountItem & {
  quantity: string | null;
  measurement: CountMeasurement | null;
  locationCounts?: CountLocationEntry[] | null;
};
export type CountSummary = {
  id: string;
  businessDate: string;
  phase: CountPhase;
  actorId: string;
  actorName: string;
  submittedAt: string;
};
export type CountComparison = {
  itemId: string;
  previousDate: string | null;
  tolerance: string;
  outsideTolerance: boolean;
  thresholds: CountThresholds | null;
  deviationPercent: string | null;
  severity: CountSeverity;
  previousQuantity: string | null;
  expectedQuantity: string | null;
  difference: string | null;
  estimatedLoss: string | null;
  movements: Record<string, string>;
  locationDifferences?: CountLocationDifference[];
  possibleTransfer?: boolean;
};
export type InitialRow = {
  itemId: string;
  name: string;
  baseUnit: string;
  locationId: string;
  location: string;
  date: string;
  current: string;
  counted: string;
  target: string;
  delta: string;
  unitCost: string | null;
};
export type InitialReview = {
  countId: string;
  fingerprint: string;
  rows: InitialRow[];
  itemCount: number;
  recipes: number;
};
export type CountDetail = {
  initialStock?: "pending" | "approved";
  summary: CountSummary;
  result: CountResult | null;
  entries: CountEntry[];
  replenishment?: CountReplenishment[] | null;
  review: { previousDate: string | null; rows: CountComparison[] } | null;
};
export type CountHistoryComparison = {
  previousDate: string | null;
  missingCount: number;
  excessCount: number;
  uncomparedCount: number;
  comparedCount: number;
  estimatedLoss: string;
  missingCostCount: number;
  outsideToleranceCount: number;
  possibleTransferCount?: number;
};
export type CountHistoryRow = CountSummary & {
  comparison: CountHistoryComparison | null;
  result: CountResult | null;
};
export type CountHistoryRange = { dateFrom: string; dateTo: string };
export type CountWorkspace = CountCatalog & {
  today: string;
  history: CountHistoryRow[];
  historyRange: CountHistoryRange;
  canReview: boolean;
  current: CountDetail | null;
  opening: CountDetail | null;
  phase: CountPhase;
  previousClosingDate: string | null;
};

export function canConsolidateWorkLocations(rows: { name: string }[]) {
  return (
    rows.length === 3 &&
    ["Barra", "Cocina", "Depósito principal"].every((name) =>
      rows.some((row) => row.name === name),
    )
  );
}
