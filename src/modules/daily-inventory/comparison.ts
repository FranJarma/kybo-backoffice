import {
  integer,
  six,
  SCALE,
  roundedDivision,
} from "@/modules/inventory/decimal";
import type {
  CountComparison,
  CountDetail,
  CountHistoryComparison,
  CountHistoryRow,
} from "./types";

// Cumulative signed totals are taken from committed kardex rows at each submission.
// Subtract snapshots instead of assuming timestamps/sequences reflect commit order.
export function compareCount(
  current: {
    itemId: string;
    quantity: string;
    unitCost: string | null;
    tolerance?: string;
    movementTotals: Record<string, string>;
  },
  previous?: { quantity: string; movementTotals: Record<string, string> },
  previousDate: string | null = null,
): CountComparison {
  const tolerance = current.tolerance ?? "0.000000";
  if (!previous)
    return {
      itemId: current.itemId,
      previousDate: null,
      tolerance,
      outsideTolerance: false,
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
    previousDate,
    tolerance,
    outsideTolerance:
      (difference < 0n ? -difference : difference) > integer(tolerance),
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

export function summarizeCountReview(
  review: NonNullable<CountDetail["review"]>,
): CountHistoryComparison {
  let missingCount = 0,
    excessCount = 0,
    uncomparedCount = 0,
    missingCostCount = 0;
  let estimatedLoss = 0n;
  let outsideToleranceCount = 0;
  for (const row of review.rows) {
    if (row.difference === null) {
      uncomparedCount++;
      continue;
    }
    const difference = integer(row.difference);
    if (row.outsideTolerance) outsideToleranceCount++;
    if (difference < 0n) {
      missingCount++;
      if (row.estimatedLoss === null) missingCostCount++;
      else estimatedLoss += integer(row.estimatedLoss);
    } else if (difference > 0n) excessCount++;
  }
  return {
    previousDate: review.previousDate,
    missingCount,
    excessCount,
    uncomparedCount,
    comparedCount: review.rows.length - uncomparedCount,
    estimatedLoss: six(estimatedLoss),
    missingCostCount,
    outsideToleranceCount,
  };
}

export function historyRow(detail: CountDetail): CountHistoryRow {
  return {
    ...detail.summary,
    comparison: detail.review ? summarizeCountReview(detail.review) : null,
  };
}
