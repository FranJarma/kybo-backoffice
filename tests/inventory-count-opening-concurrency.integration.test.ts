import { randomUUID as uid } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import type { AppDb } from "@/db/client";
import * as s from "@/db/schema";
import { cashSessions } from "@/db/cash-schema";
import { createSalesService } from "@/modules/sales/service";
import { runCashCommand } from "@/modules/cash/service";
import { requireCountAdministrator } from "@/modules/inventory-counts/access";
import { lockCountSettings } from "@/modules/inventory-counts/policy-state";
import { createInventoryCountPostgresContext } from "./helpers/inventory-count-postgres";
import {
  openingFixture,
  configureOpening,
  saleInput,
  submitOpening,
} from "./helpers/inventory-count-opening";

vi.mock("server-only", () => ({}));
let c: Awaited<ReturnType<typeof createInventoryCountPostgresContext>>;
beforeAll(async () => {
  c = await createInventoryCountPostgresContext();
  vi.useFakeTimers({ toFake: ["Date"] });
}, 60000);
beforeEach(() => vi.setSystemTime(new Date("2026-12-14T08:00:00Z")));
afterAll(async () => {
  vi.useRealTimers();
  await c?.close();
});
const dbFor = (client: PoolClient) =>
  drizzle({ client, schema: s }) as unknown as AppDb;
function barrier() {
  let release!: () => void;
  const reached = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { reached, release };
}
const settle = <T>(promise: Promise<T>) =>
  Promise.allSettled([promise]).then(([result]) => result);
