import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { operationalUsers, user } from "@/db/auth-schema";
import { workplaceStoreAccounts } from "@/db/workplace-schema";
import { branchMemberships } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import { stockOperations } from "@/db/stock-schema";
import { stockMovements } from "@/db/stock-movement-schema";
import { inventoryCountEntries } from "@/db/inventory-count-schema";
import { createDataModelTestContext } from "./helpers/data-model-database";
import {
  captureReviewCount,
  prepareReviewFixture,
  reviewFrontier,
  reviewLots,
  writeReviewWaste,
  type ReviewFixture,
  type ReviewTestDatabase,
} from "./helpers/inventory-count-review";
import { ensureOpeningSession } from "@/modules/inventory-counts/scope";
import { getCountCapture } from "@/modules/inventory-counts/capture-queries";
import * as indexRoute from "@/app/api/inventory/daily-controls/route";
import * as sessionRoute from "@/app/api/inventory/daily-controls/[id]/route";
import * as entryRoute from "@/app/api/inventory/daily-controls/[id]/entries/[entryId]/route";
import * as submitRoute from "@/app/api/inventory/daily-controls/[id]/submit/route";
import * as reviewsRoute from "@/app/api/inventory/daily-controls/reviews/route";
import * as reviewRoute from "@/app/api/inventory/daily-controls/[id]/review/route";
import * as reconcileRoute from "@/app/api/inventory/daily-controls/[id]/reconcile/route";
import * as correctionsRoute from "@/app/api/inventory/daily-controls/[id]/corrections/route";
import * as settingsRoute from "@/app/api/inventory/daily-controls/settings/route";
import * as overridesRoute from "@/app/api/inventory/daily-controls/overrides/route";
import * as capabilitiesRoute from "@/app/api/inventory/daily-controls/capabilities/route";
import * as optionsRoute from "@/app/api/inventory/daily-controls/options/route";
import * as inventoryRoute from "@/app/api/inventory/route";

const boundary = vi.hoisted(() => ({
  db: undefined as AppDb | undefined,
  actor: null as Actor | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({ getDb: async () => boundary.db }));
vi.mock("@/lib/auth", () => ({ requireActor: async () => boundary.actor }));
vi.mock("@/modules/branches/http", () => ({
  operationalActor: async () => {
    if (!boundary.actor) throw new AppError("UNAUTHORIZED", "Ingresá.", 401);
    return boundary.actor;
  },
}));

const origin = "https://kybo.example";
const base = `${origin}/api/inventory/daily-controls`;
let db: ReviewTestDatabase;
let fixture: ReviewFixture;
let sessionId: string;
let storeActor: Actor;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const entryParams = (id: string, entryId: string) => ({
  params: Promise.resolve({ id, entryId }),
});
function request(path = "", body?: unknown, method = "POST", from = origin) {
  return new Request(`${base}${path}`, {
    method: body === undefined ? "GET" : method,
    headers:
      body === undefined
        ? {}
        : { Origin: from, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
function expectPrivate(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
}
function expectNeutral(value: unknown) {
  expect(JSON.stringify(value)).not.toMatch(
    /expectedQuantity|bookQuantity|periodVariance|bookVariance|unitCost|itemTolerances|hasAlert|reviewSequence|comparisonId|reconciliationId|estimatedShortage|unresolved|disputed/,
  );
}

beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "");
  db = await createDataModelTestContext({ attendanceAccess: true });
  boundary.db = db.db;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
  fixture = await prepareReviewFixture(db);
  const storeId = randomUUID();
  await db.db.insert(user).values({
    id: storeId,
    name: "Cuenta compartida",
    email: `${storeId}@test.invalid`,
  });
  await db.db
    .insert(operationalUsers)
    .values({ userId: storeId, role: "staff" });
  await db.db
    .insert(branchMemberships)
    .values({ userId: storeId, branchId: fixture.branchId, role: "staff" });
  await db.db.insert(workplaceStoreAccounts).values({
    userId: storeId,
    branchId: fixture.branchId,
    createdBy: fixture.admin.id,
  });
  // A persisted shared-account marker wins even over a stale personal claim.
  storeActor = {
    id: storeId,
    role: "staff",
    branchId: fixture.branchId,
    accountKind: "personal",
  };
  sessionId = (
    await ensureOpeningSession(db.db, fixture.manager, {
      requestId: randomUUID(),
      expectedSettingsRevision: 1,
    })
  ).result.sessionId;
}, 60000);
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
});
afterAll(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await db?.close();
});

