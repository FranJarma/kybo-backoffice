import { loopbackBrowserArgs } from "./helpers/loopback-browser";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  chromium,
  expect as browserExpect,
  type Browser,
} from "@playwright/test";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const chrome =
  process.env.E2E_BROWSER_PATH ||
  (existsSync("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe")
    ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
    : "");
let browser: Browser | undefined;
let server: Server | undefined;
let baseURL = "";

beforeAll(async () => {
  if (!chrome) return;
  const localRequire = createRequire(import.meta.url);
  const tsxRequire = createRequire(localRequire.resolve("tsx"));
  const esbuild = (await import(
    pathToFileURL(tsxRequire.resolve("esbuild")).href
  )) as {
    build(
      options: Record<string, unknown>,
    ): Promise<{ outputFiles: { text: string }[] }>;
  };
  const built = await esbuild.build({
    entryPoints: ["tests/helpers/query-state-ui.tsx"],
    bundle: true,
    write: false,
    platform: "browser",
    jsx: "automatic",
    define: { "process.env": JSON.stringify({ NODE_ENV: "test" }) },
    logLevel: "silent",
  });
  const bundle = built.outputFiles[0].text;
  server = createServer((request, response) => {
    if (request.url === "/app.js") {
      response.writeHead(200, { "Content-Type": "text/javascript" });
      response.end(bundle);
    } else {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end(
        '<!doctype html><html><body><main id="root"></main><script src="/app.js"></script></body></html>',
      );
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: loopbackBrowserArgs,
  });
}, 60000);

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  if (server)
    await new Promise<void>((resolve) => server!.close(() => resolve()));
});

it.skipIf(!chrome)(
  "restores from the URL, merges independent controls and handles native history without stale closures",
  async () => {
    const context = await browser!.newContext({ serviceWorkers: "block" });
    try {
      await context.route("**/*", (route) =>
        new URL(route.request().url()).hostname === "127.0.0.1"
          ? route.continue()
          : route.abort(),
      );
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const check = async (testId: string, value: string) =>
        browserExpect(page.getByTestId(testId)).toHaveText(value);
      const url = () => new URL(page.url());
      const historyLength = () => page.evaluate(() => history.length);
      await page.goto(
        `${baseURL}/?selectedTab=history&status=open&offset=3&q=milk&campaign=one&campaign=two&account=12#anchor`,
      );
      await check("tab", "history");
      await check("status", "open");
      await check("offset", "3");
      await check("search", "milk");
      await check("account", "12");
      const initialLength = await historyLength();

      // Repeating a selection is a no-op and must not clear unrelated paging.
      await page.getByRole("button", { name: "Open", exact: true }).click();
      expect(await historyLength()).toBe(initialLength);
      await check("offset", "3");
      await page.getByRole("button", { name: "Closed", exact: true }).click();
      await check("status", "closed");
      await check("offset", "0");
      expect(url().searchParams.has("offset")).toBe(false);
      await page.getByRole("button", { name: "New", exact: true }).click();
      await check("tab", "new");
      expect(url().searchParams.get("status")).toBe("closed");
      expect(url().hash).toBe("#anchor");
      expect(url().searchParams.getAll("campaign")).toEqual(["one", "two"]);

      await page.goBack();
      await check("tab", "history");
      await check("status", "closed");
      await page.goBack();
      await check("status", "open");
      await check("offset", "3");
      await page.goForward();
      await check("status", "closed");
      await page.goForward();
      await check("tab", "new");
      expect(url().searchParams.has("selectedTab")).toBe(false);
      await page.reload();
      await check("tab", "new");
      await check("status", "closed");

      await page.getByRole("button", { name: "Increment twice" }).click();
      await check("offset", "2");
      expect(url().searchParams.get("offset")).toBe("2");
      // Queue a functional search callback, then mutate tab and search/account in
      // the same browser turn. The delayed callback must read the fresher URL.
      const beforeRace = await historyLength();
      await page.evaluate(() => {
        const click = (label: string) =>
          Array.from(document.querySelectorAll("button"))
            .find((button) => button.textContent === label)!
            .click();
        click("Delayed search");
        click("History");
        click("Update query");
      });
      await check("tab", "history");
      await check("search", "fresh tea");
      await check("offset", "0");
      await check("account", "");
      expect(await historyLength()).toBe(beforeRace + 1);
      expect(url().searchParams.get("selectedTab")).toBe("history");
      expect(url().searchParams.get("q")).toBe("fresh tea");
      expect(url().searchParams.get("status")).toBe("closed");
      expect(url().searchParams.has("account")).toBe(false);
      expect(url().searchParams.has("offset")).toBe(false);
      expect(url().hash).toBe("#anchor");

      // A direct malformed/duplicate link decodes the first value of each key;
      // an explicit selection canonicalizes only its owned key.
      await page.goto(
        `${baseURL}/?selectedTab=invalid&selectedTab=history&offset=bad&offset=4&status=closed&status=open#anchor`,
      );
      await check("tab", "new");
      await check("offset", "0");
      await check("status", "closed");
      await page.getByRole("button", { name: "Closed", exact: true }).click();
      expect(url().searchParams.getAll("status")).toEqual(["closed"]);
      expect(url().searchParams.getAll("offset")).toEqual(["bad", "4"]);
      expect(url().searchParams.getAll("selectedTab")).toEqual([
        "invalid",
        "history",
      ]);
      expect(url().hash).toBe("#anchor");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  },
  60000,
);
