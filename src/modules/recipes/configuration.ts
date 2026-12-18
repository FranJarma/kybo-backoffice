import { productFulfillments } from "@/db/product-fulfillment-schema";
import { branchProducts } from "@/db/branch-schema";
import { canSellProduct } from "@/modules/products/availability";
import { randomUUID } from "node:crypto";
import { publishGroup } from "@/modules/modifiers/service";
import { eq, asc, and, inArray, sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import { items, products, productPrices } from "@/db/business-schema";
import {
  recipeVersions,
  recipes,
  recipeLines,
  recipeOptions,
} from "@/db/recipe-schema";
import {
  modifierGroups,
  modifierGroupVersions,
  modifierOptions,
  modifierOptionComponents,
  recipeModifierGroups,
  recipeModifierOptions,
  recipeModifierOptionComponents,
  recipeModifierOptionPrices,
} from "@/db/modifier-schema";
import {
  notFound,
  invalid,
  conflict,
  type Tx,
} from "@/modules/inventory/service";
import { recipeDefinition } from "./service";
import type {
  Configuration,
  ConfiguredOption,
} from "@/modules/modifiers/types";
import type { BindingInput } from "@/modules/modifiers/validation";
import type { SaleChannel } from "@/modules/sales/types";
import type { Actor } from "@/lib/access";
import { salesAccess } from "@/modules/sales/validation";
import { defaultSelections, resolveComposition } from "./composition";
import { catalogFinalPrice } from "@/modules/pricing/amounts";
export async function loadConfiguration(
  db: AppDb | Tx,
  recipeVersionId: string,
  definition?: Awaited<ReturnType<typeof recipeDefinition>>,
): Promise<Configuration> {
  // Published versions and their group bindings are immutable. A recipe
  // without modifiers still needs its version and fixed ingredients.
  const bindings = await db
    .select({
      version: {
        id: recipeVersions.id,
        version: recipeVersions.version,
        compositionModel: recipeVersions.compositionModel,
        yieldQuantity: recipeVersions.yieldQuantity,
      },
      group: recipeModifierGroups,
    })
    .from(recipeVersions)
    .leftJoin(
      recipeModifierGroups,
      eq(recipeModifierGroups.recipeVersionId, recipeVersions.id),
    )
    .where(eq(recipeVersions.id, recipeVersionId))
    .orderBy(asc(recipeModifierGroups.position));
  const v = bindings[0]?.version;
  if (!v) notFound();
  // Checkout only needs the fixed composition, not the recipe editor's target,
  // history and repeated version reads. Retain the supplied-definition path.
  const fixed =
    definition?.versionId === v.id
      ? definition.lines.map((l) => l.options[0])
      : (
          await db
            .select({
              lineId: recipeLines.id,
              option: recipeOptions,
              archivedAt: items.archivedAt,
              itemClass: items.class,
            })
            .from(recipeLines)
            .innerJoin(recipeOptions, eq(recipeOptions.lineId, recipeLines.id))
            .innerJoin(items, eq(items.id, recipeOptions.itemId))
            .where(eq(recipeLines.versionId, v.id))
            .orderBy(asc(recipeLines.position), asc(recipeOptions.position))
        )
          .filter(
            (row, i, rows) => i === 0 || rows[i - 1].lineId !== row.lineId,
          )
          .map(({ option, archivedAt, itemClass }) => ({
            ...option,
            name: option.itemName,
            archived: !!archivedAt,
            itemClass,
            unitCost: null,
          }));
  const config: Configuration = {
    recipeVersionId: v.id,
    revision: v.version,
    model: v.compositionModel as Configuration["model"],
    yieldQuantity: v.yieldQuantity,
    fixed,
    groups: [],
  };
  const rows = bindings.flatMap(({ group }) => (group ? [group] : []));
  const opts = rows.length
    ? await db
        .select({ binding: recipeModifierOptions, option: modifierOptions })
        .from(recipeModifierOptions)
        .innerJoin(
          modifierOptions,
          eq(modifierOptions.id, recipeModifierOptions.optionId),
        )
        .where(eq(recipeModifierOptions.recipeVersionId, v.id))
        .orderBy(asc(modifierOptions.position))
    : [];
  const inheritedIds = opts
    .filter(({ binding }) => binding.mode !== "override")
    .map(({ option }) => option.id);
  const overrideIds = opts
    .filter(({ binding }) => binding.mode === "override")
    .map(({ binding }) => binding.id);
  const bindingIds = opts.map(({ binding }) => binding.id);
  const inherited = inheritedIds.length
    ? await db
        .select()
        .from(modifierOptionComponents)
        .where(inArray(modifierOptionComponents.optionId, inheritedIds))
    : [];
  const overrides = overrideIds.length
    ? await db
        .select()
        .from(recipeModifierOptionComponents)
        .where(
          inArray(
            recipeModifierOptionComponents.recipeModifierOptionId,
            overrideIds,
          ),
        )
    : [];
  const allPrices = bindingIds.length
    ? await db
        .select()
        .from(recipeModifierOptionPrices)
        .where(
          inArray(
            recipeModifierOptionPrices.recipeModifierOptionId,
            bindingIds,
          ),
        )
    : [];
  const itemIds = [
    ...new Set([...inherited, ...overrides].map((c) => c.itemId)),
  ];
  const stock = new Map(
    (itemIds.length
      ? await db.select().from(items).where(inArray(items.id, itemIds))
      : []
    ).map((i) => [i.id, i]),
  );
  for (const row of rows) {
    const options: ConfiguredOption[] = [];
    for (const { binding: b, option: o } of opts.filter(
      ({ binding }) => binding.recipeModifierGroupId === row.id,
    )) {
      const components =
        b.mode === "override"
          ? overrides.filter((c) => c.recipeModifierOptionId === b.id)
          : inherited.filter((c) => c.optionId === o.id);
      const prices = allPrices.filter((p) => p.recipeModifierOptionId === b.id);
      options.push({
        id: b.id,
        optionId: o.id,
        key: o.key,
        name: o.name,
        kind: o.kind as ConfiguredOption["kind"],
        instruction: o.instruction,
        enabled: b.enabled,
        defaultCount: b.defaultCount,
        maxCount: b.maxCount,
        mode: b.mode as ConfiguredOption["mode"],
        components: components.map((c) => ({
          ...c,
          itemClass: stock.get(c.itemId)?.class,
          archived:
            !stock.get(c.itemId) ||
            !!stock.get(c.itemId)?.archivedAt ||
            stock.get(c.itemId)?.baseUnit !== c.baseUnit,
        })),
        prices: Object.fromEntries(prices.map((p) => [p.channel, p.surcharge])),
      });
    }
    config.groups.push({ ...row, options });
  }
  return config;
}
export async function saveBindings(
  tx: Tx,
  recipeVersionId: string,
  productId: string,
  bindings: BindingInput[],
  actor: Actor,
  previousVersionId?: string,
) {
  const channels = (
    await tx
      .select()
      .from(productPrices)
      .where(eq(productPrices.productId, productId))
  ).map((p) => p.channel as SaleChannel);
  const seen = new Set<string>();
  for (const [position, g] of bindings.entries()) {
    if (!!g.groupVersionId === !!g.draft)
      invalid("Elegí un grupo existente o un borrador nuevo.");
    let groupVersionId = g.groupVersionId;
    if (g.draft) {
      if (g.draft.id || g.draft.revision)
        invalid("La conversión solo crea grupos nuevos.");
      groupVersionId = (await publishGroup(tx, actor, g.draft)).versionId;
    }
    if (!groupVersionId) invalid("Falta el grupo.");

    const [v] = await tx
      .select()
      .from(modifierGroupVersions)
      .where(eq(modifierGroupVersions.id, groupVersionId!));
    if (!v) invalid("Grupo inexistente.");
    const [identity] = await tx
      .select()
      .from(modifierGroups)
      .where(eq(modifierGroups.id, v.groupId))
      .for("update");
    if (identity.archivedAt) {
      const assigned = previousVersionId
        ? await tx
            .select()
            .from(recipeModifierGroups)
            .where(
              and(
                eq(recipeModifierGroups.recipeVersionId, previousVersionId),
                eq(recipeModifierGroups.groupVersionId, v.id),
              ),
            )
        : [];
      if (!assigned.length) invalid("El grupo está archivado.");
    }
    if (seen.has(v.groupId)) invalid("No repitas el grupo.");
    seen.add(v.groupId);
    if (g.min > g.max) invalid("Límites inválidos.");
    const source = await tx
      .select()
      .from(modifierOptions)
      .where(eq(modifierOptions.groupVersionId, v.id));
    if (
      new Set(g.options.map((o) => o.optionId ?? o.optionKey)).size !==
      g.options.length
    )
      invalid("Opción duplicada.");
    const [row] = await tx
      .insert(recipeModifierGroups)
      .values({
        recipeVersionId,
        groupId: v.groupId,
        groupVersionId: v.id,
        name: g.name,
        min: g.min,
        max: g.max,
        factor: g.factor,
        position,
      })
      .returning();
    const optionRows: (typeof recipeModifierOptions.$inferInsert)[] = [];
    const componentRows: (typeof recipeModifierOptionComponents.$inferInsert)[] =
      [];
    const priceRows: (typeof recipeModifierOptionPrices.$inferInsert)[] = [];
    const overrideIds = [
      ...new Set(g.options.flatMap((b) => b.components.map((c) => c.itemId))),
    ].sort();
    const overrideItems = new Map(
      (overrideIds.length
        ? await tx
            .select()
            .from(items)
            .where(inArray(items.id, overrideIds))
            .orderBy(asc(items.id))
            .for("update")
        : []
      ).map((item) => [item.id, item]),
    );
    for (const b of g.options) {
      const option =
        source.find((o) =>
          b.optionId ? o.id === b.optionId : o.key === b.optionKey,
        ) ?? invalid("Opción ajena al grupo.");
      if (b.defaultCount > b.maxCount || (!b.enabled && b.defaultCount))
        invalid("Selección predeterminada inválida.");
      if (
        option.kind === "instruction" &&
        (b.mode === "override" || b.components.length)
      )
        invalid("Una instrucción no admite ingredientes.");
      if (b.mode === "inherit" && b.components.length)
        invalid("La composición heredada no admite reemplazos.");
      const saved = { id: randomUUID() };
      optionRows.push({
        id: saved.id,
        recipeVersionId,
        recipeModifierGroupId: row.id,
        groupVersionId: v.id,
        optionId: option.id,
        enabled: b.enabled,
        defaultCount: b.defaultCount,
        maxCount: b.maxCount,
        mode: b.mode,
      });
      if (
        new Set(b.components.map((c) => c.itemId)).size !== b.components.length
      )
        invalid("Insumo repetido.");
      for (const c of b.components) {
        const i =
          overrideItems.get(c.itemId) ?? invalid("Insumo no disponible.");
        if (i.archivedAt) invalid("Insumo no disponible.");
        if (c.baseUnit && c.baseUnit !== i.baseUnit)
          conflict("Cambió la unidad.");
        componentRows.push({
          recipeModifierOptionId: saved.id,
          itemId: i.id,
          name: i.name,
          baseUnit: i.baseUnit,
          quantity: c.quantity,
          wastePercent: c.wastePercent,
        });
      }
      for (const channel of channels)
        if (b.enabled && b.prices[channel] == null)
          invalid("Completá el recargo en cada canal, incluso si es cero.");
      for (const [channel, surcharge] of Object.entries(b.prices))
        if (surcharge != null)
          priceRows.push({
            recipeModifierOptionId: saved.id,
            channel,
            surcharge,
          });
    }
    if (optionRows.length)
      await tx.insert(recipeModifierOptions).values(optionRows);
    if (componentRows.length)
      await tx.insert(recipeModifierOptionComponents).values(componentRows);
    if (priceRows.length)
      await tx.insert(recipeModifierOptionPrices).values(priceRows);
  }
  // Hold every effective input until the publication transaction commits.
  const unlocked = await loadConfiguration(tx, recipeVersionId);
  const effective = unlocked.groups.flatMap((g) =>
    g.options.filter((o) => o.enabled).flatMap((o) => o.components),
  );
  for (const itemId of [...new Set(effective.map((c) => c.itemId))].sort()) {
    const [i] = await tx
      .select()
      .from(items)
      .where(eq(items.id, itemId))
      .for("update");
    if (
      !i ||
      i.archivedAt ||
      effective.some((c) => c.itemId === itemId && c.baseUnit !== i.baseUnit)
    )
      conflict("Un insumo cambió. Revisá la receta.");
  }
  const configuration = await loadConfiguration(tx, recipeVersionId);
  // Validate all enabled components, including options not selected by default.
  for (const g of configuration.groups)
    for (const o of g.options)
      if (o.enabled && o.components.some((c) => c.archived))
        invalid("Hay un insumo archivado o con unidad modificada.");
  for (const channel of channels.length ? channels : ["counter" as SaleChannel])
    resolveComposition(
      configuration,
      defaultSelections(configuration),
      channel,
    );
}
export async function getProductConfiguration(
  db: AppDb,
  actor: Actor,
  productId: string,
  channel: SaleChannel,
): Promise<PublicConfiguration> {
  salesAccess(actor);
  return db.transaction(
    async (tx) => {
      // Sale options need neither the fixed composition nor recipe history/costs.
      // Read the current commercial/recipe versions together in the same snapshot.
      const [row] = await tx
        .select({
          product: products,
          local: branchProducts,
          fulfillmentVersionId: productFulfillments.versionId,
          basePrice: productPrices.amount,
          recipeVersionId: recipeVersions.id,
          model: recipeVersions.compositionModel,
        })
        .from(products)
        .leftJoin(
          productFulfillments,
          eq(productFulfillments.productId, products.id),
        )
        .leftJoin(
          branchProducts,
          and(
            eq(branchProducts.productId, products.id),
            eq(branchProducts.branchId, actor.branchId!),
          ),
        )
        .leftJoin(
          productPrices,
          and(
            eq(productPrices.productId, products.id),
            eq(productPrices.channel, channel),
          ),
        )
        .leftJoin(recipes, eq(recipes.productId, products.id))
        .leftJoin(
          recipeVersions,
          and(
            eq(recipeVersions.recipeId, recipes.id),
            eq(recipeVersions.version, recipes.revision),
          ),
        )
        .where(eq(products.id, productId));
      if (!row || row.product.archivedAt) notFound();
      if (!canSellProduct(row.product, row.local ?? undefined, channel))
        invalid("El producto no está disponible en esta sucursal y canal.");
      if (!row.recipeVersionId)
        return {
          fulfillmentVersionId: row.fulfillmentVersionId,
          recipeVersionId: null,
          model: "unavailable",
          groups: [],
          basePrice:
            row.basePrice === null
              ? null
              : catalogFinalPrice(row.basePrice, row.product.vatRate),
          catalogBasePrice: row.basePrice,
          vatRate: row.product.vatRate,
          pricingRevision: row.product.revision,
        };
      // Check only the effective components (override replaces inheritance).
      // NOT EXISTS also leaves instruction-only options available with zero inputs.
      const available = sql<boolean>`case when ${recipeModifierOptions.mode} = 'override' then
        not exists (
          select 1 from ${recipeModifierOptionComponents}
          left join ${items} on ${items.id} = ${recipeModifierOptionComponents.itemId}
          where ${recipeModifierOptionComponents.recipeModifierOptionId} = ${recipeModifierOptions.id}
          and (${items.id} is null or ${items.archivedAt} is not null or ${items.baseUnit} <> ${recipeModifierOptionComponents.baseUnit})
        ) else not exists (
          select 1 from ${modifierOptionComponents}
          left join ${items} on ${items.id} = ${modifierOptionComponents.itemId}
          where ${modifierOptionComponents.optionId} = ${modifierOptions.id}
          and (${items.id} is null or ${items.archivedAt} is not null or ${items.baseUnit} <> ${modifierOptionComponents.baseUnit})
        ) end`;
      const choices = await tx
        .select({
          group: {
            id: recipeModifierGroups.id,
            name: recipeModifierGroups.name,
            min: recipeModifierGroups.min,
            max: recipeModifierGroups.max,
          },
          option: {
            id: recipeModifierOptions.id,
            name: modifierOptions.name,
            key: modifierOptions.key,
            defaultCount: recipeModifierOptions.defaultCount,
            maxCount: recipeModifierOptions.maxCount,
            price: recipeModifierOptionPrices.surcharge,
          },
          available,
        })
        .from(recipeModifierGroups)
        .leftJoin(
          recipeModifierOptions,
          and(
            eq(
              recipeModifierOptions.recipeModifierGroupId,
              recipeModifierGroups.id,
            ),
            eq(recipeModifierOptions.enabled, true),
          ),
        )
        .leftJoin(
          modifierOptions,
          eq(modifierOptions.id, recipeModifierOptions.optionId),
        )
        .leftJoin(
          recipeModifierOptionPrices,
          and(
            eq(
              recipeModifierOptionPrices.recipeModifierOptionId,
              recipeModifierOptions.id,
            ),
            eq(recipeModifierOptionPrices.channel, channel),
          ),
        )
        .where(eq(recipeModifierGroups.recipeVersionId, row.recipeVersionId))
        .orderBy(
          asc(recipeModifierGroups.position),
          asc(modifierOptions.position),
        );
      const groups = new Map<string, PublicConfiguration["groups"][number]>();
      for (const choice of choices) {
        let group = groups.get(choice.group.id);
        if (!group) {
          group = { ...choice.group, options: [] };
          groups.set(group.id, group);
        }
        if (choice.option?.id && choice.option.name !== null)
          group.options.push({
            id: choice.option.id,
            name: choice.option.name,
            key: choice.option.key ?? undefined,
            defaultCount: choice.option.defaultCount!,
            maxCount: choice.option.maxCount!,
            price: choice.option.price,
            available: choice.available,
          });
      }
      return {
        fulfillmentVersionId: row.fulfillmentVersionId,
        recipeVersionId: row.recipeVersionId,
        model: row.model!,
        basePrice:
          row.basePrice === null
            ? null
            : catalogFinalPrice(row.basePrice, row.product.vatRate),
        catalogBasePrice: row.basePrice,
        vatRate: row.product.vatRate,
        pricingRevision: row.product.revision,
        groups: [...groups.values()],
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
export type PublicConfiguration = {
  fulfillmentVersionId: string | null;
  recipeVersionId: string | null;
  model: string;
  basePrice: string | null;
  /** Option prices and catalogBasePrice are final amounts including VAT. */
  catalogBasePrice?: string | null;
  vatRate?: string | null;
  pricingRevision?: number;
  groups: {
    id: string;
    name: string;
    min: number;
    max: number;
    options: {
      id: string;
      name: string;
      key?: string;
      defaultCount: number;
      maxCount: number;
      price: string | null;
      available: boolean;
    }[];
  }[];
};
