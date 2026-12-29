import { ingredientHistory } from "@/modules/pricing/price-history";
import { readConsumption } from "@/modules/pricing/consumption-service";
import { createCatalogService } from "@/modules/catalog/service";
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
function ingredients(
  search: string,
  who = actor,
  options: { sort?: string; direction?: string; offset?: number } = {},
  scope = "ingredients",
) {
  return createCatalogService(fx.db).listRecords(
    who,
    "items",
    search,
    false,
    false,
    scope,
    "",
    options,
  );
}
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
  await fx.client.exec(
    await readFile("drizzle/0052_invoice_vat_fudo_payments.sql", "utf8"),
  );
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
  const opening = randomUUID(),
    closing = randomUUID();
  await db.insert(s.dailyInventoryCounts).values([
    {
      id: opening,
      branchId: actor.branchId!,
      businessDate: day,
      phase: "opening",
      actorId: actor.id,
      submittedAt: new Date(),
    },
    {
      id: closing,
      branchId: actor.branchId!,
      businessDate: day,
      phase: "closing",
      actorId: actor.id,
      submittedAt: new Date(),
    },
  ]);
  const counted = { itemId: item.id, name: item.name, baseUnit: item.baseUnit };
  await db.insert(s.dailyInventoryEntries).values([
    { ...counted, countId: opening, quantity: "5000", movementTotals: {} },
    {
      ...counted,
      countId: closing,
      quantity: "9000",
      movementTotals: { receipt: "12000.000000" },
    },
  ]);
  const control = await readConsumption(db, actor);
  expect(control.measurements).toContainEqual(
    expect.objectContaining({
      id: item.id,
      from: day,
      to: day,
      bought: "24000.000000",
      used: "20000.000000",
      problem: "",
    }),
  );
  expect((await readConsumption(db, actor, day, day)).measurements).toEqual(
    control.measurements,
  );
  await expect(
    readConsumption(db, { ...actor, role: "staff" }),
  ).rejects.toThrow();
  await expect(readConsumption(db, actor, day, "2026-09-30")).rejects.toThrow();
  expect(await db.select().from(s.purchaseReceipts)).toHaveLength(1);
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
  expect((await ingredients("Leche")).rows[0]).toMatchObject({
    unitCost: "1.350000",
    replacementCost: "1350.000000",
  });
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
  expect((await ingredients("Leche")).rows[0]).toMatchObject({
    unitCost: "1.350000",
    replacementCost: "1700.000000",
    replacementSource: "Costo local",
  });
  expect(
    (await createCatalogService(db).listRecords(actor, "items", "Leche"))
      .rows[0],
  ).not.toHaveProperty("replacementCost");
  expect(
    (await ingredients("Leche", { ...actor, role: "manager" })).rows[0],
  ).not.toHaveProperty("replacementCost");
  await expect(
    ingredients("Leche", { ...actor, branchId: randomUUID() }),
  ).rejects.toMatchObject({ status: 409 });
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
  expect(
    (await ingredients("Leche", { ...actor, branchId: second.id })).rows[0]
      .replacementCost,
  ).toBe("1350.000000");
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
  expect((await ingredients("Perlas de prueba")).rows[0]).toMatchObject({
    unitCost: "12.000000",
    replacementCost: "20110.000000",
    replacementSource: "Flete por caja",
  });
  const history = await ingredientHistory(db, actor, item.id);
  expect(history.revisions).toMatchObject([
    { price: "20110.000000", source: "box" },
    { price: "15860.000000", source: "shipment" },
    { price: "25000.000000", source: "final" },
  ]);
  expect(history.purchases).toEqual([]);
  expect(history.stock).toBeNull();
});

