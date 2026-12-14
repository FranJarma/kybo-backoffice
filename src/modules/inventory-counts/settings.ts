import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { locations } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import {
  inventoryCountBranchSettings as settings,
  inventoryCountSettingsVersions as versions,
  inventoryCountScope as scope,
  inventoryCountReviewEvents as events,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import type { OperationalContext } from "@/modules/operations/types";
import { executeCommand } from "@/modules/operations/command";
import { requireCountAdministrator } from "./access";
import { readCountCutoffProtocol } from "./cutoff-protocol";
import { countSettingsSchema } from "./validation";
import type { CountSettings } from "./types";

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
export async function getCountSettings(
  db: AppDb,
  actor: Actor,
): Promise<CountSettings> {
  return db.transaction(
    async (tx) =>
      readCountSettings(tx, await requireCountAdministrator(tx, actor)),
    { isolationLevel: "read committed" },
  );
}
/** Presence, never expected quantities. Both projections participate so an
 * inconsistency cannot hide unresolved physical stock from the manifest. */
export async function readCountStockPresence(
  db: AppDb | Tx,
  branchId: string,
): Promise<{ itemId: string; locationId: string }[]> {
  const result = await db.execute(sql`
    select distinct p.item_id as "itemId",p.location_id as "locationId" from (
      select item_id,location_id from location_stock_balances where branch_id=${branchId} and (quantity>0 or reserved>0)
      union
      select l.item_id,b.location_id from lot_location_balances b join inventory_lots l on l.id=b.lot_id
      where b.branch_id=${branchId} and (b.quantity>0 or b.reserved>0)
    ) p order by p.item_id,p.location_id
  `);
  return result.rows as { itemId: string; locationId: string }[];
}
export async function saveCountSettings(db: AppDb, actor: Actor, raw: unknown) {
  const input = countSettingsSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-settings",
    input,
    async (tx, ctx, operationId) => {
      await lockCountSettings(tx, ctx.branchId);
      const previous = await readCountSettings(tx, ctx);
      if (previous.revision !== input.expectedSettingsRevision)
        throw new AppError(
          "COUNT_SETTINGS_CHANGED",
          "La configuración cambió. Actualizá antes de guardar.",
          409,
        );
      // An enabled branch must be physically countable. Catalogue gaps remain
      // private readiness warnings; an unsafe ledger frontier is structural.
      // Disabling is always available, including when the protocol is unsafe.
      if (
        input.mode !== "disabled" &&
        !(await readCountCutoffProtocol(tx)).safe
      )
        throw new AppError(
          "COUNT_CUTOFF_UNSAFE",
          "Administración debe verificar el protocolo de inventario antes de habilitar el control.",
          409,
        );
      const locationIds = [
        ...new Set([
          ...input.locationIds,
          ...input.exclusions.flatMap((e) =>
            e.locationId ? [e.locationId] : [],
          ),
        ]),
      ].sort();
      const selectedLocations = locationIds.length
        ? await tx
            .select({ id: locations.id, archivedAt: locations.archivedAt })
            .from(locations)
            .where(
              and(
                eq(locations.branchId, ctx.branchId),
                inArray(locations.id, locationIds),
              ),
            )
            .orderBy(asc(locations.id))
            .for("share")
        : [];
      if (
        selectedLocations.length !== locationIds.length ||
        selectedLocations.some(
          (l) => input.locationIds.includes(l.id) && l.archivedAt,
        )
      )
        throw new AppError(
          "COUNT_LOCATION_INVALID",
          "Elegí ubicaciones activas de esta sucursal.",
          400,
        );
      const excludedIds = [
        ...new Set([
          ...input.exclusions.map((e) => e.itemId),
          ...input.itemTolerances.map((t) => t.itemId),
        ]),
      ];
      if (excludedIds.length) {
        const selectedItems = await tx
          .select({ id: items.id })
          .from(items)
          .where(inArray(items.id, excludedIds));
        if (selectedItems.length !== excludedIds.length)
          throw new AppError(
            "COUNT_SCOPE_INVALID",
            "Revisá los artículos de las exclusiones.",
            400,
          );
      }
      const presence = await readCountStockPresence(tx, ctx.branchId);
      const removedLocations = previous.locationIds.filter(
        (id) => !input.locationIds.includes(id),
      );
      if (
        presence.some(
          (p) =>
            removedLocations.includes(p.locationId) ||
            input.exclusions.some(
              (e) =>
                e.itemId === p.itemId &&
                (e.locationId === null || e.locationId === p.locationId),
            ),
        )
      )
        throw new AppError(
          "COUNT_SCOPE_HAS_STOCK",
          "Resolvé el saldo físico antes de excluir ese artículo o ubicación del control.",
          409,
        );
      const revision = previous.revision + 1;
      const policy: CountSettings = {
        branchId: ctx.branchId,
        revision,
        mode: input.mode,
        timeZone: input.timeZone,
        effectiveFrom: input.effectiveFrom,
        effectiveThrough: input.effectiveThrough,
        openingWeekdays: [...input.openingWeekdays].sort(),
        openingTime: input.openingTime,
        deadlineTime: input.deadlineTime,
        dayBoundary: input.dayBoundary,
        policyVersion: input.policyVersion,
        locationIds: [...input.locationIds].sort(),
        exclusions: [...input.exclusions].sort(
          (a, b) =>
            a.itemId.localeCompare(b.itemId) ||
            (a.locationId ?? "").localeCompare(b.locationId ?? ""),
        ),
        itemTolerances: [...input.itemTolerances].sort((a, b) =>
          a.itemId.localeCompare(b.itemId),
        ),
      };
      await tx.insert(versions).values({
        branchId: ctx.branchId,
        revision,
        policy,
        createdBy: ctx.actorId,
      });
      const scopeRows: (typeof scope.$inferInsert)[] = [
        ...policy.locationIds.map((locationId) => ({
          branchId: ctx.branchId,
          settingsRevision: revision,
          kind: "location" as const,
          locationId,
          createdBy: ctx.actorId,
        })),
        ...policy.exclusions.map((e) => ({
          branchId: ctx.branchId,
          settingsRevision: revision,
          kind: "exclusion" as const,
          ...e,
          createdBy: ctx.actorId,
        })),
      ];
      for (let offset = 0; offset < scopeRows.length; offset += 200)
        await tx.insert(scope).values(scopeRows.slice(offset, offset + 200));
      const {
        locationIds: _locations,
        exclusions: _exclusions,
        ...stored
      } = policy;
      await tx
        .insert(settings)
        .values({ ...stored, updatedBy: ctx.actorId })
        .onConflictDoUpdate({
          target: settings.branchId,
          set: { ...stored, updatedBy: ctx.actorId, updatedAt: new Date() },
        });
      await tx.insert(events).values({
        branchId: ctx.branchId,
        settingsRevision: revision,
        operationId,
        kind: "settings_saved",
        actorId: ctx.actorId,
        reason: input.reason,
        data: { previousRevision: previous.revision, revision },
      });
      return { branchId: ctx.branchId, revision, mode: policy.mode };
    },
    { isolationLevel: "read committed" },
  );
}
