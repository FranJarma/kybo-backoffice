import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/lib/access";
import type { AppDb } from "@/db/client";
import { AppError } from "@/lib/errors";
import { items } from "@/db/business-schema";
import {
  purchaseReceiptLines as lines,
  purchaseReceipts as receipts,
} from "@/db/inventory-schema";
import { costDocuments as docs } from "@/db/cost-document-schema";
import { inventoryValuations } from "@/db/stock-schema";
import { supplierQuotes } from "@/db/sourcing-schema";
import { costingProfiles } from "@/db/costing-schema";
import { businessDate } from "@/modules/operations/business-date";
import {
  integer,
  six,
  cents,
  roundedDivision,
  SCALE,
} from "@/modules/inventory/decimal";
import { ingredientPack, requireCostingAdmin } from "./costing-service";
import { factor, landed, type InvoiceLine } from "./invoices";
import { quoteShipments, type ImportSource } from "./shipments";
import { displayCost } from "./replacement-impact";

export type PurchasePoint = {
  id: string;
  day: string;
  vendor: string;
  number: string;
  historical: boolean;
  photoId: string | null;
  line: InvoiceLine;
  price: string | null;
};
export async function ingredientHistory(
  db: AppDb,
  actor: Actor,
  rawId: string,
) {
  const { branchId, timeZone } = await requireCostingAdmin(db, actor);
  const id = z.uuid().parse(rawId);
  return db.transaction(
    async (tx) => {
      const catalog = await tx
        .select({
          id: items.id,
          name: items.name,
          unit: items.baseUnit,
          code: items.code,
        })
        .from(items);
      const ingredients = catalog.map((i) => ({
        ...i,
        cost: null,
        source: "missing",
        pack: ingredientPack(i.code, i.unit),
      }));
      const item = ingredients.find((i) => i.id === id);
      if (!item)
        throw new AppError("NOT_FOUND", "No encontramos el insumo.", 404);
      // Receipts are authoritative for physical purchases, including the ones
      // registered via a photo. Only historical documents bypass receipts.
      const incoming = await tx
        .select({
          id: receipts.id,
          posted: receipts.createdAt,
          day: receipts.receivedOn,
          vendor: receipts.supplierName,
          number: receipts.documentNumber,
          photoId: sql<
            string | null
          >`case when ${docs.photoKey} is not null then ${docs.id} end`,
          documentLines: docs.lines,
          itemId: lines.itemId,
          name: lines.itemName,
          unit: lines.baseUnit,
          baseQuantity: lines.baseQuantity,
          amount: lines.lineTotal,
          freight: lines.shippingAmount,
        })
        .from(lines)
        .innerJoin(receipts, eq(receipts.id, lines.receiptId))
        .leftJoin(
          docs,
          and(eq(docs.branchId, branchId), eq(docs.receiptId, receipts.id)),
        )
        .where(and(eq(receipts.branchId, branchId), eq(lines.itemId, id)));
      const archived = await tx
        .select({
          id: docs.id,
          posted: docs.createdAt,
          day: docs.day,
          number: docs.number,
          vendor: docs.vendor,
          lines: docs.lines,
          photo: sql<boolean>`${docs.photoKey} is not null`,
        })
        .from(docs)
        .where(
          and(
            eq(docs.branchId, branchId),
            eq(docs.kind, "historical"),
            sql`${docs.lines} @> ${JSON.stringify([{ itemId: id }])}::jsonb`,
          ),
        );
      const byReceipt = new Map<
        string,
        Omit<PurchasePoint, "price"> & { posted: Date }
      >();
      for (const {
        id,
        posted,
        day,
        vendor,
        number,
        photoId,
        documentLines,
        ...line
      } of incoming) {
        const prev = byReceipt.get(id);
        if (!prev)
          byReceipt.set(id, {
            id,
            posted,
            day,
            vendor,
            number: number ?? "",
            photoId,
            historical: false,
            line: documentLines?.find((l) => l.itemId === line.itemId) ?? line,
          });
        else {
          const p = prev.line;
          p.baseQuantity = six(
            integer(p.baseQuantity) + integer(line.baseQuantity),
          );
          p.freight = cents(integer(p.freight) + integer(line.freight));
          p.amount =
            p.amount === null || line.amount === null
              ? null
              : cents(integer(p.amount) + integer(line.amount));
        }
      }
      for (const { lines, photo, ...doc } of archived) {
        const line = lines.find((l) => l.itemId === id);
        if (line)
          byReceipt.set(doc.id, {
            ...doc,
            photoId: photo ? doc.id : null,
            historical: true,
            line,
          });
      }
      const purchases: PurchasePoint[] = [...byReceipt.values()]
        .sort(
          (a, b) =>
            b.day.localeCompare(a.day) ||
            b.posted.getTime() - a.posted.getTime() ||
            a.id.localeCompare(b.id),
        )
        .map(({ id, day, vendor, number, historical, photoId, line }) => ({
          id,
          day,
          vendor,
          number,
          historical,
          photoId,
          line,
          price: line.unit === item.unit ? landed(line) : null,
        }));
      const [stock] = await tx
        .select()
        .from(inventoryValuations)
        .where(
          and(
            eq(inventoryValuations.branchId, branchId),
            eq(inventoryValuations.itemId, id),
          ),
        );
      const unitPrice = (value: string | null, qty: string) =>
        value == null || integer(qty) <= 0n
          ? null
          : six(
              roundedDivision(
                integer(value) * factor(item.unit) * SCALE,
                integer(qty),
              ),
            );
      const quotes = await tx
        .select({
          id: supplierQuotes.id,
          day: supplierQuotes.quotedOn,
          vendor: supplierQuotes.supplierName,
          pack: supplierQuotes.presentationName,
          amount: supplierQuotes.price,
          quantity: supplierQuotes.baseQuantity,
          unit: supplierQuotes.baseUnit,
        })
        .from(supplierQuotes)
        .where(eq(supplierQuotes.itemId, id))
        .orderBy(desc(supplierQuotes.quotedOn), desc(supplierQuotes.createdAt));
      const profiles = await tx
        .select({
          revision: costingProfiles.revision,
          settings: costingProfiles.settings,
          at: costingProfiles.updatedAt,
        })
        .from(costingProfiles)
        .where(eq(costingProfiles.branchId, branchId))
        .orderBy(asc(costingProfiles.revision));
      const revisions: {
        revision: number;
        day: string;
        price: string | null;
        source?: ImportSource;
      }[] = [];
      let previous: string | null = null;
      let previousSource: ImportSource | undefined;
      for (const row of profiles) {
        const quote = quoteShipments(row.settings, ingredients);
        const value = quote.overrides.get(id) ?? null;
        const source = quote.importSources.get(id);
        if (value === previous && source === previousSource) continue;
        previous = value;
        previousSource = source;
        revisions.unshift({
          revision: row.revision,
          day: businessDate(row.at, timeZone),
          price: displayCost(item, value),
          source,
        });
      }
      return {
        id,
        unit: item.unit,
        revision: profiles.at(-1)?.revision ?? 0,
        purchases,
        revisions,
        month: businessDate(new Date(), timeZone).slice(0, 7),
        average: stock ? unitPrice(stock.value, stock.quantity) : null,
        stock: stock?.quantity ?? null,
        quotes: quotes.map((q) => ({
          ...q,
          price: q.unit === item.unit ? unitPrice(q.amount, q.quantity) : null,
        })),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
export type PriceHistory = Awaited<ReturnType<typeof ingredientHistory>>;
