import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import {
  accountEntries as entries,
  accountAllocations as allocations,
} from "@/db/supplier-account-schema";
import { suppliers, paymentMethods } from "@/db/business-schema";
import { purchasePayments } from "@/db/inventory-schema";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { executeCommand } from "../operations/command";
import { businessDate } from "../operations/business-date";
import { lockCashSession, recordCashMovement } from "../cash/integration";
import { normalizePhoto } from "../media/image";
import { photoStorage, type PhotoStorage } from "../media/storage";
import { cents, integer } from "./decimal";
import {
  audit,
  conflict,
  lockReceiptForSettlement,
  settleReceipt,
} from "./service";
import { accountContext, statements } from "./supplier-statement";

const amount = z
  .string()
  .regex(/^(0|[1-9]\d{0,11})\.\d{2}$/)
  .refine((v) => /^\d+\.\d{2}$/.test(v) && integer(v) > 0n);
const parts = z
  .array(z.strictObject({ id: z.uuid(), expected: amount, amount }))
  .min(1)
  .max(100);
const note = z.string().trim().max(160);
const photo = z.string().min(1).max(3350000);
const command = { requestId: z.uuid(), supplierId: z.uuid() };
const dated = { ...command, day: z.iso.date(), amount, reference: note };
const money = {
  ...dated,
  source: z.enum(["cash", "external"]),
  methodId: z.uuid(),
  photo: photo.optional(),
};
const inputSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...dated,
    kind: z.enum(["opening", "opening_credit"]),
    dueOn: z.iso.date().nullable(),
  }),
  z.strictObject({
    ...dated,
    kind: z.literal("credit"),
    reference: note.min(1),
  }),
  z.strictObject({ ...money, kind: z.literal("advance") }),
  z.strictObject({ ...money, kind: z.literal("payment"), parts }),
  z.strictObject({
    ...command,
    kind: z.literal("apply"),
    amount,
    targetId: z.uuid(),
    expectedCredit: amount,
    parts,
  }),
  z.strictObject({
    ...command,
    kind: z.literal("terms"),
    days: z.number().int().min(0).max(3650).nullable(),
  }),
  z.strictObject({
    ...command,
    kind: z.literal("due"),
    targetId: z.uuid(),
    dueOn: z.iso.date().nullable(),
  }),
  z.strictObject({
    ...command,
    kind: z.literal("proof"),
    targetId: z.uuid(),
    photo,
  }),
]);
export type AccountCommand = z.infer<typeof inputSchema>;
function invalid(message: string): never {
  throw new AppError("VALIDATION", message, 400);
}

