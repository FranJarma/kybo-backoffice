import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  items,
  suppliers,
  purchasePresentations as packs,
  auditEvents,
} from "@/db/business-schema";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { nameOrderKeySql } from "@/db/name-order";
import {
  requireCatalogManagement,
  requireCatalogRead,
} from "../branches/context";
import { parseTransferQuantity } from "../transfers/quantities";
import type {
  PresentationGroup,
  PresentationUnit,
  PresentationWorkspace,
} from "./presentation-groups-types";

type Pack = typeof packs.$inferSelect;
type GroupFields = Pick<Pack, "name" | "supplierId" | "baseQuantity"> & {
  baseUnit: PresentationUnit;
  archived: boolean;
};

function groupKey(row: GroupFields) {
  return JSON.stringify([
    row.name,
    row.supplierId,
    row.baseQuantity,
    row.baseUnit,
    row.archived,
  ]);
}
function presentationRows(db: AppDb | Tx) {
  return db
    .select({
      id: packs.id,
      revision: packs.revision,
      name: packs.name,
      supplierId: packs.supplierId,
      supplierName: suppliers.name,
      itemId: packs.itemId,
      itemName: items.name,
      baseQuantity: packs.baseQuantity,
      baseUnit: items.baseUnit,
      archivedAt: packs.archivedAt,
    })
    .from(packs)
    .innerJoin(items, eq(packs.itemId, items.id))
    .innerJoin(suppliers, eq(packs.supplierId, suppliers.id));
}

export async function getPresentationWorkspace(
  db: AppDb,
  actor: Actor,
): Promise<PresentationWorkspace> {
  await requireCatalogRead(db, actor);
  const [rows, itemOptions, vendorOptions] = await Promise.all([
    presentationRows(db).orderBy(
      nameOrderKeySql(packs.name),
      nameOrderKeySql(items.name),
      asc(packs.id),
    ),
    db
      .select({ id: items.id, name: items.name, baseUnit: items.baseUnit })
      .from(items)
      .where(and(isNull(items.archivedAt), eq(items.purchasable, true)))
      .orderBy(nameOrderKeySql(items.name), asc(items.id)),
    db
      .select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(isNull(suppliers.archivedAt))
      .orderBy(nameOrderKeySql(suppliers.name), asc(suppliers.id)),
  ]);
  const grouped = new Map<string, PresentationGroup>();
  for (const row of rows) {
    const fields = {
      name: row.name,
      supplierId: row.supplierId,
      supplierName: row.supplierName,
      baseQuantity: row.baseQuantity,
      baseUnit: row.baseUnit as PresentationUnit,
      archived: !!row.archivedAt,
    };
    const key = groupKey(fields);
    const group: PresentationGroup = grouped.get(key) ?? {
      ...fields,
      key,
      members: [],
    };
    group.members.push({
      id: row.id,
      revision: row.revision,
      itemId: row.itemId,
      itemName: row.itemName,
    });
    grouped.set(key, group);
  }
  return {
    groups: [...grouped.values()],
    items: itemOptions.map((i) => ({
      ...i,
      baseUnit: i.baseUnit as PresentationUnit,
    })),
    suppliers: vendorOptions,
    canManage: actor.role === "admin" || !!actor.catalogManager,
  };
}

const member = z
  .object({ id: z.uuid(), revision: z.number().int().positive() })
  .strict();
const members = z.array(member).max(1000);
const schema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("save"),
      members,
      name: z.string().trim().min(1).max(160),
      supplierId: z.uuid(),
      baseUnit: z.enum(["g", "ml", "unit"]),
      quantity: z.string().max(32),
      itemIds: z.array(z.uuid()).min(1).max(1000),
    })
    .strict(),
  z
    .object({ action: z.enum(["archive", "restore"]), members: members.min(1) })
    .strict(),
]);
const conflict = () =>
  new AppError(
    "CONFLICT",
    "La presentación cambió. Actualizá los datos antes de guardar.",
    409,
  );

async function matching(tx: Tx, fields: GroupFields) {
  return tx
    .select({ id: packs.id, itemId: packs.itemId })
    .from(packs)
    .innerJoin(items, eq(packs.itemId, items.id))
    .where(
      and(
        eq(packs.name, fields.name),
        eq(packs.supplierId, fields.supplierId),
        eq(packs.baseQuantity, fields.baseQuantity),
        eq(items.baseUnit, fields.baseUnit),
        fields.archived
          ? isNotNull(packs.archivedAt)
          : isNull(packs.archivedAt),
      ),
    );
}

