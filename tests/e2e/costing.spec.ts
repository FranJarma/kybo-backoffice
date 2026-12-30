import { replacementImpact } from "../../src/modules/pricing/replacement-impact";
import { strToU8, zipSync } from "fflate";
import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import type { CostSnapshot } from "@/modules/pricing/recipe-analysis";
const require = createRequire(import.meta.url);

test("admin simulates BOB, local costs and selling price before a single versioned save", async ({
  page,
}) => {
  const snapshot: CostSnapshot = {
    branchId: "branch",
    branchName: "Local",
    revision: 1,
    history: [],
    methods: [{ id: "cash", name: "Efectivo", percent: "0.00" }],
    overhead: {
      month: "2026-12",
      budgetTotal: "1000000.00",
      expectedUnits: 2000,
      iibbRate: "2.00",
    },
    settings: {
      rate: "168",
      pearlsBobPerKg: "82,50",
      target: "20",
      boxPrice: "150000",
      pedidosya: "",
      ubereats: "",
      shipments: [
        {
          boxes: "5",
          large: "2",
          free: "1",
          purchaseRate: "168",
          freight: "390000",
          totalBob: "4700",
          lines: [
            {
              itemId: "cup",
              amount: "2600",
              currency: "BOB",
              quantity: "1000",
            },
            {
              itemId: "all-pearls",
              amount: "",
              currency: "BOB",
              quantity: "24",
            },
          ],
        },
      ],
    },
    items: [
      {
        id: "mango",
        name: "Perlas de mango",
        unit: "g",
        cost: "10.000000",
        pack: "pearls",
        source: "inventory",
      },
      {
        id: "cup",
        name: "Vaso",
        unit: "unit",
        cost: "390.000000",
        pack: "cup",
        source: "reference",
      },
      {
        id: "milk",
        name: "Leche",
        unit: "ml",
        cost: "1.350000",
        source: "inventory",
      },
    ],
    products: [
      {
        id: "latte",
        name: "Latte",
        vatRate: "21.00",
        channels: [{ id: "counter", enabled: true, finalBase: "1500.00" }],
        recipe: {
          recipeVersionId: "v",
          revision: 1,
          model: "configurable",
          groups: [],
          yieldQuantity: "1.000000",
          fixed: [
            {
              itemId: "milk",
              name: "Leche",
              baseUnit: "ml",
              quantity: "200.000000",
              archived: false,
            },
            {
              itemId: "cup",
              name: "Vaso",
              baseUnit: "unit",
              quantity: "1.000000",
              archived: false,
            },
          ],
        },
      },
    ],
  };
  const file = ".next-e2e/costing-ui.js";
  await mkdir(".next-e2e", { recursive: true });
  await createRequire(require.resolve("tsx"))("esbuild").build({
    entryPoints: ["tests/helpers/costing-ui.tsx"],
    outfile: file,
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
  });
  const writes: unknown[] = [];
  const reports: unknown[] = [];
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (
      url.pathname === "/__costing" ||
      url.pathname === "/products/ingredients/costs"
    )
      return route.fulfill({
        contentType: "text/html",
        body:
          '<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body><div id="root"></div><script id="snapshot" type="application/json">' +
          JSON.stringify(snapshot) +
          "</script></body></html>",
      });
    if (url.pathname === "/api/finance/invoices") {
      if (url.searchParams.has("consumption")) {
        const day = url.searchParams.get("from") ?? "2026-12-22";
        const end = url.searchParams.get("to") ?? day;
        const first = { phase: "opening", day, qty: "5000.000000" };
        return route.fulfill({
          json: {
            today: "2026-12-29",
            latestReport: end,
            catalog: ["milk", "cup", "mango"],
            days:
              day === end
                ? [{ day, rows: [{ name: "Latte", units: 100 }] }]
                : [
                    { day, rows: [{ name: "Latte", units: 50 }] },
                    { day: "2026-12-25", rows: [] },
                    { day: end, rows: [{ name: "Latte", units: 50 }] },
                  ],
            measurements: [
              {
                id: "milk",
                unit: "ml",
                from: day,
                to: end,
                first,
                last: { day: end, phase: "closing", qty: "102000.000000" },
                bought: "120000.000000",
                made: "0.000000",
                waste: "500.000000",
                internal: "0.000000",
                used: "23000.000000",
                thresholds: null,
                problem: "",
              },
              {
                id: "cup",
                unit: "unit",
                from: day,
                to: null,
                first: { ...first, qty: "950.000000" },
                last: null,
                bought: "0.000000",
                made: null,
                waste: null,
                internal: null,
                used: null,
                thresholds: null,
                problem: "Falta otro conteo",
              },
            ],
          },
        });
      }
      const purchase = {
        id: "milk-receipt",
        day: "2026-12-20",
        vendor: "Lechería",
        number: "A-01",
        historical: false,
        photoId: null,
        price: "1700.000000",
        line: {
          itemId: "milk",
          name: "Leche",
          baseQuantity: "12000.000000",
          unit: "ml",
          freight: "120.00",
          amount: "20280.00",
        },
      };
      if (url.searchParams.has("options"))
        return route.fulfill({
          json: {
            today: "2026-12-23",
            vendors: [],
            locations: [],
            purchasable: ["milk"],
          },
        });
      if (url.searchParams.has("history"))
        return route.fulfill({
          json: [
            {
              ...purchase,
              kind: "receipt",
              total: "20400.00",
              shipping: "120.00",
              lines: [purchase.line],
            },
          ],
        });
      if (url.searchParams.has("ingredient"))
        return route.fulfill({
          json: {
            id: url.searchParams.get("ingredient"),
            unit: "ml",
            revision: 1,
            month: "2026-12",
            purchases: [purchase],
            average: "1700.000000",
            stock: "12000.000000",
            quotes: [],
            revisions: [],
          },
        });
    }
    if (url.pathname === "/api/finance/invoices")
      return route.fulfill({
        json: {
          from: "2026-05-01",
          to: "2026-05-02",
          today: "2026-12-23",
          groups: [],
          units: 0,
          links: [],
          days: 0,
          invoices: [],
          counts: [],
        },
      });
    if (url.pathname === "/api/finance/fudo") {
      if (url.searchParams.get("projection") === "terminal") {
        return route.fulfill({
          json:
            req.method() === "POST"
              ? { ...req.postDataJSON(), revision: 2 }
              : {
                  revision: 1,
                  settings: {
                    since: "2026-12-09",
                    debitTerm: "2",
                    creditTerm: "2",
                    rates: {
                      debit: "2,99",
                      credit: "5,49",
                      qr: "0,80",
                      vat: "21",
                    },
                  },
                },
        });
      }
      if (url.searchParams.get("projection") === "supplies")
        return route.fulfill({
          json: [
            {
              id: "milk",
              purchasable: true,
              size: "12000.000000",
              available: "9000.000000",
              today: "2026-05-03",
              supplier: "Lechería",
            },
            {
              id: "cup",
              purchasable: true,
              size: "1000.000000",
              available: "150.000000",
            },
          ],
        });
      if (url.searchParams.get("projection") === "period") {
        const selected = url.searchParams.get("period");
        if (selected === "previous")
          return route.fulfill({
            json: {
              today: "2026-05-02",
              from: "2026-04-01",
              to: "2026-04-30",
              productDates: [],
              salesDates: [],
              calendarDays: 30,
              days: 0,
              units: 0,
              gross: "0.00",
              groups: [],
              links: [],
              recorded: null,
              tickets: null,
              ticket: null,
              trend: [],
              costs: [],
            },
          });
        if (selected === "custom")
          return route.fulfill({
            json: {
              today: "2026-05-02",
              from: url.searchParams.get("from"),
              to: url.searchParams.get("to"),
              productDates: ["2026-05-01"],
              salesDates: ["2026-05-01"],
              calendarDays: 1,
              days: 1,
              units: 50,
              gross: "90000.00",
              groups: [
                { name: "Latte", amount: 8800000, units: 49 },
                {
                  name: "Helado sin carta",
                  amount: 200000,
                  units: 1,
                  link: "",
                  history: {
                    cost: "520.000000",
                    vatRate: "21.00",
                    estimated: true,
                    note: "Vaso y cuchara",
                  },
                },
              ],
              links: [],
              costs: [],
              recorded: {
                from: "2026-05-01",
                to: "2026-05-01",
                tickets: 30,
                gross: "90000.00",
                ticket: "3000.00",
              },
              tickets: 30,
              ticket: "3000.00",
              trend: [{ day: "2026-05-01", gross: "90000.00", tickets: 30 }],
            },
          });
      }
      if (["week", "period"].includes(url.searchParams.get("projection") ?? ""))
        return route.fulfill({
          json: {
            from:
              url.searchParams.get("period") === "7d"
                ? "2026-04-26"
                : url.searchParams.get("period") === "30d"
                  ? "2026-04-03"
                  : "2026-05-01",
            to: "2026-05-02",
            today: "2026-05-02",
            costs: [],
            gross: "150000.00",
            productDates: ["2026-05-01", "2026-05-02"],
            salesDates: ["2026-05-01", "2026-05-02"],
            calendarDays:
              url.searchParams.get("period") === "7d"
                ? 7
                : url.searchParams.get("period") === "30d"
                  ? 30
                  : 2,
            days: 2,
            units: 100,
            groups: [{ name: "Latte", amount: 15000000, units: 100 }],
            ...(url.searchParams.get("period") === "7d"
              ? {
                  payments: {
                    since: "2026-05-01",
                    reconciled: true,
                    pending: "0.00",
                    fee: "1000.00",
                    charge: "1210.00",
                    vat: "210.00",
                    processed: "125000.00",
                    sales: "150000.00",
                    differences: [],
                  },
                }
              : {}),
            links: [],
            tickets: 50,
            ticket: "3000.00",
            trend: [
              { day: "2026-05-01", gross: "90000.00", tickets: 30 },
              { day: "2026-05-02", gross: "60000.00", tickets: 20 },
            ],
            recorded: {
              from: "2026-05-01",
              to: "2026-05-02",
              tickets: 50,
              ticket: "3000.00",
              gross: "150000.00",
            },
          },
        });
      if (req.method() === "GET") return route.fulfill({ json: [] });
      const data = req.postDataJSON();
      reports.push(data);
      return route.fulfill({
        json: {
          ...data,
          header: {
            kind: "products",
            from: "2026-05-01",
            to: "2026-05-02",
            units: 3,
            amount: 1200000,
            id: "saved",
            revision: 1,
          },
        },
      });
    }
    if (url.pathname === "/api/finance/costing" && req.method() === "POST")
      return route.fulfill({
        json: {
          ...replacementImpact(snapshot, req.postDataJSON().settings),
          confirmation: "a".repeat(64),
        },
      });
    if (url.pathname !== "/api/finance/costing" || req.method() !== "PUT")
      return route.abort();
    writes.push(req.postDataJSON());
    return route.fulfill({
      json: { revision: 2, rate: "180", updatedAt: "2026-12-18T12:00:00Z" },
    });
  });
  await page.goto("/__costing");
  await page.addScriptTag({ path: file });
  const summary = page.getByRole("region", {
    name: "Rentabilidad del negocio",
  });
  await expect(page.getByRole("tab")).toHaveText([
    "Rentabilidad",
    "Productos y precios",
    "Plan de compras",
    "Control de consumo",
  ]);
  await expect(
    summary.getByRole("figure", { name: "Evolución de ventas de Fudo" }),
  ).toBeVisible();
  const filter = page.getByRole("combobox", { name: "Período de análisis" });
  const periodResult = page.getByRole("region", {
    name: "Resultado del período",
    exact: true,
  });
  const projection = page.getByRole("region", {
    name: "Proyección mensual",
    exact: true,
  });
  await expect(filter).toHaveValue("month");
  await expect(periodResult).toContainText("150.000,00");
  await expect(periodResult).toContainText("64.516,13");
  await expect(projection).toContainText("2.250.000,00");
  await expect(projection).toContainText(
    "de aporte para cubrir los gastos fijos del mes",
  );
  await expect(periodResult).toContainText(
    "de aporte para cubrir los gastos fijos del período",
  );
  await expect(
    projection.getByRole("region", {
      name: "Productos con mayor aporte estimado",
    }),
  ).toContainText("29.234,00");
  await filter.selectOption("previous");
  await expect(periodResult).toContainText("Falta el informe de Productos");
  await expect(projection).toHaveCount(0);
  await filter.selectOption("30d");
  await expect(periodResult).toContainText("2 de 30 días");
  await filter.selectOption("7d");
  await expect(periodResult).toContainText("2 de 7 días");
  const openpay = page.getByRole("region", { name: "Comisiones de Openpay" });
  await expect(openpay).toContainText("1.210,00");
  await expect(periodResult).toContainText("1.210,00");
  await openpay.getByLabel(/Descontar del costo el IVA/).check();
  await expect(periodResult).toContainText("1.000,00");
  await openpay.getByLabel(/Usar estos cobros/).uncheck();
  await expect(periodResult).not.toContainText("1.210,00");
  await periodResult.getByLabel(/Incluir gastos fijos/).check();
  await expect(periodResult).toContainText("Gastos fijos de 7 días");
  await filter.selectOption("custom");
  await page
    .getByLabel("Desde", { exact: true })
    .filter({ visible: true })
    .first()
    .fill("2026-05-02");
  await page
    .getByLabel("Hasta", { exact: true })
    .filter({ visible: true })
    .first()
    .fill("2026-05-01");
  await page.getByRole("button", { name: "Aplicar período" }).click();
  await expect(
    page.getByText(/La fecha inicial debe ser anterior/),
  ).toBeVisible();
  await page
    .getByLabel("Desde", { exact: true })
    .filter({ visible: true })
    .first()
    .fill("2026-05-01");
  await page.getByRole("button", { name: "Aplicar período" }).click();
  await expect(periodResult).toContainText("90.000,00");
  await periodResult.getByText(/Costos históricos ·/).click();
  await expect(periodResult.getByText("Vaso y cuchara")).toBeVisible();
  await expect(periodResult).toContainText("520,00");
  await expect(periodResult).not.toContainText("Resultado pendiente");
  await expect(projection).not.toContainText("unidades sin aporte");
  await expect(projection).toContainText("2.700.000,00");
  await expect(page).toHaveURL(/profitTo=2026-05-01/);
  await page
    .getByRole("tab", { name: "Productos y precios", exact: true })
    .click();
  const customCoverage = page.getByRole("region", {
    name: "Cobertura comercial de gastos fijos",
  });
  await expect(customCoverage).toContainText("49 de 50 unidades");
  await expect(customCoverage).toContainText("Cálculo parcial");
  await customCoverage
    .getByRole("button", { name: "Ver resultado con los importes vendidos" })
    .click();
  await expect(periodResult).toContainText("90.000,00");
  await expect(page).toHaveURL(/profitTo=2026-05-01/);
  await filter.selectOption("month");
  await expect(periodResult).toContainText("150.000,00");
  await page
    .getByText("Compras y consumo del período", { exact: true })
    .click();
  const audit = page.getByRole("region", { name: "Compras y consumo" });
  await expect(audit).toContainText("Sin compras registradas");
  await expect(audit).toContainText("Faltan conteos comparables");
  await expect(summary).toContainText("Pérdida estimada");
  await expect(summary).toContainText("150.000,00");
  await summary.getByRole("button", { name: "Presentar al equipo" }).click();
  const meeting = page.getByRole("dialog", { name: "Resumen para el equipo" });
  await expect(meeting).toBeVisible();
  await expect(meeting.getByRole("textbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(meeting).toBeHidden();
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const table = page.getByRole("table", {
    name: "Comparación por unidad vendida",
  });
  const list = () => tab("Productos y precios").click();
  const showDetail = async () => {
    await list();
    await table.getByRole("button", { name: "Latte", exact: true }).click();
  };
  const home = () => tab("Rentabilidad").click();
  const action = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const scenario = async () => {
    await home();
    const toggle = summary
      .locator("summary")
      .filter({ hasText: "Simular escenario" });
    if (!(await summary.getByLabel("Ticket promedio ($)").isVisible()))
      await toggle.click();
  };
  await expect(table).toHaveCount(0);
  await list();
  await expect(table).toContainText("292,34");
  const bands = page.getByRole("list", { name: "Rangos de margen de aporte" });
  await expect(bands.getByRole("listitem")).toHaveCount(5);
  await expect(bands).toContainText("Más de 65 %");
  const statusCell = (name: string) =>
    table.getByRole("cell", { name: new RegExp(name) });
  await expect(statusCell("Bajo")).toHaveClass(/bg-red-50/);
  await expect(table).not.toContainText("Aporte negativo");
  const stateFilter = page.getByLabel("Estado de rentabilidad");
  await stateFilter.selectOption("good");
  await expect(table).toHaveCount(0);
  await stateFilter.selectOption("low");
  await expect(table).toContainText("292,34");
  await stateFilter.selectOption("all");
  await expect(table).not.toContainText("objetivo");
  await expect(
    table.getByRole("columnheader", { name: "Aporte total" }),
  ).toHaveAttribute("aria-sort", "descending");
  await expect(table).not.toContainText("Markup");
  const coverage = page.getByRole("region", {
    name: "Cobertura comercial de gastos fijos",
  });
  await expect(coverage).toContainText("35.282,13");
  await expect(coverage).toContainText("29.234,00");
  await expect(coverage).toContainText("45,31 %");
  await page.getByLabel("Buscar en rentabilidad").fill("inexistente");
  await expect(coverage).toContainText("35.282,13");
  await page.getByLabel("Buscar en rentabilidad").clear();
  await action("Simulación de precios");
  await expect(page).toHaveURL(/pricing=simulation/);
  await expect(coverage).toHaveCount(0);
  await expect(table).not.toContainText("Aporte total");
  await expect(bands).toHaveCount(0);
  await expect(table).not.toContainText("Pérdida con reparto");
  const guide = page.getByRole("list", { name: "Qué significa cada estado" });
  await expect(guide.getByRole("listitem")).toHaveCount(3);
  await expect(guide).toContainText("Aporte insuficiente");
  await expect(statusCell("Aporte insuficiente")).toHaveClass(/bg-amber-50/);
  await expect(table).toContainText("292,34");
  await expect(table).toContainText("207,66");
  await table.getByRole("button", { name: "Ver cálculo de Latte" }).click();
  const shortfall = page.getByRole("dialog", {
    name: "Cómo se calcula · Latte",
  });
  await expect(shortfall).toContainText(/Faltan.*207,66.*para cubrir su parte/);
  await page.keyboard.press("Escape");
  const trial = page.getByLabel("Precio a probar de Latte");
  await trial.fill("500");
  await expect(statusCell("Aporte negativo")).toHaveClass(/bg-red-50/);
  await stateFilter.selectOption("short");
  await expect(
    page.getByText("No hay productos con esos filtros."),
  ).toBeVisible();
  await stateFilter.selectOption("loss");
  await expect(trial).toHaveValue("500");
  await stateFilter.selectOption("all");
  await trial.fill("0");
  await expect(trial).toHaveAttribute("aria-invalid", "true");
  await expect(table).toContainText("Faltan datos");
  await trial.fill("2.500,00");
  await table.getByRole("button", { name: "Ver cálculo de Latte" }).click();
  await expect(
    page.getByRole("dialog", { name: "Cómo se calcula · Latte" }),
  ).toContainText("Precio simulado");
  await page.keyboard.press("Escape");
  await expect(statusCell("Cubre su parte")).toHaveClass(/bg-emerald-50/);
  await expect(table).toContainText("Ya alcanza el 20 %");
  await page.getByLabel("Margen objetivo (%)", { exact: true }).fill("80");
  await expect(statusCell("Cubre su parte")).toHaveClass(/bg-emerald-50/);
  await expect(table).toContainText("Para lograr el 80 %");
  await page.getByLabel("Margen objetivo (%)", { exact: true }).fill("99");
  await expect(table).toContainText("Meta inalcanzable");
  await expect(statusCell("Cubre su parte")).toHaveClass(/bg-emerald-50/);
  await page.getByLabel("Margen objetivo (%)", { exact: true }).clear();
  await expect(statusCell("Cubre su parte")).toHaveClass(/bg-emerald-50/);
  await page.getByLabel("Productos previstos al mes").fill("0");
  await expect(table).toContainText("Faltan datos");
  await action("Restablecer simulación");
  await expect(trial).toHaveValue("");
  await expect(table).toContainText("Aporte insuficiente");
  await trial.fill("2500");
  await action("Rentabilidad comercial");
  await expect(coverage).toContainText("35.282,13");
  await expect(statusCell("Bajo")).toHaveClass(/bg-red-50/);
  await table.getByRole("button", { name: "Ver cálculo de Latte" }).click();
  const explanation = page.getByRole("dialog", {
    name: "Cómo se calcula · Latte",
  });
  await expect(explanation).toContainText("Venta neta");
  await expect(explanation).toContainText("Markup");
  await expect(explanation).not.toContainText("Si le asignás");
  await expect(explanation).toContainText("29.234,00");
  await page.keyboard.press("Escape");
  await scenario();
  await summary.getByRole("button", { name: "Probar sin impuestos" }).click();
  await expect(summary.getByLabel("IVA simulado (%)")).toHaveValue("0");
  await expect(summary.getByLabel("IIBB simulado (%)")).toHaveValue("0");
  await expect(summary).not.toContainText("IIBB estimado");
  await list();
  await expect(table).toContainText("577,46");
  await expect(statusCell("Mejorable")).toHaveClass(/bg-orange-100/);
  await expect(table).toContainText("57.746,00");
  await scenario();
  await summary.getByLabel("IVA simulado (%)").fill("10,5");
  await summary.getByLabel("IIBB simulado (%)").fill("4");
  await list();
  await expect(table).toContainText("380,63");
  await scenario();
  await summary.getByLabel("IVA simulado (%)").fill("101");
  await expect(summary).toContainText("tasa de IVA admitida");
  await expect(table).toHaveCount(0);
  await summary.getByRole("button", { name: "Restablecer simulación" }).click();
  await list();
  await expect(table).toContainText("292,34");
  await home();
  await expect(
    page.getByRole("button", { name: "Guardar costeo" }),
  ).toHaveCount(0);
  await page
    .getByText("Compras y consumo del período", { exact: true })
    .click();
  await audit.getByRole("button", { name: "Control de consumo" }).click();
  const control = page.getByRole("region", { name: "Control de consumo" });
  const measured = control.getByRole("row").filter({ hasText: "Leche" });
  await expect(measured).toContainText("23 L");
  await expect(measured).toContainText("20 L");
  await expect(measured).toContainText("+3 L");
  await expect(measured).toContainText("+15 %");
  await expect(measured).toContainText("4.050,00");
  await expect(control).toContainText("Falta otro conteo");
  await control.getByRole("button", { name: "Ver cálculo de Leche" }).click();
  await expect(control).toContainText("120 L");
  await control.getByRole("button", { name: /Pendientes ·/ }).click();
  await expect(measured).toHaveCount(0);
  await control.getByRole("button", { name: /Para revisar ·/ }).click();
  await expect(measured).toBeVisible();
  await control.getByLabel("Buscar insumo en consumo").fill("café");
  await expect(control).toContainText("No hay insumos para mostrar");
  await control.getByLabel("Buscar insumo en consumo").fill("");
  await control
    .locator("summary")
    .filter({ hasText: "Elegir período" })
    .click();
  await control.getByLabel("Desde", { exact: true }).fill("2026-12-24");
  await control.getByLabel("Hasta", { exact: true }).fill("2026-12-26");
  const interval = page.waitForRequest((req) =>
    req.url().includes("consumption=1&from=2026-12-24&to=2026-12-26"),
  );
  await control.getByRole("button", { name: "Comparar período" }).click();
  await interval;
  await expect(measured).toContainText("Faltan días de Fudo");
  await control
    .locator("summary")
    .filter({ hasText: "Fechas sin ventas" })
    .click();
  await control.getByLabel("Cerrado el 25/12/2026").check();
  await expect(measured).toContainText("+3 L");
  await control.getByLabel("Cerrado el 25/12/2026").uncheck();
  await expect(measured).toContainText("Faltan días de Fudo");
  await control.getByRole("button", { name: "Últimos cortes" }).click();
  await expect(measured).toBeVisible();
  await control.getByRole("button", { name: "Actualizar consumo" }).click();
  await expect(measured).toBeVisible();
  await tab("Plan de compras").click();
  const planner = page.getByRole("region", {
    name: "Simulador de compras semanales",
  });
  await expect(planner).toContainText("100 productos");
  const milkPlan = planner.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "Leche", exact: true }),
  });
  await expect(milkPlan).toContainText("20 L");
  await expect(milkPlan).toContainText("24 L");
  await expect(milkPlan.getByRole("cell").first()).toContainText("24 L");
  await expect(
    planner.getByRole("columnheader", { name: "A cubrir" }),
  ).toHaveCount(0);
  await planner.getByLabel("Mayor gasto primero").check();
  await expect(milkPlan).toContainText("32.400,00");
  await planner.getByLabel("Descontar stock utilizable").check();
  await expect(
    planner.getByRole("columnheader", { name: "A cubrir" }),
  ).toBeVisible();
  await expect(milkPlan).toContainText("16.200,00");
  await expect(milkPlan).toContainText("3 días");
  await expect(milkPlan).toContainText("Hoy");
  await planner.getByLabel("Agrupar por proveedor").check();
  await expect(
    planner.getByRole("row").filter({ hasText: "Lechería" }),
  ).toContainText("16.200,00");
  await planner.getByLabel("Disponible de Leche").fill("20");
  await expect(milkPlan).toContainText("Cubierto");
  await planner.getByLabel("Reserva extra (%)").fill("10");
  await expect(milkPlan).toContainText("22 L");
  await planner.getByLabel("Por envase de Leche").fill("5");
  await expect(milkPlan).toContainText("6.750,00");
  await planner.getByLabel("Por envase de Leche").fill("0");
  await expect(planner).toContainText("Revisá el tamaño");
  await page.getByRole("button", { name: "Actualizar ventas de Fudo" }).click();
  await expect(page.getByRole("button", { name: "Abrir Excel" })).toBeVisible();
  expect(writes).toHaveLength(0);
  await action("Registrar comprobante");
  await page.locator("summary").filter({ hasText: "Lechería" }).click();
  await page.getByRole("button", { name: "Ver impacto", exact: true }).click();
  const preview = page.getByRole("dialog", {
    name: "Impacto en la rentabilidad",
  });
  await expect(preview).toContainText("1.700,00");
  await preview.getByRole("button", { name: "Cancelar" }).click();
  await expect(preview).toBeHidden();
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Ver histórico" }).click();
  const history = page.getByRole("region", {
    name: "Histórico de costos por insumo",
  });
  await expect(history).toContainText("1.700,00");
  await expect(history).toContainText("1.350,00");
  await history.getByLabel("Probar costo por L con envío ($)").fill("1.750,50");
  await history.getByRole("button", { name: "Ver impacto del precio" }).click();
  await expect(preview).toContainText("1.750,50");
  await expect(preview).toContainText("80,10");
  await preview.getByRole("button", { name: "Cancelar" }).click();
  await expect(preview).toBeHidden();
  expect(writes).toHaveLength(0);
  await history
    .getByRole("button", { name: "Ver impacto", exact: true })
    .click();
  const approval = page.getByRole("dialog", {
    name: "Impacto en la rentabilidad",
  });
  await expect(approval).toContainText("Latte");
  await expect(approval).toContainText("992,54");
  await expect(approval).toContainText("70,00");
  await approval.getByRole("button", { name: "Cancelar" }).click();
  await expect(approval).toBeHidden();
  expect(writes).toHaveLength(0);
  await action("Volver a comprobantes");
  await scenario();
  const observedBefore = await periodResult.textContent();
  await summary.getByLabel("Ticket promedio ($)").fill("12000");
  await expect(projection).toContainText("9.000.000,00");
  expect(await periodResult.textContent()).toEqual(observedBefore);
  await expect(summary).toContainText("Ganancia estimada");
  await showDetail();
  const detail = page.getByRole("region", { name: "Análisis de la receta" });
  await expect(detail).toContainText("Margen $");
  await expect(detail).toContainText("Margen %");
  await expect(detail).toContainText("Markup %");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel de costos y fichas" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await expect(detail).toContainText("922,54");
  await expect(detail).toContainText("2.300,00");
  await page.getByRole("tab", { name: "Rentabilidad" }).click();
  await scenario();
  await expect(summary.getByLabel("Ticket promedio ($)")).toHaveValue("12000");
  await list();
  const comparison = page.getByRole("table", {
    name: "Comparación por unidad vendida",
  });
  await expect(comparison).toContainText("922,54");
  await action("Simulación de precios");
  await expect(comparison).toContainText("2.300,00");
  await comparison
    .getByRole("button", { name: "Resultado tras fijos" })
    .click();
  await expect(
    comparison.getByRole("columnheader", { name: "Resultado tras fijos" }),
  ).toHaveAttribute("aria-sort", "ascending");
  await comparison.getByRole("button", { name: "Latte", exact: true }).click();
  await expect(detail).toBeVisible();
  await action("Configuración del costeo");
  await page.getByLabel("Pesos por 1 Bs").fill("0");
  await expect(detail).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Guardar costeo" }),
  ).toBeDisabled();
  await page.getByLabel("Pesos por 1 Bs").fill("180");
  await showDetail();
  await expect(detail).toContainText("953,74");
  await action("Configuración del costeo");
  await action("Gestionar costos de ingredientes");
  await tab("Pedidos de Bolivia").click();
  await expect(page.getByText(/1.179.600,00/)).toBeVisible();
  await expect(page.getByText(/1.236.000,00/)).toBeVisible();
  const cup = page.getByRole("group", { name: "Vaso de 500 ml con tapa" });
  const pearls = page.getByRole("group", { name: /Perlas explosivas/ });
  const saveCosts = page.getByRole("button", { name: "Guardar costeo" });
  await expect(pearls).toContainText("14.850,00");
  await pearls.getByLabel("Cálculo").selectOption("final");
  await expect(saveCosts).toBeDisabled();
  await pearls.getByLabel("Precio final ($/kg)").fill("25.000");
  await expect(pearls).toContainText("25.000,00");
  await page.getByLabel("Pesos por 1 Bs").fill("168");
  await expect(pearls).toContainText("25.000,00");
  await expect(cup).toContainText("652,54");
  await pearls.getByLabel("Cálculo").selectOption("box");
  const weight = pearls.getByLabel("Peso neto por caja (kg)");
  const freight = pearls.getByLabel("Flete por caja ($)");
  await expect(weight).toHaveValue("24");
  await expect(pearls).toContainText("20.110,00");
  await expect(pearls).toContainText("6.250,00");
  await expect(pearls).toContainText("482.640,00");
  await weight.fill("0");
  await expect(saveCosts).toBeDisabled();
  await weight.fill("24");
  await freight.fill("120.000");
  await expect(pearls).toContainText("18.860,00");
  await expect(cup).toContainText("652,54");
  await expect(saveCosts).toBeEnabled();
  await freight.fill("");
  await page.getByLabel("Pesos por 1 Bs").fill("180");
  await expect(pearls).toContainText("21.100,00");
  await page.getByLabel("Pesos por 1 Bs").fill("168");
  await pearls.getByLabel("Cálculo").selectOption("shipment");
  await expect(pearls).toContainText("20.705,74");
  await expect(pearls).toContainText("Mayorista con flete estimado");
  await expect(pearls).toContainText("6.845,74");
  await pearls.getByLabel("Precio mayorista (Bs/kg)").fill("");
  await expect(saveCosts).toBeDisabled();
  await pearls.getByLabel("Precio mayorista (Bs/kg)").fill("82,50");
  await expect(saveCosts).toBeEnabled();
  await page.getByLabel("Flete nacional adicional ($)").fill("47000");
  await expect(cup).toContainText("678,54");
  await page.getByLabel("Flete nacional adicional ($)").fill("");
  await page.getByLabel("Pesos por 1 Bs").fill("180");
  await pearls.getByLabel("Cálculo").selectOption("final");
  await expect(pearls.getByLabel("Precio final ($/kg)")).toHaveValue("25.000");
  await cup.getByLabel("Cálculo").selectOption("final");
  await cup.getByLabel("Precio final ($/un.)").fill("625");
  await saveCosts.click();
  await expect(approval).toContainText("895,00");
  await expect(approval).toContainText("Precio final con envío");
  await approval.getByRole("button", { name: "Cancelar" }).click();
  expect(writes).toHaveLength(0);
  await cup.getByLabel("Cálculo").selectOption("shipment");
  await tab("Costos locales").click();
  await page.getByLabel("Precio total ($)").fill("3000");
  await page.getByLabel("Contenido (L)").fill("1,5");
  const milkRow = page.getByRole("group", { name: "Leche", exact: true });
  await expect(milkRow).toContainText("1.350,00");
  await expect(milkRow).toContainText(/Nuevo · .*2.000,00/);
  await action("Volver a configuración");
  await showDetail();
  await expect(detail).toContainText("1.083,74");
  await tab("Plan de compras").click();
  await page
    .getByText("Simular frecuencia de compra y flete de Bolivia")
    .click();
  await page.getByLabel("Segundo flete ($)").fill("240000");
  await page.getByLabel("Un solo flete semanal ($)").fill("480000");
  await expect(page.getByText(/600.000,00/)).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Guardar costeo" }).click();
  await expect(approval).toContainText("1.083,74");
  expect(writes).toHaveLength(0);
  await approval.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(page.getByText(/Costeo guardado/)).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    confirmation: "a".repeat(64),
    revision: 1,
    settings: {
      rate: "180",
      local: [{ itemId: "milk", amount: "3000", quantity: "1,5" }],
      shipments: [{ purchaseRate: "168" }],
      importCosts: [
        { itemId: "all-pearls", mode: "final", arsPerUnit: "25.000" },
        { itemId: "cup", mode: "shipment" },
      ],
    },
  });

  await action("Actualizar ventas de Fudo");
  const cells = [
    ["Fecha", "Producto", "Cantidades vendidas", "Monto total"],
    ["46143", "Latte", "2", "8000"],
    ["46144", "Café de prueba", "1", "4000"],
  ];
  const excel = zipSync({
    "xl/workbook.xml": strToU8(
      '<workbook xmlns:r="http://example.org/"><sheets><sheet name="Detalle" r:id="rId1"/></sheets></workbook>',
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      "<worksheet>" +
        cells
          .map(
            (row, i) =>
              "<row>" +
              row
                .map(
                  (item, j) =>
                    '<c r="' +
                    String.fromCharCode(65 + j) +
                    (i + 1) +
                    '"><v>' +
                    item +
                    "</v></c>",
                )
                .join("") +
              "</row>",
          )
          .join("") +
        "</worksheet>",
    ),
  });
  await page.locator("#fudo-file").setInputFiles({
    name: "reporte.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(excel),
  });
  await expect(page.getByText(/Hay costo para 2 de 3/)).toBeVisible();
  await page.getByText(/Consumo de insumos ·/).click();
  const milk = page.getByRole("button", { name: /^Leche/ });
  await expect(milk).toContainText("0,4 L");
  await milk.click();
  await page.getByLabel("Stock inicial (L)").fill("0");
  await page.getByLabel("Compras (L)").fill("2");
  await expect(milk).toContainText("Pendiente");
  await page.getByLabel("Stock final (L)").fill("1,3");
  await expect(milk).toContainText("0,3 L");
  const equilibrium = page.getByRole("region", { name: "Punto de equilibrio" });
  await equilibrium.getByLabel("Ticket objetivo ($)").fill("12000");
  await equilibrium.getByLabel("Tickets previstos al mes").fill("1000");
  await equilibrium.getByLabel("Días abiertos al mes").fill("30");
  await expect(equilibrium).toContainText("tickets por día");
  await expect(equilibrium).not.toContainText("Pendiente");
  await page.getByText("Comparar con el ticket real de caja").click();
  await page.getByLabel("Tickets de caja del período").fill("2");
  await page.getByLabel("Ventas netas de caja ($)").fill("12.500");
  await expect(page.getByText(/Caja menos productos/)).toContainText("500,00");
  await expect(page.getByText(/Variación del ticket/)).toContainText("92 %");
  expect(reports).toHaveLength(0);
  await page.getByRole("button", { name: "Cargar costo histórico" }).click();
  const editor = page.getByRole("region", {
    name: "Costo histórico de Café de prueba",
  });
  await editor.getByLabel("Costo por unidad").fill("0");
  await expect(
    editor.getByRole("button", { name: "Aplicar al informe" }),
  ).toBeDisabled();
  await editor.getByLabel("Costo por unidad").fill("1.050,2541");
  await editor.getByLabel("Origen del costo").fill("Factura del proveedor");
  await expect(
    page.getByRole("button", { name: "Guardar informe" }),
  ).toBeDisabled();
  await editor.getByRole("button", { name: "Aplicar al informe" }).click();
  await expect(page.getByText(/Hay costo para 3 de 3/)).toBeVisible();
  await expect(page.getByText("Factura del proveedor")).toBeVisible();
  await page.getByRole("button", { name: "Editar costo histórico" }).click();
  await expect(editor.getByLabel("Costo por unidad")).toHaveValue("1050,2541");
  await editor.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Quitar costo" }).click();
  await expect(page.getByText(/Hay costo para 2 de 3/)).toBeVisible();
  expect(reports).toHaveLength(0);
  await page.getByRole("button", { name: "Vincular con Kybo" }).click();
  const match = page.getByRole("combobox", {
    name: "Producto de Kybo para Café de prueba",
  });
  await match.fill("Latte");
  await match.press("ArrowDown");
  await match.press("Enter");
  await expect(page.getByText(/Hay costo para 3 de 3/)).toBeVisible();
  await expect(milk).toContainText("0,6 L");
  await expect(milk).toContainText("0,1 L");
  await page
    .getByLabel("Desde", { exact: true })
    .filter({ visible: true })
    .fill("2026-05-02");
  await expect(page.getByText(/Hay costo para 1 de 1/)).toBeVisible();
  await expect(page.getByLabel("Tickets de caja del período")).toHaveValue("");
  await expect(page.getByLabel("Compras (L)")).toHaveValue("");
  await expect(milk).toContainText("0,2 L");
  await page.getByRole("button", { name: "Guardar informe" }).click();
  await expect(page.getByText(/Informe guardado para/)).toBeVisible();
  expect(reports).toMatchObject([
    {
      links: [{ name: "Café de prueba", id: "latte" }],
      report: { rows: [{ name: "Latte" }, { name: "Café de prueba" }] },
    },
  ]);
  await page
    .getByRole("button", { name: "Ver receta de Café de prueba" })
    .click();
  await expect(detail).toContainText("1.083,74");
  await action("Actualizar ventas de Fudo");
  await expect(page.getByText(/Hay costo para 1 de 1/)).toBeVisible();
  const sheet = (rows: string[][]) =>
    strToU8(
      "<worksheet>" +
        rows
          .map(
            (row, i) =>
              "<row>" +
              row
                .map(
                  (item, j) =>
                    '<c r="' +
                    String.fromCharCode(65 + j) +
                    (i + 1) +
                    '"><v>' +
                    item +
                    "</v></c>",
                )
                .join("") +
              "</row>",
          )
          .join("") +
        "</worksheet>",
    );
  const salesXlsx = zipSync({
    "xl/workbook.xml": strToU8(
      '<workbook xmlns:r="http://example.org/"><sheets><sheet name="Medios de pago" r:id="rId2"/><sheet name="Evolución de ventas" r:id="rId1"/></sheets></workbook>',
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    ),
    "xl/worksheets/sheet1.xml": sheet([
      ["Fecha", "Hora", "Ventas", "Cantidad de ventas"],
      ["09/12/2026", "11", "10.000", "2"],
    ]),
    "xl/worksheets/sheet2.xml": sheet([
      ["Fecha", "Medio de pago", "Ventas", "Cantidad de ventas"],
      ["09/12/2026", "Tarj. Débito", "8000", "1"],
      ["09/12/2026", "Qr", "2000", "1"],
    ]),
  });
  await page.locator("#fudo-file").setInputFiles({
    name: "Reporte-Ventas.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(salesXlsx),
  });
  const methods = page.getByRole("region", { name: "Medios de pago de Fudo" });
  await expect(methods).toContainText("255,20");
  await page.getByLabel("Cobro de Qr").selectOption("excluded");
  await expect(methods).toContainText("239,20");
  await page
    .locator("summary")
    .filter({ hasText: "Configuración del posnet" })
    .click();
  await page.getByLabel("Plazo de débito").selectOption("immediate");
  await page.getByRole("button", { name: "Guardar configuración" }).click();
  await expect(methods).toContainText("255,20");
  await page.getByRole("button", { name: "Guardar informe" }).click();
  await expect.poll(() => reports.length).toBe(2);
  expect(reports[1]).toMatchObject({
    report: {
      kind: "sales",
      payments: { rows: [{ name: "Tarj. Débito" }, { name: "Qr" }] },
    },
  });
  // Exercise the actual sticky controls with enough rows to scroll on tablet and phone.
  const postcss = createRequire(require.resolve("@tailwindcss/postcss"))(
    "postcss",
  );
  const { css } = await postcss([
    require("@tailwindcss/postcss")({ base: process.cwd() + "/src" }),
  ]).process(await readFile("src/app/globals.css", "utf8"), {
    from: "src/app/globals.css",
  });
  snapshot.items.push(
    ...Array.from({ length: 20 }, (_, i) => ({
      ...snapshot.items[2],
      id: "milk-" + i,
      name: "Otro insumo " + i,
    })),
  );
  await page.goto("/products/ingredients/costs?ingredient=milk");
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ path: file });
  await expect(
    page.getByRole("heading", { name: "Costos de ingredientes" }),
  ).toBeVisible();
  await expect(page.getByRole("tab")).toHaveText([
    "Costos locales",
    "Pedidos de Bolivia",
    "Histórico de costos",
  ]);
  const search = page.getByRole("searchbox", { name: "Buscar insumo" });
  await expect(search).toHaveValue("Leche");
  await expect(saveCosts).toHaveCount(0);
  await search.clear();
  await milkRow.getByLabel("Precio total ($)").fill("0");
  await expect(saveCosts).toBeDisabled();
  await expect(
    page.getByRole("link", { name: /antes de guardar/ }),
  ).toBeInViewport();
  await milkRow.getByRole("button", { name: /Restablecer Leche/ }).click();
  await expect(saveCosts).toHaveCount(0);
  await milkRow.getByLabel("Precio total ($)").fill("1690");
  await expect(milkRow).toContainText(/Nuevo · .*1.690,00/);
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 760 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    for (const fraction of [0, 0.5, 1]) {
      await page.evaluate(
        (f) =>
          window.scrollTo(
            0,
            (document.documentElement.scrollHeight - innerHeight) * f,
          ),
        fraction,
      );
      await expect(saveCosts).toBeInViewport({ ratio: 1 });
      if (fraction === 0.5)
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    }
  }
  await page.setViewportSize({ width: 768, height: 1024 });
  await tab("Pedidos de Bolivia").click();
  await expect(saveCosts).toBeInViewport();
  await tab("Costos locales").click();
  await expect(milkRow.getByLabel("Precio total ($)")).toHaveValue("1690");
  await action("Descartar cambios");
  await expect(saveCosts).toHaveCount(0);
  await expect(milkRow.getByLabel("Precio total ($)")).toHaveValue("");
  expect(writes).toHaveLength(1);
  await action("Ver histórico de Leche");
  await expect(history).toContainText("1.350,00");
  await history.getByText(/Productos que lo usan/).click();
  await expect(history.getByRole("link", { name: "Latte" })).toHaveAttribute(
    "href",
    "/finance/costing?view=recipes&product=latte",
  );
  await tab("Pedidos de Bolivia").click();
  await expect(cup).toContainText("652,54");
  await page.goto("/products/ingredients/costs?ingredient=mango");
  await page.addScriptTag({ path: file });
  await expect(tab("Pedidos de Bolivia")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(pearls).toContainText("Incluye Perlas de mango");
  await page.goto("/__costing?view=frequency");
  await page.addScriptTag({ path: file });
  await expect(tab("Plan de compras")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Segundo flete ($)")).toBeVisible();
  await page.goto("/__costing?view=invoices&kind=expense");
  await page.addScriptTag({ path: file });
  await action("Carga manual");
  await expect(
    page.getByRole("radio", { name: "Gasto general" }),
  ).toBeChecked();
  await expect(
    page.getByRole("radio", { name: "Ingresar stock" }),
  ).not.toBeChecked();
  expect(writes).toHaveLength(1);
});
