import { catalogOrderBy } from "./list-order-sql";
import {
  catalogListOrder,
  catalogPageSize,
  type CatalogListOptions,
} from "./list-order";
import {
  ingredientReplacements,
  requireCostingAdmin,
} from "../pricing/costing-service";
import { integer } from "../inventory/decimal";
import { randomUUID } from "node:crypto";
import { automaticCategoryAppearance } from "./category-appearance";
import { bindCatalogImage } from "./image-binding";
import { productFields, checkProductCategory } from "./product-fields";
import {
  isOrderedEntity,
  lockCatalogOrder,
  nextCatalogOrder,
} from "./ordering";
import {
  requireCatalogManagement,
  requireCatalogRead,
  requireAdministrator,
} from "../branches/context";
import {
  modifierOptionComponents,
  recipeModifierOptionComponents,
  saleLineComponents,
} from "@/db/modifier-schema";
import type { AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import type { Entity, ListResult, CatalogRow } from "./types";
import { AppError } from "@/lib/errors";
import {
  and,
  eq,
  ilike,
  isNull,
  isNotNull,
  count,
  inArray,
  sql,
} from "drizzle-orm";
import {
  suppliers,
  customers,
  paymentMethods,
  items,
  products,
  productCategories,
  productPrices,
  purchasePresentations,
  auditEvents,
} from "@/db/business-schema";
import { parseInput, parseUpdate } from "./validation";
import type { ProductSetup } from "./validation";
import { applyProductSetup, lockProductSetup } from "../products/onboarding";
import { itemSuppliers } from "@/db/sourcing-schema";
import { recipes, recipeOptions, recipeLines } from "@/db/recipe-schema";
import { productionOrders } from "@/db/production-order-schema";
import { inventoryMovements } from "@/db/inventory-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import { inventoryValuations } from "@/db/stock-schema";
import { productFulfillmentVersions } from "@/db/product-fulfillment-schema";
import { purchaseOrderLines } from "@/db/procurement-schema";
import { catalogFinalPrice } from "@/modules/pricing/amounts";

const tables = {
  suppliers,
  customers,
  "payment-methods": paymentMethods,
  items,
  products,
  categories: productCategories,
  presentations: purchasePresentations,
};
type QueryDb = Pick<AppDb, "select" | "insert" | "update" | "delete">;
type DbRow = Record<string, unknown>;

function serialize(row: DbRow): CatalogRow {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      value instanceof Date ? value.toISOString() : value,
    ]),
  ) as CatalogRow;
}

async function enrich(
  db: QueryDb,
  entity: Entity,
  rows: DbRow[],
): Promise<CatalogRow[]> {
  const result = rows.map(serialize);
  if (!result.length) return result;
  const ids = result.map((row) => row.id);
  if (entity === "categories") {
    const candidates = await db
      .select({
        id: products.id,
        categoryId: products.categoryId,
        imageAssetId: products.imageAssetId,
      })
      .from(products)
      .where(
        and(inArray(products.categoryId, ids), isNull(products.archivedAt)),
      );
    const groups = new Map<string, typeof candidates>();
    for (const product of candidates) {
      if (!product.categoryId) continue;
      const group = groups.get(product.categoryId) ?? [];
      group.push(product);
      groups.set(product.categoryId, group);
    }
    return result.map((row) => {
      const automatic = automaticCategoryAppearance(
        row.id,
        groups.get(row.id) ?? [],
      );
      return {
        ...row,
        automaticPhotoSrc: automatic.photoSrc ?? null,
        automaticImageAssetId: automatic.imageAssetId,
      };
    });
  }
  if (entity === "products") {
    const prices = await db
      .select()
      .from(productPrices)
      .where(inArray(productPrices.productId, ids));
    const categories = await db.select().from(productCategories);
    return result.map((row) => ({
      ...row,
      priceBasis: "net",
      categoryName:
        categories.find((c) => c.id === row.categoryId)?.name ?? null,
      categoryArchived: !!categories.find((c) => c.id === row.categoryId)
        ?.archivedAt,
      priceCounter:
        prices.find((p) => p.productId === row.id && p.channel === "counter")
          ?.amount ?? null,
      pricePedidosYa:
        prices.find((p) => p.productId === row.id && p.channel === "pedidosya")
          ?.amount ?? null,
      priceUberEats:
        prices.find((p) => p.productId === row.id && p.channel === "ubereats")
          ?.amount ?? null,
    }));
  }
  if (entity === "presentations") {
    const references = await db
      .select({
        id: purchasePresentations.id,
        supplierName: suppliers.name,
        itemName: items.name,
        baseUnit: items.baseUnit,
      })
      .from(purchasePresentations)
      .innerJoin(suppliers, eq(suppliers.id, purchasePresentations.supplierId))
      .innerJoin(items, eq(items.id, purchasePresentations.itemId))
      .where(inArray(purchasePresentations.id, ids));
    return result.map((row) => ({
      ...row,
      ...references.find((ref) => ref.id === row.id),
    }));
  }
  return result;
}

