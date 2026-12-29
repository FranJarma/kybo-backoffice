import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
let css = "";
const milk = "11111111-1111-4111-8111-111111111111",
  ham = "22222222-2222-4222-8222-222222222222",
  lot = "33333333-3333-4333-8333-333333333333",
  location = "44444444-4444-4444-8444-444444444444";
test.beforeAll(async () => {
  const { build } = createRequire(require.resolve("tsx"))("esbuild");
  await build({
    entryPoints: ["tests/helpers/catalog-inventory-ui.tsx"],
    outfile: ".next-e2e/catalog-inventory-ui.js",
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    alias: {
      "next/image":
        require.resolve("next/dist/esm/shared/lib/image-external.js"),
      "next/dist/shared/lib/image-loader":
        require.resolve("next/dist/esm/shared/lib/image-loader.js"),
    },
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env": '{"NODE_ENV":"production"}',
    },
  });
  const postcss = createRequire(require.resolve("@tailwindcss/postcss"))(
    "postcss",
  );
  css = (
    await postcss([
      require("@tailwindcss/postcss")({ base: process.cwd() + "/src" }),
    ]).process(await readFile("src/app/globals.css", "utf8"), {
      from: "src/app/globals.css",
    })
  ).css;
});
async function mount(
  page: Page,
  mode = "inventory",
  options: {
    failRead?: boolean;
    many?: boolean;
    holdWrite?: boolean;
    tiny?: boolean;
    productList?: boolean;
    sortFixture?: boolean;
  } = {},
) {
  const gate = Promise.withResolvers<void>();
  const control = {
    approved: "1690.000000",
    failRead: !!options.failRead,
    posts: [] as { path: string; body: unknown }[],
    release: gate.resolve,
    errors: [] as string[],
  };
  const products = options.productList
    ? [
        {
          id: milk,
          name: "Combo Waffle con Gaseosa",
          priceCounter: "5500.00",
          pricePedidosYa: null,
          priceUberEats: null,
          categoryName: "Combos",
          kind: "combo",
        },
        {
          id: ham,
          name: "Combo Superpancho con Gaseosa",
          priceCounter: "3500.00",
          pricePedidosYa: "4500.00",
          priceUberEats: "0.00",
          categoryName: "Combos",
          kind: "combo",
        },
        {
          id: lot,
          name: "Kybo Tea con perlas y leche",
          priceCounter: null,
          pricePedidosYa: null,
          priceUberEats: null,
          categoryName: "Bubble Teas",
          kind: "individual",
        },
      ]
    : [
        {
          id: milk,
          name: "Kybo Tea con perlas y leche",
          priceCounter: "5000.00",
          pricePedidosYa: null,
          priceUberEats: null,
          categoryName: "Bubble Tea",
          kind: "individual",
        },
      ];
  page.on("pageerror", (error) => control.errors.push(error.message));
  const items = [
    ...(mode === "ingredients"
      ? [
          {
            id: lot,
            name: "Pepsi en lata",
            code: "PEPSI",
            class: "beverage",
            baseUnit: "unit",
            unitCost: "1200.000000",
          },
        ]
      : []),
    {
      id: milk,
      name: "Leche",
      code: "LECHE",
      class: "beverage",
      baseUnit: "ml",
      unitCost: "1.000000",
    },
    {
      id: ham,
      name: "Jamón cocido",
      code: "JAMON",
      class: "food",
      baseUnit: "g",
      unitCost: "8.000000",
    },
  ].map((i) => ({
    ...i,
    revision: 1,
    archivedAt: null,
    purchasable: true,
    stockTracked: true,
    recipeUsable: i.id !== lot,
  }));
  const stocks = [
    {
      itemId: milk,
      name: "Leche",
      baseUnit: "ml",
      physicalQuantity: options.tiny ? "0.004000" : "21000.000000",
      usableQuantity: "0.000000",
    },
    {
      itemId: ham,
      name: "Jamón cocido",
      baseUnit: "g",
      physicalQuantity: "3000.000000",
      usableQuantity: "3000.000000",
    },
    {
      itemId: "ice-cream",
      name: "Helado dulce de leche",
      baseUnit: "ml",
      physicalQuantity: "7203.846154",
      usableQuantity: "7203.846154",
    },
    ...(options.many
      ? Array.from({ length: 25 }, (_, i) => ({
          itemId: `extra-${i}`,
          name: `Insumo ${i}`,
          baseUnit: "unit",
          physicalQuantity: "10.000000",
          usableQuantity: "10.000000",
        }))
      : []),
  ].map((i) => ({
    ...i,
    archived: false,
    expiredQuantity: "0.000000",
    blockedQuantity: "0.000000",
    undatedQuantity: i.itemId === "ice-cream" ? i.physicalQuantity : "0.000000",
    stockValue: "21000.000000",
    averageCost: "1.000000",
  }));
  await page.route("**/*", async (r) => {
    const url = new URL(r.request().url()),
      path = url.pathname;
    if (path === "/__catalog-inventory")
      return r.fulfill({
        contentType: "text/html",
        body: `<html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body></body></html>`,
      });
    if (!path.startsWith("/api/")) return r.abort();
    if (r.request().method() !== "GET") {
      if (path === "/api/products/costs")
        return r.fulfill({
          json: {
            branchName: "Prueba",
            products: products.map((product) => ({
              productId: product.id,
              status: "ready",
              min: options.productList ? "2600.140000" : "800.000000",
              max: options.productList ? "2843.970000" : "800.000000",
              defaultCost: "800.000000",
              fixed: "800.000000",
              referenceItems: [],
              groups: [],
            })),
          },
        });
      control.posts.push({ path, body: r.request().postDataJSON() });
      if (options.holdWrite) await gate.promise;
      return r.fulfill({
        status: 409,
        json: { error: "Los datos cambiaron. Actualizá antes de continuar." },
      });
    }
    if (path === "/api/inventory")
      return r.fulfill(
        control.failRead
          ? { status: 503, json: { error: "Consulta no disponible." } }
          : {
              json: {
                rows: stocks.filter((i) =>
                  i.name
                    .toLowerCase()
                    .includes((url.searchParams.get("q") ?? "").toLowerCase()),
                ),
                total: stocks.length,
                asOf: new Date().toISOString(),
                businessDate: "2026-11-04",
              },
            },
      );
    if (path.startsWith("/api/inventory/"))
      return r.fulfill({
        json: {
          lots: {
            rows: [
              {
                id: lot,
                itemId: milk,
                itemName: "Leche",
                baseUnit: "ml",
                locationId: location,
                locationName: "Barra",
                reservedQuantity: options.tiny ? "0.004000" : "21000.000000",
                receiptId: null,
                receivedOn: "2026-11-01",
                expiresOn: "2027-01-01",
                lotCode: "LEC-01",
                initialQuantity: options.tiny ? "0.004000" : "21000.000000",
                remainingQuantity: options.tiny ? "0.004000" : "21000.000000",
                blocked: false,
                expired: false,
                revision: 1,
                createdAt: new Date().toISOString(),
              },
            ],
            total: 1,
          },
          movements: { rows: [], total: 0 },
        },
      });
    if (path === "/api/catalog/items")
      return r.fulfill(
        control.failRead && mode !== "inventory"
          ? {
              status: 503,
              json: { error: "No pudimos consultar el catálogo." },
            }
          : {
              json: {
                rows: items
                  .filter(
                    (i) =>
                      url.searchParams.get("itemScope") !== "ingredients" ||
                      i.recipeUsable,
                  )
                  .map((i) =>
                    ["ingredients", "replacements"].includes(
                      url.searchParams.get("itemScope") ?? "",
                    ) && r.request().headers()["x-kybo-branch-id"] === "branch"
                      ? {
                          ...i,
                          replacementCost:
                            i.id === milk
                              ? control.approved
                              : i.id === lot
                                ? "800.000000"
                                : null,
                          replacementSource: "Costo local",
                        }
                      : i,
                  )
                  .filter((i) =>
                    i.name
                      .toLowerCase()
                      .includes(
                        (url.searchParams.get("q") ?? "").toLowerCase(),
                      ),
                  )
                  .sort(
                    (a, b) =>
                      a.name.localeCompare(b.name, "es") *
                      (url.searchParams.get("direction") === "desc" ? -1 : 1),
                  ),
                total: items.length,
              },
            },
      );
    if (path === "/api/catalog/products") {
      const all = options.sortFixture
        ? [
            ...products,
            ...Array.from({ length: 100 }, (_, i) => ({
              ...products[0],
              id: `extra-product-${i}`,
              name: `Alimento ${i}`,
            })),
          ]
        : products;
      const sorted =
        options.sortFixture && url.searchParams.get("sort") !== "manual"
          ? [...all].sort(
              (a, b) =>
                a.name.localeCompare(b.name, "es") *
                (url.searchParams.get("direction") === "desc" ? -1 : 1),
            )
          : all;
      const offset = Number(url.searchParams.get("offset"));
      return r.fulfill({
        json: {
          rows: sorted
            .slice(offset, offset + 100)
            .map((product) => ({ ...product, revision: 1, archivedAt: null })),
          total: all.length,
        },
      });
    }
    if (path === "/api/products/setup")
      return r.fulfill({
        json: {
          branch: { id: location, name: "Prueba" },
          locations: [{ id: location, name: "Barra" }],
          stations: [],
          current: null,
        },
      });
    if (path === "/api/branches/current")
      return r.fulfill({
        json: { locations: [{ id: location, name: "Barra", code: "BARRA" }] },
      });
    if (path.endsWith("/suppliers") && path.startsWith("/api/items/"))
      return r.fulfill({
        json: {
          item: { id: milk, baseUnit: "ml", unitCost: "1.000000" },
          suppliers: [],
          presentations: [],
        },
      });
    return r.fulfill({ json: { rows: [], total: 0 } });
  });
  await page.goto(
    `/__catalog-inventory?mode=${mode}${options.sortFixture ? "&offset=100#lista" : ""}`,
  );
  await page.addScriptTag({ path: ".next-e2e/catalog-inventory-ui.js" });
  return control;
}
for (const width of [390, 768, 1280]) {
  test(`ingredientes muestra reposición y conserva la referencia al editar en ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 990 });
    const c = await mount(page, "ingredients");
    await expect(
      page.getByRole("link", { name: "Costos de ingredientes" }),
    ).toHaveAttribute("href", "/products/ingredients/costs");
    const row = page
      .getByRole(width < 768 ? "article" : "row")
      .filter({ hasText: "Leche" });
    await expect(row).toContainText("1.690,00 /L");
    await expect(row).toContainText("Costo local");
    await expect(row.getByRole("link", { name: /1.690,00/ })).toHaveAttribute(
      "href",
      "/products/ingredients/costs?ingredient=" + milk,
    );
    await expect(
      row.getByRole("link", { name: "Ver histórico de Leche" }),
    ).toHaveAttribute(
      "href",
      "/products/ingredients/costs?view=history&ingredient=" + milk,
    );
    await expect(
      page.getByText("Pendiente", { exact: true }).filter({ visible: true }),
    ).toHaveCount(1);
    if (width < 768)
      await expect(
        row.getByText("Costo de reposición", { exact: true }),
      ).toBeVisible();
    else
      await expect(
        page.getByRole("columnheader", { name: "Costo de reposición" }),
      ).toBeVisible();
    const cola = page
      .getByRole(width < 768 ? "article" : "row")
      .filter({ hasText: "Pepsi en lata" });
    await expect(cola).toContainText("800,00 /un.");
    if (width >= 768) {
      await expect(
        row.getByRole("button", { name: "Editar", exact: true }),
      ).toBeInViewport();
      expect(
        await page
          .locator('[data-slot="table-container"]')
          .filter({ visible: true })
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
    }
    await expect(
      cola.getByRole("link", { name: "Ver en inventario" }),
    ).toHaveAttribute("href", "/inventory/items?record=" + lot);
    await expect(row).not.toContainText("1.000,00");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `.next-e2e/ingredient-replacements-${width}.png`,
    });
    await page.getByLabel("Mostrar insumos").selectOption("recipes");
    await expect(cola).toHaveCount(0);
    await expect(row).toContainText("1.690,00 /L");
    await row.getByRole("button", { name: "Editar", exact: true }).click();
    const modal = page.getByRole("dialog");
    await expect(modal.getByLabel("Referencia manual por litro")).toHaveValue(
      "1000",
    );
    await modal
      .getByRole("textbox", { name: "Nombre", exact: true })
      .fill("Leche entera");
    c.approved = "1850.000000";
    await page.evaluate(() => {
      const channel = new BroadcastChannel("kybo:costing:branch");
      channel.postMessage(2);
      channel.close();
    });
    await expect(modal).toContainText("1.850,00 /L");
    await expect(
      modal.getByRole("textbox", { name: "Nombre", exact: true }),
    ).toHaveValue("Leche entera");
    await modal.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect.poll(() => c.posts.length).toBe(1);
    expect(c.posts[0].body).toMatchObject({
      name: "Leche entera",
      unitCost: "1,000000",
    });
    expect(c.posts[0].body).not.toHaveProperty("replacementCost");
    expect(c.errors).toEqual([]);
  });
}
test("inventory read failure replaces loading with a local retry", async ({
  page,
}) => {
  const c = await mount(page, "inventory", { failRead: true });
  await expect(
    page
      .getByText("No pudimos cargar el inventario. Probá de nuevo.")
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByText("Cargando inventario…", { exact: true }),
  ).toHaveCount(0);
  c.failRead = false;
  await page
    .getByRole("button", { name: "Actualizar inventario", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Ver lotes de Leche", exact: true }),
  ).toBeVisible();
});
test("fully reserved stock never claims it is available and keeps units explicit", async ({
  page,
}) => {
  await mount(page);
  const row = page
    .getByRole("row")
    .filter({ has: page.getByText("Leche", { exact: true }) });
  await expect(
    row.getByText("Sin stock utilizable", { exact: true }),
  ).toBeVisible();
  await expect(row.getByText("Disponible", { exact: true })).toHaveCount(0);
  await expect(row.getByText("21 L", { exact: true })).toBeVisible();
  await expect(row.getByTitle("21.000 ml", { exact: true })).toBeVisible();
});
test("inventory shows whole litres and ml for physical, usable and undated stock", async ({
  page,
}) => {
  await mount(page);
  const row = page
    .getByRole("row")
    .filter({ hasText: "Helado dulce de leche" });
  await expect(row.getByText("7 L 204 ml", { exact: true })).toHaveCount(2);
  await expect(row.getByText(/Sin fecha.*7 L 204 ml/)).toBeVisible();
  await expect(row.getByTitle("7.203,846154 ml", { exact: true })).toHaveCount(
    2,
  );
  await expect(row).not.toContainText("7,203846154");
});
test("lot detail gets focus from a long list and returns it on close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await mount(page, "inventory", { many: true });
  const opener = page.getByRole("button", {
    name: "Ver lotes de Leche",
    exact: true,
  });
  await opener.click();
  const heading = page.getByRole("heading", { name: "Leche", exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await page.getByRole("tab", { name: "Movimientos", exact: true }).click();
  await expect(
    page.getByText("Sin movimientos.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Cerrar detalle", exact: true })
    .click();
  await expect(opener).toBeFocused();
});
test("inventory adjustment uses protected focus, Escape and pending recovery", async ({
  page,
}) => {
  const c = await mount(page, "inventory", { holdWrite: true });
  const opener = page.getByRole("button", {
    name: "Ingreso manual",
    exact: true,
  });
  await opener.click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("combobox", { name: "Ubicación", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await dialog
    .getByRole("textbox", { name: "Observaciones", exact: true })
    .fill("Control inicial");
  const article = dialog.getByRole("combobox", {
    name: "Artículo o ingrediente",
    exact: true,
  });
  await article.click();
  await expect(article).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(article).toHaveAttribute("aria-expanded", "false");
  await expect(
    dialog.getByRole("textbox", { name: "Observaciones", exact: true }),
  ).toHaveValue("Control inicial");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole("button", { name: "Ver lotes de Leche", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Registrar conteo", exact: true })
    .click();
  await page.getByRole("textbox", { name: /^Cantidad/ }).fill("21000");
  await page
    .getByRole("textbox", { name: "Motivo", exact: true })
    .fill("Control diario");
  await page
    .getByRole("button", { name: "Confirmar conteo", exact: true })
    .click();
  await expect.poll(() => c.posts.length).toBe(1);
  try {
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
  } finally {
    c.release();
  }
});
test("adjustment context preserves tiny base quantities and canonical count payload", async ({
  page,
}) => {
  const control = await mount(page, "inventory", { tiny: true });
  await page
    .getByRole("button", { name: "Ver lotes de Leche", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Registrar conteo", exact: true })
    .click();
  await expect(
    page.getByRole("dialog").getByText(/físico 0,004 ml/),
  ).toBeVisible();
  await page.getByRole("textbox", { name: /^Cantidad contada/ }).fill("0,004");
  await page
    .getByRole("textbox", { name: "Motivo", exact: true })
    .fill("Control de precisión");
  await page
    .getByRole("button", { name: "Confirmar conteo", exact: true })
    .click();
  await expect.poll(() => control.posts.length).toBe(1);
  expect(control.posts[0].body).toMatchObject({
    kind: "count",
    countedQuantity: "0,004",
    lotId: lot,
    revision: 1,
  });
});
test("catalog failure does not claim there are no records and can recover", async ({
  page,
}) => {
  const c = await mount(page, "items", { failRead: true });
  await expect(
    page
      .getByText("No pudimos consultar el catálogo.")
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByText("Todavía no hay registros", { exact: true }),
  ).toHaveCount(0);
  c.failRead = false;
  await page
    .getByRole("button", { name: "Actualizar lista", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Más acciones de Leche", exact: true }),
  ).toBeVisible();
});
for (const width of [320, 390, 727])
  test(`product comparison stays compact and retains channel prices at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const control = await mount(page, "products", { productList: true });
    const first = page
      .locator("article")
      .filter({ hasText: "Combo Waffle con Gaseosa" });
    const second = page
      .locator("article")
      .filter({ hasText: "Combo Superpancho con Gaseosa" });
    await expect(first.getByText(/^\$\s*2.600,14/)).toBeVisible();
    const bounds = await first.boundingBox();
    expect(bounds!.height).toBeLessThanOrEqual(width < 600 ? 230 : 190);
    for (const button of await first.getByRole("button").all()) {
      const controlBounds = await button.boundingBox();
      expect(controlBounds!.x + controlBounds!.width).toBeLessThanOrEqual(
        bounds!.x + bounds!.width,
      );
    }
    await expect(
      page.getByRole("heading", {
        name: "Kybo Tea con perlas y leche",
        exact: true,
      }),
    ).toBeInViewport();
    await expect(
      first.getByRole("button", { name: "Editar", exact: true }),
    ).toBeInViewport();
    await expect(
      first.getByText("Costo estimado", { exact: true }),
    ).toHaveCount(1);
    const channels = first.getByRole("button", {
      name: "Otros canales",
      exact: true,
    });
    await channels.focus();
    await page.keyboard.press("Enter");
    await expect(first.getByText("Sin precio", { exact: true })).toHaveCount(2);
    await expect(channels).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(channels).toHaveAttribute("aria-expanded", "false");
    await second
      .getByRole("button", { name: "Otros canales", exact: true })
      .click();
    await expect(second.getByText(/^\$\s*4.500,00$/)).toBeVisible();
    await expect(second.getByText(/^\$\s*0,00$/)).toBeVisible();
    await second
      .getByRole("button", { name: "Otros canales", exact: true })
      .click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(control.posts).toHaveLength(0);
    expect(control.errors).toEqual([]);
    await page.screenshot({
      path: `.next-e2e/catalog-product-density-${width}.png`,
      fullPage: true,
    });
  });

