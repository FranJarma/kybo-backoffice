import { money } from "@/lib/number-format";
import { integer, roundedDivision, SCALE } from "@/modules/inventory/decimal";
import { displayCost } from "@/modules/catalog/entry-units";
import {
  transferEntryUnit,
  formatTransferAmount,
  formatTransferQuantity,
} from "@/modules/transfers/quantities";

// Read-only summaries. Keep the exact base amount for counts and transfers.
export function stockQuantity(value: string, baseUnit: string) {
  if (baseUnit !== "ml" && baseUnit !== "g")
    return formatTransferQuantity(value, baseUnit);
  const amount = integer(value);
  const absolute = amount < 0n ? -amount : amount;
  if (absolute > 0n && absolute < SCALE)
    return amount < 0n ? `> -1 ${baseUnit}` : `<1 ${baseUnit}`;
  const rounded = roundedDivision(absolute, SCALE);
  const large = rounded / 1000n;
  const small = rounded % 1000n;
  const parts = [];
  if (large)
    parts.push(
      `${large.toLocaleString("es-AR")} ${baseUnit === "ml" ? "L" : "kg"}`,
    );
  if (small || !large) parts.push(`${small} ${baseUnit}`);
  return (amount < 0n ? "-" : "") + parts.join(" ");
}
export function stockBaseQuantity(value: string, baseUnit: string) {
  return `${formatTransferAmount(value, "unit")} ${baseUnit === "unit" ? "unid." : baseUnit}`;
}
export function stockUnitCost(value: string | null, baseUnit: unknown) {
  if (value === null) return "Pendiente";
  const unit = transferEntryUnit(baseUnit);
  return unit
    ? `${money(displayCost(unit.unit, value).replace(",", "."))} /${unit.symbol}`
    : money(value);
}
