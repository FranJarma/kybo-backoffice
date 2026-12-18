import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/db/types";
import { branches } from "@/db/branch-schema";
import { items, products, auditEvents } from "@/db/business-schema";
import {
  recipeLines,
  recipeOptions,
  recipes,
  recipeVersions,
} from "@/db/recipe-schema";
import {
  recipeModifierGroups as bindings,
  recipeModifierOptions as choices,
  recipeModifierOptionPrices as prices,
  recipeModifierOptionComponents as components,
} from "@/db/modifier-schema";
import {
  productFulfillments as active,
  productFulfillmentVersions as fulfillment,
} from "@/db/product-fulfillment-schema";
import { AppError } from "@/lib/errors";

export const cupCode = "VASO-DESCARTABLE-DE-500ML-CON-TAPA";
export const lidCode = "TAPA-VASO-500ML";

// Only migrate the current fixed kit. Old sales still point at their original
// recipe, modifier bindings and fulfillment version.
export async function kitRecipes(tx: Tx, scope: Set<string>) {
  const packs = await tx
    .select()
    .from(items)
    .where(
      and(isNull(items.archivedAt), inArray(items.code, [cupCode, lidCode])),
    );
  const cup = packs.find((x) => x.code === cupCode),
    lid = packs.find((x) => x.code === lidCode);
  if (!cup || !lid) return null;
  if (
    packs.some(
      (x) => !scope.has(x.id) || x.baseUnit !== "unit" || !x.recipeUsable,
    )
  )
    throw new AppError(
      "PACKAGING_SCOPE",
      "Verificá el conteo y la configuración del vaso y la tapa de 500 ml.",
      409,
    );
  const candidates = await tx
    .select({
      version: recipeVersions,
      productId: products.id,
      fulfillment,
      option: recipeOptions,
      optional: recipeLines.optional,
    })
    .from(recipes)
    .innerJoin(products, eq(products.id, recipes.productId))
    .innerJoin(
      recipeVersions,
      and(
        eq(recipeVersions.recipeId, recipes.id),
        eq(recipeVersions.version, recipes.revision),
      ),
    )
    .innerJoin(recipeLines, eq(recipeLines.versionId, recipeVersions.id))
    .innerJoin(recipeOptions, eq(recipeOptions.lineId, recipeLines.id))
    .leftJoin(active, eq(active.productId, products.id))
    .leftJoin(fulfillment, eq(fulfillment.id, active.versionId))
    .where(
      and(
        isNull(products.archivedAt),
        inArray(recipeOptions.itemId, [cup.id, lid.id]),
      ),
    )
    .orderBy(asc(products.id));
  const pending = candidates.filter(
    (row) =>
      row.option.itemId === cup.id &&
      !candidates.some(
        (x) => x.productId === row.productId && x.option.itemId === lid.id,
      ),
  );
  if (!pending.length) return null;
  if (
    new Set(pending.map((x) => x.productId)).size !== pending.length ||
    pending.some(
      (x) =>
        x.optional ||
        x.version.compositionModel !== "configurable" ||
        x.fulfillment?.recipeVersionId !== x.version.id ||
        x.option.baseUnit !== "unit" ||
        x.option.quantity !== x.version.yieldQuantity ||
        Number(x.option.wastePercent) !== 0,
    )
  )
    throw new AppError(
      "PACKAGING_REVIEW",
      "Hay una receta con un formato de vaso diferente. Revisá las recetas antes de aprobar.",
      409,
    );
  // Recipes are shared. A cutover for another active branch needs its own stock first.
  if (
    (
      await tx
        .select({ id: branches.id })
        .from(branches)
        .where(isNull(branches.archivedAt))
        .limit(2)
    ).length > 1
  )
    throw new AppError(
      "SHARED_RECIPES",
      "Las recetas son compartidas. Coordiná la separación de tapas con las otras sucursales.",
      409,
    );
  return { cup, lid, pending };
}

