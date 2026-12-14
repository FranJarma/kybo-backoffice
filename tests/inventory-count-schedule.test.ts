import { describe, expect, it } from "vitest";
import { deriveCountSchedule } from "@/modules/inventory-counts/schedule";
import {
  normalizeCountQuantity,
  countSettingsSchema,
} from "@/modules/inventory-counts/validation";
import type { CountSchedulePolicy } from "@/modules/inventory-counts/types";

const policy: CountSchedulePolicy = {
  mode: "monitor",
  timeZone: "America/Argentina/Buenos_Aires",
  effectiveFrom: "2026-12-01",
  effectiveThrough: null,
  openingWeekdays: [1, 2, 3, 4, 5, 6],
  openingTime: "10:00",
  deadlineTime: "10:30",
  dayBoundary: "04:00",
  policyVersion: 1,
};

describe("opening-day schedule", () => {
  it("does not invent a schedule for disabled or missing configuration", () => {
    expect(
      deriveCountSchedule(null, new Date("2026-12-14T15:00:00Z")).state,
    ).toBe("disabled");
    expect(
      deriveCountSchedule(
        { ...policy, mode: "disabled" },
        new Date("2026-12-14T15:00:00Z"),
      ).required,
    ).toBe(false);
  });
  it("derives the local opening date and deadline independently of the host zone", () => {
    expect(
      deriveCountSchedule(policy, new Date("2026-12-14T13:29:59Z")),
    ).toMatchObject({
      openingDate: "2026-12-14",
      state: "pending",
      required: true,
      opensAt: "2026-12-14T13:00:00.000Z",
      deadlineAt: "2026-12-14T13:30:00.000Z",
    });
    expect(
      deriveCountSchedule(policy, new Date("2026-12-14T13:30:00Z")).state,
    ).toBe("overdue");
  });
  it("keeps the same required opening across midnight until the configured boundary", () => {
    const late = deriveCountSchedule(
      { ...policy, mode: "required" },
      new Date("2026-12-15T05:00:00Z"),
    );
    expect(late).toMatchObject({
      openingDate: "2026-12-14",
      state: "overdue",
      required: true,
    });
    expect(
      deriveCountSchedule(policy, new Date("2026-12-15T07:00:00Z")),
    ).toMatchObject({ openingDate: "2026-12-15", state: "pending" });
  });
  it("does not create noncompliance on closed dates or outside the effective period", () => {
    expect(
      deriveCountSchedule(policy, new Date("2026-12-13T16:00:00Z")),
    ).toMatchObject({ state: "closed", required: false });
    expect(
      deriveCountSchedule(
        { ...policy, effectiveFrom: "2026-12-15" },
        new Date("2026-12-14T16:00:00Z"),
      ),
    ).toMatchObject({ state: "inactive", required: false });
    expect(
      deriveCountSchedule(
        { ...policy, effectiveThrough: "2026-12-13" },
        new Date("2026-12-14T16:00:00Z"),
      ).required,
    ).toBe(false);
  });
  it("places an after-midnight deadline in the same opening day", () => {
    const overnight = {
      ...policy,
      openingTime: "20:00",
      deadlineTime: "01:00",
    };
    expect(
      deriveCountSchedule(overnight, new Date("2026-12-15T03:30:00Z")),
    ).toMatchObject({
      openingDate: "2026-12-14",
      state: "pending",
      deadlineAt: "2026-12-15T04:00:00.000Z",
    });
  });
  it("uses the later repeated deadline and the first real minute after a DST gap", () => {
    const dst = {
      ...policy,
      effectiveFrom: "2026-01-01",
      timeZone: "America/New_York",
      openingWeekdays: [7],
      dayBoundary: "00:00",
      openingTime: "00:30",
      deadlineTime: "01:30",
    };
    expect(
      deriveCountSchedule(dst, new Date("2026-11-01T06:15:00Z")).deadlineAt,
    ).toBe("2026-11-01T06:30:00.000Z");
    expect(
      deriveCountSchedule(
        { ...dst, effectiveFrom: "2026-01-01", deadlineTime: "02:30" },
        new Date("2026-03-08T06:30:00Z"),
      ).deadlineAt,
    ).toBe("2026-03-08T07:00:00.000Z");
  });
  it("does not change the opening date backwards during a repeated boundary hour", () => {
    const dst = {
      ...policy,
      effectiveFrom: "2026-01-01",
      timeZone: "America/New_York",
      openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
      dayBoundary: "01:30",
      openingTime: "10:00",
      deadlineTime: "10:00",
    };
    expect(
      deriveCountSchedule(dst, new Date("2026-11-01T05:45:00Z")).openingDate,
    ).toBe("2026-10-31");
    expect(
      deriveCountSchedule(dst, new Date("2026-11-01T06:29:00Z")).openingDate,
    ).toBe("2026-10-31");
    expect(
      deriveCountSchedule(dst, new Date("2026-11-01T06:30:00Z")).openingDate,
    ).toBe("2026-11-01");
  });
});

describe("exact count input", () => {
  it("keeps an empty value pending and accepts explicit zero and decimal comma", () => {
    expect(normalizeCountQuantity("", "unit", "unit")).toBeNull();
    expect(normalizeCountQuantity("0", "unit", "unit")).toBe("0.000000");
    expect(normalizeCountQuantity("1,234567", "g", "g")).toBe("1.234567");
    expect(normalizeCountQuantity("1,25", "kg", "g")).toBe("1250.000000");
    expect(normalizeCountQuantity("0,000001", "l", "ml")).toBe("0.001000");
  });
  it("rejects incompatible, negative, imprecise and overflowing quantities", () => {
    for (const run of [
      () => normalizeCountQuantity("1", "g", "ml"),
      () => normalizeCountQuantity("-1", "unit", "unit"),
      () => normalizeCountQuantity("0,0000001", "g", "g"),
      () => normalizeCountQuantity("999999999999", "kg", "g"),
    ])
      expect(run).toThrow();
  });
  it("requires an explicit active schedule and motivated exclusions", () => {
    expect(
      countSettingsSchema.safeParse({
        requestId: "00000000-0000-4000-8000-000000000001",
        expectedSettingsRevision: 0,
        mode: "monitor",
      }).success,
    ).toBe(false);
    expect(
      countSettingsSchema.safeParse({
        requestId: "00000000-0000-4000-8000-000000000001",
        expectedSettingsRevision: 0,
        ...policy,
        locationIds: [],
        exclusions: [],
        reason: "Activar piloto",
      }).success,
    ).toBe(false);
  });
  it("converts closed presentations only with explicit versioned equivalence and base remainder", () => {
    const conversion = {
      kind: "presentation" as const,
      unit: "presentation:pack",
      label: "Paquete",
      factor: "100.000000",
      revision: 2,
      presentationId: "pack",
    };
    expect(
      normalizeCountQuantity("2", conversion.unit, "unit", conversion, "5"),
    ).toBe("205.000000");
    expect(() =>
      normalizeCountQuantity("2,5", conversion.unit, "unit", conversion),
    ).toThrow();
    expect(() =>
      normalizeCountQuantity("2", conversion.unit, "unit"),
    ).toThrow();
    expect(() =>
      normalizeCountQuantity("2", "unit", "unit", conversion, "5"),
    ).toThrow();
  });
});
