import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { Client } from "pg";
import {
  expect,
  test,
  type Page,
  type BrowserContext,
  type APIResponse,
} from "@playwright/test";
import type {
  CountCaptureDTO,
  CountSettings,
} from "@/modules/inventory-counts/types";

test.skip(
  !process.env.E2E_COUNT_FIXTURE_FILE,
  "Run through scripts/e2e-inventory-counts.ts only.",
);
test.describe.configure({ mode: "serial" });

type Fixture = {
  branchId: string;
  locationId: string;
  itemCount: number;
  mode: string;
  primaryItemId: string;
  primaryLotId: string;
  secondLotId: string;
  settings: CountSettings;
  users: Record<string, { id: string; role: string; username: string }>;
};
let fixture: Fixture;
const sessions = new Map<
  string,
  Awaited<ReturnType<BrowserContext["storageState"]>>
>();
let openingId = "";
let recountId = "";
let firstConfirmation = "";
const base = "/api/inventory/daily-controls";
const origin = process.env.PLAYWRIGHT_BASE_URL!;

test.beforeAll(async () => {
  fixture = JSON.parse(
    await readFile(process.env.E2E_COUNT_FIXTURE_FILE!, "utf8"),
  );
  await mkdir(".next-e2e/inventory-counts", { recursive: true });
});

