import { z } from "zod";
import { AppError } from "@/lib/errors";
import {
  cents,
  integer,
  roundedDivision,
  decimal,
} from "@/modules/inventory/decimal";
import { allocateShipping } from "@/modules/inventory/shipping";
import { vatRates } from "./amounts";
import type { InvoiceLine } from "./invoices";

const rate = z.enum(vatRates);
export const vatInput = z
  .object({
    basis: z.enum(["gross", "net"]),
    creditable: z.boolean(),
    rate,
    rates: z.array(rate).max(200),
    shippingRate: rate,
    printed: z.string().trim().max(24).optional(),
  })
  .strict();
export type VatDraft = z.infer<typeof vatInput>;
export type InvoiceVat = VatDraft & {
  net: string;
  tax: string;
  shippingTax: string;
  credit: string;
  cost: string;
};
const invalid = (message: string): never => {
  throw new AppError("VALIDATION", message, 400);
};

// Pool by rate before rounding. The receipt and the supplier balance stay gross.
export function splitInvoiceVat(
  lines: InvoiceLine[],
  shipping: string,
  total: string | null,
  draft?: VatDraft,
): { lines: InvoiceLine[]; shipping: string; vat: InvoiceVat | null } {
  if (!draft) return { lines, shipping, vat: null };
  const expense = !lines.length;
  if (
    draft.rates.length !== lines.length ||
    (expense && (draft.basis !== "gross" || !total || integer(shipping)))
  )
    invalid("Revisá los importes y las alícuotas de la factura A.");
  const amounts = expense
    ? [integer(total!)]
    : [...lines.map((l) => integer(l.amount!)), integer(shipping)];
  const rates = expense ? [draft.rate] : [...draft.rates, draft.shippingRate];
  const netInput = draft.basis === "net";
  const taxes = amounts.map(() => 0n);
  for (const r of new Set(rates)) {
    const bps = integer(r);
    const weights = amounts.map((a, i) => (rates[i] === r ? a : 0n));
    const tax = roundedDivision(
      weights.reduce((s, a) => s + a, 0n) * bps,
      10000n + (netInput ? 0n : bps),
    );
    allocateShipping(tax, weights).forEach((t, i) => (taxes[i] += t));
  }
  let tax = taxes.reduce((s, t) => s + t, 0n);
  if (draft.printed) {
    const printed = integer(decimal(draft.printed, 2)!);
    const diff = printed - tax;
    // Expenses have no item detail. On purchases only accept rounding differences.
    const tolerance = BigInt(
      amounts.filter((a, i) => a > 0n && integer(rates[i]) > 0n).length,
    );
    if (expense) {
      if (printed > roundedDivision(amounts[0] * 2700n, 12700n))
        invalid("El IVA supera el máximo para el total del gasto.");
      taxes[0] = printed;
    } else if (diff) {
      if (diff > tolerance || diff < -tolerance)
        invalid(
          "El IVA no coincide. Revisá las alícuotas y si los importes incluyen IVA.",
        );
      const i = taxes.indexOf(taxes.reduce((a, b) => (a > b ? a : b), 0n));
      if (
        !taxes[i] ||
        taxes[i] + diff < 0n ||
        (!netInput && taxes[i] + diff >= amounts[i])
      )
        invalid("Revisá el IVA impreso.");
      taxes[i] += diff;
    }
    tax = printed;
  }
  const gross = amounts.map((a, i) => (netInput ? a + taxes[i] : a));
  const due = gross.reduce((s, a) => s + a, 0n);
  const freight = expense ? 0n : gross.at(-1)!;
  const freightTax = expense ? 0n : taxes.at(-1)!;
  const credit = draft.creditable ? tax : 0n;
  const vat = {
    ...draft,
    net: cents(due - tax),
    tax: cents(tax),
    shippingTax: cents(freightTax),
    credit: cents(credit),
    cost: cents(due - credit),
  };
  if (expense) return { lines, shipping, vat };
  const allocations = allocateShipping(freight, gross.slice(0, -1));
  const shippingTaxes = allocateShipping(freightTax, allocations);
  return {
    vat,
    shipping: cents(freight),
    lines: lines.map((l, i) => ({
      ...l,
      amount: cents(gross[i]),
      freight: cents(allocations[i]),
      vat: {
        rate: rates[i],
        tax: cents(taxes[i]),
        shippingTax: cents(shippingTaxes[i]),
        credit: cents(draft.creditable ? taxes[i] + shippingTaxes[i] : 0n),
      },
    })),
  };
}
