import { localAmount, type DraftLine } from "./invoices";
import { resolveLine } from "./invoice-matching";
import { readAmount } from "./shipments";
import { cents, integer } from "@/modules/inventory/decimal";
import { allocateShipping } from "@/modules/inventory/shipping";
export type Adjustment = {
  kind: "tax" | "discount";
  label: string;
  amount: string;
};

// Propose a proportional allocation only when the printed totals reconcile
// exactly. Never add informational taxes to an already balanced invoice.
export function reconcileAdjustments(
  lines: DraftLine[],
  adjustments: Adjustment[],
  shipping: string,
  total: string,
) {
  const gross = readAmount(total, 2, true),
    freight = readAmount(shipping || "0");
  const amounts = lines.map((l) => readAmount(l.amount, 2, true));
  if (
    !adjustments.length ||
    !amounts.length ||
    !gross ||
    !freight ||
    amounts.some((a) => !a)
  )
    return null;
  const weights = amounts.map((a) => integer(a!));
  const net = integer(gross) - integer(freight);
  const delta = net - weights.reduce((sum, a) => sum + a, 0n);
  const detected = adjustments.reduce(
    (sum, a) =>
      sum + (a.kind === "tax" ? 1n : -1n) * integer(readAmount(a.amount)!),
    0n,
  );
  if (!delta || net <= 0n || delta !== detected) return null;
  const adjusted = allocateShipping(net, weights);
  return adjusted.every((a) => a > 0n)
    ? adjusted.map((a) => localAmount(cents(a)))
    : null;
}
function value(v: string) {
  const clean = v.replace(/[^\d.,]/g, "");
  return /^\d+\.\d{1,2}$/.test(clean)
    ? clean.replace(".", ",")
    : clean.replaceAll(".", "");
}
// Some vendors print description | count | unit price | total. A trailing
// number may also be a product code, so require the arithmetic to agree.
function lineDescription(text: string, amount: string) {
  const label = text.replace(/\$/g, "").trim();
  const cols = label.match(/^(.+?)\s+(\d{1,3}(?:[,.]0{1,3})?)\s+([\d.,]+)$/);
  if (!cols || /(?:\bx|\d\s*x|×)\s*$/i.test(cols[1]) || /^\d+\s/.test(cols[1]))
    return label;
  const count = Number(cols[2].replace(",", "."));
  const price = readAmount(value(cols[3]), 2, true);
  if (
    !count ||
    !price ||
    integer(price) * BigInt(count) !== integer(readAmount(amount)!)
  )
    return label;
  return count + " " + cols[1];
}
export function readInvoiceText(
  text: string,
  items: { id: string; name: string; unit: string }[],
) {
  const lines: DraftLine[] = [];
  const adjustments: Adjustment[] = [];
  let shipping = "",
    total = "",
    day = "",
    number = "",
    vendor = "";
  const rows = text
    .split(/\r?\n/)
    .map((s) => s.trim().slice(0, 350))
    .filter(Boolean)
    .slice(0, 180);
  for (const row of rows) {
    const date = row.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d\d|\d\d)\b/);
    if (date && !day)
      day =
        (date[3].length === 2 ? "20" : "") +
        date[3] +
        "-" +
        date[2].padStart(2, "0") +
        "-" +
        date[1].padStart(2, "0");
    const ref = row.match(/\b(\d{4,5})\s*-\s*(\d{6,10})\b/);
    if (ref && !number) number = ref[1] + "-" + ref[2];
    if (
      !vendor &&
      /[a-záéíóúñ]{3}/i.test(row) &&
      !/\d|factura|ticket|original|consumidor|remito|duplicado|cuit|responsable|cantidad|total/i.test(
        row,
      )
    ) {
      vendor = row.slice(0, 140);
      continue;
    }
    const adjustment = row.match(
      /^(descuentos?|dcto\.?|dto\.?|bonificaci[oó]n|iva|i\.v\.a\.?|impuestos?(?: internos?)?|percepci[oó]n|iibb)\b.*?(?:\s|\$|-)(\d[\d.,]*)\s*-?$/i,
    );
    if (adjustment) {
      const amount = value(adjustment[2]);
      if (readAmount(amount, 2, true))
        adjustments.push({
          kind: /^(d|b)/i.test(adjustment[1]) ? "discount" : "tax",
          amount,
          label: row,
        });
      continue;
    }
    const last = row.match(/(?:^|\s|\$)(\d[\d.,]*)\s*$/);
    if (!last || date || ref) continue;
    const amount = value(last[1]);
    if (!readAmount(amount, 2, true)) continue;
    if (
      /^\s*(?:importe\s+)?total\b(?!\s*(?:iva|impuesto|neto|gravado|descuentos?))/i.test(
        row,
      )
    ) {
      total = amount;
      continue;
    }
    if (/^\s*(?:flete|env[ií]o)\b/i.test(row) && !shipping) {
      shipping = amount;
      continue;
    }
    if (
      /sub\s*total|total|efectivo|cr[eé]dito|d[eé]bito|tarjeta|cuit|c\.u\.i\.t|iva\b|impuesto|descuento|vuelto|cambio|flete|env[ií]o|percepci[oó]n|saldo|fecha|neto|pago|autorizaci[oó]n|importe|exento/i.test(
        row,
      ) ||
      lines.length >= 30
    )
      continue;
    const label = lineDescription(row.slice(0, last.index), amount);
    if (!/[a-záéíóúñ]{3}/i.test(label)) continue;
    const { quantity, itemId, unit } = resolveLine(
      { label, quantity: "", amount, itemId: "", unit: "" },
      items,
      { scope: "", presentations: [], links: [] },
    );
    lines.push({ label, quantity, amount, itemId, unit });
  }
  const sum = lines.reduce((n, l) => n + integer(readAmount(l.amount)!), 0n);
  return {
    lines,
    adjustments,
    day,
    number,
    vendor,
    total,
    shipping,
    balanced:
      !!lines.length &&
      !!total &&
      integer(readAmount(total)!) ===
        sum + integer(readAmount(shipping || "0")!),
  };
}
