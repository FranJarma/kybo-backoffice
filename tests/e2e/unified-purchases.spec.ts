import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
let stylesheet = "";
const itemId = "33333333-3333-4333-8333-333333333333";
const policy = {
  id: "11111111-1111-4111-8111-111111111111",
  revision: 2,
  itemId,
  itemName: "Vasos descartables",
  baseUnit: "unit",
  dailyConsumption: "150.000000",
  leadDays: 7,
  safetyDays: 3,
  targetDays: 17,
  enabled: true,
};
const alert = {
  ...policy,
  incomingQuantity: "0.000000",
  unconfirmedIncomingQuantity: "0.000000",
  projectedCoverageDays: "10.000000",
  projectedCoverageAtLeast: false,
  availableQuantity: "1500.000000",
  suggestedQuantity: "1050.000000",
  coverageDays: "10.000000",
  coverageAtLeast: false,
  riskOn: "2026-11-02",
  orderBy: "2026-10-23",
  urgency: "high",
  status: "action",
};
test.beforeAll(async () => {
  const { build } = createRequire(require.resolve("tsx"))("esbuild");
  await build({
    entryPoints: ["tests/helpers/unified-purchases-ui.tsx"],
    outfile: ".next-e2e/unified-purchases-ui.js",
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env": '{"NODE_ENV":"production"}',
    },
  });
  const tailwind = require("@tailwindcss/postcss"),
    postcss = createRequire(require.resolve("@tailwindcss/postcss"))("postcss");
  stylesheet = (
    await postcss([tailwind()]).process(
      await readFile("src/app/globals.css", "utf8"),
      { from: "src/app/globals.css" },
    )
  ).css;
});
for (const width of [600, 768, 1024])
  test(`unified needs, item settings and task at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1024 });
    const sent: Record<string, unknown>[] = [];
    const preparationGate = Promise.withResolvers<void>();
    let delayPreparation = false,
      preparationWaiting = false;
    await page.route("**/__unified**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: `<html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${stylesheet}</style></head><body></body></html>`,
      }),
    );
    await page.route("**/api/inventory/supply-alerts", async (r) => {
      if (r.request().method() === "POST") {
        sent.push(r.request().postDataJSON());
        return r.fulfill({ json: { result: { revision: 3 } } });
      }
      if (delayPreparation) {
        delayPreparation = false;
        preparationWaiting = true;
        await preparationGate.promise;
      }
      return r.fulfill({
        json: {
          available: true,
          asOf: "2026-10-23T12:00:00Z",
          policies: [policy],
          alerts: [alert],
          items: [{ id: itemId, name: policy.itemName, baseUnit: "unit" }],
        },
      });
    });
    await page.route("**/api/procurement/orders", (r) =>
      r.fulfill({ json: { available: true, orders: [] } }),
    );
    await page.route("**/api/catalog/**", (r) => {
      const path = new URL(r.request().url()).pathname;
      const rows = path.endsWith("/suppliers")
        ? [
            {
              id: "supplier",
              name: "Proveedor de descartables",
              revision: 1,
              archivedAt: null,
            },
          ]
        : path.endsWith("/presentations")
          ? [
              {
                id: "pack",
                name: "Caja de 100 vasos",
                supplierId: "supplier",
                itemId,
                baseQuantity: "100.000000",
                revision: 1,
                archivedAt: null,
              },
            ]
          : [];
      return r.fulfill({ json: { rows, total: rows.length } });
    });
    await page.goto("/__unified");
    await page.addScriptTag({ path: ".next-e2e/unified-purchases-ui.js" });
    await expect(
      page.getByRole("heading", { name: "Compras", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("1.050", { exact: true })).toBeVisible();
    await page
      .getByRole("checkbox", {
        name: "Seleccionar Vasos descartables",
        exact: true,
      })
      .check();
    delayPreparation = true;
    await page
      .getByRole("button", { name: "Preparar pedido", exact: true })
      .last()
      .click();
    await expect.poll(() => preparationWaiting).toBe(true);
    try {
      await expect(
        page.getByRole("button", { name: "Nuevo pedido", exact: true }),
      ).toBeDisabled();
    } finally {
      preparationGate.resolve();
    }
    await expect(page.getByRole("dialog")).toBeVisible();
    const seededQuantity = page.getByLabel("Cantidad a pedir · unidades");
    await expect(seededQuantity).toHaveValue("1050");
    await page.goBack();
    await expect(seededQuantity).toHaveValue("1050");
    await page.goForward();
    await expect(seededQuantity).toHaveValue("1050");
    await page
      .getByRole("combobox", { name: "Proveedor", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Proveedor de descartables", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Presentación", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Caja de 100 vasos", exact: true })
      .click();
    await expect(
      page.getByLabel("Cantidad a pedir · Caja de 100 vasos"),
    ).toHaveValue("");
    expect(sent).toHaveLength(0);
    await page.screenshot({
      path: `.next-e2e/unified-prefill-${width}.png`,
      fullPage: true,
    });
    await page.goto("/__unified?mode=settings");
    await page.addScriptTag({ path: ".next-e2e/unified-purchases-ui.js" });
    await expect(
      page.getByRole("textbox", {
        name: "Consumo diario estimado (unid.)",
        exact: true,
      }),
    ).toHaveValue("150");
    await page
      .getByRole("spinbutton", {
        name: "Reponer para cubrir (días)",
        exact: true,
      })
      .fill("10");
    await page
      .getByRole("button", { name: "Guardar configuración", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "objetivo debe superar",
    );
    expect(sent).toHaveLength(0);
    await page
      .getByRole("spinbutton", {
        name: "Reponer para cubrir (días)",
        exact: true,
      })
      .fill("17");
    await page
      .getByRole("button", { name: "Guardar configuración", exact: true })
      .click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({
      policy: {
        itemId,
        id: policy.id,
        revision: 2,
        dailyConsumption: "150",
        leadDays: 7,
        safetyDays: 3,
        targetDays: 17,
      },
    });
    await page.goto("/__unified?mode=task");
    await page.evaluate(
      (task) => {
        (window as unknown as { testTask: unknown }).testTask = task;
      },
      {
        id: policy.id,
        revision: 1,
        kind: "purchase",
        state: "pending",
        urgency: "high",
        title: "Comprar Vasos descartables",
        reason: "CÁLCULO EXTENSO DE PRUEBA",
        quantity: "1050.000000",
        unit: "unit",
        itemId,
        locationId: null,
        locationName: null,
        originLocationId: null,
        originName: null,
        assignedTo: null,
        assignedToName: null,
        assigneeUnavailable: false,
        materials: [],
        dueAt: "2026-10-24T02:59:59.999Z",
        documentId: null,
        documentRevision: null,
        createdAt: "2026-10-23T12:00:00Z",
        updatedAt: "2026-10-23T12:00:00Z",
        dependencyIds: [],
        purchaseAlert: alert,
      },
    );
    await page.addScriptTag({ path: ".next-e2e/unified-purchases-ui.js" });
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Preparar pedido", exact: true }),
    ).toHaveAttribute("href", `/inventory/purchases?item=${itemId}`);
    await expect(
      page.getByText("CÁLCULO EXTENSO DE PRUEBA", { exact: true }),
    ).not.toBeVisible();
    await page.getByText("Ver cómo se calcula", { exact: true }).click();
    await expect(
      page.getByText("150 unid.", { exact: false }).first(),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `.next-e2e/unified-task-${width}.png`,
      fullPage: true,
    });
  });

test("linked purchase task keeps arrival date and opens the existing order", async ({
  page,
}) => {
  await page.route("**/__unified**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${stylesheet}</style></head><body></body></html>`,
    }),
  );
  await page.goto("/__unified?mode=task");
  await page.evaluate(
    (task) => {
      (window as unknown as { testTask: unknown }).testTask = task;
    },
    {
      id: policy.id,
      revision: 1,
      kind: "purchase",
      state: "pending",
      urgency: "high",
      title: "Recibir pedido",
      reason: "Pedido en camino",
      quantity: null,
      unit: null,
      itemId: null,
      locationId: null,
      locationName: null,
      originLocationId: null,
      originName: null,
      assignedTo: null,
      assignedToName: null,
      assigneeUnavailable: false,
      materials: [],
      dueAt: new Date().toISOString(),
      documentId: policy.id,
      documentRevision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      dependencyIds: [],
    },
  );
  await page.addScriptTag({ path: ".next-e2e/unified-purchases-ui.js" });
  await expect(page.getByText("Hoy", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Ver pedido", exact: true }),
  ).toHaveAttribute("href", `/inventory/purchases?order=${policy.id}`);
  await page.getByText("Informar un impedimento", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cancelar tarea", exact: true }),
  ).toHaveCount(0);
});

