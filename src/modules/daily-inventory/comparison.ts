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
  CountPhase,
  CountThresholds,
  CountSeverity,
  CountResult,
  CountLocationEntry,
} from "./types";

// Cumulative signed totals are taken from committed kardex rows at each submission.
// Subtract snapshots instead of assuming timestamps/sequences reflect commit order.
export function compareCount(
  current: {
    itemId: string;
    quantity: string | null;
    unitCost: string | null;
    tolerance?: string;
    thresholds?: CountThresholds | null;
    movementTotals: Record<string, string>;
    locationCounts?: CountLocationEntry[] | null;
  },
  previous?: {
    quantity: string | null;
    movementTotals: Record<string, string>;
    locationCounts?: CountLocationEntry[] | null;
  },
  previousDate: string | null = null,
  phase: CountPhase = "closing",
): CountComparison {
  const tolerance = current.tolerance ?? "0.000000";
  const thresholds = current.thresholds ?? null;
  if (current.quantity === null || previous?.quantity == null)
    return {
      itemId: current.itemId,
      previousDate: null,
      tolerance,
      outsideTolerance: false,
      thresholds,
      deviationPercent: null,
      severity: "uncompared",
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
  const magnitude = difference < 0n ? -difference : difference;
  const numerator = magnitude * 100n * SCALE;
  const deviationPercent =
    expected > 0n
      ? six((difference < 0n ? -1n : 1n) * roundedDivision(numerator, expected))
      : difference === 0n && expected === 0n
        ? "0.000000"
        : null;
  let severity: CountSeverity = "normal";
  if (!thresholds) {
    // Counts recorded before percentage thresholds keep their original tolerance.
    severity = magnitude > integer(tolerance) ? "critical" : "normal";
  } else if (
    expected < 0n ||
    (expected === 0n && magnitude > 0n) ||
    (thresholds.criticalQuantity !== null &&
      magnitude >= integer(thresholds.criticalQuantity)) ||
    (expected > 0n &&
      numerator > integer(thresholds.criticalPercent) * expected)
  ) {
    severity = "critical";
  } else if (
    phase === "opening"
      ? magnitude > integer(tolerance)
      : expected > 0n &&
        numerator > integer(thresholds.normalPercent) * expected
  ) {
    severity = "warning";
  }
  // A branch-wide surplus/shortage is distinct from a location mismatch.
  // Only compare locations when both controls used the same location identities.
  const locationsComparable =
    current.locationCounts?.length &&
    current.locationCounts.length === previous.locationCounts?.length &&
    current.locationCounts.every((location) =>
      previous.locationCounts?.some(
        (old) => old.locationId === location.locationId,
      ),
    );
  const locationDifferences = locationsComparable
    ? current.locationCounts!.map((location) => {
        const old = previous.locationCounts!.find(
          (entry) => entry.locationId === location.locationId,
        )!;
        const comparison = compareCount(
          { ...location, itemId: current.itemId, unitCost: null },
          old,
          previousDate,
          phase,
        );
        return {
          locationId: location.locationId,
          expectedQuantity: comparison.expectedQuantity,
          difference: comparison.difference,
        };
      })
    : undefined;
  const possibleTransfer =
    difference === 0n &&
    Boolean(
      locationDifferences?.some(
        (location) =>
          location.difference !== null &&
          (integer(location.difference) < -integer(tolerance) ||
            integer(location.difference) > integer(tolerance)),
      ),
    );
  if (possibleTransfer && severity === "normal") severity = "warning";
  return {
    itemId: current.itemId,
    previousDate,
    locationDifferences,
    possibleTransfer,
    tolerance,
    outsideTolerance: severity === "critical",
    thresholds,
    deviationPercent,
    severity,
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
  let possibleTransferCount = 0;
  for (const row of review.rows) {
    if (row.difference === null) {
      uncomparedCount++;
      continue;
    }
    const difference = integer(row.difference);
    if (row.possibleTransfer) possibleTransferCount++;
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
    ...(possibleTransferCount ? { possibleTransferCount } : {}),
  };
}

export function summarizeCountResult(
  review: NonNullable<CountDetail["review"]>,
): CountResult {
  const result: CountResult = {
    normalCount: 0,
    warningCount: 0,
    criticalCount: 0,
    uncomparedCount: 0,
    severity: "uncompared",
  };
  for (const row of review.rows) result[`${row.severity}Count`]++;
  result.severity = result.criticalCount
    ? "critical"
    : result.warningCount
      ? "warning"
      : result.uncomparedCount
        ? "uncompared"
        : "normal";
  return result;
}

export function historyRow(detail: CountDetail): CountHistoryRow {
  return {
    ...detail.summary,
    result: detail.result,
    comparison: detail.review ? summarizeCountReview(detail.review) : null,
  };
}
