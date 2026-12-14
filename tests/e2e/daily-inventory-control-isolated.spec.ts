import { expect, test, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import {
  countCaptureFixture,
  countReviewFixture,
} from "../helpers/inventory-count-fixtures";
import type { CountCaptureDTO } from "@/modules/inventory-counts/types";

const require = createRequire(import.meta.url);
const bundle = ".next-e2e/inventory-count-ui.js";
let css = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await createRequire(require.resolve("tsx"))("esbuild").build({
    entryPoints: ["tests/helpers/inventory-count-ui.tsx"],
    outfile: bundle,
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env": '{"NODE_ENV":"production"}',
    },
  });
  css = (
    await createRequire(require.resolve("@tailwindcss/postcss"))("postcss")([
      require("@tailwindcss/postcss")(),
    ]).process(
      (await readFile("src/app/globals.css", "utf8")).replace(
        '@import "tailwindcss";',
        '@import "tailwindcss" source(none);\n@source "../components";',
      ),
      { from: "src/app/globals.css" },
    )
  ).css;
});

type Request = { path: string; body: Record<string, unknown> };
async function fixture(
  page: Page,
  {
    size = 3,
    role = "manager",
    mode = "capture",
    initial,
  }: {
    size?: number;
    role?: string;
    mode?: string;
    initial?: CountCaptureDTO;
  } = {},
) {
  let capture = structuredClone(initial ?? countCaptureFixture(size));
  let conflict = false;
  let offline = false;
  const requests: Request[] = [];
  const responses: { path: string; body: unknown }[] = [];
  const tokens = new Map<string, string>();
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/__daily-count-ui")
      return route.fulfill({
        contentType: "text/html",
        body: `<html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body></body></html>`,
      });
    if (!path.startsWith("/__count-fixture/")) return route.abort();
    const body: Record<string, unknown> =
      route.request().method() === "POST" ? route.request().postDataJSON() : {};
    requests.push({ path, body });
    const send = (result: unknown, status = 200) => {
      responses.push({ path, body: result });
      return route.fulfill({ json: result, status });
    };
    if (path.endsWith("/initial"))
      return send({
        capture,
        history: capture.status === "submitted" ? [capture] : [],
        role,
        review: role === "admin" ? countReviewFixture() : null,
        mode,
      });
    if (offline && path.endsWith("/save")) return route.abort("failed");
    if (path.endsWith("/start")) {
      const entry = capture.entries.find(
        (entry) => entry.entryId === body.entryId,
      )!;
      const token = `opaque:${entry.entryId}:${entry.revision + 1}`;
      tokens.set(entry.entryId, token);
      entry.revision++;
      capture.revision++;
      return send({
        token,
        revision: entry.revision,
        sessionRevision: capture.revision,
      });
    }
    if (path.endsWith("/save")) {
      const entry = capture.entries.find(
        (entry) => entry.entryId === body.entryId,
      )!;
      if (tokens.get(entry.entryId) !== body.token)
        return send({ invalidEntryIds: [entry.entryId] }, 409);
      entry.input = String(body.input);
      entry.inputUnit = String(body.inputUnit);
      entry.remainderInput = String(body.remainderInput);
      entry.note = String(body.note);
      entry.measuredAt = "2026-12-14T11:00:00Z";
      entry.measuredBy = "manager-fixture";
      entry.revision++;
      capture.revision++;
      return send(capture);
    }
    if (path.endsWith("/declaration")) {
      capture.pendingMovements = body.pendingMovements as boolean | null;
      capture.pendingMovementsNote = String(body.pendingMovementsNote);
      capture.revision++;
      return send(capture);
    }
    if (path.endsWith("/revalidate"))
      return send({
        capture,
        invalidEntryIds: conflict ? [capture.entries[0].entryId] : [],
      });
    if (path.endsWith("/submit")) {
      if (conflict)
        return send({ invalidEntryIds: [capture.entries[0].entryId] }, 409);
      capture = {
        ...capture,
        status: "submitted",
        submittedAt: "2026-12-14T11:05:00Z",
        revision: capture.revision + 1,
      };
      return send(capture);
    }
    if (
      path.endsWith("/review") ||
      path.endsWith("/recount") ||
      path.endsWith("/correction")
    )
      return send({ ok: true });
    return route.abort();
  });
  async function open() {
    await page.goto("/__daily-count-ui");
    await page.addScriptTag({ path: bundle });
  }
  await open();
  await expect(
    page.getByText(
      mode === "review"
        ? "Diferencia del período"
        : "Control de Inventario Diario",
      { exact: true },
    ),
  ).toBeVisible();
  return {
    requests,
    responses,
    capture: () => structuredClone(capture),
    setConflict: (value: boolean) => {
      conflict = value;
    },
    setOffline: (value: boolean) => {
      offline = value;
    },
    reload: open,
  };
}

