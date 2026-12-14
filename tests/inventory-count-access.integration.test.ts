import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { operationalUsers, user } from "@/db/auth-schema";
import { branchMemberships } from "@/db/branch-schema";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { createInventoryService } from "@/modules/inventory/service";
import { parseAdjustment } from "@/modules/inventory/validation";
import { getCountAdjustmentCapabilities } from "@/modules/inventory-counts/legacy-adjustments";
import { lockCountSettings } from "@/modules/inventory-counts/policy-state";
import { executeCommand } from "@/modules/operations/command";
import { createInventoryCountPostgresContext } from "./helpers/inventory-count-postgres";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  prepareReviewFixture,
  reviewLots,
  type ReviewTestDatabase,
} from "./helpers/inventory-count-review";
import { saveCountSettings } from "@/modules/inventory-counts/settings";

vi.mock("server-only", () => ({}));
let context: ReviewTestDatabase;
let pg:
  Awaited<ReturnType<typeof createInventoryCountPostgresContext>> | undefined;

beforeAll(async () => {
  context = await createDataModelTestContext();
  if (process.env.KYBO_TEST_DATABASE_URL)
    pg = await createInventoryCountPostgresContext();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
}, 60000);

afterAll(async () => {
  vi.useRealTimers();
  await context?.close();
  await pg?.close();
});

it("prevents replay of a real administrator adjustment after the same account becomes a manager", async () => {
  const f = await prepareReviewFixture(context);
  const [{ lot, balance }] = await reviewLots(f);
  const input = {
    requestId: randomUUID(),
    kind: "count",
    lotId: lot.id,
    locationId: f.locationId,
    revision: balance.revision,
    countedQuantity: "90",
    reason: "Ajuste autorizado por administración",
  };
  await f.inventory.adjust(f.admin, input);
  await context.db
    .insert(branchMemberships)
    .values({ branchId: f.branchId, userId: f.admin.id, role: "manager" });
  await context.db
    .update(operationalUsers)
    .set({ role: "manager" })
    .where(eq(operationalUsers.userId, f.admin.id));
  await expect(f.inventory.adjust(f.admin, input)).rejects.toMatchObject({
    status: 403,
    code: "FORBIDDEN",
  });
  expect((await reviewLots(f))[0].balance.quantity).toBe("90.000000");
});

it("retains administrator count/opening and manager waste capability under a required policy", async () => {
  const f = await prepareReviewFixture(context);
  await saveCountSettings(context.db, f.admin, {
    requestId: randomUUID(),
    expectedSettingsRevision: 1,
    mode: "required",
    timeZone: "UTC",
    effectiveFrom: "2026-12-01",
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "00:01",
    deadlineTime: "23:59",
    dayBoundary: "00:00",
    locationIds: [f.locationId],
    reason: "Control obligatorio de prueba",
  });
  let [{ lot, balance }] = await reviewLots(f);
  await f.inventory.adjust(f.admin, {
    requestId: randomUUID(),
    kind: "count",
    lotId: lot.id,
    locationId: f.locationId,
    revision: balance.revision,
    countedQuantity: "95",
    reason: "Ajuste autorizado",
  });
  [{ lot, balance }] = await reviewLots(f);
  await f.inventory.adjust(f.manager, {
    requestId: randomUUID(),
    kind: "waste",
    lotId: lot.id,
    locationId: f.locationId,
    revision: balance.revision,
    quantity: "1",
    reason: "Merma documentada",
  });
  await f.inventory.adjust(f.admin, {
    requestId: randomUUID(),
    kind: "opening",
    itemId: f.itemId,
    locationId: f.locationId,
    quantity: "5",
    receivedOn: "2026-12-14",
    reason: "Ingreso manual autorizado",
  });
  expect(await getCountAdjustmentCapabilities(context.db, f.admin)).toEqual({
    canAdjustCount: true,
    canAdjustOpening: true,
  });
  expect(await getCountAdjustmentCapabilities(context.db, f.manager)).toEqual({
    canAdjustCount: false,
    canAdjustOpening: false,
  });
});

