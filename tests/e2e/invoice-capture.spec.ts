import { expect, test, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import type { CostSnapshot } from "@/modules/pricing/recipe-analysis";
const require = createRequire(import.meta.url);
let bundle: string;
test.beforeAll(async () => {
  const esbuild = createRequire(require.resolve("tsx"))("esbuild") as {
    build: (
      config: Record<string, unknown>,
    ) => Promise<{ outputFiles: { text: string }[] }>;
  };
  const result = await esbuild.build({
    entryPoints: ["tests/helpers/costing-ui.tsx"],
    write: false,
    bundle: true,
    platform: "browser",
    jsx: "automatic",
    define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
    // Keep OCR deterministic and offline. Exercise actual image preparation,
    // invoice parsing and totals without loading the worker in CI.
    plugins: [
      {
        name: "receipt-ocr",
        setup(build: {
          onResolve: (query: { filter: RegExp }, fn: () => object) => void;
          onLoad: (
            query: { filter: RegExp; namespace: string },
            fn: () => object,
          ) => void;
        }) {
          build.onResolve({ filter: /^tesseract\.js$/ }, () => ({
            path: "ocr",
            namespace: "fixture",
          }));
          build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents:
              'export const PSM={}, OEM={};export async function createWorker(){return {setParameters(){},terminate(){},recognize(){return {data:{text:window.testReceipt??"Cosalta\\nFACTURA 0001-00002418\\n12 L Leche 20.280,00\\nEnvio 120,00\\nTOTAL 20.400,00"}}}}}',
          }));
        },
      },
    ],
  });
  bundle = result.outputFiles[0].text;
});
async function setup(page: Page) {
  const snapshot: CostSnapshot = {
    branchId: "branch",
    branchName: "Local",
    revision: 1,
    history: [],
    methods: [],
    overhead: {
      month: "2026-12",
      budgetTotal: null,
      expectedUnits: null,
      iibbRate: null,
    },
    settings: {
      target: "20",
      rate: "168",
      shipments: [],
      boxPrice: "",
      pedidosya: "",
      ubereats: "",
    },
    items: [
      {
        id: "milk",
        name: "Leche",
        unit: "ml",
        cost: "1.690000",
        source: "reference",
      },
    ],
    products: [],
  };
  const posted: unknown[] = [];
  const payments: unknown[] = [];
  let paidAmount: string | undefined;
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.pathname === "/__invoice")
      return route.fulfill({
        contentType: "text/html",
        body:
          '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script id="snapshot" type="application/json">' +
          JSON.stringify(snapshot) +
          "</script></body></html>",
      });
    if (
      url.pathname === "/api/purchases/receipt-1/payments" &&
      req.method() === "POST"
    ) {
      payments.push(req.postDataJSON());
      paidAmount = "20400.00";
      return route.fulfill({ json: { receipt: { id: "receipt-1" } } });
    }
    if (url.pathname !== "/api/finance/invoices") return route.abort();
    if (req.method() === "POST") {
      const content = req.postDataJSON();
      posted.push(content);
      if (content.kind === "receipt")
        paidAmount = Number(
          (content.payment?.amount ?? "0").replace(",", "."),
        ).toFixed(2);
      return route.fulfill({ json: { id: "test" } });
    }
    if (url.searchParams.has("options"))
      return route.fulfill({
        json: {
          purchasable: ["milk"],
          paymentMethods: [
            { id: "cash", name: "Efectivo", kind: "cash" },
            { id: "bank", name: "Transferencia", kind: "other" },
          ],
          vendors: [
            { id: "v", name: "Cosalta" },
            { id: "other", name: "Otro" },
          ],
          links: posted.length
            ? [
                {
                  scope: "supplier:v",
                  key: "lch cosalta ent x 12",
                  itemId: "milk",
                  unit: "ml",
                  size: "12",
                },
              ]
            : [],
          locations: [{ id: "l", name: "Local" }],
          today: "2026-12-23",
        },
      });
    return route.fulfill({
      json:
        paidAmount === undefined
          ? []
          : [
              {
                id: "test",
                day: "2026-12-23",
                number: "0001-00002418",
                kind: "receipt",
                vendor: "Cosalta",
                receiptId: "receipt-1",
                paidAmount,
                shipping: "120.00",
                total: "20400.00",
                concept: "",
                lines: [],
                photo: false,
              },
            ],
    });
  });
  await page.goto("/__invoice?view=invoices");
  await page.addScriptTag({ content: bundle });
  return {
    posted,
    payments,
    button: (name: string) => page.getByRole("button", { name, exact: true }),
  };
}