it("completes refresh, start, save, declaration, revalidation and submission through the actual HTTP handlers", async () => {
  const f = await prepareReviewFixture(db);
  boundary.actor = f.manager;
  const opened = await indexRoute.POST(
    request("", { requestId: randomUUID(), expectedSettingsRevision: 1 }),
  );
  const id = (await opened.json()).result.sessionId as string;
  let capture = await getCountCapture(db.db, f.manager, id);
  const refreshed = await sessionRoute.PATCH(
    request(
      `/${id}`,
      {
        action: "refresh_scope",
        requestId: randomUUID(),
        expectedRevision: capture.revision,
        expectedManifestRevision: capture.manifestRevision,
      },
      "PATCH",
    ),
    params(id),
  );
  expect(refreshed.status).toBe(200);
  capture = await getCountCapture(db.db, f.manager, id);
  const entry = capture.entries.find((row) => row.required)!;
  const started = await entryRoute.POST(
    request(`/${id}/entries/${entry.entryId}`, {
      action: "start",
      requestId: randomUUID(),
      expectedRevision: entry.revision,
      expectedSessionRevision: capture.revision,
    }),
    entryParams(id, entry.entryId),
  );
  const saved = await entryRoute.POST(
    request(`/${id}/entries/${entry.entryId}`, {
      action: "save",
      requestId: randomUUID(),
      expectedRevision: entry.revision,
      expectedSessionRevision: capture.revision,
      stockToken: (await started.json()).result.stockToken,
      input: "100",
      inputUnit: "unit",
      conversionRevision: 1,
    }),
    entryParams(id, entry.entryId),
  );
  expect(saved.status).toBe(200);
  capture = (await saved.json()).result.capture;
  const declared = await sessionRoute.PATCH(
    request(
      `/${id}`,
      {
        action: "declaration",
        requestId: randomUUID(),
        expectedRevision: capture.revision,
        pendingMovements: false,
        pendingMovementsNote: "",
      },
      "PATCH",
    ),
    params(id),
  );
  expect(declared.status).toBe(200);
  capture = (await declared.json()).result;
  const validation = await sessionRoute.PATCH(
    request(
      `/${id}`,
      {
        action: "revalidate",
        requestId: randomUUID(),
        expectedRevision: capture.revision,
        expectedManifestRevision: capture.manifestRevision,
      },
      "PATCH",
    ),
    params(id),
  );
  expect(validation.status).toBe(200);
  const validated = await validation.json();
  expect(validated.result.status).toBe("valid");
  capture = validated.result.capture;
  const body = {
    requestId: randomUUID(),
    expectedRevision: capture.revision,
    expectedManifestRevision: capture.manifestRevision,
  };
  const sent = await submitRoute.POST(
    request(`/${id}/submit`, body),
    params(id),
  );
  expect(sent.status).toBe(200);
  const submission = await sent.json();
  expect(submission.result.status).toBe("submitted");
  expectNeutral(submission);
  const again = await submitRoute.POST(
    request(`/${id}/submit`, body),
    params(id),
  );
  expect(await again.json()).toEqual({ ...submission, replayed: true });
  expect((await reviewLots(f))[0].balance.quantity).toBe("100.000000");
});

