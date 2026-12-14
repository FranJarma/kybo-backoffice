import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { items } from "@/db/item-schema";
import { locations } from "@/db/branch-schema";
import { purchasePresentations } from "@/db/business-schema";
import {
  inventoryCountEntries as entries,
  inventoryCountSessions as sessions,
  inventoryCountManifests as manifests,
  inventoryCountReviewEvents as events,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { executeCommand } from "@/modules/operations/command";
import type { OperationalContext } from "@/modules/operations/types";
import { assertCountSessionOwner, countSessionSummary } from "./access";
import {
  lockCountSettings,
  readCountSettings,
  readCountStockPresence,
} from "./settings";
import { deriveCountSchedule } from "./schedule";
import {
  assignCountSessionSchema,
  ensureOpeningSessionSchema,
  refreshCountScopeSchema,
} from "./validation";
import type {
  CountBaseUnit,
  CountConversion,
  CountManifestRow,
  CountScopeIssue,
  CountScopeRow,
  CountSettings,
} from "./types";

const key = (row: { itemId: string; locationId: string }) =>
  `${row.itemId}/${row.locationId}`;
const pageSize = 250;

/** Complete keyset pagination; there is intentionally no stockByBranch/100-row
 * dependency. The manifest reads item metadata only, never default quantities. */
async function readCatalog(db: AppDb | Tx) {
  const columns = {
    id: items.id,
    code: items.code,
    name: items.name,
    class: items.class,
    baseUnit: items.baseUnit,
    stockTracked: items.stockTracked,
    revision: items.revision,
    archivedAt: items.archivedAt,
  };
  type Item = {
    id: string;
    code: string;
    name: string;
    class: string;
    baseUnit: string;
    stockTracked: boolean;
    revision: number;
    archivedAt: Date | null;
  };
  const result: Item[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await db
      .select(columns)
      .from(items)
      .where(cursor ? gt(items.id, cursor) : undefined)
      .orderBy(asc(items.id))
      .limit(pageSize);
    result.push(...page);
    if (page.length < pageSize) return result;
    cursor = page[page.length - 1].id;
  }
}
function entryScope(row: typeof entries.$inferSelect): CountScopeRow {
  return {
    itemId: row.itemId,
    locationId: row.locationId,
    itemCode: row.itemCode,
    itemName: row.itemName,
    itemClass: row.itemClass,
    itemRevision: row.itemRevision,
    locationName: row.locationName,
    locationRevision: row.locationRevision,
    baseUnit: row.baseUnit,
    stockTracked: row.stockTracked,
    conversions: row.conversions,
    required: row.required,
    exclusionReason: row.exclusionReason,
    configurationIssues: row.configurationIssues,
  };
}
function compareScope(a: CountScopeRow, b: CountScopeRow) {
  return (
    a.itemName.localeCompare(b.itemName, "es", { sensitivity: "base" }) ||
    a.locationName.localeCompare(b.locationName, "es", {
      sensitivity: "base",
    }) ||
    a.itemId.localeCompare(b.itemId) ||
    a.locationId.localeCompare(b.locationId)
  );
}
/** Internal administrator-sensitive metadata. Capture must use its own DTO. */
export async function readCountScope(
  db: AppDb | Tx,
  settings: CountSettings,
  retained: (typeof entries.$inferSelect)[] = [],
): Promise<{ rows: CountScopeRow[]; fingerprint: string }> {
  const catalog = await readCatalog(db);
  const branchLocations = await db
    .select({
      id: locations.id,
      name: locations.name,
      revision: locations.revision,
      archivedAt: locations.archivedAt,
    })
    .from(locations)
    .where(eq(locations.branchId, settings.branchId))
    .orderBy(asc(locations.id));
  const presentations = await db
    .select({
      id: purchasePresentations.id,
      itemId: purchasePresentations.itemId,
      name: purchasePresentations.name,
      baseQuantity: purchasePresentations.baseQuantity,
      revision: purchasePresentations.revision,
    })
    .from(purchasePresentations)
    .where(isNull(purchasePresentations.archivedAt))
    .orderBy(asc(purchasePresentations.id));
  const presence = new Set(
    (await readCountStockPresence(db, settings.branchId)).map(key),
  );
  const retainedKeys = new Set(retained.map(key));
  const configured = new Set(settings.locationIds);
  const rows: CountScopeRow[] = [];
  for (const item of catalog) {
    const baseUnit = item.baseUnit as CountBaseUnit;
    const conversions: CountConversion[] = [
      {
        kind: "base",
        unit: baseUnit,
        label: baseUnit,
        factor: "1.000000",
        revision: 1,
      },
    ];
    if (baseUnit === "g" || baseUnit === "ml")
      conversions.push({
        kind: "metric",
        unit: baseUnit === "g" ? "kg" : "l",
        label: baseUnit === "g" ? "kg" : "l",
        factor: "1000.000000",
        revision: 1,
      });
    for (const p of presentations.filter((p) => p.itemId === item.id))
      conversions.push({
        kind: "presentation",
        unit: `presentation:${p.id}`,
        label: p.name,
        factor: p.baseQuantity,
        revision: p.revision,
        presentationId: p.id,
      });
    for (const location of branchLocations) {
      const pair = { itemId: item.id, locationId: location.id },
        pairKey = key(pair);
      const hasStock = presence.has(pairKey);
      const applicable =
        !item.archivedAt && !location.archivedAt && configured.has(location.id);
      const retainedRow = retainedKeys.has(pairKey);
      if (!applicable && !hasStock && !retainedRow) continue;
      const exclusion =
        settings.exclusions.find(
          (e) => e.itemId === item.id && e.locationId === location.id,
        ) ??
        settings.exclusions.find(
          (e) => e.itemId === item.id && e.locationId === null,
        );
      const configurationIssues: CountScopeIssue[] = [];
      if (hasStock && item.archivedAt)
        configurationIssues.push("archived_item_with_stock");
      if (hasStock && location.archivedAt)
        configurationIssues.push("archived_location_with_stock");
      if (hasStock && !configured.has(location.id))
        configurationIssues.push("unconfigured_location_with_stock");
      if (hasStock && exclusion)
        configurationIssues.push("excluded_item_with_stock");
      if (!applicable && !hasStock && retainedRow)
        configurationIssues.push("retained_draft_row");
      if (!item.stockTracked) configurationIssues.push("stock_not_tracked");
      // A catalogue/archive change cannot silently remove an existing row. Only
      // an explicit administrative exclusion may make a zero-stock row optional.
      rows.push({
        ...pair,
        itemCode: item.code,
        itemName: item.name,
        itemClass: item.class,
        itemRevision: item.revision,
        locationName: location.name,
        locationRevision: location.revision,
        baseUnit,
        stockTracked: item.stockTracked,
        conversions,
        required: !exclusion || hasStock,
        exclusionReason: exclusion?.reason ?? null,
        configurationIssues,
      });
    }
  }
  rows.sort(compareScope);
  return {
    rows,
    fingerprint: createHash("sha256")
      .update(JSON.stringify({ settingsRevision: settings.revision, rows }))
      .digest("hex"),
  };
}
async function loadSession(tx: Tx, ctx: OperationalContext, sessionId: string) {
  const [session] = await tx
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.branchId, ctx.branchId)))
    .for("update");
  if (!session)
    throw new AppError(
      "NOT_FOUND",
      "El control no está disponible en esta sucursal.",
      404,
    );
  assertCountSessionOwner(ctx, session);
  return session;
}
/** Called with the settings lock, then the session lock, in READ COMMITTED. */
async function materializeCountScope(
  tx: Tx,
  ctx: OperationalContext,
  session: typeof sessions.$inferSelect,
  settings: CountSettings,
  operationId: string,
) {
  if (session.status !== "draft") return session;
  const previousEntries = await tx
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.sessionId, session.id),
        eq(entries.branchId, ctx.branchId),
      ),
    )
    .orderBy(asc(entries.id));
  const currentScope = await readCountScope(tx, settings, previousEntries);
  if (!currentScope.rows.length)
    throw new AppError(
      "COUNT_SCOPE_EMPTY",
      "Administración debe confirmar los insumos y ubicaciones del control.",
      409,
    );
  const [previous] = await tx
    .select()
    .from(manifests)
    .where(
      and(
        eq(manifests.sessionId, session.id),
        eq(manifests.branchId, ctx.branchId),
        eq(manifests.revision, session.manifestRevision),
      ),
    );
  if (previous?.fingerprint === currentScope.fingerprint) return session;
  const manifestRevision = previous
    ? session.manifestRevision + 1
    : session.manifestRevision;
  const oldByKey = new Map(previousEntries.map((row) => [key(row), row]));
  const rows: CountManifestRow[] = currentScope.rows.map((row) => {
    const old = oldByKey.get(key(row));
    const changed =
      old && JSON.stringify(entryScope(old)) !== JSON.stringify(row);
    return {
      ...row,
      entryId: old?.id ?? randomUUID(),
      entryRevision: old ? old.revision + (changed ? 1 : 0) : 1,
    };
  });
  await tx
    .insert(manifests)
    .values({
      sessionId: session.id,
      branchId: ctx.branchId,
      revision: manifestRevision,
      settingsRevision: settings.revision,
      fingerprint: currentScope.fingerprint,
      rows,
      createdBy: ctx.actorId,
    });
  const added: (typeof entries.$inferInsert)[] = [];
  for (const { entryId, entryRevision, ...row } of rows) {
    const old = oldByKey.get(key(row));
    if (old) {
      // Preserve typed input and its measuring author, even when a changed scope
      // invalidates the token. Unaffected rows retain their exact row revision.
      await tx
        .update(entries)
        .set({
          ...row,
          revision: entryRevision,
          manifestRevision,
          ...(old.revision !== entryRevision
            ? { currentSnapshotId: null }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(eq(entries.id, entryId), eq(entries.branchId, ctx.branchId)),
        );
    } else
      added.push({
        ...row,
        id: entryId,
        sessionId: session.id,
        branchId: ctx.branchId,
        revision: entryRevision,
        manifestRevision,
      });
  }
  for (let offset = 0; offset < added.length; offset += 200)
    await tx.insert(entries).values(added.slice(offset, offset + 200));
  const [saved] = await tx
    .update(sessions)
    .set({
      manifestRevision,
      settingsRevision: settings.revision,
      policySnapshot: settings,
      revision: session.revision + (previous ? 1 : 0),
      updatedAt: new Date(),
    })
    .where(
      and(eq(sessions.id, session.id), eq(sessions.branchId, ctx.branchId)),
    )
    .returning();
  if (previous)
    await tx
      .insert(events)
      .values({
        branchId: ctx.branchId,
        sessionId: session.id,
        settingsRevision: settings.revision,
        sessionRevision: saved.revision,
        operationId,
        kind: "scope_revised",
        actorId: ctx.actorId,
        reason: "Actualización del alcance del control",
        data: { previousManifestRevision: previous.revision, manifestRevision },
      });
  return saved;
}

export async function ensureOpeningSession(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = ensureOpeningSessionSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-opening",
    input,
    async (tx, ctx, operationId) => {
      await lockCountSettings(tx, ctx.branchId);
      const settings = await readCountSettings(tx, ctx);
      if (settings.revision !== input.expectedSettingsRevision)
        throw new AppError(
          "COUNT_SETTINGS_CHANGED",
          "La configuración cambió. Actualizá el control antes de comenzar.",
          409,
        );
      const schedule = deriveCountSchedule(settings, new Date());
      if (!schedule.required || !schedule.openingDate)
        throw new AppError(
          schedule.state === "disabled" ? "COUNT_DISABLED" : "COUNT_DAY_CLOSED",
          "No hay un control de apertura habilitado para esta jornada.",
          409,
        );
      const [existing] = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.branchId, ctx.branchId),
            eq(sessions.openingDate, schedule.openingDate),
            eq(sessions.kind, "opening"),
          ),
        )
        .for("update");
      if (existing) {
        assertCountSessionOwner(ctx, existing);
        return countSessionSummary(
          await materializeCountScope(tx, ctx, existing, settings, operationId),
        );
      }
      const [created] = await tx
        .insert(sessions)
        .values({
          branchId: ctx.branchId,
          openingDate: schedule.openingDate,
          kind: "opening",
          settingsRevision: settings.revision,
          policySnapshot: settings,
          assignedTo: ctx.actorId,
          createdBy: ctx.actorId,
        })
        .returning();
      const saved = await materializeCountScope(
        tx,
        ctx,
        created,
        settings,
        operationId,
      );
      await tx
        .insert(events)
        .values({
          branchId: ctx.branchId,
          sessionId: saved.id,
          settingsRevision: settings.revision,
          sessionRevision: saved.revision,
          operationId,
          kind: "session_created",
          actorId: ctx.actorId,
          assignmentTo: ctx.actorId,
          reason: "Asignación inicial de apertura",
          data: { manifestRevision: saved.manifestRevision },
        });
      return countSessionSummary(saved);
    },
    { isolationLevel: "read committed" },
  );
}
export async function refreshCountScope(db: AppDb, actor: Actor, raw: unknown) {
  const input = refreshCountScopeSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-scope",
    input,
    async (tx, ctx, operationId) => {
      await lockCountSettings(tx, ctx.branchId);
      const session = await loadSession(tx, ctx, input.sessionId);
      if (session.status !== "draft") return countSessionSummary(session);
      if (
        session.revision !== input.expectedRevision ||
        session.manifestRevision !== input.expectedManifestRevision
      )
        throw new AppError(
          "COUNT_SCOPE_CHANGED",
          "El control cambió. Actualizá su lista antes de continuar.",
          409,
        );
      return countSessionSummary(
        await materializeCountScope(
          tx,
          ctx,
          session,
          await readCountSettings(tx, ctx),
          operationId,
        ),
      );
    },
    { isolationLevel: "read committed" },
  );
}
/** Submission prerequisite for the next task. Must run inside the authorized
 * command transaction after its session/stock locks. It does not submit or
 * silently refresh tokens, and detects catalogue edits even without a refresh. */
