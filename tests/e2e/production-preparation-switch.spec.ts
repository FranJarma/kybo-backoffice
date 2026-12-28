import { test, expect } from "@playwright/test";
import { openProduction } from "./production-fixture";
test("elegir y cambiar preparación no pide otra vez las fichas y respeta la pantalla del celular", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(100000);
  let catalogReads = 0;
  page.on("requestfinished", (req) => {
    if (new URL(req.url()).pathname === "/api/production/preparations")
      catalogReads++;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openProduction(page, baseURL, "store");
  await expect.poll(() => catalogReads).toBe(1);
  await page.getByRole("button", { name: /Perlas de tapioca cocidas/ }).click();
  const amount = page.getByLabel("Cantidad obtenida");
  await amount.fill("920");
  await expect(
    page.getByLabel("Consumo de Perlas de tapioca crudas"),
  ).toHaveValue("480");
  await page.getByRole("button", { name: "Cambiar" }).click();
  await page.getByRole("button", { name: /Tapa de waffle común/ }).click();
  await expect(amount).toHaveValue("");
  await expect(
    page.getByLabel("Consumo de Perlas de tapioca crudas"),
  ).toHaveCount(0);
  await expect(page.getByLabel("Consumo de Leche")).toHaveValue("");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(catalogReads).toBe(1);
});
