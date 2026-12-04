import { expect, test, type Page } from "@playwright/test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const id = "11111111-1111-4111-8111-111111111111";
const allowedCommands = new WeakMap<Page, string[]>();
let script = "";
test.beforeAll(async () => {
  const { build } = createRequire(require.resolve("tsx"))("esbuild");
  const built = await build({
    entryPoints: ["tests/helpers/workspace-query-ui.tsx"],
    write: false,
    outfile: "fixture.js",
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    loader: { ".css": "empty" },
    alias: {
      "next/image":
        require.resolve("next/dist/esm/shared/lib/image-external.js"),
      "next/dist/shared/lib/image-loader":
        require.resolve("next/dist/esm/shared/lib/image-loader.js"),
    },
    define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
  });
  script = built.outputFiles[0].text;
});
test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  page.on("request", (req) => {
    if (req.method() !== "GET")
      expect(allowedCommands.get(page) ?? []).toContain(
        new URL(req.url()).pathname,
      );
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (url.pathname === "/fixture.js")
      return route.fulfill({
        contentType: "application/javascript",
        body: script,
      });
    if (url.pathname.startsWith("/api/")) {
      expect(route.request().method()).toBe("GET");
      const row = {
        id,
        name: "Insumo fuera de página",
        code: "X",
        baseUnit: "unit",
        unitCost: null,
        revision: 1,
        class: "food",
      };
      if (url.pathname === "/api/branches/current")
        return route.fulfill({ json: { locations: [] } });
      if (url.pathname === "/api/production/orders")
        return route.fulfill({ json: { rows: [], hasMore: false } });
      if (url.pathname === "/api/modifier-groups")
        return route.fulfill({ json: [] });
      if (url.pathname === "/api/products/setup")
        return route.fulfill({
          json: {
            branch: { id: "branch" },
            locations: [],
            stations: [],
            current: null,
          },
        });
      if (url.pathname === "/api/inventory")
        return route.fulfill({
          json: {
            rows: [],
            total: 0,
            businessDate: "2026-11-10",
            asOf: "2026-11-10T12:00:00Z",
          },
        });
      if (url.pathname === "/api/inventory/" + id)
        return route.fulfill({
          json: {
            item: { itemId: id, name: row.name, baseUnit: "unit" },
            lots: { rows: [], total: 0 },
            movements: { rows: [], total: 0 },
          },
        });
      if (url.pathname.startsWith("/api/staff"))
        return route.fulfill({ json: { ready: false } });
      return route.fulfill({
        json:
          url.pathname === "/api/catalog/items/" + id
            ? { row }
            : url.pathname.startsWith("/api/catalog/items/") &&
                url.pathname.endsWith("/suppliers")
              ? { item: row, suppliers: [], presentations: [], history: [] }
              : url.pathname === "/api/preparation"
                ? {
                    rows: [],
                    counts: { pending: 0, preparing: 0, ready: 0 },
                    stations: [],
                    total: 0,
                  }
                : { rows: [], total: 0 },
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><body><script src="/fixture.js"></script></body></html>',
    });
  });
});
test("deferred branch tabs restore direct selection, reload and native history", async ({
  page,
}) => {
  await page.goto("/branch?admin=1&selectedTab=members#context");
  const members = page.getByRole("tab", { name: "Equipo y accesos" });
  await expect(members).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("heading", { name: "Equipo y accesos" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Productos" }).click();
  await expect(page).toHaveURL(/selectedTab=products#context/);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Productos de la sucursal" }),
  ).toBeVisible();
  await page.goBack();
  await expect(members).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Productos de la sucursal" }),
  ).toBeVisible();
});
test("unknown and unauthorized branch tabs use locations", async ({ page }) => {
  for (const selected of ["members", "unknown"]) {
    await page.goto("/branch?selectedTab=" + selected);
    await expect(
      page.getByRole("tab", { name: /Ubicaciones/ }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("tab", { name: "Equipo y accesos" }),
    ).toHaveCount(0);
  }
});
test("off-page item context and unsaved field survive editor history", async ({
  page,
}) => {
  await page.goto("/items?record=" + id + "&editorTab=suppliers#context");
  const tab = page.getByRole("tab", { name: /Proveedores/ });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab").first().click();
  const name = page.getByRole("textbox", { name: /Nombre/ }).last();
  await expect(name).toHaveValue("Insumo fuera de página");
  await name.fill("Borrador");
  await tab.click();
  await page.goBack();
  await expect(name).toHaveValue("Borrador");
  await page.goForward();
  await expect(tab).toHaveAttribute("aria-selected", "true");
});
test("board mobile stage restores on direct links and native history", async ({
  page,
}) => {
  await page.goto("/board?stage=ready#context");
  const ready = page.getByRole("button", { name: /Listos/ });
  await expect(ready).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /En curso/ }).click();
  await expect(page).toHaveURL(/stage=preparing#context/);
  await page.reload();
  await expect(page.getByRole("button", { name: /En curso/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.goBack();
  await expect(ready).toHaveAttribute("aria-pressed", "true");
  await page.goForward();
  await expect(page.getByRole("button", { name: /En curso/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("inventory restores off-page stock and keeps lot and movement offsets independent", async ({
  page,
}) => {
  const reads: URL[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname === "/api/inventory/" + id) reads.push(url);
  });
  await page.goto(
    "/inventory?record=" +
      id +
      "&editorTab=movements&lotOffset=100&movementOffset=200&q=filtered#detail",
  );
  await expect(
    page.getByRole("heading", { name: "Insumo fuera de página" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Movimientos" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(reads.at(-1)?.searchParams.get("lotOffset")).toBe("100");
  expect(reads.at(-1)?.searchParams.get("movementOffset")).toBe("200");
  await page.getByRole("button", { name: "Cerrar detalle" }).click();
  await expect(page).toHaveURL(/\?q=filtered#detail$/);
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Movimientos" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
test("fixed embeddings ignore unrelated editor and work tab keys", async ({
  page,
}) => {
  await page.goto("/work?fixed=1&workTab=preparation&selectedTab=history");
  await expect(
    page.getByRole("heading", { name: "Producción", exact: true }),
  ).toBeVisible();
  await page.goto("/fixed-recipe?editorTab=cost&selectedTab=history");
  await expect(
    page.getByRole("heading", { name: "Cómo se prepara" }),
  ).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
});
test("new recipe restores editor without posting; a new item keeps dependent tabs disabled", async ({
  page,
}) => {
  await page.goto(
    "/recipes?record=new&editorTab=preparation&selectedTab=preparation",
  );
  await expect(
    page.getByRole("tab", { name: "Preparación", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByLabel(/Observaciones para el equipo/).fill("Mantener nota");
  await page.getByRole("tab", { name: "Receta", exact: true }).click();
  await page.goBack();
  await expect(page.getByLabel(/Observaciones para el equipo/)).toHaveValue(
    "Mantener nota",
  );
  await page.goto("/items?record=new&editorTab=suppliers");
  await expect(page.getByRole("tab", { name: "Proveedores" })).toBeDisabled();
  await expect(
    page.getByRole("tab", { name: "Datos del artículo" }),
  ).toHaveAttribute("aria-selected", "true");
});

test("typed search replaces the current entry and resets only its page", async ({
  page,
}) => {
  await page.goto("/items?q=one&offset=100&other=keep#context");
  const search = page.getByRole("textbox", { name: /Buscar/ }).first();
  await expect(search).toHaveValue("one");
  const historyLength = await page.evaluate(() => history.length);
  await search.fill("two");
  await expect(page).toHaveURL(/q=two&other=keep#context/);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
});

for (const fixture of [
  { path: "/items", query: "?record=" + id, label: /Nombre/i },
  {
    path: "/recipes",
    query: "?record=new&editorTab=preparation",
    label: /Observaciones para el equipo/i,
  },
  {
    path: "/recipes",
    query: "?record=new&recipeMode=configurable&editorTab=preparation",
    label: /Observaciones para el equipo/i,
  },
]) {
  test(
    "record history retains draft " + fixture.path + fixture.query,
    async ({ page }) => {
      await page.goto(fixture.path);
      await page.evaluate(
        (query) => history.pushState(null, "", query),
        fixture.query,
      );
      const field = page
        .getByRole("dialog")
        .getByRole("textbox", { name: fixture.label })
        .last();
      await field.fill("Borrador local");
      const recipe = fixture.path === "/recipes";
      const configurable = fixture.query.includes("configurable");
      const qty = page.getByRole("textbox", {
        name: configurable ? "Cantidad de componente 1" : "Cantidad 1.1",
        exact: true,
      });
      if (recipe) {
        await page.getByRole("tab", { name: "Receta", exact: true }).click();
        if (configurable)
          await page
            .getByRole("button", {
              name: "Agregar ingrediente o descartable",
              exact: true,
            })
            .click();
        await qty.fill("9");
        await page.goBack();
        await expect(field).toHaveValue("Borrador local");
      }
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.goForward();
      await expect(field).toHaveValue("Borrador local");
      if (recipe) {
        await page.getByRole("tab", { name: "Receta", exact: true }).click();
        await expect(qty).toHaveValue("9");
        await page.goBack();
      }
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.goBack();
      await expect(field).toBeVisible();
      await expect(field).not.toHaveValue("Borrador local");
    },
  );
}

const other = "22222222-2222-4222-8222-222222222222";
test("production history selects the requested recipe and restores its quantity", async ({
  page,
}) => {
  await page.route("**/api/recipes/*", (route) => {
    const recipeId = new URL(route.request().url()).pathname.split("/").at(-1);
    return route.fulfill({
      json: {
        id: recipeId,
        versionId: recipeId,
        name: recipeId === id ? "Plan A" : "Plan B",
        kind: "preparation",
        revision: 1,
        baseUnit: "unit",
        yieldQuantity: "3",
        lines: [],
      },
    });
  });
  await page.route("**/api/production/assignees", (r) =>
    r.fulfill({ json: [{ id: "user", name: "Ana" }] }),
  );
  await page.goto("/production");
  await page.evaluate(
    (url) => history.pushState(null, "", url),
    "?recipe=" + id,
  );
  const amount = page.getByRole("textbox", { name: /Cantidad prevista/ });
  await amount.fill("17");
  const notes = page.getByRole("textbox", {
    name: /Indicaciones para el responsable/,
  });
  await notes.fill("Planificar A");
  const assignee = page.getByRole("combobox", {
    name: "Responsable",
    exact: true,
  });
  await assignee.fill("Ana");
  await page.getByRole("option", { name: "Ana" }).click();
  await page.evaluate(
    (url) => history.pushState(null, "", url),
    "?recipe=" + other,
  );
  await expect(
    page.getByRole("combobox", { name: "Preparación", exact: true }).first(),
  ).toHaveValue("Plan B");
  await expect(amount).not.toHaveValue("17");
  await amount.fill("22");
  await page.goBack();
  await expect(amount).toHaveValue("17");
  await page.goBack();
  await expect(amount).toHaveCount(0);
  await page.goForward();
  await expect(amount).toHaveValue("17");
  await expect(notes).toHaveValue("Planificar A");
  await expect(assignee).toHaveValue("Ana");
});
test("branch history isolates member roles", async ({ page }) => {
  await page.route("**/api/branches", (r) =>
    r.fulfill({
      json: {
        rows: ["a", "b"].map((id) => ({
          id,
          name: id,
          code: id,
          timeZone: "UTC",
          revision: 1,
        })),
      },
    }),
  );
  await page.route("**/members", (r) =>
    r.fulfill({
      json: {
        rows: [
          {
            id: "user",
            name: "Ana",
            role: "staff",
            enabled: true,
            catalogManager: false,
          },
        ],
      },
    }),
  );
  await page.goto("/branches?branch=a&selectedTab=members");
  const role = page.getByRole("combobox", { name: /Rol en el local/ });
  await expect(role).toHaveValue("staff");
  await page.evaluate(() =>
    history.pushState(null, "", "?branch=b&selectedTab=members"),
  );
  await expect(page.getByText("b", { exact: true }).first()).toBeVisible();
  await role.selectOption("manager");
  await page.goBack();
  await expect(role).toHaveValue("staff");
  await page.goForward();
  await expect(role).toHaveValue("manager");
});
for (const mode of ["config", "seed"]) {
  test(
    "purchase item history reconstructs canceled " + mode,
    async ({ page }) => {
      await page.route("**/api/procurement/orders", (r) =>
        r.fulfill({ json: { available: true, orders: [] } }),
      );
      await page.route("**/api/inventory/supply-alerts", (r) =>
        r.fulfill({
          json: {
            available: true,
            alerts: [],
            policies: [],
            items: [{ id, name: "Semilla", baseUnit: "unit" }],
          },
        }),
      );
      await page.goto("/purchases?item=" + id + "&" + mode + "=1");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const quantity = dialog.getByRole("textbox", {
        name: mode === "seed" ? /Cantidad a pedir/ : /Consumo diario estimado/,
      });
      const original = await quantity.inputValue();
      await quantity.fill("87");
      if (mode === "seed")
        await expect(
          dialog.getByRole("heading", { name: "Semilla", exact: true }),
        ).toBeVisible();
      await dialog
        .getByRole("button", { name: mode === "seed" ? "Cancelar" : /Cerrar/ })
        .first()
        .click();
      await expect(page).not.toHaveURL(/item=/);
      await expect(dialog).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(/item=/);
      await expect(dialog).toBeVisible();
      await expect(quantity).toHaveValue(original);
      if (mode === "seed")
        await expect(
          dialog.getByRole("heading", { name: "Semilla", exact: true }),
        ).toBeVisible();
    },
  );
}
test("purchase order history isolates reschedule and advance drafts", async ({
  page,
}) => {
  const orders = [id, other].map((orderId, i) => ({
    id: orderId,
    revision: i + 1,
    supplierId: orderId,
    supplierName: "Proveedor " + i,
    state: "ordered",
    orderedOn: "2026-10-10",
    lines: [],
    receipts: [],
    financial: {
      available: true,
      advancedAmount: "0",
      appliedAmount: "0",
      availableAmount: "0",
      advances: [],
    },
  }));
  await page.route("**/api/procurement/orders", (r) =>
    r.fulfill({ json: { available: true, orders } }),
  );
  await page.goto("/purchases?order=" + id);
  await expect(
    page.getByRole("heading", { name: "Proveedor 0" }),
  ).toBeVisible();
  await page.evaluate(
    (url) => history.pushState(null, "", url),
    "?order=" + other,
  );
  await page.getByRole("button", { name: "Actualizar fecha" }).click();
  const reason = page.getByRole("textbox", { name: /Motivo del cambio/ });
  await reason.fill("Entrega B");
  await page
    .getByRole("button", { name: "Registrar anticipo al proveedor" })
    .click();
  const amount = page.getByRole("textbox", { name: /Importe|Monto/ });
  await amount.fill("125");
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Proveedor 0" }),
  ).toBeVisible();
  await expect(reason).toHaveCount(0);
  await page.goForward();
  await expect(reason).toHaveValue("Entrega B");
  await expect(amount).toHaveValue("125");
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/catalog/payment-methods?**", (r) =>
    r.fulfill({
      json: { rows: [{ id, name: "Tarjeta", kind: "card" }], total: 1 },
    }),
  );
  allowedCommands.set(page, ["/api/procurement/orders/" + other + "/advances"]);
  await page.route("**/api/procurement/orders/*/advances", async (r) => {
    posted.push({
      url: new URL(r.request().url()).pathname,
      body: r.request().postDataJSON(),
    });
    await gate.promise;
    await r.fulfill({ json: { result: { id: "advance" } } });
  });
  await page
    .getByRole("combobox", { name: /Medio del anticipo/ })
    .fill("Tarjeta");
  await page.getByRole("option", { name: /Tarjeta/ }).click();
  await page.getByRole("button", { name: "Confirmar anticipo" }).click();
  await expect.poll(() => posted.length).toBe(1);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp("order=" + id));
  await expect(
    page.getByRole("heading", { name: "Proveedor 1", exact: true }),
  ).toBeVisible();
  expect(posted[0]).toMatchObject({
    url: "/api/procurement/orders/" + other + "/advances",
    body: { amount: "125", supplierId: other, expectedRevision: 2 },
  });
  gate.resolve();
  await expect(
    page.getByRole("heading", { name: "Proveedor 0" }),
  ).toBeVisible();
  expect(posted).toHaveLength(1);
});

test("product photo removal draft belongs to its product across record history", async ({
  page,
}) => {
  await page.route("**/api/catalog/products/" + id, (r) =>
    r.fulfill({
      json: {
        row: {
          id,
          name: "Producto con foto",
          code: "F",
          kind: "individual",
          revision: 1,
          imageAssetId: other,
        },
      },
    }),
  );
  await page.goto("/products");
  await expect(
    page.getByRole("textbox", { name: /Buscar/ }).first(),
  ).toBeVisible();
  await page.evaluate(
    (url) => history.pushState(null, "", url),
    "?record=" + id,
  );
  const remove = page.getByRole("button", { name: "Quitar foto" });
  await remove.click();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("button", { name: "Subir foto" })).toBeVisible();
  await expect(remove).toHaveCount(0);
});

test("branch address draft reopens only for its branch", async ({ page }) => {
  await page.route("**/api/branches", (r) =>
    r.fulfill({
      json: {
        rows: ["a", "b"].map((id) => ({
          id,
          name: id,
          code: id,
          timeZone: "UTC",
          revision: 1,
        })),
      },
    }),
  );
  await page.route("**/address", (r) =>
    r.fulfill({ json: { ready: true, address: null } }),
  );
  await page.goto("/branches?branch=a");
  await expect(
    page.getByRole("button", { name: "Agregar dirección" }),
  ).toBeEnabled();
  await page.evaluate(() => history.pushState(null, "", "?branch=b"));
  await expect(page.getByText("b", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Agregar dirección" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("de b");
  await page.getByText("Ajuste avanzado del punto").click();
  const latitude = dialog.getByRole("spinbutton", { name: /Latitud/ });
  await latitude.fill("-31");
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await page.goForward();
  await expect(dialog).toContainText("de b");
  await expect(latitude).toBeVisible();
  await expect(latitude).toHaveValue("-31");
});

test("catalog history restores only the authorized record's draft", async ({
  page,
}) => {
  await page.route("**/api/catalog/items/" + other, (r) =>
    r.fulfill({
      json: {
        row: {
          id: other,
          name: "Segundo insumo",
          code: "B",
          baseUnit: "unit",
          unitCost: null,
          revision: 2,
          class: "food",
        },
      },
    }),
  );
  await page.goto("/items?record=" + id);
  const field = page
    .getByRole("dialog")
    .getByRole("textbox", { name: /Nombre/ })
    .last();
  await field.fill("Borrador A");
  await page.evaluate(
    (url) => history.pushState(null, "", url),
    "?record=" + other,
  );
  await expect(field).toHaveValue("Segundo insumo");
  await field.fill("Borrador B");
  await page.goBack();
  await expect(field).toHaveValue("Borrador A");
  await page.goForward();
  await expect(field).toHaveValue("Borrador B");
  await page.goBack();
  await expect(field).toHaveValue("Borrador A");
  await page.route("**/api/catalog/items/" + other, (r) =>
    r.fulfill({ status: 404, json: { error: "Registro no disponible" } }),
  );
  await page.goForward();
  await expect(page.getByText("Registro no disponible").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

const third = "33333333-3333-4333-8333-333333333333";
async function selectOption(page: Page, label: RegExp, name: string) {
  const picker = page.getByRole("combobox", { name: label }).first();
  await picker.fill(name);
  await page
    .getByRole("option", { name: new RegExp(name) })
    .first()
    .click();
}
function recipeDetail(recipeId: string, name: string, kind = "product") {
  return {
    id: recipeId,
    targetId: recipeId,
    versionId: recipeId,
    versions: [{ id: recipeId, version: 1, createdAt: "2026-12-01" }],
    cost: null,
    name,
    kind,
    compositionModel: "standard",
    revision: 1,
    baseUnit: "unit",
    yieldQuantity: "3",
    notes: "",
    preparation: { steps: [], observations: "" },
    lines: [
      {
        id: third,
        optional: false,
        options: [
          {
            id: third,
            itemId: third,
            name: "Té",
            quantity: "1",
            wastePercent: "0",
            baseUnit: "unit",
          },
        ],
      },
    ],
  };
}
async function catalogOptions(page: Page) {
  for (const [entity, name, key] of [
    ["products", "Bebida", id],
    ["items", "Té", third],
    ["suppliers", "Proveedor local", other],
  ]) {
    await page.route("**/api/catalog/" + entity + "?**", (r) =>
      r.fulfill({
        json: {
          rows: [
            {
              id: key,
              name,
              revision: 1,
              baseUnit: "unit",
              recipeUsable: true,
              purchasable: true,
              stockTracked: true,
            },
          ],
          total: 1,
        },
      }),
    );
  }
}
test("rejected assignment keeps a different recipe plan after starting an existing order", async ({
  page,
}) => {
  const endpoint = "/api/production/orders";
  const order = {
    id: third,
    name: "Preparación pendiente",
    revision: 4,
    state: "planned",
    plannedQuantity: "2",
    baseUnit: "unit",
    components: [],
    events: [],
    lots: [],
    location: "Cocina",
    assignedTo: "user",
    assignee: "Ana",
    scheduledFor: null,
  };
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  allowedCommands.set(page, [endpoint, endpoint + "/" + third]);
  await page.route("**/api/production/orders**", async (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({ json: { rows: [order], hasMore: false } });
    const url = new URL(r.request().url()).pathname;
    posted.push({ url, body: r.request().postDataJSON() });
    return url === endpoint
      ? r.fulfill({ status: 422, json: { error: "Asignación rechazada" } })
      : r.fulfill({ json: { ...order, state: "confirmed", revision: 5 } });
  });
  await page.route("**/api/identity/policy", (r) =>
    r.fulfill({ json: { required: false } }),
  );
  await page.route("**/api/branches/current", (r) =>
    r.fulfill({ json: { locations: [{ id: third, name: "Cocina" }] } }),
  );
  await page.route("**/api/production/assignees", (r) =>
    r.fulfill({ json: [{ id: "user", name: "Ana" }] }),
  );
  await page.route("**/api/recipes/*", (r) => {
    const key = new URL(r.request().url()).pathname.split("/").at(-1)!;
    return r.fulfill({
      json: {
        ...recipeDetail(key, key === id ? "Plan A" : "Plan B", "preparation"),
        lines: [],
      },
    });
  });
  await page.goto("/production?recipe=" + id);
  const panel = page.getByRole("region", { name: "Planificar producción" });
  await selectOption(page, /^Responsable$/, "Ana");
  await panel.getByLabel(/Debe estar listo para/).fill("2026-12-10T12:00");
  await panel.getByLabel(/Lugar de preparación/).selectOption(third);
  await panel.getByRole("button", { name: "Asignar producción" }).click();
  await expect(page.getByText("Asignación rechazada").first()).toBeVisible();
  await page.evaluate(
    (url) => history.pushState(null, "", url),
    "?recipe=" + other,
  );
  await expect(
    panel.getByRole("combobox", { name: "Preparación", exact: true }),
  ).toHaveValue("Plan B");
  const qty = panel.getByRole("textbox", {
    name: "Cantidad prevista",
    exact: true,
  });
  await qty.fill("19");
  await page
    .getByRole("button", { name: "Iniciar preparación", exact: true })
    .click();
  await expect.poll(() => posted.length).toBe(2);
  await expect(
    page.getByText(/Orden actualizada correctamente/).first(),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp("recipe=" + other));
  await expect(qty).toHaveValue("19");
  expect(posted[0]).toMatchObject({
    url: endpoint,
    body: { order: { recipeVersionId: id } },
  });
  expect(posted[1]).toMatchObject({
    url: endpoint + "/" + third,
    body: { start: { expectedRevision: 4 } },
  });
});

for (const flow of ["needs", "receipts", "seed"] as const) {
  test(
    "purchase completion preserves " +
      flow +
      " history and the originating draft scope",
    async ({ page }) => {
      const gate = Promise.withResolvers<void>();
      const posted: Record<string, unknown>[] = [];
      const endpoint = "/api/procurement/orders";
      const order = {
        id: third,
        supplierId: other,
        supplierName: "Proveedor local",
        revision: 1,
        state: "draft",
        orderedOn: "2026-12-04",
        expectedOn: null,
        lines: [],
        receipts: [],
      };
      allowedCommands.set(page, [endpoint]);
      await catalogOptions(page);
      await page.route("**/api/inventory/supply-alerts", (r) =>
        r.fulfill({
          json: { available: true, policies: [], alerts: [], items: [] },
        }),
      );
      await page.route("**/api/procurement/orders", async (r) => {
        if (r.request().method() === "GET")
          return r.fulfill({
            json: { available: true, orders: posted.length ? [order] : [] },
          });
        posted.push(r.request().postDataJSON());
        await gate.promise;
        return r.fulfill({ json: { result: order } });
      });
      const seedUrl = "/purchases?seed=1&item=" + id;
      await page.goto(
        flow === "seed"
          ? seedUrl
          : "/purchases?selectedTab=" + flow + "&item=" + other,
      );
      const dialog = page.getByRole("dialog");
      if (flow === "seed")
        await dialog
          .getByRole("button", { name: "Cancelar", exact: true })
          .click();
      await page
        .getByRole("button", { name: "Nuevo pedido", exact: true })
        .click();
      const manualUrl = page.url();
      const notes = dialog.getByRole("textbox", { name: /Notas/ });
      await notes.fill("Manual sin mezclar");
      if (flow === "seed") {
        await page.goBack();
        await expect(page).toHaveURL(new RegExp("item=" + id));
        await expect(
          dialog.getByRole("heading", { name: "Semilla" }),
        ).toBeVisible();
        await expect(notes).toHaveValue("");
        await notes.fill("Pedido sembrado");
      } else {
        await selectOption(page, /^Insumo$/, "Té");
      }
      await selectOption(page, /^Proveedor$/, "Proveedor local");
      await dialog.getByRole("textbox", { name: /Cantidad a pedir/ }).fill("7");
      await dialog
        .getByRole("button", { name: "Guardar borrador", exact: true })
        .click();
      await expect.poll(() => posted.length).toBe(1);
      if (flow !== "seed") {
        await page.goBack();
        await expect(page).toHaveURL(
          new RegExp("selectedTab=" + flow + "&item=" + other),
        );
      }
      gate.resolve();
      if (flow !== "seed") {
        await expect(
          page.getByRole("tab", {
            name: flow === "needs" ? "Para comprar" : "Recepciones",
          }),
        ).toHaveAttribute("aria-selected", "true");
        await expect(page).toHaveURL(
          new RegExp("selectedTab=" + flow + "&item=" + other),
        );
        await expect(dialog).toHaveCount(0);
      } else {
        await expect(page).toHaveURL(new RegExp("order=" + third));
        await expect(
          dialog.getByRole("heading", { name: "Detalle del pedido" }),
        ).toBeVisible();
        await page.evaluate(
          (url) => history.pushState(null, "", url),
          manualUrl,
        );
        await expect(notes).toHaveValue("Manual sin mezclar");
        await page.evaluate((url) => history.pushState(null, "", url), seedUrl);
        await expect(notes).toHaveValue("");
        await expect(
          dialog.getByRole("textbox", { name: /Cantidad a pedir/ }),
        ).toHaveValue("3");
      }
      expect(posted).toHaveLength(1);
      expect(posted[0]).toMatchObject({
        notes: flow === "seed" ? "Pedido sembrado" : "Manual sin mezclar",
        supplierId: other,
        lines: [{ itemId: flow === "seed" ? id : third, quantity: "7" }],
      });
    },
  );
}
for (const lost of [false, true]) {
  test(
    lost
      ? "recipe retry completes A while B remains requested"
      : "new product completion leaves the requested preparation editor",
    async ({ page }) => {
      const gate = Promise.withResolvers<void>();
      const posted: Record<string, unknown>[] = [];
      allowedCommands.set(page, ["/api/recipes"]);
      await catalogOptions(page);
      await page.route("**/api/recipes/*", (r) => {
        const key = new URL(r.request().url()).pathname.split("/").at(-1)!;
        return r.fulfill({
          json: recipeDetail(key, key === id ? "Receta A" : "Receta B"),
        });
      });
      await page.route("**/api/recipes", async (r) => {
        posted.push(r.request().postDataJSON());
        if (lost && posted.length === 1) return r.abort("failed");
        await gate.promise;
        return r.fulfill({ json: recipeDetail(id, "Receta A") });
      });
      const destination = lost
        ? "?record=" + other
        : "?record=new&selectedTab=preparation&editorTab=preparation";
      await page.goto("/recipes" + destination);
      const dialog = page.getByRole("dialog");
      const note = dialog.getByRole("textbox", {
        name: lost ? "Cantidad 1.1" : /Observaciones para el equipo/,
      });
      const destinationValue = lost ? "12" : "Borrador del destino";
      await note.fill(destinationValue);
      await page.evaluate(
        (q) => history.pushState(null, "", q),
        lost ? "?record=" + id : "?record=new",
      );
      if (!lost) {
        await selectOption(page, /^Producto$/, "Bebida");
        await selectOption(page, /Ingrediente o descartable 1.1/, "Té");
      }
      const qty = dialog.getByRole("textbox", {
        name: "Cantidad 1.1",
        exact: true,
      });
      await qty.fill("4");
      await dialog
        .getByRole("button", { name: "Guardar receta", exact: true })
        .click();
      await expect.poll(() => posted.length).toBe(1);
      if (lost)
        await expect(
          dialog.getByRole("button", { name: /Reintentar mismo envío/ }),
        ).toBeEnabled();
      await page.goBack();
      await expect(page).toHaveURL("/recipes" + destination);
      if (lost) {
        await page
          .getByRole("button", { name: /Reintentar mismo envío/ })
          .first()
          .click();
        await expect.poll(() => posted.length).toBe(2);
        expect(posted[1]).toEqual(posted[0]);
      }
      gate.resolve();
      await expect(page.getByText(/Receta guardada/).first()).toBeAttached();
      await expect(page).toHaveURL("/recipes" + destination);
      await expect(note).toHaveValue(destinationValue);
      expect(posted[0]).toMatchObject({
        kind: "product",
        targetId: id,
        lines: [{ options: [{ itemId: third, quantity: "4" }] }],
        ...(lost ? { id, revision: 1 } : {}),
      });
    },
  );
}
