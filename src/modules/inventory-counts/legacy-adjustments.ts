/** Internal command/capability guard. Keep this dependency cycle-free: the
 * generic command runner imports it before claiming an idempotency key. */
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { requireOperationalContext } from "@/modules/branches/context";
import type { OperationalContext } from "@/modules/operations/types";
import {
  countPolicyAvailable,
  lockCountSettings,
  lockOpeningAuthority,
  readCountSettings,
} from "./policy-state";

export type CountAdjustmentCapabilities = {
  canAdjustCount: boolean;
  canAdjustOpening: boolean;
};

export function isCountControlledAdjustment(action: string, payload: unknown) {
  if (action !== "adjust" || !payload || typeof payload !== "object")
    return false;
  const kind = (payload as { kind?: unknown }).kind;
  return kind === "count" || kind === "opening";
}

async function readControlledAdjustmentPermission(
  tx: Tx,
  ctx: OperationalContext,
  retainPolicy = true,
): Promise<boolean> {
  if (
    ctx.accountKind !== "personal" ||
    (ctx.role !== "manager" && ctx.role !== "admin")
  )
    throw new AppError(
      "FORBIDDEN",
      "Se requiere una cuenta personal de encargado o administrador.",
      403,
    );
  // Only the final check after the operation-key wait retains policy. Taking
  // it before claiming a key would invert settings-command key→policy order.
  if (retainPolicy) await lockCountSettings(tx, ctx.branchId);
  if (!(await countPolicyAvailable(tx))) return true;
  const settings = await readCountSettings(tx, ctx);
  return ctx.role === "admin" || settings.mode === "disabled";
}

/** The runner retains authority before its first branch/context lock. Its early
 * check must pass retainPolicy:false, then ALWAYS run the default locked check
 * after claiming/waiting for the key, before any replay result or callback. */
export async function authorizeControlledInventoryAdjustment(
  tx: Tx,
  ctx: OperationalContext,
  options: { retainPolicy?: boolean } = {},
): Promise<void> {
  const actor: Actor = {
    id: ctx.actorId,
    role: ctx.role,
    branchId: ctx.branchId,
    accountKind: ctx.accountKind,
    sessionId: ctx.sessionId,
  };
  await lockOpeningAuthority(tx, actor);
  Object.assign(ctx, await requireOperationalContext(tx, actor, ctx.branchId));
  if (
    !(await readControlledAdjustmentPermission(tx, ctx, options.retainPolicy))
  )
    throw new AppError(
      "FORBIDDEN",
      "Los conteos e ingresos manuales requieren autorización de Administración. Usá Control de Inventario Diario para declarar existencias.",
      403,
    );
}

/** Only these two booleans cross the ordinary inventory UI boundary. Missing
 * count installation preserves legacy behavior; partial damage fails safely. */
export async function getCountAdjustmentCapabilities(
  db: AppDb,
  actor: Actor,
): Promise<CountAdjustmentCapabilities> {
  return db.transaction(
    async (tx) => {
      await lockOpeningAuthority(tx, actor);
      const ctx = await requireOperationalContext(
        tx,
        actor,
        actor.branchId ?? "",
      );
      const allowed = await readControlledAdjustmentPermission(tx, ctx);
      return { canAdjustCount: allowed, canAdjustOpening: allowed };
    },
    { isolationLevel: "read committed" },
  );
}
