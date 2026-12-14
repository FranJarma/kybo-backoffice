import { describe, expect, it } from "vitest";
import {
  calculateCountComparison,
  type CountComparisonInput,
  type CountPhysicalObservation,
} from "../src/modules/inventory-counts/comparison-calculation";
import {
  classifyCountMovement,
  type CountLedgerMovement,
  type CountTimingAttribution,
} from "../src/modules/inventory-counts/movement-classification";
import {
  inspectCountSaleEvidence,
  type CountSaleEvidence,
} from "../src/modules/inventory-counts/sales-evidence";

const scope = {
  branchId: "branch-a",
  itemId: "item-a",
  locationId: "location-a",
};
const baseline: CountPhysicalObservation = {
  ...scope,
  observationId: "observation-a",
  baseUnit: "unit",
  observedQuantity: "100.000000",
  cutoffSequence: 10n,
  measuredAt: "2026-12-10T09:00:00.000Z",
  localDate: "2026-12-10",
  pendingMovements: false,
  reviewState: "reviewed",
};
const observed: CountPhysicalObservation = {
  ...baseline,
  observationId: "observation-b",
  observedQuantity: "73.000000",
  cutoffSequence: 20n,
  measuredAt: "2026-12-11T09:00:00.000Z",
  localDate: "2026-12-11",
};
function movement(
  movementId: string,
  sequence: bigint,
  action: string,
  quantity: string,
  overrides: Partial<CountLedgerMovement> = {},
): CountLedgerMovement {
  const documents: Record<string, string> = {
    receipt: "receipt",
    sale_consume: "sale",
    direct_dispatch: "sale",
    return: "return",
    opening: "adjustment",
    count: "adjustment",
    waste: "adjustment",
    internal_use: "internal_use",
    transfer: "transfer",
    production: "production",
    production_review: "production",
  };
  return {
    ...scope,
    movementId,
    sequence,
    action,
    quantity,
    documentId: `document-${movementId}`,
    documentKind: documents[action] ?? "unknown",
    operationId: `operation-${movementId}`,
    reason: null,
    ...(action === "receipt" ? { receivedOn: "2026-12-11" } : {}),
    ...overrides,
  };
}
function input(
  overrides: Partial<CountComparisonInput> = {},
): CountComparisonInput {
  return {
    baseline,
    observation: observed,
    bookPhysicalAtCutoff: "78.000000",
    movements: [],
    attributions: [],
    comparisonVersion: 1,
    costReference: { unitCost: null, method: "unknown", asOf: null },
    toleranceReference: {
      absoluteQuantity: "0.000000",
      relativePercent: "0.000000",
      settingsRevision: 1,
    },
    ...overrides,
  };
}