export async function assertCurrentCountManifest(
  tx: Tx,
  branchId: string,
  sessionId: string,
  expectedManifestRevision: number,
) {
  const [session] = await tx
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.branchId, branchId)));
  if (
    !session ||
    session.status !== "draft" ||
    session.manifestRevision !== expectedManifestRevision
  )
    throw new AppError(
      "COUNT_SCOPE_CHANGED",
      "Actualizá la lista del control antes de enviar.",
      409,
    );
  const [manifest] = await tx
    .select()
    .from(manifests)
    .where(
      and(
        eq(manifests.sessionId, sessionId),
        eq(manifests.branchId, branchId),
        eq(manifests.revision, expectedManifestRevision),
      ),
    );
  const currentEntries = await tx
    .select()
    .from(entries)
    .where(
      and(eq(entries.sessionId, sessionId), eq(entries.branchId, branchId)),
    );
  const settings = await readCountSettings(tx, {
    branchId,
    timeZone: session.policySnapshot.timeZone,
  });
  const current = await readCountScope(tx, settings, currentEntries);
  if (!manifest || manifest.fingerprint !== current.fingerprint)
    throw new AppError(
      "COUNT_SCOPE_CHANGED",
      "El catálogo o el alcance cambió. Actualizá la lista y completá las filas afectadas.",
      409,
    );
  return { session, manifest, settings, entries: currentEntries };
}
export async function assignCountSession(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  const input = assignCountSessionSchema.parse(raw);
  return executeCommand(
    db,
    actor,
    actor.branchId ?? "",
    input,
    "inventory-count-assign",
    input,
    async (tx, ctx, operationId) => {
      const session = await loadSession(tx, ctx, input.sessionId);
      if (
        session.status !== "draft" ||
        session.revision !== input.expectedRevision
      )
        throw new AppError(
          "COUNT_SESSION_CHANGED",
          "El control cambió o ya está cerrado. Actualizá antes de asignar.",
          409,
        );
      // The command guard validated and locked actor + assignee before this
      // session lock, including current target membership on an idempotent replay.
      const revision = session.revision + 1;
      await tx
        .insert(events)
        .values({
          branchId: ctx.branchId,
          sessionId: session.id,
          sessionRevision: revision,
          operationId,
          kind: "session_assigned",
          actorId: ctx.actorId,
          assignmentFrom: session.assignedTo,
          assignmentTo: input.assignedTo,
          reason: input.reason,
        });
      const [saved] = await tx
        .update(sessions)
        .set({ assignedTo: input.assignedTo, revision, updatedAt: new Date() })
        .where(
          and(eq(sessions.id, session.id), eq(sessions.branchId, ctx.branchId)),
        )
        .returning();
      return countSessionSummary(saved);
    },
    { isolationLevel: "read committed" },
  );
}