for (const width of [390, 768, 1440])
  test(`catalog and inventory retain readable controls at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const c = await mount(page, "items");
    const search = page.getByRole("textbox", { name: /^Buscar / });
    await search.fill("Leche");
    await page
      .getByRole("button", { name: "Editar", exact: true })
      .first()
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByRole("textbox", { name: "Nombre", exact: true })
      .fill("Leche (borrador)");
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(search).toHaveValue("Leche");
    await page
      .getByRole("button", { name: "Más acciones de Leche", exact: true })
      .click();
    await expect(
      page.getByRole("menuitem", { name: "Archivar", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(c.posts).toHaveLength(0);
    await page.screenshot({
      path: `.next-e2e/catalog-items-${width}.png`,
      fullPage: true,
    });
    const inventory = await mount(page, "inventory");
    await expect(
      page.getByRole("button", { name: "Ver lotes de Leche", exact: true }),
    ).toBeEnabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `.next-e2e/inventory-stock-${width}.png`,
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Ver lotes de Leche", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Leche", exact: true }),
    ).toBeFocused();
    await page.screenshot({
      path: `.next-e2e/inventory-lots-${width}.png`,
      fullPage: false,
    });
    await page
      .getByRole("button", { name: "Registrar conteo", exact: true })
      .click();
    await expect(
      page
        .getByRole("dialog")
        .getByRole("button", { name: "Confirmar conteo", exact: true }),
    ).toBeInViewport();
    await page.screenshot({
      path: `.next-e2e/inventory-adjustment-${width}.png`,
      fullPage: false,
    });
    await page.keyboard.press("Escape");
    expect(inventory.posts).toHaveLength(0);
    const products = await mount(page, "products");
    await expect(
      page.getByRole("button", { name: "Editar", exact: true }).first(),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      page
        .getByText(/^\$\s*800,00/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    expect(products.errors).toEqual([]);
    await page.screenshot({
      path: `.next-e2e/catalog-products-${width}.png`,
      fullPage: true,
    });
  });

test("category photo uploads stay in the draft until save and reset restores the automatic image", async ({
  page,
  baseURL,
}) => {
  const category = {
    id: "a9061904-83c0-40e2-8dbb-ee79e91981bd",
    name: "Gaseosas",
    revision: 1,
    archivedAt: null,
    imageAssetId: null as string | null,
    automaticPhotoSrc: "/images/pos-products/mirinda.webp",
  };
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const writes: unknown[] = [];
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==",
    "base64",
  );
  await page.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === "/__category-photo")
      return route.fulfill({
        contentType: "text/html",
        body: `<html lang="es"><head><style>${css}</style></head><body></body></html>`,
      });
    if (
      url.pathname === "/api/catalog/categories" &&
      request.method() === "GET"
    )
      return route.fulfill({ json: { rows: [category], total: 1 } });
    if (
      url.pathname === `/api/catalog/categories/${category.id}` &&
      request.method() === "PATCH"
    ) {
      const body = request.postDataJSON();
      writes.push(body);
      category.imageAssetId = body.imageAssetId || null;
      category.revision++;
      return route.fulfill({ json: { row: category } });
    }
    if (url.pathname === "/api/media" && request.method() === "POST")
      return route.fulfill({ json: { id: ham } });
    if (url.pathname === `/api/media/${ham}`)
      return route.fulfill({ contentType: "image/png", body: image });
    if (
      (url.pathname === "/_next/image" &&
        url.searchParams.get("url") === category.automaticPhotoSrc) ||
      url.pathname === category.automaticPhotoSrc
    )
      return route.fulfill({
        contentType: "image/webp",
        path: "public/images/pos-products/mirinda.webp",
      });
    return route.abort();
  });
  await page.goto("/__category-photo?mode=categories");
  await page.addScriptTag({ path: ".next-e2e/catalog-inventory-ui.js" });
  const edit = page
    .getByRole("button", { name: "Editar", exact: true })
    .first();
  const open = () => edit.click();
  const dialog = page.getByRole("dialog");
  const preview = dialog.getByRole("img", {
    name: "Vista previa de la categoría",
  });
  const thumbnail = page
    .locator(`[data-catalog-row="${category.id}"]:visible img`)
    .first();
  const upload = () =>
    dialog.locator('input[type="file"]').setInputFiles({
      name: "prueba.png",
      mimeType: "image/png",
      buffer: image,
    });
  await expect(thumbnail).toHaveAttribute("src", /mirinda/);
  await open();
  await expect(preview).toHaveAttribute("src", /mirinda/);
  await upload();
  await expect(preview).toHaveAttribute(
    "src",
    `/api/media/${ham}?size=preview`,
  );
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  expect(writes).toEqual([]);
  await expect(thumbnail).toHaveAttribute("src", /mirinda/);
  await open();
  await upload();
  await expect(preview).toHaveAttribute(
    "src",
    `/api/media/${ham}?size=preview`,
  );
  await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(thumbnail).toHaveAttribute(
    "src",
    `/api/media/${ham}?size=thumbnail`,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(thumbnail).toHaveAttribute(
    "src",
    `/api/media/${ham}?size=thumbnail`,
  );
  await open();
  await dialog.getByRole("button", { name: "Usar foto automática" }).click();
  await expect(preview).toHaveAttribute("src", /mirinda/);
  await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(thumbnail).toHaveAttribute("src", /mirinda/);
  expect(errors).toEqual([]);
  expect(writes).toEqual([
    { name: category.name, revision: 1, imageAssetId: ham },
    { name: category.name, revision: 2, imageAssetId: null },
  ]);
});

test("native options pin sentinels, order optgroups and keep native selection", async ({
  page,
}) => {
  await mount(page, "select");
  const select = page.getByRole("combobox", { name: "Directorio" });
  await expect(select.locator("option")).toHaveText([
    "Elegí una opción",
    "Todas",
    "Ninguna",
    "Nube",
    "Ñandú",
    "Álamo",
    "Zeta",
  ]);
  await expect(select).toHaveValue("nube");
  await expect(select.locator('option[value="a"]')).toBeDisabled();
  await select.selectOption("z");
  expect(
    await select.evaluate((el) =>
      new FormData((el as HTMLSelectElement).form!).get("station"),
    ),
  ).toBe("z");
  await expect(page.getByLabel("Cantidad").locator("option")).toHaveText([
    "2",
    "10",
  ]);
});
test("local and remote comboboxes use the same labels and preserve the selected ID", async ({
  page,
}) => {
  await mount(page, "select");
  for (const mode of ["local", "remote"]) {
    const input = page.getByRole("combobox", { name: mode });
    await input.click();
    if (mode === "remote") await input.fill("provider-specific match");
    const list = page.getByRole("listbox", { name: mode });
    await expect(list.getByRole("option")).toHaveText([
      "Nube",
      "Ñandú",
      "Óleo",
    ]);
    await expect(list.getByRole("option", { selected: true })).toHaveText(
      "Ñandú",
    );
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(input).toHaveValue("Nube");
  }
});
test("catalog sorting restores desktop and mobile order and gates manual handles", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const writes = await mount(page, "products", {
    productList: true,
    sortFixture: true,
  });
  const header = page.getByRole("columnheader", {
    name: "Producto",
    exact: true,
  });
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect(page.locator("tbody tr").first()).toContainText(
    "Combo Superpancho",
  );
  await expect(page.locator("[data-reorder-id]")).toHaveCount(0);
  await header.getByRole("button").click();
  await expect(header).toHaveAttribute("aria-sort", "descending");
  await expect(page.locator("tbody tr").first()).toContainText("Kybo Tea");
  expect(new URL(page.url()).searchParams.has("offset")).toBe(false);
  expect(new URL(page.url()).hash).toBe("#lista");
  await page.setViewportSize({ width: 390, height: 844 });
  const select = page.getByLabel("Ordenar por");
  await select.selectOption("manual");
  await expect(
    page.getByRole("button", { name: /Reordenar/ }).first(),
  ).toBeEnabled();
  await page.reload();
  await page.addScriptTag({ path: ".next-e2e/catalog-inventory-ui.js" });
  await expect(select).toHaveValue("manual");
  await expect(
    page.getByRole("button", { name: /Reordenar/ }).first(),
  ).toBeEnabled();
  await page.goBack();
  await expect(select).toHaveValue("name");
  await expect(page.locator("[data-reorder-id]")).toHaveCount(0);
  await page.goForward();
  await expect(select).toHaveValue("manual");
  await expect(
    page.getByRole("button", { name: /Reordenar/ }).first(),
  ).toBeEnabled();
  expect(new URL(page.url()).hash).toBe("#lista");
  expect(writes.posts).toHaveLength(0);
});

test("failed sort hides rows from the previous query until retry succeeds", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await mount(page, "items");
  const header = page.getByRole("columnheader", {
    name: "Artículo",
    exact: true,
  });
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect(page.locator("tbody tr").first()).toContainText("Jamón");
  fixture.failRead = true;
  await header.getByRole("button").click();
  await expect(
    page.getByText(/Actualizá la lista para volver a consultar/),
  ).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(
    page.getByText("Reintentá la consulta para ver los registros.", {
      exact: true,
    }),
  ).toBeVisible();
  fixture.failRead = false;
  await page.getByRole("button", { name: "Actualizar lista" }).click();
  await expect(header).toHaveAttribute("aria-sort", "descending");
  await expect(page.locator("tbody tr").first()).toContainText("Leche");
  expect(fixture.posts).toHaveLength(0);
});
