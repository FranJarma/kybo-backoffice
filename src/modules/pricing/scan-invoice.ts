import type { DraftLine } from "./invoices";
import { readAmount } from "./shipments";
import { integer } from "@/modules/inventory/decimal";
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
function value(v: string) {
  const clean = v.replace(/[^\d.,]/g, "");
  return /^\d+\.\d{1,2}$/.test(clean)
    ? clean.replace(".", ",")
    : clean.replaceAll(".", "");
}
export function readInvoiceText(
  text: string,
  items: { id: string; name: string; unit: string }[],
) {
  const lines: DraftLine[] = [];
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
    const label = row.slice(0, last.index).replace(/\$/g, "").trim();
    const key = " " + normalize(label) + " ";
    if (!/[a-záéíóúñ]{3}/i.test(label)) continue;
    const matches = items.filter((i) =>
      key.includes(" " + normalize(i.name) + " "),
    );
    const match = matches.length === 1 ? matches[0] : undefined;
    const count = label.match(
      /^(\d{1,4}(?:[,.]\d{1,3})?)\s*(?:x\s+)?(?=[a-záéíóúñ])/i,
    );
    const qty = count ? value(count[1]) : "";
    const unit = match?.unit ?? "";
    // Never assume a case, a bottle or a pack contains one base unit.
    const quantity =
      qty &&
      match &&
      !/\b(caja|pack|bolsa|bulto|cajon|sachet|docena)s?\b/i.test(label) &&
      (unit === "unit" ||
        (unit === "g" && /^\d+(?:,\d+)?\s*kg\b/i.test(label)) ||
        (unit === "ml" && /^\d+(?:,\d+)?\s*(l|lt|litros?)\b/i.test(label)))
        ? qty
        : "";
    lines.push({ label, quantity, amount, itemId: match?.id ?? "", unit });
  }
  const sum = lines.reduce((n, l) => n + integer(readAmount(l.amount)!), 0n);
  return {
    lines,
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
