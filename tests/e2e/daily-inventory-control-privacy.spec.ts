import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";

test.skip(
  !process.env.E2E_COUNT_FIXTURE_FILE,
  "Run only through scripts/e2e-inventory-counts.ts with its disposable fixture.",
);

const root = "/api/inventory/daily-controls";
const pageRoot = "/operations/inventory-control";
const privateCollections = ["/settings", "/reviews", "/options", "/overrides"];
const privateKeys = [
  "expectedQuantity",
  "expectedFromPreviousObservation",
  "bookPhysicalAtCutoff",
  "bookQuantity",
  "periodDifference",
  "bookAdjustmentNeeded",
  "periodVariance",
  "bookVariance",
  "unitCost",
  "valuation",
  "itemTolerances",
  "reviewSequence",
  "comparisonId",
];
type Username =
  "qa_count_admin" | "qa_count_manager" | "qa_count_staff" | "qa_count_store";
type Fixture = {
  branchId: string;
  users: Record<Username, { id: string; role: string; username: string }>;
};

async function fixture(): Promise<Fixture> {
  return JSON.parse(
    await readFile(process.env.E2E_COUNT_FIXTURE_FILE!, "utf8"),
  );
}

function origin() {
  const value = process.env.PLAYWRIGHT_BASE_URL;
  if (!value || !/^http:\/\/127\.0\.0\.1:\d+$/.test(value))
    throw new Error("The privacy suite requires the isolated loopback app.");
  return value;
}

async function authenticate(context: BrowserContext, username: Username) {
  const request = context.request;
  const data = await fixture();
  const statePath = join(
    dirname(process.env.E2E_COUNT_FIXTURE_FILE!),
    `privacy-session-${username}.json`,
  );
  // A role authenticates once through the real endpoint. Reusing its real
  // cookies avoids hammering the normal sign-in rate limit across test cases
  // and worker restarts. These files live only in the supervisor's temporary
  // directory and are removed together with its disposable database.
  let cached: { cookies: Parameters<BrowserContext["addCookies"]>[0] } | null =
    null;
  try {
    cached = JSON.parse(await readFile(statePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (cached) {
    await context.clearCookies();
    await context.addCookies(cached.cookies);
    const current = await request.get("/api/auth/get-session");
    expect(current.status()).toBe(200);
    expect((await current.json()).user.id).toBe(data.users[username].id);
    return data;
  }
  const response = await request.post("/api/auth/sign-in/username", {
    headers: { Origin: origin() },
    data: { username, password: process.env.E2E_PASSWORD },
  });
  expect(response.status(), `real authentication for ${username}`).toBe(200);
  if (username === "qa_count_admin" || username === "qa_count_manager") {
    const selection = await request.post("/api/branches/select", {
      headers: { Origin: origin() },
      data: { branchId: data.branchId },
    });
    expect(selection.status()).toBe(200);
  }
  await writeFile(statePath, JSON.stringify(await context.storageState()), {
    mode: 0o600,
  });
  return data;
}

function noPrivateFields(value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) noPrivateFields(item);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      expect(
        privateKeys,
        `private field ${key} in a public response`,
      ).not.toContain(key);
      noPrivateFields(item);
    }
  }
}

function noPrivateSerialization(text: string) {
  for (const key of privateKeys) {
    expect(text).not.toContain(`"${key}":`);
    expect(text).not.toContain(`\\"${key}\\":`);
  }
}

async function assertDenied(
  request: APIRequestContext,
  path: string,
  branchId: string,
) {
  const response = await request.get(`${root}${path}`, {
    headers: { "X-Kybo-Branch-Id": branchId },
  });
  expect(response.status(), path).toBe(403);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const body = await response.json();
  expect(Object.keys(body).sort()).toEqual(["code", "error"]);
  expect(body.code).toBe("FORBIDDEN");
  noPrivateFields(body);
  expect(JSON.stringify(body)).not.toMatch(
    /select .* from |postgres|sqlstate/i,
  );
}

for (const username of [
  "qa_count_admin",
  "qa_count_manager",
  "qa_count_staff",
  "qa_count_store",
] as const) {
  test(`el transporte real aplica los permisos de ${username}`, async ({
    context,
  }) => {
    test.setTimeout(120_000);
    const data = await authenticate(context, username);
    for (const path of privateCollections) {
      if (username === "qa_count_admin") {
        const response = await context.request.get(`${root}${path}`);
        expect(response.status(), path).toBe(200);
        expect(response.headers()["cache-control"]).toContain("no-store");
        expect(await response.json()).toHaveProperty("branchId", data.branchId);
      } else {
        await assertDenied(context.request, path, data.branchId);
      }
    }
    const capture = await context.request.get(root, {
      headers: { "X-Kybo-Branch-Id": data.branchId },
    });
    const canCapture =
      username === "qa_count_admin" || username === "qa_count_manager";
    expect(capture.status()).toBe(canCapture ? 200 : 403);
    const captureBody = await capture.json();
    noPrivateFields(captureBody);
    if (canCapture) {
      expect(captureBody).toHaveProperty("current");
      expect(captureBody).toHaveProperty("pendingRecounts");
    }
    if (username !== "qa_count_admin") {
      const id = randomUUID();
      await assertDenied(context.request, `/${id}/review`, data.branchId);
      await assertDenied(
        context.request,
        `/${id}/reconcile?observationId=${randomUUID()}`,
        data.branchId,
      );
      for (const [method, path] of [
        ["PATCH", "/settings"],
        ["POST", "/overrides"],
        ["POST", `/${id}/review`],
        ["POST", `/${id}/reconcile`],
      ]) {
        const response = await context.request.fetch(`${root}${path}`, {
          method,
          headers: {
            Origin: origin(),
            "X-Kybo-Branch-Id": data.branchId,
          },
          data: {},
        });
        expect(response.status(), `${method} ${path}`).toBe(403);
        expect(Object.keys(await response.json()).sort()).toEqual([
          "code",
          "error",
        ]);
      }
    }
  });
}

