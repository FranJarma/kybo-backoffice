import { nameOrderKeySql } from "@/db/name-order";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import {
  dailyOperationTasks as tasks,
  dailyOperationDependencies as deps,
} from "@/db/daily-operation-schema";
import { locations, branchMemberships } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import { user, operationalUsers } from "@/db/auth-schema";
import { inventoryLots } from "@/db/inventory-schema";
import { lotLocationBalances } from "@/db/stock-schema";
import { replenishmentPolicies } from "@/db/replenishment-schema";
import { stockTransfers, transferAllocations } from "@/db/transfer-schema";
import { requireOperationalContext } from "../branches/context";
import { businessDate } from "../operations/business-date";
import { integer, six } from "../inventory/decimal";
import { availableQuantity } from "../inventory/availability";
import { dayFiltersSchema } from "./validation";
import { supplyAvailable } from "../supply-alerts/policies";
import { readSupplySnapshot } from "../supply-alerts/service";
import type { DailySnapshot, StockRow, TaskRow } from "./types";
import { getStoreProfile } from "../workplace/access";
import { inventoryCountSessions } from "@/db/inventory-count-schema";
import { countTaskFields } from "./presentation";
import { readCountOpeningReminder } from "../inventory-counts/opening-gate";
export async function readStock(
  tx: Tx,
  branchId: string,
  today: string,
): Promise<StockRow[]> {
  const locs = await tx
    .select({ id: locations.id, name: locations.name })
    .from(locations)
    .where(and(eq(locations.branchId, branchId), isNull(locations.archivedAt)))
    .orderBy(nameOrderKeySql(locations.name), locations.id);
  const catalog = await tx
    .select({
      id: items.id,
      name: items.name,
      unit: items.baseUnit,
      archivedAt: items.archivedAt,
    })
    .from(items)
    .where(eq(items.stockTracked, true))
    .orderBy(nameOrderKeySql(items.name), items.id);
  const rows = await tx
    .select({ lot: inventoryLots, balance: lotLocationBalances })
    .from(lotLocationBalances)
    .innerJoin(inventoryLots, eq(inventoryLots.id, lotLocationBalances.lotId))
    .where(eq(lotLocationBalances.branchId, branchId));
  const map = new Map<
    string,
    { physical: bigint; reserved: bigint; unusable: bigint; available: bigint }
  >();
  for (const { lot, balance } of rows) {
    const key = `${lot.itemId}:${balance.locationId}`,
      v = map.get(key) ?? {
        physical: 0n,
        reserved: 0n,
        unusable: 0n,
        available: 0n,
      };
    const physical = integer(balance.quantity),
      reserved = integer(balance.reserved);
    const available = availableQuantity(
      {
        ...lot,
        locationBlocked: balance.blocked,
        quantity: physical,
        reserved,
      },
      today,
    );
    v.physical += physical;
    v.reserved += reserved;
    v.available += available;
    v.unusable += physical - reserved - available;
    map.set(key, v);
  }
  return locs.flatMap((l) =>
    catalog
      .filter(
        (i) =>
          !i.archivedAt || (map.get(`${i.id}:${l.id}`)?.physical ?? 0n) > 0n,
      )
      .map((i) => {
        const v = map.get(`${i.id}:${l.id}`);
        return {
          itemId: i.id,
          itemName: i.name,
          unit: i.unit,
          locationId: l.id,
          locationName: l.name,
          physical: six(v?.physical ?? 0n),
          reserved: six(v?.reserved ?? 0n),
          unusable: six(v?.unusable ?? 0n),
          available: six(v?.available ?? 0n),
        };
      }),
  );
}
export async function getDailyOperationSnapshot(
  db: AppDb,
  actor: Actor,
  raw: unknown,
): Promise<DailySnapshot> {
  const filters = dayFiltersSchema.parse(raw);
  return db.transaction(
    async (tx) => {
      const ctx = await requireOperationalContext(
        tx,
        actor,
        actor.branchId ?? "",
      );
      if (
        actor.accountKind === "store" ||
        ctx.accountKind === "store" ||
        (await getStoreProfile(tx, actor.id))
      )
        throw new AppError(
          "FORBIDDEN",
          "Ingresá con tu cuenta personal para consultar tus tareas.",
          403,
        );
      if (ctx.role === "staff" && !filters.mine)
        throw new AppError(
          "FORBIDDEN",
          "Solo podés consultar tus tareas.",
          403,
        );
      const now = new Date(),
        today = businessDate(now, ctx.timeZone);
      const locs = await tx
        .select({ id: locations.id, name: locations.name })
        .from(locations)
        .where(eq(locations.branchId, ctx.branchId))
        .orderBy(nameOrderKeySql(locations.name), locations.id);
      const people =
        ctx.role !== "staff"
          ? await tx
              .select({ id: user.id, name: user.name })
              .from(user)
              .innerJoin(operationalUsers, eq(operationalUsers.userId, user.id))
              .leftJoin(
                branchMemberships,
                and(
                  eq(branchMemberships.userId, user.id),
                  eq(branchMemberships.branchId, ctx.branchId),
                  isNull(branchMemberships.revokedAt),
                ),
              )
              .where(
                and(
                  eq(operationalUsers.disabled, false),
                  or(
                    eq(operationalUsers.role, "admin"),
                    eq(branchMemberships.branchId, ctx.branchId),
                  ),
                ),
              )
              .groupBy(user.id, user.name)
              .orderBy(nameOrderKeySql(user.name), user.id)
          : [];
      const records = await tx
        .select({ task: tasks, name: user.name })
        .from(tasks)
        .leftJoin(user, eq(user.id, tasks.assignedTo))
        .where(and(eq(tasks.branchId, ctx.branchId)));
      const dependencies = await tx
        .select()
        .from(deps)
        .where(eq(deps.branchId, ctx.branchId));
      const enabledAssignees = await tx
        .select({ id: operationalUsers.userId })
        .from(operationalUsers)
        .leftJoin(
          branchMemberships,
          and(
            eq(branchMemberships.userId, operationalUsers.userId),
            eq(branchMemberships.branchId, ctx.branchId),
            isNull(branchMemberships.revokedAt),
          ),
        )
        .where(
          and(
            eq(operationalUsers.disabled, false),
            or(
              eq(operationalUsers.role, "admin"),
              eq(branchMemberships.branchId, ctx.branchId),
            ),
          ),
        );
      const transferLines = await tx
        .select({
          documentId: stockTransfers.id,
          itemId: items.id,
          name: items.name,
          unit: items.baseUnit,
          quantity: transferAllocations.quantity,
        })
        .from(stockTransfers)
        .innerJoin(
          transferAllocations,
          eq(transferAllocations.transferId, stockTransfers.id),
        )
        .innerJoin(items, eq(items.id, transferAllocations.itemId))
        .where(
          and(
            eq(stockTransfers.originBranchId, ctx.branchId),
            eq(stockTransfers.destinationBranchId, ctx.branchId),
          ),
        );
      const supply =
        ctx.role !== "staff" && !filters.history
          ? await readSupplySnapshot(tx, ctx, now)
          : null;
      const countIds = records
        .filter(({ task }) => task.kind === "count" && task.documentId)
        .map(({ task }) => task.documentId!);
      const countAvailable = countIds.length
        ? await tx.execute(
            sql`select to_regclass('public.inventory_count_sessions') as name`,
          )
        : null;
      const controls = countAvailable?.rows[0]?.name
        ? await tx
            .select({
              id: inventoryCountSessions.id,
              kind: inventoryCountSessions.kind,
              status: inventoryCountSessions.status,
              openingDate: inventoryCountSessions.openingDate,
              revision: inventoryCountSessions.revision,
              assignedTo: inventoryCountSessions.assignedTo,
              name: user.name,
            })
            .from(inventoryCountSessions)
            .leftJoin(user, eq(user.id, inventoryCountSessions.assignedTo))
            .where(
              and(
                eq(inventoryCountSessions.branchId, ctx.branchId),
                inArray(inventoryCountSessions.id, countIds),
              ),
            )
        : [];
      const projectedRecords = records.flatMap((record) => {
        if (record.task.kind !== "count") return [record];
        const control = controls.find(
          (row) => row.id === record.task.documentId,
        );
        if (
          !control ||
          ctx.role === "staff" ||
          (ctx.role !== "admin" && control.assignedTo !== ctx.actorId)
        )
          return [];
        return [
          {
            task: {
              ...record.task,
              ...countTaskFields(control),
              assignedTo: control.assignedTo,
              documentRevision: control.revision,
            },
            name: control.name,
          },
        ];
      });
      const taskRows: TaskRow[] = projectedRecords.map(({ task: t, name }) => ({
        ...t,
        purchaseAlert:
          t.kind === "purchase" && !t.documentId
            ? (supply?.alerts.find((a) => a.itemId === t.itemId) ?? null)
            : null,
        assignedToName: name,
        assigneeUnavailable:
          !!t.assignedTo &&
          !enabledAssignees.some((a) => a.id === t.assignedTo),
        materials:
          t.kind === "transfer" && t.documentId
            ? Array.from(
                transferLines
                  .filter((l) => l.documentId === t.documentId)
                  .reduce((map, l) => {
                    const old = map.get(l.itemId);
                    map.set(l.itemId, {
                      itemId: l.itemId,
                      name: l.name,
                      unit: l.unit,
                      quantity: six(
                        integer(l.quantity) +
                          integer(old?.quantity ?? "0.000000"),
                      ),
                    });
                    return map;
                  }, new Map<string, { itemId: string; name: string; unit: string; quantity: string }>())
                  .values(),
              )
            : [],
        locationName: locs.find((l) => l.id === t.locationId)?.name ?? null,
        originName: locs.find((l) => l.id === t.originLocationId)?.name ?? null,
        dueAt: t.dueAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        dependencyIds:
          t.kind === "count"
            ? []
            : dependencies
                .filter((d) => d.taskId === t.id)
                .map((d) => d.dependsOnId),
      }));
      const filtered = taskRows
        .filter((t) => !filters.mine || t.assignedTo === ctx.actorId)
        .filter((t) =>
          filters.history
            ? ["done", "cancelled", "superseded"].includes(t.state)
            : !["done", "cancelled", "superseded"].includes(t.state),
        )
        .filter(
          (t) =>
            (!filters.locationId ||
              t.locationId === filters.locationId ||
              t.originLocationId === filters.locationId) &&
            (!filters.assignedTo ||
              (filters.assignedTo === "unassigned"
                ? !t.assignedTo
                : t.assignedTo === filters.assignedTo)) &&
            (!filters.kind || t.kind === filters.kind),
        );
      const rank = { critical: 0, high: 1, scheduled: 2 };
      const visible = filtered
        .filter((t) => !filters.urgency || t.urgency === filters.urgency)
        .sort(
          (a, b) =>
            rank[a.urgency] - rank[b.urgency] ||
            (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999") ||
            a.createdAt.localeCompare(b.createdAt) ||
            a.id.localeCompare(b.id),
        );
      const policies = await tx
        .select({
          id: replenishmentPolicies.id,
          itemId: replenishmentPolicies.itemId,
          locationId: replenishmentPolicies.locationId,
          minimumQuantity: replenishmentPolicies.minimumQuantity,
          targetQuantity: replenishmentPolicies.targetQuantity,
        })
        .from(replenishmentPolicies)
        .where(
          and(
            eq(replenishmentPolicies.branchId, ctx.branchId),
            eq(replenishmentPolicies.enabled, true),
          ),
        );
      const supplyReady = ctx.role === "staff" || (await supplyAvailable(tx));
      const policiesByLocation = new Map(
        policies.map((policy) => [
          `${policy.itemId}:${policy.locationId}`,
          policy,
        ]),
      );
      const stock = await readStock(tx, ctx.branchId, today);
      return {
        asOf: now.toISOString(),
        businessDate: today,
        timeZone: ctx.timeZone,
        canManage: ctx.role !== "staff",
        countReminder: await readCountOpeningReminder(tx, ctx, now),
        tasks: visible.slice(filters.offset, filters.offset + 50),
        total: visible.length,
        summary: {
          critical: filtered.filter((t) => t.urgency === "critical").length,
          high: filtered.filter((t) => t.urgency === "high").length,
          scheduled: filtered.filter((t) => t.urgency === "scheduled").length,
        },
        configurationWarnings: [
          ...(policies.length
            ? []
            : [
                "Faltan mínimos de reposición. Los documentos existentes se muestran, pero todavía no se detectan todas las necesidades.",
              ]),
          ...(supplyReady
            ? []
            : [
                "Las compras anticipadas están pendientes de activación. Las tareas actuales siguen disponibles.",
              ]),
        ],
        stock:
          ctx.role === "staff"
            ? stock
            : stock.map((row) => {
                const policy = policiesByLocation.get(
                  `${row.itemId}:${row.locationId}`,
                );
                return policy
                  ? {
                      ...row,
                      minimumQuantity: policy.minimumQuantity,
                      targetQuantity: policy.targetQuantity,
                    }
                  : row;
              }),
        people,
        locations: locs,
      };
    },
    { isolationLevel: "repeatable read" },
  );
}