async function fillCount(page: Page, quantities: string[]) {
  const fields = page.getByRole("textbox", { name: /^Cantidad física de / });
  for (let index = 0; index < quantities.length; index++)
    await fields.nth(index).fill(quantities[index]);
  await page
    .getByRole("button", { name: "No quedan pendientes", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Guardar borrador", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Guardar borrador", exact: true })
    .click();
  await expect(
    page.getByText("Borrador guardado", { exact: true }),
  ).toBeVisible();
}

test.describe("componentes de captura con transporte aislado", () => {
  test("completa cero y faltante con confirmación neutra e inspecciona los payloads", async ({
    page,
  }) => {
    const data = await fixture(page);
    await fillCount(page, ["65", "0", "20"]);
    await page
      .getByRole("button", { name: "Enviar control", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Control enviado", exact: true }),
    ).toBeVisible();
    expect(data.capture().entries.map((entry) => entry.input)).toEqual([
      "65",
      "0",
      "20",
    ]);
    const serialized = JSON.stringify(data.responses);
    expect(serialized).not.toMatch(
      /expectedQuantity|bookQuantity|periodVariance|unitCost|hasAlert|needsReview/,
    );
    for (const request of data.requests)
      expect(JSON.stringify(request.body)).not.toMatch(
        /measuredBy|expectedQuantity|assignedTo/,
      );
    await page
      .getByRole("tab", { name: "Mis declaraciones", exact: true })
      .click();
    await page.locator("summary").click();
    await expect(
      page.getByText("65 Gramos (g)", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Solicitar corrección o recuento",
        exact: true,
      })
      .click();
    await page
      .getByRole("combobox", {
        name: "Agregar insumo y ubicación a la solicitud",
        exact: true,
      })
      .click();
    await page
      .getByRole("option", { name: "Azúcar · Depósito", exact: true })
      .click();
    await page
      .getByLabel("Qué necesitás corregir o volver a contar")
      .fill("Necesito volver a medir la bolsa abierta.");
    await page
      .getByRole("button", { name: "Enviar solicitud", exact: true })
      .click();
    await expect(
      page.getByText(
        "Solicitud registrada. La declaración original se conserva.",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("muestra más de 100 insumos y mantiene el avance global al filtrar", async ({
    page,
  }) => {
    await fixture(page, { size: 125 });
    await expect(page.locator("[data-count-entry]")).toHaveCount(125);
    await page
      .getByLabel("Buscar insumo, unidad o presentación", { exact: true })
      .fill("Insumo 125");
    await expect(page.locator("[data-count-entry]")).toHaveCount(1);
    await page
      .getByRole("textbox", { name: /^Cantidad física de Insumo 125/ })
      .fill("0");
    await expect(
      page.getByText("1 de 125 insumos completos", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Enviar control", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Limpiar filtros", exact: true })
      .click();
    await expect(page.locator("[data-count-entry]")).toHaveCount(125);
    await expect(
      page.getByRole("textbox", { name: /^Cantidad física de Insumo 125/ }),
    ).toHaveValue("0");
  });

  test("recupera el borrador sin renovar mediciones al recargar", async ({
    page,
  }) => {
    const data = await fixture(page, { size: 1 });
    await fillCount(page, ["0"]);
    expect(
      data.requests.filter((request) => request.path.endsWith("/start")),
    ).toHaveLength(1);
    await data.reload();
    const input = page.getByRole("textbox", { name: /^Cantidad física de / });
    await expect(input).toHaveValue("0");
    await input.focus();
    await expect(input).toHaveAttribute("readonly", "");
    expect(
      data.requests.filter((request) => request.path.endsWith("/start")),
    ).toHaveLength(1);
    await expect(
      page.getByRole("button", { name: "Enviar control", exact: true }),
    ).toBeEnabled();
  });

  test("un cambio de stock conserva el texto y exige revalidación y otra medición explícita", async ({
    page,
  }) => {
    const data = await fixture(page, { size: 1 });
    await fillCount(page, ["65"]);
    data.setConflict(true);
    await page
      .getByRole("button", { name: "Enviar control", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("El control cambió");
    await expect(
      page.getByRole("textbox", { name: /^Cantidad física de / }),
    ).toHaveValue("65");
    await page
      .getByRole("button", { name: "Revalidar control", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "Volvé a medir las filas indicadas",
    );
    expect(
      data.requests.filter((request) => request.path.endsWith("/start")),
    ).toHaveLength(1);
    await expect(
      page.getByRole("button", { name: "Enviar control", exact: true }),
    ).toBeDisabled();
    data.setConflict(false);
    await page.getByRole("button", { name: /^Volver a medir Azúcar/ }).click();
    await expect(
      page.getByRole("textbox", { name: /^Cantidad física de / }),
    ).toBeEditable();
    await page
      .getByRole("textbox", { name: /^Cantidad física de / })
      .fill("64");
    await page
      .getByRole("button", { name: "Guardar borrador", exact: true })
      .click();
    await expect(
      page.getByText("Borrador guardado", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Enviar control", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Control enviado", exact: true }),
    ).toBeVisible();
    expect(
      data.requests.filter((request) => request.path.endsWith("/start")),
    ).toHaveLength(2);
  });

  test("una desconexión nunca confirma el guardado y conserva cantidad y nota", async ({
    page,
  }) => {
    const data = await fixture(page, { size: 1 });
    await page
      .getByRole("textbox", { name: /^Cantidad física de / })
      .fill("12,5");
    await page
      .getByRole("textbox", { name: /^Observación de / })
      .fill("Bolsa abierta");
    data.setOffline(true);
    await page
      .getByRole("button", { name: "Guardar borrador", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "No pudimos confirmar el guardado",
    );
    await expect(
      page.getByText("Borrador guardado", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: /^Cantidad física de / }),
    ).toHaveValue("12,5");
    await expect(
      page.getByRole("textbox", { name: /^Observación de / }),
    ).toHaveValue("Bolsa abierta");
    await expect(
      page.getByRole("button", { name: "Enviar control", exact: true }),
    ).toBeDisabled();
    data.setOffline(false);
    await page
      .getByRole("button", { name: "Revalidar control", exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: /^Cantidad física de / }),
    ).toHaveValue("12,5");
  });

  test("cambiar usuario o sucursal limpia texto y enlaces de la identidad anterior", async ({
    page,
  }) => {
    await fixture(page, { size: 1, role: "admin" });
    await page
      .getByRole("textbox", { name: /^Cantidad física de / })
      .fill("98765");
    await expect(
      page.getByRole("link", { name: "Revisión privada", exact: true }),
    ).toBeVisible();
    const next = countCaptureFixture(1);
    next.branchId = "22222222-2222-4222-8222-222222222224";
    await page.evaluate(
      (capture) =>
        window.dispatchEvent(
          new CustomEvent("fixture-count-context", {
            detail: {
              actorId: "other-manager",
              role: "manager",
              branchId: capture.branchId,
              capture,
            },
          }),
        ),
      next,
    );
    await expect(
      page.getByRole("textbox", { name: /^Cantidad física de / }),
    ).toHaveValue("");
    await expect(
      page.getByRole("link", { name: "Revisión privada", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Sucursal Norte", { exact: false }),
    ).toBeVisible();
  });

  test("la revisión distingue período y libro y solicita un recuento neutral", async ({
    page,
  }) => {
    const data = await fixture(page, {
      size: 1,
      role: "admin",
      mode: "review",
    });
    await expect(
      page.getByText("Diferencia del período", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Diferencia con el libro", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Costo no disponible", { exact: true }),
    ).toBeVisible();
    await page.getByRole("checkbox").check();
    await page
      .getByRole("combobox", { name: "Responsable del recuento", exact: true })
      .fill("María");
    await page
      .getByRole("option", { name: "María de prueba", exact: true })
      .click();
    await page
      .getByLabel("Motivo de la solicitud")
      .fill("Volver a contar el insumo de la apertura.");
    await page
      .getByRole("button", { name: "Solicitar recuento", exact: true })
      .click();
    await expect(
      page.getByText(
        "Recuento solicitado. La declaración anterior se conserva.",
        { exact: true },
      ),
    ).toBeVisible();
    expect(
      data.requests.find((request) => request.path.endsWith("/recount"))?.body,
    ).toMatchObject({
      assignedTo: "manager-fixture",
      entryIds: [data.capture().entries[0].entryId],
    });
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
  ]) {
    test(`controles, teclado y acción final accesibles a ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await fixture(page, { size: 2 });
      const quantity = page
        .getByRole("textbox", { name: /^Cantidad física de / })
        .first();
      await expect(quantity).toHaveAttribute("inputmode", "decimal");
      expect((await quantity.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await quantity.fill("2");
      const unit = page.getByRole("combobox", { name: /^Unidad de Azúcar/ });
      await unit.fill("Bolsa");
      await unit.press("ArrowDown");
      await unit.press("Enter");
      await expect(unit).toHaveValue("Bolsa cerrada de 5 kg");
      await page
        .getByRole("textbox", { name: "Remanente de Azúcar en g", exact: true })
        .fill("25,5");
      await page
        .getByRole("textbox", { name: /^Cantidad física de Insumo 002/ })
        .fill("0");
      await page
        .getByRole("button", { name: "No quedan pendientes", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Guardar borrador", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Enviar control", exact: true }),
      ).toBeEnabled();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const submit = await page
        .getByRole("button", { name: "Enviar control", exact: true })
        .boundingBox();
      expect(submit!.height).toBeGreaterThanOrEqual(48);
      expect(submit!.y + submit!.height).toBeLessThanOrEqual(
        viewport.height + 1,
      );
      const buttons = await page.getByRole("button").all();
      for (const button of buttons)
        if (await button.isVisible())
          expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(
            44,
          );
      await mkdir(".next-e2e/inventory-counts", { recursive: true });
      await page.screenshot({
        path: `.next-e2e/inventory-counts/capture-${viewport.width}-${viewport.height}.png`,
        fullPage: true,
      });
    });
  }
});