async function pid(client: PoolClient) {
  return (await client.query<{ pid: number }>("select pg_backend_pid() as pid"))
    .rows[0].pid;
}
async function blocked(observer: PoolClient, waiter: number, holder: number) {
  const end = performance.now() + 5000;
  while (performance.now() < end) {
    if (
      (
        await observer.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
          [holder, waiter],
        )
      ).rows[0].blocked
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(
    "The service did not reach the expected PostgreSQL lock barrier",
  );
}
async function clients(count = 3) {
  const result = await Promise.all(
    Array.from({ length: count }, () => c.pool.connect()),
  );
  for (const client of result)
    await client.query("set statement_timeout='10s'");
  return result;
}
async function releaseClients(all: PoolClient[]) {
  for (const client of all) {
    await client.query("reset statement_timeout");
    client.release();
  }
}

it.each(["sale-create", "sale-order", "cash-open"] as const)(
  "serializes %s with a monitor→required settings change",
  async (kind) => {
    const f = await openingFixture(c.db as AppDb, c.itemId);
    await configureOpening(f, "monitor");
    const table = await createSalesService(c.db as AppDb).create(
      f.staff,
      saleInput(f, "table"),
    );
    const all = await clients(),
      [writer, operation, observer] = all;
    const held = barrier(),
      resume = barrier();
    let write: Promise<PromiseSettledResult<unknown>> | undefined,
      command: Promise<PromiseSettledResult<unknown>> | undefined;
    try {
      const [writerPid, operationPid] = await Promise.all([
        pid(writer),
        pid(operation),
      ]);
      write = settle(
        dbFor(writer).transaction(async (tx) => {
          await requireCountAdministrator(tx, f.admin);
          await lockCountSettings(tx, f.branchId);
          held.release();
          await resume.reached;
          // Execute the actual settings command under a nested savepoint while the
          // outer transaction keeps the policy frontier paused for this race.
          await configureOpening(
            { ...f, db: tx as unknown as AppDb },
            "required",
          );
        }),
      );
      await held.reached;
      const service = createSalesService(dbFor(operation));
      command = settle<unknown>(
        kind === "cash-open"
          ? runCashCommand(dbFor(operation), f.manager, uid(), {
              action: "open",
              amount: "0",
              reason: "Apertura concurrente",
            })
          : kind === "sale-order"
            ? service.addOrder(f.staff, table.id, {
                requestId: uid(),
                revision: table.revision,
                locatorMode: "automatic",
                lines: saleInput(f).lines,
              })
            : service.create(f.staff, saleInput(f)),
      );
      await blocked(observer, operationPid, writerPid);
      resume.release();
      expect((await write).status).toBe("fulfilled");
      expect(await command).toMatchObject({
        status: "rejected",
        reason: { code: "COUNT_OPENING_REQUIRED" },
      });
      expect(
        await c.db
          .select()
          .from(s.sales)
          .where(eq(s.sales.branchId, f.branchId)),
      ).toHaveLength(1);
      expect(
        await c.db
          .select()
          .from(s.saleOrders)
          .where(eq(s.saleOrders.saleId, table.id)),
      ).toHaveLength(1);
      expect(
        await c.db
          .select()
          .from(cashSessions)
          .where(eq(cashSessions.branchId, f.branchId)),
      ).toHaveLength(0);
    } finally {
      resume.release();
      await Promise.all([write, command]);
      await releaseClients(all);
    }
  },
);

it("retains the policy through sale commit, so a new required policy cannot overtake an admitted sale", async () => {
  const f = await openingFixture(c.db as AppDb, c.itemId);
  await configureOpening(f, "monitor");
  const all = await clients(4),
    [tableHolder, operation, writer, observer] = all;
  let sale: Promise<PromiseSettledResult<unknown>> | undefined,
    policy: Promise<PromiseSettledResult<unknown>> | undefined;
  try {
    const [tablePid, operationPid, writerPid] = await Promise.all([
      pid(tableHolder),
      pid(operation),
      pid(writer),
    ]);
    await tableHolder.query("begin");
    await tableHolder.query(
      "select id from dining_tables where id=$1 for update",
      [f.tableId],
    );
    sale = settle(
      createSalesService(dbFor(operation)).create(
        f.staff,
        saleInput(f, "table"),
      ),
    );
    await blocked(observer, operationPid, tablePid);
    policy = settle(configureOpening({ ...f, db: dbFor(writer) }, "required"));
    await blocked(observer, writerPid, operationPid);
    await tableHolder.query("commit");
    expect((await sale).status).toBe("fulfilled");
    expect((await policy).status).toBe("fulfilled");
    await expect(
      createSalesService(c.db as AppDb).create(f.staff, saleInput(f)),
    ).rejects.toMatchObject({ code: "COUNT_OPENING_REQUIRED" });
  } finally {
    await tableHolder.query("rollback");
    await Promise.all([sale, policy]);
    await releaseClients(all);
  }
});

it("takes the policy before cash configuration in both opening and sale, without a cash/count deadlock", async () => {
  const f = await openingFixture(c.db as AppDb, c.itemId);
  await configureOpening(f, "monitor");
  const all = await clients(4),
    [cashHolder, opening, selling, observer] = all;
  let cash: Promise<PromiseSettledResult<unknown>> | undefined,
    sale: Promise<PromiseSettledResult<unknown>> | undefined;
  try {
    const [cashPid, openingPid, sellingPid] = await Promise.all([
      pid(cashHolder),
      pid(opening),
      pid(selling),
    ]);
    await cashHolder.query("begin");
    await cashHolder.query("select pg_advisory_xact_lock(hashtext($1))", [
      `cash:${f.branchId}`,
    ]);
    cash = settle(
      runCashCommand(dbFor(opening), f.manager, uid(), {
        action: "open",
        amount: "0",
        reason: "Apertura concurrente",
      }),
    );
    await blocked(observer, openingPid, cashPid);
    sale = settle(
      createSalesService(dbFor(selling)).create(f.staff, saleInput(f)),
    );
    await blocked(observer, sellingPid, openingPid);
    await cashHolder.query("commit");
    expect((await cash).status).toBe("fulfilled");
    expect((await sale).status).toBe("fulfilled");
  } finally {
    await cashHolder.query("rollback");
    await Promise.all([cash, sale]);
    await releaseClients(all);
  }
});

it.each(["account", "membership"] as const)(
  "rejects a sale when its %s is revoked before the authority wait completes",
  async (kind) => {
    const f = await openingFixture(c.db as AppDb, c.itemId);
    await configureOpening(f, "monitor");
    const all = await clients(),
      [writer, operation, observer] = all;
    let sale: Promise<PromiseSettledResult<unknown>> | undefined;
    try {
      const [writerPid, operationPid] = await Promise.all([
        pid(writer),
        pid(operation),
      ]);
      await writer.query("begin");
      if (kind === "account")
        await writer.query(
          "update operational_users set disabled=true where user_id=$1",
          [f.staff.id],
        );
      else
        await writer.query(
          "update branch_memberships set revoked_at=now() where branch_id=$1 and user_id=$2",
          [f.branchId, f.staff.id],
        );
      const input = saleInput(f);
      sale = settle(
        createSalesService(dbFor(operation)).create(f.staff, input),
      );
      await blocked(observer, operationPid, writerPid);
      await writer.query("commit");
      expect(await sale).toMatchObject({
        status: "rejected",
        reason: { status: 403 },
      });
      expect(
        await c.db
          .select()
          .from(s.stockOperations)
          .where(eq(s.stockOperations.requestId, input.requestId)),
      ).toHaveLength(0);
      expect(
        await c.db
          .select()
          .from(s.sales)
          .where(eq(s.sales.branchId, f.branchId)),
      ).toHaveLength(0);
    } finally {
      await writer.query("rollback");
      await sale;
      await releaseClients(all);
    }
  },
);

it("re-evaluates the physical day after waiting at the policy frontier across midnight service boundary", async () => {
  const f = await openingFixture(c.db as AppDb, c.itemId);
  await configureOpening(f, "required");
  await submitOpening(f);
  vi.setSystemTime(new Date("2026-12-15T03:59:59Z"));
  const all = await clients(),
    [writer, operation, observer] = all;
  let sale: Promise<PromiseSettledResult<unknown>> | undefined;
  try {
    const [writerPid, operationPid] = await Promise.all([
      pid(writer),
      pid(operation),
    ]);
    await writer.query("begin");
    await writer.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      `inventory-count-settings:${f.branchId}`,
    ]);
    sale = settle(
      createSalesService(dbFor(operation)).create(f.staff, saleInput(f)),
    );
    await blocked(observer, operationPid, writerPid);
    vi.setSystemTime(new Date("2026-12-15T04:00:00Z"));
    await writer.query("commit");
    expect(await sale).toMatchObject({
      status: "rejected",
      reason: { code: "COUNT_OPENING_REQUIRED" },
    });
    expect(
      await c.db
        .select()
        .from(s.sales)
        .where(
          and(
            eq(s.sales.branchId, f.branchId),
            eq(s.sales.businessDate, "2026-12-15"),
          ),
        ),
    ).toHaveLength(0);
  } finally {
    await writer.query("rollback");
    await sale;
    await releaseClients(all);
  }
});
