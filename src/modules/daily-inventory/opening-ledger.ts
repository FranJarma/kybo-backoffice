import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/types";
import { inventoryLots } from "@/db/inventory-schema";
import {
  stockAdjustments,
  stockDocuments,
} from "@/db/inventory-document-schema";
import {
  inventoryValuations,
  locationStockBalances,
  lotLocationBalances,
} from "@/db/stock-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import { allocateFefo, type AvailableLot } from "../inventory/availability";
import {
  integer,
  safeQuantity,
  safeScaled,
  six,
  roundedDivision,
  SCALE,
} from "../inventory/decimal";
import { nextValuation } from "../inventory/valuation";
import { AppError } from "@/lib/errors";
import type { OperationalContext } from "../operations/types";
import type { InitialRow } from "./types";

// The caller locks all item/location pairs once. Write only signed differences.
// Bulk statements avoid a round trip per lot for a whole-store opening.
export async function postCountDifferences(
  tx: Tx,
  ctx: OperationalContext,
  operationId: string,
  source: { reason: string; lotCode: string },
  today: string,
  rows: Pick<
    InitialRow,
    | "itemId"
    | "locationId"
    | "name"
    | "delta"
    | "target"
    | "current"
    | "unitCost"
  >[],
) {
  if (!rows.length) return;
  const { branchId, actorId } = ctx;
  const ids = [...new Set(rows.map((x) => x.itemId))];
  const valuations = new Map(
    (
      await tx
        .select()
        .from(inventoryValuations)
        .where(
          and(
            eq(inventoryValuations.branchId, branchId),
            inArray(inventoryValuations.itemId, ids),
          ),
        )
    ).map((v) => [v.itemId, v]),
  );
  const lots = await tx
    .select({ lot: inventoryLots, location: lotLocationBalances })
    .from(lotLocationBalances)
    .innerJoin(inventoryLots, eq(inventoryLots.id, lotLocationBalances.lotId))
    .where(
      and(
        eq(lotLocationBalances.branchId, branchId),
        inArray(inventoryLots.itemId, ids),
        gt(lotLocationBalances.quantity, "0"),
      ),
    )
    .for("update");
  const byLocation = new Map<string, AvailableLot[]>();
  for (const { lot, location } of lots) {
    const key = lot.itemId + ":" + location.locationId;
    const group = byLocation.get(key) ?? [];
    group.push({
      ...lot,
      locationBlocked: location.blocked,
      quantity: integer(location.quantity),
      reserved: integer(location.reserved),
    });
    byLocation.set(key, group);
  }
  const { reason, lotCode } = source;
  const [adjustment] = await tx
    .insert(stockAdjustments)
    .values({ branchId, actorId, kind: "count", reason })
    .returning();
  const [doc] = await tx
    .insert(stockDocuments)
    .values({ branchId, kind: "adjustment", adjustmentId: adjustment.id })
    .returning();
  const created: (typeof inventoryLots.$inferInsert)[] = [];
  const balances: (typeof lotLocationBalances.$inferInsert)[] = [];
  const movements: (typeof stockMovements.$inferInsert)[] = [];
  const decreases = [];
  // Value new balances before reducing existing ones so a relocation keeps its cost.
  for (const row of [...rows].sort(
    (a, b) => Number(b.delta) - Number(a.delta),
  )) {
    const { itemId, locationId } = row;
    const original = byLocation.get(itemId + ":" + locationId) ?? [];
    if (original.reduce((s, l) => s + l.quantity, 0n) !== integer(row.current))
      throw new AppError(
        "STOCK_CONFLICT",
        "Revisá los lotes de " + row.name + ". No coinciden con el saldo.",
        409,
      );
    const value = valuations.get(itemId)!;
    const delta = integer(row.delta);
    function book(lotId: string, change: bigint, incoming: bigint | null) {
      const next = nextValuation(
        integer(value.quantity),
        value.value === null ? null : integer(value.value),
        change,
        incoming,
      );
      value.quantity = safeQuantity(next.quantity);
      value.value =
        next.value === null ? null : six(safeScaled(next.value, 24));
      movements.push({
        branchId,
        operationId,
        documentId: doc.id,
        lotId,
        itemId,
        locationId,
        action: "count",
        reason,
        quantity: six(change),
        value:
          next.appliedValue === null
            ? null
            : six(safeScaled(next.appliedValue, 24)),
      });
    }
    if (delta > 0n) {
      const lotId = randomUUID(),
        quantity = safeQuantity(delta);
      created.push({
        id: lotId,
        itemId,
        receivedOn: today,
        lotCode,
        initialQuantity: quantity,
        remainingQuantity: quantity,
      });
      balances.push({ lotId, locationId, branchId, quantity });
      const incoming =
        integer(value.quantity) > 0n && value.value !== null
          ? roundedDivision(
              delta * integer(value.value),
              integer(value.quantity),
            )
          : row.unitCost === null
            ? null
            : roundedDivision(delta * integer(row.unitCost), SCALE);
      book(lotId, delta, incoming);
    } else {
      for (const part of allocateFefo(original, -delta, today)) {
        book(part.lotId, -part.quantity, null);
        decreases.push(
          sql`(${part.lotId}::uuid,${locationId}::uuid,${six(part.quantity)}::numeric)`,
        );
      }
    }
  }
  if (created.length) {
    await tx.insert(inventoryLots).values(created);
    await tx.insert(lotLocationBalances).values(balances);
  }
  if (decreases.length)
    await tx.execute(sql`UPDATE lot_location_balances b SET quantity=b.quantity-d.amount,revision=b.revision+1
  FROM (VALUES ${sql.join(decreases, sql`,`)}) d(lot,loc,amount)
  WHERE b.branch_id=${branchId} AND b.lot_id=d.lot AND b.location_id=d.loc`);
  await tx
    .insert(locationStockBalances)
    .values(
      rows.map((r) => ({
        branchId,
        itemId: r.itemId,
        locationId: r.locationId,
        quantity: r.target,
      })),
    )
    .onConflictDoUpdate({
      target: [locationStockBalances.itemId, locationStockBalances.locationId],
      set: { quantity: sql`excluded.quantity` },
    });
  await tx
    .insert(inventoryValuations)
    .values([...valuations.values()])
    .onConflictDoUpdate({
      target: [inventoryValuations.branchId, inventoryValuations.itemId],
      set: { quantity: sql`excluded.quantity`, value: sql`excluded.value` },
    });
  await tx.insert(stockMovements).values(movements);
}