// Keep every existing presentation ID linked to its original item. Group writes
// are atomic, and each affected presentation keeps its own revision and audit.
export async function mutatePresentationGroup(
  db: AppDb,
  actor: Actor,
  raw: unknown,
) {
  await requireCatalogManagement(db, actor);
  const input = schema.parse(raw);
  const selected = new Set(input.action === "save" ? input.itemIds : []);
  const revisions = new Map(input.members.map((row) => [row.id, row.revision]));
  if (
    revisions.size !== input.members.length ||
    (input.action === "save" && selected.size !== input.itemIds.length)
  )
    throw conflict();
  await db.transaction(async (tx) => {
    const current = revisions.size
      ? await tx
          .select()
          .from(packs)
          .where(inArray(packs.id, [...revisions.keys()]))
          .orderBy(asc(packs.id))
          .for("update")
      : [];
    if (
      current.length !== revisions.size ||
      current.some((row) => row.revision !== revisions.get(row.id))
    )
      throw conflict();
    const first = current[0];
    if (input.action !== "save" && !first) throw conflict();
    const vendorIds = [
      ...new Set([
        ...current.map((row) => row.supplierId),
        ...(input.action === "save" ? [input.supplierId] : []),
      ]),
    ];
    const vendors = await tx
      .select()
      .from(suppliers)
      .where(inArray(suppliers.id, vendorIds))
      .orderBy(asc(suppliers.id))
      .for("update");
    const itemIds = [
      ...new Set([...current.map((row) => row.itemId), ...selected]),
    ];
    const references = await tx
      .select()
      .from(items)
      .where(inArray(items.id, itemIds))
      .orderBy(asc(items.id))
      .for("update");
    const byItem = new Map(references.map((row) => [row.id, row]));
    const prior = first
      ? {
          name: first.name,
          supplierId: first.supplierId,
          baseQuantity: first.baseQuantity,
          baseUnit: byItem.get(first.itemId)!.baseUnit as PresentationUnit,
          archived: !!first.archivedAt,
        }
      : null;
    if (prior) {
      const source = await matching(tx, prior);
      if (
        source.length !== current.length ||
        source.some((row) => !revisions.has(row.id))
      )
        throw conflict();
      if ((input.action === "restore") !== prior.archived) throw conflict();
    }
    const now = new Date();
    async function modify(row: Pack, fields: Partial<Pack>, action: string) {
      const [after] = await tx
        .update(packs)
        .set({ ...fields, revision: row.revision + 1, updatedAt: now })
        .where(eq(packs.id, row.id))
        .returning();
      await tx.insert(auditEvents).values({
        actorId: actor.id,
        entity: "presentations",
        recordId: row.id,
        action,
        before: row,
        after,
      });
    }
    if (input.action === "archive") {
      for (const row of current)
        await modify(row, { archivedAt: now }, "archive");
      return;
    }
    const next =
      input.action === "save"
        ? {
            name: input.name,
            supplierId: input.supplierId,
            baseUnit: input.baseUnit,
            baseQuantity: parseTransferQuantity(input.quantity, input.baseUnit),
            archived: false,
          }
        : { ...prior!, archived: false };
    const destination = await matching(tx, next);
    const requested =
      input.action === "save"
        ? [...selected]
        : current.map((row) => row.itemId);
    const vendor = vendors.find((row) => row.id === next.supplierId);
    if (!vendor || vendor.archivedAt)
      throw new AppError("VALIDATION", "Elegí un proveedor activo.", 400);
    for (const id of requested) {
      const item = byItem.get(id);
      if (
        !item ||
        item.archivedAt ||
        item.baseUnit !== next.baseUnit ||
        (!item.purchasable && !current.some((row) => row.itemId === id))
      )
        throw new AppError(
          "VALIDATION",
          "Los insumos deben estar activos y tener una unidad compatible.",
          400,
        );
    }
    const existing = new Set(
      destination
        .filter((row) => !revisions.has(row.id))
        .map((row) => row.itemId),
    );
    if (
      first &&
      current.some(
        (row) => requested.includes(row.itemId) && existing.has(row.itemId),
      )
    )
      throw new AppError(
        "CONFLICT",
        "Ya existe una presentación activa para alguno de esos insumos.",
        409,
      );
    const fields = {
      name: next.name,
      supplierId: next.supplierId,
      baseQuantity: next.baseQuantity,
    };
    for (const row of current) {
      if (!requested.includes(row.itemId))
        await modify(row, { archivedAt: now }, "archive");
      else if (input.action === "restore")
        await modify(row, { archivedAt: null }, "restore");
      else if (
        row.name !== next.name ||
        row.supplierId !== next.supplierId ||
        row.baseQuantity !== next.baseQuantity
      )
        await modify(row, fields, "update");
    }
    if (input.action === "save") {
      const retained = new Set(current.map((row) => row.itemId));
      const additions = requested.filter(
        (id) => !retained.has(id) && !existing.has(id),
      );
      if (additions.length) {
        const created = await tx
          .insert(packs)
          .values(additions.map((itemId) => ({ ...fields, itemId })))
          .returning();
        await tx.insert(auditEvents).values(
          created.map((row) => ({
            actorId: actor.id,
            entity: "presentations",
            recordId: row.id,
            action: "create",
            after: row,
          })),
        );
      }
    }
  });
  return getPresentationWorkspace(db, actor);
}
