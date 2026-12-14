import "server-only";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import { operationalUsers, user } from "@/db/auth-schema";
import { branchMemberships, locations } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { nameOrderKeySql } from "@/db/name-order";
import { requireOperationalContext } from "@/modules/branches/context";
import { requireCountAdministrator } from "./access";
import { countPolicyAvailable, lockCountSettings } from "./policy-state";
import { readCountStockPresence } from "./settings";

export type CountOptionsDTO = {
  branchId: string;
  items: {
    id: string;
    code: string;
    name: string;
    baseUnit: string;
    archived: boolean;
  }[];
  locations: { id: string; name: string; archived: boolean }[];
  assignees: { id: string; name: string }[];
  actors: { id: string; name: string }[];
};

/** Admin forms need complete catalogue choices and names, not user-management
 * records. Historical identity is intentionally distinct from eligibility. */
export async function getCountOptions(
  db: AppDb,
  actor: Actor,
): Promise<CountOptionsDTO> {
  return db.transaction(
    async (tx) => {
      const ctx = await requireCountAdministrator(tx, actor);
      await lockCountSettings(tx, ctx.branchId);
      if (!(await countPolicyAvailable(tx)))
        throw new AppError(
          "COUNT_UNAVAILABLE",
          "El Control de Inventario Diario todavía no está disponible.",
          503,
        );
      const presence = await readCountStockPresence(tx, ctx.branchId);
      const itemIds = [...new Set(presence.map((row) => row.itemId))];
      const locationIds = [...new Set(presence.map((row) => row.locationId))];
      const itemOptions = await tx
        .select({
          id: items.id,
          code: items.code,
          name: items.name,
          baseUnit: items.baseUnit,
          archived: sql<boolean>`${items.archivedAt} is not null`,
        })
        .from(items)
        .where(
          or(
            isNull(items.archivedAt),
            itemIds.length ? inArray(items.id, itemIds) : undefined,
          ),
        )
        .orderBy(nameOrderKeySql(items.name), asc(items.id));
      const locationOptions = await tx
        .select({
          id: locations.id,
          name: locations.name,
          archived: sql<boolean>`${locations.archivedAt} is not null`,
        })
        .from(locations)
        .where(
          and(
            eq(locations.branchId, ctx.branchId),
            or(
              isNull(locations.archivedAt),
              locationIds.length
                ? inArray(locations.id, locationIds)
                : undefined,
            ),
          ),
        )
        .orderBy(nameOrderKeySql(locations.name), asc(locations.id));
      const candidates = await tx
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
            or(eq(branchMemberships.role, "manager"), eq(user.id, ctx.actorId)),
          ),
        )
        .orderBy(nameOrderKeySql(user.name), asc(user.id));
      const assignees: CountOptionsDTO["assignees"] = [];
      for (const candidate of candidates) {
        try {
          // Reuse current branch/account/invitation/password/store authorization.
          // This is an eligibility hint; assignment rechecks its complete sorted
          // identity set transactionally. Do not retain new account locks after
          // the administrator/policy locks of this read.
          const target = await requireOperationalContext(
            tx,
            {
              id: candidate.id,
              role: "manager",
              branchId: ctx.branchId,
            },
            ctx.branchId,
            { lockBranch: false },
          );
          if (
            target.accountKind === "personal" &&
            (target.role === "manager" ||
              (target.role === "admin" && target.actorId === ctx.actorId))
          )
            assignees.push(candidate);
        } catch (error) {
          if (!(error instanceof AppError) || error.status !== 403) throw error;
        }
      }
      const actors = await tx
        .select({ id: user.id, name: user.name })
        .from(user)
        .where(
          sql`${user.id} in (
      select assigned_to from inventory_count_sessions where branch_id=${ctx.branchId}::uuid
      union select created_by from inventory_count_sessions where branch_id=${ctx.branchId}::uuid
      union select submitted_by from inventory_count_sessions where branch_id=${ctx.branchId}::uuid
      union select cancelled_by from inventory_count_sessions where branch_id=${ctx.branchId}::uuid
      union select measured_by from inventory_count_entries where branch_id=${ctx.branchId}::uuid
      union select measured_by from inventory_count_observations where branch_id=${ctx.branchId}::uuid
      union select recorded_by from inventory_count_observations where branch_id=${ctx.branchId}::uuid
      union select actor_id from inventory_count_review_events where branch_id=${ctx.branchId}::uuid
      union select assignment_from from inventory_count_review_events where branch_id=${ctx.branchId}::uuid
      union select assignment_to from inventory_count_review_events where branch_id=${ctx.branchId}::uuid
    )`,
        )
        .orderBy(nameOrderKeySql(user.name), asc(user.id));
      return {
        branchId: ctx.branchId,
        items: itemOptions,
        locations: locationOptions,
        assignees,
        actors,
      };
    },
    { isolationLevel: "read committed" },
  );
}