async function login(page: Page, username = "qa_count_manager") {
  const state = sessions.get(username);
  await page.context().clearCookies();
  if (state) await page.context().addCookies(state.cookies);
  else {
    await page.goto("/login");
    await page.locator("#username").fill(username);
    await page.locator("#password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 60_000 });
    sessions.set(username, await page.context().storageState());
  }
  const response = await page.request.post("/api/branches/select", {
    headers: { Origin: origin },
    data: { branchId: fixture.branchId },
  });
  expect(response.ok()).toBe(true);
}
async function get<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(base + path);
  expect(response.ok(), `GET ${path}: ${response.status()}`).toBe(true);
  return response.json() as Promise<T>;
}
async function post(
  page: Page,
  path: string,
  data: unknown,
): Promise<APIResponse> {
  return page.request.post(path, { headers: { Origin: origin }, data });
}
async function choose(page: Page, id: string, name: string | RegExp) {
  await page.locator(`#${id}`).click();
  await page
    .getByRole("option", { name, exact: typeof name === "string" })
    .click();
}
async function panel(page: Page, title: string) {
  const details = page
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: title }) });
  await expect(details).toBeVisible({ timeout: 30_000 });
  if ((await details.getAttribute("open")) === null)
    await details.locator("summary").click();
  return details;
}
function testConnection() {
  const url = new URL(process.env.KYBO_TEST_DATABASE_URL!);
  if (
    process.env.E2E_MANAGED !== "1" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !/^\/kybo_test_/.test(url.pathname)
  )
    throw new Error("A runner-owned disposable database is required.");
  return new Client({ connectionString: url.toString() });
}
async function stockQuantity() {
  const client = testConnection();
  try {
    await client.connect();
    const result = await client.query(
      "select quantity from location_stock_balances where branch_id=$1 and location_id=$2 and item_id=$3",
      [fixture.branchId, fixture.locationId, fixture.primaryItemId],
    );
    return result.rows[0]?.quantity as string;
  } finally {
    await client.end();
  }
}
async function consumeOne(page: Page) {
  const response = await post(page, "/api/inventory/internal-use", {
    requestId: randomUUID(),
    reason: "Movimiento físico ficticio durante la prueba",
    allocations: [
      {
        itemId: fixture.primaryItemId,
        lotId: fixture.primaryLotId,
        locationId: fixture.locationId,
        quantity: "1.000000",
      },
    ],
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function save(page: Page) {
  await expect(
    page.getByRole("button", { name: "Guardar borrador", exact: true }),
  ).toBeEnabled({ timeout: 60_000 });
  await page
    .getByRole("button", { name: "Guardar borrador", exact: true })
    .click();
  await expect(
    page.getByText("Borrador guardado", { exact: true }),
  ).toBeVisible({ timeout: 90_000 });
}
async function fillVisible(page: Page, primary = "0") {
  const quantities = page.locator("input[aria-label^='Cantidad física de']");
  for (let i = 0; i < (await quantities.count()); i++) {
    const input = quantities.nth(i);
    if ((await input.getAttribute("readonly")) !== null) continue;
    await input.fill(
      (await input.getAttribute("aria-label"))?.includes("Vasos de prueba")
        ? primary
        : "0",
    );
  }
}

test("configura los tres modos y autoriza una excepción sin completar el conteo", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await login(page, "qa_count_admin");
  await page.goto("/operations/inventory-control/settings");
  await expect(page.locator("#count-settings-mode")).toBeVisible({
    timeout: 30_000,
  });
  await page.locator("#count-settings-mode").selectOption("disabled");
  await page.locator("#count-settings-timezone").fill("America/Montevideo");
  await page
    .getByRole("button", { name: "Agregar tolerancia", exact: true })
    .click();
  await choose(page, "tolerance-item-0", /Vasos de prueba/);
  await page.locator("#tolerance-absolute-0").fill("1,25");
  await page.locator("#tolerance-relative-0").fill("2,5");
  if (fixture.itemCount > 1) {
    await page
      .getByRole("button", { name: "Agregar exclusión", exact: true })
      .click();
    await choose(page, "exclusion-item-0", /Insumo de prueba 001/);
    await choose(page, "exclusion-location-0", "Depósito");
    await page
      .locator("#exclusion-reason-0")
      .fill("Exclusión ficticia documentada sin existencias");
  }
  await page
    .locator("#count-settings-reason")
    .fill("Prueba del estado inicial desactivado");
  await page
    .getByRole("button", { name: "Guardar configuración", exact: true })
    .click();
  await expect(
    page.getByText("Configuración guardada.", { exact: true }),
  ).toBeVisible();
  expect(
    await get<{ mode: string; blocked: boolean }>(page, "/overrides"),
  ).toMatchObject({ mode: "disabled", blocked: false });
  const policy = await get<CountSettings>(page, "/settings");
  expect(policy.timeZone).toBe("America/Montevideo");
  expect(policy.itemTolerances[0]).toMatchObject({
    itemId: fixture.primaryItemId,
    absolute: "1.250000",
    relativePercent: "2.500000",
  });
  if (fixture.itemCount > 1) {
    expect(policy.exclusions).toHaveLength(1);
    expect(policy.exclusions[0].reason).toBe(
      "Exclusión ficticia documentada sin existencias",
    );
    await page
      .getByRole("button", { name: "Quitar exclusión", exact: true })
      .click();
  }
  await page
    .getByRole("button", { name: "Quitar tolerancia 1", exact: true })
    .click();
  await page.locator("#count-settings-mode").selectOption("required");
  await page
    .locator("#count-settings-reason")
    .fill("Prueba del control obligatorio antes de abrir");
  await page
    .getByRole("button", { name: "Guardar configuración", exact: true })
    .click();
  await expect(
    page.getByText("Configuración guardada.", { exact: true }),
  ).toBeVisible();
  expect(await get(page, "/overrides")).toMatchObject({
    mode: "required",
    blocked: true,
    sessionId: null,
    complete: false,
  });
  const blocked = await post(page, "/api/cash", {
    requestId: randomUUID(),
    command: {
      action: "open",
      amount: "0",
      reason: "Apertura ficticia bloqueada",
    },
  });
  expect(blocked.status()).toBe(409);
  expect(await blocked.json()).toMatchObject({
    code: "COUNT_OPENING_REQUIRED",
  });
  await panel(page, "Autorizar excepción temporal de apertura");
  await page.locator("#opening-duration").fill("15");
  await page
    .locator("#opening-reason")
    .fill("EXCEPCION_PRIVADA_PRUEBA: permiso temporal documentado");
  await page
    .getByRole("button", { name: "Autorizar excepción temporal", exact: true })
    .click();
  await expect(
    page.getByText(/Excepción registrada para esta apertura/),
  ).toBeVisible();
  expect(await get(page, "/overrides")).toMatchObject({
    mode: "required",
    blocked: false,
    sessionId: null,
    complete: false,
  });
  await page.locator("#count-settings-mode").selectOption("monitor");
  await page
    .locator("#count-settings-reason")
    .fill("Volver al piloto para el conteo de prueba");
  const settingBodies: string[] = [];
  let settingDropped = false;
  await page.route(`**${base}/settings`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    settingBodies.push(route.request().postData()!);
    if (!settingDropped) {
      expect((await route.fetch()).ok()).toBe(true);
      settingDropped = true;
      return route.abort("failed");
    }
    return route.continue();
  });
  await page
    .getByRole("button", { name: "Guardar configuración", exact: true })
    .click();
  await expect(page.locator("#main-content").getByRole("alert")).toContainText(
    "No pudimos confirmar el guardado",
  );
  await expect(page.locator("#count-settings-reason")).toHaveValue(
    "Volver al piloto para el conteo de prueba",
  );
  await expect(
    page.getByText("Configuración guardada.", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", {
      name: "Recuperar guardado y cargar configuración vigente",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Configuración vigente cargada.", { exact: true }),
  ).toBeVisible();
  expect(settingBodies).toHaveLength(2);
  expect(settingBodies[1]).toBe(settingBodies[0]);
  await page.unroute(`**${base}/settings`);
  expect(await get(page, "/overrides")).toMatchObject({
    mode: "monitor",
    blocked: false,
    override: null,
  });
  expect(await stockQuantity()).toBe("12.000000");
});

test("cuenta todo el catálogo, conserva borradores y requiere medición nueva tras un movimiento", async ({
  page,
}) => {
  test.setTimeout(360_000);
  await login(page);
  const publicBodies: Promise<unknown>[] = [];
  const starts: string[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith(base))
      publicBodies.push(response.json().catch(() => null));
  });
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/entries/") &&
      request.postDataJSON()?.action === "start"
    )
      starts.push(request.url());
  });
  await page.goto("/operations/inventory-control");
  await expect(
    page.getByRole("heading", {
      name: "Control de Inventario Diario",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Iniciar control de apertura", exact: true })
    .click();
  await expect(page.locator("[data-count-entry]")).toHaveCount(
    fixture.itemCount,
    { timeout: 45_000 },
  );
  expect(
    await page
      .locator("input[aria-label^='Cantidad física de']")
      .evaluateAll((inputs) =>
        inputs.every((input) => (input as HTMLInputElement).value === ""),
      ),
  ).toBe(true);
  const index = await get<{ current: CountCaptureDTO; timeZone: string }>(
    page,
    "",
  );
  expect(index.timeZone).toBe("America/Montevideo");
  openingId = index.current.sessionId;
  const primary = index.current.entries.find(
    (row) => row.itemId === fixture.primaryItemId,
  )!;
  await page.locator("#count-search").fill("Vasos de prueba");
  const physical = page.getByRole("textbox", {
    name: /Cantidad física de Vasos de prueba/,
  });
  await physical.fill("1");
  await choose(page, `count-${primary.entryId}-unit`, /Paquete de seis vasos/);
  await page.locator(`#count-${primary.entryId}-remainder`).fill("4");
  await page
    .locator(`#count-${primary.entryId}-note`)
    .fill("Texto que se conserva al perder la conexión");
  let dropped = false;
  const retryBodies: string[] = [];
  await page.route(
    `**${base}/${openingId}/entries/${primary.entryId}`,
    async (route) => {
      if (route.request().postDataJSON()?.action !== "save")
        return route.continue();
      retryBodies.push(route.request().postData()!);
      if (!dropped) {
        const actual = await route.fetch();
        expect(actual.ok()).toBe(true);
        dropped = true;
        return route.abort("failed");
      }
      return route.continue();
    },
  );
  await expect(
    page.getByRole("button", { name: "Guardar borrador", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Guardar borrador", exact: true })
    .click();
  await expect(page.locator("#main-content").getByRole("alert")).toContainText(
    "No pudimos confirmar el guardado",
  );
  await expect(physical).toHaveValue("1");
  await expect(page.locator(`#count-${primary.entryId}-note`)).toHaveValue(
    "Texto que se conserva al perder la conexión",
  );
  await expect(
    page.getByText("Borrador guardado", { exact: true }),
  ).toHaveCount(0);
  const beforeRecovery = starts.length;
  await page
    .getByRole("button", { name: "Revalidar control", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Revalidar control", exact: true }),
  ).toHaveCount(0, { timeout: 30_000 });
  expect(retryBodies).toHaveLength(2);
  expect(retryBodies[1]).toBe(retryBodies[0]);
  expect(starts).toHaveLength(beforeRecovery);
  await page.unroute(`**${base}/${openingId}/entries/${primary.entryId}`);
  await page.reload();
  await expect(page.locator("[data-count-entry]")).toHaveCount(
    fixture.itemCount,
  );
  await expect(page.locator(`#count-${primary.entryId}-quantity`)).toHaveValue(
    "1",
  );
  await page.locator("#count-search").fill("Vasos de prueba");
  await expect(
    page.getByText(`1 de ${fixture.itemCount} insumos completos`, {
      exact: true,
    }),
  ).toBeVisible();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `.next-e2e/inventory-counts/real-capture-${viewport.width}-${viewport.height}.png`,
    });
    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    await page
      .getByRole("button", { name: "No quedan pendientes", exact: true })
      .focus();
    await expect(
      page.getByRole("button", { name: "No quedan pendientes", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: "Sí, hay pendientes", exact: true }),
    ).toBeFocused();
    await page.screenshot({
      path: `.next-e2e/inventory-counts/real-footer-${viewport.width}-${viewport.height}.png`,
    });
    const widths = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.viewport);
    const targets = await page
      .locator("#main-content button:visible")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().height),
      );
    expect(targets.every((height) => height >= 44)).toBe(true);
    await expect(
      page.getByRole("button", { name: "Enviar control", exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: `.next-e2e/inventory-counts/real-filtered-page-${viewport.width}-${viewport.height}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1024, height: 768 });
  await page
    .getByRole("button", { name: "Limpiar filtros", exact: true })
    .click();
  await fillVisible(page);
  await page
    .getByRole("button", { name: "No quedan pendientes", exact: true })
    .click();
  await save(page);
  await expect(
    page.getByRole("button", { name: "Enviar control", exact: true }),
  ).toBeEnabled();
  expect(await stockQuantity()).toBe("12.000000");
  await consumeOne(page);
  const stale = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/${openingId}/submit`) &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Enviar control", exact: true })
    .click();
  expect((await stale).status()).toBe(409);
  await expect(page.locator("#main-content").getByRole("alert")).toContainText(
    "Conservamos lo que escribiste",
  );
  const beforeRevalidation = starts.length;
  await page
    .getByRole("button", { name: "Revalidar control", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /Volver a medir Vasos de prueba/ }),
  ).toBeEnabled();
  expect(starts).toHaveLength(beforeRevalidation);
  await page.locator("#count-search").fill("Vasos de prueba");
  await page
    .getByRole("button", { name: /Volver a medir Vasos de prueba/ })
    .click();
  await expect(physical).toBeEditable();
  await physical.fill("1");
  await page.locator(`#count-${primary.entryId}-remainder`).fill("4");
  await save(page);
  await page
    .getByRole("button", { name: "Enviar control", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Control enviado", exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  firstConfirmation = await page
    .locator("section[aria-labelledby='count-sent-title']")
    .innerText();
  expect(await stockQuantity()).toBe("11.000000");
  for (const body of await Promise.all(publicBodies))
    expect(JSON.stringify(body)).not.toMatch(
      /"(?:expectedQuantity|bookQuantity|periodVariance|bookVariance|unitCost|tolerance|comparisons|reviewEvents|investigationState)"/,
    );
  await page
    .getByRole("tab", { name: "Mis declaraciones", exact: true })
    .click();
  await page
    .locator("section[aria-label='Mis declaraciones'] summary")
    .first()
    .click();
  await expect(
    page.getByText("Texto que se conserva al perder la conexión", {
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Solicitar corrección o recuento",
      exact: true,
    })
    .click();
  await choose(page, `correction-entry-${openingId}`, /Vasos de prueba/);
  await page
    .locator(`#correction-${openingId}`)
    .fill("Solicito revisar la transcripción contra mi planilla física");
  const correctionBodies: string[] = [];
  let correctionDropped = false;
  await page.route(`**${base}/${openingId}/corrections`, async (route) => {
    correctionBodies.push(route.request().postData()!);
    if (!correctionDropped) {
      expect((await route.fetch()).ok()).toBe(true);
      correctionDropped = true;
      return route.abort("failed");
    }
    return route.continue();
  });
  await page
    .getByRole("button", { name: "Enviar solicitud", exact: true })
    .click();
  await expect(page.locator("#main-content").getByRole("alert")).toContainText(
    "No pudimos confirmar la solicitud",
  );
  await page.getByRole("tab", { name: "Planilla de hoy", exact: true }).click();
  await page
    .getByRole("tab", { name: "Mis declaraciones", exact: true })
    .click();
  await expect(page.locator(`#correction-${openingId}`)).toHaveValue(
    "Solicito revisar la transcripción contra mi planilla física",
  );
  await page
    .getByRole("button", { name: "Confirmar solicitud anterior", exact: true })
    .click();
  await expect(
    page.getByText(
      "Solicitud registrada. La declaración original se conserva.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(correctionBodies).toHaveLength(2);
  expect(correctionBodies[1]).toBe(correctionBodies[0]);
  await page.unroute(`**${base}/${openingId}/corrections`);
  expect(await stockQuantity()).toBe("11.000000");
});

test("el dueño revisa, corrige, concilia lotes y solicita un recuento con alcance nuevo", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await login(page, "qa_count_admin");
  const originalCapture = await get<CountCaptureDTO>(page, `/${openingId}`);
  await page.goto(
    `/operations/inventory-control/reviews?branchId=${fixture.branchId}`,
  );
  await expect(page.locator("#review-item")).toBeVisible({ timeout: 30_000 });
  await choose(page, "review-item", "Vasos de prueba");
  await expect(page).toHaveURL(new RegExp(`itemId=${fixture.primaryItemId}`));
  await page.locator("#review-date-from").fill(originalCapture.openingDate);
  await expect(page).toHaveURL(
    new RegExp(`dateFrom=${originalCapture.openingDate}`),
  );
  await page.locator("#review-date-to").fill(originalCapture.openingDate);
  await expect(page).toHaveURL(
    new RegExp(`dateTo=${originalCapture.openingDate}`),
  );
  await page
    .getByRole("button", { name: "Revisar control", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`sessionId=${openingId}`));
  await expect(
    page.getByText("Diferencia con el libro", { exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page.getByText("QA · Encargada", { exact: false }).first(),
  ).toBeVisible();
  await panel(page, "Registrar revisión de esta medición");
  await page.locator("#owner-review-status").selectOption("unresolved");
  await page
    .locator("#owner-review-reason")
    .fill("INVESTIGACION_PRIVADA_COUNT_E2E: falta revisar el origen");
  await page
    .getByRole("button", {
      name: "Guardar revisión de la medición",
      exact: true,
    })
    .click();
  await expect(
    page.getByText(/Revisión registrada\. Las declaraciones/),
  ).toBeVisible();
  await panel(page, "Corregir una transcripción con evidencia");
  await page.locator("#amend-quantity").fill("9");
  await page.locator("#amend-reason").fill("Se transcribió un vaso de más");
  await page
    .locator("#amend-evidence")
    .fill("Planilla física de prueba firmada con nueve unidades");
  await page
    .getByRole("button", {
      name: "Registrar corrección de transcripción",
      exact: true,
    })
    .click();
  await expect(page.getByText(/Corrección agregada/)).toBeVisible();
  await page.locator("#owner-review-status").selectOption("disputed");
  await page
    .locator("#owner-review-reason")
    .fill("Medición en consulta mientras se verifica la planilla original");
  await page
    .getByRole("button", {
      name: "Guardar revisión de la medición",
      exact: true,
    })
    .click();
  await expect(
    page.locator("strong").filter({ hasText: "Medición cuestionada" }),
  ).toBeVisible();
  await page.locator("#owner-review-status").selectOption("reviewed");
  await page
    .locator("#owner-review-reason")
    .fill("Medición física validada contra planilla original");
  await page
    .getByRole("button", {
      name: "Guardar revisión de la medición",
      exact: true,
    })
    .click();
  await expect(
    page.getByText(/Revisión registrada\. Las declaraciones/),
  ).toBeVisible();
  await panel(page, "Conciliar existencias por lote");
  await page
    .getByRole("button", { name: "Consultar lotes actuales", exact: true })
    .click();
  await expect(page.locator("#lot-counted-1")).toBeVisible();
  await page.locator("#lot-counted-0").fill("2");
  await page.locator("#lot-counted-1").fill("7");
  await page
    .locator("#lot-origin-1")
    .fill("Identificación del excedente por revisar");
  await page
    .locator("#reconcile-reason")
    .fill("Conciliación explícita de la evidencia física");
  await page
    .getByRole("button", { name: "Confirmar conciliación", exact: true })
    .click();
  await expect(page.locator("#main-content").getByRole("alert")).toContainText(
    "no se pueden compensar aumentos",
  );
  await expect(page.locator("#lot-counted-0")).toHaveValue("2");
  await expect(page.locator("#lot-counted-1")).toHaveValue("7");
  expect(await stockQuantity()).toBe("11.000000");
  await page
    .getByRole("group", { name: /^Lote QA-A ·/ })
    .getByRole("textbox", { name: /^Cantidad física/ })
    .fill("3");
  await page
    .getByRole("group", { name: /^Lote QA-B ·/ })
    .getByRole("textbox", { name: /^Cantidad física/ })
    .fill("6");
  await page.locator("#lot-origin-1").fill("");
  await page
    .getByRole("button", { name: "Confirmar conciliación", exact: true })
    .click();
  await expect(
    page.getByText(/Conciliación registrada\. El ajuste/),
  ).toBeVisible();
  expect(await stockQuantity()).toBe("9.000000");
  await panel(page, "Comparaciones conservadas de este insumo");
  await expect(page.getByText(/Declarado: 10 un\./).first()).toBeVisible();
  await expect(page.getByText(/Declarado: 9 un\./).first()).toBeVisible();
  const client = testConnection();
  const newItem = randomUUID();
  try {
    await client.connect();
    await client.query(
      "insert into items (id,code,name,class,base_unit,purchasable,recipe_usable) values ($1,'QA-COUNT-NEW','Insumo nuevo del recuento','packaging','unit',true,false)",
      [newItem],
    );
  } finally {
    await client.end();
  }
  await page
    .getByRole("button", { name: "Actualizar evidencia", exact: true })
    .click();
  await panel(page, "Solicitar un recuento físico");
  await choose(page, "recount-entry", /Vasos de prueba/);
  await choose(page, "recount-additional", /Insumo nuevo del recuento/);
  await choose(page, "owner-recount-assignee", "QA · Encargada suplente");
  await page
    .locator("#owner-recount-reason")
    .fill("RECUENTO_PRIVADO: verificar dos alcances sin revelar el análisis");
  await page
    .getByRole("button", { name: "Solicitar recuento físico", exact: true })
    .click();
  await expect(
    page.getByText(/Recuento solicitado\. La planilla/),
  ).toBeVisible();
  const index = await get<{ pendingRecounts: CountCaptureDTO[] }>(page, "");
  const recount = index.pendingRecounts.find((row) =>
    row.entries.some((entry) => entry.itemId === newItem),
  )!;
  expect(recount.entries).toHaveLength(2);
  recountId = recount.sessionId;
  await page.goto(
    `/operations/inventory-control/reviews?sessionId=${recountId}`,
  );
  await panel(page, "Asignar el control pendiente");
  await choose(page, "count-assignee", "QA · Encargada");
  await page
    .locator("#assignment-reason")
    .fill("Cambio de responsable del recuento de prueba");
  await page
    .getByRole("button", { name: "Asignar control", exact: true })
    .click();
  await expect(page.getByText(/Responsable actualizado/)).toBeVisible();
});

test("la encargada completa el recuento asignado y el dueño documenta el momento físico", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await login(page);
  await consumeOne(page);
  await page.goto("/operations/inventory-control");
  await expect(page.locator("#count-session")).toBeVisible();
  await choose(page, "count-session", /^Recuento/);
  await expect(page.locator("[data-count-entry]")).toHaveCount(2);
  await fillVisible(page, "8");
  await page
    .getByRole("button", { name: "No quedan pendientes", exact: true })
    .click();
  await save(page);
  await page
    .getByRole("button", { name: "Enviar control", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Control enviado", exact: true }),
  ).toBeVisible();
  expect(
    await page
      .locator("section[aria-labelledby='count-sent-title']")
      .innerText(),
  ).toBe(firstConfirmation);
  expect(await page.locator("body").innerText()).not.toContain(
    "RECUENTO_PRIVADO",
  );
  expect(await stockQuantity()).toBe("8.000000");
  await login(page, "qa_count_admin");
  await page.goto(
    `/operations/inventory-control/reviews?sessionId=${recountId}`,
  );
  await expect(page.locator("#owner-observation")).toBeVisible({
    timeout: 30_000,
  });
  await choose(page, "owner-observation", /Vasos de prueba/);
  await panel(page, "Documentar el momento físico de movimientos");
  await choose(page, "timing-movement", /Consumo interno/);
  await page.locator("#timing-assignment").selectOption("physical_interval");
  await page
    .locator("#timing-reason")
    .fill("Consumo físico ocurrido entre ambas mediciones");
  await page
    .locator("#timing-evidence")
    .fill(
      "Registro ficticio firmado que ubica la salida después del primer conteo",
    );
  await page
    .getByRole("button", {
      name: "Guardar clasificación documentada",
      exact: true,
    })
    .click();
  await expect(
    page.getByText(/Momento físico documentado\. La evidencia/),
  ).toBeVisible();
  await panel(page, "Registrar revisión de esta medición");
  await page.locator("#owner-review-status").selectOption("resolved");
  await page
    .locator("#owner-review-reason")
    .fill("Investigación de prueba concluida conservando el ajuste anterior");
  await page
    .getByRole("button", {
      name: "Guardar revisión de la medición",
      exact: true,
    })
    .click();
  await expect(
    page.getByText(/Revisión registrada\. Las declaraciones/),
  ).toBeVisible();
  await panel(page, "Conciliar existencias por lote");
  await page
    .getByRole("button", { name: "Consultar lotes actuales", exact: true })
    .click();
  await expect(
    page.getByText(/La cantidad coincide con el libro\. Registrá la revisión/),
  ).toBeVisible();
  expect(await stockQuantity()).toBe("8.000000");
  await panel(page, "Corregir una transcripción con evidencia");
  await page.locator("#amend-quantity").fill("10");
  await page
    .locator("#amend-reason")
    .fill(
      "Se documentan dos vasos identificados fuera de los lotes existentes",
    );
  await page
    .locator("#amend-evidence")
    .fill(
      "Planilla ficticia con diez vasos y origen del excedente identificado",
    );
  await page
    .getByRole("button", {
      name: "Registrar corrección de transcripción",
      exact: true,
    })
    .click();
  await expect(page.getByText(/Corrección agregada/)).toBeVisible();
  await panel(page, "Conciliar existencias por lote");
  await page
    .getByRole("button", { name: "Consultar lotes actuales", exact: true })
    .click();
  await page
    .getByRole("group", { name: /^Lote QA-A ·/ })
    .getByRole("textbox", { name: /^Cantidad física/ })
    .fill("2");
  await page
    .getByRole("group", { name: /^Lote QA-B ·/ })
    .getByRole("textbox", { name: /^Cantidad física/ })
    .fill("6");
  await page
    .getByRole("button", {
      name: "Agregar un lote nuevo de excedente",
      exact: true,
    })
    .click();
  await page.locator("#excess-quantity").fill("2");
  await page
    .locator("#excess-receivedOn")
    .fill((await get<CountCaptureDTO>(page, `/${recountId}`)).openingDate);
  await page.locator("#excess-lotCode").fill("QA-EXCESO");
  await page
    .locator("#excess-origin")
    .fill("Excedente ficticio identificado y documentado, costo desconocido");
  await expect(page.locator("#excess-unitCost")).toHaveValue("");
  await page
    .locator("#reconcile-reason")
    .fill("Registrar el excedente identificado sin inventar un costo");
  await page
    .getByRole("button", { name: "Confirmar conciliación", exact: true })
    .click();
  await expect(
    page.getByText(/Conciliación registrada\. El ajuste/),
  ).toBeVisible();
  expect(await stockQuantity()).toBe("10.000000");
  const client = testConnection();
  try {
    await client.connect();
    const result = await client.query(
      "select b.quantity,m.value from inventory_lots l join lot_location_balances b on b.lot_id=l.id join stock_movements m on m.lot_id=l.id and m.branch_id=b.branch_id where l.item_id=$1 and b.branch_id=$2 and l.lot_code='QA-EXCESO' and m.action='count'",
      [fixture.primaryItemId, fixture.branchId],
    );
    expect(result.rows).toEqual([{ quantity: "2.000000", value: null }]);
  } finally {
    await client.end();
  }
});