it("Factura A separa IVA del valor recibido y mantiene deuda y pagos por el bruto", async () => {
  const { db } = fx;
  const [vendor] = await db
    .insert(s.suppliers)
    .values({ name: "Proveedor IVA" })
    .returning();
  const [item] = await db
    .insert(s.items)
    .values({
      code: "TEST-VAT",
      name: "Leche A",
      baseUnit: "ml",
      class: "food",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  const method = (await invoiceOptions(db, actor)).paymentMethods.find(
    (m) => m.kind === "other",
  )!;
  const day = (await invoiceOptions(db, actor)).today;
  const purchase = {
    id: randomUUID(),
    day,
    kind: "receipt",
    vendor: vendor.name,
    supplierId: vendor.id,
    locationId: fx.mapping.initialLocation.id,
    number: "IVA A 1",
    concept: "",
    total: "1331",
    shipping: "100",
    vat: {
      basis: "net",
      rates: ["21.00"],
      rate: "21.00",
      shippingRate: "21.00",
      creditable: true,
      printed: "231",
    },
    lines: [{ itemId: item.id, unit: "ml", quantity: "1", amount: "1000" }],
    payment: {
      status: "partial",
      amount: "1200",
      paymentMethodId: method.id,
      source: "external",
      paidOn: day,
      reference: "Pago",
    },
  };
  await expect(
    registerDocument(db, actor, {
      ...purchase,
      vat: { ...purchase.vat, printed: "300" },
    }),
  ).rejects.toMatchObject({ status: 400 });
  await registerDocument(db, actor, purchase);
  const invoice = (await invoiceHistory(db, actor, day, day)).find(
    (d) => d.id === purchase.id,
  );
  expect(invoice).toMatchObject({
    total: "1331.00",
    shipping: "121.00",
    paidAmount: "1200.00",
    vat: { net: "1100.00", tax: "231.00", credit: "231.00", cost: "1100.00" },
  });
  expect(
    await db
      .select()
      .from(s.inventoryValuations)
      .where(eq(s.inventoryValuations.itemId, item.id)),
  ).toMatchObject([{ quantity: "1000.000000", value: "1100.000000" }]);
  const history = await ingredientHistory(db, actor, item.id);
  expect(history.purchases).toMatchObject([{ price: "1100.000000" }]);
  expect(history.average).toBe("1100.000000");
  await expect(registerDocument(db, actor, purchase)).rejects.toMatchObject({
    status: 409,
  });
});

it("ordena la reposición por kg, litro o unidad antes de paginar y deja pendientes al final", async () => {
  const { db } = fx;
  const [branch] = await db
    .insert(s.branches)
    .values({
      code: "LOCAL-TEST",
      name: "Local de prueba",
      timeZone: "America/Argentina/Buenos_Aires",
    })
    .returning();
  const localActor = { ...actor, branchId: branch.id };
  await db.insert(s.costingProfiles).values({
    branchId: branch.id,
    revision: 1,
    updatedBy: actor.id,
    settings: {
      rate: "168",
      pearlsBobPerKg: "82,50",
      boxPrice: "150000",
      shipments: [],
      target: "",
      pedidosya: "",
      ubereats: "",
      importCosts: [
        { itemId: "all-pearls", mode: "box", kgPerBox: "24", freightArs: "" },
      ],
    },
  });
  const seed = {
    class: "food",
    baseUnit: "unit",
    purchasable: true,
    recipeUsable: true,
  };
  await db.insert(s.items).values([
    ...Array.from({ length: 100 }, (_, i) => ({
      ...seed,
      name: "Orden costo " + i,
      code: "ORD-COST-" + i,
      unitCost: String(i + 10),
    })),
    {
      ...seed,
      name: "Orden costo sin dato",
      code: "ORD-PEND",
      unitCost: null,
    },
    {
      ...seed,
      name: "Orden costo importado",
      code: "PERLAS-EXPLOSIVAS-ORD",
      baseUnit: "g",
      unitCost: "0.01",
    },
  ]);
  const desc = await ingredients("Orden costo", localActor, {
    sort: "unitCost",
    direction: "desc",
  });
  expect(desc.total).toBe(102);
  expect(desc.rows).toHaveLength(100);
  expect(desc.rows[0]).toMatchObject({
    code: "PERLAS-EXPLOSIVAS-ORD",
    replacementCost: "20110.000000",
  });
  const last = await ingredients("Orden costo", localActor, {
    sort: "unitCost",
    direction: "asc",
    offset: 100,
  });
  expect(last.rows.map((r) => r.replacementCost)).toEqual([
    "20110.000000",
    null,
  ]);
});

it("incluye venta directa, descartables y preparaciones con merma sin cambiar su uso", async () => {
  const { db } = fx;
  const [soda, cup, lid, raw, output] = await db
    .insert(s.items)
    .values([
      {
        name: "Prueba lata",
        code: "SODA-LATA",
        class: "beverage",
        baseUnit: "unit",
        recipeUsable: false,
        purchasable: true,
        unitCost: "1200",
      },
      {
        name: "Prueba vaso",
        code: "VASO-DESCARTABLE-DE-500ML-CON-TAPA",
        class: "packaging",
        baseUnit: "unit",
        recipeUsable: true,
        purchasable: true,
        unitCost: "390",
      },
      {
        name: "Prueba tapa",
        code: "TAPA-VASO-500ML",
        class: "packaging",
        baseUnit: "unit",
        recipeUsable: true,
        purchasable: true,
      },
      {
        name: "Prueba polvo",
        code: "TEST-POLVO",
        class: "food",
        baseUnit: "g",
        recipeUsable: true,
        purchasable: true,
        unitCost: "4",
      },
      {
        name: "Prueba base",
        code: "TEST-BASE",
        class: "food",
        baseUnit: "g",
        recipeUsable: true,
        purchasable: false,
      },
    ])
    .returning();
  const [recipe] = await db
    .insert(s.recipes)
    .values({ kind: "preparation", outputItemId: output.id })
    .returning();
  const [version] = await db
    .insert(s.recipeVersions)
    .values({
      recipeId: recipe.id,
      version: 1,
      outputName: output.name,
      outputUnit: "g",
      yieldQuantity: "1000",
      actorId: actor.id,
    })
    .returning();
  const [line] = await db
    .insert(s.recipeLines)
    .values({ versionId: version.id, position: 0 })
    .returning();
  await db.insert(s.recipeOptions).values({
    lineId: line.id,
    position: 0,
    itemId: raw.id,
    itemName: raw.name,
    baseUnit: "g",
    quantity: "400",
    wastePercent: "20",
  });
  const original = await readCosting(db, actor);
  const draft = {
    revision: original.revision,
    settings: {
      ...original.settings,
      local: [
        { itemId: soda.id, currency: "ARS", quantity: "1", amount: "800" },
        { itemId: raw.id, currency: "ARS", quantity: "1", amount: "9000" },
      ],
      importCosts: [{ itemId: cup.id, mode: "final", arsPerUnit: "600" }],
    },
  };
  const review = await previewCosting(db, actor, draft);
  await saveCosting(db, actor, { ...draft, confirmation: review.confirmation });
  const full = await ingredients("Prueba", actor, {}, "replacements");
  const lookup = (id: string) => full.rows.find((row) => row.id === id);
  expect(lookup(soda.id)).toMatchObject({
    recipeUsable: false,
    replacementCost: "800.000000",
  });
  expect(lookup(cup.id)).toMatchObject({ replacementCost: "600.000000" });
  expect(lookup(lid.id)).toMatchObject({
    replacementCost: null,
    includedIn: cup.id,
  });
  expect(lookup(output.id)).toMatchObject({
    replacementCost: "4500.000000",
    replacementSource: "Preparación",
  });
  expect((await ingredients("Prueba lata")).rows).toHaveLength(0);
  await expect(
    ingredients("Prueba", { ...actor, role: "manager" }, {}, "replacements"),
  ).rejects.toMatchObject({ status: 403 });
});
