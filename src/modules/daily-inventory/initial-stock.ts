import { and, asc, desc, eq, gte, isNull, or, ne } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { items } from "@/db/item-schema";
import { locations } from "@/db/branch-schema";
import { recipeGraphLock } from "@/db/recipe-schema";
import { locationStockBalances } from "@/db/stock-schema";
import {
  dailyInventoryCounts as counts,
  dailyInventoryEntries as entries,
  dailyInventoryPolicies as policies,
  inventoryInitializations as applied,
} from "@/db/daily-inventory-schema";
import { AppError } from "@/lib/errors";
import type { Actor } from "@/lib/access";
import { requireOperationalContext } from "../branches/context";
import { executeCommand } from "../operations/command";
import { businessDate } from "../operations/business-date";
import { audit, fingerprint } from "../inventory/service";
import { lockStock } from "../inventory/locking";
import { integer, safeQuantity, six } from "../inventory/decimal";
import { recentHistoryRange } from "./history-filters";
import { movementTotals, requireCountAccess } from "./service";
import { kitRecipes, splitKits } from "./packaging";
import { postCountDifferences } from "./opening-ledger";
import { countLocations } from "./quantities";
import type { InitialRow, InitialReview } from "./types";

function conflict(message: string): never {
  throw new AppError("INITIAL_STOCK_CONFLICT", message, 409);
}
function admin(actor: Actor) {
  requireCountAccess(actor);
  if (actor.role !== "admin")
    throw new AppError(
      "FORBIDDEN",
      "Solo un administrador puede establecer el stock inicial.",
      403,
    );
  return actor.branchId!;
}

async function buildReview(
  tx: Tx,
  actor: Actor,
  countId: string,
  locking: boolean,
) {
  const branchId = admin(actor);
  const [prior] = await tx
    .select()
    .from(applied)
    .where(eq(applied.branchId, branchId));
  if (prior) conflict("Esta sucursal ya tiene stock inicial aprobado.");
  const [header] = await tx
    .select()
    .from(counts)
    .where(eq(counts.branchId, branchId))
    .orderBy(desc(counts.businessDate), asc(counts.phase))
    .limit(1);
  if (!header || header.id !== countId || header.phase !== "opening")
    conflict(
      "Solo se puede aprobar la última apertura antes de registrar el cierre.",
    );
  const tracked = await tx
    .select({
      id: items.id,
      name: items.name,
      baseUnit: items.baseUnit,
      frequency: policies.frequency,
      stationOnly: policies.stationOnly,
    })
    .from(items)
    .leftJoin(
      policies,
      and(eq(policies.branchId, branchId), eq(policies.itemId, items.id)),
    )
    .where(
      and(
        eq(items.stockTracked, true),
        isNull(items.archivedAt),
        or(isNull(policies.frequency), ne(policies.frequency, "excluded")),
      ),
    )
    .orderBy(asc(items.name), asc(items.id));
  const places = await tx
    .select({ id: locations.id, name: locations.name })
    .from(locations)
    .where(and(eq(locations.branchId, branchId), isNull(locations.archivedAt)))
    .orderBy(asc(locations.name), asc(locations.id));
  if (!tracked.length || !places.length)
    conflict("Revisá los insumos y ubicaciones de la sucursal.");
  if (locking) {
    const locked = await lockStock(
      tx,
      { actorId: actor.id, branchId, role: "admin", timeZone: actor.timeZone! },
      tracked.flatMap((x) =>
        countLocations(x, places).map((p) => ({
          itemId: x.id,
          locationId: p.id,
        })),
      ),
    );
    if (locked.size !== tracked.length)
      conflict("El catálogo cambió. Volvé a revisar.");
  }
  // If a prior opening was incomplete, keep the latest valid weekly count within its cycle.
  const measured = await tx
    .selectDistinctOn([entries.itemId], {
      entry: entries,
      date: counts.businessDate,
    })
    .from(entries)
    .innerJoin(counts, eq(counts.id, entries.countId))
    .where(
      and(
        eq(counts.branchId, branchId),
        eq(counts.phase, "opening"),
        gte(
          counts.businessDate,
          recentHistoryRange(header.businessDate, 7).dateFrom,
        ),
      ),
    )
    .orderBy(asc(entries.itemId), desc(counts.businessDate));
  const byItem = new Map(measured.map((row) => [row.entry.itemId, row]));
  const balances = new Map(
    (
      await tx
        .select()
        .from(locationStockBalances)
        .where(eq(locationStockBalances.branchId, branchId))
    ).map((b) => [b.itemId + ":" + b.locationId, b]),
  );
  const totals = await movementTotals(tx, branchId);
  const rows: InitialRow[] = [];
  for (const item of tracked) {
    const required = countLocations(item, places);
    const source = byItem.get(item.id);
    if (
      !source ||
      (source.entry.countId !== countId &&
        (item.frequency !== "weekly" || source.entry.frequency !== "weekly")) ||
      source.entry.baseUnit !== item.baseUnit ||
      source.entry.quantity === null ||
      !required.length ||
      source.entry.locationCounts?.length !== required.length
    )
      conflict(
        "Falta un conteo completo de " +
          item.name +
          ". Completalo en la próxima apertura antes de aprobar.",
      );
    let total = 0n;
    for (const place of required) {
      const measurement = source.entry.locationCounts.find(
        (l) => l.locationId === place.id,
      );
      if (measurement?.quantity == null)
        conflict("Falta contar " + item.name + " en " + place.name + ".");
      const key = item.id + ":" + place.id,
        balance = balances.get(key);
      const current = balance?.quantity ?? "0.000000";
      const counted = measurement.quantity;
      total += integer(counted);
      const before = measurement.movementTotals,
        now = totals.get(key) ?? {};
      let after = 0n;
      for (const action of new Set([
        ...Object.keys(before),
        ...Object.keys(now),
      ])) {
        const change =
          integer(now[action] ?? "0") - integer(before[action] ?? "0");
        if ((action === "opening" || action === "count") && change !== 0n)
          conflict(
            "Se ajustó " +
              item.name +
              " después del conteo. Revisá la próxima apertura.",
          );
        after += change;
      }
      const target = integer(counted) + after;
      if (target < 0n)
        conflict(
          "Hay movimientos posteriores que dejan saldo negativo de " +
            item.name +
            " en " +
            place.name +
            ".",
        );
      const delta = target - integer(current);
      if (delta !== 0n && integer(balance?.reserved ?? "0") > 0n)
        conflict(
          "Resolvé las reservas de " +
            item.name +
            " en " +
            place.name +
            " antes de aprobar.",
        );
      rows.push({
        itemId: item.id,
        name: item.name,
        baseUnit: item.baseUnit,
        locationId: place.id,
        location: place.name,
        date: source.date,
        counted,
        current,
        target: safeQuantity(target),
        delta: six(delta),
        unitCost: source.entry.unitCost,
      });
    }
    if (total !== integer(source.entry.quantity))
      conflict("No coinciden los totales de " + item.name + ".");
  }
  const kits = await kitRecipes(tx, new Set(tracked.map((x) => x.id)));
  const hash = fingerprint("initialize-inventory", {
    branchId,
    countId,
    rows,
    recipes: kits?.pending.map((x) => [x.version.id, x.fulfillment!.id]),
  });
  const review: InitialReview = {
    countId,
    rows,
    itemCount: tracked.length,
    recipes: kits?.pending.length ?? 0,
    fingerprint: hash,
  };
  return { review, kits };
}

