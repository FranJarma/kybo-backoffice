import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { operationalUsers } from "@/db/auth-schema";
import { branchMemberships } from "@/db/branch-schema";
import { stockOperations } from "@/db/stock-schema";
import {
  inventoryCountSessions as sessions,
  inventoryCountObservations as observations,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import {
  requireAdministrator,
  requireOperationalContext,
} from "@/modules/branches/context";
import type { OperationalContext } from "@/modules/operations/types";
import type { CountSessionSummary } from "./types";

/** This module deliberately does not import settings, scope or executeCommand:
 * the generic command runner calls its guard before claiming/replaying a key. */
/** Multi-person commands must call this at the first authorization step with
 * their COMPLETE identity set, before requireCountContext/Administrator or any
 * count-session lock. Match lockUserAdministration's database ordering; do not
 * collect the actor and later discover/lock an earlier assignee. This helper
 * only retains account locks: callers must resolve current permissions after it.
 * Recount assignment uses the same protocol as handoff. */
export async function lockCountAccounts(
  tx: Tx,
  userIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const locked = await tx
    .select({ id: operationalUsers.userId })
    .from(operationalUsers)
    .where(inArray(operationalUsers.userId, ids))
    .orderBy(asc(operationalUsers.userId))
    .for("share");
  if (locked.length !== ids.length)
    throw new AppError(
      "FORBIDDEN",
      "Las cuentas indicadas no están habilitadas para este control.",
      403,
    );
}

export async function requireCountContext(
  db: AppDb | Tx,
  actor: Actor,
): Promise<OperationalContext> {
  // Retain current account/membership locks until the command commits. Resolve
  // the effective context after waiting, never trust role/accountKind from a form.
  await db
    .select({ id: operationalUsers.userId })
    .from(operationalUsers)
    .where(eq(operationalUsers.userId, actor.id))
    .for("share");
  if (actor.branchId)
    await db
      .select({ id: branchMemberships.userId })
      .from(branchMemberships)
      .where(
        and(
          eq(branchMemberships.branchId, actor.branchId),
          eq(branchMemberships.userId, actor.id),
          isNull(branchMemberships.revokedAt),
        ),
      )
      .for("share");
  const ctx = await requireOperationalContext(db, actor, actor.branchId ?? "");
  if (
    ctx.accountKind !== "personal" ||
    actor.accountKind === "store" ||
    (ctx.role !== "admin" && ctx.role !== "manager")
  )
    throw new AppError(
      "FORBIDDEN",
      "El control requiere una cuenta personal de encargado o administrador de esta sucursal.",
      403,
    );
  return ctx;
}
export async function requireCountAdministrator(
  db: AppDb | Tx,
  actor: Actor,
): Promise<OperationalContext> {
  const ctx = await requireCountContext(db, actor);
  await requireAdministrator(db, actor);
  return ctx;
}
export function assertCountSessionOwner(
  ctx: OperationalContext,
  row: typeof sessions.$inferSelect,
): void {
  if (ctx.role !== "admin" && row.assignedTo !== ctx.actorId)
    throw new AppError(
      "FORBIDDEN",
      "Este control está asignado a otra persona.",
      403,
    );
}
export async function requireCountSessionAccess(
  db: AppDb | Tx,
  actor: Actor,
  sessionId: string,
  purpose: "edit" | "declaration" | "review",
) {
  const ctx =
    purpose === "review"
      ? await requireCountAdministrator(db, actor)
      : await requireCountContext(db, actor);
  const [row] = await db
    .select()
    .from(sessions)
    .where(
      and(eq(sessions.id, sessionId), eq(sessions.branchId, ctx.branchId)),
    );
  if (!row)
    throw new AppError(
      "NOT_FOUND",
      "El control no está disponible en esta sucursal.",
      404,
    );
  if (purpose === "edit") assertCountSessionOwner(ctx, row);
  else if (
    purpose === "declaration" &&
    ctx.role !== "admin" &&
    row.assignedTo !== ctx.actorId
  ) {
    const [own] = await db
      .select({ id: observations.id })
      .from(observations)
      .where(
        and(
          eq(observations.sessionId, row.id),
          eq(observations.branchId, ctx.branchId),
          or(
            eq(observations.measuredBy, ctx.actorId),
            eq(observations.recordedBy, ctx.actorId),
          ),
        ),
      )
      .limit(1);
    if (!own)
      throw new AppError(
        "FORBIDDEN",
        "Solo podés consultar tus propias declaraciones.",
        403,
      );
  }
  // Internal row only. Capture queries must project the allowlisted DTO and,
  // after a handoff, restrict former assignees to their own observations.
  return { ctx, session: row };
}
export async function requireCountAssignee(
  tx: Tx,
  ctx: OperationalContext,
  userId: string,
): Promise<void> {
  // The command guard has already locked actor + target together, in order.
  const target = await requireCountContext(tx, {
    id: userId,
    role: "manager",
    branchId: ctx.branchId,
  });
  if (
    target.role !== "manager" &&
    !(target.role === "admin" && target.actorId === ctx.actorId)
  )
    throw new AppError(
      "FORBIDDEN",
      "Asigná el control a tu cuenta o a una encargada activa de esta sucursal.",
      403,
    );
}
const captureActions = new Set([
  "inventory-count-start",
  "inventory-count-draft",
  "inventory-count-declaration",
  "inventory-count-revalidate",
  "inventory-count-submit",
]);
const adminActions = new Set([
  "inventory-count-settings",
  "inventory-count-assign",
  "inventory-count-review",
  "inventory-count-amend",
  "inventory-count-recount",
  "inventory-count-timing",
  "inventory-count-reconcile",
  "inventory-count-override",
]);
const supportedActions = new Set([
  "inventory-count-opening",
  "inventory-count-scope",
  "inventory-count-settings",
  "inventory-count-assign",
  "inventory-count-correction",
  ...adminActions,
  ...captureActions,
]);
export async function authorizeCountCommand(
  tx: Tx,
  ctx: OperationalContext,
  action: string,
  payload: unknown,
  requestId: string,
): Promise<void> {
  if (!supportedActions.has(action))
    throw new AppError(
      "FORBIDDEN",
      "La acción de control todavía no está habilitada.",
      403,
    );
  let assigneeId: string | undefined;
  if (
    action === "inventory-count-assign" ||
    action === "inventory-count-recount"
  ) {
    const assignedTo = (payload as { assignedTo?: unknown })?.assignedTo;
    if (typeof assignedTo !== "string" || !assignedTo)
      throw new AppError(
        "VALIDATION",
        "Elegí una persona para el control.",
        400,
      );
    assigneeId = assignedTo;
    // This must precede requireCountAdministrator, which retains the actor's
    // account lock. Reordering only the callback would retain the inversion.
    await lockCountAccounts(tx, [ctx.actorId, assigneeId]);
  }
  const actor: Actor = {
    id: ctx.actorId,
    role: ctx.role,
    branchId: ctx.branchId,
    accountKind: ctx.accountKind,
    sessionId: ctx.sessionId,
  };
  const current = adminActions.has(action)
    ? await requireCountAdministrator(tx, actor)
    : await requireCountContext(tx, actor);
  // The account lock may have waited behind a role change after the generic
  // runner first read ctx. Its callback must use the same refreshed authority.
  Object.assign(ctx, current);
  if (assigneeId !== undefined)
    await requireCountAssignee(tx, current, assigneeId);
  if (action === "inventory-count-opening") {
    const [previous] = await tx
      .select({ result: stockOperations.result })
      .from(stockOperations)
      .where(
        and(
          eq(stockOperations.requestId, requestId),
          eq(stockOperations.branchId, current.branchId),
          eq(stockOperations.actorId, current.actorId),
          eq(stockOperations.action, action),
        ),
      );
    const previousSessionId = (
      previous?.result as { sessionId?: unknown } | null
    )?.sessionId;
    if (typeof previousSessionId === "string") {
      const [row] = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.id, previousSessionId),
            eq(sessions.branchId, current.branchId),
          ),
        );
      if (!row)
        throw new AppError(
          "NOT_FOUND",
          "El control no está disponible en esta sucursal.",
          404,
        );
      assertCountSessionOwner(current, row);
    }
  }
  if (
    action === "inventory-count-scope" ||
    action === "inventory-count-assign" ||
    (adminActions.has(action) &&
      !["inventory-count-settings", "inventory-count-override"].includes(
        action,
      )) ||
    action === "inventory-count-correction" ||
    captureActions.has(action)
  ) {
    const sessionId = (payload as { sessionId?: unknown })?.sessionId;
    if (typeof sessionId !== "string")
      throw new AppError("VALIDATION", "Falta el control.", 400);
    const [row] = await tx
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.id, sessionId),
          eq(sessions.branchId, current.branchId),
        ),
      );
    if (!row)
      throw new AppError(
        "NOT_FOUND",
        "El control no está disponible en esta sucursal.",
        404,
      );
    if (action === "inventory-count-correction") {
      const requested = (payload as { entryIds?: unknown }).entryIds;
      if (
        !Array.isArray(requested) ||
        !requested.length ||
        requested.some((id) => typeof id !== "string")
      )
        throw new AppError(
          "VALIDATION",
          "Elegí las filas de tu declaración.",
          400,
        );
      if (row.status !== "submitted")
        throw new AppError(
          "COUNT_NOT_SUBMITTED",
          "El control todavía no fue enviado.",
          409,
        );
      const declared = await tx
        .select({ entryId: observations.entryId })
        .from(observations)
        .where(
          and(
            eq(observations.branchId, current.branchId),
            eq(observations.sessionId, row.id),
            eq(observations.kind, "measurement"),
            inArray(observations.entryId, requested as string[]),
            current.role === "admin"
              ? undefined
              : or(
                  eq(observations.measuredBy, current.actorId),
                  eq(observations.recordedBy, current.actorId),
                ),
          ),
        );
      if (
        new Set(declared.map((observation) => observation.entryId)).size !==
        new Set(requested).size
      )
        throw new AppError(
          "FORBIDDEN",
          "Solo podés solicitar correcciones de tus propias declaraciones.",
          403,
        );
    } else assertCountSessionOwner(current, row);
  }
}
export function countSessionSummary(
  row: typeof sessions.$inferSelect,
): CountSessionSummary {
  return {
    sessionId: row.id,
    branchId: row.branchId,
    openingDate: row.openingDate,
    kind: row.kind,
    status: row.status,
    assignedTo: row.assignedTo,
    revision: row.revision,
    manifestRevision: row.manifestRevision,
  };
}
