import { expect, test, type Page } from "@playwright/test";

// Seed the disposable branch with the two waffle/tapioca preparations,
// ingredients in Estación de Trabajo, an empty Depósito and a store account.
export async function openProduction(
  page: Page,
  baseURL: string | undefined,
  mode: "store" | "admin",
) {
  const username =
    mode === "store"
      ? process.env.E2E_STORE_USERNAME
      : process.env.E2E_USERNAME;
  const password = process.env.E2E_PASSWORD;
  test.skip(
    !username ||
      !password ||
      process.env.KYBO_PRODUCTION_UX_FIXTURE !== "disposable-only" ||
      !baseURL ||
      !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname),
    "Solo una sucursal de prueba local y descartable.",
  );
  const login = await page.request.post("/api/auth/sign-in/username", {
    data: { username, password },
    headers: { Origin: new URL(baseURL!).origin },
  });
  expect(login.status()).toBe(200);
  await page.goto("/kitchen/production", {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  await expect(page.getByText("¿Qué preparaste?", { exact: true })).toBeVisible(
    { timeout: 30000 },
  );
}
