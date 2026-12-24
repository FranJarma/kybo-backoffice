import { and, asc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { suppliers, paymentMethods } from "@/db/business-schema";
import {
  purchaseReceipts as receipts,
  purchasePayments as payments,
} from "@/db/inventory-schema";
import {
  purchaseAdvances as advances,
  purchaseAdvanceApplications as applied,
} from "@/db/purchase-advance-schema";
import {
  accountEntries as entries,
  accountAllocations as allocations,
} from "@/db/supplier-account-schema";
import { requireCatalogAccess, type Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { requireOperationalContext } from "../branches/context";
import { businessDate } from "../operations/business-date";
import { photoStorage, type PhotoStorage } from "../media/storage";
import { cents, integer } from "./decimal";
import {
  plusDays,
  urgency,
  outstanding,
  type AccountData,
  type Bill,
  type SupplierAccount,
} from "./supplier-account";

export async function accountContext(db: AppDb | Tx, actor: Actor) {
  requireCatalogAccess(actor);
  const ctx = await requireOperationalContext(db, actor, actor.branchId ?? "");
  if (
    ctx.role === "staff" ||
    ctx.accountKind === "store" ||
    actor.accountKind === "store"
  )
    throw new AppError("FORBIDDEN", "Se requiere permiso de encargado.", 403);
  return ctx;
}
export async function readProof(
  db: AppDb,
  actor: Actor,
  id: string,
  storage?: PhotoStorage,
) {
  const { branchId } = await accountContext(db, actor);
  const [row] = await db
    .select({ key: entries.proofKey })
    .from(entries)
    .where(
      and(eq(entries.branchId, branchId), eq(entries.id, z.uuid().parse(id))),
    );
  const proof = row?.key
    ? await (storage ?? photoStorage()).get(row.key)
    : null;
  if (!proof)
    throw new AppError("NOT_FOUND", "No se encontró el comprobante.", 404);
  return proof;
}
export async function supplierAccounts(
  db: AppDb,
  actor: Actor,
): Promise<AccountData> {
  return db.transaction(
    async (tx) => {
      const ctx = await accountContext(tx, actor),
        today = businessDate(new Date(), ctx.timeZone);
      const methods = await tx
        .select({
          id: paymentMethods.id,
          name: paymentMethods.name,
          kind: paymentMethods.kind,
        })
        .from(paymentMethods)
        .where(isNull(paymentMethods.archivedAt))
        .orderBy(asc(paymentMethods.name));
      return {
        today,
        branchId: ctx.branchId,
        methods,
        accounts: await statements(tx, ctx.branchId, today),
      };
    },
    { isolationLevel: "repeatable read" },
  );
}
// All totals come from the whole branch, never from the paginated receipts screen.
export async function statements(
  tx: Tx,
  branchId: string,
  today: string,
  supplierId?: string,
) {
  const bySupplier = (
    id:
      | typeof entries.supplierId
      | typeof allocations.supplierId
      | typeof advances.supplierId
      | typeof applied.supplierId,
  ) => (supplierId ? eq(id, supplierId) : undefined);
  const scope = and(
    eq(receipts.branchId, branchId),
    supplierId
      ? or(
          eq(receipts.supplierId, supplierId),
          eq(receipts.shippingSupplierId, supplierId),
        )
      : undefined,
  );
  const vendors = await tx
    .select({
      id: suppliers.id,
      name: suppliers.name,
      archived: suppliers.archivedAt,
    })
    .from(suppliers)
    .where(supplierId ? eq(suppliers.id, supplierId) : undefined)
    .orderBy(asc(suppliers.name));
  const docs = await tx
    .select({
      id: receipts.id,
      supplier: receipts.supplierId,
      carrier: receipts.shippingSupplierId,
      day: receipts.receivedOn,
      number: receipts.documentNumber,
      total: receipts.totalAmount,
      paid: receipts.paidAmount,
      shipping: receipts.shippingAmount,
      freightPaid: receipts.shippingPaidAmount,
      createdAt: receipts.createdAt,
    })
    .from(receipts)
    .where(scope);
  const paid = await tx
    .select({
      payment: payments,
      supplier: receipts.supplierId,
      carrier: receipts.shippingSupplierId,
    })
    .from(payments)
    .innerJoin(receipts, eq(payments.receiptId, receipts.id))
    .where(scope);
  const prepayments = await tx
    .select()
    .from(advances)
    .where(
      and(eq(advances.branchId, branchId), bySupplier(advances.supplierId)),
    );
  const links = await tx
    .select()
    .from(applied)
    .where(and(eq(applied.branchId, branchId), bySupplier(applied.supplierId)));
  const records = await tx
    .select()
    .from(entries)
    .where(and(eq(entries.branchId, branchId), bySupplier(entries.supplierId)))
    .orderBy(asc(entries.createdAt), asc(entries.id));
  const parts = await tx
    .select()
    .from(allocations)
    .where(
      and(
        eq(allocations.branchId, branchId),
        bySupplier(allocations.supplierId),
      ),
    );
  const grouped = new Set(parts.map((p) => p.paymentId).filter(Boolean));
  const pieces = Map.groupBy(parts, (p) => p.entryId);
  const uses = Map.groupBy(links, (l) => l.advanceId);
  const results: SupplierAccount[] = [];
  for (const v of vendors) {
    const events = records.filter((e) => e.supplierId === v.id);
    const terms = events.filter((e) => e.kind === "terms").reverse();
    const deadlines = new Map(
      events.filter((e) => e.kind === "due").map((e) => [e.targetId, e.dueOn]),
    );
    const proofs = new Map(
      events.filter((e) => e.kind === "proof").map((e) => [e.targetId, e.id]),
    );
    const a: SupplierAccount = {
      id: v.id,
      name: v.name,
      archived: !!v.archived,
      days: terms[0]?.days ?? null,
      hasOpening: false,
      bills: [],
      credits: [],
      movements: [],
      bought: "0.00",
      paid: "0.00",
      due: "0.00",
      overdue: "0.00",
      soon: "0.00",
      available: "0.00",
      net: "0.00",
      unknown: 0,
      undated: 0,
    };
    const push = (
      x: { id: string; createdAt: Date },
      day: string,
      label: string,
      detail: string,
      debit: string | null,
      credit: string | null,
      canAttach = false,
      hasProof = false,
    ) => {
      a.movements.push({
        id: x.id,
        created: x.createdAt.toISOString(),
        day,
        label,
        detail,
        debit,
        credit,
        balance: "0.00",
        canAttach,
        proof: hasProof ? x.id : (proofs.get(x.id) ?? null),
      });
    };
    const bill = (b: Bill) => {
      if (deadlines.has(b.id)) b.due = deadlines.get(b.id) ?? null;
      a.bills.push(b);
      if (b.balance === null) a.unknown++;
    };
    for (const d of docs) {
      const shipping = d.carrier === v.id && d.supplier !== v.id;
      if (!shipping && d.supplier !== v.id) continue;
      const total = shipping
        ? d.shipping
        : d.total === null
          ? null
          : cents(
              integer(d.total) +
                (d.carrier === v.id ? integer(d.shipping) : 0n),
            );
      const balance =
        total === null
          ? null
          : cents(integer(total) - integer(shipping ? d.freightPaid : d.paid));
      const label =
        (shipping ? "Flete " : "Compra ") +
        (d.number || "· " + d.id.slice(0, 8));
      const days = terms.find((t) => t.createdAt <= d.createdAt)?.days;
      const due = days == null ? null : plusDays(d.day, days);
      bill({
        id: d.id,
        day: d.day,
        target: shipping ? "shipping" : "supplier",
        total,
        balance,
        due,
        label,
      });
      push(
        d,
        d.day,
        label,
        total === null
          ? "Falta completar el costo"
          : d.supplier === d.carrier
            ? "Incluye el envío"
            : "",
        total,
        null,
      );
      if (total !== null) a.bought = cents(integer(a.bought) + integer(total));
    }
    const opening = events.find((e) => e.kind === "opening");
    a.hasOpening = !!opening || events.some((e) => e.kind === "opening_credit");
    if (opening) {
      const settled = parts
        .filter((p) => p.documentId === opening.id && p.supplierId === v.id)
        .reduce((n, p) => n + integer(p.amount), 0n);
      bill({
        id: opening.id,
        target: "opening",
        label: "Saldo inicial",
        day: opening.day,
        due: opening.dueOn,
        total: opening.amount,
        balance: cents(integer(opening.amount) - settled),
      });
    }
    const labels = new Map(a.bills.map((b) => [b.id, b.label]));
    const describe = (
      method: string | null,
      source: string | null,
      reference: string | null,
      more?: string,
    ) =>
      [
        method,
        source === "cash"
          ? "Cajón"
          : source === "external"
            ? "Fuera de caja"
            : "",
        reference,
        more,
      ]
        .filter(Boolean)
        .join(" · ");
    for (const { supplier, carrier, payment: p } of paid) {
      if (
        grouped.has(p.id) ||
        (p.target === "shipping" ? carrier : supplier) !== v.id
      )
        continue;
      push(
        p,
        p.paidOn,
        "Pago",
        describe(
          p.paymentMethodName,
          p.source,
          p.reference,
          labels.get(p.receiptId),
        ),
        null,
        p.amount,
        true,
      );
      a.paid = cents(integer(a.paid) + integer(p.amount));
    }
    for (const p of prepayments) {
      if (p.supplierId !== v.id) continue;
      const available = integer(p.amount) - integer(p.appliedAmount);
      const label = "Anticipo de pedido " + p.orderId.slice(0, 8);
      if (available > 0n)
        a.credits.push({
          id: p.id,
          day: p.paidOn,
          label,
          reserved: true,
          available: cents(available),
        });
      const used = uses
        .get(p.id)
        ?.map(
          (l) =>
            labels.get(l.receiptId) + " ($ " + l.amount.replace(".", ",") + ")",
        )
        .join(", ");
      push(
        p,
        p.paidOn,
        label,
        describe(p.paymentMethodName, p.source, p.reference, used),
        null,
        p.amount,
        true,
      );
      a.paid = cents(integer(a.paid) + integer(p.amount));
    }
    const consumed = new Map<string, bigint>();
    for (const e of events)
      if (e.kind === "apply" && e.targetId)
        consumed.set(
          e.targetId,
          (consumed.get(e.targetId) ?? 0n) + integer(e.amount),
        );
    for (const e of events) {
      if (e.kind === "terms" || e.kind === "due" || e.kind === "proof")
        continue;
      const label = {
        opening: "Saldo inicial",
        opening_credit: "Saldo inicial a favor",
        credit: "Nota de crédito",
        advance: "Anticipo a cuenta",
        payment: "Pago",
        apply: "Aplicación de crédito",
      }[e.kind];
      const paid = e.kind === "payment" || e.kind === "advance";
      if (paid) a.paid = cents(integer(a.paid) + integer(e.amount));
      if (
        e.kind === "advance" ||
        e.kind === "credit" ||
        e.kind === "opening_credit"
      ) {
        const available = integer(e.amount) - (consumed.get(e.id) ?? 0n);
        if (available > 0n)
          a.credits.push({
            id: e.id,
            day: e.day,
            label: label + (e.reference ? " · " + e.reference : ""),
            reserved: false,
            available: cents(available),
          });
      }
      const targets = pieces
        .get(e.id)
        ?.map(
          (p) =>
            labels.get(p.documentId) +
            " ($ " +
            p.amount.replace(".", ",") +
            ")",
        )
        .join(", ");
      push(
        e,
        e.day,
        label,
        describe(e.paymentMethodName, e.source, e.reference, targets),
        e.kind === "opening" ? e.amount : null,
        e.kind === "opening" || e.kind === "apply" ? null : e.amount,
        paid,
        !!e.proofKey,
      );
    }
    a.bills.sort(
      (x, y) =>
        (x.due ?? "9999").localeCompare(y.due ?? "9999") ||
        x.day.localeCompare(y.day) ||
        x.id.localeCompare(y.id),
    );
    for (const b of outstanding(a)) {
      const n = integer(b.balance!);
      a.due = cents(integer(a.due) + n);
      const state = urgency(b.due, today);
      if (state === "undated") a.undated++;
      if (state === "overdue" || state === "soon")
        a[state] = cents(integer(a[state]) + n);
    }
    a.available = cents(
      a.credits.reduce((n, c) => n + integer(c.available), 0n),
    );
    a.movements.sort(
      (x, y) =>
        x.day.localeCompare(y.day) ||
        x.created.localeCompare(y.created) ||
        Number(!!y.debit) - Number(!!x.debit) ||
        x.id.localeCompare(y.id),
    );
    let net = 0n;
    for (const m of a.movements) {
      net += integer(m.debit ?? "0.00") - integer(m.credit ?? "0.00");
      m.balance = cents(net);
    }
    a.net = cents(net);
    if (!v.archived || a.movements.length || supplierId) results.push(a);
  }
  return results;
}