test("la cámara del equipo se detiene al capturar y no envía nada hasta confirmar", async ({
  page,
}) => {
  const { posted, button } = await setup(page);
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const stream = canvas.captureStream(10);
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => {
          requestAnimationFrame(() =>
            canvas.getContext("2d")!.fillRect(0, 0, 10, 10),
          );
          return stream;
        },
      },
    });
    Object.assign(window, { testStream: stream });
  });
  await button("Sacar foto").click();
  await button("Capturar foto").click();
  await expect(button("Ampliar comprobante")).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as Window & { testStream?: MediaStream }).testStream?.active,
    ),
  ).toBe(false);
  await expect(page.getByText("El total coincide")).toBeVisible();
  await button("Ampliar comprobante").click();
  await button("Cerrar imagen").click();
  const total = page.getByLabel("Total con envío ($)");
  await total.fill("20500");
  await expect(page.getByText(/Faltan.*100,00 en el detalle/)).toBeVisible();
  await button("Revisar comprobante").click();
  await expect(button("Confirmar comprobante")).toHaveCount(0);
  await total.fill("20400");
  await button("Revisar comprobante").click();
  await expect(page.getByRole("dialog")).toContainText("1.700,00");
  expect(posted).toEqual([]);
  await button("Confirmar comprobante").click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    kind: "historical",
    photo: expect.stringMatching(/^\/9j/),
    vendor: "Cosalta",
    lines: [{ itemId: "milk", unit: "ml", quantity: "12", amount: "20280,00" }],
  });
});
test.describe("celular", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("separa la cámara trasera del selector de archivos y conserva el borrador", async ({
    page,
  }) => {
    const { posted, button } = await setup(page);
    const [camera] = await Promise.all([
      page.waitForEvent("filechooser"),
      button("Sacar foto").click(),
    ]);
    expect(await camera.element().getAttribute("capture")).toBe("environment");
    await camera.setFiles([]);
    const [file] = await Promise.all([
      page.waitForEvent("filechooser"),
      button("Subir archivo").click(),
    ]);
    expect(await file.element().getAttribute("capture")).toBeNull();
    await file.setFiles({
      name: "ticket.png",
      mimeType: "image/png",
      buffer: await page.screenshot(),
    });
    await expect(page.getByText("El total coincide")).toBeVisible();
    await button("Quitar foto y conservar datos").click();
    await button("Cerrar y conservar borrador").click();
    await button("Continuar carga").click();
    await expect(
      page.getByRole("combobox", { name: "Proveedor o comercio" }),
    ).toHaveValue("Cosalta");
    await expect(button("Ampliar comprobante")).toHaveCount(0);
    expect(posted).toEqual([]);
  });
});
test("sin permiso de cámara se puede cargar un gasto manual sin insumos", async ({
  page,
}) => {
  const { button, posted } = await setup(page);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => {
          throw new DOMException("", "NotAllowedError");
        },
      },
    }),
  );
  await button("Sacar foto").click();
  await expect(page.getByRole("alert")).toContainText("bloqueó la cámara");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Subir archivo" }),
  ).toBeVisible();
  await button("Cancelar").click();
  await button("Carga manual").click();
  await page.getByRole("radio", { name: "Gasto general" }).check();
  await page.getByLabel("Proveedor o comercio").fill("Servicios");
  await page.getByLabel("Número o referencia única").fill("1234");
  await page.getByLabel("Concepto del gasto").fill("Luz");
  await page.getByLabel("Total del gasto ($)").fill("1500");
  await button("Revisar comprobante").click();
  await button("Confirmar comprobante").click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    kind: "expense",
    lines: [],
    shipping: "",
    total: "1500",
  });
  expect(posted[0]).not.toHaveProperty("photo");
  expect(posted[0]).not.toHaveProperty("payment");
});

