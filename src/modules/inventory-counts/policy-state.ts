/** Internal policy/locking state. No client imports or public DTO boundary. */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { operationalUsers } from "@/db/auth-schema";
import { branchMemberships } from "@/db/branch-schema";
import {
  inventoryCountBranchSettings as settings,
  inventoryCountSettingsVersions as versions,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import type { OperationalContext } from "@/modules/operations/types";
import type { CountSettings } from "./types";

/** One bounded presence query: entirely absent is the legacy installation;
 * a partial extension is unavailable, never an implicit disabled policy. */
export async function countPolicyAvailable(tx: Tx): Promise<boolean> {
  const result = await tx.execute(sql`
    select
      to_regclass('public.inventory_count_branch_settings') is not null as settings,
      to_regclass('public.inventory_count_settings_versions') is not null as versions,
      to_regclass('public.inventory_count_sessions') is not null as sessions,
      to_regclass('public.inventory_count_entries') is not null as entries,
      to_regclass('public.inventory_count_observations') is not null as observations,
      to_regclass('public.inventory_count_review_events') is not null as events,
      exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind in ('r','p','v','m')
        and left(c.relname,length('inventory_count_'))='inventory_count_') as present
  `);
  const row = result.rows[0];
  if (!row?.present) return false;
  if (
    ![
      row.settings,
      row.versions,
      row.sessions,
      row.entries,
      row.observations,
      row.events,
    ].every(Boolean)
  )
    throw new AppError(
      "COUNT_UNAVAILABLE",
      "El Control de Inventario Diario no está disponible. Administración debe revisar su instalación antes de iniciar nuevas operaciones.",
      503,
    );
  return true;
}

/** Sales and cash also admit legitimate staff. Retain authority before the
 * policy/cash/session locks; callers resolve the live context after this wait. */
export async function lockOpeningAuthority(
  tx: Tx,
  actor: Actor,
): Promise<void> {
  await tx
    .select({ id: operationalUsers.userId })
    .from(operationalUsers)
    .where(eq(operationalUsers.userId, actor.id))
    .for("share");
  if (actor.branchId)
    await tx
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
}

/** Serializes first-time settings/session creation without upgrading the shared
 * branch authorization lock. All foundation scope writers take this first. */
export async function lockCountSettings(
  tx: Tx,
  branchId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`inventory-count-settings:${branchId}`},0))`,
  );
}
/** Internal read; callers supply an authorized current operational context. */
export async function readCountSettings(
  db: AppDb | Tx,
  ctx: Pick<OperationalContext, "branchId" | "timeZone">,
): Promise<CountSettings> {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.branchId, ctx.branchId));
  if (!row)
    return {
      branchId: ctx.branchId,
      revision: 0,
      mode: "disabled",
      timeZone: ctx.timeZone,
      effectiveFrom: null,
      effectiveThrough: null,
      openingWeekdays: [],
      openingTime: null,
      deadlineTime: null,
      dayBoundary: null,
      policyVersion: 1,
      locationIds: [],
      exclusions: [],
      itemTolerances: [],
    };
  const [version] = await db
    .select({ policy: versions.policy })
    .from(versions)
    .where(
      and(
        eq(versions.branchId, ctx.branchId),
        eq(versions.revision, row.revision),
      ),
    );
  if (!version)
    throw new AppError(
      "COUNT_SETTINGS_INVALID",
      "Administración debe revisar la configuración del control.",
      409,
    );
  return {
    branchId: row.branchId,
    revision: row.revision,
    mode: row.mode,
    timeZone: row.timeZone,
    effectiveFrom: row.effectiveFrom,
    effectiveThrough: row.effectiveThrough,
    openingWeekdays: row.openingWeekdays,
    openingTime: row.openingTime,
    deadlineTime: row.deadlineTime,
    dayBoundary: row.dayBoundary,
    policyVersion: row.policyVersion,
    locationIds: version.policy.locationIds,
    exclusions: version.policy.exclusions,
    itemTolerances: row.itemTolerances,
  };
}