it("preserves legacy manager adjustment when the entire count extension is absent", async () => {
  const legacy = await createDataModelTestContext({
    legacyInventoryCounts: true,
  });
  try {
    const id = randomUUID(),
      branchId = legacy.mapping.initialBranch.id;
    await legacy.db
      .insert(user)
      .values({ id, name: "Encargada anterior", email: `${id}@test.invalid` });
    await legacy.db
      .insert(operationalUsers)
      .values({ userId: id, role: "manager" });
    await legacy.db
      .insert(branchMemberships)
      .values({ userId: id, branchId, role: "manager" });
    const actor = { id, role: "manager" as const, branchId };
    expect(await getCountAdjustmentCapabilities(legacy.db, actor)).toEqual({
      canAdjustCount: true,
      canAdjustOpening: true,
    });
    await expect(
      createInventoryService(legacy.db).adjust(actor, {
        requestId: randomUUID(),
        kind: "opening",
        itemId: legacy.itemId,
        locationId: legacy.mapping.initialLocation.id,
        quantity: "2",
        receivedOn: "2026-12-14",
        reason: "Operación anterior a instalar controles",
      }),
    ).resolves.toHaveProperty("lot");
  } finally {
    await legacy.close();
  }
});

it("fails safely before a restricted replay if count policy tables are partially unavailable", async () => {
  const f = await prepareReviewFixture(context);
  await context.client.exec(
    "alter table inventory_count_branch_settings rename to inventory_count_branch_settings_unavailable",
  );
  try {
    const [{ lot, balance }] = await reviewLots(f);
    await expect(
      f.inventory.adjust(f.manager, {
        requestId: randomUUID(),
        kind: "count",
        lotId: lot.id,
        locationId: f.locationId,
        revision: balance.revision,
        countedQuantity: "95",
        reason: "Configuración no disponible",
      }),
    ).rejects.toMatchObject({ status: 503, code: "COUNT_UNAVAILABLE" });
    await expect(
      f.inventory.getStock(f.manager, "", "name", "asc"),
    ).resolves.toHaveProperty("rows");
  } finally {
    await context.client.exec(
      "alter table inventory_count_branch_settings_unavailable rename to inventory_count_branch_settings",
    );
  }
});

