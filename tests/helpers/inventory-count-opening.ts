import { randomUUID as uid } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import * as s from "@/db/schema";
import type { Actor } from "@/lib/access";
import { createCatalogService } from "@/modules/catalog/service";
import { getProductConfiguration } from "@/modules/recipes/configuration";
import { createTableService } from "@/modules/sales/tables";
import {
  getCountSettings,
  saveCountSettings,
} from "@/modules/inventory-counts/settings";
import { ensureOpeningSession } from "@/modules/inventory-counts/scope";
import { getCountCapture } from "@/modules/inventory-counts/capture-queries";
import {
  startCountMeasurement,
  saveCountDraft,
  saveCountDeclaration,
  submitCountSession,
} from "@/modules/inventory-counts/commands";
import type {
  CountCaptureDTO,
  CountMode,
} from "@/modules/inventory-counts/types";

export async function openingFixture(db: AppDb, itemId: string) {
  const branchId = uid(),
    locationId = uid(),
    lotId = uid();
  const admin: Actor = { id: uid(), role: "admin", branchId };
  const manager: Actor = { id: uid(), role: "manager", branchId };
  const staff: Actor = { id: uid(), role: "staff", branchId };
  for (const actor of [admin, manager, staff]) {
    await db.insert(s.user).values({
      id: actor.id,
      name: actor.role,
      email: `${actor.id}@test.invalid`,
    });
    await db
      .insert(s.operationalUsers)
      .values({ userId: actor.id, role: actor.role });
  }
  await db.insert(s.branches).values({
    id: branchId,
    code: `G-${branchId.toUpperCase()}`,
    name: "Apertura",
    timeZone: "UTC",
  });
  await db
    .insert(s.locations)
    .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
  for (const actor of [manager, staff])
    await db.insert(s.branchMemberships).values({
      branchId,
      userId: actor.id,
      role: actor.role as "manager" | "staff",
    });
  await db
    .update(s.items)
    .set({ stockTracked: true })
    .where(eq(s.items.id, itemId));
  await db.insert(s.inventoryLots).values({
    id: lotId,
    itemId,
    receivedOn: "2026-12-01",
    initialQuantity: "100.000000",
    remainingQuantity: "100.000000",
  });
  await db
    .insert(s.lotLocationBalances)
    .values({ branchId, locationId, lotId, quantity: "100.000000" });
  await db
    .insert(s.locationStockBalances)
    .values({ branchId, locationId, itemId, quantity: "100.000000" });
  await db
    .insert(s.inventoryValuations)
    .values({ branchId, itemId, quantity: "100.000000", value: null });
  const catalog = createCatalogService(db);
  const product = await catalog.createRecord(admin, "products", {
    name: `Apertura ${branchId}`,
    priceCounter: "100",
    pricePedidosYa: "100",
    priceUberEats: "100",
    vatRate: "0",
    setup: {
      mode: "direct",
      branchId,
      dispatchLocationId: locationId,
      quantity: "1",
      source: { itemId },
    },
  });
  const configuration = await getProductConfiguration(
    db,
    admin,
    product.id,
    "counter",
  );
  const method = await catalog.createRecord(admin, "payment-methods", {
    name: `Efectivo ${branchId}`,
    kind: "cash",
    commissionPercent: "0",
  });
  const table = await createTableService(db).save(admin, {
    requestId: uid(),
    name: `Mesa ${branchId.slice(0, 6)}`,
    capacity: 4,
    x: 0,
    y: 0,
  });
  return {
    db,
    admin,
    manager,
    staff,
    branchId,
    locationId,
    itemId,
    productId: product.id,
    fulfillmentVersionId: configuration.fulfillmentVersionId!,
    methodId: method.id,
    tableId: table.id,
  };
}
export type OpeningFixture = Awaited<ReturnType<typeof openingFixture>>;

export async function configureOpening(
  f: OpeningFixture,
  mode: CountMode,
  overrides: Record<string, unknown> = {},
) {
  const previous = await getCountSettings(f.db, f.admin);
  const { branchId: _branch, revision, ...policy } = previous;
  void _branch;
  return saveCountSettings(f.db, f.admin, {
    ...policy,
    requestId: uid(),
    expectedSettingsRevision: revision,
    mode,
    timeZone: "UTC",
    effectiveFrom: "2026-12-01",
    effectiveThrough: null,
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "08:00",
    deadlineTime: "09:00",
    dayBoundary: "04:00",
    locationIds: [f.locationId],
    reason: "Configuración de prueba descartable",
    ...overrides,
  });
}
export function saleInput(
  f: OpeningFixture,
  origin: "counter" | "table" | "pedidosya" | "ubereats" = "counter",
) {
  const line = {
    productId: f.productId,
    expectedFulfillmentVersionId: f.fulfillmentVersionId,
    quantity: 1,
    price: "100",
    expectedPrice: "100.00",
  };
  return {
    requestId: uid(),
    locatorMode: "automatic",
    lines: [line],
    ...(origin === "counter"
      ? {
          origin: "counter",
          channel: "counter",
          fulfillment: "takeaway",
          payments: [
            { collector: "local", methodId: f.methodId, amount: "100" },
          ],
        }
      : origin === "table"
        ? {
            origin: "table",
            channel: "counter",
            fulfillment: "dine_in",
            tableId: f.tableId,
            payments: [],
          }
        : {
            origin: "delivery",
            channel: origin,
            fulfillment: "delivery",
            externalId: uid(),
            payments: [{ collector: "platform", amount: "100" }],
          }),
  };
}
export async function createOpening(f: OpeningFixture) {
  const settings = await getCountSettings(f.db, f.admin);
  const opened = await ensureOpeningSession(f.db, f.manager, {
    requestId: uid(),
    expectedSettingsRevision: settings.revision,
  });
  return getCountCapture(f.db, f.manager, opened.result.sessionId);
}
export async function submitOpening(
  f: OpeningFixture,
  source?: CountCaptureDTO,
  optional = false,
) {
  let capture = source ?? (await createOpening(f));
  for (const entry of capture.entries.filter(
    (row) => (row.required || optional) && row.input === null,
  )) {
    const started = await startCountMeasurement(f.db, f.manager, {
      requestId: uid(),
      sessionId: capture.sessionId,
      entryId: entry.entryId,
      expectedRevision: entry.revision,
      expectedSessionRevision: capture.revision,
    });
    const saved = await saveCountDraft(f.db, f.manager, {
      requestId: uid(),
      sessionId: capture.sessionId,
      entryId: entry.entryId,
      expectedRevision: started.result.revision,
      expectedSessionRevision: started.result.sessionRevision,
      stockToken: started.result.stockToken,
      input: entry.itemId === f.itemId ? "100" : "0",
      inputUnit: entry.baseUnit,
      conversionRevision: 1,
    });
    if (saved.result.status !== "saved")
      throw new Error(
        "The disposable fixture unexpectedly changed during measurement",
      );
    capture = saved.result.capture;
  }
  capture = (
    await saveCountDeclaration(f.db, f.manager, {
      requestId: uid(),
      sessionId: capture.sessionId,
      expectedRevision: capture.revision,
      pendingMovements: false,
      pendingMovementsNote: "",
    })
  ).result;
  return submitCountSession(f.db, f.manager, {
    requestId: uid(),
    sessionId: capture.sessionId,
    expectedRevision: capture.revision,
    expectedManifestRevision: capture.manifestRevision,
  });
}