test("aprende la caja confirmada, recalcula otro pedido y separa al cambiar de proveedor", async ({
  page,
}) => {
  const { button, posted } = await setup(page);
  async function scan(text: string) {
    await page.evaluate((receipt) => {
      Object.assign(window, { testReceipt: receipt });
    }, text);
    const [file] = await Promise.all([
      page.waitForEvent("filechooser"),
      button("Subir archivo").click(),
    ]);
    await file.setFiles({
      name: "ticket.png",
      mimeType: "image/png",
      buffer: await page.screenshot(),
    });
  }
  await scan(
    "Cosalta\nFactura 0001-00001421\n2 LCH COSALTA ENT X12 40.560,00\nDescuento -560,00\nTOTAL 40.000,00",
  );
  await expect(page.getByText("Sugerido", { exact: true })).toBeVisible();
  await button("Usar Leche").click();
  await page.getByText("Completar presentación o cantidad").click();
  await expect(page.getByLabel("Bultos o envases")).toHaveValue("2");
  await page.getByLabel("Contenido por bulto (L)").fill("12");
  await expect(page.getByLabel("Cantidad (L)", { exact: true })).toHaveValue(
    "24",
  );
  await button("Distribuir ajustes").click();
  await expect(page.getByText("El total coincide")).toBeVisible();
  await button("Revisar comprobante").click();
  await expect(page.getByText(/recordará una vinculación/)).toBeVisible();
  expect(posted).toHaveLength(0);
  await button("Confirmar comprobante").click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    lines: [
      {
        quantity: "24",
        amount: "40000",
        learn: { label: "2 LCH COSALTA ENT X12", packs: "2", size: "12" },
      },
    ],
  });
  await scan(
    "Cosalta\nFactura 0001-00001422\n3 LCH COSALTA ENT X12 63.000,00\nTOTAL 63.000,00",
  );
  await expect(page.getByText("Recordado del proveedor")).toBeVisible();
  await expect(page.getByLabel("Cantidad (L)", { exact: true })).toHaveValue(
    "36",
  );
  await expect(page.getByLabel("Importe ($)", { exact: true })).toHaveValue(
    "63000,00",
  );
  await page.getByRole("combobox", { name: "Proveedor o comercio" }).click();
  await page.getByRole("option", { name: "Otro" }).click();
  await expect(page.getByText("Sugerido", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Insumo 1" })).toHaveValue(
    "",
  );
  await page.getByRole("combobox", { name: "Proveedor o comercio" }).click();
  await page.getByRole("option", { name: "Cosalta" }).click();
  await page.getByLabel("Recordar insumo y presentación").uncheck();
  await button("Revisar comprobante").click();
  await button("Confirmar comprobante").click();
  await expect.poll(() => posted.length).toBe(2);
  expect(posted[1]).not.toHaveProperty("lines.0.learn");
});

async function scannedPurchase(page: Page) {
  const ui = await setup(page);
  const [file] = await Promise.all([
    page.waitForEvent("filechooser"),
    ui.button("Subir archivo").click(),
  ]);
  await file.setFiles({
    name: "leche.png",
    mimeType: "image/png",
    buffer: await page.screenshot(),
  });
  await expect(page.getByText("El total coincide")).toBeVisible();
  await expect(page.getByText("Estado del pago")).toHaveCount(0);
  await page.getByText("Ingresar stock", { exact: true }).click();
  await page.getByLabel("Destino del stock").selectOption("l");
  await expect(
    page.getByRole("radio", { name: "Pendiente", exact: true }),
  ).toBeChecked();
  return ui;
}
test("separa el IVA impreso de una foto de factura A y confirma solo el importe original", async ({
  page,
}) => {
  const { button, posted } = await setup(page);
  await page.evaluate(() => {
    Object.assign(window, {
      testReceipt:
        "Cosalta\nFACTURA A 0001-00002418\n12 L Leche 12.000,00\nIVA 21% 2.520,00\nTOTAL 14.520,00",
    });
  });
  const [file] = await Promise.all([
    page.waitForEvent("filechooser"),
    button("Subir archivo").click(),
  ]);
  await file.setFiles({
    name: "factura-a.png",
    mimeType: "image/png",
    buffer: await page.screenshot(),
  });
  await expect(page.getByLabel("Factura A · separar IVA")).toBeChecked();
  await expect(page.getByLabel("Importes de insumos y envío")).toHaveValue(
    "net",
  );
  await page.getByLabel("Descontar del costo el IVA computable").check();
  await expect(page.getByText("El total coincide")).toBeVisible();
  await expect(page.getByLabel("IVA impreso ($) · opcional")).toHaveValue(
    "2520",
  );
  await button("Revisar comprobante").click();
  await expect(page.getByText("Factura A · IVA computable")).toBeVisible();
  expect(posted).toHaveLength(0);
  await button("Confirmar comprobante").click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    vat: { basis: "net", rates: ["21.00"], creditable: true, printed: "2520" },
  });
});

