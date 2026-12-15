import { readFile } from "node:fs/promises";
import { beforeAll, afterAll, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { createDataModelTestContext } from "./helpers/data-model-database";
import * as schema from "../src/db/schema";
import { createCatalogService } from "../src/modules/catalog/service";
import {
  getPresentationWorkspace,
  mutatePresentationGroup,
} from "../src/modules/catalog/presentation-groups";
import type { Actor } from "../src/lib/access";

let fixture: Awaited<ReturnType<typeof createDataModelTestContext>>;
const admin: Actor = { id: "pack-admin", role: "admin" };
beforeAll(async () => {
  fixture = await createDataModelTestContext();
  await fixture.client.exec(
    await readFile("drizzle/0011_item_sourcing.sql", "utf8"),
  );
  await fixture.db
    .insert(schema.user)
    .values({ id: admin.id, name: "Prueba", email: "packs@example.invalid" });
  await fixture.db
    .insert(schema.operationalUsers)
    .values({ userId: admin.id, role: "admin" });
}, 90_000);
afterAll(async () => {
  await fixture?.close();
});

it("groups legacy records, adds compatible items atomically, preserves quotes and individual IDs when editing or archiving", async () => {
  const { db } = fixture;
  const [supplier, other] = await db
    .insert(schema.suppliers)
    .values([{ name: "Mundial" }, { name: "Otro" }])
    .returning();
  const [chocolate, vanilla, strawberry, incompatible] = await db
    .insert(schema.items)
    .values(
      ["Chocolate", "Americana", "Frutilla", "Harina"].map((name, index) => ({
        name,
        code: "PACK-" + index,
        class: "food",
        baseUnit: index === 3 ? "g" : "ml",
        purchasable: true,
        recipeUsable: true,
      })),
    )
    .returning();
  const name = "Tacho de 10 litros";
  const [a, b, otherPack] = await db
    .insert(schema.purchasePresentations)
    .values([
      {
        name,
        supplierId: supplier.id,
        itemId: chocolate.id,
        baseQuantity: "10000.000000",
      },
      {
        name,
        supplierId: supplier.id,
        itemId: vanilla.id,
        baseQuantity: "10000.000000",
      },
      {
        name,
        supplierId: other.id,
        itemId: vanilla.id,
        baseQuantity: "10000.000000",
      },
    ])
    .returning();
  const [quote] = await db
    .insert(schema.supplierQuotes)
    .values({
      itemId: chocolate.id,
      supplierId: supplier.id,
      presentationId: a.id,
      presentationName: name,
      supplierName: supplier.name,
      baseQuantity: a.baseQuantity,
      baseUnit: "ml",
      price: "38000.000000",
      quotedOn: "2026-12-15",
      actorId: admin.id,
    })
    .returning();
  const getGroup = async () =>
    (await getPresentationWorkspace(db, admin)).groups.find(
      (g) => g.supplierId === supplier.id && !g.archived,
    )!;
  const original = await getGroup();
  expect(original.members.map((m) => m.id).sort()).toEqual([a.id, b.id].sort());
  expect(
    (await getPresentationWorkspace(db, admin)).groups.some(
      (g) =>
        g.members.some((m) => m.id === otherPack.id) && g.members.length === 1,
    ),
  ).toBe(true);
  const save = {
    action: "save",
    members: [],
    name,
    supplierId: supplier.id,
    baseUnit: "ml",
    quantity: "10",
    itemIds: [chocolate.id, strawberry.id],
  };
  await expect(
    mutatePresentationGroup(db, admin, {
      ...save,
      itemIds: [strawberry.id, incompatible.id],
    }),
  ).rejects.toMatchObject({ status: 400 });
  expect((await getGroup()).members).toEqual(original.members);
  await expect(
    mutatePresentationGroup(db, { id: "unauthorized", role: "staff" }, save),
  ).rejects.toMatchObject({ status: 403 });
  await mutatePresentationGroup(db, admin, save);
  const expanded = await getGroup();
  expect(expanded.members).toHaveLength(3);
  expect(
    expanded.members.filter((m) => m.itemId === chocolate.id),
  ).toHaveLength(1);
  await expect(
    mutatePresentationGroup(db, admin, {
      ...save,
      members: original.members.map(({ id, revision }) => ({ id, revision })),
    }),
  ).rejects.toMatchObject({ status: 409 });
  const members = expanded.members.map(({ id, revision }) => ({
    id,
    revision,
  }));
  await mutatePresentationGroup(db, admin, {
    ...save,
    members,
    name: "Tacho Mundial",
    itemIds: [chocolate.id, strawberry.id],
  });
  const edited = await getGroup();
  expect(edited.name).toBe("Tacho Mundial");
  expect(
    edited.members.some((m) => m.id === a.id && m.revision === a.revision + 1),
  ).toBe(true);
  expect(
    (
      await db
        .select()
        .from(schema.purchasePresentations)
        .where(eq(schema.purchasePresentations.id, b.id))
    )[0].archivedAt,
  ).not.toBeNull();
  expect(
    (
      await db
        .select()
        .from(schema.supplierQuotes)
        .where(eq(schema.supplierQuotes.id, quote.id))
    )[0],
  ).toEqual(quote);
  const individual = await createCatalogService(db).listRecords(
    admin,
    "presentations",
    "",
    false,
    false,
    "",
    "",
    { itemId: chocolate.id },
  );
  expect(
    individual.rows.some(
      (row) => row.id === a.id && row.itemId === chocolate.id,
    ),
  ).toBe(true);
  const archiveVersions = edited.members.map(({ id, revision }) => ({
    id,
    revision,
  }));
  await mutatePresentationGroup(db, admin, {
    action: "archive",
    members: archiveVersions,
  });
  expect(await getGroup()).toBeUndefined();
  const archived = (await getPresentationWorkspace(db, admin)).groups.find(
    (g) => g.name === "Tacho Mundial" && g.archived,
  )!;
  await mutatePresentationGroup(db, admin, {
    action: "restore",
    members: archived.members.map(({ id, revision }) => ({ id, revision })),
  });
  expect((await getGroup()).members.map((m) => m.id).sort()).toEqual(
    edited.members.map((m) => m.id).sort(),
  );
  const audits = await db
    .select()
    .from(schema.auditEvents)
    .where(inArray(schema.auditEvents.recordId, [a.id, b.id]));
  expect(
    audits.some((row) => row.recordId === a.id && row.action === "restore"),
  ).toBe(true);
  expect(
    audits.some((row) => row.recordId === b.id && row.action === "archive"),
  ).toBe(true);
}, 90_000);
