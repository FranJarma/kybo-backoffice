import { test, expect } from "@playwright/test";
import { openProduction } from "./production-fixture";

test("historial de administración se recupera sin borrar el registro que se estaba cargando", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(100000);
  await openProduction(page, baseURL, "admin");
  await page.getByRole("button", { name: /Tapa de waffle común/ }).click();
  const amount = page.getByLabel("Cantidad obtenida");
  await amount.fill("8");
  await page.getByLabel("Consumo de Leche").fill("170");
  await page.route(
    "**/api/production?offset=0",
    (r) =>
      r.fulfill({ status: 503, json: { error: "Sin conexión al historial" } }),
    { times: 1 },
  );
  await page.getByRole("tab", { name: "Historial" }).click();
  await expect(
    page.getByText("Sin conexión al historial", { exact: true }).first(),
  ).toBeVisible();
  const refreshed = page.waitForResponse(
    (r) => r.url().includes("/api/production?offset=0") && r.ok(),
  );
  await page.getByRole("button", { name: "Reintentar", exact: true }).click();
  await refreshed;
  await page.getByRole("tab", { name: "Registrar", exact: true }).click();
  await expect(amount).toHaveValue("8");
  await expect(page.getByLabel("Consumo de Leche")).toHaveValue("170");
});
