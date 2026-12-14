import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import {
  inventoryCountSessions as sessions,
  inventoryCountEntries as entries,
  inventoryCountObservations as observations,
  inventoryCountReviewEvents as events,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { requireOperationalContext } from "@/modules/branches/context";
import { executeCommand } from "@/modules/operations/command";
import type { OperationalContext } from "@/modules/operations/types";
import { requireCountAdministrator, requireCountContext } from "./access";
import {
  countPolicyAvailable,
  lockCountSettings,
  readCountSettings,
} from "./policy-state";
import { deriveCountSchedule } from "./schedule";
import type { CountMode, CountSchedule } from "./types";

export type OpeningOverrideResult = {
  overrideId: string;
  branchId: string;
  settingsRevision: number;
  openingDate: string;
  validFrom: string;
  validUntil: string;
};
export type OpeningOverrideDTO = OpeningOverrideResult & {
  authorizedBy: string;
  reason: string;
};
export type CountOpeningReminderDTO = {
  openingDate: string;
  sessionId: string | null;
  status: "pending" | "submitted" | "cancelled";
  href: string;
};
/** Administrator-only opening compliance, separate from the capture DTO. */
export type CountOpeningStatusDTO = {
  branchId: string;
  settingsRevision: number;
  mode: CountMode;
  timeZone: string;
  openingDate: string | null;
  scheduleState: CountSchedule["state"];
  opensAt: string | null;
  deadlineAt: string | null;
  endsAt: string | null;
  state: "not_required" | "pending" | "overdue" | "complete";
  sessionId: string | null;
  submittedAt: string | null;
  coverage: {
    required: number;
    observed: number;
    excluded: number;
    complete: boolean;
  } | null;
  /** Original submitted coverage, unaffected by later catalogue/tolerance edits. */
  complete: boolean;
  /** The saved physical day still contains this instant and has the same date. */
  physicalDayMatches: boolean;
  configurationChanged: boolean;
  blocked: boolean;
  override: OpeningOverrideDTO | null;
};

/** Internal neutral projection for an already authorized same-transaction
 * context. It never reads comparisons, quantities, override reasons or review. */
export async function readCountOpeningReminder(
  tx: Tx,
  ctx: OperationalContext,
  instant = new Date(),
): Promise<CountOpeningReminderDTO | null> {
  if (
    ctx.role === "staff" ||
    ctx.accountKind !== "personal" ||
    !(await countPolicyAvailable(tx))
  )
    return null;
  const schedule = deriveCountSchedule(
    await readCountSettings(tx, ctx),
    instant,
  );
  if (!schedule.required) return null;
  const [session] = await tx
    .select({
      id: sessions.id,
      status: sessions.status,
      assignedTo: sessions.assignedTo,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.branchId, ctx.branchId),
        eq(sessions.kind, "opening"),
        eq(sessions.openingDate, schedule.openingDate!),
      ),
    );
  if (session && ctx.role !== "admin" && session.assignedTo !== ctx.actorId)
    return null;
  return {
    openingDate: schedule.openingDate!,
    sessionId: session?.id ?? null,
    status:
      session?.status === "submitted"
        ? "submitted"
        : session?.status === "cancelled"
          ? "cancelled"
          : "pending",
    href: session
      ? `/operations/inventory-control?sessionId=${session.id}`
      : "/operations/inventory-control",
  };
}

