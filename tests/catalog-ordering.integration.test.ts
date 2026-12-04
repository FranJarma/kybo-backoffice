import { foreignNames, expectedNameOrder } from "./helpers/name-order-fixture";
import { nameOrderKeySql } from "@/db/name-order";
import { nameOrderKey } from "@/lib/name-order";
import { inArray } from "drizzle-orm";
import { beforeAll, afterAll, it, expect } from "vitest";
import { createDataModelTestContext } from "./helpers/data-model-database";
import { createCatalogService } from "../src/modules/catalog/service";
import { moveCatalogRecord } from "../src/modules/catalog/ordering";
import { user, operationalUsers } from "../src/db/auth-schema";
import type { Actor } from "../src/lib/access";
import { catalogSortColumns } from "@/modules/catalog/list-order";
import { entities } from "@/modules/catalog/types";
import {
  customers,
  productCategories,
  paymentMethods,
} from "../src/db/business-schema";
let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
const actor: Actor = { id: "ordering-test", role: "admin" };
beforeAll(async () => {
  ctx = await createDataModelTestContext();
  await ctx.db
    .insert(user)
    .values({ id: actor.id, name: "Test", email: "ordering@test.invalid" });
  await ctx.db
    .insert(operationalUsers)
    .values({ userId: actor.id, role: "admin" });
});
afterAll(async () => {
  await ctx?.close();
});
function manualList(
  service: ReturnType<typeof createCatalogService>,
  entity: "products" | "categories",
) {
  return service.listRecords(actor, entity, "", false, false, "", "", {
    sort: "manual",
  });
}
it.each(["products", "categories"] as const)(
  "ordena %s automáticamente y conserva el orden al editar",
  async (entity) => {
    const service = createCatalogService(ctx.db);
    const fields = (name: string) =>
      entity === "products"
        ? { name, priceCounter: "1", pricePedidosYa: "", priceUberEats: "" }
        : { name };
    const a = await service.createRecord(actor, entity, fields("Zeta"));
    const b = await service.createRecord(actor, entity, fields("Alfa"));
    expect(Number(b.sortOrder)).toBeGreaterThan(Number(a.sortOrder));
    await moveCatalogRecord(ctx.db, actor, entity, b.id, {
      revision: b.revision,
      direction: "up",
    });
    let list = await manualList(service, entity);
    expect(list.rows.map((r) => r.id)).toEqual([b.id, a.id]);
    await expect(
      moveCatalogRecord(ctx.db, actor, entity, b.id, {
        revision: b.revision,
        direction: "up",
      }),
    ).rejects.toMatchObject({ status: 409 });
    const current = list.rows[0];
    await service.updateRecord(actor, entity, b.id, {
      ...fields("Alfa editado"),
      revision: current.revision,
    });
    list = await manualList(service, entity);
    expect(list.rows.map((r) => r.id)).toEqual([b.id, a.id]);
    const c = await service.createRecord(actor, entity, fields("Nuevo"));
    list = await manualList(service, entity);
    expect(list.rows.map((r) => r.id)).toEqual([b.id, a.id, c.id]);
    await expect(
      moveCatalogRecord(
        ctx.db,
        { id: "unauthorized", role: "staff" },
        entity,
        c.id,
        { revision: c.revision, direction: "up" },
      ),
    ).rejects.toMatchObject({ status: 403 });
  },
);
it("reordena empates antiguos, admite bajar y respeta los extremos", async () => {
  await ctx.db.update(productCategories).set({ sortOrder: 0 });
  const service = createCatalogService(ctx.db);
  const before = (await manualList(service, "categories")).rows;
  const second = before[1];
  await moveCatalogRecord(ctx.db, actor, "categories", second.id, {
    revision: second.revision,
    direction: "up",
  });
  let rows = (await manualList(service, "categories")).rows;
  expect(rows.map((r) => r.id)).toEqual([
    before[1].id,
    before[0].id,
    before[2].id,
  ]);
  await expect(
    moveCatalogRecord(ctx.db, actor, "categories", second.id, {
      revision: second.revision,
      direction: "up",
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await moveCatalogRecord(ctx.db, actor, "categories", rows[0].id, {
      revision: rows[0].revision,
      direction: "up",
    }),
  ).toEqual({ moved: false });
  await moveCatalogRecord(ctx.db, actor, "categories", rows[0].id, {
    revision: rows[0].revision,
    direction: "down",
  });
  rows = (await manualList(service, "categories")).rows;
  expect(rows.map((r) => r.id)).toEqual(before.map((r) => r.id));
});

it("permite arrastrar a una posición no adyacente y rechaza destinos desactualizados", async () => {
  const service = createCatalogService(ctx.db);
  let rows = (await manualList(service, "categories")).rows;
  const [first, , last] = rows;
  await moveCatalogRecord(ctx.db, actor, "categories", first.id, {
    revision: first.revision,
    targetId: last.id,
    targetRevision: last.revision,
    placement: "after",
  });
  rows = (await manualList(service, "categories")).rows;
  expect(rows.map((r) => r.id)).toEqual([rows[0].id, last.id, first.id]);
  expect(rows[0].id).not.toBe(first.id);
  await expect(
    moveCatalogRecord(ctx.db, actor, "categories", rows[0].id, {
      revision: rows[0].revision,
      targetId: last.id,
      targetRevision: last.revision,
      placement: "before",
    }),
  ).rejects.toMatchObject({ status: 409 });
  await moveCatalogRecord(ctx.db, actor, "categories", rows[2].id, {
    revision: rows[2].revision,
    targetId: rows[0].id,
    targetRevision: rows[0].revision,
    placement: "before",
  });
  expect((await manualList(service, "categories")).rows[0].id).toBe(first.id);
});

it("sorts the complete matching directory before the API page limit", async () => {
  const names = [
    "Óleo",
    "Ñandú",
    "Nuez",
    "A\u0301rbol",
    ...Array.from(
      { length: 102 },
      (_, i) => "Zeta " + String(i).padStart(3, "0"),
    ),
  ];
  await ctx.db
    .insert(productCategories)
    .values(
      names.map((name, i) => ({ name: "Página " + name, sortOrder: 200 - i })),
    );
  const service = createCatalogService(ctx.db);
  const page = (order = {}) =>
    service.listRecords(
      actor,
      "categories",
      "Página",
      false,
      false,
      "",
      "",
      order,
    );
  expect((await page()).rows.slice(0, 4).map((r) => r.name)).toEqual([
    "Página A\u0301rbol",
    "Página Nuez",
    "Página Ñandú",
    "Página Óleo",
  ]);
  expect((await page({ direction: "desc" })).rows[0].name).toBe(
    "Página Zeta 101",
  );
  expect((await page({ offset: 100 })).rows.map((r) => r.name)).toEqual(
    names.slice(-6).map((n) => "Página " + n),
  );
  expect((await page({ sort: "manual" })).rows[0].name).toBe("Página Zeta 101");
});

it("uses stable IDs for equivalent Spanish labels in either direction", async () => {
  const ids = [
    "00000000-0000-4000-8000-000000000007",
    "00000000-0000-4000-8000-000000000001",
  ];
  await ctx.db
    .insert(productCategories)
    .values(
      ids.map((id, i) => ({ id, name: i ? "Ties á" : "Ties A", sortOrder: 1 })),
    );
  const service = createCatalogService(ctx.db);
  for (const direction of ["asc", "desc"]) {
    const list = await service.listRecords(
      actor,
      "categories",
      "Ties",
      false,
      false,
      "",
      "",
      { direction },
    );
    expect(list.rows.map((r) => r.id)).toEqual([ids[1], ids[0]]);
  }
});
it("executes every whitelisted sort on its own entity", async () => {
  const service = createCatalogService(ctx.db);
  for (const entity of entities) {
    for (const sort of catalogSortColumns[entity]) {
      await expect(
        service.listRecords(actor, entity, "no match", false, false, "", "", {
          sort,
        }),
      ).resolves.toMatchObject({ total: 0 });
    }
  }
});

it("returns eligible cash references even when the unfiltered first page contains only cards", async () => {
  await ctx.db.insert(paymentMethods).values([
    ...Array.from({ length: 101 }, (_, i) => ({
      name: "Ref A " + i,
      kind: "card",
    })),
    { name: "Ref Óptimo", kind: "cash" },
    { name: "Ref Ñandú", kind: "cash" },
  ]);
  const service = createCatalogService(ctx.db);
  const list = await service.listRecords(
    actor,
    "payment-methods",
    "Ref ",
    false,
    false,
    "",
    "",
    { cashOnly: true },
  );
  expect(list.total).toBe(2);
  expect(list.rows.map((row) => row.name)).toEqual(["Ref Ñandú", "Ref Óptimo"]);
});

it("applies Spanish primary collation to foreign names before offset, with stable ID ties", async () => {
  const service = createCatalogService(ctx.db);
  await ctx.db.insert(customers).values(
    foreignNames.map((row) => ({
      ...row,
      name: "Orden internacional " + row.name,
    })),
  );
  const keys = await ctx.db
    .select({ name: customers.name, key: nameOrderKeySql(customers.name) })
    .from(customers)
    .where(
      inArray(
        customers.id,
        foreignNames.map((row) => row.id),
      ),
    );
  for (const { name, key } of keys) expect(key).toBe(nameOrderKey(name));
  for (const direction of ["asc", "desc"] as const) {
    const expected = expectedNameOrder(direction);
    for (const offset of [0, 3]) {
      const page = await service.listRecords(
        actor,
        "customers",
        "Orden internacional ",
        false,
        false,
        "",
        "",
        { direction, offset },
      );
      expect(page.rows.map((row) => row.id)).toEqual(expected.slice(offset));
    }
  }
});

it("reads an enriched catalog record by ID with catalog read permissions", async () => {
  const service = createCatalogService(ctx.db);
  const row = await service.createRecord(actor, "products", {
    name: "Por ID",
    priceCounter: "18,50",
    pricePedidosYa: "",
    priceUberEats: "",
  });
  expect(await service.getRecord(actor, "products", row.id)).toMatchObject({
    id: row.id,
    name: "Por ID",
    priceCounter: "18.50",
  });
  await expect(
    service.getRecord({ id: "unavailable", role: "staff" }, "products", row.id),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.getRecord(
      actor,
      "products",
      "11111111-1111-4111-8111-111111111111",
    ),
  ).rejects.toMatchObject({ status: 404 });
});
