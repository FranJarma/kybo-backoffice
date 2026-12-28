import { createHash } from "node:crypto";
import {
  displayCost,
  replacement,
  replacementImpact,
} from "./replacement-impact";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { costingProfiles as profiles } from "@/db/costing-schema";
import { branchProducts, branches } from "@/db/branch-schema";
import {
  purchaseReceipts as receipts,
  purchaseReceiptLines as lines,
} from "@/db/inventory-schema";
import {
  auditEvents,
  products,
  productPrices,
  paymentMethods,
} from "@/db/business-schema";
import {
  productFulfillments as current,
  productFulfillmentVersions as versions,
} from "@/db/product-fulfillment-schema";
import { recipeVersions } from "@/db/recipe-schema";
import { comboGroups, comboOptions, comboVersions } from "@/db/combo-schema";
import { nameOrderKeySql } from "@/db/name-order";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { requireOperationalContext } from "../branches/context";
import { expenseMonth, budgetBasis } from "../overheads/service";
import { businessDate } from "../operations/business-date";
import { costConfigurations } from "../catalog/cost-configurations";
import { costingInputs } from "../recipes/service";
import { cupCode, lidCode } from "../daily-inventory/packaging";
import { profitabilityChannels } from "./product-profitability";
import {
  importLabels,
  quoteShipments,
  type CostSettings,
  type Ingredient,
} from "./shipments";
import {
  costRecipe,
  withCostingPearls,
  type CostProduct,
  type CostSnapshot,
} from "./recipe-analysis";

export async function requireCostingAdmin(db: AppDb | Tx, actor: Actor) {
  const ctx = await requireOperationalContext(db, actor, actor.branchId ?? "");
  if (
    actor.role !== "admin" ||
    ctx.role !== "admin" ||
    actor.accountKind === "store" ||
    ctx.accountKind === "store"
  )
    throw new AppError(
      "FORBIDDEN",
      "Solo los administradores pueden acceder a las recomendaciones.",
      403,
    );
  return ctx;
}
export function ingredientPack(
  code: string | null | undefined,
  unit: string,
): Ingredient["pack"] {
  if (code === cupCode) return "cup";
  if (code === lidCode) return "lid";
  if (code === "SORBETE-DESCARTABLE") return "straw";
  if (code === "PERLAS-DE-TAPIOCA-CRUDAS") return "raw";
  if (code === "PERLAS-DE-TAPIOCA-COCIDAS") return "cooked";
  if (code?.startsWith("PERLAS-EXPLOSIVAS-") && unit === "g") return "pearls";
  if (code?.startsWith("HELADO-") && unit === "ml") return "iceCream";
  if (code?.startsWith("FRUTAS-CONGELADAS-SMOOTHIE-") && unit === "g")
    return "frozenFruit";
}

async function readInputs(tx: Tx, branchId: string): Promise<Ingredient[]> {
  // A receipt revalues accounting stock, never the unapproved fallback used
  // for pricing. Select the original balance once per item, in posting order.
  const balance = sql`${auditEvents.after}->'stockBefore'->(${lines.itemId}::text)`;
  const opening = await tx
    .selectDistinctOn([lines.itemId], {
      itemId: lines.itemId,
      branchId: receipts.branchId,
      quantity: sql<string>`${balance}->>'quantity'`,
      value: sql<string | null>`${balance}->>'value'`,
    })
    .from(lines)
    .innerJoin(receipts, eq(receipts.id, lines.receiptId))
    .innerJoin(
      auditEvents,
      and(
        eq(auditEvents.entity, "purchase_receipts"),
        eq(auditEvents.action, "receive"),
        eq(auditEvents.recordId, receipts.id),
      ),
    )
    .where(
      and(
        eq(receipts.branchId, branchId),
        sql`${balance}->>'quantity' is not null`,
      ),
    )
    .orderBy(lines.itemId, asc(receipts.createdAt), asc(receipts.id));
  const held = new Set(opening.map((i) => i.itemId));
  return (await costingInputs(tx, branchId, opening)).map(
    ({ code, ...item }) => ({
      ...item,
      source:
        held.has(item.id) && item.source === "inventory"
          ? "reference"
          : item.source,
      pack: ingredientPack(code, item.unit),
    }),
  );
}
const empty: CostSettings = {
  rate: "",
  boxPrice: "",
  target: "",
  pedidosya: "",
  ubereats: "",
  shipments: [],
};
async function latestProfile(tx: Tx, branchId: string) {
  const [last] = await tx
    .select()
    .from(profiles)
    .where(eq(profiles.branchId, branchId))
    .orderBy(desc(profiles.revision))
    .limit(1);
  return last;
}

