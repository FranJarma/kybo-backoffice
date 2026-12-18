import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { branches, branchProducts, locations } from "@/db/branch-schema";
import { locationStockBalances } from "@/db/stock-schema";
import { preparationStations } from "@/db/preparation-schema";
import { replenishmentPolicies } from "@/db/replenishment-schema";
import { sales } from "@/db/sales-schema";
import {
  dailyOperationTasks,
  dailyOperationEvents,
} from "@/db/daily-operation-schema";
import { productionOrders } from "@/db/production-order-schema";
import { stockTransfers } from "@/db/transfer-schema";
import { dailyInventoryCounts } from "@/db/daily-inventory-schema";
import { auditEvents } from "@/db/business-schema";
import { executeCommand } from "@/modules/operations/command";
import { businessDate } from "@/modules/operations/business-date";
import {
  confirmTransferInTransaction,
  dispatchTransferInTransaction,
} from "@/modules/transfers/service";
import { archiveLocationInTransaction } from "./archive-location";

import { canConsolidateWorkLocations } from "@/modules/daily-inventory/types";

export async function consolidateWorkLocations(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const { requestId } = z.object({ requestId: z.uuid() }).strict().parse(raw);
  if (
    actor.role !== "admin" ||
    !actor.branchId ||
    actor.accountKind === "store"
  )
    throw new AppError(
      "FORBIDDEN",
      "Solo Administración puede consolidar ubicaciones.",
      403,
    );
  return executeCommand(
    db,
    actor,
    actor.branchId,
    { requestId },
    "consolidate-work-locations",
    {},
    async (tx, ctx, operationId) => {
      if (ctx.role !== "admin")
        throw new AppError(
          "FORBIDDEN",
          "Solo Administración puede consolidar ubicaciones.",
          403,
        );
      // Operational commands take a branch share lock. Require a quiet branch;
      // do not wait while upgrading a shared lock or risk a deadlock.
      await tx
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.id, ctx.branchId))
        .for("update", { noWait: true });
      const active = await tx
        .select()
        .from(locations)
        .where(
          and(
            eq(locations.branchId, ctx.branchId),
            isNull(locations.archivedAt),
          ),
        )
        .orderBy(locations.id)
        .for("update");
      if (!canConsolidateWorkLocations(active))
        throw new AppError(
          "CONFLICT",
          "Las ubicaciones activas cambiaron. Revisá la configuración.",
          409,
        );
      const station = active.find((location) => location.name === "Barra")!;
      const kitchen = active.find((location) => location.name === "Cocina")!;
      const depot = active.find(
        (location) => location.name === "Depósito principal",
      )!;
      const branchId = ctx.branchId;
      const [openSales, openTasks, openProduction, openTransfers, sessions] =
        await Promise.all([
          tx
            .select({ id: sales.id })
            .from(sales)
            .where(and(eq(sales.branchId, branchId), eq(sales.status, "open")))
            .limit(1),
          tx
            .select()
            .from(dailyOperationTasks)
            .where(
              and(
                eq(dailyOperationTasks.branchId, branchId),
                inArray(dailyOperationTasks.state, [
                  "pending",
                  "in_progress",
                  "blocked",
                  "awaiting_review",
                ]),
                or(
                  eq(dailyOperationTasks.locationId, kitchen.id),
                  eq(dailyOperationTasks.originLocationId, kitchen.id),
                ),
              ),
            )
            .for("update"),
          tx
            .select({ id: productionOrders.id })
            .from(productionOrders)
            .where(
              and(
                eq(productionOrders.locationId, kitchen.id),
                inArray(productionOrders.state, ["planned", "confirmed"]),
              ),
            )
            .limit(1),
          tx
            .select({ id: stockTransfers.id })
            .from(stockTransfers)
            .where(
              and(
                or(
                  eq(stockTransfers.originLocationId, kitchen.id),
                  eq(stockTransfers.destinationLocationId, kitchen.id),
                ),
                inArray(stockTransfers.state, ["confirmed", "in_transit"]),
              ),
            )
            .limit(1),
          tx
            .select({ phase: dailyInventoryCounts.phase })
            .from(dailyInventoryCounts)
            .where(
              and(
                eq(dailyInventoryCounts.branchId, branchId),
                eq(
                  dailyInventoryCounts.businessDate,
                  businessDate(new Date(), ctx.timeZone),
                ),
              ),
            ),
        ]);
      // Pending auto-generated, unassigned suggestions may be superseded; real
      // work (assigned, started or linked to documents) must finish first.
      const disposableSuggestions = openTasks.filter(
        (task) =>
          task.state === "pending" &&
          !task.assignedTo &&
          !task.documentId &&
          task.needKey &&
          (task.kind === "transfer" || task.kind === "purchase"),
      );
      if (
        openTasks.length !== disposableSuggestions.length ||
        [openSales, openProduction, openTransfers].some(
          (rows) => rows.length,
        ) ||
        (sessions.some((row) => row.phase === "opening") &&
          !sessions.some((row) => row.phase === "closing"))
      )
        throw new AppError(
          "CONFLICT",
          "Finalizá ventas, tareas, traslados y el control abierto antes de consolidar.",
          409,
        );
      const balances = await tx
        .select()
        .from(locationStockBalances)
        .where(eq(locationStockBalances.locationId, kitchen.id));
      if (balances.some((balance) => Number(balance.reserved) !== 0))
        throw new AppError(
          "CONFLICT",
          "Cocina tiene stock reservado. Resolvé las reservas antes de consolidar.",
          409,
        );
      const rules = await tx
        .select()
        .from(replenishmentPolicies)
        .where(
          inArray(replenishmentPolicies.locationId, [kitchen.id, station.id]),
        );
      const stationItems = new Set(
        rules
          .filter((row) => row.locationId === station.id)
          .map((row) => row.itemId),
      );
      if (
        rules.some(
          (row) =>
            row.locationId === kitchen.id && stationItems.has(row.itemId),
        )
      )
        throw new AppError(
          "CONFLICT",
          "Hay reglas de reposición duplicadas en Barra y Cocina. Revisalas antes de consolidar.",
          409,
        );
      const demands = balances
        .filter((row) => Number(row.quantity) > 0)
        .map(({ itemId, quantity }) => ({ itemId, quantity }));
      if (demands.length) {
        const transfer = await confirmTransferInTransaction(
          tx,
          ctx,
          operationId,
          {
            requestId,
            originLocationId: kitchen.id,
            destinationLocationId: station.id,
            reason: "Consolidación de ubicaciones de stock",
            demands,
          },
        );
        await dispatchTransferInTransaction(tx, ctx, operationId, transfer.id, {
          requestId,
          expectedRevision: transfer.revision,
        });
      }
      await tx
        .update(preparationStations)
        .set({
          consumptionLocationId: station.id,
          revision: sql`${preparationStations.revision}+1`,
        })
        .where(
          and(
            eq(preparationStations.branchId, branchId),
            eq(preparationStations.consumptionLocationId, kitchen.id),
            isNull(preparationStations.archivedAt),
          ),
        );
      await tx
        .update(branchProducts)
        .set({
          dispatchLocationId: station.id,
          revision: sql`${branchProducts.revision}+1`,
        })
        .where(
          and(
            eq(branchProducts.branchId, branchId),
            eq(branchProducts.dispatchLocationId, kitchen.id),
          ),
        );
      await tx
        .update(replenishmentPolicies)
        .set({
          locationId: station.id,
          revision: sql`${replenishmentPolicies.revision}+1`,
          updatedBy: ctx.actorId,
          updatedAt: new Date(),
        })
        .where(eq(replenishmentPolicies.locationId, kitchen.id));
      for (const task of disposableSuggestions) {
        const reason =
          "La ubicación anterior fue consolidada; se recalculará la necesidad de reposición.";
        await tx
          .update(dailyOperationTasks)
          .set({
            state: "superseded",
            reason,
            revision: task.revision + 1,
            updatedAt: new Date(),
          })
          .where(eq(dailyOperationTasks.id, task.id));
        await tx.insert(dailyOperationEvents).values({
          branchId,
          taskId: task.id,
          revision: task.revision + 1,
          action: "superseded",
          actorId: ctx.actorId,
          reason,
        });
      }
      await archiveLocationInTransaction(
        tx,
        branchId,
        kitchen.id,
        kitchen.revision,
      );
      await tx
        .update(locations)
        .set({ name: "Estación de Trabajo", revision: station.revision + 1 })
        .where(eq(locations.id, station.id));
      await tx
        .update(locations)
        .set({ name: "Depósito", revision: depot.revision + 1 })
        .where(eq(locations.id, depot.id));
      await tx.insert(auditEvents).values({
        actorId: ctx.actorId,
        entity: "locations",
        recordId: station.id,
        action: "consolidate",
        before: active,
        after: {
          locationIds: [station.id, depot.id],
          archivedLocationId: kitchen.id,
          operationId,
        },
      });
      return {
        stationId: station.id,
        depotId: depot.id,
        archivedLocationId: kitchen.id,
      };
    },
  );
}