export async function getCountOpeningReminder(
  db: AppDb,
  actor: Actor,
): Promise<CountOpeningReminderDTO | null> {
  return db.transaction(
    async (tx) => {
      const ctx = await requireCountContext(tx, actor);
      await lockCountSettings(tx, ctx.branchId);
      Object.assign(ctx, await requireCountContext(tx, actor));
      return readCountOpeningReminder(tx, ctx);
    },
    { isolationLevel: "read committed" },
  );
}
/** Caller already retains current authority and the branch policy lock. */
async function readOpeningStatus(
  tx: Tx,
  ctx: OperationalContext,
  instant: Date,
): Promise<CountOpeningStatusDTO> {
  const policy = (await countPolicyAvailable(tx))
    ? await readCountSettings(tx, ctx)
    : null;
  const schedule = deriveCountSchedule(policy, instant);
  const base: CountOpeningStatusDTO = {
    branchId: ctx.branchId,
    settingsRevision: policy?.revision ?? 0,
    mode: schedule.mode,
    timeZone: policy?.timeZone ?? ctx.timeZone,
    openingDate: schedule.openingDate,
    scheduleState: schedule.state,
    opensAt: schedule.opensAt,
    deadlineAt: schedule.deadlineAt,
    endsAt: schedule.endsAt,
    state: "not_required",
    sessionId: null,
    submittedAt: null,
    coverage: null,
    complete: false,
    physicalDayMatches: false,
    configurationChanged: false,
    blocked: false,
    override: null,
  };
  if (!policy || !schedule.required) return base;
  const [session] = await tx
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.branchId, ctx.branchId),
        eq(sessions.openingDate, schedule.openingDate!),
        eq(sessions.kind, "opening"),
      ),
    )
    .orderBy(asc(sessions.id))
    .for("share");
  let coverage: CountOpeningStatusDTO["coverage"] = null;
  let physicalDayMatches = false;
  if (session?.status === "submitted") {
    // Never compare to today's catalogue. Submitted entries/measurements are
    // immutable and are the evidence for that opening's original manifest.
    const rows = await tx
      .select({
        id: entries.id,
        required: entries.required,
        observationId: observations.id,
      })
      .from(entries)
      .leftJoin(
        observations,
        and(
          eq(observations.entryId, entries.id),
          eq(observations.branchId, ctx.branchId),
          eq(observations.sessionId, session.id),
          eq(observations.kind, "measurement"),
          eq(observations.manifestRevision, session.manifestRevision),
        ),
      )
      .where(
        and(
          eq(entries.sessionId, session.id),
          eq(entries.branchId, ctx.branchId),
          eq(entries.manifestRevision, session.manifestRevision),
        ),
      );
    coverage = {
      required: rows.filter((row) => row.required).length,
      observed: rows.filter((row) => row.observationId).length,
      excluded: rows.filter((row) => !row.required && !row.observationId)
        .length,
      complete:
        rows.length > 0 && rows.every((row) => row.observationId !== null),
    };
    // Changing timezone/boundary cannot move an old physical observation into
    // another day or extend its original day. The exception path remains explicit.
    const originalDay = deriveCountSchedule(session.policySnapshot, instant);
    physicalDayMatches =
      originalDay.required && originalDay.openingDate === session.openingDate;
  }
  // The latest grant replaces prior grants for this exact policy/day. A policy
  // revision invalidates it, and expiry is exclusive; no edit silently widens it.
  const [grant] = await tx
    .select()
    .from(events)
    .where(
      and(
        eq(events.branchId, ctx.branchId),
        eq(events.kind, "opening_override"),
        eq(events.settingsRevision, policy.revision),
        sql`${events.data}->>'openingDate' = ${schedule.openingDate}`,
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1);
  let override: OpeningOverrideDTO | null = null;
  if (grant) {
    const from = grant.data.validFrom,
      until = grant.data.validUntil;
    if (
      typeof from === "string" &&
      typeof until === "string" &&
      Date.parse(from) <= instant.getTime() &&
      instant.getTime() < Date.parse(until) &&
      Date.parse(until) <= Date.parse(schedule.endsAt!)
    )
      override = {
        overrideId: grant.id,
        branchId: ctx.branchId,
        settingsRevision: policy.revision,
        openingDate: schedule.openingDate!,
        validFrom: from,
        validUntil: until,
        authorizedBy: grant.actorId,
        reason: grant.reason,
      };
  }
  const complete = coverage?.complete ?? false;
  const satisfied = complete && physicalDayMatches;
  return {
    ...base,
    sessionId: session?.id ?? null,
    submittedAt: session?.submittedAt?.toISOString() ?? null,
    coverage,
    complete,
    physicalDayMatches,
    configurationChanged:
      !!session && session.settingsRevision !== policy.revision,
    state: satisfied
      ? "complete"
      : schedule.state === "overdue"
        ? "overdue"
        : "pending",
    blocked: policy.mode === "required" && !satisfied && !override,
    override,
  };
}

/** Internal operational guard. It accepts legitimate sales/cash staff, and
 * returns no declaration, discrepancy, review, tolerance or cost data. Call it
 * after a successful replay check, before document/item/stock locks. */
