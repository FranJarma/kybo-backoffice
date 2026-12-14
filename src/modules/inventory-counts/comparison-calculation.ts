import { AppError } from "@/lib/errors";
import {
  integer,
  roundedDivision,
  safeScaled,
  SCALE,
  six,
} from "@/modules/inventory/decimal";
import type {
  CountBaseUnit,
  CountComparisonCoverage,
  CountComparisonStatus,
} from "./types";
import {
  classifyCountMovement,
  COUNT_CLASSIFICATION_POLICY_VERSION,
  latestCountAttributions,
  sameCountScope,
  type CountClassifiedMovement,
  type CountLedgerMovement,
  type CountMovementBoundary,
  type CountTimingAttribution,
} from "./movement-classification";

export type CountPhysicalObservation = CountMovementBoundary & {
  baseUnit: CountBaseUnit;
  observedQuantity: string;
  pendingMovements: boolean;
  pendingMovementsNote?: string;
  reviewState: "reviewed" | "pending" | "disputed";
};
export type CountCostReference = {
  unitCost: string | null;
  method: "weighted_average_at_cutoff" | "unknown";
  asOf: string | null;
};
export type CountToleranceReference = {
  absoluteQuantity: string;
  relativePercent: string;
  settingsRevision: number;
};
export type CountComparisonInput = {
  baseline: CountPhysicalObservation | null;
  observation: CountPhysicalObservation;
  bookPhysicalAtCutoff: string | null;
  movements: readonly CountLedgerMovement[];
  attributions: readonly CountTimingAttribution[];
  comparisonVersion: number;
  costReference: CountCostReference;
  toleranceReference: CountToleranceReference;
  stockTracked?: boolean;
  limitations?: readonly string[];
};
export type CountComparisonEvidence = CountComparisonCoverage & {
  classificationPolicyVersion: number;
  interval: {
    baselineObservationId: string | null;
    observationId: string;
    cutoffStart: string | null;
    cutoffEnd: string;
    startAt: string | null;
    endAt: string;
    elapsedDays: number | null;
  };
  valuationKnown: boolean;
  costReference: CountCostReference;
  toleranceReference: CountToleranceReference;
  movements: CountClassifiedMovement[];
  baselinePendingMovementsNote: string | null;
  pendingMovementsNote: string | null;
  physicalNetMovement: string;
  accountingNetMovement: string;
  documentedWaste: string;
  documentedInternalUse: string;
  estimatedPeriodDifferenceValue: string | null;
  estimatedBookAdjustmentValue: string | null;
  effectiveTolerance: string | null;
  withinTolerance: boolean | null;
};
export type CountComparisonCalculation = {
  expectedFromPreviousObservation: string | null;
  observedQuantity: string;
  bookPhysicalAtCutoff: string | null;
  periodDifference: string | null;
  bookAdjustmentNeeded: string | null;
  status: CountComparisonStatus;
  coverage: CountComparisonEvidence;
  limitations: string[];
  movementIds: string[];
  movements: CountClassifiedMovement[];
  comparisonVersion: number;
  physicalNetMovement: string;
  accountingNetMovement: string;
  documentedWaste: string;
  documentedInternalUse: string;
  estimatedPeriodDifferenceValue: string | null;
  estimatedBookAdjustmentValue: string | null;
  effectiveTolerance: string | null;
  withinTolerance: boolean | null;
};

function invalidEvidence(): never {
  throw new AppError(
    "COUNT_EVIDENCE_INVALID",
    "La evidencia del control requiere revisión.",
    409,
  );
}
function quantity(value: string, nonnegative = false, digits: 18 | 24 = 18) {
  if (!/^-?\d+\.\d{6}$/.test(value)) invalidEvidence();
  const result = safeScaled(integer(value), digits);
  if (nonnegative && result < 0n) invalidEvidence();
  return result;
}
const absolute = (value: bigint) => (value < 0n ? -value : value);
const storedQuantity = (value: bigint) => six(safeScaled(value, 18));
function estimate(value: bigint | null, unitCost: bigint | null) {
  if (value === null || unitCost === null) return null;
  const rounded = roundedDivision(absolute(value) * unitCost, SCALE);
  return six(safeScaled(value < 0n ? -rounded : rounded, 24));
}

/** Pure calculation. Physical consumption comes exclusively from ledger
 * membership; the book snapshot is used only for the separate correction. */
