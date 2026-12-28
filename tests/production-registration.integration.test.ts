import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { workplaceStoreAccounts } from "@/db/workplace-schema";
import { user, operationalUsers, session } from "@/db/auth-schema";
import { branchMemberships, locations } from "@/db/branch-schema";
import { items, suppliers } from "@/db/business-schema";
import { productionOrders } from "@/db/production-order-schema";
import { productionSelections } from "@/db/production-schema";
import { locationStockBalances } from "@/db/stock-schema";
import { dailyOperationTasks } from "@/db/daily-operation-schema";
import type { Actor } from "@/lib/access";
import { createProductionService } from "@/modules/production/service";
import { createRecipeService } from "@/modules/recipes/service";
import { createInventoryService } from "@/modules/inventory/service";
import { reconcileDailyOperations } from "@/modules/daily-operations/reconcile";
import { createDataModelTestContext } from "./helpers/data-model-database";

let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
const owner: Actor = { id: "reg-owner", role: "admin" };
const staff: Actor = { id: "reg-staff", role: "staff" };
const store: Actor = {
  id: "reg-store",
  role: "staff",
  accountKind: "store",
  sessionId: randomUUID(),
};
const now = () => new Date("2026-12-28T14:00:00Z");
let production: ReturnType<typeof createProductionService>;
let tea: string, drink: string, station: string;
let input: {
  locationId: string;
  recipeId: string;
  revision: number;
  producedOn: string;
  actualOutput: string;
  selections: { lineId: string; optionId: string; quantity: string }[];
};

beforeAll(async () => {
  ctx = await createDataModelTestContext({ attendanceAccess: true });
  const { db } = ctx;
  for (const actor of [owner, staff, store]) {
    actor.branchId = ctx.mapping.initialBranch.id;
    await db
      .insert(user)
      .values({ id: actor.id, name: actor.id, email: actor.id + "@kybo.test" });
    await db
      .insert(operationalUsers)
      .values({ userId: actor.id, role: actor.role });
  }
  await db
    .insert(branchMemberships)
    .values({ branchId: staff.branchId!, userId: staff.id, role: "staff" });
  await db
    .insert(branchMemberships)
    .values({ branchId: store.branchId!, userId: store.id, role: "staff" });
  await db.insert(workplaceStoreAccounts).values({
    branchId: store.branchId!,
    userId: store.id,
    createdBy: owner.id,
  });
  await db.insert(session).values({
    id: store.sessionId!,
    token: randomUUID(),
    userId: store.id,
    expiresAt: new Date(Date.now() + 3600000),
  });
  station = (
    await db
      .insert(locations)
      .values({
        branchId: owner.branchId!,
        name: "Estación de Trabajo",
        code: "KYBO-STATION",
      })
      .returning()
  )[0].id;
  const [raw, water, output] = await db
    .insert(items)
    .values([
      {
        name: "Té seco",
        code: "REG-TEA",
        class: "food",
        baseUnit: "g",
        recipeUsable: true,
        purchasable: true,
        unitCost: "2",
      },
      {
        name: "Agua",
        code: "REG-WATER",
        class: "beverage",
        baseUnit: "ml",
        recipeUsable: true,
        purchasable: false,
        stockTracked: false,
        unitCost: "0",
      },
      {
        name: "Té preparado",
        code: "REG-DRINK",
        class: "beverage",
        baseUnit: "ml",
        recipeUsable: true,
        purchasable: false,
      },
    ])
    .returning();
  tea = raw.id;
  drink = output.id;
  const [vendor] = await db
    .insert(suppliers)
    .values({ name: "Prueba" })
    .returning();
  await createInventoryService(db, now).receive(owner, {
    requestId: randomUUID(),
    locationId: station,
    supplierId: vendor.id,
    receivedOn: "2026-12-28",
    lines: [{ itemId: raw.id, quantity: "100", unitPrice: "2" }],
  });
  const recipe = await createRecipeService(db).save(owner, {
    requestId: randomUUID(),
    kind: "preparation",
    targetId: output.id,
    yieldQuantity: "1000",
    lines: [
      { options: [{ itemId: tea, quantity: "13" }] },
      { options: [{ itemId: water.id, quantity: "1000" }] },
    ],
  });
  input = {
    locationId: station,
    recipeId: recipe.id,
    revision: recipe.revision,
    producedOn: "2026-12-28",
    actualOutput: "1800",
    selections: recipe.lines.map((line, index) => ({
      lineId: line.id,
      optionId: line.options[0].id,
      quantity: index ? "2000" : "27,5",
    })),
  };
  production = createProductionService(db, now);
}, 60000);
afterAll(async () => {
  await ctx?.close();
});