export async function previewInitialStock(
  db: AppDb,
  actor: Actor,
  countId: string,
) {
  const branchId = admin(actor);
  z.uuid().parse(countId);
  return db.transaction(
    async (tx) => {
      const ctx = await requireOperationalContext(tx, actor, branchId);
      if (ctx.role !== "admin" || ctx.accountKind === "store")
        throw new AppError(
          "FORBIDDEN",
          "Se requiere acceso de administrador.",
          403,
        );
      return (await buildReview(tx, actor, countId, false)).review;
    },
    { isolationLevel: "repeatable read" },
  );
}
const approval = z
  .object({
    requestId: z.uuid(),
    actorId: z.string().min(1),
    countId: z.uuid(),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export async function approveInitialStock(
  db: AppDb,
  actor: Actor,
  raw: unknown,
  now = new Date(),
) {
  const branchId = admin(actor);
  const input = approval.parse(raw);
  if (input.actorId !== actor.id)
    throw new AppError(
      "FORBIDDEN",
      "Cambió tu sesión. Actualizá la página.",
      403,
    );
  const result = await executeCommand(
    db,
    actor,
    branchId,
    input,
    "initialize-inventory",
    input,
    async (tx, ctx, operationId) => {
      await tx.select().from(recipeGraphLock).for("update");
      const { review, kits } = await buildReview(
        tx,
        actor,
        input.countId,
        true,
      );
      if (review.fingerprint !== input.fingerprint)
        conflict(
          "Cambió el stock o una receta. Volvé a revisar antes de confirmar.",
        );
      const [claimed] = await tx
        .insert(applied)
        .values({
          branchId,
          countId: input.countId,
          operationId,
          approvedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (!claimed) conflict("Ya se aprobó el stock inicial de esta sucursal.");
      const updates = review.rows.filter((r) => integer(r.delta) !== 0n);
      await postCountDifferences(
        tx,
        ctx,
        operationId,
        {
          reason: "Stock inicial aprobado desde el control " + input.countId,
          lotCode: "INICIAL-" + input.countId.slice(0, 8),
        },
        businessDate(now, ctx.timeZone),
        updates,
      );
      await splitKits(tx, kits, actor.id);
      const receipt = {
        countId: input.countId,
        operationId,
        changes: updates.length,
        recipes: review.recipes,
        approvedAt: now.toISOString(),
      };
      await audit(
        tx,
        actor,
        "daily-inventory",
        input.countId,
        "initialize-inventory",
        { ...receipt, branchId, rows: updates },
      );
      return receipt;
    },
    { isolationLevel: "repeatable read" },
  );
  return result.result;
}
