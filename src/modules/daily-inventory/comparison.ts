import {
  integer,
  six,
  SCALE,
  roundedDivision,
} from "@/modules/inventory/decimal";
import type { CountComparison } from "./types";

// Cumulative signed totals are taken from committed kardex rows at each submission.
// Subtract snapshots instead of assuming timestamps/sequences reflect commit order.
export function compareCount(
  current: {
    itemId: string;
    quantity: string;
    unitCost: string | null;
    movementTotals: Record<string, string>;
  },
  previous?: { quantity: string; movementTotals: Record<string, string> },
): CountComparison {
  if (!previous)
    return {
      itemId: current.itemId,
      previousQuantity: null,
      expectedQuantity: null,
      difference: null,
      estimatedLoss: null,
      movements: {},
    };
  let expected = integer(previous.quantity);
  const movements: Record<string, string> = {};
  for (const action of new Set([
    ...Object.keys(previous.movementTotals),
    ...Object.keys(current.movementTotals),
  ])) {
    const delta =
      integer(current.movementTotals[action] ?? "0.000000") -
      integer(previous.movementTotals[action] ?? "0.000000");
    // Book corrections/opening balances record an existing physical quantity;
    // applying them to a previous physical count would count the correction twice.
    if (action !== "count" && action !== "opening") expected += delta;
    if (delta !== 0n) movements[action] = six(delta);
  }
  const difference = integer(current.quantity) - expected;
  return {
    itemId: current.itemId,
    previousQuantity: previous.quantity,
    expectedQuantity: six(expected),
    difference: six(difference),
    estimatedLoss:
      difference >= 0n
        ? "0.000000"
        : current.unitCost === null
          ? null
          : six(
              roundedDivision(-difference * integer(current.unitCost), SCALE),
            ),
    movements,
  };
}
