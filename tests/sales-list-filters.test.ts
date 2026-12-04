import { describe, expect, it } from "vitest";
import {
  salesListSchema,
  salesQueryInput,
  salesDateBounds,
} from "@/modules/sales/list-filters";

describe("sales history filters", () => {
  const bounds = (query: string) =>
    salesDateBounds(
      salesListSchema.parse(salesQueryInput(new URLSearchParams(query))),
      "2026-11-30",
    );
  it("defaults to the supplied commercial day and supports legacy dates and explicit all dates", () => {
    expect(bounds("")).toEqual({
      dateFrom: "2026-11-30",
      dateTo: "2026-11-30",
    });
    expect(bounds("date=2024-02-29")).toEqual({
      dateFrom: "2024-02-29",
      dateTo: "2024-02-29",
    });
    expect(bounds("dateRange=all")).toEqual({});
  });
  it.each([
    "date=2026-02-29",
    "date=0000-01-01",
    "dateFrom=2026-11-01",
    "dateTo=2026-11-02",
    "dateFrom=2026-11-02&dateTo=2026-11-01",
    "date=2026-11-01&dateFrom=2026-11-01&dateTo=2026-11-01",
    "dateRange=all&date=2026-11-01",
    "dateRange=all&dateFrom=2026-11-01",
    "dateFrom=&dateTo=",
    "dateRange=invalid",
    "origin=dine",
    "status=unknown",
    "offset=-1",
    "offset=1e2",
    "offset=1000001",
  ])("rejects invalid filter %s", (query) => {
    expect(() => bounds(query)).toThrow();
  });
  it("reads the supported fields while ignoring other navigation keys", () => {
    expect(
      salesListSchema.parse(
        salesQueryInput(
          new URLSearchParams(
            "selectedTab=history&q=tea&status=open&origin=counter&offset=30",
          ),
        ),
      ),
    ).toMatchObject({
      q: "tea",
      status: "open",
      origin: "counter",
      offset: 30,
    });
  });
});
