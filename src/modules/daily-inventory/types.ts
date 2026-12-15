export type CountItem = { itemId: string; name: string; baseUnit: string };
export type CountFrequency = "daily" | "weekly" | "excluded";
export type CountPresentation = {
  id: string;
  name: string;
  baseQuantity: string;
};
export type CountCatalogItem = CountItem & {
  frequency: CountFrequency;
  presentations: CountPresentation[];
};
export type CountPolicy = CountItem & {
  frequency: CountFrequency;
  tolerance: string;
};
export type CountCatalog = {
  items: CountCatalogItem[];
  policies: CountPolicy[] | null;
};
export type CountEntry = CountItem & { quantity: string };
export type CountSummary = {
  id: string;
  businessDate: string;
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
};