async function checkReferences(db: QueryDb, input: DbRow, previous?: DbRow) {
  for (const [key, table] of [
    ["supplierId", suppliers],
    ["itemId", items],
  ] as const) {
    const id = input[key] as string;
    const [reference] = await db
      .select()
      .from(table)
      .where(eq(table.id, id))
      .for("update");
    if (!reference)
      throw new AppError(
        "NOT_FOUND",
        "El proveedor o insumo ya no existe.",
        404,
      );
    if (reference.archivedAt && previous?.[key] !== id)
      throw new AppError(
        "ARCHIVED_REFERENCE",
        "Elegí un proveedor y un insumo activos.",
        409,
      );
  }
}

async function writePrices(
  db: QueryDb,
  id: string,
  input: DbRow,
  rate: string | null,
) {
  await db.delete(productPrices).where(eq(productPrices.productId, id));
  const channels = [
    ["priceCounter", "counter"],
    ["pricePedidosYa", "pedidosya"],
    ["priceUberEats", "ubereats"],
  ] as const;
  for (const [key, channel] of channels) {
    const amount = input[key] as string | null;
    if (amount !== null) {
      catalogFinalPrice(amount, rate);
      await db.insert(productPrices).values({ productId: id, channel, amount });
    }
  }
}

export function createCatalogService(db: AppDb) {
  return {
    async getRecord(actor: Actor, entity: Entity, id: string) {
      await requireCatalogRead(db, actor);
      const table = tables[entity];
      const [row] = await db.select().from(table).where(eq(table.id, id));
      if (!row)
        throw new AppError("NOT_FOUND", "No se encontró el registro.", 404);
      return (await enrich(db, entity, [row]))[0];
    },
    async listRecords(
      actor: Actor,
      entity: Entity,
      search = "",
      archived = false,
      recipeUsableOnly = false,
      itemScope = "",
      itemClass = "",
      options: CatalogListOptions = {},
    ): Promise<ListResult> {
      const priced =
        entity === "items" &&
        !archived &&
        (itemScope === "replacements" ||
          (itemScope === "ingredients" &&
            actor.role === "admin" &&
            !!actor.branchId));
      const ctx = priced ? await requireCostingAdmin(db, actor) : null;
      if (!ctx) await requireCatalogRead(db, actor);
      const table = tables[entity];
      const query = search
        .trim()
        .slice(0, 160)
        .replace(/[\\%_]/g, "\\$&");
      const start = options.offset ?? 0;
      const offset =
        Number.isSafeInteger(start) && start >= 0 && start <= 1000000
          ? start
          : 0;
      const condition = and(
        entity === "items" &&
          (itemScope === "stock" || itemScope === "purchase")
          ? eq(items.stockTracked, true)
          : undefined,
        entity === "items" && itemScope === "purchase"
          ? eq(items.purchasable, true)
          : undefined,
        entity === "payment-methods" && options.cashOnly
          ? eq(paymentMethods.kind, "cash")
          : undefined,
        entity === "presentations" && options.itemId
          ? eq(purchasePresentations.itemId, options.itemId)
          : undefined,
        entity === "presentations" && options.supplierId
          ? eq(purchasePresentations.supplierId, options.supplierId)
          : undefined,
        entity === "suppliers" && options.unlinkedItemId
          ? and(
              sql`not exists (select 1 from ${itemSuppliers} where ${itemSuppliers.itemId} = ${options.unlinkedItemId} and ${itemSuppliers.supplierId} = ${suppliers.id})`,
              sql`not exists (select 1 from ${purchasePresentations} where ${purchasePresentations.itemId} = ${options.unlinkedItemId} and ${purchasePresentations.supplierId} = ${suppliers.id})`,
            )
          : undefined,
        entity === "products" && options.individualOnly
          ? eq(products.kind, "individual")
          : undefined,
        entity === "items" && itemScope === "direct"
          ? and(
              eq(items.baseUnit, "unit"),
              eq(items.stockTracked, true),
              inArray(items.class, ["food", "beverage", "packaging", "other"]),
            )
          : undefined,
        entity === "items" &&
          (recipeUsableOnly ||
            itemScope === "ingredients" ||
            itemScope === "recipe")
          ? eq(items.recipeUsable, true)
          : undefined,
        entity === "items" && itemScope === "ingredients"
          ? inArray(items.class, ["food", "beverage"])
          : entity === "items" && itemScope === "recipe"
            ? inArray(items.class, ["food", "beverage", "packaging"])
            : undefined,
        entity === "items" && itemClass
          ? eq(items.class, itemClass)
          : undefined,
        archived ? isNotNull(table.archivedAt) : isNull(table.archivedAt),
        query ? ilike(table.name, `%${query}%`) : undefined,
      );
      if (ctx) {
        return db.transaction(
          async (tx) => {
            const { sort, direction } = catalogListOrder(
              entity,
              options.sort,
              options.direction,
            );
            const byCost = sort === "unitCost";
            const matching = tx
              .select()
              .from(items)
              .where(condition)
              .orderBy(...catalogOrderBy(entity, items, byCost ? {} : options));
            const rows = await (byCost
              ? matching
              : matching.limit(catalogPageSize).offset(offset));
            const total = byCost
              ? rows.length
              : (
                  await tx
                    .select({ value: count() })
                    .from(items)
                    .where(condition)
                )[0].value;
            if (!rows.length) return { rows: [], total };
            const prices = await ingredientReplacements(tx, ctx.branchId);
            if (byCost) {
              // Sort the displayed amounts, not the fallback stored per gram or ml.
              rows.sort((a, b) => {
                const x = prices.get(a.id)?.replacementCost,
                  y = prices.get(b.id)?.replacementCost;
                if (x == null || y == null)
                  return Number(x == null) - Number(y == null);
                const delta = integer(x) - integer(y);
                return Number(direction === "asc" ? delta : -delta);
              });
            }
            const page = byCost
              ? rows.slice(offset, offset + catalogPageSize)
              : rows;
            return {
              rows: page.map((row) => ({
                ...serialize(row),
                ...prices.get(row.id),
              })),
              total,
            };
          },
          { isolationLevel: "repeatable read", accessMode: "read only" },
        );
      }
      const rows = await db
        .select()
        .from(table)
        .where(condition)
        .orderBy(...catalogOrderBy(entity, table, options))
        .limit(catalogPageSize)
        .offset(offset);
      const [total] = await db
        .select({ value: count() })
        .from(table)
        .where(condition);
      return { rows: await enrich(db, entity, rows), total: total.value };
    },
    async createRecord(
      actor: Actor,
      entity: Entity,
      input: unknown,
    ): Promise<CatalogRow> {
      await requireCatalogManagement(db, actor);
      const values = parseInput(entity, input);
      const setup =
        entity === "products"
          ? (values.setup as ProductSetup | undefined)
          : undefined;
      if (setup && !values.kind)
        values.kind = setup.mode === "combo" ? "combo" : "individual";
      return db.transaction(async (tx) => {
        if (entity === "payment-methods") await requireAdministrator(tx, actor);
        if (setup) await lockProductSetup(tx);
        if (isOrderedEntity(entity))
          values.sortOrder = await nextCatalogOrder(tx, entity);
        if (entity === "presentations") await checkReferences(tx, values);
        if (entity === "products") await checkProductCategory(tx, values);
        if (
          (entity === "products" || entity === "categories") &&
          values.imageAssetId
        ) {
          const id = randomUUID();
          await bindCatalogImage(tx, actor.id, entity, id, values);
          values.id = id;
        }
        // Validation above whitelists the fields for this table, including required name.
        const inserted =
          entity === "products"
            ? productFields(values)
            : (values as { name: string });
        const [row] = await tx
          .insert(tables[entity])
          .values(inserted)
          .returning();
        if (entity === "products") {
          await writePrices(
            tx,
            row.id,
            values,
            "vatRate" in row ? (row.vatRate as string | null) : null,
          );
          if (setup) await applyProductSetup(tx, actor, row.id, setup);
        }
        const [after] = await enrich(tx, entity, [row]);
        await tx.insert(auditEvents).values({
          actorId: actor.id,
          entity,
          recordId: row.id,
          action: "create",
          after,
        });
        return after;
      });
    },
    async updateRecord(
      actor: Actor,
      entity: Entity,
      id: string,
      input: unknown,
    ): Promise<CatalogRow> {
      await requireCatalogManagement(db, actor);
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          id,
        )
      )
        throw new AppError("VALIDATION", "Identificador inválido.", 400);
      const change = parseUpdate(input);
      const values = change.fields ? parseInput(entity, change.fields) : null;
      const setup =
        entity === "products"
          ? (values?.setup as ProductSetup | undefined)
          : undefined;
      if (values && isOrderedEntity(entity)) delete values.sortOrder;
      const table = tables[entity];
      return db.transaction(async (tx) => {
        if (entity === "payment-methods") await requireAdministrator(tx, actor);
        if (setup) await lockProductSetup(tx);
        if (isOrderedEntity(entity)) await lockCatalogOrder(tx, entity);
        const [current] = await tx
          .select()
          .from(table)
          .where(eq(table.id, id))
          .for("update");
        if (!current)
          throw new AppError("NOT_FOUND", "La ficha no existe.", 404);
        if (current.revision !== change.revision)
          throw new AppError(
            "CONFLICT",
            "Otra persona modificó esta ficha. Recargá los datos antes de guardar.",
            409,
          );
        const [before] = await enrich(tx, entity, [current]);
        if (entity === "presentations" && values)
          await checkReferences(tx, values, current);
        if (entity === "presentations" && change.archived === false)
          await checkReferences(tx, current);
        if (
          entity === "items" &&
          values &&
          (values.baseUnit !== before.baseUnit ||
            values.stockTracked !== before.stockTracked)
        ) {
          const [used] = await tx
            .select({ id: purchasePresentations.id })
            .from(purchasePresentations)
            .where(eq(purchasePresentations.itemId, id))
            .limit(1);
          const [hasHistory] = await tx
            .select({ id: inventoryMovements.id })
            .from(inventoryMovements)
            .where(eq(inventoryMovements.itemId, id))
            .limit(1);
          const [physicalHistory] = await tx
            .select({ id: stockMovements.id })
            .from(stockMovements)
            .where(eq(stockMovements.itemId, id))
            .limit(1);
          const [directProduct] = await tx
            .select({ id: productFulfillmentVersions.id })
            .from(productFulfillmentVersions)
            .where(eq(productFulfillmentVersions.itemId, id))
            .limit(1);
          const [recipeUse] = await tx
            .select({ id: recipeOptions.id })
            .from(recipeOptions)
            .where(eq(recipeOptions.itemId, id))
            .limit(1);
          const [recipeOutput] = await tx
            .select({ id: recipes.id })
            .from(recipes)
            .where(eq(recipes.outputItemId, id))
            .limit(1);
          const [modifierUse] = await tx
            .select({ id: modifierOptionComponents.id })
            .from(modifierOptionComponents)
            .where(eq(modifierOptionComponents.itemId, id))
            .limit(1);
          const [overrideUse] = await tx
            .select({ id: recipeModifierOptionComponents.id })
            .from(recipeModifierOptionComponents)
            .where(eq(recipeModifierOptionComponents.itemId, id))
            .limit(1);
          const [saleUse] = await tx
            .select({ id: saleLineComponents.id })
            .from(saleLineComponents)
            .where(eq(saleLineComponents.itemId, id))
            .limit(1);
          const [stockUse] = await tx
            .select({ itemId: inventoryValuations.itemId })
            .from(inventoryValuations)
            .where(
              and(
                eq(inventoryValuations.itemId, id),
                sql`(${inventoryValuations.quantity} <> 0 or ${inventoryValuations.value} is null or ${inventoryValuations.value} <> 0)`,
              ),
            )
            .limit(1);
          const [productionUse] = await tx
            .select({ id: productionOrders.id })
            .from(productionOrders)
            .innerJoin(
              recipeLines,
              eq(recipeLines.versionId, productionOrders.recipeVersionId),
            )
            .innerJoin(recipeOptions, eq(recipeOptions.lineId, recipeLines.id))
            .where(eq(recipeOptions.itemId, id))
            .limit(1);
          const unitChanged = values.baseUnit !== before.baseUnit;
          // Orders take their unit snapshot under this same item lock. Keep
          // historical document units stable even before the first receipt.
          const procurement = await tx.execute(
            sql`select to_regclass('public.purchase_order_lines') as name`,
          );
          const [purchaseUse] = procurement.rows[0]?.name
            ? await tx
                .select({ id: purchaseOrderLines.id })
                .from(purchaseOrderLines)
                .where(eq(purchaseOrderLines.itemId, id))
                .limit(1)
            : [];
          if (
            (unitChanged &&
              (used || recipeUse || modifierUse || overrideUse)) ||
            hasHistory ||
            physicalHistory ||
            directProduct ||
            recipeOutput ||
            saleUse ||
            stockUse ||
            productionUse ||
            purchaseUse
          )
            throw new AppError(
              unitChanged ? "UNIT_IN_USE" : "STOCK_TRACKING_IN_USE",
              unitChanged
                ? "Este artículo ya tiene referencias o historial. Conservá su unidad base."
                : "No se puede cambiar la modalidad de inventario: el artículo tiene stock, operaciones registradas o se utiliza como producto de salida. Las recetas y presentaciones por sí solas no impiden el cambio.",
              409,
            );
        }
        if (entity === "products" && values) {
          if (values.kind && values.kind !== before.kind)
            throw new AppError(
              "VALIDATION",
              "El tipo de producto no se puede cambiar. Creá otra ficha.",
              400,
            );
          await checkProductCategory(tx, values, before);
        }
        if ((entity === "products" || entity === "categories") && values)
          await bindCatalogImage(
            tx,
            actor.id,
            entity,
            current.id,
            values,
            before,
          );
        const fields = values
          ? entity === "products"
            ? productFields(values)
            : values
          : { archivedAt: change.archived ? new Date() : null };
        const [updated] = await tx
          .update(table)
          .set({
            ...fields,
            revision: current.revision + 1,
            updatedAt: new Date(),
          })
          .where(and(eq(table.id, id), eq(table.revision, change.revision)))
          .returning();
        if (!updated)
          throw new AppError(
            "CONFLICT",
            "La ficha cambió. Recargá los datos.",
            409,
          );
        if (entity === "products" && values)
          await writePrices(
            tx,
            id,
            values,
            "vatRate" in updated ? (updated.vatRate as string | null) : null,
          );
        if (setup) await applyProductSetup(tx, actor, id, setup);
        const [after] = await enrich(tx, entity, [updated]);
        await tx.insert(auditEvents).values({
          actorId: actor.id,
          entity,
          recordId: id,
          action: values ? "update" : change.archived ? "archive" : "restore",
          before,
          after,
        });
        return after;
      });
    },
  };
}
