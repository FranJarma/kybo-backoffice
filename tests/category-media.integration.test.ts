import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createCatalogService } from "@/modules/catalog/service";
import { cleanPhotos, readPhoto } from "@/modules/media/service";
import { lookupProducts } from "@/modules/sales/product-lookup";
import { mediaAssets } from "@/db/media-schema";
import { user, operationalUsers } from "@/db/auth-schema";
import { productCategories, products } from "@/db/business-schema";
import { createDataModelTestContext } from "./helpers/data-model-database";

let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
let catalog: ReturnType<typeof createCatalogService>;
const owner = { id: "owner", role: "admin" as const };
const editor = { id: "editor", role: "admin" as const };
const storage = {
  get: vi.fn(async () => new Response("fixture").body),
  delete: vi.fn(),
  put: vi.fn(),
};
const old = new Date("2020-01-01");
async function upload(creatorId = owner.id, id: string = randomUUID()) {
  await ctx.db.insert(mediaAssets).values({
    id,
    storageKey: id,
    creatorId,
    provider: "fixture",
    bytes: 7,
    width: 1,
    height: 1,
    contentType: "image/webp",
    createdAt: old,
  });
  return id;
}
const productFields = {
  name: "Product",
  priceCounter: "1",
  pricePedidosYa: "",
  priceUberEats: "",
};
beforeAll(async () => {
  ctx = await createDataModelTestContext();
  catalog = createCatalogService(ctx.db);
  for (const actor of [owner, editor]) {
    await ctx.db.insert(user).values({
      id: actor.id,
      name: actor.id,
      email: actor.id + "@test.invalid",
    });
    await ctx.db
      .insert(operationalUsers)
      .values({ userId: actor.id, role: "admin" });
  }
});
afterAll(async () => {
  await ctx?.close();
});
it("publishes an uploaded category photo on save, supports another editor, and restores automatic imagery on reset", async () => {
  const first = await upload(),
    replacement = await upload(editor.id);
  const name = "Teas";
  await expect(readPhoto(ctx.db, editor, first, storage)).rejects.toMatchObject(
    { status: 404 },
  );
  const cat = await catalog.createRecord(owner, "categories", {
    name,
    imageAssetId: first,
  });
  expect(cat.imageAssetId).toBe(first);
  await ctx.db.insert(products).values({
    id: "4690a82f-c39d-4b89-9f0b-b386c727d8f9",
    name: "Té",
    categoryId: cat.id,
  });
  const list = await catalog.listRecords(editor, "categories");
  expect(list.rows.find((row) => row.id === cat.id)).toMatchObject({
    imageAssetId: first,
    automaticPhotoSrc: "/images/pos-products/kybo-tea.webp",
  });
  const lookup = await ctx.db.transaction((tx) =>
    lookupProducts(tx, randomUUID(), "", "counter", "", 0),
  );
  expect(lookup.categories.find((c) => c.id === cat.id)?.imageAssetId).toBe(
    first,
  );
  expect(await readPhoto(ctx.db, editor, first, storage)).toBeTruthy();
  const rename = await catalog.updateRecord(editor, "categories", cat.id, {
    name: "Tea renamed",
    revision: cat.revision,
  });
  expect(rename.imageAssetId).toBe(first);
  await expect(
    catalog.updateRecord(editor, "categories", cat.id, {
      name,
      revision: cat.revision,
      imageAssetId: replacement,
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const updated = await catalog.updateRecord(editor, "categories", cat.id, {
    name,
    revision: rename.revision,
    imageAssetId: replacement,
  });
  expect(updated.imageAssetId).toBe(replacement);
  await expect(readPhoto(ctx.db, editor, first, storage)).rejects.toMatchObject(
    { status: 404 },
  );
  const reset = await catalog.updateRecord(owner, "categories", cat.id, {
    name,
    revision: updated.revision,
    imageAssetId: null,
  });
  expect(reset).toMatchObject({
    imageAssetId: null,
    automaticPhotoSrc: "/images/pos-products/kybo-tea.webp",
  });
  await expect(
    catalog.createRecord(owner, "products", {
      ...productFields,
      imageAssetId: first,
    }),
  ).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
  const restored = await catalog.updateRecord(editor, "categories", cat.id, {
    name,
    revision: reset.revision,
    imageAssetId: first,
  });
  expect(restored.imageAssetId).toBe(first);
});
it("rejects foreign drafts, deleting uploads and reuse across both owner kinds, including simultaneous saves", async () => {
  const imageAssetId = await upload();
  const create = (name: string) =>
    catalog.createRecord(owner, "categories", { name, imageAssetId });
  await expect(
    catalog.createRecord(editor, "categories", {
      name: "Foreign",
      imageAssetId,
    }),
  ).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
  const attempts = await Promise.allSettled([create("One"), create("Two")]);
  expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  expect(attempts.find((a) => a.status === "rejected")).toMatchObject({
    reason: { code: "IMAGE_UNAVAILABLE" },
  });
  await expect(
    catalog.createRecord(owner, "products", { ...productFields, imageAssetId }),
  ).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
  const productImage = await upload();
  await catalog.createRecord(owner, "products", {
    ...productFields,
    imageAssetId: productImage,
  });
  await expect(
    catalog.createRecord(owner, "categories", {
      name: "Conflict",
      imageAssetId: productImage,
    }),
  ).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
  const deleting = await upload();
  await ctx.db
    .update(mediaAssets)
    .set({ deletingAt: new Date() })
    .where(eq(mediaAssets.id, deleting));
  await expect(
    catalog.createRecord(owner, "categories", {
      name: "Too late",
      imageAssetId: deleting,
    }),
  ).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
});
it("checks both actual references even for old unclaimed assets before cleaning abandoned and detached drafts", async () => {
  const categoryImage = await upload(),
    productImage = await upload(),
    abandoned = await upload(),
    detached = await upload();
  await ctx.db
    .insert(productCategories)
    .values({ name: "Archived", archivedAt: old, imageAssetId: categoryImage });
  await ctx.db
    .insert(products)
    .values({ name: "Legacy", imageAssetId: productImage });
  const cat = await catalog.createRecord(owner, "categories", {
    name: "Detached",
    imageAssetId: detached,
  });
  await catalog.updateRecord(owner, "categories", cat.id, {
    name: cat.name,
    revision: cat.revision,
    imageAssetId: null,
  });
  expect(await cleanPhotos(ctx.db, storage, false)).not.toContainEqual({
    id: detached,
    action: "candidate",
  });
  const result = await cleanPhotos(
    ctx.db,
    storage,
    true,
    new Date(Date.now() + 8 * 86400000),
  );
  for (const id of [categoryImage, productImage]) {
    expect(result.map((r) => r.id)).not.toContain(id);
    expect(storage.delete).not.toHaveBeenCalledWith(id);
    expect(await readPhoto(ctx.db, editor, id, storage)).toBeTruthy();
  }
  for (const id of [abandoned, detached])
    expect(result).toContainEqual({ id, action: "delete" });
});
it("prevents a category save while cleanup is deleting its abandoned upload", async () => {
  const id = await upload();
  const deleting = Promise.withResolvers<void>();
  const releaseDelete = Promise.withResolvers<void>();
  const cleanup = cleanPhotos(
    ctx.db,
    {
      ...storage,
      async delete(key) {
        if (key === id) {
          deleting.resolve();
          await releaseDelete.promise;
        }
      },
    },
    true,
  );
  try {
    await deleting.promise;
    await expect(
      catalog.createRecord(owner, "categories", {
        name: "Too late to publish",
        imageAssetId: id,
      }),
    ).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
    await expect(readPhoto(ctx.db, owner, id, storage)).rejects.toMatchObject({
      status: 404,
    });
  } finally {
    releaseDelete.resolve();
    await cleanup;
  }
});

it("keeps the current photo when a PATCH supplies the same image UUID in uppercase", async () => {
  const id = await upload(owner.id, "ab445519-a6bf-4fb2-9184-abc98a06a19a");
  const category = await catalog.createRecord(owner, "categories", {
    name: "Original spelling",
    imageAssetId: id,
  });
  const updated = await catalog.updateRecord(
    editor,
    "categories",
    category.id,
    {
      name: "Renamed",
      revision: category.revision,
      imageAssetId: id.toUpperCase(),
    },
  );
  expect(updated).toMatchObject({
    name: "Renamed",
    imageAssetId: id,
    revision: category.revision + 1,
  });
});

it("replaces and restores an owned category photo through uppercase record and image UUIDs", async () => {
  const [category] = await ctx.db
    .insert(productCategories)
    .values({
      id: "cc6c0200-8f8e-44f8-a01c-deadfdad0001",
      name: "Case variants",
    })
    .returning();
  const first = await upload(),
    replacement = await upload(editor.id);
  const pathId = category.id.toUpperCase();
  const save = (actor: typeof owner, revision: number, imageAssetId: string) =>
    catalog.updateRecord(actor, "categories", pathId, {
      revision,
      imageAssetId: imageAssetId.toUpperCase(),
      name: category.name,
    });
  const initial = await save(owner, category.revision, first);
  const replaced = await save(editor, initial.revision, replacement);
  expect(replaced.imageAssetId).toBe(replacement);
  const restored = await save(editor, replaced.revision, first);
  expect(restored).toMatchObject({
    id: category.id,
    imageAssetId: first,
    revision: replaced.revision + 1,
  });
});
