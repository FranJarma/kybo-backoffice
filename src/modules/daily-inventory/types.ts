export type CountItem = { itemId: string; name: string; baseUnit: string };
export type CountEntry = CountItem & { quantity: string };
export type CountSummary = {
  id: string;
  businessDate: string;
  actorName: string;
  submittedAt: string;
};
export type CountComparison = {
  itemId: string;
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
export type CountWorkspace = {
  today: string;
  items: CountItem[];
  history: CountSummary[];
  current: CountDetail | null;
};
