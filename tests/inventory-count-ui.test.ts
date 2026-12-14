import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/lib/errors";
import {
  countEntryFixture,
  countCaptureFixture,
  countReviewFixture,
} from "./helpers/inventory-count-fixtures";
import {
  captureIdentity,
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
