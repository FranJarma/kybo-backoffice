import { expect, test } from "@playwright/test";
import { openProduction } from "./production-fixture";

test("la cuenta del local registra consumos reales, sin órdenes ni costos, y vuelve a pedir quién preparó", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(150000);
  await openProduction(page, baseURL, "store");
  await expect(
    page.getByRole("tab", { name: /Órdenes|Historial/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: /Tapa de waffle común/ }).click();
  const output = page.getByLabel("Cantidad obtenida");
  const person = page.getByRole("combobox", { name: /Quién preparó/ });
  const location = page.getByLabel("Ubicación del stock");
  await expect(person).toHaveValue("");
  await expect(location.locator("option:checked")).toHaveText(
    "Estación de Trabajo",
  );
  await output.fill("4");
  await expect(page.getByLabel("Consumo de Huevo")).toHaveValue("1");
  await output.fill("12");
  await expect(page.getByLabel("Consumo de Huevo")).toHaveValue("4");
  await expect(page.getByLabel("Consumo de Leche")).toHaveValue("240");
  await page.getByRole("button", { name: "Revisar producción" }).click();
  await expect(
    page.getByText("Elegí quién preparó antes de continuar."),
  ).toBeVisible();
  await person.selectOption({ index: 1 });
  await page.getByLabel("Consumo de Leche").fill("251,5");
  await output.fill("16");
  await expect(page.getByLabel("Consumo de Leche")).toHaveValue("251,5");
  await expect(page.getByLabel("Consumo de Harina 000")).toHaveValue("200");
  await location.selectOption({ label: "Depósito" });
  const review = page.getByRole("button", { name: "Revisar producción" });
  await review.click();
  await expect(page.getByText(/Stock insuficiente en Depósito/)).toBeVisible({
    timeout: 30000,
  });
  const save = page.getByRole("button", { name: "Confirmar producción" });
  await expect(save).toHaveCount(0);
  await location.selectOption({ label: "Estación de Trabajo" });
  await review.click();
  await expect(save).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/251,5 ml de Leche/)).toBeVisible();
  await expect(page.getByText(/Costo total/)).toHaveCount(0);
  const selected = await person.locator("option:checked").innerText();
  const saving = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/production" &&
      r.request().method() === "POST",
  );
  await save.click();
  const saved = await (await saving).json();
  expect(saved.selections).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ itemName: "Huevo", quantity: "5.000000" }),
      expect.objectContaining({ itemName: "Leche", quantity: "251.500000" }),
    ]),
  );
  await expect(
    page.getByText("Producción registrada", { exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(selected, { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Registrar otra preparación" })
    .click();
  await page.getByRole("button", { name: /Perlas de tapioca cocidas/ }).click();
  await expect(person).toHaveValue("");
  await expect(output).toHaveValue("");
  for (const path of [
    "/api/production",
    "/api/production/assignees",
    "/api/production/orders",
    "/api/recipes",
  ]) {
    expect((await page.request.get(path)).status()).toBe(403);
  }
});