// Only the approved cost per kg, litre or unit leaves the pricing module.
// Prepared ingredients share the recipe engine's yield, waste and nested rates.
export async function ingredientReplacements(tx: Tx, branchId: string) {
  const profile = await latestProfile(tx, branchId);
  const items = await readInputs(tx, branchId);
  const quote = quoteShipments(profile?.settings ?? empty, items);
  const prepared = costRecipe(
    items
      .filter((i) => i.preparation)
      .map((i) => ({ itemId: i.id, quantity: "1.000000" })),
    items,
    quote.overrides,
    quote.unpriced,
  );
  const outputs = new Map(prepared.lines.map((line) => [line.itemId, line]));
  const cup = items.find((i) => i.pack === "cup");
  const kit = cup && quote.overrides.get(cup.id) ? cup : undefined;
  return new Map(
    items.map((item) => {
      const output = outputs.get(item.id);
      const method = quote.importSources.get(item.id);
      const replacementCost = output
        ? displayCost(item, output.unitCost)
        : replacement(item, quote);
      let replacementSource = "Referencia";
      if (method) replacementSource = importLabels[method];
      else if (quote.unpriced.has(item.id)) replacementSource = "Provisorio";
      else if (quote.overrides.has(item.id)) replacementSource = "Costo local";
      else if (output && output.source !== "inventory")
        replacementSource = "Preparación";
      else if (item.source === "inventory")
        replacementSource = "Promedio de stock";
      if (kit && item.id === kit.id)
        replacementSource = "Con tapa · " + replacementSource;
      const includedIn =
        kit && item.pack === "lid" && replacementCost == null ? kit.id : null;
      return [
        item.id,
        {
          replacementCost,
          replacementSource,
          prepared: !!item.preparation,
          includedIn,
        },
      ];
    }),
  );
}
async function catalog(tx: Tx, branchId: string): Promise<CostProduct[]> {
  const rows = await tx
    .select({
      id: products.id,
      name: products.name,
      kind: products.kind,
      vatRate: products.vatRate,
      counter: products.enabledCounter,
      pedidosya: products.enabledPedidosYa,
      ubereats: products.enabledUberEats,
      soldOut: branchProducts.temporarilySoldOut,
      itemId: versions.itemId,
      qty: versions.quantity,
      version: {
        id: recipeVersions.id,
        version: recipeVersions.version,
        compositionModel: recipeVersions.compositionModel,
        preparation: recipeVersions.preparation,
        notes: recipeVersions.notes,
        yieldQuantity: recipeVersions.yieldQuantity,
      },
    })
    .from(products)
    .innerJoin(
      branchProducts,
      and(
        eq(branchProducts.productId, products.id),
        eq(branchProducts.branchId, branchId),
        eq(branchProducts.enabled, true),
      ),
    )
    .leftJoin(current, eq(current.productId, products.id))
    .leftJoin(versions, eq(versions.id, current.versionId))
    .leftJoin(recipeVersions, eq(recipeVersions.id, versions.recipeVersionId))
    .where(isNull(products.archivedAt))
    .orderBy(nameOrderKeySql(products.name), products.id);
  if (!rows.length) return [];
  const ids = rows.map((p) => p.id);
  const prices = await tx
    .select()
    .from(productPrices)
    .where(inArray(productPrices.productId, ids));
  const configs = await costConfigurations(
    tx,
    rows.flatMap((p) => (p.version ? [p.version] : [])),
    true,
  );
  const combos = rows.filter((p) => p.kind === "combo").map((p) => p.id);
  const published = combos.length
    ? await tx
        .selectDistinctOn([comboVersions.productId], {
          id: comboVersions.id,
          productId: comboVersions.productId,
        })
        .from(comboVersions)
        .where(inArray(comboVersions.productId, combos))
        .orderBy(comboVersions.productId, desc(comboVersions.revision))
    : [];
  const groups = published.length
    ? await tx
        .select()
        .from(comboGroups)
        .where(
          inArray(
            comboGroups.versionId,
            published.map((v) => v.id),
          ),
        )
        .orderBy(asc(comboGroups.position))
    : [];
  const options = groups.length
    ? await tx
        .select()
        .from(comboOptions)
        .where(
          inArray(
            comboOptions.groupId,
            groups.map((g) => g.id),
          ),
        )
        .orderBy(asc(comboOptions.position))
    : [];
  const choices = new Map(
    rows
      .filter((p) => !p.soldOut && p.kind === "individual")
      .map((p) => [p.id, p.name]),
  );
  return rows.map((row) => {
    const combo = published.find((v) => v.productId === row.id);
    return {
      id: row.id,
      name: row.name,
      vatRate: row.vatRate,
      channels: profitabilityChannels.map((id) => ({
        id,
        enabled: row[id],
        finalBase:
          prices.find(
            (price) => price.productId === row.id && price.channel === id,
          )?.amount ?? null,
      })),
      guide: row.version?.preparation,
      notes: row.version?.notes,
      recipe: row.version ? configs.get(row.version.id) : undefined,
      direct:
        row.itemId && row.qty
          ? { itemId: row.itemId, quantity: row.qty }
          : undefined,
      combo:
        row.kind === "combo"
          ? groups
              .filter((g) => g.versionId === combo?.id)
              .map((g) => ({
                id: g.id,
                name: g.name,
                quantity: g.quantity,
                options: options
                  .filter((o) => o.groupId === g.id && choices.has(o.productId))
                  .map((o) => ({
                    id: o.productId,
                    name: choices.get(o.productId)!,
                    counter: o.counter,
                    pedidosya: o.pedidosya,
                    ubereats: o.ubereats,
                  })),
              }))
          : undefined,
    };
  });
}

