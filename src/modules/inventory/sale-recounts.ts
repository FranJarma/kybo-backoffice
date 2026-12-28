import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import {
  stockOperations,
  locationStockBalances,
  lotLocationBalances,
} from "@/db/stock-schema";
import { inventoryLots } from "@/db/inventory-schema";
import { items } from "@/db/item-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { requireOperationalContext } from "../branches/context";
import type { OperationalContext } from "../operations/types";
import { postCountDifferences } from "../daily-inventory/opening-ledger";
import type { CountLocationEntry } from "../daily-inventory/types";
import { integer, six } from "./decimal";
import { lockStock } from "./locking";
import { fingerprint } from "./service";

export type VerifiedMinimum = {
  itemId: string;
  name: string;
  locationId: string;
  unitCost: string | null;
  needed: string;
  current: string;
  target: string;
  delta: string;
};
const action = "sale-stock-check";
type Check = {
  itemId: string;
  locationId: string;
  quantity: string;
  orderId: string;
  saleOperationId: string;
};

// The seller confirms only the missing minimum. It is reserved within this same
// transaction. Keep the stock movement on the sale, and a separate check per
// location so a partial count cannot close an unrelated exception.
export async function confirmSaleStock(
  tx: Tx,
  ctx: OperationalContext,
  sale: { orderId: string; operationId: string },
  rows: VerifiedMinimum[],
  today: string,
) {
  await postCountDifferences(
    tx,
    ctx,
    sale.operationId,
    {
      reason: "Existencia física confirmada en venta. Pedido " + sale.orderId,
      lotCode: "VENTA-" + sale.orderId.slice(0, 8),
    },
    today,
    rows,
  );
  await tx.insert(stockOperations).values(
    rows.map((row) => {
      const result: Check = {
        itemId: row.itemId,
        locationId: row.locationId,
        quantity: row.delta,
        orderId: sale.orderId,
        saleOperationId: sale.operationId,
      };
      return {
        requestId: randomUUID(),
        actorId: ctx.actorId,
        branchId: ctx.branchId,
        action,
        fingerprint: fingerprint(action, result),
        result,
      };
    }),
  );
}

type Pending = {
  itemId: string;
  locationId: string;
  ids: string[];
  version: string;
  current: string;
  reserved: string;
  name: string;
  unitCost: string | null;
};
export async function pendingSaleChecks(db: AppDb | Tx, branchId: string) {
  const open = await db
    .select({ id: stockOperations.id, result: stockOperations.result })
    .from(stockOperations)
    .where(
      and(
        eq(stockOperations.branchId, branchId),
        eq(stockOperations.action, action),
        sql`${stockOperations.result}->>'countId' is null`,
      ),
    )
    .orderBy(stockOperations.id);
  const grouped = new Map<string, string[]>();
  const itemIds = new Set<string>();
  for (const row of open) {
    const { itemId, locationId } = row.result as Check;
    const key = itemId + ":" + locationId;
    itemIds.add(itemId);
    const ids = grouped.get(key) ?? [];
    ids.push(row.id);
    grouped.set(key, ids);
  }
  if (!open.length) return [];
  const b = locationStockBalances;
  const balances = await db
    .select({
      itemId: b.itemId,
      locationId: b.locationId,
      current: b.quantity,
      reserved: b.reserved,
      name: items.name,
      unitCost: items.unitCost,
      sequence: sql<string>`(select max(m.sequence)::text from stock_movements m where m.branch_id=${b.branchId} and m.item_id=${b.itemId} and m.location_id=${b.locationId})`,
    })
    .from(b)
    .innerJoin(items, eq(items.id, b.itemId))
    .where(and(eq(b.branchId, branchId), inArray(b.itemId, [...itemIds])));
  return balances.flatMap(({ sequence, ...row }): Pending[] => {
    const ids = grouped.get(row.itemId + ":" + row.locationId);
    if (!ids) return [];
    return [
      {
        ...row,
        ids,
        version: fingerprint("sale-count", [
          branchId,
          ids,
          sequence,
          row.current,
          row.reserved,
        ]),
      },
    ];
  });
}

export async function reconcileSaleChecks(
  tx: Tx,
  actor: Actor,
  countId: string,
  today: string,
  pending: Pending[],
  counted: { itemId: string; locationCounts: CountLocationEntry[] | null }[],
  confirmed: Map<string, string | undefined>,
) {
  if (!pending.length) return;
  const ctx = await requireOperationalContext(tx, actor, actor.branchId!);
  if (ctx.role === "staff" || ctx.accountKind === "store")
    throw new AppError(
      "FORBIDDEN",
      "El recuento requiere una cuenta personal de encargado o administrador.",
      403,
    );
  const candidates = pending.flatMap((row) => {
    const location = counted
      .find((c) => c.itemId === row.itemId)
      ?.locationCounts?.find((l) => l.locationId === row.locationId);
    if (
      location?.quantity == null ||
      integer(row.reserved) > 0n ||
      confirmed.get(row.itemId + ":" + row.locationId) !== row.version
    )
      return [];
    return [
      {
        ...row,
        target: location.quantity,
        delta: six(integer(location.quantity) - integer(row.current)),
      },
    ];
  });
  const deferred = (done: number) => ({
    verified: done,
    pending: pending.length - done,
  });
  if (!candidates.length) return deferred(0);
  // submitDailyCount runs under repeatable read. Concurrent changes to a locked
  // balance cause a serialization failure instead of overwriting a newer sale.
  await lockStock(tx, ctx, candidates);
  const blocked = await tx
    .select({
      itemId: inventoryLots.itemId,
      locationId: lotLocationBalances.locationId,
    })
    .from(lotLocationBalances)
    .innerJoin(inventoryLots, eq(inventoryLots.id, lotLocationBalances.lotId))
    .where(
      and(
        eq(lotLocationBalances.branchId, ctx.branchId),
        inArray(
          inventoryLots.itemId,
          candidates.map((row) => row.itemId),
        ),
        sql`${lotLocationBalances.quantity}>0 and (${lotLocationBalances.blocked} or ${inventoryLots.blocked} or ${inventoryLots.expiresOn}<=${today})`,
      ),
    );
  const ready = candidates.filter(
    (row) =>
      !blocked.some(
        (l) => l.itemId === row.itemId && l.locationId === row.locationId,
      ),
  );
  if (!ready.length) return deferred(0);
  const ids = ready.flatMap((r) => r.ids);
  const result = ready.map(
    ({ itemId, locationId, current, target, delta }) => ({
      itemId,
      locationId,
      current,
      target,
      delta,
    }),
  );
  const [op] = await tx
    .insert(stockOperations)
    .values({
      requestId: randomUUID(),
      actorId: ctx.actorId,
      branchId: ctx.branchId,
      action: "sale-stock-recount",
      fingerprint: fingerprint("sale-stock-recount", [countId, ids, result]),
      result: { countId, changes: result },
    })
    .returning({ id: stockOperations.id });
  await postCountDifferences(
    tx,
    ctx,
    op.id,
    {
      reason: "Recuento por diferencias de venta. Control " + countId,
      lotCode: "CONTEO-" + countId.slice(0, 8),
    },
    today,
    ready.filter((r) => integer(r.delta) !== 0n),
  );
  await tx
    .update(stockOperations)
    .set({
      result: sql`${stockOperations.result} || jsonb_build_object('countId',${countId}::text,'recountOperationId',${op.id}::text)`,
    })
    .where(
      and(
        eq(stockOperations.branchId, ctx.branchId),
        eq(stockOperations.action, action),
        inArray(stockOperations.id, ids),
      ),
    );
  return deferred(ready.length);
}
