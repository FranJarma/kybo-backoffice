import { asc, desc, sql, type SQLWrapper } from "drizzle-orm";
import { nameOrderKeySql } from "@/db/name-order";
import {
  items,
  suppliers,
  customers,
  paymentMethods,
  products,
  productCategories,
  purchasePresentations,
} from "@/db/business-schema";
import { catalogListOrder, type CatalogListOptions } from "./list-order";
import type { Entity } from "./types";

export function catalogOrderBy(
  entity: Entity,
  table: { name: SQLWrapper; id: SQLWrapper },
  options: CatalogListOptions,
) {
  const { sort, direction } = catalogListOrder(
    entity,
    options.sort,
    options.direction,
  );
  if (sort === "manual") {
    const order =
      entity === "products" ? products.sortOrder : productCategories.sortOrder;
    // Must match moveCatalogRecord, including legacy rows sharing a rank.
    return [asc(order), asc(table.name), asc(table.id)];
  }
  const referenceItem = (column: SQLWrapper) =>
    sql`(select ${column} from ${items} where ${items.id} = ${purchasePresentations.itemId})`;
  const contact = entity === "customers" ? customers : suppliers;
  const unit =
    entity === "presentations" ? referenceItem(items.baseUnit) : items.baseUnit;
  const expressions: Record<string, SQLWrapper> = {
    name: nameOrderKeySql(table.name),
    code: nameOrderKeySql(items.code),
    class: sql`case ${items.class} when 'food' then 'alimento' when 'beverage' then 'bebida' when 'packaging' then 'descartable' when 'cleaning' then 'limpieza' when 'other' then 'otro' else 'sin clasificar' end collate "C"`,
    kind: sql`case ${paymentMethods.kind} when 'cash' then 'efectivo' when 'card' then 'tarjeta' when 'transfer' then 'transferencia' else 'otro' end collate "C"`,
    unitCost: items.unitCost,
    commissionPercent: paymentMethods.commissionPercent,
    baseQuantity: purchasePresentations.baseQuantity,
    baseUnit: nameOrderKeySql(
      sql`case when ${unit} = 'unit' then 'unidad' else ${unit} end`,
    ),
    email: nameOrderKeySql(contact.email),
    phone: nameOrderKeySql(contact.phone),
    supplierName: nameOrderKeySql(
      sql`(select ${suppliers.name} from ${suppliers} where ${suppliers.id} = ${purchasePresentations.supplierId})`,
    ),
    itemName: nameOrderKeySql(referenceItem(items.name)),
    categoryName: nameOrderKeySql(
      sql`coalesce((select ${productCategories.name} from ${productCategories} where ${productCategories.id} = ${products.categoryId}),'Sin categoría')`,
    ),
  };
  const key = expressions[sort];
  return [
    sql`${direction === "desc" ? desc(key) : asc(key)} nulls last`,
    asc(table.id),
  ];
}
