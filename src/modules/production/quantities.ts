import {
  decimal,
  integer,
  roundedDivision,
  SCALE,
} from "@/modules/inventory/decimal";
import { consumptionQuantity } from "@/modules/recipes/waste";

// Scale the entire batch before rounding. Only suggestions are rounded. A tiny
// positive amount needs an actual measurement instead of a silent zero.
export function suggestedConsumption(
  option: { quantity: string; wastePercent?: string },
  output: string,
  yieldQuantity: string,
) {
  try {
    const scaled = consumptionQuantity(
      option.quantity,
      option.wastePercent,
      integer(decimal(output, 6, true, true)!),
      integer(yieldQuantity),
    );
    const whole = roundedDivision(integer(scaled), SCALE);
    return whole ? whole.toString() : "";
  } catch {
    return "";
  }
}

const wholeNumbers = new Intl.NumberFormat("es-AR");

// Canonical stock quantities may have six decimal places. A manual adjustment
// must remain visible in both the confirmation and the historical record.
export function productionQuantity(value: string, unit: string) {
  const [whole, fraction = ""] = value.split(".");
  const digits = fraction.replace(/0+$/, "");
  return `${wholeNumbers.format(BigInt(whole))}${digits ? "," + digits : ""} ${unit === "unit" ? "unid." : unit}`;
}
