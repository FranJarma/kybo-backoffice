import { ingredientHistory } from "@/modules/pricing/price-history";
import { eq } from "drizzle-orm";
import {
  readCosting,
  previewCosting,
  saveCosting,
} from "@/modules/pricing/costing-service";
import { createInventoryService } from "@/modules/inventory/service";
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
  await fx.client.exec(
    await readFile("drizzle/0011_item_sourcing.sql", "utf8"),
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
      unitCost: "1.35",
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
  const history = await ingredientHistory(db, actor, item.id);
  expect(history.average).toBe("1700.000000");
  expect(history.purchases).toHaveLength(2);
  expect(history.purchases.find((x) => x.historical)?.photoId).toBe(archive.id);
  expect(history.purchases.every((p) => p.price === "1700.000000")).toBe(true);
  await expect(
    ingredientHistory(db, { ...actor, role: "manager" }, item.id),
  ).rejects.toMatchObject({ status: 403 });
  const snapshot = await readCosting(db, actor);
  expect(snapshot.items.find((i) => i.id === item.id)?.cost).toBe("1.350000");
  const proposal = {
    revision: snapshot.revision,
    settings: {
      ...snapshot.settings,
      local: [
        { itemId: item.id, currency: "ARS", amount: "20400", quantity: "12" },
      ],
    },
  };
  const preview = await previewCosting(db, actor, proposal);
  expect(preview.changes).toMatchObject([
    { name: "Leche", before: "1350.000000", after: "1700.000000" },
  ]);
  expect((await ingredientHistory(db, actor, item.id)).revisions).toHaveLength(
    0,
  );
  await expect(saveCosting(db, actor, proposal)).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    saveCosting(db, actor, {
      ...proposal,
      confirmation: preview.confirmation,
      settings: {
        ...proposal.settings,
        local: [{ ...proposal.settings.local[0], amount: "30000" }],
      },
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    previewCosting(db, { ...actor, role: "staff" }, proposal),
  ).rejects.toMatchObject({ status: 403 });
  const commit = { ...proposal, confirmation: preview.confirmation };
  await saveCosting(db, actor, commit);
  await expect(saveCosting(db, actor, commit)).rejects.toMatchObject({
    status: 409,
  });
  const standard = {
    requestId: randomUUID(),
    receivedOn: day,
    documentNumber: "P-02",
    supplierId: vendor.id,
    locationId: input.locationId,
    lines: [
      { itemId: item.id, quantity: "1000", unitPrice: "2" },
      { itemId: item.id, quantity: "1000", unitPrice: "1,8" },
    ],
  };
  const service = createInventoryService(db);
  await service.receive(actor, standard);
  await service.receive(actor, standard);
  const fresh = await ingredientHistory(db, actor, item.id);
  expect(fresh.purchases).toHaveLength(3);
  expect(fresh.purchases.find((p) => p.number === "P-02")?.price).toBe(
    "1900.000000",
  );
  expect(fresh.revisions).toMatchObject([
    { revision: 1, price: "1700.000000" },
  ]);
  expect(fresh.average).toBe("1728.571429");
  expect(
    (await readCosting(db, actor)).items.find((i) => i.id === item.id)?.cost,
  ).toEqual("1.350000");
  const [second] = await db
    .insert(s.branches)
    .values({
      code: "KY-ALT",
      name: "Sucursal alternativa",
      timeZone: "America/Argentina/Buenos_Aires",
    })
    .returning();
  const other = await ingredientHistory(
    db,
    { ...actor, branchId: second.id },
    item.id,
  );
  expect(other.purchases).toEqual([]);
  expect(other.revisions).toEqual([]);
}, 30000);

