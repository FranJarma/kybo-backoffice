import { and, eq, or } from "drizzle-orm";
import type { Tx } from "@/db/types";
import { items } from "@/db/item-schema";
import { locations } from "@/db/branch-schema";
import { inventoryLots } from "@/db/inventory-schema";
import { lotLocationBalances } from "@/db/stock-schema";
import { AppError } from "@/lib/errors";
import type { OperationalContext } from "../operations/types";
import { businessDate } from "../operations/business-date";
import { convertToBase } from "../items/units";
import { availableQuantity } from "./availability";
import { integer, safeQuantity, six } from "./decimal";
import { fingerprint } from "./service";
import { confirmSaleStock, type VerifiedMinimum } from "./sale-recounts";

export class SaleStockWarning extends AppError {
  constructor(
    message: string,
    readonly stockConfirmation: string,
  ) {
    super("INSUFFICIENT_STOCK", message, 409);
  }
}

/** Only measured recipe ingredients may be verified at checkout. */
export async function assertStockAvailable(
  tx: Tx,
  ctx: OperationalContext,
  demands: {
    itemId: string;
    locationId: string;
    quantity: string;
    fromRecipe?: boolean;
  }[],
  tracked: Set<string>,
  sale?: { orderId: string; operationId: string; stockConfirmation?: string },
) {
  const grouped = new Map<
    string,
    { itemId: string; locationId: string; needed: bigint; recipeOnly: boolean }
  >();
  for (const demand of demands) {
    if (!tracked.has(demand.itemId)) continue;
    const key = `${demand.itemId}/${demand.locationId}`;
    const needed = integer(convertToBase(demand.quantity, "unit", "unit"));
    const previous = grouped.get(key);
    grouped.set(key, {
      ...demand,
      needed: needed + (previous?.needed ?? 0n),
      recipeOnly: demand.fromRecipe === true && (previous?.recipeOnly ?? true),
    });
  }
  const today = businessDate(new Date(), ctx.timeZone);
  const shortages: string[] = [];
  const verified: VerifiedMinimum[] = [];
  const requiresStock = new Set<string>();
  let restricted = false;
  const format = (value: bigint) =>
    six(value)
      .replace(/\.?0+$/, "")
      .replace(".", ",");
  if (!grouped.size) return;
  const lots = await tx
    .select({ lot: inventoryLots, balance: lotLocationBalances })
    .from(lotLocationBalances)
    .innerJoin(inventoryLots, eq(inventoryLots.id, lotLocationBalances.lotId))
    .where(
      and(
        eq(lotLocationBalances.branchId, ctx.branchId),
        or(
          ...[...grouped.values()].map((d) =>
            and(
              eq(lotLocationBalances.locationId, d.locationId),
              eq(inventoryLots.itemId, d.itemId),
            ),
          ),
        ),
      ),
    );
  for (const demand of grouped.values()) {
    const matching = lots.filter(
      ({ lot, balance }) =>
        lot.itemId === demand.itemId &&
        balance.locationId === demand.locationId,
    );
    const available = matching.reduce(
      (sum, { lot, balance }) =>
        sum +
        availableQuantity(
          {
            id: lot.id,
            receivedOn: lot.receivedOn,
            expiresOn: lot.expiresOn,
            blocked: lot.blocked,
            locationBlocked: balance.blocked,
            quantity: integer(balance.quantity),
            reserved: integer(balance.reserved),
          },
          today,
        ),
      0n,
    );
    if (available >= demand.needed) continue;
    const [item] = await tx
      .select({
        name: items.name,
        unit: items.baseUnit,
        unitCost: items.unitCost,
      })
      .from(items)
      .where(eq(items.id, demand.itemId));
    const [location] = await tx
      .select({ name: locations.name })
      .from(locations)
      .where(
        and(
          eq(locations.id, demand.locationId),
          eq(locations.branchId, ctx.branchId),
        ),
      );
    const unit = item.unit === "unit" ? "unid." : item.unit;
    if (sale) {
      const current = matching.reduce(
        (sum, row) => sum + integer(row.balance.quantity),
        0n,
      );
      restricted ||= matching.some(
        ({ lot, balance }) =>
          integer(balance.quantity) > 0n &&
          (lot.blocked ||
            balance.blocked ||
            (lot.expiresOn !== null && lot.expiresOn <= today)),
      );
      const delta = demand.needed - available;
      if (!demand.recipeOnly || (item.unit !== "g" && item.unit !== "ml")) {
        requiresStock.add(item.name);
      } else {
        verified.push({
          name: item.name,
          itemId: demand.itemId,
          locationId: demand.locationId,
          current: six(current),
          target: safeQuantity(current + delta),
          delta: six(delta),
          unitCost: item.unitCost,
          needed: six(demand.needed),
        });
      }
    }
    shortages.push(
      `• ${item.name} en ${location.name}: faltan ${format(demand.needed - available)} ${unit} (necesarios: ${format(demand.needed)}; disponibles: ${format(available)}).`,
    );
  }
  if (!shortages.length) return;
  const message = `No hay stock disponible suficiente para reservar:\n${shortages.sort((a, b) => a.localeCompare(b, "es")).join("\n")}`;
  // Confirm the whole order or none of it. A previous confirmation cannot
  // bypass an additional shortage of a counted unit or a direct sale.
  if (sale && !restricted && requiresStock.size === 0) {
    verified.sort((a, b) =>
      (a.itemId + a.locationId).localeCompare(b.itemId + b.locationId),
    );
    const token = fingerprint("sale-stock", [
      ctx.branchId,
      ctx.actorId,
      today,
      verified,
    ]);
    if (sale.stockConfirmation !== token)
      throw new SaleStockWarning(message, token);
    await confirmSaleStock(tx, ctx, sale, verified, today);
    return;
  }
  const reasons = [];
  if (requiresStock.size)
    reasons.push(
      `Necesitás stock registrado de ${[...requiresStock].sort((a, b) => a.localeCompare(b, "es")).join(", ")}. Revisá el ingreso, el traslado o la producción antes de continuar.`,
    );
  if (restricted)
    reasons.push(
      "Hay lotes bloqueados o vencidos. Revisalos con un encargado antes de continuar.",
    );
  if (!reasons.length)
    reasons.push(
      "Reponé los insumos en las ubicaciones indicadas y volvé a intentar.",
    );
  throw new AppError(
    "INSUFFICIENT_STOCK",
    [message, ...reasons].join("\n"),
    409,
  );
}
