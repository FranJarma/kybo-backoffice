export type ListOrder = { sort: string; direction: "asc" | "desc" };
export function parseListOrder(
  keys: readonly string[],
  sort?: string | null,
  direction?: string | null,
): ListOrder {
  return {
    sort: sort && keys.includes(sort) ? sort : "name",
    direction: direction === "desc" ? "desc" : "asc",
  };
}
export const stockSortKeys = ["name", "physicalQuantity"] as const;
export function recipeSortKeys(kind?: string) {
  return kind === "product"
    ? ["name", "priceCounter"]
    : kind === "preparation"
      ? ["name", "yieldQuantity"]
      : ["name"];
}
