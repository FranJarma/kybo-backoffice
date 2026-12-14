import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/lib/errors";
import {
  countEntryFixture,
  countCaptureFixture,
  countReviewFixture,
} from "./helpers/inventory-count-fixtures";
import {
  captureIdentity,
  CountClientError,
  createCountDraft,
  filterCountEntries,
  getCountProgress,
  mergeRevalidatedCapture,
  normalizeDraftQuantity,
  sortCountEntries,
} from "../src/components/inventory-counts/capture-state";
import { CountForm } from "../src/components/inventory-counts/count-form";
import { CountHistory } from "../src/components/inventory-counts/count-history";
import { ReviewDetail } from "../src/components/inventory-counts/review-detail";
import { reviewViewFromDTO } from "../src/components/inventory-counts/review-model";
import {
  actorLabel,
  selectedReviewSequence,
} from "../src/components/inventory-counts/review-model";
import { createCountClient } from "../src/components/inventory-counts/count-client";
import { createCaptureClient } from "../src/components/inventory-counts/capture-client";
import { createReviewClient } from "../src/components/inventory-counts/review-client";
import type { CountReviewDetailsDTO } from "../src/modules/inventory-counts/review-queries";

const pageMocks = vi.hoisted(() => ({
  actor: {
    id: "manager",
    role: "manager",
    branchId: "branch",
    accountKind: "personal",
  },
  captureGuard: vi.fn(),
  adminGuard: vi.fn(),
  branchRead: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/modules/branches/page-context", () => ({
  requirePageActor: async () => pageMocks.actor,
}));
vi.mock("@/modules/inventory-counts/access", () => ({
  requireCountContext: pageMocks.captureGuard,
  requireCountAdministrator: pageMocks.adminGuard,
}));
vi.mock("@/db/client", () => ({
  getDb: async () => ({ select: pageMocks.branchRead }),
}));
import { requireCountPageContext } from "../src/components/inventory-counts/page-context";

vi.stubGlobal("React", React);
afterEach(() => vi.restoreAllMocks());

const actions = {
  startEntry: vi.fn(),
  saveEntry: vi.fn(),
  saveDeclaration: vi.fn(),
  revalidate: vi.fn(),
  submit: vi.fn(),
};

