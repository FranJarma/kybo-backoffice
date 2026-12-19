import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const require = createRequire(import.meta.url);
const bundle = ".next-e2e/daily-inventory-control.js";

test("tablet count retains edits, retries a failed save and does not display private comparison columns", async ({
  page,
}) => {
  await mkdir(".next-e2e", { recursive: true });
  await createRequire(require.resolve("tsx"))("esbuild").build({
    entryPoints: ["tests/helpers/daily-inventory-ui.tsx"],
    outfile: bundle,
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
  });
  let calls = 0;
  let firstBody: unknown;
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/__daily-inventory-ui")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="es"><body><div id="root"></div></body></html>',
      });
    if (url.pathname !== "/api/inventory/daily-controls") return route.abort();
    calls++;
    const body = route.request().postDataJSON();
    expect(body.quantities).toContainEqual(
      expect.objectContaining({
        itemId: "prepared",
        locations: [expect.objectContaining({ locationId: "work" })],
      }),
    );
    expect(body.quantities).toContainEqual(
      expect.objectContaining({ itemId: "eggs", quantity: "73" }),
    );
    if (calls === 1) {
      firstBody = body;
      return route.fulfill({
        status: 503,
        json: { error: "No pudimos guardar." },
      });
    }
    expect(body).toEqual(firstBody);
    return route.fulfill({
      json: {
        summary: {
          id: body.requestId,
          businessDate: body.date,
          phase: body.phase,
          actorId: body.actorId,
          actorName: "Encargada",
          submittedAt: "2026-12-15T16:00:00Z",
        },
        entries: [],
        result: {
          normalCount: 1,
          warningCount: 0,
          criticalCount: 1,
          uncomparedCount: 0,
          severity: "critical",
        },
        review: null,
      },
    });
  });
  await page.goto("/__daily-inventory-ui");
  await page.addScriptTag({ path: bundle });
  await expect(
    page.getByRole("columnheader", { name: "Stock esperado" }),
  ).toHaveCount(0);
  await page.getByRole("textbox", { name: "Cantidad de Vasos" }).fill("0");
  await expect(page.getByText("Preparado de te chai")).toHaveCount(0);
  await expect(page.getByText(/marca A/)).toHaveCount(0);
  await page
    .getByRole("combobox", { name: /Presentación de Huevo/ })
    .selectOption("extra");
  await page
    .getByRole("textbox", { name: /Envases cerrados de Huevo — Maple/ })
    .fill("2");
  await page
    .getByRole("button", { name: "Agregar otra presentación de Huevo" })
    .click();
  await page
    .getByRole("textbox", { name: /Envases cerrados de Huevo — Caja/ })
    .fill("1");
  await page
    .getByRole("textbox", { name: "Huevos sueltos de Huevo" })
    .fill("7");
  await expect(page.getByText("73 unid.")).toBeVisible();
  await page.getByRole("textbox", { name: "Buscar insumo" }).fill("Leche");
  await expect(
    page.getByRole("textbox", { name: "Envases abiertos (estimado) de Leche" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Envases cerrados de Leche — Sachet" }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Envases cerrados de Leche — Caja" })
    .fill("1");
  await page
    .getByRole("button", { name: "Registrar abierto / suelto de Leche" })
    .click();
  await page
    .getByRole("textbox", { name: "Envases cerrados de Leche — Sachet" })
    .fill("2");
  await page.getByRole("button", { name: "½ de envase de Leche" }).click();
  await expect(
    page.getByRole("textbox", { name: "Envases abiertos (estimado) de Leche" }),
  ).toHaveValue("0,5");
  await page.getByRole("textbox", { name: "Buscar insumo" }).clear();
  await expect(
    page.getByRole("textbox", { name: "Cantidad de Vasos" }),
  ).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Guardar control" }),
  ).toBeDisabled();
  await page.getByRole("tab", { name: /Estación de Trabajo/ }).click();
  await page
    .getByRole("textbox", { name: "Cantidad de Preparado de te chai" })
    .fill("750");
  await page.getByRole("button", { name: "Sin stock de Huevo" }).click();
  await page.getByRole("textbox", { name: "Cantidad de Vasos" }).fill("5");
  await expect(
    page.getByRole("textbox", { name: "Envases abiertos (estimado) de Leche" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Envases cerrados de Leche — Sachet" })
    .fill("1");
  await page.getByRole("tab", { name: /Depósito/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Cantidad de Vasos" }),
  ).toHaveValue("0");
  expect(calls).toBe(0);
  await page.getByRole("button", { name: "Guardar control" }).click();
  await expect(page.getByRole("alert")).toContainText("No pudimos guardar");
  await expect(
    page.getByRole("textbox", { name: "Envases abiertos (estimado) de Leche" }),
  ).toHaveValue("0,5");
  await page.getByRole("button", { name: "Guardar control" }).click();
  await expect(page.getByText("Control registrado")).toBeVisible();
  await expect(page.getByText("Diferencias de inventario")).toHaveCount(0);
  await expect(
    page.getByRole("columnheader", { name: "Esperado" }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Controles registrados" }).click();
  await expect(page).toHaveURL(/[?&]tab=history/);
  await expect(page.getByLabel("Desde", { exact: true })).toHaveValue(
    "2026-11-16",
  );
  await expect(page.getByLabel("Hasta", { exact: true })).toHaveValue(
    "2026-12-15",
  );
  await page
    .getByRole("combobox", { name: "Responsable", exact: true })
    .selectOption("manager");
  await expect(page).toHaveURL(/[?&]responsible=manager/);
  await expect(
    page.getByRole("row").filter({ hasText: "Encargada" }),
  ).toBeVisible();
  await expect(page.getByText("1 críticos")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver detalle" })).toHaveCount(
    0,
  );
  await page
    .getByRole("combobox", { name: "Estado", exact: true })
    .selectOption("critical");
  await expect(
    page.getByRole("cell").getByText("Crítico", { exact: true }),
  ).toBeVisible();
  expect(calls).toBe(2);
});