export function calculateCountComparison(
  input: CountComparisonInput,
): CountComparisonCalculation {
  const { baseline, observation } = input;
  if (
    !Number.isSafeInteger(input.comparisonVersion) ||
    input.comparisonVersion < 1 ||
    observation.cutoffSequence < 0n ||
    !Number.isFinite(new Date(observation.measuredAt).getTime())
  )
    invalidEvidence();
  if (
    baseline &&
    (!sameCountScope(baseline, observation) ||
      baseline.cutoffSequence < 0n ||
      baseline.cutoffSequence > observation.cutoffSequence ||
      new Date(baseline.measuredAt).getTime() >
        new Date(observation.measuredAt).getTime())
  )
    invalidEvidence();
  const observed = quantity(observation.observedQuantity, true);
  const previous = baseline ? quantity(baseline.observedQuantity, true) : null;
  const book =
    input.stockTracked === false || input.bookPhysicalAtCutoff === null
      ? null
      : quantity(input.bookPhysicalAtCutoff, true);
  const cost =
    input.costReference.unitCost === null
      ? null
      : quantity(input.costReference.unitCost, true, 24);
  const toleranceAbsolute = quantity(
    input.toleranceReference.absoluteQuantity,
    true,
  );
  const tolerancePercent = quantity(
    input.toleranceReference.relativePercent,
    true,
  );

  const attributions = latestCountAttributions(input.attributions);
  const seen = new Set<string>();
  for (const row of input.movements) {
    if (seen.has(row.movementId) || row.sequence < 0n) invalidEvidence();
    seen.add(row.movementId);
    quantity(row.quantity);
  }
  const movements = baseline
    ? input.movements
        .map((row) =>
          classifyCountMovement(
            row,
            baseline,
            observation,
            attributions.get(row.movementId),
          ),
        )
        .filter((row): row is CountClassifiedMovement => row !== null)
        .sort((a, b) =>
          BigInt(a.sequence) < BigInt(b.sequence)
            ? -1
            : BigInt(a.sequence) > BigInt(b.sequence)
              ? 1
              : a.movementId.localeCompare(b.movementId),
        )
    : [];
  const physicalNet = movements.reduce(
    (total, row) => total + integer(row.physicalQuantity),
    0n,
  );
  const accountingNet = movements
    .filter((row) => row.category === "accounting")
    .reduce((total, row) => total + integer(row.quantity), 0n);
  const waste = movements
    .filter((row) => row.category === "waste")
    .reduce((total, row) => total - integer(row.physicalQuantity), 0n);
  const internalUse = movements
    .filter((row) => row.category === "internal_use")
    .reduce((total, row) => total - integer(row.physicalQuantity), 0n);
  const limitations = new Set(input.limitations ?? []);
  for (const row of movements)
    for (const limitation of row.limitations) limitations.add(limitation);
  const comparable =
    input.stockTracked !== false &&
    (!baseline || baseline.baseUnit === observation.baseUnit);
  if (input.stockTracked === false) limitations.add("stock_not_tracked");
  if (baseline && baseline.baseUnit !== observation.baseUnit)
    limitations.add("base_unit_changed");
  if (book === null && input.stockTracked !== false)
    limitations.add("book_snapshot_missing");
  const provisionalBaseline =
    baseline !== null && baseline.reviewState !== "reviewed";
  if (provisionalBaseline)
    limitations.add(
      baseline.reviewState === "disputed"
        ? "baseline_disputed"
        : "baseline_pending_review",
    );
  const pendingMovements =
    observation.pendingMovements || !!baseline?.pendingMovements;
  if (pendingMovements) limitations.add("declared_pending_movements");
  if (observation.reviewState === "disputed")
    limitations.add("observation_disputed");
  const expected =
    previous !== null && comparable ? previous + physicalNet : null;
  if (expected !== null && expected < 0n)
    limitations.add("negative_expected_quantity");
  const periodDifference = expected === null ? null : observed - expected;
  const bookAdjustment = book === null ? null : observed - book;
  const toleranceRelative =
    expected === null
      ? null
      : roundedDivision(absolute(expected) * tolerancePercent, 100n * SCALE);
  const tolerance =
    toleranceRelative === null
      ? null
      : toleranceAbsolute > toleranceRelative
        ? toleranceAbsolute
        : toleranceRelative;
  const withinTolerance =
    periodDifference === null || tolerance === null
      ? null
      : absolute(periodDifference) <= tolerance;
  const breakdown = {
    physicalNetMovement: storedQuantity(physicalNet),
    accountingNetMovement: storedQuantity(accountingNet),
    documentedWaste: storedQuantity(waste),
    documentedInternalUse: storedQuantity(internalUse),
    estimatedPeriodDifferenceValue: estimate(periodDifference, cost),
    estimatedBookAdjustmentValue: estimate(bookAdjustment, cost),
    effectiveTolerance: tolerance === null ? null : storedQuantity(tolerance),
    withinTolerance,
  };
  const status: CountComparisonStatus = !comparable
    ? "not_comparable"
    : !baseline
      ? "initial"
      : limitations.size
        ? "provisional"
        : "conclusive";
  const coverage: CountComparisonEvidence = {
    complete: comparable && baseline !== null && limitations.size === 0,
    pendingMovements,
    provisionalBaseline,
    limitations: [...limitations].sort(),
    classificationPolicyVersion: COUNT_CLASSIFICATION_POLICY_VERSION,
    interval: {
      baselineObservationId: baseline?.observationId ?? null,
      observationId: observation.observationId,
      cutoffStart: baseline?.cutoffSequence.toString() ?? null,
      cutoffEnd: observation.cutoffSequence.toString(),
      startAt: baseline?.measuredAt ?? null,
      endAt: observation.measuredAt,
      elapsedDays: baseline
        ? (new Date(observation.measuredAt).getTime() -
            new Date(baseline.measuredAt).getTime()) /
          86_400_000
        : null,
    },
    valuationKnown: cost !== null,
    costReference: { ...input.costReference },
    toleranceReference: { ...input.toleranceReference },
    baselinePendingMovementsNote: baseline?.pendingMovements
      ? (baseline.pendingMovementsNote ?? "")
      : null,
    pendingMovementsNote: observation.pendingMovements
      ? (observation.pendingMovementsNote ?? "")
      : null,
    movements,
    ...breakdown,
  };
  return {
    expectedFromPreviousObservation:
      expected === null ? null : storedQuantity(expected),
    observedQuantity: storedQuantity(observed),
    bookPhysicalAtCutoff: book === null ? null : storedQuantity(book),
    periodDifference:
      periodDifference === null ? null : storedQuantity(periodDifference),
    bookAdjustmentNeeded:
      bookAdjustment === null ? null : storedQuantity(bookAdjustment),
    status,
    coverage,
    limitations: coverage.limitations,
    movementIds: movements.map((row) => row.movementId),
    movements,
    comparisonVersion: input.comparisonVersion,
    ...breakdown,
  };
}