export async function readCosting(
  db: AppDb,
  actor: Actor,
  month?: string,
): Promise<CostSnapshot> {
  const ctx = await requireCostingAdmin(db, actor);
  const branchId = ctx.branchId;
  const period = expenseMonth.parse(
    month ?? businessDate(new Date(), ctx.timeZone).slice(0, 7),
  );
  return db.transaction((tx) => costSnapshot(tx, branchId, period), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
}
async function costSnapshot(
  tx: Tx,
  branchId: string,
  period: string,
): Promise<CostSnapshot> {
  const [branch] = await tx
    .select({ name: branches.name })
    .from(branches)
    .where(eq(branches.id, branchId));
  const last = await latestProfile(tx, branchId);
  const history = await tx
    .select({
      revision: profiles.revision,
      rate: sql<string>`${profiles.settings}->>'rate'`,
      updatedAt: profiles.updatedAt,
    })
    .from(profiles)
    .where(eq(profiles.branchId, branchId))
    .orderBy(desc(profiles.revision))
    .limit(20);
  const methods = await tx
    .select({
      id: paymentMethods.id,
      name: paymentMethods.name,
      percent: paymentMethods.commissionPercent,
    })
    .from(paymentMethods)
    .where(isNull(paymentMethods.archivedAt))
    .orderBy(nameOrderKeySql(paymentMethods.name));
  const { budgetTotal, expectedUnits, iibbRate } = await budgetBasis(
    tx,
    branchId,
    period,
  );
  const items = await readInputs(tx, branchId);
  return {
    branchId,
    branchName: branch.name,
    revision: last?.revision ?? 0,
    settings: last?.settings ?? empty,
    history: history.map((row) => ({
      ...row,
      updatedAt: row.updatedAt.toISOString(),
    })),
    overhead: { month: period, budgetTotal, expectedUnits, iibbRate },
    methods,
    products: withCostingPearls(await catalog(tx, branchId), items),
    items,
  };
}
const amount = z.string().trim().max(24);
const saveInput = z
  .object({
    revision: z.number().int().nonnegative().max(2147483646),
    settings: z
      .object({
        rate: amount,
        pearlsBobPerKg: amount.optional(),
        importCosts: z
          .array(
            z.discriminatedUnion("mode", [
              z
                .object({
                  itemId: z.literal("all-pearls"),
                  mode: z.literal("box"),
                  kgPerBox: amount,
                  freightArs: amount,
                })
                .strict(),
              z
                .object({
                  itemId: z.string().min(1).max(64),
                  mode: z.literal("final"),
                  arsPerUnit: amount,
                })
                .strict(),
              z
                .object({
                  itemId: z.string().min(1).max(64),
                  mode: z.literal("shipment"),
                })
                .strict(),
            ]),
          )
          .max(200)
          .optional(),
        estimate: z
          .object({ budget: amount, units: amount, iibb: amount })
          .strict()
          .optional(),
        boxPrice: amount,
        target: amount,
        pedidosya: amount,
        ubereats: amount,
        local: z
          .array(
            z
              .object({
                itemId: z.uuid(),
                currency: z.literal("ARS"),
                quantity: amount,
                amount,
              })
              .strict(),
          )
          .max(200)
          .optional(),
        shipments: z
          .array(
            z
              .object({
                boxes: amount,
                free: amount.optional(),
                large: amount.optional(),
                freight: amount.optional(),
                domesticFreight: amount.optional(),
                otherCosts: amount.optional(),
                totalBob: amount.optional(),
                purchaseRate: amount.optional(),
                lines: z
                  .array(
                    z
                      .object({
                        itemId: z.string().min(1).max(64),
                        currency: z.enum(["BOB", "ARS"]),
                        quantity: amount,
                        amount,
                      })
                      .strict(),
                  )
                  .min(1)
                  .max(100),
              })
              .strict(),
          )
          .max(30),
      })
      .strict(),
  })
  .strict();

const conflict = () =>
  new AppError(
    "CONFLICT",
    "Otro administrador actualizó el costeo. Recargá antes de guardar.",
    409,
  );
async function review(
  tx: Tx,
  actor: Actor,
  request: z.infer<typeof saveInput>,
) {
  const ctx = await requireCostingAdmin(tx, actor);
  const period = expenseMonth.parse(
    businessDate(new Date(), ctx.timeZone).slice(0, 7),
  );
  const snapshot = await costSnapshot(tx, ctx.branchId, period);
  if (request.revision !== snapshot.revision) throw conflict();
  const { errors } = quoteShipments(request.settings, snapshot.items);
  if (errors.length) throw new AppError("VALIDATION", errors[0], 400);
  const impact = replacementImpact(snapshot, request.settings);
  // Bind the reviewed numbers to this admin, branch and exact proposal.
  const confirmation = createHash("sha256")
    .update(JSON.stringify([ctx.branchId, actor.id, request, impact]))
    .digest("hex");
  return { ...impact, confirmation };
}
export async function previewCosting(db: AppDb, actor: Actor, raw: unknown) {
  const request = saveInput.parse(raw);
  return db.transaction((tx) => review(tx, actor, request), {
    isolationLevel: "repeatable read",
  });
}
const confirmInput = saveInput.extend({
  confirmation: z.string().length(64).optional(),
});
export async function saveCosting(db: AppDb, actor: Actor, raw: unknown) {
  const { settings, revision, confirmation } = confirmInput.parse(raw);
  return db.transaction(
    async (tx) => {
      const checked = await review(tx, actor, { revision, settings });
      if (
        (checked.changes.length || confirmation) &&
        checked.confirmation !== confirmation
      )
        throw new AppError(
          "CONFLICT",
          "Revisá el impacto actualizado y confirmá el cambio de reposición.",
          409,
        );
      const branchId = actor.branchId!;
      const [saved] = await tx
        .insert(profiles)
        .values({
          branchId,
          settings,
          revision: revision + 1,
          updatedBy: actor.id,
        })
        .onConflictDoNothing()
        .returning();
      if (!saved) throw conflict();
      return {
        revision: saved.revision,
        updatedAt: saved.updatedAt.toISOString(),
        rate: saved.settings.rate,
      };
    },
    { isolationLevel: "repeatable read" },
  );
}
