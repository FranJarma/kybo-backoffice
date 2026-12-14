import { AppError } from "@/lib/errors";
import { integer, six } from "@/modules/inventory/decimal";
import type { CountMovementDisposition } from "./types";

/** Changes to these rules require a new policy and a new comparison version. */
export const COUNT_CLASSIFICATION_POLICY_VERSION = 2;

export type CountMovementScope = {
  branchId: string;
  itemId: string;
  locationId: string;
};
export type CountMovementBoundary = CountMovementScope & {
  observationId: string;
  /** Amendments retain the identity of the original physical measurement. */
  canonicalObservationId?: string;
  /** Original measurement's insertion sequence; only breaks equal-time ties. */
  observationSequence?: string;
  cutoffSequence: bigint;
  measuredAt: string;
  localDate: string;
};
export type CountLedgerMovement = CountMovementScope & {
  movementId: string;
  sequence: bigint;
  operationId: string;
  documentId: string;
  documentKind: string;
  action: string;
  quantity: string;
  reason: string | null;
  receivedOn?: string | null;
  /** Ledger recording time, never asserted to be the physical event time. */
  recordedAt?: string;
};
export type CountTimingAttribution = {
  attributionId: string;
  movementId: string;
  version: number;
  assignment: "covered_by_observation" | "physical_interval";
  coveredObservation?: {
    observationId: string;
    measuredAt: string;
    observationSequence?: string;
  };
  intervalStartObservationId?: string;
  intervalEndObservationId?: string;
  /** A timing decision alone never turns an accounting correction into stock. */
  physicalClassification?: "receipt";
};
export type CountMovementCategory =
  | "receipt"
  | "sale_consumption"
  | "direct_dispatch"
  | "physical_return"
  | "production_input"
  | "production_output"
  | "transfer_in"
  | "transfer_out"
  | "waste"
  | "internal_use"
  | "accounting"
  | "unclassified";
/** JSON-safe evidence persisted with the comparison, including excluded rows. */
export type CountClassifiedMovement = Omit<CountLedgerMovement, "sequence"> & {
  sequence: string;
  category: CountMovementCategory;
  disposition: CountMovementDisposition;
  physicalQuantity: string;
  attributionId: string | null;
  attributionVersion: number | null;
  limitations: string[];
};

export function sameCountScope(a: CountMovementScope, b: CountMovementScope) {
  return (
    a.branchId === b.branchId &&
    a.itemId === b.itemId &&
    a.locationId === b.locationId
  );
}

function isBoundary(id: string | undefined, boundary: CountMovementBoundary) {
  return (
    id !== undefined &&
    (id === boundary.observationId || id === boundary.canonicalObservationId)
  );
}

function physicalCategory(
  movement: CountLedgerMovement,
): CountMovementCategory {
  const quantity = integer(movement.quantity);
  const { action, documentKind } = movement;
  if (
    (action === "count" || action === "opening") &&
    documentKind === "adjustment"
  )
    return "accounting";
  // A value-only production review is not another physical production event.
  if (
    action === "production_review" &&
    documentKind === "production" &&
    quantity === 0n
  )
    return "accounting";
  if (action === "receipt" && documentKind === "receipt" && quantity > 0n)
    return "receipt";
  if (action === "sale_consume" && documentKind === "sale" && quantity < 0n)
    return "sale_consumption";
  if (action === "direct_dispatch" && documentKind === "sale" && quantity < 0n)
    return "direct_dispatch";
  if (action === "return" && documentKind === "return" && quantity > 0n)
    return "physical_return";
  if (
    action === "waste" &&
    ["adjustment", "sale", "production"].includes(documentKind) &&
    quantity < 0n
  )
    return "waste";
  if (
    action === "internal_use" &&
    documentKind === "internal_use" &&
    quantity < 0n
  )
    return "internal_use";
  if (
    action === "production" &&
    documentKind === "production" &&
    quantity !== 0n
  )
    return quantity < 0n ? "production_input" : "production_output";
  if (action === "transfer" && documentKind === "transfer" && quantity !== 0n)
    return quantity < 0n ? "transfer_out" : "transfer_in";
  return "unclassified";
}

