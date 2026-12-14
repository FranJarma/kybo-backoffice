import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { createDataModelTestContext } from "./data-model-database";
import {
  user,
  operationalUsers,
  branchMemberships,
  branches,
  locations,
  items,
  suppliers,
  lotLocationBalances,
  inventoryLots,
  inventoryCountObservations as observations,
} from "../../src/db/schema";
import type { Actor } from "../../src/lib/access";
import type { AppDb } from "../../src/db/client";
import { createInventoryService } from "../../src/modules/inventory/service";
import { saveCountSettings } from "../../src/modules/inventory-counts/settings";
import { ensureOpeningSession } from "../../src/modules/inventory-counts/scope";
import { getCountCapture } from "../../src/modules/inventory-counts/capture-queries";
import {
  startCountMeasurement,
  saveCountDraft,
  saveCountDeclaration,
  submitCountSession,
} from "../../src/modules/inventory-counts/commands";

export type ReviewTestDatabase = Awaited<
  ReturnType<typeof createDataModelTestContext>
>;

/** Every fixture has real accounts, catalogue, receipts and capture commands. */
export async function prepareReviewFixture(
  c: { db: AppDb },
  quantities = ["100"],
  unitPrice: string | null = "2",
) {
  const branchId = randomUUID(),
    locationId = randomUUID();
  await c.db
    .insert(branches)
    .values({
      id: branchId,
      code: `R-${branchId.toUpperCase()}`,
      name: "Revisión descartable",
      timeZone: "UTC",
    });
  await c.db
    .insert(locations)
    .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
  const actors = {} as Record<"admin" | "manager" | "second" | "staff", Actor>;
  for (const name of ["admin", "manager", "second", "staff"] as const) {
    const id = randomUUID(),
      role = name === "second" ? "manager" : name;
    await c.db
      .insert(user)
      .values({ id, name: `Pruebas ${name}`, email: `${id}@test.invalid` });
    await c.db.insert(operationalUsers).values({ userId: id, role });
    if (role !== "admin")
      await c.db
        .insert(branchMemberships)
        .values({ branchId, userId: id, role });
    actors[name] = { id, role, branchId };
  }
  const [item] = await c.db
    .insert(items)
    .values({
      code: `R-${randomUUID().toUpperCase()}`,
      name: "Insumo de revisión",
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  const [supplier] = await c.db
    .insert(suppliers)
    .values({ name: "Proveedor ficticio" })
    .returning();
  const inventory = createInventoryService(c.db, () => new Date());
  for (const quantity of quantities)
    await inventory.receive(actors.admin, {
      requestId: randomUUID(),
      supplierId: supplier.id,
      locationId,
      receivedOn: "2026-12-01",
      lines: [{ itemId: item.id, quantity, unitPrice }],
    });
  const catalogue = await c.db.select({ id: items.id }).from(items);
  await saveCountSettings(c.db, actors.admin, {
    requestId: randomUUID(),
    expectedSettingsRevision: 0,
    mode: "monitor",
    timeZone: "UTC",
    effectiveFrom: "2026-12-01",
    effectiveThrough: null,
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "00:01",
    deadlineTime: "23:59",
    dayBoundary: "00:00",
    policyVersion: 1,
    locationIds: [locationId],
    itemTolerances: [],
    exclusions: catalogue
      .filter((row) => row.id !== item.id)
      .map((row) => ({
        itemId: row.id,
        locationId: null,
        reason: "No se utiliza en esta sucursal de pruebas",
      })),
    reason: "Configuración aislada de revisión",
  });
  return {
    c,
    branchId,
    locationId,
    itemId: item.id,
    supplierId: supplier.id,
    inventory,
    ...actors,
  };
}
export type ReviewFixture = Awaited<ReturnType<typeof prepareReviewFixture>>;

/** Supplies optimistic metadata, not an expected business calculation. */
export async function reviewFrontier(f: ReviewFixture, observationId: string) {
  const result = await f.c.db.execute(sql`
    select coalesce(max(e.sequence),0)::text as sequence
    from inventory_count_review_events e
    where e.branch_id=${f.branchId}::uuid and e.session_id in (
      select o.session_id from inventory_count_observations o
      where o.id=${observationId}::uuid or o.id=(
        select previous_observation_id from inventory_count_observations where id=${observationId}::uuid
      )
    )
  `);
  return { expectedReviewSequence: String(result.rows[0].sequence) };
}

export async function captureReviewCount(
  f: ReviewFixture,
  quantity: string,
  sessionId?: string,
  actor = f.manager,
) {
  const session =
    sessionId ??
    (
      await ensureOpeningSession(f.c.db, actor, {
        requestId: randomUUID(),
        expectedSettingsRevision: 1,
      })
    ).result.sessionId;
  let capture = await getCountCapture(f.c.db, actor, session);
  const selected = capture.entries.filter((entry) => entry.required);
  for (const entry of selected) {
    const token = await startCountMeasurement(f.c.db, actor, {
      requestId: randomUUID(),
      sessionId: session,
      entryId: entry.entryId,
      expectedRevision: entry.revision,
      expectedSessionRevision: capture.revision,
    });
    const saved = await saveCountDraft(f.c.db, actor, {
      requestId: randomUUID(),
      sessionId: session,
      entryId: entry.entryId,
      expectedRevision: entry.revision,
      expectedSessionRevision: capture.revision,
      stockToken: token.result.stockToken,
      input: entry.itemId === f.itemId ? quantity : "0",
      inputUnit: entry.baseUnit,
      conversionRevision: 1,
      remainderInput: "",
      note: "Declaración física de prueba",
    });
    if (saved.result.status !== "saved")
      throw new Error("Unexpected stale capture fixture.");
    capture = saved.result.capture;
  }
  capture = (
    await saveCountDeclaration(f.c.db, actor, {
      requestId: randomUUID(),
      sessionId: session,
      expectedRevision: capture.revision,
      pendingMovements: false,
      pendingMovementsNote: "",
    })
  ).result;
  const submitted = await submitCountSession(f.c.db, actor, {
    requestId: randomUUID(),
    sessionId: session,
    expectedRevision: capture.revision,
    expectedManifestRevision: capture.manifestRevision,
  });
  if (submitted.result.status !== "submitted")
    throw new Error("Unexpected recount fixture.");
  const [observation] = await f.c.db
    .select()
    .from(observations)
    .where(
      and(
        eq(observations.sessionId, session),
        eq(observations.itemId, f.itemId),
        eq(observations.kind, "measurement"),
      ),
    );
  return {
    sessionId: session,
    observation,
    revision: submitted.result.revision,
  };
}
export async function reviewLots(f: ReviewFixture) {
  return f.c.db
    .select({ lot: inventoryLots, balance: lotLocationBalances })
    .from(lotLocationBalances)
    .innerJoin(inventoryLots, eq(inventoryLots.id, lotLocationBalances.lotId))
    .where(
      and(
        eq(lotLocationBalances.branchId, f.branchId),
        eq(lotLocationBalances.locationId, f.locationId),
        eq(inventoryLots.itemId, f.itemId),
      ),
    )
    .orderBy(inventoryLots.id);
}
export async function writeReviewWaste(
  f: ReviewFixture,
  quantity: string,
  lotId?: string,
) {
  const rows = await reviewLots(f);
  const selected = lotId ? rows.find(({ lot }) => lot.id === lotId)! : rows[0];
  return f.inventory.adjust(f.admin, {
    requestId: randomUUID(),
    kind: "waste",
    lotId: selected.lot.id,
    locationId: f.locationId,
    revision: selected.balance.revision,
    quantity,
    reason: "Salida física documentada de prueba",
  });
}
