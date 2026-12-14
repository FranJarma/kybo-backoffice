import { beforeAll, afterAll, expect, it } from "vitest";
import { createSalesService } from "@/modules/sales/service";
import { branches, sales, operationalUsers, user } from "@/db/schema";
import type { Actor } from "@/lib/access";
import { createDataModelTestContext } from "./helpers/data-model-database";

let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
const actor: Actor = { id: "history-admin", role: "admin" };
const list = (raw: unknown) => createSalesService(ctx.db).list(actor, raw);
beforeAll(async () => {
  ctx = await createDataModelTestContext();
  actor.branchId = ctx.mapping.initialBranch.id;
  await ctx.db.insert(user).values({
    id: actor.id,
    name: "Operador",
    email: "sales-history@example.test",
  });
  await ctx.db
    .insert(operationalUsers)
    .values({ userId: actor.id, role: "admin" });
  const [other] = await ctx.db
    .insert(branches)
    .values({ code: "OTHER", name: "Otra", timeZone: "UTC" })
    .returning();
  const days = [
    "2026-10-31",
    "2026-11-01",
    "2026-11-02",
    "2026-11-03",
    "2026-11-04",
    "2026-11-02",
  ];
  await ctx.db.insert(sales).values(
    days.map((businessDate, i) => ({
      branchId: i === 5 ? other.id : actor.branchId!,
      actorId: actor.id,
      number: i + 1,
      origin: "counter",
      channel: "counter",
      fulfillment: "takeaway",
      status: "closed",
      totalAmount: "4.00",
      paidAmount: "4.00",
      businessDate,
      // Creation timestamps deliberately run opposite to the commercial dates.
      createdAt: new Date(Date.UTC(2026, 11, 8 - i)),
    })),
  );
});
afterAll(async () => {
  await ctx?.close();
});
it("includes both commercial endpoints and orders this branch by creation time", async () => {
  const result = await list({ dateFrom: "2026-11-01", dateTo: "2026-11-03" });
  expect(result.rows.map((row) => row.number)).toEqual([2, 3, 4]);
  expect(result.total).toBe(3);
});
it("retains legacy dates, supports explicit all dates and applies paging", async () => {
  expect(
    (await list({ date: "2026-11-02" })).rows.map((row) => row.number),
  ).toEqual([3]);
  const result = await list({ dateRange: "all", offset: 3 });
  expect(result.rows.map((row) => row.number)).toEqual([4, 5]);
  expect(result.total).toBe(5);
});
it.each([
  { date: "2026-11-31" },
  { dateFrom: "2026-11-03", dateTo: "2026-11-01" },
  { date: "2026-11-02", dateTo: "2026-11-02" },
])("rejects invalid or ambiguous ranges", async (raw) => {
  await expect(list(raw)).rejects.toMatchObject({
    code: "VALIDATION",
    status: 400,
  });
});