it("dispatches private review, amendment, subset/new-item recount and reassignment without widening capture data", async () => {
  const f = await prepareReviewFixture(db);
  const physical = await captureReviewCount(f, "95");
  boundary.actor = f.admin;
  const record = await reviewRoute.POST(
    request(`/${physical.sessionId}/review`, {
      action: "record",
      requestId: randomUUID(),
      observationId: physical.observation.id,
      expectedRevision: 1,
      ...(await reviewFrontier(f, physical.observation.id)),
      status: "reviewed",
      reason: "Referencia verificada por administración",
    }),
    params(physical.sessionId),
  );
  expect(record.status).toBe(200);
  const amended = await reviewRoute.POST(
    request(`/${physical.sessionId}/review`, {
      action: "amend",
      requestId: randomUUID(),
      observationId: physical.observation.id,
      expectedRevision: 1,
      ...(await reviewFrontier(f, physical.observation.id)),
      input: "96",
      inputUnit: "unit",
      conversionRevision: 1,
      reason: "Corregir la transcripción según evidencia",
      evidence: "La planilla original registra noventa y seis",
    }),
    params(physical.sessionId),
  );
  expect(amended.status).toBe(200);
  expect((await amended.json()).result.status).toBe("amended");
  const subset = await reviewRoute.POST(
    request(`/${physical.sessionId}/review`, {
      action: "recount",
      requestId: randomUUID(),
      entryIds: [physical.observation.entryId],
      expectedRevision: physical.revision,
      ...(await reviewFrontier(f, physical.observation.id)),
      assignedTo: f.manager.id,
      reason: "Verificar físicamente el insumo seleccionado",
    }),
    params(physical.sessionId),
  );
  expect(subset.status).toBe(200);
  const subsetResult = (await subset.json()).result;
  const assigned = await reviewRoute.POST(
    request(`/${subsetResult.sessionId}/review`, {
      action: "assign",
      requestId: randomUUID(),
      expectedRevision: subsetResult.revision,
      assignedTo: f.second.id,
      reason: "Relevo de encargada confirmado",
    }),
    params(subsetResult.sessionId),
  );
  expect(assigned.status).toBe(200);
  boundary.actor = f.second;
  const capture = await sessionRoute.GET(
    request(`/${subsetResult.sessionId}`),
    params(subsetResult.sessionId),
  );
  expect(capture.status).toBe(200);
  const neutral = await capture.json();
  expect(neutral.entries).toHaveLength(1);
  expectNeutral(neutral);
  const [added] = await db.db
    .insert(items)
    .values({
      code: `ADDED-${randomUUID().toUpperCase()}`,
      name: "Insumo incorporado después del envío",
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  boundary.actor = f.admin;
  const detail = await reviewRoute.GET(
    request(`/${physical.sessionId}/review`),
    params(physical.sessionId),
  );
  const privateDetail = await detail.json();
  const additional = await reviewRoute.POST(
    request(`/${physical.sessionId}/review`, {
      action: "recount",
      requestId: randomUUID(),
      entryIds: [],
      additionalScopes: [{ itemId: added.id, locationId: f.locationId }],
      expectedRevision: privateDetail.revision,
      expectedReviewSequence: privateDetail.reviewSequence,
      assignedTo: f.second.id,
      reason: "Registrar el nuevo insumo en un control complementario",
    }),
    params(physical.sessionId),
  );
  expect(additional.status).toBe(200);
  const newId = (await additional.json()).result.sessionId;
  boundary.actor = f.second;
  const newCapture = await sessionRoute.GET(
    request(`/${newId}`),
    params(newId),
  );
  expect((await newCapture.json()).entries).toMatchObject([
    { itemId: added.id, input: null },
  ]);
});

it("uses the private current-lot preview for an explicit, idempotent HTTP reconciliation", async () => {
  const f = await prepareReviewFixture(db);
  const physical = await captureReviewCount(f, "95");
  boundary.actor = f.admin;
  const preview = await reconcileRoute.GET(
    request(
      `/${physical.sessionId}/reconcile?observationId=${physical.observation.id}`,
    ),
    params(physical.sessionId),
  );
  expect(preview.status).toBe(200);
  const current = await preview.json();
  expect(current).toMatchObject({
    status: "ready",
    bookQuantity: "100.000000",
    adjustmentNeeded: "-5.000000",
  });
  const body = {
    requestId: randomUUID(),
    observationId: current.observationId,
    expectedRevision: current.expectedRevision,
    expectedReviewSequence: current.reviewSequence,
    reason: "Investigación privada de cinco unidades",
    lots: current.lots.map(
      (lot: { lotId: string; revision: number; lotRevision: number }) => ({
        lotId: lot.lotId,
        revision: lot.revision,
        lotRevision: lot.lotRevision,
        countedQuantity: "95",
      }),
    ),
  };
  const applied = await reconcileRoute.POST(
    request(`/${physical.sessionId}/reconcile`, body),
    params(physical.sessionId),
  );
  expect(applied.status).toBe(200);
  const result = await applied.json();
  expect(result.result).toMatchObject({
    status: "reconciled",
    quantity: "-5.000000",
  });
  const replay = await reconcileRoute.POST(
    request(`/${physical.sessionId}/reconcile`, body),
    params(physical.sessionId),
  );
  expect(await replay.json()).toEqual({ ...result, replayed: true });
  expect((await reviewLots(f))[0].balance.quantity).toBe("95.000000");
  boundary.actor = f.manager;
  const denied = await reconcileRoute.POST(
    request(`/${physical.sessionId}/reconcile`, body),
    params(physical.sessionId),
  );
  expect(denied.status).toBe(403);
  expectNeutral(await denied.json());
});

it("dispatches evidence-backed movement timing and a bounded administrative opening override", async () => {
  const f = await prepareReviewFixture(db, ["90"]);
  const first = await captureReviewCount(f, "100");
  boundary.actor = f.admin;
  await reviewRoute.POST(
    request(`/${first.sessionId}/review`, {
      action: "record",
      requestId: randomUUID(),
      observationId: first.observation.id,
      expectedRevision: 1,
      ...(await reviewFrontier(f, first.observation.id)),
      status: "reviewed",
      reason: "Referencia física verificada",
    }),
    params(first.sessionId),
  );
  await f.inventory.receive(f.admin, {
    requestId: randomUUID(),
    supplierId: f.supplierId,
    locationId: f.locationId,
    receivedOn: "2026-12-14",
    lines: [{ itemId: f.itemId, quantity: "10", unitPrice: "2" }],
  });
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  const second = await captureReviewCount(f, "100");
  const movements = await db.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.branchId, f.branchId))
    .orderBy(stockMovements.sequence);
  const late = movements[movements.length - 1];
  const attributed = await reviewRoute.POST(
    request(`/${second.sessionId}/review`, {
      action: "timing",
      requestId: randomUUID(),
      ...(await reviewFrontier(f, second.observation.id)),
      movements: [{ movementId: late.id, expectedVersion: 0 }],
      assignment: "covered_by_observation",
      coveredObservationId: first.observation.id,
      reason: "Entrega incluida en la medición anterior",
      evidence: "Planilla y remito identifican la entrega pendiente",
    }),
    params(second.sessionId),
  );
  expect(attributed.status).toBe(200);
  expect((await attributed.json()).result.status).toBe("classified");
  const configured = await settingsRoute.PATCH(
    request(
      "/settings",
      {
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
        reason: "Verificación de apertura obligatoria",
      },
      "PATCH",
    ),
  );
  expect(configured.status).toBe(200);
  const override = await overridesRoute.POST(
    request("/overrides", {
      requestId: randomUUID(),
      expectedSettingsRevision: 2,
      openingDate: "2026-12-15",
      validUntil: "2026-12-15T13:00:00Z",
      reason: "Autorización administrativa documentada para la apertura",
    }),
  );
  expect(override.status).toBe(200);
  expect((await override.json()).result).toMatchObject({
    openingDate: "2026-12-15",
    settingsRevision: 2,
  });
  const status = await overridesRoute.GET(request("/overrides"));
  expect((await status.json()).override).toMatchObject({
    authorizedBy: f.admin.id,
  });
});

