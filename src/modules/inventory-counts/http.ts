import "server-only";
import { z } from "zod";
import { getDb, type AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import { requireCountAdministrator, requireCountContext } from "./access";

export const countPolicyBodyLimit = 128 * 1024;
export type CountRouteContext = { params: Promise<{ id: string }> };
export type CountEntryRouteContext = {
  params: Promise<{ id: string; entryId: string }>;
};

function queryInput(request: Request, allowed: readonly string[]) {
  const result: Record<string, string> = {};
  for (const [key, value] of new URL(request.url).searchParams) {
    if (!allowed.includes(key) || Object.hasOwn(result, key))
      throw new AppError("VALIDATION", "Revisá los filtros del control.", 400);
    result[key] = value;
  }
  return result;
}

export function countRouteId(value: string): string {
  return z.uuid().parse(value);
}

/** IDs are authoritative path values. Reject, rather than overwrite, a body
 * claiming its own session/entry. Domain schemas validate all remaining keys. */
export function countRouteInput(
  raw: unknown,
  route: { sessionId?: string; entryId?: string } = {},
): Record<string, unknown> {
  const body = z.record(z.string(), z.unknown()).parse(raw);
  for (const [key, value] of Object.entries(route)) {
    countRouteId(value);
    if (Object.hasOwn(body, key))
      throw new AppError("VALIDATION", "Revisá los campos ingresados.", 400);
  }
  return { ...body, ...route };
}

export function countActionInput<const T extends readonly string[]>(
  raw: unknown,
  route: { sessionId?: string; entryId?: string },
  actions: T,
): { action: T[number]; input: Record<string, unknown> } {
  const { action, ...input } = countRouteInput(raw, route);
  if (typeof action !== "string" || !actions.includes(action))
    throw new AppError("VALIDATION", "Elegí una acción válida.", 400);
  return { action, input };
}

/** Services still own transaction-level authorization before writes/replays.
 * This HTTP boundary rejects private access before parsing/dispatching any
 * action, and never introduces a second public projection of domain rows. */
export async function countResponse(
  request: Request,
  access: "capture" | "admin",
  action: (context: {
    db: AppDb;
    actor: Actor;
    input: unknown;
    query: Record<string, string>;
  }) => Promise<unknown>,
  options: { maxBytes?: number; queryKeys?: readonly string[] } = {},
) {
  try {
    const requestedActor = await operationalActor(request);
    const db = await getDb();
    const ctx = await (access === "admin"
      ? requireCountAdministrator(db, requestedActor)
      : requireCountContext(db, requestedActor));
    const actor: Actor = {
      id: ctx.actorId,
      branchId: ctx.branchId,
      role: ctx.role,
      timeZone: ctx.timeZone,
      accountKind: ctx.accountKind,
      sessionId: ctx.sessionId,
    };
    const query = queryInput(request, options.queryKeys ?? []);
    const input = ["GET", "HEAD"].includes(request.method)
      ? undefined
      : await requestInput(request, options.maxBytes);
    const result = await action({ db, actor, input, query });
    // A stale capture is a committed neutral result. Never throw it from its
    // transaction: that would undo the invalidation and preserved typed input.
    const stale =
      result !== null &&
      typeof result === "object" &&
      "result" in result &&
      result.result !== null &&
      typeof result.result === "object" &&
      "status" in result.result &&
      result.result.status === "recount_required";
    return privateJson(result, stale ? 409 : 200);
  } catch (error) {
    return errorResponse(error);
  }
}
