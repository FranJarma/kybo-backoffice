import { decimal, integer, safeQuantity } from "@/modules/inventory/decimal";
import { AppError } from "@/lib/errors";
import { formatTransferAmount } from "@/modules/transfers/quantities";

export function parseCountQuantity(value: string, baseUnit: string) {
  return safeQuantity(integer(decimal(value, baseUnit === "unit" ? 6 : 9)!));
}

// The total is always normalized to the ledger unit. Empty fields are not a count.
export function countTotal(
  loose: string,
  packages: string,
  packQuantity: string | undefined,
  baseUnit: string,
) {
  if (!loose.trim() && (!packQuantity || !packages.trim())) return null;
  const looseQuantity = integer(decimal(loose.trim() || "0", 6)!);
  if (!packQuantity || !packages.trim())
    return formatTransferAmount(safeQuantity(looseQuantity), baseUnit);
  if (!/^\d{1,12}$/.test(packages.trim()))
    throw new AppError("VALIDATION", "Ingresá envases cerrados enteros.", 400);
  return formatTransferAmount(
    safeQuantity(
      looseQuantity + BigInt(packages.trim()) * integer(packQuantity),
    ),
    baseUnit,
  );
}