function barrier<T = void>() {
  let release!: (value: T) => void;
  const reached = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { reached, release };
}
async function waitForNativeLock(backend: number) {
  const until = performance.now() + 5000;
  while (performance.now() < until) {
    const state = await pg!.pool.query(
      "select wait_event_type,query from pg_stat_activity where pid=$1",
      [backend],
    );
    if (state.rows[0]?.wait_event_type === "Lock")
      return String(state.rows[0].query);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(
    "The actual PostgreSQL command did not reach the expected lock wait.",
  );
}
function observedDatabase(pid: ReturnType<typeof barrier<number>>) {
  const db = Object.create(pg!.secondDb) as AppDb;
  db.transaction = (async (run, config) =>
    pg!.secondDb.transaction(async (tx: Tx) => {
      pid.release(
        Number(
          (await tx.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid,
        ),
      );
      return run(tx);
    }, config)) as AppDb["transaction"];
  return db;
}

it.skipIf(!process.env.KYBO_TEST_DATABASE_URL)(
  "PostgreSQL: a conflicting settings key never creates a policy/key lock inversion",
  async () => {
    const f = await prepareReviewFixture(pg!);
    await saveCountSettings(pg!.db, f.admin, {
      requestId: randomUUID(),
      expectedSettingsRevision: 1,
      mode: "disabled",
      timeZone: "UTC",
      locationIds: [f.locationId],
      reason: "Configuración anterior para probar el orden de bloqueo",
    });
    const key = randomUUID(),
      ready = barrier(),
      resume = barrier();
    const settings = executeCommand(
      pg!.db,
      f.admin,
      f.branchId,
      { requestId: key },
      "inventory-count-settings",
      { requestId: key },
      async (tx) => {
        ready.release();
        await resume.reached;
        await lockCountSettings(tx, f.branchId);
        return { settingsSaved: true };
      },
    ).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await ready.reached;
    const [{ lot, balance }] = await reviewLots(f);
    const waitingPid = barrier<number>();
    const adjustment = createInventoryService(observedDatabase(waitingPid))
      .adjust(f.manager, {
        requestId: key,
        kind: "count",
        lotId: lot.id,
        locationId: f.locationId,
        revision: balance.revision,
        countedQuantity: "95",
        reason: "Clave que ya pertenece a otra acción",
      })
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
    try {
      expect(await waitForNativeLock(await waitingPid.reached)).toContain(
        "stock_operations",
      );
    } finally {
      resume.release();
    }
    expect(await settings).toMatchObject({
      result: { result: { settingsSaved: true } },
    });
    expect(await adjustment).toMatchObject({
      error: { code: "IDEMPOTENCY_CONFLICT" },
    });
    expect((await reviewLots(f))[0].balance.quantity).toBe("100.000000");
  },
);

it.skipIf(!process.env.KYBO_TEST_DATABASE_URL).each([
  ["policy", "commit"],
  ["policy", "rollback"],
  ["role", "commit"],
] as const)(
  "PostgreSQL: rechecks %s across an idempotency-key %s and rejects revoked access",
  async (change, keyOutcome) => {
    const f = await prepareReviewFixture(pg!);
    await saveCountSettings(pg!.db, f.admin, {
      requestId: randomUUID(),
      expectedSettingsRevision: 1,
      mode: "disabled",
      timeZone: "UTC",
      locationIds: [f.locationId],
      reason: "Ajuste previo a la activación",
    });
    const [{ lot, balance }] = await reviewLots(f);
    const input = {
      requestId: randomUUID(),
      kind: "count",
      lotId: lot.id,
      locationId: f.locationId,
      revision: balance.revision,
      countedQuantity: "95",
      reason: "Clave concurrente de un ajuste anterior",
    };
    const payload = Object.fromEntries(
      Object.entries(parseAdjustment(input)).sort(([a], [b]) =>
        a.localeCompare(b),
      ),
    );
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({ action: "adjust", branchId: f.branchId, payload }),
      )
      .digest("hex");
    const writer = await pg!.pool.connect();
    const operationId = randomUUID();
    await writer.query("begin");
    await writer.query(
      "insert into stock_operations(id,request_id,branch_id,actor_id,action,fingerprint,result) values($1,$2,$3,$4,'adjust',$5,$6::jsonb)",
      [
        operationId,
        input.requestId,
        f.branchId,
        f.manager.id,
        fingerprint,
        JSON.stringify({ lot: { id: lot.id } }),
      ],
    );
    const waitingPid = barrier<number>();
    const replaying = createInventoryService(observedDatabase(waitingPid))
      .adjust({ ...f.manager, role: "admin" }, input)
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
    let changing: Promise<unknown> | undefined;
    let writerFinished = false;
    try {
      expect(await waitForNativeLock(await waitingPid.reached)).toContain(
        "stock_operations",
      );
      const changingPid = barrier<number>();
      const changingDb = observedDatabase(changingPid);
      if (change === "policy") {
        changing = saveCountSettings(changingDb, f.admin, {
          requestId: randomUUID(),
          expectedSettingsRevision: 2,
          mode: "monitor",
          timeZone: "UTC",
          effectiveFrom: "2026-12-01",
          openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
          openingTime: "00:01",
          deadlineTime: "23:59",
          dayBoundary: "00:00",
          locationIds: [f.locationId],
          reason: "Activación mientras otra solicitud espera su clave",
        });
      } else {
        changing = changingDb.transaction(async (tx) => {
          await tx
            .update(operationalUsers)
            .set({ role: "staff" })
            .where(eq(operationalUsers.userId, f.manager.id));
          await tx
            .update(branchMemberships)
            .set({ role: "staff" })
            .where(
              and(
                eq(branchMemberships.branchId, f.branchId),
                eq(branchMemberships.userId, f.manager.id),
              ),
            );
        });
      }
      if (change === "policy") {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            changing,
            new Promise((_, reject) => {
              timer = setTimeout(
                () =>
                  reject(
                    new Error(
                      "Policy could not commit while the adjustment waited for its key.",
                    ),
                  ),
                5000,
              );
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      } else {
        expect(await waitForNativeLock(await changingPid.reached)).toContain(
          "operational_users",
        );
      }
      await writer.query(keyOutcome);
      writerFinished = true;
      if (change === "policy")
        expect(await replaying).toMatchObject({
          error: { code: "FORBIDDEN", status: 403 },
        });
      else expect(await replaying).toEqual({ result: { lot: { id: lot.id } } });
      await changing;
      await expect(
        f.inventory.adjust({ ...f.manager, role: "admin" }, input),
      ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      expect((await reviewLots(f))[0].balance.quantity).toBe("100.000000");
    } finally {
      if (!writerFinished) await writer.query("rollback");
      writer.release();
      await replaying;
      await changing;
    }
  },
);

it.each(["count", "opening"] as const)(
  "prevents a manager's legacy %s adjustment under an enabled count policy",
  async (kind) => {
    const f = await prepareReviewFixture(context);
    const [{ lot, balance }] = await reviewLots(f);
    const input =
      kind === "count"
        ? {
            requestId: randomUUID(),
            kind,
            lotId: lot.id,
            locationId: f.locationId,
            revision: balance.revision,
            countedQuantity: "90",
            reason: "Intento de ajuste libre",
          }
        : {
            requestId: randomUUID(),
            kind,
            itemId: f.itemId,
            locationId: f.locationId,
            quantity: "5",
            receivedOn: "2026-12-14",
            expiresOn: null,
            lotCode: null,
            unitCost: null,
            reason: "Intento de ingreso libre",
          };
    await expect(f.inventory.adjust(f.manager, input)).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403,
    });
    expect((await reviewLots(f))[0].balance.quantity).toBe("100.000000");
  },
);

it("rechecks enabled policy before replaying a manager's previously successful legacy adjustment", async () => {
  const f = await prepareReviewFixture(context);
  await saveCountSettings(context.db, f.admin, {
    requestId: randomUUID(),
    expectedSettingsRevision: 1,
    mode: "disabled",
    timeZone: "UTC",
    locationIds: [f.locationId],
    reason: "Control deshabilitado para probar un ajuste anterior",
  });
  const [{ lot, balance }] = await reviewLots(f);
  const input = {
    requestId: randomUUID(),
    kind: "count",
    lotId: lot.id,
    locationId: f.locationId,
    revision: balance.revision,
    countedQuantity: "90",
    reason: "Conteo permitido antes de activar",
  };
  await f.inventory.adjust(f.manager, input);
  await saveCountSettings(context.db, f.admin, {
    requestId: randomUUID(),
    expectedSettingsRevision: 2,
    mode: "monitor",
    timeZone: "UTC",
    effectiveFrom: "2026-12-01",
    openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    openingTime: "00:01",
    deadlineTime: "23:59",
    dayBoundary: "00:00",
    locationIds: [f.locationId],
    reason: "Activación del control para probar autorización vigente",
  });
  await expect(f.inventory.adjust(f.manager, input)).rejects.toMatchObject({
    code: "FORBIDDEN",
    status: 403,
  });
  expect((await reviewLots(f))[0].balance.quantity).toBe("90.000000");
});

it("does not trust a caller's old administrator role for a controlled adjustment", async () => {
  const f = await prepareReviewFixture(context);
  const [{ lot, balance }] = await reviewLots(f);
  await context.db
    .update(operationalUsers)
    .set({ role: "manager" })
    .where(eq(operationalUsers.userId, f.manager.id));
  await expect(
    f.inventory.adjust(
      { ...f.manager, role: "admin" },
      {
        requestId: randomUUID(),
        kind: "count",
        lotId: lot.id,
        locationId: f.locationId,
        revision: balance.revision,
        countedQuantity: "90",
        reason: "Rol anterior del formulario",
      },
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
});