export async function splitKits(
  tx: Tx,
  plan: Awaited<ReturnType<typeof kitRecipes>>,
  actorId: string,
) {
  if (!plan) return;
  const { cup, lid, pending } = plan;
  const oldIds = pending.map((x) => x.version.id);
  const versions = new Map(oldIds.map((id) => [id, randomUUID()]));
  const lines = await tx
    .select()
    .from(recipeLines)
    .where(inArray(recipeLines.versionId, oldIds));
  const lineIds = new Map(lines.map((x) => [x.id, randomUUID()]));
  const opts = await tx
    .select()
    .from(recipeOptions)
    .where(inArray(recipeOptions.lineId, Array.from(lineIds.keys())));
  const extra = pending.map((x) => ({
    id: randomUUID(),
    versionId: versions.get(x.version.id)!,
    position:
      Math.max(
        ...lines
          .filter((l) => l.versionId === x.version.id)
          .map((l) => l.position),
      ) + 1,
    optional: false,
  }));
  await tx
    .update(recipes)
    .set({ revision: sql`${recipes.revision}+1` })
    .where(
      inArray(
        recipes.id,
        pending.map((x) => x.version.recipeId),
      ),
    );
  await tx.insert(recipeVersions).values(
    pending.map(({ version: v }) => ({
      ...v,
      id: versions.get(v.id)!,
      actorId,
      version: v.version + 1,
      createdAt: new Date(),
    })),
  );
  await tx.insert(recipeLines).values([
    ...lines.map((l) => ({
      ...l,
      id: lineIds.get(l.id)!,
      versionId: versions.get(l.versionId)!,
    })),
    ...extra,
  ]);
  await tx.insert(recipeOptions).values([
    ...opts.map((o) => ({
      ...o,
      id: randomUUID(),
      lineId: lineIds.get(o.lineId)!,
      itemName: o.itemId === cup.id ? cup.name : o.itemName,
    })),
    ...extra.map((l, i) => ({
      ...pending[i].option,
      id: randomUUID(),
      lineId: l.id,
      position: 0,
      itemId: lid.id,
      itemName: lid.name,
    })),
  ]);
  const groups = await tx
    .select()
    .from(bindings)
    .where(inArray(bindings.recipeVersionId, oldIds));
  if (groups.length) {
    const groupIds = new Map(groups.map((g) => [g.id, randomUUID()]));
    await tx.insert(bindings).values(
      groups.map((g) => ({
        ...g,
        id: groupIds.get(g.id)!,
        recipeVersionId: versions.get(g.recipeVersionId)!,
      })),
    );
    const options = await tx
      .select()
      .from(choices)
      .where(inArray(choices.recipeVersionId, oldIds));
    const ids = new Map(options.map((o) => [o.id, randomUUID()]));
    if (options.length) {
      await tx.insert(choices).values(
        options.map((o) => ({
          ...o,
          id: ids.get(o.id)!,
          recipeVersionId: versions.get(o.recipeVersionId)!,
          recipeModifierGroupId: groupIds.get(o.recipeModifierGroupId)!,
        })),
      );
      const keys = Array.from(ids.keys());
      const costs = await tx
        .select()
        .from(prices)
        .where(inArray(prices.recipeModifierOptionId, keys));
      const parts = await tx
        .select()
        .from(components)
        .where(inArray(components.recipeModifierOptionId, keys));
      if (costs.length)
        await tx.insert(prices).values(
          costs.map((x) => ({
            ...x,
            id: randomUUID(),
            recipeModifierOptionId: ids.get(x.recipeModifierOptionId)!,
          })),
        );
      if (parts.length)
        await tx.insert(components).values(
          parts.map((x) => ({
            ...x,
            id: randomUUID(),
            recipeModifierOptionId: ids.get(x.recipeModifierOptionId)!,
          })),
        );
    }
  }
  const published = await tx
    .insert(fulfillment)
    .values(
      pending.map((x) => ({
        ...x.fulfillment!,
        id: randomUUID(),
        version: x.fulfillment!.version + 1,
        recipeVersionId: versions.get(x.version.id)!,
      })),
    )
    .returning();
  await tx
    .insert(active)
    .values(published.map((x) => ({ productId: x.productId, versionId: x.id })))
    .onConflictDoUpdate({
      target: active.productId,
      set: { versionId: sql`excluded.version_id` },
    });
  await tx.insert(auditEvents).values(
    pending.map(({ version: v }) => ({
      actorId,
      entity: "recipes",
      recordId: v.recipeId,
      action: "version",
      before: { versionId: v.id },
      after: {
        versionId: versions.get(v.id),
        revision: v.version + 1,
        reason: "Separar tapas de 500 ml",
      },
    })),
  );
}
