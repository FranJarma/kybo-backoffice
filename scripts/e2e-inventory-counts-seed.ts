import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { createInventoryCountPostgresContext } from "../tests/helpers/inventory-count-postgres";
import { provisionUser } from "../src/lib/auth";
import {
  branches,
  branchMemberships,
  locations,
} from "../src/db/branch-schema";
import { items } from "../src/db/item-schema";
import { workplaceStoreAccounts } from "../src/db/workplace-schema";
import { inventoryLots } from "../src/db/inventory-schema";
import { lotLocationBalances } from "../src/db/stock-schema";
import { purchasePresentations, suppliers } from "../src/db/business-schema";
import { saveCountSettings } from "../src/modules/inventory-counts/settings";

if (!process.env.E2E_COUNT_FIXTURE_FILE || !process.env.E2E_PASSWORD)
  throw new Error(
    "Only the disposable count E2E supervisor may run this seed.",
  );
const itemCount = Number(process.env.E2E_COUNT_ITEMS ?? "125");
if (!Number.isInteger(itemCount) || itemCount < 1 || itemCount > 200)
  throw new Error("The isolated fixture accepts between 1 and 200 items.");
const mode = process.env.E2E_COUNT_MODE ?? "monitor";
if (!["disabled", "monitor", "required"].includes(mode))
  throw new Error("Invalid test mode.");
const fixture = await createInventoryCountPostgresContext();
try {
  // The concurrency fixture omits this historical sourcing migration. The app
  // fixture includes its real SQL too, without repairing any live journal.
  for (const statement of (
    await readFile("drizzle/0011_item_sourcing.sql", "utf8")
  ).split("--> statement-breakpoint"))
    if (statement.trim()) await fixture.pool.query(statement);
  const branchId = fixture.mapping.initialBranch.id;
  const locationId = fixture.mapping.initialLocation.id;
  await fixture.db
    .update(branches)
    .set({
      name: "PRUEBAS · Control de Kybo",
      timeZone: "America/Argentina/Buenos_Aires",
    })
    .where(eq(branches.id, branchId));
  const people = [
    {
      username: "qa_count_admin",
      name: "QA · Administración",
      role: "admin" as const,
    },
    {
      username: "qa_count_manager",
      name: "QA · Encargada",
      role: "manager" as const,
    },
    {
      username: "qa_count_manager2",
      name: "QA · Encargada suplente",
      role: "manager" as const,
    },
    {
      username: "qa_count_staff",
      name: "QA · Personal",
      role: "staff" as const,
    },
    { username: "qa_count_store", name: "QA · Local", role: "staff" as const },
  ];
  const users: Record<string, { id: string; role: string; username: string }> =
    {};
  for (const person of people) {
    const id = await provisionUser(fixture.db, {
      ...person,
      password: process.env.E2E_PASSWORD,
      ...(person.role === "admin" ? {} : { branchId }),
    });
    users[person.username] = {
      id,
      role: person.role,
      username: person.username,
    };
  }
  const adminId = users.qa_count_admin.id;
  const [alternateBranch] = await fixture.db
    .insert(branches)
    .values({
      code: "QA-COUNT-OTHER",
      name: "PRUEBAS · Otra sucursal",
      timeZone: "America/Argentina/Buenos_Aires",
    })
    .returning();
  await fixture.db.insert(locations).values({
    branchId: alternateBranch.id,
    code: "DEPOSITO",
    name: "Depósito de otra sucursal",
  });
  await fixture.db.insert(branchMemberships).values({
    branchId: alternateBranch.id,
    userId: users.qa_count_manager.id,
    role: "manager",
  });
  await fixture.db.insert(workplaceStoreAccounts).values({
    userId: users.qa_count_store.id,
    branchId,
    createdBy: adminId,
  });
  await fixture.db
    .update(items)
    .set({ name: "Vasos de prueba", unitCost: null })
    .where(eq(items.id, fixture.itemId));
  // Two identified fictional lots exercise explicit same-direction allocation.
  const secondLotId = randomUUID();
  await fixture.db
    .update(inventoryLots)
    .set({
      initialQuantity: "6.000000",
      remainingQuantity: "6.000000",
      lotCode: "QA-A",
    })
    .where(eq(inventoryLots.id, fixture.lotId));
  await fixture.db
    .update(lotLocationBalances)
    .set({ quantity: "6.000000" })
    .where(eq(lotLocationBalances.lotId, fixture.lotId));
  await fixture.db.insert(inventoryLots).values({
    id: secondLotId,
    itemId: fixture.itemId,
    initialQuantity: "6.000000",
    remainingQuantity: "6.000000",
    receivedOn: "2026-01-02",
    lotCode: "QA-B",
  });
  await fixture.db
    .insert(lotLocationBalances)
    .values({ branchId, locationId, lotId: secondLotId, quantity: "6.000000" });
  const supplierId = randomUUID();
  await fixture.db
    .insert(suppliers)
    .values({ id: supplierId, name: "Proveedor ficticio de pruebas" });
  await fixture.db.insert(purchasePresentations).values({
    supplierId,
    itemId: fixture.itemId,
    name: "Paquete de seis vasos",
    baseQuantity: "6.000000",
  });
  const additional = Array.from({ length: itemCount - 1 }, (_, index) => ({
    id: randomUUID(),
    code: `QA-COUNT-${String(index + 1).padStart(3, "0")}`,
    name: `Insumo de prueba ${String(index + 1).padStart(3, "0")}`,
    class:
      index % 10 === 0 ? "cleaning" : index % 3 === 0 ? "packaging" : "food",
    baseUnit: index % 3 === 0 ? "unit" : index % 3 === 1 ? "g" : "ml",
    purchasable: true,
    recipeUsable: index % 10 !== 0 && index % 3 !== 0,
  }));
  if (additional.length) await fixture.db.insert(items).values(additional);
  const saved = await saveCountSettings(
    fixture.db,
    { id: adminId, role: "admin", branchId },
    {
      requestId: randomUUID(),
      expectedSettingsRevision: 0,
      mode,
      timeZone: "America/Argentina/Buenos_Aires",
      effectiveFrom: "2026-01-01",
      effectiveThrough: null,
      openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
      openingTime: "10:00",
      deadlineTime: "10:30",
      dayBoundary: "04:00",
      policyVersion: 1,
      locationIds: [locationId],
      exclusions: [],
      itemTolerances: [],
      reason: "Configuración ficticia del ensayo aislado",
    },
  );
  await writeFile(
    process.env.E2E_COUNT_FIXTURE_FILE,
    JSON.stringify(
      {
        branchId,
        alternateBranchId: alternateBranch.id,
        locationId,
        users,
        itemCount,
        mode,
        primaryItemId: fixture.itemId,
        primaryLotId: fixture.lotId,
        secondLotId,
        settings: saved.result,
      },
      null,
      2,
    ),
  );
  console.log(
    `Prepared disposable app fixture: ${itemCount} supplies, personal roles and store account, ${mode} mode.`,
  );
} finally {
  await fixture.close();
}
