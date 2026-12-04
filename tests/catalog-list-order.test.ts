import { expect, it } from "vitest";
import { catalogListOrder } from "@/modules/catalog/list-order";
it("only accepts sortable columns for the entity and canonical directions", () => {
  expect(
    catalogListOrder("categories", "name;select 1", "desc;select 1"),
  ).toEqual({ sort: "name", direction: "asc" });
  expect(catalogListOrder("items", "manual", "asc").sort).toBe("name");
  expect(catalogListOrder("categories", "manual", "desc")).toEqual({
    sort: "manual",
    direction: "asc",
  });
  expect(catalogListOrder("items", "unitCost", "desc")).toEqual({
    sort: "unitCost",
    direction: "desc",
  });
});
