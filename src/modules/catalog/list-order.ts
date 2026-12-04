import { parseListOrder } from "@/lib/list-order";
import type { Entity } from "./types";

export const catalogSortColumns: Record<Entity, readonly string[]> = {
  categories: ["name", "manual"],
  products: ["name", "categoryName", "manual"],
  customers: ["name", "phone", "email"],
  suppliers: ["name", "phone", "email"],
  items: ["code", "name", "class", "baseUnit", "unitCost"],
  "payment-methods": ["name", "kind", "commissionPercent"],
  presentations: [
    "name",
    "supplierName",
    "itemName",
    "baseQuantity",
    "baseUnit",
  ],
};
export const catalogPageSize = 100;
export type ReferenceFilters = {
  itemId?: string;
  supplierId?: string;
  unlinkedItemId?: string;
  cashOnly?: boolean;
};
export type CatalogListOptions = ReferenceFilters & {
  sort?: string | null;
  direction?: string | null;
  individualOnly?: boolean;
  offset?: number;
};
export function catalogListOrder(
  entity: Entity,
  key?: string | null,
  direction?: string | null,
) {
  const order = parseListOrder(catalogSortColumns[entity], key, direction);
  return order.sort === "manual"
    ? { sort: "manual", direction: "asc" as const }
    : order;
}