it.each(["admin", "manager", "staff", "store", "anonymous"] as const)(
  "enforces the real %s account boundary on capture and every private GET",
  async (role) => {
    boundary.actor =
      role === "anonymous"
        ? null
        : role === "store"
          ? storeActor
          : fixture[role];
    const capture = await indexRoute.GET(request());
    expect(capture.status).toBe(
      role === "anonymous"
        ? 401
        : ["admin", "manager"].includes(role)
          ? 200
          : 403,
    );
    expectPrivate(capture);
    expectNeutral(await capture.json());
    const privateResponses = [
      await reviewsRoute.GET(request("/reviews?itemId=" + fixture.itemId)),
      await reviewRoute.GET(request(`/${sessionId}/review`), params(sessionId)),
      await reconcileRoute.GET(
        request(`/${sessionId}/reconcile?observationId=${randomUUID()}`),
        params(sessionId),
      ),
      await settingsRoute.GET(request("/settings")),
      await overridesRoute.GET(request("/overrides")),
      await optionsRoute.GET(request("/options")),
    ];
    for (const response of privateResponses) {
      expectPrivate(response);
      if (role === "admin") expect(response.status).not.toBe(403);
      else {
        expect(response.status).toBe(role === "anonymous" ? 401 : 403);
        expectNeutral(await response.json());
      }
    }
  },
);

