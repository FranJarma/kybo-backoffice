import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import {
  dailyOperationTasks as tasks,
  dailyOperationEvents as events,
  dailyOperationSettings as settings,
} from "@/db/daily-operation-schema";
import { productionOrders } from "@/db/production-order-schema";
import { stockTransfers } from "@/db/transfer-schema";
import { executeCommand } from "../operations/command";
import { syncDocumentTask } from "./document-adapters";
import { readDailySuggestions } from "./read-suggestions";
import { purchaseOrders } from "@/db/procurement-schema";
import { procurementAvailable } from "../procurement/queries";
import { syncPurchaseTask } from "../procurement/tasks";
import { inventoryCountSessions } from "@/db/inventory-count-schema";
import { lockCountSettings } from "../inventory-counts/policy-state";
import { countTaskFields } from "./presentation";
export async function reconcileDailyOperations(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = z.object({ requestId: z.uuid() }).strict().parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "daily-reconcile",
    input,
    async (tx, ctx) => {
      // Count writers take this before sessions. The projection never holds a
      // task/document/stock lock and then waits for the count policy.
      await lockCountSettings(tx, ctx.branchId);
      await tx
        .insert(settings)
        .values({ branchId: ctx.branchId })
        .onConflictDoNothing();
      await tx
        .select()
        .from(settings)
        .where(eq(settings.branchId, ctx.branchId))
        .for("update");
      let countCreated = 0,
        countUpdated = 0;
      const countAvailable = await tx.execute(
        sql`select to_regclass('public.inventory_count_sessions') as name`,
      );
      if (countAvailable.rows[0]?.name) {
        const controls = await tx
          .select()
          .from(inventoryCountSessions)
          .where(eq(inventoryCountSessions.branchId, ctx.branchId))
          .orderBy(asc(inventoryCountSessions.id))
          .for("share");
        for (const control of controls) {
          const projection = {
            ...countTaskFields(control),
            assignedTo: control.assignedTo,
            documentRevision: control.revision,
          };
          const [old] = await tx
            .select()
            .from(tasks)
            .where(
              and(
                eq(tasks.branchId, ctx.branchId),
                eq(tasks.kind, "count"),
                eq(tasks.documentId, control.id),
              ),
            )
            .for("update");
          if (
            old &&
            old.state === projection.state &&
            old.assignedTo === projection.assignedTo &&
            old.documentRevision === projection.documentRevision &&
            old.quantity === null &&
            old.unit === null &&
            old.itemId === null &&
            old.locationId === null &&
            old.originLocationId === null &&
            old.dueAt === null &&
            old.title === projection.title &&
            old.reason === projection.reason
          )
            continue;
          const [saved] = old
            ? await tx
                .update(tasks)
                .set({
                  ...projection,
                  revision: old.revision + 1,
                  updatedAt: new Date(),
                })
                .where(eq(tasks.id, old.id))
                .returning()
            : await tx
                .insert(tasks)
                .values({
                  ...projection,
                  branchId: ctx.branchId,
                  kind: "count",
                  documentId: control.id,
                  documentRole: "capture",
                })
                .onConflictDoNothing()
                .returning();
          if (!saved) continue;
          await tx
            .insert(events)
            .values({
              branchId: ctx.branchId,
              taskId: saved.id,
              revision: saved.revision,
              action: "count_declaration_sync",
              actorId: ctx.actorId,
            });
          if (old) countUpdated++;
          else countCreated++;
        }
      }
      const orders = await tx
        .select()
        .from(productionOrders)
        .where(eq(productionOrders.branchId, ctx.branchId));
      const transfers = await tx
        .select()
        .from(stockTransfers)
        .where(
          and(
            eq(stockTransfers.originBranchId, ctx.branchId),
            eq(stockTransfers.destinationBranchId, ctx.branchId),
          ),
        );
      for (const o of orders)
        await syncDocumentTask(tx, ctx, { type: "production", id: o.id });
      for (const t of transfers)
        await syncDocumentTask(tx, ctx, { type: "transfer", id: t.id });
      if (await procurementAvailable(tx)) {
        const purchases = await tx
          .select()
          .from(purchaseOrders)
          .where(eq(purchaseOrders.branchId, ctx.branchId));
        for (const p of purchases) await syncPurchaseTask(tx, ctx, p);
      }
      const suggested = await readDailySuggestions(tx, ctx);
      const existing = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.branchId, ctx.branchId),
            isNotNull(tasks.needKey),
            sql`${tasks.state} not in ('done','cancelled','superseded')`,
          ),
        )
        .for("update");
      let created = countCreated,
        updated = countUpdated,
        superseded = 0;
      for (const suggestion of suggested) {
        const old = existing.find((t) => t.needKey === suggestion.needKey);
        if (old) {
          if (
            old.documentId ||
            old.state === "in_progress" ||
            old.state === "awaiting_review"
          )
            continue;
          if (
            old.quantity === suggestion.quantity &&
            (old.state === "blocked" || old.reason === suggestion.reason) &&
            old.urgency === suggestion.urgency &&
            old.title === suggestion.title &&
            (old.dueAt?.getTime() ?? null) ===
              (suggestion.dueAt?.getTime() ?? null) &&
            old.locationId === suggestion.locationId
          )
            continue;
          const [saved] = await tx
            .update(tasks)
            .set({
              quantity: suggestion.quantity,
              urgency: suggestion.urgency,
              title: suggestion.title,
              locationId: suggestion.locationId,
              dueAt: suggestion.dueAt ?? null,
              ...(old.state === "blocked" ? {} : { reason: suggestion.reason }),
              revision: old.revision + 1,
              updatedAt: new Date(),
            })
            .where(eq(tasks.id, old.id))
            .returning();
          await tx.insert(events).values({
            branchId: ctx.branchId,
            taskId: saved.id,
            revision: saved.revision,
            action: "suggestion_update",
            actorId: ctx.actorId,
          });
          updated++;
        } else {
          const [saved] = await tx
            .insert(tasks)
            .values({ ...suggestion, branchId: ctx.branchId })
            .onConflictDoNothing()
            .returning();
          if (saved) {
            await tx.insert(events).values({
              branchId: ctx.branchId,
              taskId: saved.id,
              revision: 1,
              action: "suggestion_create",
              actorId: ctx.actorId,
            });
            created++;
          }
        }
      }
      for (const old of existing) {
        if (
          old.documentId ||
          ["in_progress", "awaiting_review"].includes(old.state) ||
          suggested.some((s) => s.needKey === old.needKey)
        )
          continue;
        await tx
          .update(tasks)
          .set({
            state: "superseded",
            reason:
              "La necesidad cambió o está cubierta por documentos existentes.",
            revision: old.revision + 1,
            updatedAt: new Date(),
          })
          .where(eq(tasks.id, old.id));
        await tx.insert(events).values({
          branchId: ctx.branchId,
          taskId: old.id,
          revision: old.revision + 1,
          action: "superseded",
          actorId: ctx.actorId,
        });
        superseded++;
      }
      return { created, updated, superseded };
    },
    { isolationLevel: "repeatable read" },
  );
}