it("recuerda sólo lo confirmado en la sucursal, corrige sin reescribir compras y protege las vinculaciones", async () => {
  const { db } = fx;
  const [supplier] = await db
    .insert(s.suppliers)
    .values({ name: "Lácteos del Norte" })
    .returning();
  const [item] = await db
    .insert(s.items)
    .values({
      code: "TEST-LEARN",
      name: "Yogur",
      baseUnit: "ml",
      class: "food",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  await db.insert(s.purchasePresentations).values({
    supplierId: supplier.id,
    itemId: item.id,
    name: "Pack x 6",
    baseQuantity: "6000.000000",
  });
  const [branch] = await db
    .insert(s.branches)
    .values({
      code: "KY-OTHER",
      name: "Otro local",
      timeZone: "America/Argentina/Buenos_Aires",
    })
    .returning();
  const entry = (number: string, size: string, quantity: string) => ({
    id: randomUUID(),
    kind: "historical",
    vendor: "LACTEOS DEL NORTE",
    day: "2026-09-10",
    number,
    concept: "",
    shipping: "",
    total: "1000",
    lines: [
      {
        itemId: item.id,
        unit: "ml",
        amount: "1000",
        quantity,
        learn: { label: "2 YOG ENT", packs: "2", size },
      },
    ],
  });
  await expect(
    registerDocument(db, actor, entry("M0", "6", "10")),
  ).rejects.toThrow(/contenido/);
  await expect(
    invoiceOptions(db, { ...actor, role: "manager" }),
  ).rejects.toMatchObject({ status: 403 });
  expect((await invoiceOptions(db, actor)).links).toEqual([]);
  await registerDocument(db, actor, entry("M1", "6", "12"));
  const options = await invoiceOptions(db, actor);
  expect(options.presentations).toContainEqual(
    expect.objectContaining({ itemId: item.id, name: "Pack x 6" }),
  );
  expect(options.links).toEqual([
    {
      scope: "supplier:" + supplier.id,
      key: "yog ent",
      itemId: item.id,
      unit: "ml",
      size: "6",
    },
  ]);
  await expect(
    registerDocument(db, actor, entry("M1", "4", "8")),
  ).rejects.toMatchObject({ status: 409 });
  expect((await invoiceOptions(db, actor)).links).toEqual(options.links);
  await registerDocument(db, actor, {
    ...entry("M2", "4", "8"),
    kind: "receipt",
    supplierId: supplier.id,
    locationId: fx.mapping.initialLocation.id,
  });
  expect((await invoiceOptions(db, actor)).links).toMatchObject([
    { size: "4" },
  ]);
  expect(
    (await invoiceOptions(db, { ...actor, branchId: branch.id })).links,
  ).toEqual([]);
  const history = await invoiceHistory(db, actor, "2026-09-10", "2026-09-10");
  expect(history.find((d) => d.number === "M1")?.lines[0].link?.size).toBe("6");
});

it("guarda la compra, el pago y el saldo juntos y evita pagos duplicados o desactualizados", async () => {
  const { db } = fx;
  const [vendor] = await db
    .insert(s.suppliers)
    .values({ name: "Mayorista pagos" })
    .returning();
  const [item] = await db
    .insert(s.items)
    .values({
      name: "Lata test",
      code: "LATA-PAY",
      baseUnit: "unit",
      class: "beverage",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  const [external, cash, archived] = await db
    .insert(s.paymentMethods)
    .values([
      { name: "Transferencia test", kind: "other" },
      { name: "Efectivo test", kind: "cash" },
      { name: "Método inactivo", kind: "other", archivedAt: new Date() },
    ])
    .returning();
  const options = await invoiceOptions(db, actor);
  expect(options.paymentMethods).toContainEqual({
    id: external.id,
    name: external.name,
    kind: "other",
  });
  expect(options.paymentMethods.some((m) => m.id === archived.id)).toBe(false);
  const day = options.today;
  const payment = {
    status: "partial",
    amount: "500,20",
    source: "external",
    paymentMethodId: external.id,
    paidOn: day,
    reference: " Transferencia 902 ",
  };
  const order = (number: string) => ({
    id: randomUUID(),
    day,
    kind: "receipt",
    vendor: vendor.name,
    supplierId: vendor.id,
    locationId: fx.mapping.initialLocation.id,
    number,
    concept: "",
    total: "1620,50",
    shipping: "20,50",
    lines: [{ itemId: item.id, unit: "unit", quantity: "2", amount: "1600" }],
  });
  const list = async () =>
    (await invoiceHistory(db, actor, day, day)).filter(
      (x) => x.vendor === vendor.name,
    );
  const partial = { ...order("PART"), payment };
  await registerDocument(db, actor, partial);
  const [first] = await list();
  expect(first).toMatchObject({
    paidAmount: "500.20",
    total: "1620.50",
    receiptId: expect.any(String),
  });
  const payments = () =>
    db
      .select()
      .from(s.purchasePayments)
      .where(eq(s.purchasePayments.receiptId, first.receiptId!));
  expect(await payments()).toMatchObject([
    {
      source: "external",
      target: "supplier",
      amount: "500.20",
      reference: "Transferencia 902",
    },
  ]);
  await expect(registerDocument(db, actor, partial)).rejects.toMatchObject({
    status: 409,
  });
  expect(await payments()).toHaveLength(1);
  const service = createInventoryService(db);
  const rest = {
    requestId: randomUUID(),
    amount: "1120,30",
    expectedBalance: "1120,30",
    source: "external",
    paymentMethodId: external.id,
    paidOn: day,
  };
  await expect(
    service.pay(actor, first.receiptId!, { ...rest, expectedBalance: "1200" }),
  ).rejects.toMatchObject({ status: 409 });
  await service.pay(actor, first.receiptId!, rest);
  await service.pay(actor, first.receiptId!, rest);
  expect(await payments()).toHaveLength(2);
  expect((await list())[0].paidAmount).toBe("1620.50");
  const paid = {
    ...order("FULL"),
    payment: { ...payment, status: "paid", amount: "1620,50" },
  };
  await registerDocument(db, actor, paid);
  await registerDocument(db, actor, order("PEND"));
  expect((await list()).find((x) => x.number === "FULL")?.paidAmount).toBe(
    "1620.50",
  );
  expect((await list()).find((x) => x.number === "PEND")?.paidAmount).toBe(
    "0.00",
  );
  for (const change of [
    { amount: "0" },
    { amount: "1620,50" },
    { amount: "1621" },
    { status: "paid" },
    { paidOn: "2099-01-01" },
    { paymentMethodId: archived.id },
    { source: "cash" },
  ]) {
    await expect(
      registerDocument(db, actor, {
        ...order("INVALID"),
        payment: { ...payment, ...change },
      }),
    ).rejects.toThrow();
  }
  await expect(
    registerDocument(db, actor, {
      ...order("HIST"),
      kind: "historical",
      payment,
    }),
  ).rejects.toThrow();
  await expect(
    registerDocument(db, actor, {
      ...order("EXP"),
      kind: "expense",
      shipping: "",
      lines: [],
      concept: "Luz",
      payment,
    }),
  ).rejects.toThrow();
  await expect(
    registerDocument(
      db,
      { ...actor, role: "staff" },
      { ...order("DENY"), payment },
    ),
  ).rejects.toMatchObject({ status: 403 });
  expect(await list()).toHaveLength(3);
  const branchId = actor.branchId!;
  const drawer = { ...payment, source: "cash", paymentMethodId: cash.id };
  await db
    .insert(s.cashSettings)
    .values({ branchId, activatedAt: new Date() })
    .onConflictDoUpdate({
      target: s.cashSettings.branchId,
      set: { activatedAt: new Date() },
    });
  const purchase = { ...order("DRAWER"), payment: drawer };
  await expect(registerDocument(db, actor, purchase)).rejects.toMatchObject({
    code: "CASH_CLOSED",
  });
  const [session] = await db
    .insert(s.cashSessions)
    .values({
      branchId,
      openedBy: actor.id,
      businessDate: day,
      openingCash: "1000.00",
      timeZone: "America/Argentina/Buenos_Aires",
      closeTime: "23:00",
    })
    .returning();
  await db.insert(s.cashMovements).values({
    branchId,
    sessionId: session.id,
    actorId: actor.id,
    amount: "1000.00",
    kind: "opening",
    concept: "Fondo",
    methodName: "Efectivo",
    methodKind: "cash",
    sourceType: "opening",
    sourceId: session.id,
  });
  const stock = async () =>
    (
      await db
        .select()
        .from(s.inventoryValuations)
        .where(eq(s.inventoryValuations.itemId, item.id))
    )[0].quantity;
  await expect(
    registerDocument(db, actor, {
      ...purchase,
      payment: { ...drawer, amount: "1200" },
    }),
  ).rejects.toMatchObject({ code: "CASH_INSUFFICIENT" });
  expect(await stock()).toBe("6.000000");
  expect(await list()).toHaveLength(3);
  await registerDocument(db, actor, purchase);
  await expect(registerDocument(db, actor, purchase)).rejects.toMatchObject({
    status: 409,
  });
  expect(await stock()).toBe("8.000000");
  expect(
    await db
      .select()
      .from(s.cashMovements)
      .where(eq(s.cashMovements.sourceType, "purchase-payment")),
  ).toMatchObject([{ amount: "-500.20", kind: "supplier" }]);
}, 30000);

it("cotiza una importación, exige revisión y conserva historial y compras al alternar el método", async () => {
  const { db } = fx;
  const [item] = await db
    .insert(s.items)
    .values({
      code: "PERLAS-EXPLOSIVAS-PRUEBA",
      name: "Perlas de prueba",
      unitCost: "12",
      baseUnit: "g",
      class: "food",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  const snapshot = await readCosting(db, actor);
  const settings = {
    ...snapshot.settings,
    rate: "168",
    pearlsBobPerKg: "82,50",
    shipments: [
      {
        boxes: "",
        freight: "3000",
        domesticFreight: "900",
        otherCosts: "100",
        lines: [
          {
            itemId: "all-pearls",
            quantity: "2",
            currency: "BOB",
            amount: "165",
          },
        ],
      },
    ],
    importCosts: [
      { itemId: "all-pearls", mode: "final", arsPerUnit: "25.000" },
    ],
  };
  const request = { settings, revision: snapshot.revision };
  const review = await previewCosting(db, actor, request);
  expect(review.changes).toContainEqual(
    expect.objectContaining({
      id: item.id,
      after: "25000.000000",
      source: "final",
    }),
  );
  await expect(
    previewCosting(db, { ...actor, role: "staff" }, request),
  ).rejects.toMatchObject({ status: 403 });
  await expect(saveCosting(db, actor, request)).rejects.toMatchObject({
    status: 409,
  });
  const automatic = {
    ...settings,
    importCosts: [{ itemId: "all-pearls", mode: "shipment" }],
  };
  await expect(
    saveCosting(db, actor, {
      ...request,
      settings: automatic,
      confirmation: review.confirmation,
    }),
  ).rejects.toMatchObject({ status: 409 });
  const saved = await saveCosting(db, actor, {
    ...request,
    confirmation: review.confirmation,
  });
  expect((await readCosting(db, actor)).settings).toEqual(settings);
  const next = { revision: saved.revision, settings: automatic };
  const checked = await previewCosting(db, actor, next);
  expect(checked.changes).toContainEqual(
    expect.objectContaining({
      id: item.id,
      before: "25000.000000",
      after: "15860.000000",
      source: "shipment",
    }),
  );
  const shipment = await saveCosting(db, actor, {
    ...next,
    confirmation: checked.confirmation,
  });
  const byBox = {
    revision: shipment.revision,
    settings: {
      ...settings,
      boxPrice: "150000",
      importCosts: [
        { itemId: "all-pearls", mode: "box", kgPerBox: "24", freightArs: "" },
      ],
    },
  };
  const boxReview = await previewCosting(db, actor, byBox);
  expect(boxReview.changes).toContainEqual(
    expect.objectContaining({
      id: item.id,
      before: "15860.000000",
      after: "20110.000000",
      source: "box",
    }),
  );
  await expect(saveCosting(db, actor, byBox)).rejects.toMatchObject({
    status: 409,
  });
  await saveCosting(db, actor, {
    ...byBox,
    confirmation: boxReview.confirmation,
  });
  expect((await readCosting(db, actor)).settings).toEqual(byBox.settings);
  const history = await ingredientHistory(db, actor, item.id);
  expect(history.revisions).toMatchObject([
    { price: "20110.000000", source: "box" },
    { price: "15860.000000", source: "shipment" },
    { price: "25000.000000", source: "final" },
  ]);
  expect(history.purchases).toEqual([]);
  expect(history.stock).toBeNull();
});
