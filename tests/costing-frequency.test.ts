import { expect, it } from "vitest";
import { freightComparison, coverage } from "@/modules/pricing/frequency";

it("keeps shipping quotes comparable over the same weeks", () => {
  expect(freightComparison("390000", "", "480000")).toBeNull();
  expect(freightComparison("390000", "240000", "480000")).toEqual({
    week: "150000.00",
    fourWeeks: "600000.00",
    limit: "630000.00",
  });
  expect(freightComparison("390000", "240000", "650000")?.week).toBe(
    "-20000.00",
  );
});
it("does not confuse bought quantity with current stock", () => {
  expect(coverage(1000, 150, 3, 1, 1)).toMatchObject({
    days: 6,
    required: 1050,
    reorder: 600,
  });
  expect(coverage(24, 3.6, 3, 1, 4)).toMatchObject({
    days: 6,
    required: 28,
    reorder: 14.4,
  });
  expect(coverage(0, 150, 3, 1, 1)).toBeNull();
});
