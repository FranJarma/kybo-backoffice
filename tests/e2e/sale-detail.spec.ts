import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import type { SaleDetail } from "../../src/modules/sales/types";
const require = createRequire(import.meta.url);
const saleId = "22222222-2222-4222-8222-222222222222",
  orderId = "33333333-3333-4333-8333-333333333333";
const bundle = ".next-e2e/sale-detail-fixture.js";
let css = "";
test.beforeAll(async () => {
  await createRequire(require.resolve("tsx"))("esbuild").build({
    entryPoints: ["tests/helpers/sale-detail-ui.tsx"],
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
    ]).process(await readFile("src/app/globals.css", "utf8"), {
      from: "src/app/globals.css",
    })
  ).css;
});
function sale(): SaleDetail {
  return {
    id: saleId,
    number: 42,
    revision: 1,
    origin: "counter",
    channel: "counter",
    fulfillment: "takeaway",
    status: "closed",
    tableId: null,
    tableName: null,
    customerId: null,
    customerName: "Martina",
    externalId: null,
    totalAmount: "100.00",
    paidAmount: "100.00",
    balanceDue: "0.00",
    localCollected: "100.00",
    platformCollected: "0.00",
    orderCount: 1,
    businessDate: "2026-10-26",
    createdAt: "2026-10-26T15:00:00Z",
    closedAt: "2026-10-26T15:00:00Z",
    notes: "Sin azúcar",
    cancelReason: null,
    orders: [
      {
        id: orderId,
        sequence: 1,
        locatorNumber: 3,
        totalAmount: "100.00",
        notes: null,
        createdAt: "2026-10-26T15:00:00Z",
        lines: [
          {
            id: "44444444-4444-4444-8444-444444444444",
            productId: "product",
            name: "Café de prueba",
            quantity: 1,
            compositionStatus: "known",
            modifiers: [],
            listPrice: "100.00",
            unitPrice: "100.00",
            lineTotal: "100.00",
            priceReason: null,
            notes: null,
            recipeVersionId: null,
            lineKind: "individual",
            vatRate: "0",
            netTotal: "100.00",
            vatTotal: "0.00",
          },
        ],
      },
    ],
    payments: [
      {
        id: "payment",
        kind: "collection",
        collector: "local",
        methodName: "Efectivo",
        amount: "100.00",
        reference: null,
        originalPaymentId: null,
        createdAt: "2026-10-26T15:00:00Z",
        actorId: "modal-fixture",
        commissionPercent: "0",
        commissionAmount: "0.00",
        settlementNet: "100.00",
      },
    ],
  };
}
async function setup(page: Page, current = sale()) {
  // Every document and API response is synthetic. Abort all other traffic.
  await page.route("**/*", (route) => route.abort());
  await page.route("**/__sale-detail**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body></body></html>`,
    }),
  );
  await page.route("**/api/**", (r) => {
    const url = new URL(r.request().url()),
      path = url.pathname;
    let json: unknown = { rows: [], total: 0, offset: 0, categories: [] };
    if (path === "/api/pickup")
      json = {
        count: 16,
        publicPath: "/pickup/test",
        occupied: [
          {
            id: "55555555-5555-4555-8555-555555555555",
            number: 3,
            orderId,
            saleId,
            label: "42.1",
            cancelled: false,
          },
        ],
      };
    else if (path.startsWith("/api/pickup/orders/"))
      json = [
        {
          id: "55555555-5555-4555-8555-555555555555",
          number: 3,
          assignedBy: "Operador",
          assignedAt: current.createdAt,
          returnedBy: null,
          returnedAt: null,
        },
      ];
    else if (
      path === "/api/sales/lookup" &&
      url.searchParams.get("kind") === "products"
    )
      json = {
        rows: [
          {
            id: "product",
            name: "Kybo Tea",
            price: "100.00",
            configured: true,
          },
        ],
        total: 1,
        categories: [],
      };
    else if (
      path === "/api/sales/lookup" &&
      url.searchParams.get("kind") === "payment-methods"
    )
      json = {
        rows: [{ id: "cash", name: "Efectivo", kind: "cash" }],
        total: 1,
      };
    else if (path.includes("/configuration"))
      json = {
        model: "direct",
        basePrice: "100.00",
        pricingRevision: 1,
        fulfillmentVersionId: "version",
      };
    else if (path === `/api/sales/${saleId}`) json = current;
    else if (path === "/api/printing")
      json = { ready: true, jobs: [], stations: [] };
    else if (path === "/api/sales")
      json = { rows: [current], total: 1, offset: 0 };
    else if (path === "/api/fulfillment/state")
      json = {
        rows: [
          {
            lineId: current.orders[0].lines[0].id,
            name: "Café de prueba",
            orderId,
            returnLots: [],
            progress: {
              mode: "direct",
              ordered: 1,
              completed: 0,
              delivered: 1,
              cancelled: 0,
            },
            task: null,
          },
        ],
        cancelled: false,
        resolution: null,
      };
    else if (path === "/api/inventory/replenishment")
      json = {
        alerts: [],
        policies: [],
        locations: [],
        items: [],
        asOf: current.createdAt,
      };
    return r.fulfill({ json });
  });
}
async function mount(page: Page, account = false) {
  await page.goto(`/__sale-detail${account ? `?account=${saleId}` : ""}`);
  await page.addScriptTag({ path: bundle });
  if (!account)
    await page
      .getByRole("button", { name: "Ver productos de Sin categoría" })
      .click();
}

