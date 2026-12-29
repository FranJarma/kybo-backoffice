import {
  cents,
  decimal,
  integer,
  roundedDivision,
  six,
  SCALE,
  safeQuantity,
} from "@/modules/inventory/decimal";
import { allocateShipping } from "@/modules/inventory/shipping";
import { AppError } from "@/lib/errors";
import {
  importMatches,
  type CostSettings,
  type Ingredient,
  type QuoteLine,
} from "./shipments";
import type { LearnedLink, Presentation } from "./invoice-matching";

export type DocumentKind = "receipt" | "historical" | "expense";
export type InvoicePayment = {
  status: "paid" | "partial";
  amount: string;
  paymentMethodId: string;
  source: "cash" | "external";
  paidOn: string;
  reference: string;
};
export function invoiceBalance(total: string, paidAmount: string) {
  return cents(integer(total) - integer(paidAmount));
}
export function checkInvoicePayment(
  total: string,
  status: InvoicePayment["status"],
  amount: string,
) {
  const paid = integer(amount),
    due = integer(total);
  if (paid <= 0n || paid > due)
    return "El importe pagado debe ser positivo y no superar el saldo.";
  if (status === "partial" && paid === due)
    return "El importe cubre todo el saldo. Elegí el pago total.";
  if (status === "paid" && paid !== due)
    return "El pago total debe cubrir el saldo completo.";
  return "";
}
export type DraftLine = {
  itemId: string;
  unit: string;
  quantity: string;
  amount: string;
  label?: string;
  vatRate?: import("./invoice-vat").VatDraft["rate"];
};
export type InvoiceLine = {
  vat?: { rate: string; tax: string; shippingTax: string; credit: string };
  link?: LearnedLink;
  itemId: string;
  name: string;
  unit: string;
  baseQuantity: string;
  amount: string | null;
  freight: string;
};
export type Invoice = {
  vat?: import("./invoice-vat").InvoiceVat | null;
  id: string;
  receiptId?: string | null;
  paidAmount?: string | null;
  kind: DocumentKind;
  day: string;
  vendor: string;
  number: string;
  concept: string;
  total: string | null;
  shipping: string;
  photo: boolean;
  lines: InvoiceLine[];
};
export type Options = {
  purchasable: string[];
  paymentMethods: { id: string; name: string; kind: string }[];
  catalog?: Pick<Ingredient, "id" | "name" | "unit">[];
  links?: LearnedLink[];
  presentations?: Presentation[];
  vendors: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  today: string;
};
export const localAmount = (v: string) =>
  v
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
    .replace(".", ",");
export const factor = (u: string) => (u === "g" || u === "ml" ? 1000n : 1n);
export function invoiceLines(
  draft: DraftLine[],
  items: Pick<Ingredient, "id" | "name" | "unit">[],
  freight: string,
) {
  const costs = draft.map((l) => decimal(l.amount, 2, true, true)!);
  const pieces = allocateShipping(integer(freight), costs.map(integer));
  return draft.map((l, i) => {
    const item = items.find((x) => x.id === l.itemId);
    if (!item || item.unit !== l.unit)
      throw new AppError(
        "VALIDATION",
        "Revisá el insumo y la unidad de cada renglón.",
        400,
      );
    const qty = integer(decimal(l.quantity, 6, true, true)!) * factor(l.unit);
    if (l.unit === "unit" && qty % SCALE)
      throw new AppError(
        "VALIDATION",
        "Ingresá unidades enteras para " + item.name + ".",
        400,
      );
    return {
      itemId: item.id,
      name: item.name,
      unit: l.unit,
      baseQuantity: safeQuantity(qty),
      amount: costs[i],
      freight: cents(pieces[i]),
    };
  });
}
export function purchaseBasis(line: InvoiceLine) {
  return (
    integer(line.amount!) +
    integer(line.freight) -
    integer(line.vat?.credit ?? "0.00")
  );
}
export function landed(line: InvoiceLine) {
  if (line.amount === null || integer(line.baseQuantity) <= 0n) return null;
  return six(
    roundedDivision(
      purchaseBasis(line) * SCALE * 10000n * factor(line.unit),
      integer(line.baseQuantity),
    ),
  );
}
export function sameReplacement(
  unit: string,
  current: string | null,
  price: string | null,
) {
  if (current === null || price === null) return false;
  return (
    roundedDivision(integer(current), factor(unit)) ===
    roundedDivision(integer(price), factor(unit))
  );
}
export function canQuoteLocally(item: Ingredient, settings: CostSettings) {
  if (
    item.preparation ||
    item.pack === "lid" ||
    item.pack === "cup" ||
    settings.importCosts?.some((cost) => importMatches(item, cost.itemId)) ||
    (item.pack === "pearls" && settings.pearlsBobPerKg?.trim())
  )
    return false;
  return !settings.shipments.some((s) =>
    s.lines.some((l) => importMatches(item, l.itemId) && l.amount.trim()),
  );
}
export function updateLocalQuote(settings: CostSettings, fresh: QuoteLine) {
  return [
    ...(settings.local ?? []).filter((i) => i.itemId !== fresh.itemId),
    fresh,
  ];
}
export function priceFromInvoice(
  line: InvoiceLine,
  settings: CostSettings,
  item?: Ingredient,
) {
  if (
    !item ||
    item.unit !== line.unit ||
    !canQuoteLocally(item, settings) ||
    !line.amount ||
    !integer(line.amount) ||
    integer(line.baseQuantity) <= 0n ||
    integer(line.baseQuantity) % factor(line.unit)
  )
    return null;
  const fresh: QuoteLine = {
    itemId: item.id,
    quantity: localAmount(six(integer(line.baseQuantity) / factor(line.unit))),
    amount: localAmount(cents(purchaseBasis(line))),
    currency: "ARS",
  };
  return updateLocalQuote(settings, fresh);
}
export function totalOf(lines: InvoiceLine[], shipping: string) {
  return cents(
    lines.reduce((n, l) => n + integer(l.amount!), integer(shipping)),
  );
}
export function toReceiptLine(l: InvoiceLine) {
  const qty = integer(l.baseQuantity),
    expected = integer(l.amount!);
  const unit = roundedDivision(expected * 10n ** 10n, qty);
  if (roundedDivision(qty * unit, 10n ** 10n) !== expected)
    throw new AppError(
      "VALIDATION",
      "El precio por unidad requiere más decimales. Recibí esa presentación desde Compras.",
      400,
    );
  return {
    itemId: l.itemId,
    quantity: localAmount(l.baseQuantity),
    unitPrice: localAmount(six(unit)),
  };
}
