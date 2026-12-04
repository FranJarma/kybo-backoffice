import { loopbackBrowserArgs } from "./helpers/loopback-browser";
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { readFileSync, existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { tmpdir } from "node:os";
import type { SaleLookup } from "@/modules/sales/types";

const chrome = process.env.E2E_BROWSER_PATH;
const screenshotDir = process.env.KYBO_TEST_SCREENSHOT_DIR ?? tmpdir();
let browser: Browser;
let server: Server;
let baseURL = "";
const requests: string[] = [];
const categories = [
  { id: "tea", name: "Bubble Teas" },
  { id: "food", name: "Salados" },
  { id: "shakes", name: "Kybo Shakes" },
  { id: "frozen", name: "Kybo Frozen" },
  { id: "soft", name: "Kybo Soft" },
  { id: "coffee", name: "Cafetería" },
  { id: "combos", name: "Combos" },
];
const rows: SaleLookup["rows"] = [
  {
    id: "4690a82f-c39d-4b89-9f0b-b386c727d8f9",
    name: "Kybo Tea",
    categoryId: "tea",
    price: "6900.00",
  },
  {
    id: "b3143b9a-c1e7-4b68-bfc3-cc9c06c5d3a2",
    name: "Bubble Sunrise",
    categoryId: "tea",
    price: "6900.00",
  },
  {
    id: "a7af601e-e6cd-4ec9-9a2e-383c9ba68dc9",
    name: "Waffle salado",
    categoryId: "food",
    price: "4500.00",
  },
  { id: "tostado", name: "Tostado", categoryId: "food", price: "4500.00" },
  ...Array.from({ length: 18 }, (_, index) => ({
    id: `tea-${index}`,
    name: `Té ${index + 1}`,
    categoryId: "tea",
    price: "6900.00",
  })),
  {
    id: "sold-out",
    name: "Té agotado",
    categoryId: "tea",
    price: "6900.00",
    temporarilySoldOut: true,
  },
  { id: "no-price", name: "Té sin precio", categoryId: "tea", price: null },
  {
    id: "d47f268b-2d57-4642-a9ff-5695aa0c2ce7",
    name: "Kybo Shake Taro",
    categoryId: "shakes",
    price: "7900.00",
  },
  {
    id: "30a9fd90-2f51-41b1-839c-8760f54b20a6",
    name: "Kybo Frozen",
    categoryId: "frozen",
    price: "4900.00",
  },
  {
    id: "1685d383-5581-459f-a5c4-2777331c243e",
    name: "Sundae Frutilla",
    categoryId: "soft",
    price: "3500.00",
  },
  {
    id: "3efc7be3-52af-402e-9990-350d0f1599f4",
    name: "Cappuccino",
    categoryId: "coffee",
    price: "3000.00",
  },
  {
    id: "31059181-4ddb-427e-b568-328588b388c0",
    name: "Waffle + gaseosa",
    categoryId: "combos",
    price: "5500.00",
  },
  { id: "unclassified", name: "Producto nuevo", price: "1000.00" },
];

beforeAll(async () => {
  if (!chrome) return;
  const require = createRequire(import.meta.url);
  const tsxRequire = createRequire(require.resolve("tsx"));
  const esbuild = await import(
    pathToFileURL(tsxRequire.resolve("esbuild")).href
  );
  const postcssRequire = createRequire(require.resolve("@tailwindcss/postcss"));
  const postcss = (
    await import(pathToFileURL(postcssRequire.resolve("postcss")).href)
  ).default;
  const tailwind = (await import("@tailwindcss/postcss")).default;
  const cssPath = path.resolve("src/app/globals.css");
  const css =
    (
      await postcss([tailwind({ base: process.cwd() })]).process(
        readFileSync(cssPath, "utf8"),
        { from: cssPath },
      )
    ).css +
    readFileSync("src/components/sales/pos.css", "utf8") +
    `
    @font-face{font-family:Barlow;src:url('/fonts/barlow-regular.ttf')} @font-face{font-family:Barlow;src:url('/fonts/barlow-semibold.ttf');font-weight:600}
    html,body{margin:0;height:100%} #root{height:100%} .test-register{display:flex;height:100%;padding:16px;gap:12px;flex-direction:column}.test-setup{container-type:inline-size;flex-shrink:0}.test-register>footer{display:flex;min-height:56px;background:#ff8000;align-items:center;justify-content:space-between;padding:12px;border-radius:10px;flex-shrink:0}
  `;
  const built = await esbuild.build({
    stdin: {
      contents: `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {ProductPicker} from './src/components/sales/cart';
    import {OrderControls, OrderFulfillmentFields} from './src/components/sales/order-controls';
    import {CustomerPicker} from './src/components/sales/customer-picker';
    import {LocatorPicker} from './src/components/pickup/locator-picker';
    function Register(){
      const [count,setCount]=useState(0), [reset,setReset]=useState(0), [locked,setLocked]=useState(false);
      const [origin,setOrigin]=useState('counter'), [fulfillment,setFulfillment]=useState('takeaway');
      const [channel,setChannel]=useState('counter'), [table,setTable]=useState(''), [external,setExternal]=useState('');
      const [name,setName]=useState(''), [email,setEmail]=useState(''), [id,setId]=useState('');
      const [locator,setLocator]=useState(1), [automatic,setAutomatic]=useState(true);
      window.resetDraft=()=>{setReset(value=>value+1);setCount(0)}; window.lockRegister=setLocked;
      const issue=email && !email.includes('@') ? 'Revisá el email del cliente.' : '';
      return <main className='pos-surface test-register'>
        <div className='test-setup'><OrderControls origin={origin} fulfillment={fulfillment} locked={locked} originLocked={count>0}
          onOriginChange={value=>{setOrigin(value);setFulfillment(value==='table'?'dine_in':value==='delivery'?'delivery':'takeaway');setChannel(value==='delivery'?'pedidosya':'counter');setTable('')}}
          onFulfillmentChange={setFulfillment}
          actions={<><LocatorPicker compact value={locator} automatic={automatic} fleet={{count:4,occupied:[{number:2,id:'occupied'}],publicPath:'/pickup/test'}} issue='' disabled={locked} onChange={value=>{setLocator(value);setAutomatic(false)}} onAutomatic={()=>{setAutomatic(true);setLocator(1)}}/>
          <CustomerPicker compact key={reset} id={id} name={name} email={email} issue={issue} disabled={locked} onChange={(id,name,email)=>{setId(id);setName(name);setEmail(email)}}/></>}
          details={<OrderFulfillmentFields origin={origin} fulfillment={fulfillment} channel={channel} externalId={external} tableId={table} tables={[{id:'one',name:'Mesa 1'}]} locked={locked} originLocked={count>0} onChannelChange={setChannel} onExternalIdChange={setExternal} onTableChange={setTable} onOpenAccount={()=>{}}/>}/></div>
        <ProductPicker key={channel} resetToken={reset} channel={channel} refresh={0} locked={locked} onAdd={()=>setCount(value=>value+1)}/>
        <footer><span>Ver pedido · <output>{count}</output> unid.</span><span>Kybo</span></footer>
      </main>;
    }
    createRoot(document.getElementById('root')).render(<Register/>);
  `,
      resolveDir: process.cwd(),
      sourcefile: "category-register-fixture.tsx",
      loader: "tsx",
    },
    bundle: true,
    write: false,
    platform: "browser",
    // Next resolves these client entries through its bundler. Use the same ESM
    // implementations in this isolated fixture, rather than CJS module objects.
    alias: {
      "next/image":
        require.resolve("next/dist/esm/shared/lib/image-external.js"),
      "next/dist/shared/lib/image-loader":
        require.resolve("next/dist/esm/shared/lib/image-loader.js"),
    },
    jsx: "automatic",
    define: { "process.env": JSON.stringify({ NODE_ENV: "test" }) },
    logLevel: "silent",
  });
  const bundle = built.outputFiles[0].text;
  server = createServer((request, response) => {
    const url = new URL(request.url!, "http://fixture");
    if (url.pathname.startsWith("/api/")) {
      requests.push(request.url!);
      response.setHeader("Content-Type", "application/json");
      response.end(
        JSON.stringify(
          url.searchParams.get("kind") === "customers"
            ? { rows: [], total: 0 }
            : { rows, total: rows.length, categories },
        ),
      );
      return;
    }
    if (url.pathname === "/app.js") {
      response.setHeader("Content-Type", "text/javascript");
      response.end(bundle);
      return;
    }
    if (url.pathname === "/style.css") {
      response.setHeader("Content-Type", "text/css");
      response.end(css);
      return;
    }
    const assetPath =
      url.pathname === "/_next/image"
        ? url.searchParams.get("url")
        : url.pathname;
    const publicPath = path.resolve("public", `.${assetPath}`);
    if (
      publicPath.startsWith(path.resolve("public") + path.sep) &&
      existsSync(publicPath) &&
      assetPath !== "/"
    ) {
      response.setHeader(
        "Content-Type",
        publicPath.endsWith(".webp") ? "image/webp" : "font/ttf",
      );
      response.end(readFileSync(publicPath));
      return;
    }
    response.setHeader("Content-Type", "text/html");
    response.end(
      '<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}, 60000);

afterAll(async () => {
  await browser?.close();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function open(width = 768) {
  requests.length = 0;
  const sessionBrowser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: [...loopbackBrowserArgs, "--no-sandbox"],
  });
  browser = sessionBrowser;
  const context = await sessionBrowser.newContext({
    serviceWorkers: "block",
    viewport: { width, height: 1000 },
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === baseURL
      ? route.continue()
      : route.abort(),
  );
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(baseURL, { timeout: 10000 });
  try {
    await page
      .getByRole("button", {
        name: "Ver productos de Bubble Teas",
        exact: true,
      })
      .waitFor({ timeout: 5000 });
  } catch (error) {
    const content = await page.locator("body").innerText();
    await context.close();
    await sessionBrowser.close();
    throw new Error(
      `Register failed to render: ${errors.join("; ")} ${content}`,
      { cause: error },
    );
  }
  return {
    page,
    errors,
    async close() {
      await context.close();
      await sessionBrowser.close();
    },
  };
}

it.skipIf(!chrome)(
  "navigates locally, searches the whole catalogue, preserves scroll and order, and resets only navigation for the next customer",
  async () => {
    const app = await open();
    const page = app.page;
    try {
      expect(
        await page.getByRole("button", { name: /^Agregar Kybo Tea$/ }).count(),
      ).toBe(0);
      await page
        .getByRole("button", {
          name: "Ver productos de Bubble Teas",
          exact: true,
        })
        .click();
      expect(
        await page
          .getByRole("button", { name: "Agregar Tostado", exact: true })
          .count(),
      ).toBe(0);
      await page
        .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
        .click();
      expect(await page.locator("output").textContent()).toBe("1");
      expect(
        await page
          .getByRole("button", { name: "Agregar Bubble Sunrise", exact: true })
          .isVisible(),
      ).toBe(true);
      expect(
        await page
          .getByRole("button", { name: "Agregar Té agotado", exact: true })
          .isDisabled(),
      ).toBe(true);
      expect(
        await page
          .getByRole("button", { name: "Agregar Té sin precio", exact: true })
          .isDisabled(),
      ).toBe(true);
      const scroll = page.locator(".pos-catalog > .overflow-y-auto");
      await scroll.evaluate((element) => {
        element.scrollTop = 260;
      });
      await page
        .getByRole("button", { name: "Categorías", exact: true })
        .click();
      await page
        .getByRole("button", {
          name: "Ver productos de Bubble Teas",
          exact: true,
        })
        .click();
      expect(
        await scroll.evaluate((element) => element.scrollTop),
      ).toBeGreaterThan(200);
      await page
        .getByRole("textbox", { name: "Buscar productos" })
        .fill("tostado");
      await page
        .getByRole("button", { name: "Agregar Tostado", exact: true })
        .waitFor();
      expect(
        await page
          .getByRole("button", { name: "Agregar Kybo Tea", exact: true })
          .count(),
      ).toBe(0);
      await page.getByRole("button", { name: "Limpiar búsqueda" }).click();
      expect(
        await scroll.evaluate((element) => element.scrollTop),
      ).toBeGreaterThan(200);
      await page
        .getByRole("button", { name: "Categorías", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Ver productos de Salados", exact: true })
        .click();
      expect(await page.locator("output").textContent()).toBe("1");
      await page.evaluate(() =>
        (window as unknown as { resetDraft: () => void }).resetDraft(),
      );
      await page
        .getByRole("button", {
          name: "Ver productos de Bubble Teas",
          exact: true,
        })
        .waitFor();
      expect(
        requests.filter((url) => url.includes("kind=products")),
      ).toHaveLength(1);
      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  },
);

it.skipIf(!chrome)(
  "expands customer and locator inline, preserves customer details, and retains delivery, table and locking rules",
  async () => {
    const app = await open();
    const page = app.page;
    try {
      expect(requests.some((url) => url.includes("kind=customers"))).toBe(
        false,
      );
      await page
        .getByRole("button", { name: "Agregar cliente", exact: true })
        .click();
      await page
        .getByRole("combobox", { name: "Cliente", exact: true })
        .fill("Cliente de prueba");
      await page
        .getByRole("textbox", { name: "Email del cliente", exact: false })
        .fill("cliente@example.test");
      await page
        .locator(".pos-customer-details")
        .getByRole("button", { name: "Listo", exact: true })
        .click();
      await page
        .getByRole("button", {
          name: "Cliente: Cliente de prueba. Editar cliente",
          exact: true,
        })
        .click();
      expect(
        await page
          .getByRole("textbox", { name: "Email del cliente", exact: false })
          .inputValue(),
      ).toBe("cliente@example.test");
      await page
        .locator(".pos-customer-details")
        .getByRole("button", { name: "Listo", exact: true })
        .click();
      await page
        .getByRole("button", {
          name: "Localizador 1 · Automático · Cambiar",
          exact: true,
        })
        .click();
      expect(await page.getByRole("dialog").count()).toBe(0);
      expect(
        await page
          .getByRole("button", { name: "Localizador 2, ocupado", exact: true })
          .isDisabled(),
      ).toBe(true);
      await page
        .getByRole("button", { name: "Localizador 3", exact: true })
        .click();
      expect(
        await page
          .getByRole("button", { name: "Localizador 3 · Cambiar", exact: true })
          .isVisible(),
      ).toBe(true);
      await page
        .getByRole("combobox", { name: "Lugar de consumo", exact: true })
        .selectOption("table");
      expect(
        await page
          .getByRole("combobox", { name: "Forma de consumo", exact: true })
          .isDisabled(),
      ).toBe(true);
      expect(
        await page
          .getByRole("combobox", { name: "Mesa", exact: true })
          .isVisible(),
      ).toBe(true);
      await page
        .getByRole("combobox", { name: "Lugar de consumo", exact: true })
        .selectOption("delivery");
      expect(
        await page
          .getByRole("textbox", {
            name: "Número del pedido externo",
            exact: false,
          })
          .isVisible(),
      ).toBe(true);
      await page.evaluate(() =>
        (
          window as unknown as { lockRegister: (value: boolean) => void }
        ).lockRegister(true),
      );
      expect(
        await page
          .getByRole("combobox", { name: "Lugar de consumo", exact: true })
          .isDisabled(),
      ).toBe(true);
      expect(
        await page
          .getByRole("button", { name: "Localizador 3 · Cambiar", exact: true })
          .isDisabled(),
      ).toBe(true);
      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  },
);

it.skipIf(!chrome).each([320, 768, 1280])(
  "fits the category and product grids at %ipx without horizontal overflow or small touch targets",
  async (width) => {
    const app = await open(width);
    const page = app.page;
    try {
      const geometry = () =>
        page.evaluate(() => ({
          width: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
          footerBottom: document
            .querySelector("footer")!
            .getBoundingClientRect().bottom,
          viewportHeight: window.innerHeight,
          setup: document
            .querySelector("[data-pos-order-setup]")!
            .getBoundingClientRect().height,
          card: document
            .querySelector(".pos-product-card")!
            .getBoundingClientRect().height,
          select: document.querySelector("select")!.getBoundingClientRect()
            .height,
        }));
      const initial = await geometry();
      expect(initial.scrollWidth).toBeLessThanOrEqual(initial.width);
      expect(initial.card).toBeGreaterThanOrEqual(44);
      expect(initial.select).toBeGreaterThanOrEqual(44);
      if (width >= 768) expect(initial.setup).toBeLessThan(80);
      const locator = page.getByRole("button", {
        name: "Localizador 1 · Automático · Cambiar",
        exact: true,
      });
      expect(await locator.innerText()).toContain("1");
      expect(
        await locator
          .locator("span:visible")
          .evaluateAll((elements) =>
            elements.some(
              (element) => element.scrollWidth > element.clientWidth,
            ),
          ),
      ).toBe(false);
      expect(initial.footerBottom).toBeLessThanOrEqual(initial.viewportHeight);
      await page.screenshot({
        path: path.join(screenshotDir, `kybo-pos-categories-${width}.png`),
        fullPage: true,
      });
      await page
        .getByRole("button", {
          name: "Ver productos de Bubble Teas",
          exact: true,
        })
        .click();
      const products = await geometry();
      expect(products.scrollWidth).toBeLessThanOrEqual(products.width);
      expect(products.card).toBe(initial.card);
      expect(products.footerBottom).toBeLessThanOrEqual(
        products.viewportHeight,
      );
      await page.screenshot({
        path: path.join(screenshotDir, `kybo-pos-products-${width}.png`),
        fullPage: true,
      });
      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  },
);