describe("planilla de Control de Inventario Diario", () => {
  it("inicia cantidades vacías sin copiar información de inventario", () => {
    const capture = countCaptureFixture(1);
    const draft = createCountDraft(capture);
    expect(draft.entries[0].input).toBe("");
    expect(draft.entries[0].inputUnit).toBe("g");
    expect(draft.entries[0].measurement).toBeNull();
    expect(getCountProgress(draft.entries)).toEqual({
      total: 1,
      completed: 0,
      saved: 0,
      pending: 1,
      invalid: 0,
    });
    const html = renderToStaticMarkup(
      React.createElement(CountForm, {
        identityKey: "manager:branch",
        capture,
        actions,
      }),
    );
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('value=""');
    expect(html).not.toContain("Esperado");
    expect(html).not.toContain("Diferencia");
    expect(html).not.toContain("Costo");
    expect(html).not.toContain("Revisión privada");
  });

  it("cero es una cantidad completa, vacío sigue pendiente y los filtros no cambian el avance global", () => {
    const draft = createCountDraft(countCaptureFixture(2));
    draft.entries[0].input = "0";
    expect(normalizeDraftQuantity(draft.entries[0])).toBe("0.000000");
    expect(normalizeDraftQuantity(draft.entries[1])).toBeNull();
    expect(getCountProgress(draft.entries)).toMatchObject({
      total: 2,
      completed: 1,
      pending: 1,
    });
    expect(
      filterCountEntries(draft.entries, {
        search: "azucar",
        locationId: "",
        onlyPending: false,
      }),
    ).toHaveLength(1);
    expect(getCountProgress(draft.entries).total).toBe(2);
  });

  it("normaliza coma decimal y presentaciones versionadas con remanente exacto", () => {
    const row = createCountDraft(countCaptureFixture(1)).entries[0];
    expect(
      normalizeDraftQuantity({ ...row, input: "1,125", inputUnit: "kg" }),
    ).toBe("1125.000000");
    expect(
      normalizeDraftQuantity({
        ...row,
        input: "2",
        inputUnit: "presentation:sugar",
        remainderInput: "25,5",
      }),
    ).toBe("10025.500000");
    expect(() =>
      normalizeDraftQuantity({
        ...row,
        input: "1,5",
        inputUnit: "presentation:sugar",
      }),
    ).toThrow();
    expect(() =>
      normalizeDraftQuantity({ ...row, input: "2", inputUnit: "ml" }),
    ).toThrow();
  });

  it("conserva el manifiesto completo con más de 100 filas y orden estable por ubicación y nombre", () => {
    const capture = countCaptureFixture(125);
    const entries = createCountDraft(capture).entries;
    expect(entries).toHaveLength(125);
    expect(
      sortCountEntries([...entries].reverse()).map((row) => row.entryId),
    ).toEqual(entries.map((row) => row.entryId));
    expect(
      filterCountEntries(entries, {
        search: "Insumo 125",
        locationId: "",
        onlyPending: false,
      })[0].entryId,
    ).toBe(entries[124].entryId);
    expect(
      filterCountEntries(entries, {
        search: "bolsa cerrada",
        locationId: "",
        onlyPending: false,
      }),
    ).toHaveLength(125);
    const html = renderToStaticMarkup(
      React.createElement(CountForm, {
        identityKey: "manager:branch",
        capture,
        actions,
      }),
    );
    expect(html).toContain("Insumo 125");
    expect(html.match(/data-count-entry=/g)).toHaveLength(125);
  });

  it("conserva el texto al revalidar y exige otra medición para las filas invalidadas", () => {
    const capture = countCaptureFixture(2);
    const draft = createCountDraft(capture);
    draft.entries[0] = {
      ...draft.entries[0],
      input: "12,5",
      note: "Bolsa abierta",
      dirty: true,
      measurement: { token: "opaque", revision: 1 },
    };
    const latest = {
      ...capture,
      revision: 2,
      manifestRevision: 2,
      entries: [...capture.entries, countEntryFixture(3)],
    };
    const merged = mergeRevalidatedCapture(draft, latest, [
      draft.entries[0].entryId,
    ]);
    expect(merged.entries).toHaveLength(3);
    expect(merged.entries[0]).toMatchObject({
      input: "12,5",
      note: "Bolsa abierta",
      needsMeasurement: true,
      measurement: null,
    });
    expect(merged.entries[2].input).toBe("");
    expect(merged.revision).toBe(2);
    expect(merged.needsRevalidation).toBe(false);
  });

  it("cada usuario, sucursal y sesión tiene un ámbito independiente", () => {
    expect(captureIdentity("manager", "branch-a", "session")).not.toBe(
      captureIdentity("manager", "branch-b", "session"),
    );
    expect(captureIdentity("manager", "branch-a", "session")).not.toBe(
      captureIdentity("admin", "branch-a", "session"),
    );
  });

  it("permite una declaración parcial con manifiesto no vacío y todas las filas excluidas", () => {
    const capture = countCaptureFixture(1);
    capture.entries[0].required = false;
    capture.entries[0].exclusionReason =
      "Exclusión explícita de administración";
    capture.pendingMovements = false;
    const html = renderToStaticMarkup(
      React.createElement(CountForm, {
        identityKey: "manager:branch",
        capture,
        actions,
      }),
    );
    const submit = html.match(/<button[^>]*>Enviar control<\/button>/)?.[0];
    expect(submit).toBeTruthy();
    expect(submit).not.toMatch(/\sdisabled=/);
    const empty = renderToStaticMarkup(
      React.createElement(CountForm, {
        identityKey: "manager:branch",
        capture: { ...capture, entries: [] },
        actions,
      }),
    );
    expect(empty.match(/<button[^>]*>Enviar control<\/button>/)?.[0]).toMatch(
      /\sdisabled=/,
    );
  });

  it("el historial propio muestra sólo declaraciones y no el estado privado", () => {
    const capture = countCaptureFixture(1);
    capture.status = "submitted";
    capture.entries[0].input = "65";
    capture.entries[0].inputUnit = "g";
    const html = renderToStaticMarkup(
      React.createElement(CountHistory, {
        captures: [capture],
        timeZone: "America/Argentina/Buenos_Aires",
      }),
    );
    expect(html).toContain("Control enviado");
    expect(html).toContain("65");
    expect(html).not.toMatch(
      /expectedQuantity|periodVariance|bookVariance|unitCost|hasAlert|Faltante|Sobrante/,
    );
  });

  it("un control cancelado no ofrece acciones para modificar su planilla", () => {
    const capture = { ...countCaptureFixture(1), status: "cancelled" as const };
    const html = renderToStaticMarkup(
      React.createElement(CountForm, {
        identityKey: "manager:branch",
        capture,
        actions,
      }),
    );
    expect(html).toContain("Control cancelado");
    expect(html).not.toContain("Guardar borrador");
    expect(html).not.toContain("Enviar control");
  });
});