test("item configuration belongs to manager catalog tab and is a separate form", async ({
  page,
}) => {
  await page.route("**/__unified**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${stylesheet}</style></head><body></body></html>`,
    }),
  );
  await page.route("**/api/catalog/**", (r) =>
    r.fulfill({
      json: {
        rows: [
          {
            id: itemId,
            name: policy.itemName,
            code: "VASO",
            class: "packaging",
            baseUnit: "unit",
            unitCost: null,
            purchasable: true,
            recipeUsable: false,
            stockTracked: true,
            revision: 1,
            archivedAt: null,
          },
        ],
        total: 1,
      },
    }),
  );
  let settingsReads = 0;
  await page.route("**/api/inventory/supply-alerts", (r) => {
    settingsReads++;
    return r.fulfill({
      json: {
        available: true,
        asOf: "2026-10-23T12:00:00Z",
        policies: [policy],
        alerts: [alert],
        items: [{ id: itemId, name: policy.itemName, baseUnit: "unit" }],
      },
    });
  });
  await page.goto("/__unified?mode=catalog");
  await page.addScriptTag({ path: ".next-e2e/unified-purchases-ui.js" });
  await page
    .getByRole("button", { name: "Editar", exact: true })
    .first()
    .click();
  await page
    .getByRole("tab", { name: "Reposición y compras", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", {
      name: "Consumo diario estimado (unid.)",
      exact: true,
    }),
  ).toHaveValue("150");
  expect(await page.locator("form form").count()).toBe(0);
  const reads = settingsReads;
  await page.goto("/__unified?mode=catalog&staff=1");
  await page.addScriptTag({ path: ".next-e2e/unified-purchases-ui.js" });
  await page
    .getByRole("button", { name: "Editar", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("tab", { name: "Reposición y compras", exact: true }),
  ).toHaveCount(0);
  expect(settingsReads).toBe(reads);
});