export async function recordAccountEntry(
  db: AppDb,
  actor: Actor,
  raw: unknown,
  storage?: PhotoStorage,
) {
  const ctx = await accountContext(db, actor);
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success)
    invalid(
      "Revisá la fecha, el importe, el medio y los comprobantes seleccionados.",
    );
  const input = parsed.data;
  const { branchId } = ctx,
    { supplierId, kind } = input;
  const today = businessDate(new Date(), ctx.timeZone);
  const day = "day" in input ? input.day : today;
  if (day > today) invalid("La fecha del movimiento no puede ser futura.");
  const rawPhoto = "photo" in input ? input.photo : undefined;
  const key = rawPhoto
    ? "accounts/" + branchId + "/" + randomUUID() + ".webp"
    : null;
  let keep = false;
  if (rawPhoto && key) {
    const normalized = await normalizePhoto(Buffer.from(rawPhoto, "base64"));
    storage ??= photoStorage();
    await storage.put(key, normalized.data);
  }
  try {
    const result = await executeCommand(
      db,
      actor,
      branchId,
      input,
      "supplier-account",
      {
        ...input,
        photo: rawPhoto
          ? createHash("sha256").update(rawPhoto).digest("hex")
          : undefined,
      },
      async (tx, current, id) => {
        const payment = "methodId" in input ? input : null;
        if (payment?.source === "cash" && !(await lockCashSession(tx, current)))
          conflict("Abrí la caja antes de registrar el pago en efectivo.");
        // Serialize account credits and opening balances, including the first movement.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${branchId + ":" + supplierId}, 0))`,
        );
        const [vendor] = await tx
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, supplierId))
          .for("share");
        if (!vendor) invalid("Elegí un proveedor válido.");
        if (
          vendor.archivedAt &&
          (kind === "advance" ||
            kind === "terms" ||
            kind === "opening" ||
            kind === "opening_credit")
        )
          invalid("El proveedor está archivado.");
        const [account] = await statements(tx, branchId, today, supplierId);
        const value = "amount" in input ? input.amount : "0.00";
        let reference = "reference" in input ? input.reference.trim() : null;
        if (kind === "opening" || kind === "opening_credit") {
          if (account.hasOpening)
            conflict("Ya hay un saldo inicial para este proveedor.");
          if (kind === "opening_credit" && input.dueOn)
            invalid("El saldo a favor no tiene vencimiento.");
        }
        if (kind === "credit") {
          const [existing] = await tx
            .select({ id: entries.id })
            .from(entries)
            .where(
              and(
                eq(entries.branchId, branchId),
                eq(entries.supplierId, supplierId),
                eq(entries.kind, "credit"),
                sql`upper(trim(${entries.reference}))=upper(trim(${input.reference}::text))`,
              ),
            );
          if (existing) conflict("Ya se registró esa nota de crédito.");
        }
        if (kind === "apply") {
          const credit = account.credits.find(
            (c) => c.id === input.targetId && !c.reserved,
          );
          if (
            !credit ||
            credit.available !== input.expectedCredit ||
            integer(value) > integer(credit.available)
          )
            return conflict(
              "El crédito disponible cambió o está reservado a un pedido. Actualizá la cuenta.",
            );
          reference = credit.label.slice(0, 160);
        }
        if (kind === "due") {
          const bill = account.bills.find((b) => b.id === input.targetId);
          if (!bill || bill.balance === "0.00")
            invalid("Elegí un comprobante pendiente.");
        }
        if (
          kind === "proof" &&
          !account.movements.some(
            (m) => m.id === input.targetId && m.canAttach && !m.proof,
          )
        )
          conflict("No encontramos ese pago o ya tiene comprobante.");
        const plan = "parts" in input ? input.parts : [];
        if (
          plan.length &&
          (new Set(plan.map((p) => p.id)).size !== plan.length ||
            plan.reduce((n, p) => n + integer(p.amount), 0n) !== integer(value))
        )
          invalid("Revisá la distribución del importe entre los comprobantes.");
        const assigned: (typeof allocations.$inferInsert)[] = [];
        // Use the same receipt locks and applied advances as payments made in Compras.
        for (const part of [...plan].sort((a, b) => a.id.localeCompare(b.id))) {
          const bill = account.bills.find((b) => b.id === part.id);
          if (
            !bill ||
            part.expected !== bill.balance ||
            integer(part.amount) > integer(part.expected)
          )
            return conflict(
              "El saldo cambió. Actualizá la cuenta antes de registrar el pago.",
            );
          const { target } = bill;
          if (target !== "opening") {
            const receipt = await lockReceiptForSettlement(
              tx,
              current,
              part.id,
            );
            if (
              (target === "supplier"
                ? receipt.supplierId
                : receipt.shippingSupplierId) !== supplierId
            )
              invalid("El comprobante corresponde a otro proveedor.");
            await settleReceipt(tx, current, receipt, {
              amount: part.amount,
              target,
              expectedBalance: part.expected,
            });
          }
          assigned.push({
            entryId: id,
            branchId,
            supplierId,
            documentId: part.id,
            amount: part.amount,
            target,
            paymentId: payment && target !== "opening" ? randomUUID() : null,
          });
        }
        const [method] = payment
          ? await tx
              .select()
              .from(paymentMethods)
              .where(eq(paymentMethods.id, payment.methodId))
              .for("share")
          : [];
        if (payment) {
          if (!method || method.archivedAt)
            invalid("Elegí un medio de pago activo.");
          if (payment.source === "cash" && method.kind !== "cash")
            invalid("La salida del cajón requiere el medio Efectivo.");
          const rows = assigned.flatMap((p) =>
            p.paymentId
              ? [
                  {
                    id: p.paymentId,
                    receiptId: p.documentId,
                    actorId: actor.id,
                    paymentMethodId: method.id,
                    paymentMethodName: method.name,
                    target: p.target,
                    amount: p.amount,
                    source: payment.source,
                    paidOn: day,
                    reference: reference || null,
                  },
                ]
              : [],
          );
          if (rows.length) await tx.insert(purchasePayments).values(rows);
          if (payment.source === "cash")
            await recordCashMovement(tx, current, {
              amount: cents(-integer(value)),
              kind: kind === "advance" ? "advance" : "supplier",
              methodName: method.name,
              methodKind: "cash",
              sourceType: "supplier-account",
              sourceId: id,
              concept:
                (kind === "advance" ? "Anticipo a " : "Pago a ") + vendor.name,
              reference,
            });
        }
        await tx
          .insert(entries)
          .values({
            id,
            branchId,
            supplierId,
            actorId: actor.id,
            kind,
            day,
            amount: value,
            reference: reference || null,
            proofKey: key,
            targetId: "targetId" in input ? input.targetId : null,
            days: kind === "terms" ? input.days : null,
            dueOn: "dueOn" in input ? input.dueOn : null,
            paymentMethodId: method?.id ?? null,
            paymentMethodName: method?.name ?? null,
            source: payment?.source ?? null,
          });
        if (assigned.length) await tx.insert(allocations).values(assigned);
        await audit(tx, actor, "supplier_account_entries", id, kind, {
          branchId,
          supplierId,
          amount: value,
          day,
          documents: plan.map((p) => p.id),
          target: "targetId" in input ? input.targetId : null,
        });
        return { id };
      },
    );
    keep = !result.replayed;
    return result.result;
  } finally {
    if (!keep && key && storage)
      await storage.delete(key).catch(() => undefined);
  }
}