it("allows only current branch members on personal accounts and keeps costs and management history private", async () => {
  const data = await production.preparations(staff);
  expect(data.recipes.find((r) => r.targetId === drink)?.lines).toHaveLength(2);
  expect(JSON.stringify(data)).not.toMatch(/unitCost|totalCost|priceCounter/);
  expect(data.locations.some((l) => l.id === station)).toBe(true);
  await expect(production.list(staff)).rejects.toMatchObject({ status: 403 });
  await expect(
    production.preparations({ ...staff, accountKind: "store" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    production.preview({ ...staff, branchId: randomUUID() }, input),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    production.preview(staff, { ...input, locationId: randomUUID() }),
  ).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
  await expect(
    production.preview(staff, { ...input, assignedTo: owner.id }),
  ).rejects.toMatchObject({ status: 400 });
});

it("reports shortages in the selected location and rejects partial or altered registrations", async () => {
  const lack = {
    ...input,
    selections: input.selections.map((s, i) =>
      i ? s : { ...s, quantity: "120" },
    ),
  };
  const preview = await production.preview(staff, lack);
  expect(preview.canConfirm).toBe(false);
  expect(preview.items.find((i) => i.itemId === tea)?.shortfall).toBe(
    "20.000000",
  );
  await expect(
    production.record(staff, {
      ...lack,
      requestId: randomUUID(),
      previewToken: preview.token,
    }),
  ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
  await expect(
    production.preview(staff, {
      ...input,
      selections: input.selections.slice(1),
    }),
  ).rejects.toMatchObject({ status: 400 });
  const good = await production.preview(staff, input);
  await expect(
    production.record(staff, {
      ...input,
      actualOutput: "1700",
      requestId: randomUUID(),
      previewToken: good.token,
    }),
  ).rejects.toMatchObject({ code: "STALE_PREVIEW" });
  expect(await ctx.db.select().from(productionOrders)).toHaveLength(0);
});

it("the terminal requires a current local person and a live store session before moving stock", async () => {
  const data = await production.preparations(store);
  expect(data.people).toEqual([{ id: staff.id, name: staff.id }]);
  expect((await production.preparations(staff)).people).toBeNull();
  await expect(
    production.preparations({ ...store, sessionId: randomUUID() }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(production.list(store)).rejects.toMatchObject({ status: 403 });
  for (const preparedById of [
    undefined,
    null,
    store.id,
    owner.id,
    "external",
  ]) {
    await expect(
      production.preview(store, { ...input, preparedById }),
    ).rejects.toMatchObject({ status: 400 });
  }
  await expect(
    production.preview(staff, { ...input, preparedById: owner.id }),
  ).rejects.toMatchObject({ status: 403 });
  const approved = { ...input, preparedById: staff.id };
  const preview = await production.preview(store, approved);
  expect(preview.totalCost).toBeNull();
  const cmd = { requestId: randomUUID(), previewToken: preview.token };
  await expect(
    production.record(store, { ...input, ...cmd }),
  ).rejects.toMatchObject({ status: 400 });
  await ctx.db
    .update(operationalUsers)
    .set({ disabled: true })
    .where(eq(operationalUsers.userId, staff.id));
  await expect(
    production.record(store, { ...approved, ...cmd }),
  ).rejects.toMatchObject({ code: "PRODUCTION_PERSON" });
  await ctx.db
    .update(operationalUsers)
    .set({ disabled: false })
    .where(eq(operationalUsers.userId, staff.id));
  expect(await ctx.db.select().from(productionOrders)).toHaveLength(0);
});

it("posts actual consumption and output once without an assignment or a daily task, including on retry", async () => {
  const actual = { ...input, preparedById: staff.id };
  const preview = await production.preview(store, actual);
  expect(preview.canConfirm).toBe(true);
  expect(preview.totalCost).toBeFalsy();
  const op = {
    ...actual,
    previewToken: preview.token,
    requestId: randomUUID(),
  };
  const saved = await production.record(store, op);
  const repeat = await production.record(store, op);
  expect(saved.id).toBe(repeat.id);
  for (const row of [saved, repeat]) {
    expect(row.totalCost).toBeFalsy();
    expect(row.unitCost).toBeFalsy();
    expect(row.allocations.some((a) => a.totalCost || a.unitCost)).toBe(false);
  }
  await expect(production.get(staff, saved.id)).rejects.toMatchObject({
    status: 403,
  });
  await ctx.db
    .update(user)
    .set({ name: "Nuevo nombre" })
    .where(eq(user.id, staff.id));
  expect((await production.list(owner)).rows[0]?.preparedByName).toBe(staff.id);
  const batch = await production.get(owner, saved.id);
  expect(batch.locationName).toBe("Estación de Trabajo");
  expect(batch.selections).toMatchObject([
    { itemName: "Té seco", quantity: "27.500000" },
    { itemName: "Agua", quantity: "2000.000000" },
  ]);
  expect(batch).toMatchObject({
    actorId: store.id,
    preparedByName: staff.id,
    actualOutput: "1800.000000",
    totalCost: "55.000000",
  });
  expect(batch.allocations).toMatchObject([
    { itemId: tea, quantity: "27.500000" },
  ]);
  const selections = await ctx.db
    .select()
    .from(productionSelections)
    .where(eq(productionSelections.batchId, saved.id));
  expect(selections.map((row) => row.quantity).sort()).toEqual([
    "2000.000000",
    "27.500000",
  ]);
  const balances = await ctx.db
    .select()
    .from(locationStockBalances)
    .where(eq(locationStockBalances.locationId, station));
  expect(balances.find((row) => row.itemId === tea)).toMatchObject({
    quantity: "72.500000",
    reserved: "0.000000",
  });
  expect(balances.find((row) => row.itemId === drink)?.quantity).toBe(
    "1800.000000",
  );
  expect(balances).toHaveLength(2);
  const records = await ctx.db.select().from(productionOrders);
  expect(
    records.every(
      (row) => row.state === "completed" && row.assignedTo === null,
    ),
  ).toBe(true);
  await reconcileDailyOperations(ctx.db, owner, { requestId: randomUUID() });
  expect(
    await ctx.db
      .select()
      .from(dailyOperationTasks)
      .where(eq(dailyOperationTasks.documentId, saved.id)),
  ).toHaveLength(0);
  await ctx.db
    .update(branchMemberships)
    .set({ revokedAt: new Date() })
    .where(eq(branchMemberships.userId, staff.id));
  expect((await production.record(store, op)).id).toBe(saved.id);
  await ctx.db
    .update(workplaceStoreAccounts)
    .set({ enabled: false })
    .where(eq(workplaceStoreAccounts.userId, store.id));
  await expect(production.record(store, op)).rejects.toMatchObject({
    status: 403,
  });
});