it("rejects unexpected, repeated and cross-branch review filters", async () => {
  boundary.actor = fixture.admin;
  for (const query of [
    "private=true",
    "itemId=bad",
    `itemId=${fixture.itemId}&itemId=${fixture.itemId}`,
    "dateFrom=2026-12-15&dateTo=2026-12-14",
  ]) {
    const response = await reviewsRoute.GET(request(`/reviews?${query}`));
    expect(response.status).toBe(400);
    expectPrivate(response);
  }
  expect(
    (await reviewsRoute.GET(request(`/reviews?branchId=${randomUUID()}`)))
      .status,
  ).toBe(404);
  expect((await indexRoute.GET(request("?include=reviews"))).status).toBe(400);
});

it("never resolves a route session in another authorized branch", async () => {
  const other = await prepareReviewFixture(db);
  boundary.actor = { ...fixture.admin, branchId: other.branchId };
  for (const response of [
    await sessionRoute.GET(request(`/${sessionId}`), params(sessionId)),
    await reviewRoute.GET(request(`/${sessionId}/review`), params(sessionId)),
  ]) {
    expect(response.status).toBe(404);
    expectNeutral(await response.json());
  }
  boundary.actor = { ...fixture.manager, branchId: other.branchId };
  expect((await indexRoute.GET(request())).status).toBe(403);
});

it("rejects invalid origin, JSON and byte limits before capture writes", async () => {
  boundary.actor = fixture.manager;
  const valid = { requestId: randomUUID(), expectedSettingsRevision: 1 };
  expect(
    (
      await indexRoute.POST(
        request("", valid, "POST", "https://attacker.example"),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await indexRoute.POST(
        new Request(base, {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: "{",
        }),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await indexRoute.POST(
        request("", { ...valid, padding: "x".repeat(20001) }),
      )
    ).status,
  ).toBe(413);
  expect(
    (
      await indexRoute.POST(
        new Request(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(valid),
        }),
      )
    ).status,
  ).toBe(403);
});

it("rejects actor, branch, path identifiers and private fields from mutation bodies", async () => {
  boundary.actor = fixture.manager;
  const capture = await getCountCapture(db.db, fixture.manager, sessionId);
  const entry = capture.entries.find((row) => row.required)!;
  for (const injected of [
    { actorId: fixture.admin.id },
    { branchId: fixture.branchId },
    { sessionId },
    { entryId: entry.entryId },
    { expectedQuantity: "100" },
    { hasAlert: false },
  ]) {
    const response = await entryRoute.POST(
      request(`/${sessionId}/entries/${entry.entryId}`, {
        action: "start",
        requestId: randomUUID(),
        expectedRevision: entry.revision,
        expectedSessionRevision: capture.revision,
        ...injected,
      }),
      entryParams(sessionId, entry.entryId),
    );
    expect(response.status).toBe(400);
    expectNeutral(await response.json());
  }
  expect((await sessionRoute.GET(request("/bad"), params("bad"))).status).toBe(
    400,
  );
});

it("commits stale draft text and returns the same neutral409 envelope on retry", async () => {
  const f = await prepareReviewFixture(db);
  boundary.actor = f.manager;
  const open = await indexRoute.POST(
    request("", { requestId: randomUUID(), expectedSettingsRevision: 1 }),
  );
  const id = (await open.json()).result.sessionId as string;
  const capture = await getCountCapture(db.db, f.manager, id);
  const entry = capture.entries.find((row) => row.required)!;
  const meta = {
    requestId: randomUUID(),
    expectedRevision: entry.revision,
    expectedSessionRevision: capture.revision,
  };
  const started = await entryRoute.POST(
    request(`/${id}/entries/${entry.entryId}`, { ...meta, action: "start" }),
    entryParams(id, entry.entryId),
  );
  const token = (await started.json()).result.stockToken as string;
  await writeReviewWaste(f, "1");
  const body = {
    ...meta,
    requestId: randomUUID(),
    action: "save",
    stockToken: token,
    input: "98",
    inputUnit: "unit",
    conversionRevision: 1,
    note: "Cantidad escrita conservada",
  };
  const first = await entryRoute.POST(
    request(`/${id}/entries/${entry.entryId}`, body),
    entryParams(id, entry.entryId),
  );
  expect(first.status).toBe(409);
  const result = await first.json();
  expect(result.result).toMatchObject({
    status: "recount_required",
    affectedEntryIds: [entry.entryId],
  });
  expectNeutral(result);
  const [stored] = await db.db
    .select()
    .from(inventoryCountEntries)
    .where(eq(inventoryCountEntries.id, entry.entryId));
  expect(stored).toMatchObject({ draftInput: "98", currentSnapshotId: null });
  const retried = await entryRoute.POST(
    request(`/${id}/entries/${entry.entryId}`, body),
    entryParams(id, entry.entryId),
  );
  expect(retried.status).toBe(409);
  expect(await retried.json()).toEqual({ ...result, replayed: true });
  const [operation] = await db.db
    .select({ result: stockOperations.result })
    .from(stockOperations)
    .where(eq(stockOperations.requestId, body.requestId));
  expect(operation.result).toEqual(result.result);
  expectNeutral(operation.result);
});

it("returns only a neutral correction acknowledgement to the declaring manager", async () => {
  const f = await prepareReviewFixture(db);
  const physical = await captureReviewCount(f, "95");
  boundary.actor = f.manager;
  const response = await correctionsRoute.POST(
    request(`/${physical.sessionId}/corrections`, {
      requestId: randomUUID(),
      entryIds: [physical.observation.entryId],
      expectedRevision: physical.revision,
      reason: "Necesito verificar una transcripción",
    }),
    params(physical.sessionId),
  );
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.result).toEqual({
    sessionId: physical.sessionId,
    status: "requested",
  });
  expectNeutral(result);
  boundary.actor = f.second;
  expect(
    (
      await correctionsRoute.POST(
        request(`/${physical.sessionId}/corrections`, {
          requestId: randomUUID(),
          entryIds: [physical.observation.entryId],
          expectedRevision: physical.revision,
          reason: "Intento de una declaración ajena",
        }),
        params(physical.sessionId),
      )
    ).status,
  ).toBe(403);
});

