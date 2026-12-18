import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const require = createRequire(import.meta.url);

test("an owner opts in explicitly, disables this phone and approves a reviewed count only once", async ({
  page,
}) => {
  await mkdir(".next-e2e", { recursive: true });
  const bundle = ".next-e2e/initial-inventory.js";
  await createRequire(require.resolve("tsx"))("esbuild").build({
    entryPoints: ["tests/helpers/initial-inventory-ui.tsx"],
    outfile: bundle,
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
  });
  await page.setViewportSize({ width: 390, height: 830 });
  let approved = 0;
  const actions: string[] = [];
  await page.addInitScript(() => {
    const sub = {
      endpoint: "https://web.push.apple.com/test",
      toJSON: () => ({ endpoint: "https://web.push.apple.com/test" }),
      unsubscribe: async () => true,
    };
    let enabled = false;
    const registration = {
      pushManager: {
        getSubscription: async () => (enabled ? sub : null),
        subscribe: async () => {
          enabled = true;
          return sub;
        },
      },
    };
    Object.defineProperty(window, "Notification", {
      value: {
        permission: "default",
        requestPermission: async () => {
          document.body.dataset.prompt = "shown";
          return "granted";
        },
      },
    });
    Object.defineProperty(window, "PushManager", { value: {} });
    Object.defineProperty(navigator, "serviceWorker", {
      value: {
        getRegistration: async () => registration,
        register: async () => registration,
        ready: Promise.resolve(registration),
      },
    });
  });
  await page.route("**/*", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === "/__owner")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="es"><body><div id="root"></div></body></html>',
      });
    if (path.endsWith("/alerts"))
      return route.fulfill({
        json: {
          total: 1,
          alerts: [
            {
              id: "count",
              businessDate: "2026-12-18",
              phase: "opening",
              criticalItems: [],
              notCounted: 0,
              pendingInitial: true,
              actorName: "Encargada",
            },
          ],
        },
      });
    if (path.endsWith("/devices")) {
      const { action } = req.postDataJSON();
      actions.push(action);
      return route.fulfill({
        json: {
          active: action === "enable" || action === "test",
          publicKey: "sample",
        },
      });
    }
    if (!path.endsWith("/initial")) return route.abort();
    if (req.method() === "GET")
      return route.fulfill({
        json: {
          countId: "count",
          recipes: 14,
          itemCount: 1,
          fingerprint: "hash",
          rows: [
            {
              itemId: "cups",
              locationId: "work",
              location: "Estación de Trabajo",
              date: "2026-12-18",
              name: "Vasos",
              current: "110",
              counted: "100",
              target: "100",
              delta: "-10",
              baseUnit: "unit",
              unitCost: "5",
            },
          ],
        },
      });
    expect(req.postDataJSON()).toMatchObject({
      actorId: "owner",
      countId: "count",
      fingerprint: "hash",
    });
    approved++;
    return route.fulfill({ json: { changes: 1 } });
  });
  await page.goto("/__owner");
  await page.addScriptTag({ path: bundle });
  await page
    .getByRole("button", { name: /Activar avisos en tu celular/ })
    .click();
  const enable = page.getByRole("button", {
    name: "Activar en este dispositivo",
    exact: true,
  });
  await expect(enable).toBeVisible();
  expect(await page.locator("body").getAttribute("data-prompt")).toBeNull();
  await expect(page.getByRole("link", { name: "Ver control" })).toHaveAttribute(
    "href",
    /dateFrom=2026-12-18&dateTo=2026-12-18$/,
  );
  await enable.click();
  await expect(
    page.getByRole("button", { name: /Activar avisos en tu celular/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Probar aviso" }).click();
  await expect(page.getByText(/Prueba enviada/)).toBeVisible();
  await page
    .getByRole("button", { name: "Desactivar en este dispositivo" })
    .click();
  await expect(enable).toBeVisible();
  expect(actions).toEqual(["status", "enable", "test", "disable"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Revisar stock inicial" }).click();
  await expect(page.getByText(/Se actualizarán 14 recetas/)).toBeVisible();
  await expect(
    page.getByRole("cell", { name: /Estación de Trabajo/ }),
  ).toBeVisible();
  expect(approved).toBe(0);
  await page
    .getByRole("button", { name: "Establecer como stock inicial" })
    .click();
  await expect(page.getByText(/Stock inicial aprobado/)).toBeVisible();
  expect(approved).toBe(1);
});
