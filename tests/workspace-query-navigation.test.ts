import { expect, it } from "vitest";
import { workspaceRecord } from "@/lib/workspace-query";
it("allows existing UUID and the new record sentinel only", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  expect(workspaceRecord(id)).toBe(id);
  expect(workspaceRecord("new")).toBe("new");
  for (const value of [null, "", "invalid", "a/b"])
    expect(workspaceRecord(value)).toBe(null);
});
