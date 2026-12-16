export type CountItem = { itemId: string; name: string; baseUnit: string };
export type CountPhase = "opening" | "closing";
export type CountFrequency = "daily" | "weekly" | "excluded";
export type CountPresentation = {
  id: string;
  name: string;
  baseQuantity: string;
};
export type CountMethod = "standard" | "deli" | "weight_volume";
export type CountMethodConfig = {
  method: CountMethod;
  gramsPerLiter: string | null;
  tareGrams: string | null;
  extraPackQuantity: string | null;
};
export type QuantityDraft = {
  loose: string;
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
    frequency: CountFrequency;
    presentations: CountPresentation[];
    expectedQuantity: string | null;
    referenceDate: string | null;
  };
export type CountPolicy = CountItem &
  CountMethodConfig & {
    frequency: CountFrequency;
    tolerance: string;
  };
export type CountCatalog = {
  items: CountCatalogItem[];
  policies: CountPolicy[] | null;
};
export type CountEntry = CountItem & {
  quantity: string;
  measurement: CountMeasurement | null;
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
  previousQuantity: string | null;
  expectedQuantity: string | null;
  difference: string | null;
  estimatedLoss: string | null;
  movements: Record<string, string>;
};
export type CountDetail = {
  summary: CountSummary;
  entries: CountEntry[];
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
};
export type CountHistoryRow = CountSummary & {
  comparison: CountHistoryComparison | null;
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