export async function assertDailyInventoryGate(
  tx: Tx,
  ctx: OperationalContext,
  options: {
    instant: Date;
    operationKind: "sale-create" | "sale-order" | "cash-open";
  },
): Promise<void> {
  await lockCountSettings(tx, ctx.branchId);
  Object.assign(
    ctx,
    await requireOperationalContext(
      tx,
      {
        id: ctx.actorId,
        role: ctx.role,
        branchId: ctx.branchId,
        accountKind: ctx.accountKind,
        sessionId: ctx.sessionId,
      },
      ctx.branchId,
    ),
  );
  // A wait cannot backdate a new operation into a previous physical opening.
  const instant = new Date(Math.max(options.instant.getTime(), Date.now()));
  if ((await readOpeningStatus(tx, ctx, instant)).blocked)
    throw new AppError(
      "COUNT_OPENING_REQUIRED",
      "Completá y enviá el Control de Inventario Diario para iniciar nuevas operaciones, o solicitá una excepción a Administración.",
      409,
    );
}

export async function getCountOpeningStatus(
  db: AppDb,
  actor: Actor,
  instant?: Date,
): Promise<CountOpeningStatusDTO> {
  return db.transaction(
    async (tx) => {
      const ctx = await requireCountAdministrator(tx, actor);
      await lockCountSettings(tx, ctx.branchId);
      Object.assign(ctx, await requireCountAdministrator(tx, actor));
      return readOpeningStatus(tx, ctx, instant ?? new Date());
    },
    { isolationLevel: "read committed" },
  );
}

const overrideSchema = z
  .object({
    requestId: z.uuid(),
    expectedSettingsRevision: z.number().int().nonnegative(),
    openingDate: z.iso.date(),
    validUntil: z.iso.datetime({ offset: true }),
    reason: z.string().trim().min(3).max(2000),
  })
  .strict();

export async function authorizeOpeningOverride(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = overrideSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-override",
    input,
    async (tx, ctx, operationId): Promise<OpeningOverrideResult> => {
      await lockCountSettings(tx, ctx.branchId);
      Object.assign(ctx, await requireCountAdministrator(tx, actor));
      if (!(await countPolicyAvailable(tx)))
        throw new AppError(
          "COUNT_UNAVAILABLE",
          "El Control de Inventario Diario todavía no está disponible.",
          503,
        );
      const policy = await readCountSettings(tx, ctx),
        now = new Date();
      const schedule = deriveCountSchedule(policy, now);
      if (policy.revision !== input.expectedSettingsRevision)
        throw new AppError(
          "COUNT_SETTINGS_CHANGED",
          "La configuración cambió. Actualizá antes de autorizar la excepción.",
          409,
        );
      if (
        policy.mode !== "required" ||
        !schedule.required ||
        schedule.openingDate !== input.openingDate
      )
        throw new AppError(
          "COUNT_OPENING_CHANGED",
          "La excepción debe corresponder a la apertura obligatoria vigente.",
          409,
        );
      const until = new Date(input.validUntil);
      if (
        until.getTime() <= now.getTime() ||
        until.getTime() > Date.parse(schedule.endsAt!)
      )
        throw new AppError(
          "COUNT_OVERRIDE_INVALID",
          "La excepción debe vencer dentro de esta jornada y después del momento actual.",
          400,
        );
      const result: OpeningOverrideResult = {
        overrideId: randomUUID(),
        branchId: ctx.branchId,
        settingsRevision: policy.revision,
        openingDate: input.openingDate,
        validFrom: now.toISOString(),
        validUntil: until.toISOString(),
      };
      await tx.insert(events).values({
        id: result.overrideId,
        branchId: ctx.branchId,
        settingsRevision: policy.revision,
        operationId,
        kind: "opening_override",
        actorId: ctx.actorId,
        reason: input.reason,
        data: {
          openingDate: result.openingDate,
          validFrom: result.validFrom,
          validUntil: result.validUntil,
          timeZone: policy.timeZone,
          dayBoundary: policy.dayBoundary,
        },
        createdAt: now,
      });
      return result;
    },
    { isolationLevel: "read committed" },
  );
}
