import {
  date,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  index,
  unique,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches } from "./branch-schema";
import { user } from "./auth-schema";
import { purchaseReceipts } from "./inventory-schema";
import type { InvoiceVat } from "@/modules/pricing/invoice-vat";
import type { InvoiceLine, DocumentKind } from "@/modules/pricing/invoices";
export const costDocuments = pgTable(
  "cost_documents",
  {
    id: uuid("id").primaryKey(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    day: date("day").notNull(),
    kind: text("kind").$type<DocumentKind>().notNull(),
    vendor: text("vendor").notNull(),
    number: text("number").notNull(),
    concept: text("concept").notNull(),
    total: numeric("total", { precision: 18, scale: 2 }).notNull(),
    shipping: numeric("shipping", { precision: 18, scale: 2 }).notNull(),
    vat: jsonb("vat").$type<InvoiceVat>(),
    lines: jsonb("lines").$type<InvoiceLine[]>().notNull(),
    receiptId: uuid("receipt_id").unique(),
    photoKey: text("photo_key"),
    photoHash: text("photo_hash"),
    fingerprint: text("fingerprint").notNull(),
  },
  (t) => [
    foreignKey({
      name: "cost_documents_receipt",
      columns: [t.receiptId, t.branchId],
      foreignColumns: [purchaseReceipts.id, purchaseReceipts.branchId],
    }),
    index("cost_documents_date").on(t.branchId, t.day),
    unique("cost_documents_fingerprint").on(t.branchId, t.fingerprint),
    unique("cost_documents_photo").on(t.branchId, t.photoHash),
    check(
      "cost_documents_kind",
      sql`(${t.kind}='receipt') = (${t.receiptId} IS NOT NULL) AND (${t.kind}='expense') = (jsonb_array_length(${t.lines})=0)`,
    ),
  ],
);