describe("adaptadores reales del control diario", () => {
  const response = (result: unknown, status = 200) =>
    new Response(
      JSON.stringify({ result, operationId: "operation", replayed: false }),
      { status, headers: { "Content-Type": "application/json" } },
    );
  const captureFetch = (branchId: string, perform: typeof fetch) =>
    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      if (url === "/api/auth/get-session")
        return Promise.resolve(
          new Response(JSON.stringify({ user: { id: "manager" } })),
        );
      if (url === "/api/branches/current")
        return Promise.resolve(
          new Response(
            JSON.stringify({ branch: { id: branchId }, role: "manager" }),
          ),
        );
      return perform(url, init);
    });
  it("reintenta bytes y requestId sólo ante resultado incierto; un nuevo intento confirmado recibe otra clave", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("network interrupted"))
      .mockResolvedValueOnce(response({ status: "saved" }))
      .mockResolvedValueOnce(response({ status: "saved" }));
    const client = createCountClient();
    const body = {
      action: "declaration",
      expectedRevision: 1,
      pendingMovements: false,
      pendingMovementsNote: "",
    };
    await expect(
      client.command("/session", "PATCH", body),
    ).rejects.toMatchObject({ kind: "offline" });
    await client.command("/session", "PATCH", body);
    await client.command("/session", "PATCH", body);
    const requestBodies = fetch.mock.calls.map(([, init]) =>
      String(init?.body),
    );
    expect(requestBodies[0]).toBe(requestBodies[1]);
    expect(JSON.parse(requestBodies[2]).requestId).not.toBe(
      JSON.parse(requestBodies[0]).requestId,
    );
    expect(
      fetch.mock.calls.every(([, init]) => init?.cache === "no-store"),
    ).toBe(true);
  });

  it("conserva el DTO de una invalidación confirmada con HTTP409 y no reusa su clave", async () => {
    const capture = countCaptureFixture(1);
    const fetch = captureFetch(capture.branchId, async () =>
      response(
        {
          status: "recount_required",
          affectedEntryIds: [capture.entries[0].entryId],
          capture,
        },
        409,
      ),
    );
    const client = createCaptureClient(capture.branchId, "manager", "manager");
    const input = {
      sessionId: capture.sessionId,
      entryId: capture.entries[0].entryId,
      revision: 1,
      sessionRevision: 1,
      token: "opaque",
      input: "0",
      inputUnit: "g",
      remainderInput: "",
      note: "Conservar",
      conversionRevision: 1,
    };
    await expect(client.actions.saveEntry(input)).rejects.toMatchObject({
      kind: "conflict",
      invalidEntryIds: [input.entryId],
      capture,
    });
    await expect(client.actions.saveEntry(input)).rejects.toMatchObject({
      kind: "conflict",
    });
    const sent = fetch.mock.calls
      .filter(([, init]) => init?.method)
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(sent[0]).toMatchObject({
      action: "save",
      expectedRevision: 1,
      expectedSessionRevision: 1,
      stockToken: "opaque",
      input: "0",
    });
    expect(sent[0]).not.toHaveProperty("sessionId");
    expect(sent[0]).not.toHaveProperty("entryId");
    expect(sent[0].requestId).not.toBe(sent[1].requestId);
  });

  it("recupera una respuesta perdida antes de revalidar con revisiones actuales y nunca mide implícitamente", async () => {
    const capture = countCaptureFixture(1);
    capture.revision = 4;
    const perform = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new TypeError("lost save response"))
      .mockResolvedValueOnce(response(capture))
      .mockResolvedValueOnce(new Response(JSON.stringify(capture)))
      .mockResolvedValueOnce(response({ ...capture, revision: 5 }))
      .mockResolvedValueOnce(
        response({
          status: "valid",
          capture: { ...capture, revision: 5 },
          affectedEntryIds: [],
        }),
      );
    const fetch = captureFetch(capture.branchId, perform);
    const client = createCaptureClient(capture.branchId, "manager", "manager");
    await expect(
      client.actions.saveDeclaration({
        sessionId: capture.sessionId,
        revision: 3,
        pendingMovements: false,
        pendingMovementsNote: "",
      }),
    ).rejects.toMatchObject({ kind: "offline" });
    const result = await client.actions.revalidate({
      sessionId: capture.sessionId,
      revision: 3,
      manifestRevision: capture.manifestRevision,
    });
    expect(result.capture.revision).toBe(5);
    const commands = fetch.mock.calls
      .filter(([, init]) => init?.method)
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(commands.map((body) => body.action)).toEqual([
      "declaration",
      "declaration",
      "refresh_scope",
      "revalidate",
    ]);
    expect(commands[0].requestId).toBe(commands[1].requestId);
    expect(commands[2].expectedRevision).toBe(4);
    expect(commands[3].expectedRevision).toBe(5);
  });

  it("descarta respuestas antiguas incluso si terminan después de ocultar y reanudar la planilla", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const client = createCountClient();
    const old = expect(client.get("/session")).rejects.toMatchObject({
      kind: "offline",
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    client.pause();
    client.resume();
    finish(new Response(JSON.stringify({ previousIdentity: true })));
    await old;
  });

  it("invalida sincrónicamente la autorización pendiente y bloquea trabajo en cola tras perder acceso", async () => {
    let finish!: () => void;
    const authorize = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const fetch = vi.spyOn(globalThis, "fetch");
    const client = createCountClient({ authorize });
    const old = expect(
      client.command("/session", "PATCH", { action: "declaration" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    client.dispose();
    finish();
    await old;
    await expect(
      client.command("/session", "PATCH", { action: "declaration" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    await client.recover();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("ignora una denegación vieja que termina después de una nueva verificación", async () => {
    let reject!: (error: Error) => void;
    const authorize = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, fail) => {
            reject = fail;
          }),
      )
      .mockResolvedValue(undefined);
    const lost = vi.fn();
    const client = createCountClient({ authorize, onForbidden: lost });
    const old = expect(client.verify()).rejects.toMatchObject({
      kind: "offline",
    });
    client.pause();
    await client.verify();
    client.resume();
    reject(new CountClientError("forbidden"));
    await old;
    expect(lost).not.toHaveBeenCalled();
    await expect(client.verify()).resolves.toBeUndefined();
  });

  it.each(["actor", "branch", "role"])(
    "descarta un guardado incierto al cambiar %s antes de reproducirlo",
    async (changed) => {
      let activeActor = "manager",
        activeBranch = "branch",
        activeRole = "manager";
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (url) => {
          if (url === "/api/auth/get-session")
            return new Response(JSON.stringify({ user: { id: activeActor } }));
          if (url === "/api/branches/current")
            return new Response(
              JSON.stringify({
                branch: { id: activeBranch },
                role: activeRole,
              }),
            );
          throw new TypeError("response lost after commit");
        });
      const lost = vi.fn();
      const client = createCaptureClient("branch", "manager", "manager", lost);
      await expect(
        client.actions.saveDeclaration({
          sessionId: "session",
          revision: 1,
          pendingMovements: false,
          pendingMovementsNote: "Draft",
        }),
      ).rejects.toMatchObject({ kind: "offline" });
      client.pause();
      if (changed === "actor") activeActor = "other-manager";
      if (changed === "branch") activeBranch = "other-branch";
      if (changed === "role") activeRole = "staff";
      await expect(client.verify()).rejects.toMatchObject({
        kind: "forbidden",
      });
      activeActor = "manager";
      activeBranch = "branch";
      activeRole = "manager";
      await expect(
        client.actions.revalidate({
          sessionId: "session",
          revision: 1,
          manifestRevision: 1,
        }),
      ).rejects.toMatchObject({ kind: "forbidden" });
      expect(lost).toHaveBeenCalledOnce();
      expect(
        fetch.mock.calls.filter(([, init]) => init?.method === "PATCH"),
      ).toHaveLength(1);
    },
  );

  it("carga la política completa después del resultado resumido de guardar configuración", async () => {
    const settings = {
      branchId: "branch",
      revision: 2,
      mode: "monitor",
      timeZone: "UTC",
      effectiveFrom: "2026-01-01",
      effectiveThrough: null,
      openingWeekdays: [1],
      openingTime: "08:00",
      deadlineTime: "09:00",
      dayBoundary: "04:00",
      policyVersion: 1,
      locationIds: ["location"],
      exclusions: [],
      itemTolerances: [],
    } as const;
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: { id: "admin" } })),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ branch: { id: "branch" }, role: "admin" }),
        ),
      )
      .mockResolvedValueOnce(
        response({ branchId: "branch", revision: 2, mode: "monitor" }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(settings)));
    const client = createReviewClient("branch", "admin");
    const saved = await client.saveSettings({
      ...settings,
      openingWeekdays: [1],
      locationIds: ["location"],
      exclusions: [],
      itemTolerances: [],
      expectedSettingsRevision: 1,
      reason: "Piloto verificado",
    });
    expect(saved).toEqual(settings);
    expect(
      fetch.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"]),
    ).toEqual([
      ["/api/auth/get-session", "GET"],
      ["/api/branches/current", "GET"],
      ["/api/inventory/daily-controls/settings", "PATCH"],
      ["/api/inventory/daily-controls/settings", "GET"],
    ]);
  });

  it("recupera una acción privada incierta antes de continuar con una intención nueva", async () => {
    let commandCount = 0;
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) => {
        if (url === "/api/auth/get-session")
          return new Response(JSON.stringify({ user: { id: "admin" } }));
        if (url === "/api/branches/current")
          return new Response(
            JSON.stringify({ branch: { id: "branch" }, role: "admin" }),
          );
        if (++commandCount === 1)
          throw new TypeError("response lost after commit");
        return response({ status: "reviewed" });
      });
    const client = createReviewClient("branch", "admin");
    const input = {
      action: "review",
      expectedReviewSequence: "2",
      reason: "Evidencia revisada",
    };
    await expect(client.review("session", input)).rejects.toMatchObject({
      kind: "offline",
    });
    await client.recover();
    await client.review("session", { ...input, expectedReviewSequence: "3" });
    const bodies = fetch.mock.calls
      .filter(([, init]) => init?.method === "POST")
      .map(([, init]) => String(init?.body));
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toBe(bodies[1]);
    expect(JSON.parse(bodies[2]).requestId).not.toBe(
      JSON.parse(bodies[0]).requestId,
    );
  });

  it.each(["actor", "branch"])(
    "no reproduce una acción privada incierta después de cambiar %s",
    async (changed) => {
      let activeActor = "admin",
        activeBranch = "branch";
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (url) => {
          if (url === "/api/auth/get-session")
            return new Response(JSON.stringify({ user: { id: activeActor } }));
          if (url === "/api/branches/current")
            return new Response(
              JSON.stringify({ branch: { id: activeBranch }, role: "admin" }),
            );
          throw new TypeError("lost command response");
        });
      const client = createReviewClient("branch", "admin");
      await expect(
        client.review("session", { action: "review" }),
      ).rejects.toMatchObject({ kind: "offline" });
      if (changed === "actor") activeActor = "other-admin";
      else activeBranch = "other-branch";
      await expect(client.recover()).rejects.toMatchObject({
        kind: "forbidden",
      });
      expect(
        fetch.mock.calls.filter(([, init]) => init?.method === "POST"),
      ).toHaveLength(1);
    },
  );

  it("usa nombres humanos y conserva frontiers mayores que la precisión de Number", () => {
    const id = "11223344-0000-4000-8000-000000000001";
    expect(actorLabel(id, [{ id, name: "María" }])).toBe("María");
    expect(actorLabel(id, [])).not.toContain(id);
    const detail = {
      reviewSequence: "9007199254740992",
      comparisons: [
        { entryId: "selected", reviewSequence: "9007199254740993" },
        { entryId: "other", reviewSequence: "9007199254740999" },
      ],
    } as CountReviewDetailsDTO;
    expect(selectedReviewSequence(detail, ["selected"])).toBe(
      "9007199254740993",
    );
    expect(selectedReviewSequence(detail, [])).toBe("9007199254740992");
  });
});

