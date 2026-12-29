import { createHash, randomUUID } from "node:crypto";
import {
  and,
  eq,
  desc,
  asc,
  isNull,
  between,
  inArray,
  sql,
  lte,
  gte,
} from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { costDocuments as docs } from "@/db/cost-document-schema";
import { locations } from "@/db/branch-schema";
import {
  items,
  paymentMethods,
  suppliers,
  purchasePresentations as packs,
} from "@/db/business-schema";
import {
  invoiceLink,
  supplierScope,
  type LearnedLink,
} from "./invoice-matching";
import {
  purchaseReceipts as receipts,
  purchaseReceiptLines as receiptLines,
} from "@/db/inventory-schema";
import { fudoReports as reports } from "@/db/fudo-schema";
import {
  dailyInventoryCounts as counts,
  dailyInventoryEntries as entries,
} from "@/db/daily-inventory-schema";
import { businessDate } from "@/modules/operations/business-date";
import { createInventoryService } from "@/modules/inventory/service";
import { lockCashSession } from "@/modules/cash/integration";
import { cents, decimal, integer } from "@/modules/inventory/decimal";
import { summarizeReport } from "@/modules/fudo/report";
import { normalizePhoto } from "@/modules/media/image";
import { photoStorage, type PhotoStorage } from "@/modules/media/storage";
import { requireCostingAdmin } from "./costing-service";
import {
  checkInvoicePayment,
  invoiceLines,
  localAmount,
  toReceiptLine,
  totalOf,
  type Invoice,
} from "./invoices";
import { vatInput, splitInvoiceVat } from "./invoice-vat";
const documentSchema = z
  .object({
    id: z.uuid(),
    day: z.iso.date(),
    kind: z.enum(["receipt", "historical", "expense"]),
    vendor: z.string().trim().min(1).max(160),
    supplierId: z.uuid().optional(),
    locationId: z.uuid().optional(),
    number: z.string().trim().min(1).max(100),
    concept: z.string().trim().max(180),
    total: z.string().max(25),
    shipping: z.string().max(25),
    vat: vatInput.optional(),
    payment: z
      .object({
        status: z.enum(["paid", "partial"]),
        amount: z.string().max(25),
        paymentMethodId: z.uuid(),
        source: z.enum(["cash", "external"]),
        paidOn: z.iso.date(),
        reference: z.string().trim().max(160).optional(),
      })
      .strict()
      .optional(),
    photo: z.string().max(3350000).optional(),
    lines: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            unit: z.string().max(20),
            quantity: z.string().max(23),
            amount: z.string().max(23),
            learn: z
              .object({
                label: z.string().trim().min(1).max(350),
                packs: z.string().max(23).optional(),
                size: z.string().max(23).optional(),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
const error = (m: string) => new AppError("VALIDATION", m, 400);
const hash = (d: string | Buffer) =>
  createHash("sha256").update(d).digest("hex");
const duplicate = () =>
  new AppError(
    "CONFLICT",
    "Ese comprobante o esa foto ya figura en la sucursal. Revisá el historial.",
    409,
  );
const clean = (s: string) => s.toUpperCase().replace(/\s+/g, " ").trim();
export async function registerDocument(
  db: AppDb,
  actor: Actor,
  raw: unknown,
  store?: PhotoStorage,
) {
  const ctx = await requireCostingAdmin(db, actor);
  const v = documentSchema.parse(raw);
  if (v.day > businessDate(new Date(), ctx.timeZone))
    throw error("La fecha es futura.");
  const total = decimal(v.total, 2, true, true)!,
    inputShipping = decimal(v.shipping || "0", 2)!;
  const expense = v.kind === "expense";
  if (v.payment) {
    if (v.kind !== "receipt")
      throw error(
        "Solo podés registrar pagos en una compra con ingreso de stock.",
      );
    const invalid = checkInvoicePayment(
      total,
      v.payment.status,
      decimal(v.payment.amount, 2, true, true)!,
    );
    if (invalid) throw error(invalid);
    if (v.payment.paidOn > businessDate(new Date(), ctx.timeZone))
      throw error("La fecha de pago no puede ser futura.");
  }
  if (
    expense
      ? v.lines.length || !v.concept || integer(inputShipping) > 0n
      : !v.lines.length
  )
    throw error("Revisá el concepto o los insumos del comprobante.");
  if (new Set(v.lines.map((l) => l.itemId)).size !== v.lines.length)
    throw error("Agrupá los renglones de un mismo insumo.");
  const catalog = v.lines.length
    ? await db
        .select({ id: items.id, name: items.name, unit: items.baseUnit })
        .from(items)
        .where(
          and(
            isNull(items.archivedAt),
            inArray(
              items.id,
              v.lines.map((l) => l.itemId),
            ),
            eq(items.purchasable, true),
          ),
        )
    : [];
  const { lines, shipping, vat } = splitInvoiceVat(
    expense ? [] : invoiceLines(v.lines, catalog, inputShipping),
    inputShipping,
    total,
    v.vat,
  );
  if (!expense && totalOf(lines, shipping) !== total)
    throw error(
      "La suma de los renglones y el envío debe coincidir con el total.",
    );
  const number = clean(v.number);
  let vendor = v.vendor;
  if (v.kind === "receipt") {
    if (!v.locationId || !v.supplierId)
      throw error("Elegí el proveedor y el destino del stock.");
    const [found] = await db
      .select({ name: suppliers.name })
      .from(suppliers)
      .where(and(eq(suppliers.id, v.supplierId), isNull(suppliers.archivedAt)));
    if (!found) throw error("Proveedor no disponible.");
    vendor = found.name;
  }
  const fingerprint = hash(JSON.stringify([clean(vendor), number]));
  if (v.lines.some((l) => l.learn)) {
    const scope =
      v.kind === "receipt"
        ? supplierScope([], vendor, v.supplierId)
        : supplierScope(await activeVendors(db), vendor);
    const keys = new Set<string>();
    for (const [index, line] of v.lines.entries()) {
      if (!line.learn) continue;
      const link = invoiceLink(line.learn, scope, line);
      if (keys.has(link.key))
        throw error(
          "La misma descripción figura con dos insumos. Desmarcá Recordar en una de las líneas.",
        );
      keys.add(link.key);
      lines[index].link = link;
    }
  }
  const branchId = ctx.branchId;
  const photo = v.photo
    ? await normalizePhoto(Buffer.from(v.photo, "base64"))
    : null;
  const key = photo
    ? "invoices/" + branchId + "/" + randomUUID() + ".webp"
    : null;
  let saved = false;
  if (photo && key) {
    store ??= photoStorage();
    await store.put(key, photo.data);
  }
  try {
    const result = await db.transaction(async (tx) => {
      const current = await requireCostingAdmin(tx, actor);
      const [known] = await tx
        .select({ id: docs.id })
        .from(docs)
        .where(
          and(eq(docs.branchId, branchId), eq(docs.fingerprint, fingerprint)),
        )
        .limit(1);
      if (known) throw duplicate();
      if (!expense) {
        const [old] = await tx
          .select({ id: receipts.id })
          .from(receipts)
          .where(
            and(
              eq(receipts.branchId, branchId),
              sql`upper(trim(${receipts.supplierName}))=${clean(vendor)}`,
              sql`upper(trim(${receipts.documentNumber}))=${number}`,
            ),
          )
          .limit(1);
        if (old) throw duplicate();
      }
      // Take the cash lock before inventory locks, as in the other cash operations.
      if (v.payment?.source === "cash" && !(await lockCashSession(tx, current)))
        throw error("Abrí la caja para registrar una salida de efectivo.");
      const inventory = createInventoryService(tx as unknown as AppDb);
      const receipt =
        v.kind === "receipt"
          ? await inventory.receive(
              actor,
              {
                requestId: v.id,
                receivedOn: v.day,
                documentNumber: number,
                supplierId: v.supplierId,
                locationId: v.locationId,
                notes: v.concept || null,
                lines: lines.map(toReceiptLine),
                ...(integer(shipping) > 0n
                  ? {
                      shipping: {
                        amount: localAmount(shipping),
                        supplierId: v.supplierId,
                        allocation: "value",
                      },
                    }
                  : {}),
              },
              vat?.creditable ? lines.map((l) => l.vat!.credit) : undefined,
            )
          : null;
      if (receipt && receipt.landedAmount !== total)
        throw error("Revisá el importe de la recepción.");
      const [inserted] = await tx
        .insert(docs)
        .values({
          id: v.id,
          branchId,
          actorId: actor.id,
          day: v.day,
          kind: v.kind,
          vendor,
          number,
          concept: v.concept,
          total,
          shipping,
          lines,
          vat,
          receiptId: receipt?.id ?? null,
          photoKey: key,
          photoHash: photo ? hash(photo.data) : null,
          fingerprint,
        })
        .onConflictDoNothing()
        .returning({ id: docs.id });
      if (!inserted) throw duplicate();
      // Only the winning document insert can charge a payment. Both inventory
      // operations use savepoints inside this same transaction.
      if (receipt && v.payment) {
        const payment = v.payment;
        await inventory.pay(actor, receipt.id, {
          requestId: randomUUID(),
          target: "supplier",
          expectedBalance: localAmount(total),
          paymentMethodId: payment.paymentMethodId,
          paidOn: payment.paidOn,
          source: payment.source,
          reference: payment.reference,
          amount: payment.amount,
        });
      }
      return inserted;
    });
    saved = true;
    return result;
  } finally {
    if (!saved && key && store) await store.delete(key).catch(() => undefined);
  }
}

export async function documentPhoto(
  db: AppDb,
  actor: Actor,
  id: string,
  storage?: PhotoStorage,
) {
  const { branchId } = await requireCostingAdmin(db, actor);
  const [doc] = await db
    .select({ key: docs.photoKey })
    .from(docs)
    .where(and(eq(docs.branchId, branchId), eq(docs.id, z.uuid().parse(id))));
  const file = doc?.key ? await (storage ?? photoStorage()).get(doc.key) : null;
  if (!file) throw new AppError("NOT_FOUND", "Comprobante no disponible.", 404);
  return file;
}
function activeVendors(db: AppDb) {
  return db
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(isNull(suppliers.archivedAt))
    .orderBy(asc(suppliers.name));
}

// The confirmed line is the event of record. Reading only the latest decision
// per supplier and label keeps corrections atomic with stock and audit history.
async function learnedLinks(db: AppDb, branchId: string) {
  const scope = sql`entry.line->'link'->>'scope'`;
  const key = sql`entry.line->'link'->>'key'`;
  const rows = await db
    .selectDistinctOn([scope, key], {
      link: sql<LearnedLink>`entry.line->'link'`,
    })
    .from(docs)
    .innerJoin(
      sql`lateral jsonb_array_elements(${docs.lines}) as entry(line)`,
      sql`true`,
    )
    .where(and(eq(docs.branchId, branchId), sql`entry.line ? 'link'`))
    .orderBy(scope, key, desc(docs.createdAt), desc(docs.id));
  return rows.map((r) => r.link);
}
export async function invoiceOptions(db: AppDb, actor: Actor) {
  const ctx = await requireCostingAdmin(db, actor);
  const [vendors, places, purchasable, presentations, links, methods] =
    await Promise.all([
      activeVendors(db),
      db
        .select({ id: locations.id, name: locations.name })
        .from(locations)
        .where(
          and(
            eq(locations.branchId, ctx.branchId),
            isNull(locations.archivedAt),
          ),
        )
        .orderBy(asc(locations.name)),
      db
        .select({ id: items.id, name: items.name, unit: items.baseUnit })
        .from(items)
        .where(and(isNull(items.archivedAt), eq(items.purchasable, true))),
      db
        .select({
          supplierId: packs.supplierId,
          itemId: packs.itemId,
          name: packs.name,
          baseQuantity: packs.baseQuantity,
        })
        .from(packs)
        .where(isNull(packs.archivedAt))
        .orderBy(asc(packs.name)),
      learnedLinks(db, ctx.branchId),
      db
        .select({
          id: paymentMethods.id,
          name: paymentMethods.name,
          kind: paymentMethods.kind,
        })
        .from(paymentMethods)
        .where(isNull(paymentMethods.archivedAt))
        .orderBy(asc(paymentMethods.name)),
    ]);
  return {
    vendors,
    paymentMethods: methods,
    catalog: purchasable,
    presentations,
    links,
    locations: places,
    purchasable: purchasable.map((i) => i.id),
    today: businessDate(new Date(), ctx.timeZone),
  };
}
export function checkRange(from: string, to: string) {
  z.iso.date().parse(from);
  z.iso.date().parse(to);
  if (from > to || Date.parse(to) - Date.parse(from) > 365 * 86400000)
    throw error("Elegí un período de hasta 366 días.");
}
export async function invoiceHistory(
  db: AppDb,
  actor: Actor,
  from: string,
  to: string,
): Promise<Invoice[]> {
  const { branchId } = await requireCostingAdmin(db, actor);
  checkRange(from, to);
  return db.transaction(
    async (tx) => {
      const saved = await tx
        .select({
          id: docs.id,
          kind: docs.kind,
          receiptId: docs.receiptId,
          paidAmount: receipts.paidAmount,
          day: docs.day,
          number: docs.number,
          vendor: docs.vendor,
          total: docs.total,
          shipping: docs.shipping,
          vat: docs.vat,
          concept: docs.concept,
          lines: docs.lines,
          photo: sql<boolean>`${docs.photoKey} is not null`,
        })
        .from(docs)
        .leftJoin(
          receipts,
          and(
            eq(receipts.id, docs.receiptId),
            eq(receipts.branchId, docs.branchId),
          ),
        )
        .where(and(eq(docs.branchId, branchId), between(docs.day, from, to)))
        .orderBy(desc(docs.createdAt));
      const standard = await tx
        .select({
          id: receipts.id,
          day: receipts.receivedOn,
          number: receipts.documentNumber,
          vendor: receipts.supplierName,
          goods: receipts.totalAmount,
          paid: receipts.paidAmount,
          freightPaid: receipts.shippingPaidAmount,
          separateFreight: sql<boolean>`${receipts.shippingSupplierId} is not null and ${receipts.shippingSupplierId} <> ${receipts.supplierId}`,
          shipping: receipts.shippingAmount,
          itemId: receiptLines.itemId,
          unit: receiptLines.baseUnit,
          name: receiptLines.itemName,
          baseQuantity: receiptLines.baseQuantity,
          amount: receiptLines.lineTotal,
          freight: receiptLines.shippingAmount,
        })
        .from(receipts)
        .innerJoin(receiptLines, eq(receiptLines.receiptId, receipts.id))
        .leftJoin(
          docs,
          and(eq(docs.receiptId, receipts.id), eq(docs.branchId, branchId)),
        )
        .where(
          and(
            eq(receipts.branchId, branchId),
            between(receipts.receivedOn, from, to),
            isNull(docs.id),
          ),
        )
        .orderBy(desc(receipts.createdAt), asc(receiptLines.position));
      const grouped = new Map<string, Invoice>();
      for (const {
        id,
        day,
        number,
        vendor,
        goods,
        paid,
        freightPaid,
        separateFreight,
        shipping,
        ...line
      } of standard) {
        let invoice = grouped.get(id);
        if (!invoice) {
          invoice = {
            id,
            day,
            kind: "receipt",
            receiptId: separateFreight ? null : id,
            paidAmount: cents(integer(paid) + integer(freightPaid)),
            vendor,
            number: number ?? "",
            concept: "Recepción de Compras",
            total:
              goods == null ? null : cents(integer(goods) + integer(shipping)),
            shipping,
            photo: false,
            lines: [],
          };
          grouped.set(id, invoice);
        }
        invoice.lines.push(line);
      }
      return [...saved, ...grouped.values()].sort((a, b) =>
        b.day.localeCompare(a.day),
      );
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
export async function auditPeriod(
  db: AppDb,
  actor: Actor,
  start?: string,
  end?: string,
) {
  const ctx = await requireCostingAdmin(db, actor);
  if (start || end) checkRange(start ?? "", end ?? "");
  const [report] = await db
    .select({
      from: reports.from,
      to: reports.to,
      rows: reports.rows,
      links: reports.links,
    })
    .from(reports)
    .where(
      and(
        eq(reports.branchId, ctx.branchId),
        eq(reports.kind, "products"),
        start ? lte(reports.from, start) : undefined,
        end ? gte(reports.to, end) : undefined,
      ),
    )
    .orderBy(desc(reports.to), desc(reports.updatedAt))
    .limit(1);
  const today = businessDate(new Date(), ctx.timeZone);
  const from = start || report?.from || today.slice(0, 7) + "-01",
    to = end || report?.to || today;
  const previous = new Date(Date.parse(from) - 86400000)
    .toISOString()
    .slice(0, 10);
  const [invoices, bounds] = await Promise.all([
    invoiceHistory(db, actor, from, to),
    db
      .select({
        itemId: entries.itemId,
        date: counts.businessDate,
        phase: counts.phase,
        qty: entries.quantity,
        unit: entries.baseUnit,
        station: sql<boolean>`coalesce((${entries.locationCounts}->0->'measurement'->'config'->>'stationOnly')::boolean,false)`,
      })
      .from(counts)
      .innerJoin(entries, eq(entries.countId, counts.id))
      .where(
        and(
          eq(counts.branchId, ctx.branchId),
          inArray(counts.businessDate, [previous, from, to]),
        ),
      ),
  ]);
  const opening = new Set(
    bounds
      .filter(
        (x) =>
          x.phase === "opening" &&
          x.date === from &&
          !x.station &&
          x.qty !== null,
      )
      .map((x) => x.itemId),
  );
  const sales = report
    ? summarizeReport({ kind: "products", rows: report.rows }, from, to)
    : null;
  return {
    from,
    to,
    today,
    invoices,
    groups: sales?.groups ?? [],
    units: sales?.units ?? 0,
    days: sales?.days ?? 0,
    links: report?.links ?? [],
    counts: bounds.flatMap((x) => {
      const first = opening.has(x.itemId)
        ? x.phase === "opening" && x.date === from
        : x.phase === "closing" && x.date === previous;
      if (!first && !(x.phase === "closing" && x.date === to)) return [];
      return [
        {
          id: x.itemId,
          unit: x.unit,
          opening: first,
          qty: x.station ? null : x.qty,
        },
      ];
    }),
  };
}