export function latestCountAttributions(
  attributions: readonly CountTimingAttribution[],
) {
  const latest = new Map<string, CountTimingAttribution>();
  for (const attribution of attributions) {
    if (!Number.isSafeInteger(attribution.version) || attribution.version < 1)
      throw new AppError(
        "COUNT_EVIDENCE_INVALID",
        "La evidencia del control requiere revisión.",
        409,
      );
    const previous = latest.get(attribution.movementId);
    if (
      previous?.version === attribution.version &&
      previous.attributionId !== attribution.attributionId
    )
      throw new AppError(
        "COUNT_EVIDENCE_INVALID",
        "La evidencia del control requiere revisión.",
        409,
      );
    if (!previous || previous.version < attribution.version)
      latest.set(attribution.movementId, attribution);
  }
  return latest;
}

/** Ledger sequence chooses membership; explicit administrative evidence can
 * reassign physical timing. Neither timestamps nor payment dates replace it. */
export function classifyCountMovement(
  movement: CountLedgerMovement,
  baseline: CountMovementBoundary,
  observation: CountMovementBoundary,
  attribution?: CountTimingAttribution,
): CountClassifiedMovement | null {
  if (!sameCountScope(movement, observation)) return null;
  const recordedInInterval =
    baseline.cutoffSequence < movement.sequence &&
    movement.sequence <= observation.cutoffSequence;
  const assignedToInterval =
    attribution?.assignment === "physical_interval" &&
    isBoundary(attribution.intervalStartObservationId, baseline) &&
    isBoundary(attribution.intervalEndObservationId, observation);
  if (!recordedInInterval && !assignedToInterval) return null;

  let category = physicalCategory(movement);
  if (
    assignedToInterval &&
    attribution?.physicalClassification === "receipt" &&
    category === "accounting" &&
    ["opening", "count"].includes(movement.action) &&
    integer(movement.quantity) > 0n
  )
    category = "receipt";
  const physical = category !== "accounting" && category !== "unclassified";
  const result: CountClassifiedMovement = {
    ...movement,
    sequence: movement.sequence.toString(),
    category,
    disposition: physical
      ? "physical"
      : category === "accounting"
        ? "accounting"
        : "excluded",
    physicalQuantity: physical ? six(integer(movement.quantity)) : "0.000000",
    attributionId: attribution?.attributionId ?? null,
    attributionVersion: attribution?.version ?? null,
    limitations: category === "unclassified" ? ["unclassified_movement"] : [],
  };

  if (attribution?.assignment === "covered_by_observation") {
    const covered = attribution.coveredObservation;
    const coveredAt = Date.parse(covered?.measuredAt ?? "");
    const baselineAt = Date.parse(baseline.measuredAt);
    // Measurements can be submitted out of physical order. Insertion sequence
    // only breaks a tie between valid physical times, never replaces them.
    const coveredEarlier =
      Number.isFinite(coveredAt) &&
      Number.isFinite(baselineAt) &&
      (coveredAt < baselineAt ||
        (coveredAt === baselineAt &&
          !!covered?.observationSequence &&
          !!baseline.observationSequence &&
          BigInt(covered.observationSequence) <
            BigInt(baseline.observationSequence)));
    if (
      covered &&
      (isBoundary(covered.observationId, baseline) || coveredEarlier)
    ) {
      result.disposition = "covered_by_observation";
      result.physicalQuantity = "0.000000";
      return result;
    }
    // Knowing that an entry was included in a later count does not establish
    // whether it happened before this interval. Preserve the recorded result.
    result.limitations.push(
      "covered_observation_does_not_establish_baseline_timing",
    );
  } else if (attribution?.assignment === "physical_interval") {
    result.disposition = assignedToInterval
      ? physical
        ? "physical_interval"
        : result.disposition
      : "excluded";
    if (!assignedToInterval) result.physicalQuantity = "0.000000";
    return result;
  }

  if (category === "receipt") {
    if (!movement.receivedOn) result.limitations.push("receipt_date_missing");
    else if (movement.receivedOn < baseline.localDate)
      result.limitations.push("receipt_predates_baseline");
    else if (movement.receivedOn === baseline.localDate)
      result.limitations.push("receipt_time_unknown_on_baseline_day");
  }
  return result;
}