describe("revisión privada de inventario", () => {
  it("separa brecha del período, ajuste del libro y costo desconocido", () => {
    const review = reviewViewFromDTO(
      countReviewFixture(),
      countCaptureFixture(1),
    );
    const html = renderToStaticMarkup(
      React.createElement(ReviewDetail, {
        review,
        timeZone: "America/Argentina/Buenos_Aires",
      }),
    );
    expect(html).toContain("Diferencia del período");
    expect(html).toContain("Diferencia con el libro");
    expect(html).toContain("5.000");
    expect(html).toContain("4.000");
    expect(html).toContain("Costo no disponible");
    expect(html).not.toContain("$0");
    expect(html).not.toContain("sospechoso");
  });
});

describe("acceso de servidor a las pantallas de control", () => {
  beforeEach(() => {
    pageMocks.actor.role = "manager";
    pageMocks.actor.accountKind = "personal";
    pageMocks.captureGuard.mockReset();
    pageMocks.adminGuard.mockReset();
    pageMocks.branchRead.mockReset();
    pageMocks.branchRead.mockReturnValue({
      from: () => ({
        where: () => ({ limit: async () => [{ name: "Centro" }] }),
      }),
    });
    pageMocks.captureGuard.mockResolvedValue({
      actorId: "manager",
      branchId: "branch",
      role: "manager",
      accountKind: "personal",
      timeZone: "America/Argentina/Buenos_Aires",
    });
  });
  it("autoriza la captura mediante el guard vigente antes de leer o serializar props", async () => {
    const context = await requireCountPageContext();
    expect(pageMocks.captureGuard).toHaveBeenCalledWith(
      expect.anything(),
      pageMocks.actor,
    );
    expect(pageMocks.adminGuard).not.toHaveBeenCalled();
    expect(pageMocks.captureGuard.mock.invocationCallOrder[0]).toBeLessThan(
      pageMocks.branchRead.mock.invocationCallOrder[0],
    );
    expect(context).toEqual({
      actorId: "manager",
      branchId: "branch",
      branchName: "Centro",
      timeZone: "America/Argentina/Buenos_Aires",
      role: "manager",
    });
    expect(JSON.stringify(context)).not.toMatch(
      /expectedQuantity|bookQuantity|periodVariance|unitCost|tolerance|comparisons/,
    );
  });
  it("la revisión rechaza un admin revocado antes de consultar su contenido", async () => {
    pageMocks.actor.role = "admin";
    pageMocks.adminGuard.mockRejectedValue(
      new AppError("FORBIDDEN", "revoked", 403),
    );
    await expect(requireCountPageContext(true)).rejects.toThrow(
      "redirect:/sales",
    );
    expect(pageMocks.adminGuard).toHaveBeenCalledWith(
      expect.anything(),
      pageMocks.actor,
    );
    expect(pageMocks.branchRead).not.toHaveBeenCalled();
  });
  it("staff y cuenta compartida quedan fuera aunque el actor recibido declare admin", async () => {
    for (const accountKind of ["personal", "store"]) {
      pageMocks.actor.accountKind = accountKind;
      pageMocks.actor.role = accountKind === "store" ? "admin" : "staff";
      pageMocks.captureGuard.mockRejectedValue(
        new AppError("FORBIDDEN", "denied", 403),
      );
      await expect(requireCountPageContext()).rejects.toThrow(
        "redirect:/sales",
      );
    }
    expect(pageMocks.branchRead).not.toHaveBeenCalled();
  });
});
