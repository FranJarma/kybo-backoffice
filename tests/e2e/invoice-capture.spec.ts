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
              'export const PSM={}, OEM={};export async function createWorker(){return {setParameters(){},terminate(){},recognize(){return {data:{text:"Cosalta\\nFACTURA 0001-00002418\\n12 L Leche 20.280,00\\nEnvio 120,00\\nTOTAL 20.400,00"}}}}}',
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
    if (url.pathname !== "/api/finance/invoices") return route.abort();
    if (req.method() === "POST") {
      posted.push(req.postDataJSON());
      return route.fulfill({ json: { id: "test" } });
    }
    if (url.searchParams.has("options"))
      return route.fulfill({
        json: {
          purchasable: ["milk"],
          vendors: [{ id: "v", name: "Cosalta" }],
          locations: [{ id: "l", name: "Local" }],
          today: "2026-12-23",
        },
      });
    return route.fulfill({ json: [] });
  });
  await page.goto("/__invoice?view=invoices");
  await page.addScriptTag({ content: bundle });
  return {
    posted,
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
    await expect(page.getByLabel("Proveedor o comercio")).toHaveValue(
      "Cosalta",
    );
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
});
