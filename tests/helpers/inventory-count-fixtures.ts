import type {
  CountCaptureDTO,
  CountCaptureEntryDTO,
  CountReviewDTO,
} from "../../src/modules/inventory-counts/types";

export const countFixtureIds = {
  session: "11111111-1111-4111-8111-111111111111",
  branch: "22222222-2222-4222-8222-222222222222",
  location: "33333333-3333-4333-8333-333333333333",
  secondLocation: "33333333-3333-4333-8333-333333333334",
};

export function countEntryFixture(index = 1): CountCaptureEntryDTO {
  return {
    entryId: `40000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    itemId: `50000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    locationId: countFixtureIds.location,
    itemName:
      index === 1 ? "Azúcar" : `Insumo ${String(index).padStart(3, "0")}`,
    locationName: "Depósito",
    baseUnit: "g",
    conversions: [
      {
        kind: "base",
        unit: "g",
        label: "Gramos (g)",
        factor: "1.000000",
        revision: 1,
      },
      {
        kind: "metric",
        unit: "kg",
        label: "Kilogramos (kg)",
        factor: "1000.000000",
        revision: 1,
      },
      {
        kind: "presentation",
        unit: "presentation:sugar",
        label: "Bolsa cerrada de 5 kg",
        factor: "5000.000000",
        revision: 3,
        presentationId: "60000000-0000-4000-8000-000000000001",
      },
    ],
    required: true,
    exclusionReason: null,
    input: null,
    inputUnit: null,
    remainderInput: "",
    note: "",
    measuredBy: null,
    measuredAt: null,
    revision: 1,
  };
}

export function countCaptureFixture(size = 3): CountCaptureDTO {
  return {
    sessionId: countFixtureIds.session,
    branchId: countFixtureIds.branch,
    openingDate: "2026-12-14",
    kind: "opening",
    status: "draft",
    assignedTo: "manager-fixture",
    revision: 1,
    manifestRevision: 1,
    entries: Array.from({ length: size }, (_, index) =>
      countEntryFixture(index + 1),
    ),
    pendingMovements: null,
    pendingMovementsNote: "",
    submittedAt: null,
  };
}

export function countReviewFixture(): CountReviewDTO {
  const entry = countEntryFixture();
  return {
    sessionId: countFixtureIds.session,
    branchId: countFixtureIds.branch,
    comparisons: [
      {
        comparisonId: "70000000-0000-4000-8000-000000000001",
        entryId: entry.entryId,
        version: 1,
        observationId: "80000000-0000-4000-8000-000000000001",
        baselineObservationId: "80000000-0000-4000-8000-000000000002",
        status: "conclusive",
        expectedQuantity: "70000.000000",
        observedQuantity: "65000.000000",
        bookQuantity: "69000.000000",
        periodVariance: "-5000.000000",
        bookVariance: "-4000.000000",
        unitCost: null,
        limitations: [],
      },
    ],
  };
}
