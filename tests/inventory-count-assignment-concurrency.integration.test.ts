import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { and, asc, eq, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { AppDb } from "@/db/client";
import * as schema from "@/db/schema";
import { operationalUsers, user } from "@/db/auth-schema";
import { branchMemberships, branches, locations } from "@/db/branch-schema";
import { stockOperations } from "@/db/stock-schema";
import {
  inventoryCountReviewEvents as events,
  inventoryCountSessions as sessions,
} from "@/db/inventory-count-schema";
import type { Actor } from "@/lib/access";
import {
  assignCountSession,
  ensureOpeningSession,
} from "@/modules/inventory-counts/scope";
import { saveCountSettings } from "@/modules/inventory-counts/settings";
import { lockUserAdministration } from "@/modules/users/service";
import { createInventoryCountPostgresContext } from "./helpers/inventory-count-postgres";

vi.mock("server-only", () => ({}));

let fixture: Awaited<ReturnType<typeof createInventoryCountPostgresContext>>;
const userAdministrator: Actor = {
  id: "m-count-user-administrator",
  role: "admin",
};

beforeAll(async () => {
  fixture = await createInventoryCountPostgresContext();
  await fixture.db.insert(user).values({
    id: userAdministrator.id,
    name: "Administración de usuarios",
    email: "count-user-admin@example.test",
  });
  await fixture.db
    .insert(operationalUsers)
    .values({ userId: userAdministrator.id, role: "admin" });
}, 60000);

afterAll(async () => {
  await fixture?.close();
});

function barrier() {
  let release!: () => void;
  const reached = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { reached, release };
}

async function waitForBlocker(
  observer: PoolClient,
  waiter: number,
  blocker: number,
) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const { rows } = await observer.query<{ blocked: boolean }>(
      "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
      [blocker, waiter],
    );
    if (rows[0].blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(
    "The handoff did not reach the controlled account-lock wait.",
  );
}

function sqlState(error: unknown): string | undefined {
  for (
    let depth = 0;
    error && typeof error === "object" && depth < 5;
    depth++
  ) {
    const current = error as { code?: string; cause?: unknown };
    if (current.code) return current.code;
    error = current.cause;
  }
  return undefined;
}

async function createOpening() {
  const suffix = randomUUID();
  const branchId = randomUUID(),
    locationId = randomUUID();
  const actor: Actor = {
    id: `z-count-admin-${suffix}`,
    role: "admin",
    branchId,
  };
  const target = `a-count-manager-${suffix}`;
  await fixture.db.insert(branches).values({
    id: branchId,
    code: `COUNT-${suffix.toUpperCase()}`,
    name: "Conteo concurrente",
    timeZone: "UTC",
  });
  await fixture.db
    .insert(locations)
    .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
  await fixture.db.insert(user).values([
    {
      id: actor.id,
      name: "Admin del control",
      email: `${actor.id}@example.test`,
    },
    {
      id: target,
      name: "Encargada del control",
      email: `${target}@example.test`,
    },
  ]);
  await fixture.db.insert(operationalUsers).values([
    { userId: actor.id, role: "admin" },
    { userId: target, role: "manager" },
  ]);
  await fixture.db
    .insert(branchMemberships)
    .values({ branchId, userId: target, role: "manager" });
  await saveCountSettings(fixture.db, actor, {
    requestId: randomUUID(),
    expectedSettingsRevision: 0,
    mode: "monitor",
    timeZone: "UTC",
    effectiveFrom: "2000-01-01",
    effectiveThrough: null,
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "00:00",
    deadlineTime: "00:00",
    dayBoundary: "00:00",
    policyVersion: 1,
    locationIds: [locationId],
    exclusions: [],
    reason: "Configuración de la prueba descartable",
  });
  const opening = await ensureOpeningSession(fixture.db, actor, {
    requestId: randomUUID(),
    expectedSettingsRevision: 1,
  });
  const input = {
    requestId: randomUUID(),
    sessionId: opening.result.sessionId,
    expectedRevision: opening.result.revision,
    assignedTo: target,
    reason: "Relevo autorizado",
  };
  return { actor, target, input };
}

type PermissionChange =
  "none" | "revoke_assignee" | "demote_actor" | "replay_revoke_assignee";
it.each<{ name: string; change: PermissionChange }>([
  {
    name: "serializes handoff with user administration without a deadlock",
    change: "none",
  },
  {
    name: "rejects a target whose membership is revoked while the handoff waits",
    change: "revoke_assignee",
  },
  {
    name: "rejects an actor whose administrator role is revoked while the handoff waits",
    change: "demote_actor",
  },
  {
    name: "rechecks current assignee membership before replay after the account wait",
    change: "replay_revoke_assignee",
  },
])("$name", async ({ change }) => {
  const { actor, target, input } = await createOpening();
  expect(target < actor.id).toBe(true);
  if (change === "replay_revoke_assignee")
    await assignCountSession(fixture.db, actor, input);
  const [before] = await fixture.db
    .select()
    .from(sessions)
    .where(eq(sessions.id, input.sessionId));
  const beforeEvents = await fixture.db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.sessionId, input.sessionId),
        eq(events.kind, "session_assigned"),
      ),
    );

  const [writerClient, handoffClient, observer] = await Promise.all([
    fixture.pool.connect(),
    fixture.pool.connect(),
    fixture.pool.connect(),
  ]);
  const held = barrier(),
    continueWriter = barrier();
  let writerResult: Promise<PromiseSettledResult<void>> | undefined;
  let handoffResult:
    | Promise<
        PromiseSettledResult<Awaited<ReturnType<typeof assignCountSession>>>
      >
    | undefined;
  try {
    for (const client of [writerClient, handoffClient]) {
      await client.query("set statement_timeout='8s'");
      await client.query("set deadlock_timeout='100ms'");
    }
    const writerPid = (
      await writerClient.query<{ pid: number }>(
        "select pg_backend_pid() as pid",
      )
    ).rows[0].pid;
    const handoffPid = (
      await handoffClient.query<{ pid: number }>(
        "select pg_backend_pid() as pid",
      )
    ).rows[0].pid;
    expect(writerPid).not.toBe(handoffPid);
    // AppDb exposes a Pool-typed $client; these identical query/transaction APIs
    // use dedicated clients so each barrier refers to a known backend PID.
    const writerDb = drizzle({
      client: writerClient,
      schema,
    }) as unknown as AppDb;
    const handoffDb = drizzle({
      client: handoffClient,
      schema,
    }) as unknown as AppDb;
    const writer = writerDb.transaction(
      async (tx) => {
        // Pause the existing global writer at an ascending prefix ending in the
        // earlier assignee. The actual user-administration helper completes that
        // same all-account lock sequence after the handoff reaches its lock wait.
        await tx
          .select({ id: operationalUsers.userId })
          .from(operationalUsers)
          .where(lte(operationalUsers.userId, target))
          .orderBy(asc(operationalUsers.userId))
          .for("update");
        held.release();
        await continueWriter.reached;
        await lockUserAdministration(tx, userAdministrator);
        if (change === "demote_actor")
          await tx
            .update(operationalUsers)
            .set({ role: "manager" })
            .where(eq(operationalUsers.userId, actor.id));
        else if (
          change === "revoke_assignee" ||
          change === "replay_revoke_assignee"
        )
          await tx
            .update(branchMemberships)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(branchMemberships.branchId, actor.branchId!),
                eq(branchMemberships.userId, target),
              ),
            );
        else
          await tx
            .update(operationalUsers)
            .set({ updatedAt: new Date() })
            .where(eq(operationalUsers.userId, target));
      },
      { isolationLevel: "read committed" },
    );
    writerResult = Promise.allSettled([writer]).then(([result]) => result);
    await held.reached;
    handoffResult = Promise.allSettled([
      assignCountSession(handoffDb, actor, input),
    ]).then(([result]) => result);
    await waitForBlocker(observer, handoffPid, writerPid);
    continueWriter.release();
    const [writerOutcome, handoffOutcome] = await Promise.all([
      writerResult,
      handoffResult,
    ]);
    const failures = [writerOutcome, handoffOutcome].flatMap((r) =>
      r.status === "rejected" ? [r.reason] : [],
    );
    expect(failures.map(sqlState)).not.toContain("40P01");
    expect(writerOutcome.status).toBe("fulfilled");
    if (change === "none") {
      expect(handoffOutcome.status).toBe("fulfilled");
      const [saved] = await fixture.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, input.sessionId));
      expect(saved).toMatchObject({
        assignedTo: target,
        revision: before.revision + 1,
      });
    } else {
      expect(handoffOutcome.status).toBe("rejected");
      if (handoffOutcome.status === "rejected")
        expect(handoffOutcome.reason).toMatchObject({ status: 403 });
      expect(
        (
          await fixture.db
            .select()
            .from(sessions)
            .where(eq(sessions.id, input.sessionId))
        )[0],
      ).toEqual(before);
      expect(
        await fixture.db
          .select({ id: events.id })
          .from(events)
          .where(
            and(
              eq(events.sessionId, input.sessionId),
              eq(events.kind, "session_assigned"),
            ),
          ),
      ).toEqual(beforeEvents);
      expect(
        await fixture.db
          .select({ id: stockOperations.id })
          .from(stockOperations)
          .where(eq(stockOperations.requestId, input.requestId)),
      ).toHaveLength(change === "replay_revoke_assignee" ? 1 : 0);
    }
  } finally {
    continueWriter.release();
    await Promise.all([writerResult, handoffResult]);
    for (const client of [writerClient, handoffClient]) {
      await client.query("reset statement_timeout");
      await client.query("reset deadlock_timeout");
    }
    writerClient.release();
    handoffClient.release();
    observer.release();
  }
});