test("mantiene pendiente por defecto y descarta el pago al cambiar de tipo", async ({
  page,
}) => {
  const { posted, button } = await scannedPurchase(page);
  await page.getByText("Pagada", { exact: true }).click();
  await page.getByLabel("Origen del dinero").selectOption("cash");
  await page.getByText("Ya en stock", { exact: true }).click();
  await expect(page.getByText("Estado del pago")).toHaveCount(0);
  await page.getByText("Ingresar stock", { exact: true }).click();
  await expect(
    page.getByRole("radio", { name: "Pendiente", exact: true }),
  ).toBeChecked();
  await button("Revisar comprobante").click();
  await button("Confirmar e ingresar stock").click();
  await expect(button("Registrar pago")).toBeVisible();
  expect(posted[0]).not.toHaveProperty("payment");
});
test("incluye el envío en el pago total y muestra el egreso del cajón antes de confirmar", async ({
  page,
}) => {
  const { posted, button } = await scannedPurchase(page);
  await page.getByText("Pagada", { exact: true }).click();
  await page.getByLabel("Origen del dinero").selectOption("cash");
  await expect(
    page.getByRole("combobox", { name: "Medio de pago" }),
  ).toHaveValue("Efectivo");
  await expect(page.getByLabel("Importe pagado ($)")).toHaveCount(0);
  await button("Revisar comprobante").click();
  await expect(page.getByText(/Se descontarán.*20.400,00/)).toBeVisible();
  expect(posted).toEqual([]);
  await button("Confirmar compra y pago").click();
  await expect(page.getByText("Pagada", { exact: true })).toBeVisible();
  expect(posted).toMatchObject([
    {
      kind: "receipt",
      payment: {
        status: "paid",
        paymentMethodId: "cash",
        amount: "20400",
        source: "cash",
      },
    },
  ]);
  await expect(button("Registrar pago")).toHaveCount(0);
});
test("registra un pago parcial y salda desde el historial sin otra recepción", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { posted, button, payments } = await scannedPurchase(page);
  await page.getByText("Parcialmente pagada", { exact: true }).click();
  const method = page.getByRole("combobox", { name: "Medio de pago" });
  await method.click();
  await page.getByRole("option", { name: "Transferencia" }).click();
  const amount = page.getByLabel("Importe pagado ($)");
  await amount.fill("20401");
  await button("Revisar comprobante").click();
  await expect(page.getByRole("alert")).toContainText("no superar el saldo");
  await amount.fill("5000,25");
  await page.getByLabel("Referencia del pago (opcional)").fill("OP 0123");
  await button("Revisar comprobante").click();
  await expect(page.getByRole("dialog")).toContainText("15.399,75");
  await expect(page.getByRole("dialog")).toContainText("OP 0123");
  await button("Confirmar compra y pago").click();
  await button("Registrar pago").click();
  expect(posted).toMatchObject([
    {
      payment: {
        status: "partial",
        source: "external",
        amount: "5000,25",
        reference: "OP 0123",
        paymentMethodId: "bank",
        paidOn: "2026-12-23",
      },
    },
  ]);
  await method.click();
  await page.getByRole("option", { name: "Transferencia" }).click();
  await button("Confirmar pago").click();
  await expect(page.getByText("Pagada", { exact: true })).toBeVisible();
  expect(payments).toMatchObject([
    {
      amount: "15399,75",
      expectedBalance: "15399,75",
      paymentMethodId: "bank",
      source: "external",
      target: "supplier",
    },
  ]);
  expect(posted).toHaveLength(1);
});

test("un nombre de proveedor nuevo y un renglón escrito a mano pueden enseñar una presentación", async ({
  page,
}) => {
  const { button, posted } = await setup(page);
  await button("Carga manual").click();
  const vendor = page.getByRole("combobox", { name: "Proveedor o comercio" });
  await vendor.fill("Distribuidora del Norte");
  await vendor.press("Tab");
  await expect(vendor).toHaveValue("Distribuidora del Norte");
  await page.getByLabel("Número o referencia única").fill("0004-00001230");
  await page.getByRole("combobox", { name: "Insumo 1" }).click();
  await page.getByRole("option", { name: /Leche/ }).click();
  await page.getByText("Cargar por presentación").click();
  await page.getByLabel(/Descripción en la factura/).fill("LCH ENT X 6");
  await page.getByLabel("Bultos o envases").fill("3");
  await page.getByLabel("Contenido por bulto (L)").fill("6");
  await expect(page.getByLabel("Cantidad (L)", { exact: true })).toHaveValue(
    "18",
  );
  await page.getByLabel("Importe ($)", { exact: true }).fill("30000");
  await page.getByLabel("Total con envío ($)").fill("30000");
  await button("Revisar comprobante").click();
  await button("Confirmar comprobante").click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    vendor: "Distribuidora del Norte",
    lines: [
      {
        quantity: "18",
        itemId: "milk",
        learn: { label: "LCH ENT X 6", packs: "3", size: "6" },
      },
    ],
  });
});