it("rejects an administrator's successful settings replay after live demotion", async () => {
  const f = await prepareReviewFixture(db);
  boundary.actor = f.admin;
  const body = {
    requestId: randomUUID(),
    expectedSettingsRevision: 1,
    mode: "disabled",
    timeZone: "UTC",
    locationIds: [f.locationId],
    reason: "Cambio administrativo de prueba",
  };
  const first = await settingsRoute.PATCH(request("/settings", body, "PATCH"));
  expect(first.status).toBe(200);
  await db.db
    .insert(branchMemberships)
    .values({ branchId: f.branchId, userId: f.admin.id, role: "manager" });
  await db.db
    .update(operationalUsers)
    .set({ role: "manager" })
    .where(eq(operationalUsers.userId, f.admin.id));
  const replay = await settingsRoute.PATCH(request("/settings", body, "PATCH"));
  expect(replay.status).toBe(403);
  expectNeutral(await replay.json());
});

it("provides only boolean adjustment capabilities and private pending-opening status", async () => {
  boundary.actor = fixture.manager;
  const response = await capabilitiesRoute.GET(request("/capabilities"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    canAdjustCount: false,
    canAdjustOpening: false,
  });
  boundary.actor = fixture.admin;
  expect(
    await (await capabilitiesRoute.GET(request("/capabilities"))).json(),
  ).toEqual({ canAdjustCount: true, canAdjustOpening: true });
  const f = await prepareReviewFixture(db);
  boundary.actor = f.admin;
  const status = await overridesRoute.GET(request("/overrides"));
  expect(status.status).toBe(200);
  expect(await status.json()).toMatchObject({
    sessionId: null,
    state: "pending",
  });
});