describe("daily count physical comparison", () => {
  it("keeps the period shortage and documented waste distinct from the book gap", () => {
    const result = calculateCountComparison(
      input({
        movements: [
          movement("receipt", 11n, "receipt", "20.000000"),
          movement("sale", 12n, "sale_consume", "-40.000000"),
          movement("waste", 13n, "waste", "-2.000000"),
        ],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "78.000000",
      observedQuantity: "73.000000",
      periodDifference: "-5.000000",
      bookPhysicalAtCutoff: "78.000000",
      bookAdjustmentNeeded: "-5.000000",
      status: "conclusive",
      movementIds: ["receipt", "sale", "waste"],
      comparisonVersion: 1,
      documentedWaste: "2.000000",
    });
  });

  it("does not assign a daily loss before the first physical observation", () => {
    const result = calculateCountComparison(input({ baseline: null }));
    expect(result).toMatchObject({
      status: "initial",
      expectedFromPreviousObservation: null,
      periodDifference: null,
      bookAdjustmentNeeded: "-5.000000",
      movementIds: [],
    });
  });

  it("uses the full interval across missing days and includes its exact boundaries", () => {
    const result = calculateCountComparison(
      input({
        observation: {
          ...observed,
          measuredAt: "2026-12-14T09:00:00.000Z",
          localDate: "2026-12-14",
        },
        movements: [
          movement("before", 10n, "receipt", "100.000000"),
          movement("first", 11n, "sale_consume", "-20.000000"),
          movement("last", 20n, "sale_consume", "-7.000000"),
          movement("after", 21n, "sale_consume", "-50.000000"),
          movement("other-branch", 15n, "sale_consume", "-60.000000", {
            branchId: "branch-b",
          }),
          movement("other-item", 16n, "sale_consume", "-60.000000", {
            itemId: "item-b",
          }),
          movement("other-location", 17n, "sale_consume", "-60.000000", {
            locationId: "location-b",
          }),
        ],
      }),
    );
    expect(result).toMatchObject({
      periodDifference: "0.000000",
      movementIds: ["first", "last"],
      coverage: {
        interval: {
          startAt: baseline.measuredAt,
          endAt: "2026-12-14T09:00:00.000Z",
          elapsedDays: 4,
        },
      },
    });
  });

  it("preserves same-branch transfer legs so their physical effects cancel when consolidated", () => {
    const outgoing = calculateCountComparison(
      input({
        observation: { ...observed, observedQuantity: "90.000000" },
        movements: [movement("out", 11n, "transfer", "-10.000000")],
      }),
    );
    const incoming = calculateCountComparison(
      input({
        baseline: {
          ...baseline,
          locationId: "location-b",
          observedQuantity: "0.000000",
        },
        observation: {
          ...observed,
          locationId: "location-b",
          observedQuantity: "10.000000",
        },
        movements: [
          movement("in", 12n, "transfer", "10.000000", {
            locationId: "location-b",
          }),
        ],
      }),
    );
    expect(outgoing.physicalNetMovement).toBe("-10.000000");
    expect(incoming.physicalNetMovement).toBe("10.000000");
    expect([outgoing.periodDifference, incoming.periodDifference]).toEqual([
      "0.000000",
      "0.000000",
    ]);
  });

  it("retains unknown cost instead of reporting zero while accepting actual zero cost", () => {
    const unknown = calculateCountComparison(input());
    const zero = calculateCountComparison(
      input({
        costReference: {
          unitCost: "0.000000",
          method: "weighted_average_at_cutoff",
          asOf: observed.measuredAt,
        },
      }),
    );
    expect(unknown.estimatedPeriodDifferenceValue).toBeNull();
    expect(zero.estimatedPeriodDifferenceValue).toBe("0.000000");
    expect(unknown.coverage.valuationKnown).toBe(false);
    expect(zero.coverage.valuationKnown).toBe(true);
  });

  it("does not let a free count or opening correction hide a physical shortage", () => {
    const result = calculateCountComparison(
      input({
        observation: { ...observed, observedQuantity: "65.000000" },
        bookPhysicalAtCutoff: "65.000000",
        movements: [
          movement("sale", 11n, "sale_consume", "-30.000000"),
          movement("free-count", 12n, "count", "-8.000000"),
          movement("manual-opening", 13n, "opening", "3.000000"),
        ],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "70.000000",
      periodDifference: "-5.000000",
      bookAdjustmentNeeded: "0.000000",
      accountingNetMovement: "-5.000000",
      movementIds: ["sale", "free-count", "manual-opening"],
    });
    expect(
      result.movements
        .filter((m) => m.disposition === "accounting")
        .map((m) => m.movementId),
    ).toEqual(["free-count", "manual-opening"]);
  });

  it("starts the next period from the previous physical count after reconciliation", () => {
    const result = calculateCountComparison(
      input({
        baseline: { ...baseline, observedQuantity: "65.000000" },
        observation: { ...observed, observedQuantity: "42.000000" },
        bookPhysicalAtCutoff: "45.000000",
        movements: [
          movement("reconciliation", 11n, "count", "-5.000000"),
          movement("sale", 12n, "sale_consume", "-20.000000"),
        ],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "45.000000",
      periodDifference: "-3.000000",
    });
  });

  it("keeps declared waste and internal use visible when the final difference is zero", () => {
    const result = calculateCountComparison(
      input({
        observation: { ...observed, observedQuantity: "95.000000" },
        movements: [
          movement("waste", 11n, "waste", "-2.000000"),
          movement("use", 12n, "internal_use", "-3.000000"),
        ],
      }),
    );
    expect(result).toMatchObject({
      periodDifference: "0.000000",
      documentedWaste: "2.000000",
      documentedInternalUse: "3.000000",
    });
  });

  it("retains differences below tolerance and values them with signed exact rounding", () => {
    const result = calculateCountComparison(
      input({
        observation: { ...observed, observedQuantity: "99.999999" },
        costReference: {
          unitCost: "0.500000",
          method: "weighted_average_at_cutoff",
          asOf: observed.measuredAt,
        },
        toleranceReference: {
          absoluteQuantity: "0.001000",
          relativePercent: "1.000000",
          settingsRevision: 2,
        },
      }),
    );
    expect(result).toMatchObject({
      periodDifference: "-0.000001",
      estimatedPeriodDifferenceValue: "-0.000001",
      effectiveTolerance: "1.000000",
      withinTolerance: true,
    });
    expect(result.coverage.toleranceReference.settingsRevision).toBe(2);
  });

  it("accepts an observed zero as a physical declaration", () => {
    const result = calculateCountComparison(
      input({
        observation: { ...observed, observedQuantity: "0.000000" },
        bookPhysicalAtCutoff: "0.000000",
      }),
    );
    expect(result).toMatchObject({
      observedQuantity: "0.000000",
      periodDifference: "-100.000000",
      bookAdjustmentNeeded: "0.000000",
    });
  });

  it("marks an unreviewed or disputed reference as provisional", () => {
    for (const reviewState of ["pending", "disputed"] as const) {
      const result = calculateCountComparison(
        input({ baseline: { ...baseline, reviewState } }),
      );
      expect(result).toMatchObject({
        status: "provisional",
        coverage: { provisionalBaseline: true },
      });
      expect(result.limitations).toContain(
        reviewState === "pending"
          ? "baseline_pending_review"
          : "baseline_disputed",
      );
    }
  });

  it("does not compare changed units or untracked scopes", () => {
    const units = calculateCountComparison(
      input({ observation: { ...observed, baseUnit: "g" } }),
    );
    const untracked = calculateCountComparison(input({ stockTracked: false }));
    expect(units).toMatchObject({
      status: "not_comparable",
      periodDifference: null,
      expectedFromPreviousObservation: null,
    });
    expect(untracked).toMatchObject({
      status: "not_comparable",
      periodDifference: null,
      bookPhysicalAtCutoff: null,
      bookAdjustmentNeeded: null,
    });
  });

  it("preserves precise sequence boundaries above the JavaScript safe-integer range", () => {
    const result = calculateCountComparison(
      input({
        baseline: { ...baseline, cutoffSequence: 9007199254740992n },
        observation: {
          ...observed,
          cutoffSequence: 9007199254740993n,
          observedQuantity: "99.000000",
        },
        movements: [
          movement("boundary", 9007199254740992n, "receipt", "25.000000"),
          movement("next", 9007199254740993n, "sale_consume", "-1.000000"),
        ],
      }),
    );
    expect(result).toMatchObject({
      movementIds: ["next"],
      periodDifference: "0.000000",
    });
  });

  it("fails on duplicate membership or invalid observation scope instead of double-counting", () => {
    const duplicate = movement("duplicate", 11n, "receipt", "1.000000");
    expect(() =>
      calculateCountComparison(input({ movements: [duplicate, duplicate] })),
    ).toThrow();
    expect(() =>
      calculateCountComparison(
        input({ baseline: { ...baseline, branchId: "other" } }),
      ),
    ).toThrow();
    expect(() =>
      calculateCountComparison(
        input({ baseline: { ...baseline, cutoffSequence: 21n } }),
      ),
    ).toThrow();
  });

  it("retains unknown movements as an explicit coverage gap", () => {
    const result = calculateCountComparison(
      input({
        movements: [movement("unknown", 11n, "unrecognized", "-10.000000")],
      }),
    );
    expect(result).toMatchObject({
      status: "provisional",
      coverage: { complete: false },
      physicalNetMovement: "0.000000",
      movementIds: ["unknown"],
    });
    expect(result.limitations).toContain("unclassified_movement");
  });

  it("marks a missing receipt date as incomplete evidence", () => {
    const result = calculateCountComparison(
      input({
        movements: [
          movement("missing-date", 11n, "receipt", "1.000000", {
            receivedOn: null,
          }),
        ],
      }),
    );
    expect(result.limitations).toContain("receipt_date_missing");
    expect(result.status).toBe("provisional");
  });
});

describe("recording time versus physical time", () => {
  const receipt = movement("late-receipt", 11n, "receipt", "10.000000", {
    receivedOn: "2026-12-09",
  });
  const pendingBaseline = {
    ...baseline,
    pendingMovements: true,
    pendingMovementsNote: "Recepción 10 ya contada, pendiente de registrar.",
  };
  const current = { ...observed, observedQuantity: "100.000000" };
  const attribution: CountTimingAttribution = {
    attributionId: "attribution-v1",
    movementId: receipt.movementId,
    version: 1,
    assignment: "covered_by_observation",
    coveredObservation: {
      observationId: baseline.observationId,
      measuredAt: baseline.measuredAt,
    },
  };

  it("does not conclude that a declared pending receipt caused a loss", () => {
    const result = calculateCountComparison(
      input({
        baseline: pendingBaseline,
        observation: current,
        movements: [receipt],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "110.000000",
      periodDifference: "-10.000000",
      status: "provisional",
      coverage: { pendingMovements: true },
    });
    expect(result.limitations).toContain("declared_pending_movements");
    expect(result.limitations).toContain("receipt_predates_baseline");
  });

  it("preserves the first explanation and excludes a receipt proven covered by the baseline in a new version", () => {
    const earlier = calculateCountComparison(
      input({
        baseline: pendingBaseline,
        observation: current,
        movements: [receipt],
      }),
    );
    const revised = calculateCountComparison(
      input({
        baseline: pendingBaseline,
        observation: current,
        movements: [receipt],
        attributions: [attribution],
        comparisonVersion: 2,
      }),
    );
    expect(earlier.periodDifference).toBe("-10.000000");
    expect(revised).toMatchObject({
      expectedFromPreviousObservation: "100.000000",
      periodDifference: "0.000000",
      comparisonVersion: 2,
      movementIds: [receipt.movementId],
    });
    expect(revised.movements[0]).toMatchObject({
      disposition: "covered_by_observation",
      attributionId: "attribution-v1",
      attributionVersion: 1,
      physicalQuantity: "0.000000",
    });
    expect(revised.limitations).not.toContain("receipt_predates_baseline");
    // One attributed document does not silently resolve every declared pending movement.
    expect(revised.status).toBe("provisional");
  });

  it("does not infer an intraday physical timestamp from receivedOn", () => {
    const result = calculateCountComparison(
      input({
        observation: current,
        movements: [{ ...receipt, receivedOn: baseline.localDate }],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "110.000000",
      periodDifference: "-10.000000",
      status: "provisional",
    });
    expect(result.limitations).toContain(
      "receipt_time_unknown_on_baseline_day",
    );
  });

  it("absorbs evidence covered by an earlier physical observation even when measurement timestamps tie", () => {
    const result = calculateCountComparison(
      input({
        baseline: { ...baseline, observationSequence: "20" },
        observation: current,
        movements: [receipt],
        attributions: [
          {
            ...attribution,
            coveredObservation: {
              observationId: "earlier-measurement",
              measuredAt: baseline.measuredAt,
              observationSequence: "19",
            },
          },
        ],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "100.000000",
      periodDifference: "0.000000",
      status: "conclusive",
    });
  });

  it.each([
    {
      name: "an earlier measurement submitted later",
      measuredAt: "2026-12-10T08:59:00.000Z",
      sequence: "21",
      expected: "100.000000",
      difference: "0.000000",
      disposition: "covered_by_observation",
    },
    {
      name: "a later measurement submitted earlier",
      measuredAt: "2026-12-10T09:01:00.000Z",
      sequence: "19",
      expected: "110.000000",
      difference: "-10.000000",
      disposition: "physical",
    },
    {
      name: "an equal-time measurement submitted later",
      measuredAt: baseline.measuredAt,
      sequence: "21",
      expected: "110.000000",
      difference: "-10.000000",
      disposition: "physical",
    },
    {
      name: "an equal-time measurement without an insertion sequence",
      measuredAt: baseline.measuredAt,
      sequence: undefined,
      expected: "110.000000",
      difference: "-10.000000",
      disposition: "physical",
    },
    {
      name: "an earlier measurement without an insertion sequence",
      measuredAt: "2026-12-10T08:59:00.000Z",
      sequence: undefined,
      expected: "100.000000",
      difference: "0.000000",
      disposition: "covered_by_observation",
    },
  ])(
    "orders covered movement evidence by physical time for $name",
    (testCase) => {
      const result = calculateCountComparison(
        input({
          baseline: { ...baseline, observationSequence: "20" },
          observation: current,
          movements: [receipt],
          attributions: [
            {
              ...attribution,
              coveredObservation: {
                observationId: "another-physical-measurement",
                measuredAt: testCase.measuredAt,
                observationSequence: testCase.sequence,
              },
            },
          ],
        }),
      );
      expect(result).toMatchObject({
        expectedFromPreviousObservation: testCase.expected,
        periodDifference: testCase.difference,
      });
      expect(result.movements[0].disposition).toBe(testCase.disposition);
      if (testCase.disposition === "physical") {
        expect(result.status).toBe("provisional");
        expect(result.limitations).toContain(
          "covered_observation_does_not_establish_baseline_timing",
        );
      } else {
        expect(result.status).toBe("conclusive");
        expect(result.limitations).toEqual([]);
      }
    },
  );

  it.each([
    ["invalid covered time", "not-a-time", baseline.measuredAt],
    ["missing covered time", "", baseline.measuredAt],
    ["invalid baseline time", baseline.measuredAt, "not-a-time"],
    ["missing baseline time", baseline.measuredAt, ""],
  ])(
    "does not establish earlier physical coverage from insertion order with %s",
    (_name, coveredAt, baselineAt) => {
      const result = classifyCountMovement(
        receipt,
        { ...baseline, measuredAt: baselineAt, observationSequence: "20" },
        current,
        {
          ...attribution,
          coveredObservation: {
            observationId: "another-physical-measurement",
            measuredAt: coveredAt,
            observationSequence: "19",
          },
        },
      );
      expect(result).toMatchObject({
        disposition: "physical",
        physicalQuantity: "10.000000",
        limitations: expect.arrayContaining([
          "covered_observation_does_not_establish_baseline_timing",
        ]),
      });
    },
  );

  it("recognizes the canonical physical identity of an amended baseline", () => {
    const result = calculateCountComparison(
      input({
        baseline: {
          ...baseline,
          observationId: "transcription-amendment",
          canonicalObservationId: baseline.observationId,
          observationSequence: "20",
        },
        observation: current,
        movements: [receipt],
        attributions: [
          {
            ...attribution,
            coveredObservation: {
              ...attribution.coveredObservation!,
              observationSequence: "20",
            },
          },
        ],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "100.000000",
      periodDifference: "0.000000",
      status: "conclusive",
    });
    expect(result.movements[0].disposition).toBe("covered_by_observation");
  });

  it("uses the newest timing attribution and can include a later-recorded movement in its documented physical interval", () => {
    const corrected: CountTimingAttribution = {
      attributionId: "attribution-v2",
      movementId: receipt.movementId,
      version: 2,
      assignment: "physical_interval",
      intervalStartObservationId: baseline.observationId,
      intervalEndObservationId: observed.observationId,
    };
    const result = calculateCountComparison(
      input({
        observation: { ...current, observedQuantity: "110.000000" },
        movements: [{ ...receipt, sequence: 21n }],
        attributions: [corrected, attribution],
        comparisonVersion: 3,
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "110.000000",
      periodDifference: "0.000000",
      comparisonVersion: 3,
    });
    expect(result.movements[0]).toMatchObject({
      attributionId: "attribution-v2",
      attributionVersion: 2,
      disposition: "physical_interval",
      physicalQuantity: "10.000000",
    });
  });

  it("removes a recorded movement assigned to a different interval without changing the ledger quantity", () => {
    const result = calculateCountComparison(
      input({
        observation: current,
        movements: [receipt],
        attributions: [
          {
            ...attribution,
            assignment: "physical_interval",
            coveredObservation: undefined,
            intervalStartObservationId: "observation-earlier",
            intervalEndObservationId: baseline.observationId,
          },
        ],
      }),
    );
    expect(result).toMatchObject({
      expectedFromPreviousObservation: "100.000000",
      periodDifference: "0.000000",
    });
    expect(result.movements[0]).toMatchObject({
      disposition: "excluded",
      quantity: "10.000000",
      physicalQuantity: "0.000000",
    });
    expect(receipt.quantity).toBe("10.000000");
  });

  it("requires an explicit administrative receipt classification before treating a manual opening as physical", () => {
    const opening = movement("manual-opening", 11n, "opening", "10.000000");
    const timing: CountTimingAttribution = {
      attributionId: "reclassification",
      movementId: opening.movementId,
      version: 1,
      assignment: "physical_interval",
      intervalStartObservationId: baseline.observationId,
      intervalEndObservationId: observed.observationId,
    };
    const unchanged = calculateCountComparison(
      input({
        observation: current,
        movements: [opening],
        attributions: [timing],
      }),
    );
    const reclassified = calculateCountComparison(
      input({
        observation: { ...current, observedQuantity: "110.000000" },
        movements: [opening],
        attributions: [{ ...timing, physicalClassification: "receipt" }],
        comparisonVersion: 2,
      }),
    );
    expect(unchanged.physicalNetMovement).toBe("0.000000");
    expect(reclassified).toMatchObject({
      physicalNetMovement: "10.000000",
      periodDifference: "0.000000",
    });
    expect(reclassified.movements[0]).toMatchObject({
      category: "receipt",
      attributionId: "reclassification",
    });
  });

  it("does not match absent attribution endpoints to absent amendment aliases", () => {
    const result = calculateCountComparison(
      input({
        movements: [{ ...receipt, sequence: 21n }],
        attributions: [
          {
            attributionId: "invalid-endpoints",
            movementId: receipt.movementId,
            version: 1,
            assignment: "physical_interval",
          },
        ],
      }),
    );
    expect(result.movementIds).toEqual([]);
  });
});

describe("historical physical sales evidence", () => {
  function sale(overrides: Partial<CountSaleEvidence> = {}): CountSaleEvidence {
    return {
      saleId: "sale",
      saleNumber: 1,
      orderId: "order",
      saleLineId: "line",
      name: "Bebida",
      lineKind: "individual",
      parentLineId: null,
      recipeVersionId: "historical-recipe",
      compositionStatus: "resolved",
      quantity: 3,
      documentId: "sale-document",
      mode: "recipe",
      financialStatus: "closed",
      components: [
        {
          itemId: scope.itemId,
          name: "Preparado",
          baseUnit: "unit",
          quantity: "0.333333",
          stockTracked: true,
        },
      ],
      modifiers: [
        {
          groupName: "Extras",
          optionName: "Extra preparado",
          count: 1,
          instruction: null,
        },
      ],
      events: [
        {
          eventId: "event-one",
          operationId: "prepare-one",
          action: "complete",
          quantity: 1,
          revision: 2,
        },
      ],
      reservationsAtCutoff: [],
      returnDocumentIds: [],
      unresolvedCancellation: false,
      ...overrides,
    };
  }
  it("checks partial preparation against frozen sale components, including modifiers", () => {
    const result = inspectCountSaleEvidence(
      [sale()],
      [
        movement("sale", 11n, "sale_consume", "-0.333333", {
          documentId: "sale-document",
          operationId: "prepare-one",
        }),
      ],
    );
    expect(result.limitations).toEqual([]);
    expect(result.lines[0]).toMatchObject({
      recipeVersionId: "historical-recipe",
      modifiers: [{ optionName: "Extra preparado" }],
      executions: [
        {
          eventId: "event-one",
          consumes: true,
          components: [
            {
              expectedQuantity: "0.333333",
              recordedQuantity: "0.333333",
              coherent: true,
            },
          ],
        },
      ],
    });
  });
  it("does not consume a prepared recipe again at delivery", () => {
    const result = inspectCountSaleEvidence(
      [
        sale({
          events: [
            {
              eventId: "delivery",
              operationId: "deliver",
              action: "deliver",
              quantity: 1,
              revision: 3,
            },
          ],
        }),
      ],
      [],
    );
    expect(result.lines[0].executions[0]).toMatchObject({
      consumes: false,
      components: [],
    });
    expect(result.limitations).toEqual([]);
  });

  it("recognizes preparation when the same operation also records a nonconsuming delivery", () => {
    const line = sale();
    line.events.push({
      eventId: "delivery",
      operationId: "prepare-one",
      action: "deliver",
      quantity: 1,
      revision: 3,
    });
    const result = inspectCountSaleEvidence(
      [line],
      [
        movement("sale", 11n, "sale_consume", "-0.333333", {
          documentId: "sale-document",
          operationId: "prepare-one",
        }),
      ],
    );
    expect(result.limitations).toEqual([]);
    expect(
      result.lines[0].executions.filter((event) => event.consumes),
    ).toHaveLength(1);
  });
  it("consumes direct goods only at delivery and flags mismatched execution evidence", () => {
    const direct = sale({
      mode: "direct",
      events: [
        {
          eventId: "delivery",
          operationId: "deliver",
          action: "deliver",
          quantity: 2,
          revision: 2,
        },
      ],
    });
    const result = inspectCountSaleEvidence(
      [direct],
      [
        movement("direct", 12n, "direct_dispatch", "-0.666666", {
          documentId: "sale-document",
          operationId: "deliver",
        }),
      ],
    );
    expect(result.lines[0].executions[0]).toMatchObject({
      consumes: true,
      components: [
        {
          expectedQuantity: "0.666666",
          recordedQuantity: "0.666666",
          coherent: true,
        },
      ],
    });
    expect(inspectCountSaleEvidence([direct], []).limitations).toContain(
      "sale_consumption_mismatch",
    );
  });
  it("explains combo children without exploding their parent or the prepared ingredient", () => {
    const parent = sale({
      saleLineId: "combo",
      lineKind: "combo",
      recipeVersionId: null,
      mode: null,
      components: [],
      events: [],
      documentId: null,
    });
    const child = sale({ lineKind: "combo_component", parentLineId: "combo" });
    const result = inspectCountSaleEvidence(
      [parent, child],
      [
        movement("child", 12n, "sale_consume", "-0.333333", {
          documentId: "sale-document",
          operationId: "prepare-one",
        }),
      ],
    );
    expect(result.lines[0].executions).toEqual([]);
    expect(
      result.lines[1].executions[0].components.map((c) => c.itemId),
    ).toEqual([scope.itemId]);
    expect(result.limitations).toEqual([]);
  });
  it("keeps refunds and cancellation separate from physical returns", () => {
    const cancelled = sale({
      financialStatus: "cancelled",
      returnDocumentIds: ["return-document"],
    });
    const consumed = movement("prepared", 11n, "sale_consume", "-0.333333", {
      documentId: "sale-document",
      operationId: "prepare-one",
    });
    const withoutReturn = inspectCountSaleEvidence([cancelled], [consumed]);
    const returned = inspectCountSaleEvidence(
      [cancelled],
      [
        consumed,
        movement("physical-return", 12n, "return", "0.100000", {
          documentId: "return-document",
        }),
      ],
    );
    expect(withoutReturn.lines[0].physicalReturns).toEqual([]);
    expect(returned.lines[0].physicalReturns).toEqual([
      {
        movementId: "physical-return",
        itemId: scope.itemId,
        quantity: "0.100000",
      },
    ]);
    expect(
      withoutReturn.lines[0].executions[0].components[0].recordedQuantity,
    ).toBe("0.333333");
  });
  it("marks missing and untracked components as coverage gaps without inventing consumption", () => {
    const missing = inspectCountSaleEvidence(
      [sale({ components: [], compositionStatus: "legacy_unknown" })],
      [],
    );
    const untracked = inspectCountSaleEvidence(
      [
        sale({
          components: [
            {
              itemId: "water",
              name: "Agua",
              baseUnit: "ml",
              quantity: "10.000000",
              stockTracked: false,
            },
          ],
        }),
      ],
      [],
    );
    expect(missing.limitations).toContain("sale_composition_missing");
    expect(untracked.limitations).toContain("untracked_sale_component");
    expect(untracked.lines[0].executions[0].components[0]).toMatchObject({
      expectedQuantity: null,
      recordedQuantity: "0.000000",
      coherent: null,
    });
  });
  it("shows pending preparation and unresolved cancellation using frozen reservation counters", () => {
    const result = inspectCountSaleEvidence(
      [
        sale({
          events: [],
          unresolvedCancellation: true,
          reservationsAtCutoff: [
            {
              allocationId: "allocation",
              itemId: scope.itemId,
              allocated: "0.999999",
              consumed: "0.333333",
              released: "0.000000",
            },
          ],
        }),
      ],
      [],
    );
    expect(result.limitations).toEqual(
      expect.arrayContaining([
        "sale_fulfillment_pending",
        "sale_cancellation_unresolved",
      ]),
    );
    expect(result.lines[0].pendingQuantity).toBe("0.666666");
  });

  it("qualifies changed frozen consumption without requiring an event or movement", () => {
    const allocation = {
      allocationId: "allocation",
      itemId: scope.itemId,
      allocated: "0.999999",
      consumed: "0.999999",
      released: "0.000000",
    };
    const result = inspectCountSaleEvidence(
      [
        sale({
          events: [],
          reservationsAtCutoff: [allocation],
          interval: {
            reservationsAtBaseline: [{ ...allocation, consumed: "0.000000" }],
            movementIds: [],
            legacyContext: false,
            ambiguousExecutionIds: [],
          },
        }),
      ],
      [],
    );
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].pendingQuantity).toBe("0.000000");
    expect(result.lines[0].executions).toEqual([]);
    expect(result.limitations).toEqual(
      expect.arrayContaining([
        "sale_reservation_consumption_mismatch",
        "fulfillment_event_missing",
      ]),
    );
  });

  it("excludes unchanged settled history but still qualifies a known pending cancellation", () => {
    const allocation = {
      allocationId: "allocation",
      itemId: scope.itemId,
      allocated: "0.999999",
      consumed: "0.999999",
      released: "0.000000",
    };
    const historical = sale({
      events: [],
      components: [
        {
          itemId: "water",
          name: "Agua histórica",
          baseUnit: "ml",
          quantity: "10.000000",
          stockTracked: false,
        },
      ],
      reservationsAtCutoff: [allocation],
      interval: {
        reservationsAtBaseline: [allocation],
        movementIds: [],
        legacyContext: true,
        ambiguousExecutionIds: [],
      },
    });
    expect(inspectCountSaleEvidence([historical], [])).toEqual({
      lines: [],
      limitations: [],
    });
    const pending = inspectCountSaleEvidence(
      [{ ...historical, unresolvedCancellation: true }],
      [],
    );
    expect(pending.lines).toHaveLength(1);
    expect(pending.limitations).toContain("sale_cancellation_unresolved");
  });
});
