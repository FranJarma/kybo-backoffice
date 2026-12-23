import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { createDataModelTestContext } from "./helpers/data-model-database";
import * as s from "../src/db/schema";
import type { Actor } from "../src/lib/access";
import {
  registerDocument,
  invoiceHistory,
  auditPeriod,
  invoiceOptions,
  documentPhoto,
} from "../src/modules/pricing/invoice-service";
const actor: Actor = { id: randomUUID(), role: "admin" };
let fx: Awaited<ReturnType<typeof createDataModelTestContext>>;
beforeAll(async () => {
  fx = await createDataModelTestContext();
  const { db } = fx;
  const journal = JSON.parse(
    await readFile("drizzle/meta/_journal.json", "utf8"),
  );
  for (const row of journal.entries.slice(38, 51))
    await fx.client.exec(await readFile("drizzle/" + row.tag + ".sql", "utf8"));
  actor.branchId = fx.mapping.initialBranch.id;
  await db
    .insert(s.user)
    .values({ id: actor.id, name: "Admin", email: "admin@example.invalid" });
  await db
    .insert(s.operationalUsers)
    .values({ userId: actor.id, role: "admin" });
}, 90000);
afterAll(async () => await fx?.close());
it("registra una sola recepción, separa compras históricas y gastos y protege los comprobantes", async () => {
  const { db } = fx;
  const [vendor] = await db
    .insert(s.suppliers)
    .values({ name: "Cosalta" })
    .returning();
  const [item] = await db
    .insert(s.items)
    .values({
      code: "TEST-MILK",
      name: "Leche",
      baseUnit: "ml",
      class: "food",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  const day = "2026-10-01";
  const input = {
    id: randomUUID(),
    day,
    kind: "receipt",
    vendor: "Cosalta",
    supplierId: vendor.id,
    locationId: fx.mapping.initialLocation.id,
    number: "A01",
    concept: "",
    total: "20400",
    shipping: "120",
    lines: [{ itemId: item.id, unit: "ml", quantity: "12", amount: "20280" }],
  };
  const options = await invoiceOptions(db, actor);
  expect(options.vendors).toContainEqual({ name: "Cosalta", id: vendor.id });
  await expect(
    registerDocument(db, actor, { ...input, total: "10400" }),
  ).rejects.toThrow(/coincidir/);
  await registerDocument(db, actor, input);
  await expect(
    registerDocument(db, actor, {
      ...input,
      id: randomUUID(),
      number: " a01 ",
    }),
  ).rejects.toThrow(/figura/);
  const archive = {
    ...input,
    id: randomUUID(),
    number: "A02",
    kind: "historical",
  };
  const photo = (
    await sharp({
      create: { width: 120, height: 140, channels: 3, background: "white" },
    })
      .png()
      .toBuffer()
  ).toString("base64");
  const images = new Map<string, Buffer>();
  const storage = {
    async put(k: string, v: Buffer) {
      images.set(k, v);
    },
    async delete(k: string) {
      images.delete(k);
    },
    async get(k: string) {
      return images.has(k)
        ? new Response(new Uint8Array(images.get(k)!)).body
        : null;
    },
  };
  await registerDocument(db, actor, { ...archive, photo }, storage);
  expect(await documentPhoto(db, actor, archive.id, storage)).toBeTruthy();
  await expect(
    documentPhoto(db, { ...actor, role: "staff" }, archive.id, storage),
  ).rejects.toThrow();
  await expect(
    registerDocument(
      db,
      actor,
      { ...input, id: randomUUID(), number: "A03", photo },
      storage,
    ),
  ).rejects.toThrow(/figura/);
  expect(images.size).toBe(1);
  await registerDocument(db, actor, {
    ...archive,
    id: randomUUID(),
    kind: "expense",
    concept: "Luz",
    number: "E1",
    lines: [],
    shipping: "0",
  });
  expect(await db.select().from(s.inventoryValuations)).toContainEqual(
    expect.objectContaining({
      itemId: item.id,
      quantity: "12000.000000",
      value: "20400.000000",
    }),
  );
  expect(await db.select().from(s.purchaseReceipts)).toHaveLength(1);
  expect(await invoiceHistory(db, actor, day, day)).toHaveLength(3);
  const audit = await auditPeriod(db, actor, day, day);
  expect(audit.invoices.filter((i) => i.kind === "receipt")).toHaveLength(1);
  expect(audit.groups).toEqual([]);
}, 30000);