it("rejects private actions, submit-body impersonation and unknown action discriminators", async () => {
  boundary.actor = fixture.manager;
  expect(
    (
      await reviewRoute.POST(
        request(`/${sessionId}/review`, {
          action: "record",
          requestId: randomUUID(),
        }),
        params(sessionId),
      )
    ).status,
  ).toBe(403);
  expect((await overridesRoute.POST(request("/overrides", {}))).status).toBe(
    403,
  );
  expect(
    (
      await submitRoute.POST(
        request(`/${sessionId}/submit`, {
          requestId: randomUUID(),
          sessionId,
          expectedRevision: 1,
          expectedManifestRevision: 1,
        }),
        params(sessionId),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await sessionRoute.PATCH(
        request(
          `/${sessionId}`,
          { action: "resolve", requestId: randomUUID() },
          "PATCH",
        ),
        params(sessionId),
      )
    ).status,
  ).toBe(400);
});

it("lists the complete private options and keeps inactive historical authors separate from eligible assignees", async () => {
  const f = await prepareReviewFixture(db);
  await captureReviewCount(f, "100");
  await db.db
    .update(operationalUsers)
    .set({ disabled: true })
    .where(eq(operationalUsers.userId, f.manager.id));
  const added = Array.from({ length: 130 }, (_, index) => ({
    id: randomUUID(),
    code: `HTTP-${randomUUID().toUpperCase()}`,
    name: `Opción completa ${index}`,
    class: "food",
    baseUnit: "unit",
    purchasable: true,
    recipeUsable: true,
  }));
  await db.db.insert(items).values(added);
  boundary.actor = f.admin;
  const response = await optionsRoute.GET(request("/options"));
  expect(response.status).toBe(200);
  const options = await response.json();
  expect(options.items.length).toBeGreaterThan(130);
  expect(options.items.map((row: { id: string }) => row.id)).toEqual(
    expect.arrayContaining(added.map((row) => row.id)),
  );
  expect(options.assignees).toEqual(
    expect.arrayContaining([
      { id: f.admin.id, name: "Pruebas admin" },
      { id: f.second.id, name: "Pruebas second" },
    ]),
  );
  expect(
    options.assignees.some(
      (row: { id: string }) => row.id === f.manager.id || row.id === f.staff.id,
    ),
  ).toBe(false);
  expect(options.actors).toContainEqual({
    id: f.manager.id,
    name: "Pruebas manager",
  });
  expect(
    options.actors.some((row: { id: string }) => row.id === fixture.manager.id),
  ).toBe(false);
  expect(JSON.stringify(options)).not.toMatch(
    /email|password|catalogManager|expectedQuantity|quantity|unitCost/,
  );
  const body = {
    requestId: randomUUID(),
    expectedSettingsRevision: 1,
    mode: "disabled",
    timeZone: "UTC",
    locationIds: [f.locationId],
    reason: "Configuración completa de más de cien artículos",
    exclusions: added.map((row) => ({
      itemId: row.id,
      locationId: null,
      reason: "Exclusión administrativa para ámbito de prueba. ".repeat(4),
    })),
  };
  expect(JSON.stringify(body).length).toBeGreaterThan(20000);
  expect(
    (await settingsRoute.PATCH(request("/settings", body, "PATCH"))).status,
  ).toBe(200);
  expect(
    (
      await settingsRoute.PATCH(
        request(
          "/settings",
          { ...body, reason: "x".repeat(128 * 1024) },
          "PATCH",
        ),
      )
    ).status,
  ).toBe(413);
});

it("returns safe503 for a missing count schema while ordinary inventory remains readable", async () => {
  boundary.actor = fixture.manager;
  await db.client.exec(
    "alter table inventory_count_branch_settings rename to inventory_count_branch_settings_unavailable",
  );
  try {
    for (const response of [
      await indexRoute.GET(request()),
      await capabilitiesRoute.GET(request("/capabilities")),
    ]) {
      expect(response.status).toBe(503);
      const body = await response.text();
      expect(body).not.toMatch(
        /select|postgres|inventory_count_branch_settings|Drizzle|SQL/,
      );
      expectPrivate(response);
    }
    const stock = await inventoryRoute.GET(
      new Request(`${origin}/api/inventory`),
    );
    expect(stock.status).toBe(200);
    expect((await stock.json()).rows.length).toBeGreaterThan(0);
  } finally {
    await db.client.exec(
      "alter table inventory_count_branch_settings_unavailable rename to inventory_count_branch_settings",
    );
  }
});