test("cuentas por proveedor en tablet y celular, pago múltiple, apertura y exportación", async ({
  page,
}) => {
  const supplier = {
    id: "aa41c4ed-ffe3-4bb9-875e-bdec66eb3d77",
    name: "Cosalta",
    archived: false,
    days: 7,
    hasOpening: false,
    unknown: 0,
    undated: 0,
    bought: "201000.00",
    paid: "30000.00",
    available: "0.00",
    net: "171000.00",
    due: "171000.00",
    overdue: "70500.00",
    soon: "100500.00",
    credits: [],
    bills: [
      {
        id: "rec1",
        target: "supplier",
        label: "Compra F-213",
        day: "2026-12-12",
        due: "2026-12-19",
        total: "100500.00",
        balance: "70500.00",
      },
      {
        id: "rec2",
        target: "supplier",
        label: "Compra F-214",
        day: "2026-12-18",
        due: "2026-12-25",
        total: "100500.00",
        balance: "100500.00",
      },
    ],
    movements: [
      {
        id: "r1",
        created: "1",
        day: "2026-12-12",
        label: "Compra F-213",
        detail: "",
        debit: "100500.00",
        credit: null,
        balance: "100500.00",
      },
      {
        id: "r2",
        created: "2",
        day: "2026-12-18",
        label: "Compra F-214",
        detail: "",
        debit: "100500.00",
        credit: null,
        balance: "201000.00",
      },
      {
        id: "p1",
        created: "3",
        day: "2026-12-23",
        label: "Pago",
        detail: "Transferencia · Fuera de caja · OP 91",
        debit: null,
        credit: "30000.00",
        balance: "171000.00",
        canAttach: true,
      },
    ],
  };
  const blank = {
    ...supplier,
    id: "v2",
    name: "Helatuc",
    days: null,
    bills: [],
    movements: [],
    bought: "0.00",
    due: "0.00",
    overdue: "0.00",
    soon: "0.00",
    paid: "0.00",
    net: "0.00",
  };
  const sent: Record<string, unknown>[] = [];
  await page.route("**/__unified**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${stylesheet}</style></head><body></body></html>`,
    }),
  );
  await page.route("**/api/purchases/accounts", async (r) => {
    if (r.request().method() === "POST") {
      sent.push(r.request().postDataJSON());
      return r.fulfill({ json: { id: "saved" } });
    }
    return r.fulfill({
      json: {
        branchId: "local",
        today: "2026-12-24",
        accounts: [supplier, blank],
        methods: [
          { id: "ef", name: "Efectivo", kind: "cash" },
          { id: "mp", name: "Transferencia", kind: "transfer" },
        ],
      },
    });
  });
  await page.goto("/__unified?selectedTab=accounts");
  await page.addScriptTag({ path: ".next-e2e/unified-purchases-ui.js" });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await expect(button("Ver cuenta de Cosalta")).toBeVisible();
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const tabs = page.getByRole("tablist", { name: "Compras" });
    expect(
      await tabs.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: `.next-e2e/accounts-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Ver cuenta de Cosalta").click();
  await expect(button("Registrar pago")).toBeVisible();
  await page.screenshot({
    path: ".next-e2e/accounts-detail.png",
    fullPage: true,
  });
  await button("Movimientos").click();
  await expect(button("Adjuntar comprobante")).toBeVisible();
  const file = page.waitForEvent("download");
  await button("Exportar Excel").click();
  expect((await file).suggestedFilename()).toMatch(/\.xlsx$/);
  await button("Registrar pago").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Importe ($)", { exact: true }).fill("190000");
  await expect(button("Revisar")).toBeDisabled();
  await dialog.getByLabel("Importe ($)", { exact: true }).fill("95500,12");
  await dialog.getByRole("combobox", { name: "Medio de pago" }).click();
  await page.getByRole("option", { name: "Transferencia" }).click();
  await page.screenshot({ path: ".next-e2e/accounts-pay.png" });
  await button("Revisar").click();
  await expect(dialog).toContainText("75.499,88");
  expect(sent).toHaveLength(0);
  await page.screenshot({ path: ".next-e2e/accounts-review.png" });
  await button("Confirmar pago").click();
  await expect(dialog).toHaveCount(0);
  expect(sent[0]).toMatchObject({
    kind: "payment",
    amount: "95500.12",
    parts: [
      { id: "rec1", amount: "70500.00" },
      { id: "rec2", amount: "25000.12" },
    ],
  });
  await button("Proveedores").click();
  await button("Ver cuenta de Helatuc").click();
  await button("Saldo inicial").click();
  await dialog.getByLabel("Importe ($)", { exact: true }).fill("62000");
  await button("Revisar").click();
  await expect(dialog).toContainText("No modifica stock ni caja");
  await button("Confirmar").click();
  await expect(dialog).toHaveCount(0);
  expect(sent[1]).toMatchObject({
    kind: "opening",
    amount: "62000.00",
    supplierId: "v2",
  });
  await button("Configurar plazo de pago").click();
  await dialog.getByLabel("Días para pagar").fill("15");
  await button("Revisar").click();
  await expect(dialog).toContainText("15 días");
  await button("Confirmar").click();
  await expect(dialog).toHaveCount(0);
  expect(sent[2]).toMatchObject({ kind: "terms", days: 15 });
  await button("Proveedores").click();
  await button("Ver cuenta de Cosalta").click();
  await button("19/12/2026").click();
  await dialog.getByLabel("Fecha de vencimiento").fill("2026-12-31");
  await button("Revisar").click();
  await button("Confirmar").click();
  await expect(dialog).toHaveCount(0);
  expect(sent[3]).toMatchObject({
    kind: "due",
    targetId: "rec1",
    dueOn: "2026-12-31",
  });
  await button("Movimientos").click();
  await button("Adjuntar comprobante").click();
  await dialog
    .getByLabel("Adjuntar imagen")
    .setInputFiles({
      name: "pago.png",
      mimeType: "image/png",
      buffer: await page.screenshot(),
    });
  await expect(dialog).toContainText("pago.png");
  await button("Revisar").click();
  await button("Confirmar").click();
  await expect(dialog).toHaveCount(0);
  expect(sent[4]).toMatchObject({
    kind: "proof",
    targetId: "p1",
    photo: expect.any(String),
  });
});