for (const username of [
  "qa_count_manager",
  "qa_count_staff",
  "qa_count_store",
] as const) {
  test(`HTML y RSC no entregan la superficie privada a ${username}`, async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    await authenticate(context, username);
    for (const suffix of ["/settings", "/reviews"]) {
      const variants: Record<string, string>[] = [{}, { RSC: "1" }];
      for (const headers of variants) {
        const response = await context.request.get(
          `${pageRoot}${suffix}${headers.RSC ? "?_rsc" : ""}`,
          {
            headers,
            maxRedirects: 0,
          },
        );
        const body = await response.text();
        noPrivateSerialization(body);
        const redirected =
          ([303, 307, 308].includes(response.status()) &&
            response.headers().location?.includes("/sales")) ||
          (body.includes("NEXT_REDIRECT") && body.includes("/sales"));
        expect(
          redirected,
          `${username} ${suffix} must reject before rendering: ${JSON.stringify(
            {
              status: response.status(),
              location: response.headers().location,
              contentType: response.headers()["content-type"],
              redirect: body.includes("NEXT_REDIRECT"),
            },
          )}`,
        ).toBeTruthy();
      }
    }
    const captureRsc = await context.request.get(`${pageRoot}?_rsc`, {
      headers: { RSC: "1" },
      maxRedirects: 0,
    });
    const serialized = await captureRsc.text();
    noPrivateSerialization(serialized);
    if (username === "qa_count_manager") {
      expect(captureRsc.status()).toBe(200);
      expect(captureRsc.headers()["content-type"]).toContain(
        "text/x-component",
      );
      await page.goto(pageRoot);
      await expect(
        page.getByRole("heading", {
          name: "Control de Inventario Diario",
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.locator(`a[href="${pageRoot}/reviews"]`)).toHaveCount(
        0,
      );
      await expect(page.locator(`a[href="${pageRoot}/settings"]`)).toHaveCount(
        0,
      );
    } else {
      expect(
        captureRsc.headers().location?.includes("/sales") ||
          serialized.includes("NEXT_REDIRECT"),
      ).toBeTruthy();
    }
  });
}

async function changeToManager(context: BrowserContext, controlPage: Page) {
  const otherTab = await context.newPage();
  await otherTab.goto("/login");
  await otherTab.bringToFront();
  await authenticate(context, "qa_count_manager");
  await controlPage.bringToFront();
  // Headless Chromium does not consistently produce a window-focus event when
  // a tab is brought forward. Deliver the resume event to the real page; the
  // application must recheck its genuine session and remove private state.
  // No API response, identity guard, or component state is mocked here.
  await controlPage.evaluate(() => window.dispatchEvent(new Event("focus")));
  return otherTab;
}

async function assertPrivateFormCleared(page: Page, privateText: string) {
  await expect(page.locator("#count-settings-reason")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Guardar configuración", exact: true }),
  ).toHaveCount(0);
  const values = await page
    .locator("input,textarea")
    .evaluateAll((elements) =>
      elements.map((element) => (element as HTMLInputElement).value),
    );
  expect(values).not.toContain(privateText);
}

test("al reanudar una pestaña cambia la identidad y borra el formulario privado", async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  await authenticate(context, "qa_count_admin");
  await page.goto(`${pageRoot}/settings`);
  const privateText = `Nota privada local ${randomUUID()}`;
  await page.locator("#count-settings-reason").fill(privateText);
  const otherTab = await changeToManager(context, page);
  try {
    await assertPrivateFormCleared(page, privateText);
    await assertDenied(
      context.request,
      "/settings",
      (await fixture()).branchId,
    );
  } finally {
    await otherTab.close();
  }
});

test("volver en el historial y restaurar la página no recupera datos del admin anterior", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const pageEvents: boolean[] = [];
    Object.assign(window, { inventoryCountPageShows: pageEvents });
    window.addEventListener("pageshow", (event) =>
      pageEvents.push(event.persisted),
    );
  });
  await authenticate(context, "qa_count_admin");
  await page.goto(`${pageRoot}/settings`);
  const privateText = `Investigación local ${randomUUID()}`;
  await page.locator("#count-settings-reason").fill(privateText);
  await page.goto(pageRoot);
  const otherTab = await changeToManager(context, page);
  try {
    await page.goBack();
    await assertPrivateFormCleared(page, privateText);
    const actualPageShows = await page.evaluate(
      () =>
        (window as Window & { inventoryCountPageShows?: boolean[] })
          .inventoryCountPageShows ?? [],
    );
    await testInfo.attach("actual-page-restoration-events", {
      body: JSON.stringify({ persistedEvents: actualPageShows }),
      contentType: "application/json",
    });
    // Playwright/Chromium may disable the cache engine. Exercise the resume
    // notification explicitly as a separate event-path check, without claiming
    // that the browser actually restored this page from its back/forward cache.
    await page.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      ),
    );
    await assertPrivateFormCleared(page, privateText);
  } finally {
    await otherTab.close();
  }
});
