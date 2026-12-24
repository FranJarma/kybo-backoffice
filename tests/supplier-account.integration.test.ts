import { it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { createDataModelTestContext } from "./helpers/data-model-database";
import * as s from "@/db/schema";
import type { Actor } from "@/lib/access";
import {
  supplierAccounts,
  readProof,
} from "@/modules/inventory/supplier-statement";
import { recordAccountEntry } from "@/modules/inventory/supplier-actions";
import { createInventoryService } from "@/modules/inventory/service";
import {
  allocate,
  outstanding,
  plusDays,
  accountSheets,
  urgency,
} from "@/modules/inventory/supplier-account";
import { workbook } from "@/lib/xlsx";
const actor: Actor = { id: randomUUID(), role: "admin" };
let fx: Awaited<ReturnType<typeof createDataModelTestContext>>;
let today: string, methodId: string, cashId: string, itemId: string;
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
const account = async (id: string) =>
  (await supplierAccounts(fx.db, actor)).accounts.find((a) => a.id === id)!;
const vendor = async (name: string) =>
  (await fx.db.insert(s.suppliers).values({ name }).returning())[0].id;
const post = (supplierId: string, body: object) =>
  recordAccountEntry(
    fx.db,
    actor,
    { requestId: randomUUID(), supplierId, ...body },
    storage,
  );
const receive = (supplierId: string, n: string, carrier?: string) =>
  createInventoryService(fx.db).receive(actor, {
    requestId: randomUUID(),
    supplierId,
    receivedOn: today,
    locationId: fx.mapping.initialLocation.id,
    documentNumber: n,
    lines: [{ itemId, quantity: "1", unitPrice: "100,50" }],
    ...(carrier
      ? { shipping: { amount: "40", supplierId: carrier, allocation: "value" } }
      : {}),
  });
const pay = (amount: string) => ({
  day: today,
  kind: "payment",
  amount,
  methodId,
  source: "external",
  reference: "Transferencia 802",
});
beforeAll(async () => {
  fx = await createDataModelTestContext();
  const { db } = fx;
  const journal = JSON.parse(
    await readFile("drizzle/meta/_journal.json", "utf8"),
  );
  await fx.client.exec(
    await readFile("drizzle/0011_item_sourcing.sql", "utf8"),
  );
  for (const row of journal.entries.slice(38, 52))
    await fx.client.exec(await readFile("drizzle/" + row.tag + ".sql", "utf8"));
  actor.branchId = fx.mapping.initialBranch.id;
  await db
    .insert(s.user)
    .values({ id: actor.id, name: "Admin", email: "account@example.invalid" });
  await db
    .insert(s.operationalUsers)
    .values({ userId: actor.id, role: "admin" });
  const [ext, cash] = await db
    .insert(s.paymentMethods)
    .values([
      { name: "Transferencia", kind: "transfer" },
      { name: "Efectivo", kind: "cash" },
    ])
    .returning();
  methodId = ext.id;
  cashId = cash.id;
  itemId = (
    await db
      .insert(s.items)
      .values({
        name: "Lata",
        code: "AR1",
        baseUnit: "unit",
        class: "beverage",
        purchasable: true,
        recipeUsable: true,
      })
      .returning()
  )[0].id;
  today = (await supplierAccounts(db, actor)).today;
}, 90000);
afterAll(async () => await fx?.close());
it("separa el flete, respeta los plazos y concilia pagos múltiples con Compras y los anticipos", async () => {
  const id = await vendor("Cosalta"),
    carrier = await vendor("Fletes");
  await post(id, { kind: "terms", days: 6 });
  const r1 = await receive(id, "F1", carrier);
  const r2 = await receive(id, "F2", id);
  const snapshot = await account(id);
  expect(snapshot).toMatchObject({
    bought: "241.00",
    due: "241.00",
    soon: "241.00",
    undated: 0,
  });
  expect((await account(carrier)).due).toBe("40.00");
  await post(id, { kind: "terms", days: 12 });
  await post(id, { kind: "due", targetId: r1.id, dueOn: plusDays(today, -1) });
  const a = await account(id);
  expect(a.overdue).toBe("100.50");
  expect(a.soon).toBe("140.50");
  const batch = {
    ...pay("120.55"),
    requestId: randomUUID(),
    parts: allocate(outstanding(a), "120.55"),
  };
  await post(id, batch);
  await post(id, batch);
  await expect(post(id, { ...batch, requestId: randomUUID() })).rejects.toThrow(
    /saldo/,
  );
  const svc = createInventoryService(fx.db);
  expect((await svc.getReceipt(actor, r1.id)).balanceDue).toBe("0.00");
  expect((await svc.getReceipt(actor, r2.id)).balanceDue).toBe("120.45");
  const after = await account(id);
  expect(after).toMatchObject({ paid: "120.55", due: "120.45", net: "120.45" });
  expect(after.movements.filter((m) => m.label === "Pago")).toHaveLength(1);
  const freight = (await account(carrier)).bills;
  await post(carrier, { ...pay("40.00"), parts: allocate(freight, "40.00") });
  expect((await svc.getReceipt(actor, r1.id)).shippingBalanceDue).toBe("0.00");
  await svc.pay(actor, r2.id, {
    requestId: randomUUID(),
    amount: "20,45",
    paymentMethodId: methodId,
    source: "external",
    paidOn: today,
  });
  expect((await account(id)).due).toBe("100.00");
  const [order] = await fx.db
    .insert(s.purchaseOrders)
    .values({
      branchId: actor.branchId!,
      supplierId: id,
      supplierName: "Cosalta",
      orderedOn: today,
      state: "ordered",
      actorId: actor.id,
    })
    .returning();
  await fx.db.insert(s.purchaseAdvances).values({
    orderId: order.id,
    actorId: actor.id,
    supplierId: id,
    branchId: actor.branchId!,
    source: "external",
    methodKind: "transfer",
    paymentMethodId: methodId,
    paymentMethodName: "Transferencia",
    amount: "30.00",
    paidOn: today,
  });
  const withAdvance = await account(id);
  expect(withAdvance).toMatchObject({
    net: "70.00",
    available: "30.00",
    due: "100.00",
  });
  await expect(
    post(id, {
      kind: "apply",
      targetId: withAdvance.credits[0].id,
      expectedCredit: "30.00",
      amount: "30.00",
      parts: allocate(outstanding(withAdvance), "30.00"),
    }),
  ).rejects.toThrow(/reservado/);
  expect(workbook(accountSheets([withAdvance], today)).length).toBeGreaterThan(
    1000,
  );
  expect(urgency(plusDays(today, 7), today)).toBe("later");
}, 30000);
it("registra una sola apertura, aplica créditos sin caja, evita notas duplicadas y protege comprobantes", async () => {
  const id = await vendor("Bebidas");
  const opening = {
    kind: "opening",
    day: today,
    reference: "Inicial",
    amount: "50.20",
    dueOn: null,
  };
  const stock = async () =>
    (
      await fx.db
        .select()
        .from(s.inventoryValuations)
        .where(eq(s.inventoryValuations.itemId, itemId))
    )[0]?.quantity;
  const before = await stock();
  await post(id, opening);
  await expect(post(id, opening)).rejects.toThrow(/inicial/);
  expect(await stock()).toEqual(before);
  const r = await receive(id, "C1");
  const credit = {
    kind: "credit",
    day: today,
    reference: "NC-01",
    amount: "70.20",
  };
  const c = await post(id, credit);
  await expect(post(id, { ...credit, reference: "nc-01" })).rejects.toThrow(
    /nota/,
  );
  const a = await account(id);
  expect(a).toMatchObject({
    available: "70.20",
    net: "80.50",
    due: "150.70",
    paid: "0.00",
  });
  const docs = [...a.bills].sort((a, b) => a.target.localeCompare(b.target));
  await post(id, {
    kind: "apply",
    targetId: c.id,
    expectedCredit: "70.20",
    parts: allocate(docs, "70.20"),
    amount: "70.20",
  });
  const after = await account(id);
  expect(after).toMatchObject({
    available: "0.00",
    due: "80.50",
    net: "80.50",
    paid: "0.00",
  });
  const detail = await createInventoryService(fx.db).getReceipt(actor, r.id);
  expect(detail.appliedCredits).toMatchObject([{ amount: "20.00" }]);
  expect(detail.payments).toHaveLength(0);
  const adv = await post(id, { ...pay("100.15"), kind: "advance" });
  const photo = (
    await sharp({
      create: { width: 40, height: 40, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer()
  ).toString("base64");
  const proof = {
    kind: "proof",
    targetId: adv.id,
    photo,
    requestId: randomUUID(),
  };
  const proofRow = await post(id, proof);
  await post(id, proof);
  expect(images.size).toBe(1);
  expect(await readProof(fx.db, actor, proofRow.id, storage)).toBeTruthy();
  await expect(
    readProof(fx.db, { ...actor, role: "staff" }, proofRow.id, storage),
  ).rejects.toThrow();
  await expect(
    supplierAccounts(fx.db, { ...actor, branchId: randomUUID() }),
  ).rejects.toThrow();
  await expect(
    post(await vendor("Otro"), { ...proof, requestId: randomUUID() }),
  ).rejects.toThrow();
  expect(images.size).toBe(1);
  expect(await account(id)).toMatchObject({
    net: "-19.65",
    available: "100.15",
    paid: "100.15",
  });
}, 30000);
it("revierte el pago completo si falta efectivo y genera un solo egreso al saldar dos facturas", async () => {
  const id = await vendor("Pan");
  await receive(id, "E1");
  await receive(id, "E2");
  const branchId = actor.branchId!;
  await fx.db
    .insert(s.cashSettings)
    .values({ branchId, activatedAt: new Date() })
    .onConflictDoUpdate({
      target: s.cashSettings.branchId,
      set: { activatedAt: new Date() },
    });
  const before = await account(id);
  const payCash = (amount: string) => ({
    ...pay(amount),
    methodId: cashId,
    source: "cash",
    parts: allocate(before.bills, amount),
  });
  await expect(post(id, payCash("120.00"))).rejects.toThrow(/caja/);
  const [session] = await fx.db
    .insert(s.cashSessions)
    .values({
      branchId,
      openedBy: actor.id,
      businessDate: today,
      openingCash: "150.00",
      timeZone: "America/Argentina/Buenos_Aires",
      closeTime: "23:00",
    })
    .returning();
  await fx.db.insert(s.cashMovements).values({
    branchId,
    sessionId: session.id,
    actorId: actor.id,
    amount: "150.00",
    kind: "opening",
    concept: "Fondo",
    methodName: "Efectivo",
    methodKind: "cash",
    sourceType: "opening",
    sourceId: session.id,
  });
  await expect(post(id, payCash("160.00"))).rejects.toMatchObject({
    code: "CASH_INSUFFICIENT",
  });
  expect((await account(id)).due).toBe("201.00");
  const p = { ...payCash("130.45"), requestId: randomUUID() };
  await post(id, p);
  await post(id, p);
  expect((await account(id)).due).toBe("70.55");
  expect(
    await fx.db
      .select()
      .from(s.cashMovements)
      .where(eq(s.cashMovements.sourceType, "supplier-account")),
  ).toMatchObject([{ amount: "-130.45" }]);
}, 30000);
it("no cruza saldos entre proveedores y permite usar un crédito de apertura en partes", async () => {
  const source = await vendor("Saldo a favor"),
    other = await vendor("Otro saldo");
  const opening = {
    kind: "opening_credit",
    day: today,
    amount: "120.00",
    reference: "Cierre",
    dueOn: null,
  };
  const c = await post(source, opening);
  await receive(source, "A1");
  await receive(other, "B1");
  const initial = await account(source);
  const external = await account(other);
  const plan = {
    kind: "apply",
    targetId: c.id,
    amount: "55.25",
    expectedCredit: "120.00",
    parts: allocate(initial.bills, "55.25"),
  };
  await expect(post(other, plan)).rejects.toThrow(/crédito/);
  await expect(
    post(source, { ...plan, parts: allocate(external.bills, "55.25") }),
  ).rejects.toThrow(/saldo/);
  await expect(post(source, { ...plan, amount: "55.26" })).rejects.toThrow(
    /distribución/,
  );
  await expect(
    post(source, {
      ...pay("1.00"),
      day: plusDays(today, 1),
      parts: allocate(initial.bills, "1.00"),
    }),
  ).rejects.toThrow(/futura/);
  await post(source, plan);
  await expect(post(source, plan)).rejects.toThrow(/crédito/);
  expect(await account(source)).toMatchObject({
    due: "45.25",
    available: "64.75",
    net: "-19.50",
    paid: "0.00",
  });
  expect((await account(other)).due).toBe("100.50");
  await expect(
    recordAccountEntry(
      fx.db,
      { ...actor, role: "staff" },
      { requestId: randomUUID(), supplierId: other, ...opening },
    ),
  ).rejects.toThrow();
}, 30000);
