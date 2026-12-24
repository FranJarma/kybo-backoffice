import { sql } from "drizzle-orm";
import {
  pgTable,
  date,
  text,
  integer,
  timestamp,
  numeric,
  uuid,
  primaryKey,
  foreignKey,
  unique,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";
import { branches } from "./branch-schema";
import { suppliers, paymentMethods } from "./business-schema";
import { purchasePayments } from "./inventory-schema";
const scope = () => ({
  branchId: uuid("branch_id")
    .notNull()
    .references(() => branches.id),
  supplierId: uuid("supplier_id")
    .notNull()
    .references(() => suppliers.id),
  amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
});
export const accountEntries = pgTable(
  "supplier_account_entries",
  {
    id: uuid("id").primaryKey(),
    ...scope(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    day: date("day").notNull(),
    kind: text("kind")
      .$type<
        | "opening"
        | "opening_credit"
        | "credit"
        | "advance"
        | "payment"
        | "apply"
        | "terms"
        | "due"
        | "proof"
      >()
      .notNull(),
    reference: text("reference"),
    paymentMethodName: text("payment_method_name"),
    paymentMethodId: uuid("payment_method_id").references(
      () => paymentMethods.id,
    ),
    source: text("source").$type<"cash" | "external">(),
    proofKey: text("proof_key"),
    targetId: uuid("target_id"),
    dueOn: date("due_on"),
    days: integer("days"),
  },
  (t) => [
    unique().on(t.id, t.branchId, t.supplierId),
    index("supplier_account_history").on(t.branchId, t.supplierId, t.createdAt),
    uniqueIndex("supplier_account_opening")
      .on(t.branchId, t.supplierId)
      .where(sql`${t.kind} in ('opening','opening_credit')`),
    uniqueIndex("supplier_account_notes")
      .on(t.branchId, t.supplierId, sql`upper(trim(${t.reference}))`)
      .where(sql`${t.kind}='credit'`),
    uniqueIndex("supplier_account_proof")
      .on(t.branchId, t.supplierId, t.targetId)
      .where(sql`${t.kind}='proof'`),
    check(
      "supplier_account_amount",
      sql`case when ${t.kind} in ('terms','due','proof') then ${t.amount}=0 else ${t.amount}>0 end`,
    ),
    check(
      "supplier_account_method",
      sql`(${t.kind} in ('payment','advance')) = (${t.paymentMethodId} is not null and ${t.source} is not null and ${t.paymentMethodName} is not null)`,
    ),
    check(
      "supplier_account_target",
      sql`(${t.kind} in ('proof','due','apply')) = (${t.targetId} is not null)`,
    ),
  ],
);
export const accountAllocations = pgTable(
  "supplier_account_allocations",
  {
    entryId: uuid("entry_id").notNull(),
    ...scope(),
    documentId: uuid("document_id").notNull(),
    target: text("target")
      .$type<"supplier" | "shipping" | "opening">()
      .notNull(),
    paymentId: uuid("payment_id")
      .unique()
      .references(() => purchasePayments.id),
  },
  (t) => [
    primaryKey({ columns: [t.entryId, t.documentId] }),
    foreignKey({
      columns: [t.entryId, t.branchId, t.supplierId],
      foreignColumns: [
        accountEntries.id,
        accountEntries.branchId,
        accountEntries.supplierId,
      ],
    }),
    index("supplier_account_documents").on(t.branchId, t.documentId),
    check("supplier_account_allocation_amount", sql`${t.amount}>0`),
  ],
);