async function openHistorySale(page: Page) {
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  await page.getByRole("button").filter({ hasText: "#42 ·" }).click();
  return page.getByRole("dialog", { name: "Venta #42", exact: true });
}

test("opening from the locator list preserves the catalogue query and current draft", async ({
  page,
}) => {
  await setup(page);
  await mount(page);
  await page
    .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Buscar productos", exact: true })
    .fill("Kybo");
  await page.getByRole("button", { name: "Herramientas", exact: true }).click();
  await page
    .getByRole("button", { name: "Localizadores", exact: true })
    .click();
  await page.getByRole("link", { name: "Ver venta", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Venta #42", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Buscar productos", exact: true }),
  ).toHaveValue("Kybo");
  await expect(
    page.locator("[data-pos-order]").getByText("Kybo Tea", { exact: true }),
  ).toBeVisible();
});

test("late reads cannot reopen a closed modal or replace the next sale", async ({
  page,
}) => {
  const first = sale(),
    second = {
      ...sale(),
      id: "66666666-6666-4666-8666-666666666666",
      number: 43,
    };
  await setup(page);
  await page.route("**/api/sales?**", (r) =>
    r.fulfill({ json: { rows: [first, second], total: 2, offset: 0 } }),
  );
  const gate = Promise.withResolvers<void>();
  await page.route(`**/api/sales/${saleId}`, async (r) => {
    await gate.promise;
    return r.fulfill({ json: first });
  });
  await page.route(`**/api/sales/${second.id}`, (r) =>
    r.fulfill({ json: second }),
  );
  await mount(page);
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  await page.getByRole("button").filter({ hasText: "#42 ·" }).click();
  await expect(
    page.getByText("Cargando venta…", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await page.getByRole("button").filter({ hasText: "#43 ·" }).click();
  await expect(
    page.getByRole("dialog", { name: "Venta #43", exact: true }),
  ).toBeVisible();
  gate.resolve();
  await expect(
    page.getByRole("dialog", { name: "Venta #43", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Venta #42", exact: true }),
  ).toHaveCount(0);
});

test("failed reads can be retried inside the same modal", async ({ page }) => {
  await setup(page);
  let failed = true;
  await page.route(`**/api/sales/${saleId}`, (r) =>
    r.fulfill(
      failed
        ? { status: 503, json: { error: "No se pudo consultar esta venta." } }
        : { json: sale() },
    ),
  );
  await mount(page);
  await openHistorySale(page);
  await expect(
    page.getByText("No se pudo consultar esta venta.", { exact: true }),
  ).toBeVisible();
  failed = false;
  await page
    .getByRole("button", { name: "Volver a consultar", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Venta #42", exact: true }),
  ).toBeVisible();
});

test("collecting an existing sale preserves the other customer's draft", async ({
  page,
}) => {
  const current = sale();
  Object.assign(current, {
    status: "open",
    paidAmount: "0.00",
    balanceDue: "100.00",
    localCollected: "0.00",
    payments: [],
  });
  await setup(page, current);
  const payments: unknown[] = [];
  await page.route(`**/api/sales/${saleId}/payments`, (r) => {
    payments.push(r.request().postDataJSON());
    Object.assign(current, {
      revision: 2,
      status: "closed",
      paidAmount: "100.00",
      balanceDue: "0.00",
      localCollected: "100.00",
      payments: sale().payments,
    });
    return r.fulfill({ json: current });
  });
  await mount(page);
  await page
    .getByRole("button", { name: "Agregar cliente", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Cliente", exact: true })
    .fill("Marina nueva");
  await page
    .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
    .click();
  await openHistorySale(page);
  await page
    .getByRole("button", { name: "Registrar cobro", exact: true })
    .click();
  await page.getByRole("button", { name: "Efectivo", exact: true }).click();
  await page
    .getByRole("button", { name: "Importe exacto", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirmar cobro", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "Venta #42", exact: true })
      .getByText("Cobrada", { exact: true }),
  ).toBeVisible();
  expect(payments).toHaveLength(1);
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Nueva venta", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", {
      name: "Cliente: Marina nueva. Editar cliente",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.locator("[data-pos-order]").getByText("Kybo Tea", { exact: true }),
  ).toBeVisible();
});

test("adding to a table account restores the earlier draft after saving", async ({
  page,
}) => {
  const current = sale();
  Object.assign(current, {
    origin: "table",
    status: "open",
    tableId: "table",
    tableName: "Mesa 3",
    paidAmount: "0.00",
    balanceDue: "100.00",
    localCollected: "0.00",
    payments: [],
  });
  await setup(page, current);
  const orders: Record<string, unknown>[] = [];
  await page.route(`**/api/sales/${saleId}/orders`, (r) => {
    orders.push(r.request().postDataJSON());
    current.revision++;
    return r.fulfill({ json: current });
  });
  await mount(page);
  await page
    .getByRole("button", { name: "Agregar cliente", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Cliente", exact: true })
    .fill("Marina nueva");
  await page
    .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
    .click();
  await openHistorySale(page);
  await page
    .getByRole("button", { name: "Agregar pedido", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Ver productos de Sin categoría" })
    .click();
  await page
    .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Guardar pedido", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Venta #42", exact: true }),
  ).toBeVisible();
  expect(orders).toHaveLength(1);
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Nueva venta", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", {
      name: "Cliente: Marina nueva. Editar cliente",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.locator("[data-pos-order]").getByText("Kybo Tea", { exact: true }),
  ).toBeVisible();
});

test("a pending delivery prevents dismissal and refreshes the confirmed locator", async ({
  page,
}) => {
  const current = sale();
  await setup(page, current);
  let delivered = 0;
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/fulfillment/state?**", (r) =>
    r.fulfill({
      json: {
        rows: [
          {
            lineId: current.orders[0].lines[0].id,
            name: "Café de prueba",
            orderId,
            returnLots: [],
            progress: {
              mode: "direct",
              ordered: 1,
              completed: 0,
              delivered,
              cancelled: 0,
            },
            task: null,
          },
        ],
        cancelled: false,
        resolution: null,
      },
    }),
  );
  await page.route("**/api/fulfillment/deliver", async (r) => {
    await gate.promise;
    delivered = 1;
    current.orders[0].locatorNumber = null;
    return r.fulfill({ json: { delivered: true } });
  });
  await mount(page, true);
  const modal = page.getByRole("dialog", { name: "Venta #42", exact: true });
  await modal.getByRole("button", { name: "Entregar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cerrar detalle de venta", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(modal).toBeVisible();
  await page.evaluate(() =>
    history.pushState(null, "", "?selectedTab=history"),
  );
  await expect(modal).toBeVisible();
  await page.goBack();
  gate.resolve();
  await expect(modal.getByText("Entregado", { exact: true })).toBeVisible();
  await expect(
    modal.getByRole("heading", { name: "Pedido 42.1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cerrar detalle de venta", exact: true }),
  ).toBeEnabled();
});

for (const width of [600, 768, 1024, 1440])
  test(`sale modal keeps actions visible and scrolls its body at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const current = sale();
    current.orders[0].lines = Array.from({ length: 12 }, (_, i) => ({
      ...current.orders[0].lines[0],
      id: `line-${i}`,
      name: ["Kybo Tea", "Taro Iced Latte", "Waffle de chipá"][i % 3],
    }));
    current.totalAmount =
      current.paidAmount =
      current.localCollected =
      current.orders[0].totalAmount =
        "1200.00";
    current.payments[0].amount = current.payments[0].settlementNet = "1200.00";
    await setup(page, current);
    await mount(page, true);
    const modal = page.getByRole("dialog", { name: "Venta #42", exact: true });
    await expect(modal).toBeVisible();
    const rect = await modal.boundingBox();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(width);
    expect(rect!.y + rect!.height).toBeLessThanOrEqual(901);
    const body = page.locator("[data-sale-detail-body]");
    await body.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const close = modal.getByRole("button", {
      name: "Cerrar detalle de venta",
      exact: true,
    });
    await expect(close).toBeInViewport();
    expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(
      modal.getByRole("button", { name: "Cerrar", exact: true }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await body.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.screenshot({
      path: `.next-e2e/sale-modal-${width}.png`,
      fullPage: true,
    });
  });
test("history opens a sale in a modal and restores filters and focus on close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  await mount(page);
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  const query = page.getByRole("textbox", { name: "Buscar venta" });
  await query.fill("Martina");
  await page.getByLabel(/^Estado/).selectOption("closed");
  const row = page.getByRole("button").filter({ hasText: "#42 ·" });
  await row.click();
  const modal = page.getByRole("dialog", { name: "Venta #42", exact: true });
  await expect(modal).toBeVisible();
  await expect(modal.getByText("Café de prueba", { exact: true })).toHaveCount(
    1,
  );
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(query).toHaveValue("Martina");
  await expect(page.getByLabel(/^Estado/)).toHaveValue("closed");
  await expect(row).toBeFocused();
  expect(new URL(page.url()).searchParams.has("account")).toBe(false);
});
test("consulting a sale preserves a draft, its customer and manual locator", async ({
  page,
}) => {
  await setup(page);
  await mount(page);
  await page
    .getByRole("button", { name: "Agregar cliente", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Cliente", exact: true })
    .fill("Marina nueva");
  await page
    .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Buscar productos", exact: true })
    .fill("Kybo");
  await page
    .getByRole("button", {
      name: "Localizador 1 · Automático · Cambiar",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Localizador 7", exact: true })
    .click();
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  await page.getByRole("button").filter({ hasText: "#42 ·" }).click();
  await expect(page.getByRole("dialog", { name: "Venta #42" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Historial", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.goForward();
  await expect(page.getByRole("dialog", { name: "Venta #42" })).toBeVisible();
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Nueva venta", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", {
      name: "Cliente: Marina nueva. Editar cliente",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Localizador 7 · Cambiar", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator("[data-pos-order]").getByText("Kybo Tea", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Buscar productos", exact: true }),
  ).toHaveValue("Kybo");
});
test("a direct sale link opens the same dismissible modal over the POS", async ({
  page,
}) => {
  await setup(page);
  await mount(page, true);
  const modal = page.getByRole("dialog", { name: "Venta #42", exact: true });
  await expect(modal).toBeVisible();
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await expect(modal).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Ver productos de Sin categoría",
      exact: true,
    }),
  ).toBeVisible();
});

test("closing the modal preserves the history scroll position", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const current = sale();
  const rows = [
    ...Array.from({ length: 22 }, (_, i) => ({
      ...current,
      id: `history-${i}`,
      number: 100 + i,
    })),
    current,
  ];
  await setup(page);
  await page.route("**/api/sales?**", (r) =>
    r.fulfill({ json: { rows, total: rows.length, offset: 0 } }),
  );
  await mount(page);
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  const row = page.getByRole("button").filter({ hasText: "#42 ·" });
  await row.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(500);
  await row.click();
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await expect(row).toBeFocused();
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => scrollY)) - before))
    .toBeLessThan(2);
});

test("an uncertain delivery stays in the modal and retries the same operation", async ({
  page,
}) => {
  const current = sale();
  await setup(page, current);
  let delivered = 0;
  const requests: unknown[] = [];
  await page.route("**/api/fulfillment/state?**", (r) =>
    r.fulfill({
      json: {
        rows: [
          {
            lineId: current.orders[0].lines[0].id,
            name: "Café de prueba",
            orderId,
            returnLots: [],
            progress: {
              mode: "direct",
              ordered: 1,
              completed: 0,
              delivered,
              cancelled: 0,
            },
            task: null,
          },
        ],
        cancelled: false,
        resolution: null,
      },
    }),
  );
  await page.route("**/api/fulfillment/deliver", (r) => {
    requests.push(r.request().postDataJSON());
    if (requests.length === 1) return r.abort();
    delivered = 1;
    return r.fulfill({ json: { delivered: true } });
  });
  await mount(page, true);
  await page.getByRole("button", { name: "Entregar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cerrar detalle de venta", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Reintentar mismo envío", exact: true })
    .click();
  await expect(page.getByText("Entregado", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  await expect(
    page.getByRole("button", { name: "Cerrar detalle de venta", exact: true }),
  ).toBeEnabled();
});

test("a pending locator return cannot be dismissed by opening its sale", async ({
  page,
}) => {
  await setup(page);
  await mount(page);
  const gate = Promise.withResolvers<void>();
  await page.route(`**/api/pickup/orders/${orderId}`, async (r) => {
    await gate.promise;
    return r.fulfill({
      json: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          number: 3,
          assignedBy: "Operador",
          assignedAt: sale().createdAt,
          returnedBy: "Operador",
          returnedAt: "2026-10-26T16:00:00Z",
        },
      ],
    });
  });
  await page.getByRole("button", { name: "Herramientas", exact: true }).click();
  await page
    .getByRole("button", { name: "Localizadores", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Devolver localizador 3", exact: true })
    .click();
  const link = page.getByRole("link", { name: "Ver venta", exact: true });
  await expect(link).toHaveAttribute("aria-disabled", "true");
  await link.click({ force: true });
  await expect(
    page.getByRole("dialog", { name: "Localizadores", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Venta #42", exact: true }),
  ).toHaveCount(0);
  gate.resolve();
  await expect(link).not.toHaveAttribute("aria-disabled", "true");
});

test("route changes replace stale details, clear errors and close when account is removed", async ({
  page,
}) => {
  const otherId = "77777777-7777-4777-8777-777777777777";
  await setup(page);
  const gate = Promise.withResolvers<void>();
  await page.route(`**/api/sales/${otherId}`, async (r) => {
    await gate.promise;
    return r.fulfill({
      status: 503,
      json: { error: "Otra venta no disponible." },
    });
  });
  await mount(page, true);
  await expect(
    page.getByRole("dialog", { name: "Venta #42", exact: true }),
  ).toBeVisible();
  await page.evaluate(
    (id) => history.pushState(null, "", "?account=" + id),
    otherId,
  );
  await expect(
    page.getByText("Cargando venta…", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Anular venta", exact: true }),
  ).toHaveCount(0);
  gate.resolve();
  await expect(
    page.getByText("Otra venta no disponible.", { exact: true }),
  ).toBeVisible();
  await page.evaluate(
    (id) => history.pushState(null, "", "?account=" + id),
    saleId,
  );
  await expect(
    page.getByRole("dialog", { name: "Venta #42", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Otra venta no disponible.", { exact: true }),
  ).toHaveCount(0);
  await page.evaluate(() => history.pushState(null, "", location.pathname));
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("cancellation keeps its confirmation and does not discard the background draft", async ({
  page,
}) => {
  const current = sale();
  await setup(page, current);
  const requests: Record<string, unknown>[] = [];
  await page.route(`**/api/sales/${saleId}/cancel`, (r) => {
    requests.push(r.request().postDataJSON());
    current.status = "cancelled";
    current.revision++;
    current.cancelReason = "Pedido duplicado";
    return r.fulfill({ json: current });
  });
  await mount(page);
  await page
    .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
    .click();
  await openHistorySale(page);
  await page.getByRole("button", { name: "Anular venta", exact: true }).click();
  const confirmation = page.getByRole("button", {
    name: "Confirmar anulación",
    exact: true,
  });
  await expect(confirmation).toBeDisabled();
  await page.getByLabel(/^Motivo de anulación/).fill("Pedido duplicado");
  await expect(confirmation).toBeDisabled();
  await page.getByRole("checkbox").check();
  await confirmation.click();
  await expect(
    page
      .getByRole("dialog", { name: "Venta #42", exact: true })
      .getByText("Anulada", { exact: true }),
  ).toBeVisible();
  expect(requests[0]).toMatchObject({
    refundConfirmed: true,
    reason: "Pedido duplicado",
    revision: 1,
  });
  await page
    .getByRole("button", { name: "Cerrar detalle de venta", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Nueva venta", exact: true })
    .first()
    .click();
  await expect(
    page.locator("[data-pos-order]").getByText("Kybo Tea", { exact: true }),
  ).toBeVisible();
});

for (const width of [390, 768]) {
  test(`history links restore commercial dates, filters and paging at ${width}px`, async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 900 });
    const requests: URL[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/sales") requests.push(url);
    });
    await page.goto(
      "/__sale-detail?selectedTab=history&dateFrom=2026-10-01&dateTo=2026-10-31&status=closed&origin=counter&q=Martina&offset=30&keep=yes#details",
    );
    await page.addScriptTag({ path: bundle });
    const from = page.getByLabel(/^Desde/),
      to = page.getByLabel(/^Hasta/);
    await expect(from).toHaveValue("2026-10-01");
    await expect(to).toHaveValue("2026-10-31");
    await expect(
      page.getByRole("textbox", { name: "Buscar venta" }),
    ).toHaveValue("Martina");
    await expect(
      page.getByLabel(/^Origen/).filter({ visible: true }),
    ).toHaveValue("counter");
    await expect
      .poll(() => requests.at(-1)?.searchParams.get("offset"))
      .toBe("30");
    for (const field of [from, to]) {
      const box = await field.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    const initial = page.url();
    await from.fill("");
    await expect(page.getByText(/Completá ambas fechas/)).toBeVisible();
    await to.fill("2026-10-29");
    expect(page.url()).toBe(initial);
    await from.fill("2026-10-05");
    await expect
      .poll(() => requests.at(-1)?.searchParams.get("dateFrom"))
      .toBe("2026-10-05");
    const filtered = page.url();
    expect(new URL(filtered).searchParams.has("offset")).toBe(false);
    expect(new URL(filtered).searchParams.get("keep")).toBe("yes");
    expect(new URL(filtered).hash).toBe("#details");
    await page.goBack();
    await expect(from).toHaveValue("2026-10-01");
    await page.goForward();
    await expect(to).toHaveValue("2026-10-29");
    await page.reload();
    await page.addScriptTag({ path: bundle });
    await expect(from).toHaveValue("2026-10-05");
    await page.getByRole("button", { name: "Todas las fechas" }).click();
    await expect
      .poll(() => requests.at(-1)?.searchParams.get("dateRange"))
      .toBe("all");
    await page.goBack();
    await expect(to).toHaveValue("2026-10-29");
    expect(page.url()).toBe(filtered);
  });
}

test("defaults to the branch day near UTC midnight and does not fetch a malformed range", async ({
  page,
}) => {
  await setup(page);
  await page.clock.setFixedTime(new Date("2026-11-30T05:00:00Z"));
  const reads: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/sales") reads.push(url);
  });
  await page.goto(
    "/__sale-detail?selectedTab=history&dateFrom=2026-11-30&dateTo=2026-11-10",
  );
  await page.addScriptTag({ path: bundle });
  await expect(
    page.getByText(
      "La fecha desde debe ser anterior o igual a la fecha hasta.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(reads).toHaveLength(0);
  await page.evaluate(() =>
    history.pushState(null, "", "?selectedTab=history"),
  );
  await expect(page.getByLabel(/^Desde/)).toHaveValue("2026-11-29");
  await expect
    .poll(() => reads.at(-1)?.searchParams.get("dateTo"))
    .toBe("2026-11-29");
});
test("table links and Back restore the table context without a write", async ({
  page,
}) => {
  await setup(page);
  let writes = 0;
  page.on("request", (req) => {
    if (req.method() !== "GET") writes++;
  });
  await page.route("**/api/sales/tables", (route) =>
    route.fulfill({
      json: [
        { id: "one", name: "Patio 1" },
        { id: "two", name: "Patio 2" },
      ],
    }),
  );
  await page.goto("/__sale-detail?table=one&keep=yes");
  await page.addScriptTag({ path: bundle });
  const table = page
    .getByLabel(/^Mesa/)
    .filter({ visible: true })
    .and(page.getByRole("combobox"));
  await expect(table).toHaveValue("one");
  await table.selectOption("two");
  expect(new URL(page.url()).searchParams.get("table")).toBe("two");
  await page.goBack();
  await expect(table).toHaveValue("one");
  expect(writes).toBe(0);
});

test("search replaces the current entry, resets paging and ignores a late list response", async ({
  page,
}) => {
  await setup(page);
  const initial = sale();
  const delayed = Promise.withResolvers<void>();
  await page.route("**/api/sales?**", async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    if (q === "slow") await delayed.promise;
    return route.fulfill({
      json: {
        rows: [{ ...initial, number: q === "fast" ? 44 : 42 }],
        total: 80,
        offset: 0,
      },
    });
  });
  await page.goto(
    "/__sale-detail?selectedTab=history&offset=30&keep=yes#sales",
  );
  await page.addScriptTag({ path: bundle });
  await expect(
    page.getByRole("button").filter({ hasText: "#42 ·" }),
  ).toBeVisible();
  const historyLength = await page.evaluate(() => history.length);
  const read = page.waitForRequest(
    (r) => new URL(r.url()).searchParams.get("q") === "slow",
  );
  const search = page.getByRole("textbox", { name: "Buscar venta" });
  await search.fill("slow");
  await read;
  expect(new URL(page.url()).searchParams.has("offset")).toBe(false);
  await expect(
    page.getByRole("button").filter({ hasText: "#42 ·" }),
  ).toHaveCount(0);
  await search.fill("fast");
  await expect(
    page.getByRole("button").filter({ hasText: "#44 ·" }),
  ).toBeVisible();
  const late = page.waitForResponse(
    (r) => new URL(r.url()).searchParams.get("q") === "slow",
  );
  delayed.resolve();
  await late;
  await expect(
    page.getByRole("button").filter({ hasText: "#44 ·" }),
  ).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  await page.getByRole("button", { name: "Ventas siguientes" }).click();
  expect(new URL(page.url()).searchParams.get("offset")).toBe("30");
  await page.getByLabel(/^Estado/).selectOption("cancelled");
  expect(new URL(page.url()).searchParams.has("offset")).toBe(false);
  expect(new URL(page.url()).searchParams.get("q")).toBe("fast");
  expect(new URL(page.url()).hash).toBe("#sales");
});

test("a counter checkout keeps history filters and returns to the next customer", async ({
  page,
}) => {
  await setup(page);
  const writes: string[] = [];
  await page.route("**/api/sales", (route) => {
    writes.push(route.request().method());
    return route.fulfill({ json: sale() });
  });
  await page.goto(
    "/__sale-detail?dateRange=all&status=closed&keep=yes#register",
  );
  await page.addScriptTag({ path: bundle });
  await page
    .getByRole("button", { name: "Ver productos de Sin categoría" })
    .click();
  await page
    .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Continuar al cobro", exact: true })
    .click();
  await page.getByRole("button", { name: "Efectivo", exact: true }).click();
  await page
    .getByRole("button", { name: "Importe exacto", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirmar cobro", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Confirmación de venta" }),
  ).toContainText("Venta cobrada", { timeout: 12000 });
  await expect(page.getByTestId("cart-line")).toHaveCount(0);
  expect(new URL(page.url()).search).toBe(
    "?dateRange=all&status=closed&keep=yes",
  );
  expect(new URL(page.url()).hash).toBe("#register");
  await page.getByRole("button", { name: "Historial", exact: true }).click();
  await expect(page.getByLabel(/^Estado/)).toHaveValue("closed");
  expect(writes).toEqual(["POST"]);
});

test.describe("draft navigation", () => {
  const tableSelect = (page: Page) =>
    page.getByRole("combobox", { name: /^Mesa/ });
  const button = (page: Page, name: string) =>
    page.getByRole("button", { name, exact: true });
  async function mockTables(page: Page) {
    await page.route("**/api/sales/tables", (r) =>
      r.fulfill({
        json: [
          { id: "one", name: "Mesa 1" },
          { id: "two", name: "Mesa 2" },
        ],
      }),
    );
  }
  test("Back cannot move a populated table order to another table or to the counter", async ({
    page,
  }) => {
    await setup(page);
    await mockTables(page);
    const writes: Record<string, unknown>[] = [];
    await page.route("**/api/sales", (r) => {
      writes.push(r.request().postDataJSON());
      return r.fulfill({ json: sale() });
    });
    await mount(page);
    await page
      .getByRole("combobox", { name: "Lugar de consumo" })
      .selectOption("table");
    await tableSelect(page).selectOption("one");
    await tableSelect(page).selectOption("two");
    await button(page, "Agregar Kybo Tea").click();
    await page.goBack();
    await expect(tableSelect(page)).toHaveValue("two");
    await page.goBack();
    await expect(
      page.getByRole("combobox", { name: "Lugar de consumo" }),
    ).toHaveValue("table");
    await button(page, "Abrir cuenta").click();
    await expect.poll(() => writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      origin: "table",
      tableId: "two",
      fulfillment: "dine_in",
    });
  });
  test("optional counter seating cannot turn into a table account on reload", async ({
    page,
  }) => {
    await setup(page);
    await mockTables(page);
    await mount(page);
    await page
      .getByRole("combobox", { name: "Forma de consumo" })
      .selectOption("dine_in");
    await tableSelect(page).selectOption("one");
    await expect(tableSelect(page)).toHaveValue("one");
    await page.reload();
    await page.addScriptTag({ path: bundle });
    await expect(
      page.getByRole("combobox", { name: "Lugar de consumo" }),
    ).toHaveValue("counter");
    await expect(button(page, "Continuar al cobro")).toBeVisible();
  });
  test("Back restores a table account when the counter seat has the same ID", async ({
    page,
  }) => {
    await setup(page);
    await mockTables(page);
    await page.goto("/__sale-detail?table=one");
    await page.addScriptTag({ path: bundle });
    const origin = page.getByRole("combobox", { name: "Lugar de consumo" });
    const fulfillment = page.getByRole("combobox", {
      name: "Forma de consumo",
    });
    await expect(tableSelect(page)).toHaveValue("one");
    await origin.selectOption("counter");
    await fulfillment.selectOption("dine_in");
    await tableSelect(page).selectOption("one");
    await expect(button(page, "Continuar al cobro")).toBeVisible();
    await page.goBack();
    expect(new URL(page.url()).searchParams.get("table")).toBe("one");
    await expect(origin).toHaveValue("table");
    await expect(fulfillment).toHaveValue("dine_in");
    await expect(tableSelect(page)).toHaveValue("one");
    await expect(button(page, "Abrir cuenta")).toBeVisible();
    // Intentionally leaving the account also clears its URL, keeping the newly chosen origin.
    await origin.selectOption("delivery");
    await expect(origin).toHaveValue("delivery");
    await expect(fulfillment).toHaveValue("delivery");
    expect(new URL(page.url()).searchParams.has("table")).toBe(false);
  });
  test("Back keeps split amounts and reference until the cashier dismisses payment", async ({
    page,
  }) => {
    const current = sale();
    Object.assign(current, {
      status: "open",
      paidAmount: "0.00",
      balanceDue: "100.00",
      payments: [],
    });
    await setup(page, current);
    await page.route("**/api/sales/lookup?kind=payment-methods", (r) =>
      r.fulfill({
        json: {
          rows: [
            { id: "card", kind: "card", name: "Débito" },
            { id: "cash", kind: "cash", name: "Efectivo" },
          ],
          total: 2,
        },
      }),
    );
    await mount(page);
    await openHistorySale(page);
    await button(page, "Registrar cobro").click();
    await button(page, "Débito").click();
    await button(page, "Dividir cobro").click();
    const amount = page.getByRole("textbox", {
      name: "Importe 1",
      exact: true,
    });
    const reference = page.getByRole("textbox", {
      name: "Número de comprobante del pago 1",
      exact: true,
    });
    await amount.fill("67");
    await reference.fill("REF-591");
    await page.goBack();
    await expect(amount).toHaveValue("67");
    await expect(reference).toHaveValue("REF-591");
    expect(page.url()).not.toContain("REF-591");
    await button(page, "Cancelar").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button(page, "Historial")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
  test("cashier navigation during pending checkout survives its confirmation", async ({
    page,
  }) => {
    await setup(page);
    const release = Promise.withResolvers<void>();
    let submissions = 0;
    await page.route("**/api/sales", async (r) => {
      submissions++;
      await release.promise;
      return r.fulfill({ json: sale() });
    });
    await mount(page);
    await openHistorySale(page);
    await expect(page.getByRole("dialog", { name: "Venta #42" })).toBeVisible();
    await button(page, "Cerrar detalle de venta").click();
    await button(page, "Nueva venta").click();
    await button(page, "Agregar Kybo Tea").click();
    await button(page, "Continuar al cobro").click();
    await button(page, "Efectivo").click();
    await button(page, "Importe exacto").click();
    await button(page, "Confirmar cobro").click();
    await expect.poll(() => submissions).toBe(1);
    await page.goBack();
    await page.goBack();
    const requested = page.url();
    expect(new URL(requested).searchParams.get("account")).toBe(saleId);
    await expect(
      page.getByRole("dialog", { name: "Registrar cobro" }),
    ).toBeVisible();
    release.resolve();
    await expect(page.getByRole("dialog", { name: "Venta #42" })).toBeVisible();
    expect(page.url()).toBe(requested);
    expect(submissions).toBe(1);
  });
  test("a locator sale detour restores the append and original counter drafts", async ({
    page,
  }) => {
    const account = sale();
    Object.assign(account, {
      origin: "table",
      status: "open",
      tableName: "Mesa 8",
      tableId: "one",
      balanceDue: "100.00",
      payments: [],
    });
    const other = {
      ...sale(),
      id: "66666666-6666-4666-8666-666666666666",
      number: 87,
    };
    await setup(page, account);
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") writes.push(request.url());
    });
    await page.route("**/api/pickup", (r) =>
      r.fulfill({
        json: {
          count: 16,
          publicPath: "/pickup/test",
          occupied: [
            {
              id: "loc",
              number: 3,
              orderId,
              saleId: other.id,
              label: "87.1",
              cancelled: false,
            },
          ],
        },
      }),
    );
    await page.route("**/api/sales/" + other.id, (r) =>
      r.fulfill({ json: other }),
    );
    await mount(page);
    await button(page, "Agregar Kybo Tea").click();
    await openHistorySale(page);
    await button(page, "Agregar pedido").click();
    await button(page, "Ver productos de Sin categoría").click();
    await button(page, "Agregar Kybo Tea").click();
    await button(page, "Aumentar Kybo Tea").click();
    await button(page, "Herramientas").click();
    await button(page, "Localizadores").click();
    await page.getByRole("link", { name: "Ver venta", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Venta #87" })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("account")).toBe(other.id);
    await button(page, "Cerrar detalle de venta").click();
    await expect(page.getByText("Nuevo pedido · Mesa 8")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("account")).toBe(account.id);
    await expect(page.getByTestId("cart-total")).toContainText("200");
    await button(page, "Volver a la cuenta").click();
    const originalAccount = page.getByRole("dialog", { name: "Venta #42" });
    await expect(
      originalAccount.getByText("Café de prueba", { exact: true }),
    ).toBeVisible();
    await button(page, "Cerrar detalle de venta").click();
    await expect(button(page, "Historial")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await button(page, "Nueva venta").click();
    await expect(page.getByTestId("cart-total")).toContainText("100");
    expect(writes).toEqual([]);
  });
  test("recovering an invalid status displays the same dates as the actual query", async ({
    page,
  }) => {
    await setup(page);
    await page.clock.setFixedTime(new Date("2026-11-30T05:00:00Z"));
    await page.goto("/__sale-detail?selectedTab=history&status=bad");
    await page.addScriptTag({ path: bundle });
    const read = page.waitForRequest(
      (r) => new URL(r.url()).pathname === "/api/sales",
    );
    await page.getByLabel(/^Estado/).selectOption("open");
    const params = new URL((await read).url()).searchParams;
    expect(params.get("dateFrom")).toBe("2026-11-29");
    await expect(page.getByLabel(/^Desde/)).toHaveValue(
      params.get("dateFrom")!,
    );
    await expect(page.getByLabel(/^Hasta/)).toHaveValue(params.get("dateTo")!);
    await expect(page.getByText("Completá ambas fechas.")).toHaveCount(0);
  });
});

test("draft navigation keeps a typed cancellation reason until explicit dismissal", async ({
  page,
}) => {
  await setup(page);
  await mount(page);
  await openHistorySale(page);
  await page.getByRole("button", { name: "Anular venta", exact: true }).click();
  const reason = page.getByLabel(/^Motivo de anulación/);
  await reason.fill("Pedido duplicado");
  await page.goBack();
  await expect(reason).toHaveValue("Pedido duplicado");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Historial", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});
