import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import type {
  CountCaptureDTO,
  CountSessionSummary,
} from "@/modules/inventory-counts/types";
import type { CountCaptureIndex } from "@/modules/inventory-counts/capture-queries";
import type { CountReviewDetailsDTO } from "@/modules/inventory-counts/review-queries";

test.skip(
  !process.env.E2E_COUNT_FIXTURE_FILE,
  "Use the disposable count supervisor.",
);
const base = "/api/inventory/daily-controls";
const pageRoot = "/operations/inventory-control";
const historyCanary = "DECLARACION_ANTERIOR_DE_LA_ENCARGADA";
const draftCanary = "BORRADOR_PERSONAL_QUE_NO_DEBE_CAMBIAR_DE_IDENTIDAD";
type Username = "qa_count_admin" | "qa_count_manager" | "qa_count_manager2";
type Fixture = {
  branchId: string;
  alternateBranchId: string;
  primaryItemId: string;
  users: Record<Username, { id: string }>;
};
async function fixture(): Promise<Fixture> {
  return JSON.parse(
    await readFile(process.env.E2E_COUNT_FIXTURE_FILE!, "utf8"),
  );
}
function origin() {
  const value = process.env.PLAYWRIGHT_BASE_URL;
  if (!value || !/^http:\/\/127\.0\.0\.1:\d+$/.test(value))
    throw new Error("Disposable loopback app required.");
  return value;
}
async function selectBranch(context: BrowserContext, branchId: string) {
  expect(
    (
      await context.request.post("/api/branches/select", {
        headers: { Origin: origin() },
        data: { branchId },
      })
    ).status(),
  ).toBe(200);
}
async function authenticate(context: BrowserContext, username: Username) {
  const data = await fixture();
  const file = join(
    dirname(process.env.E2E_COUNT_FIXTURE_FILE!),
    `capture-session-${username}.json`,
  );
  let cached: { cookies: Parameters<BrowserContext["addCookies"]>[0] } | null =
    null;
  try {
    cached = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await context.clearCookies();
  if (cached) await context.addCookies(cached.cookies);
  else {
    const response = await context.request.post("/api/auth/sign-in/username", {
      headers: { Origin: origin() },
      data: { username, password: process.env.E2E_PASSWORD },
    });
    expect(response.status()).toBe(200);
  }
  await selectBranch(context, data.branchId);
  expect(
    (await (await context.request.get("/api/auth/get-session")).json()).user.id,
  ).toBe(data.users[username].id);
  if (!cached)
    await writeFile(file, JSON.stringify(await context.storageState()), {
      mode: 0o600,
    });
  return data;
}
async function get<T>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(base + path);
  expect(response.status(), path).toBe(200);
  return response.json() as Promise<T>;
}
async function command<T>(
  context: BrowserContext,
  path: string,
  data: Record<string, unknown>,
  method = "POST",
): Promise<T> {
  const response = await context.request.fetch(base + path, {
    method,
    headers: { Origin: origin() },
    data: { ...data, requestId: randomUUID() },
  });
  expect(response.status(), `${path}: ${await response.text()}`).toBe(200);
  return (await response.json()).result as T;
}
async function prepare(page: Page, browser: Browser) {
  const data = await authenticate(page.context(), "qa_count_manager");
  let index = await get<CountCaptureIndex>(page.context(), "");
  let opening: CountCaptureDTO;
  if (index.current) opening = index.current;
  else {
    const created = await command<CountSessionSummary>(page.context(), "", {
      expectedSettingsRevision: index.settingsRevision,
    });
    opening = await get<CountCaptureDTO>(
      page.context(),
      `/${created.sessionId}`,
    );
  }
  if (opening.status === "draft") {
    for (const entry of opening.entries) {
      const started = await command<{
        stockToken: string;
        revision: number;
        sessionRevision: number;
      }>(page.context(), `/${opening.sessionId}/entries/${entry.entryId}`, {
        action: "start",
        expectedRevision: entry.revision,
        expectedSessionRevision: opening.revision,
      });
      const saved: { capture: CountCaptureDTO } = await command(
        page.context(),
        `/${opening.sessionId}/entries/${entry.entryId}`,
        {
          action: "save",
          expectedRevision: started.revision,
          expectedSessionRevision: started.sessionRevision,
          stockToken: started.stockToken,
          input: "0",
          inputUnit: entry.baseUnit,
          remainderInput: "",
          note: entry.itemId === data.primaryItemId ? historyCanary : "",
          conversionRevision: 1,
        },
      );
      opening = saved.capture;
    }
    opening = await command<CountCaptureDTO>(
      page.context(),
      `/${opening.sessionId}`,
      {
        action: "declaration",
        expectedRevision: opening.revision,
        pendingMovements: false,
        pendingMovementsNote: "",
      },
      "PATCH",
    );
    await command(page.context(), `/${opening.sessionId}/submit`, {
      expectedRevision: opening.revision,
      expectedManifestRevision: opening.manifestRevision,
    });
  }
  const owner = await browser.newContext({ baseURL: origin() });
  let sessionId: string;
  try {
    await authenticate(owner, "qa_count_admin");
    const detail = await get<CountReviewDetailsDTO>(
      owner,
      `/${opening.sessionId}/review`,
    );
    const selected = detail.comparisons.find(
      (row) => row.itemId === data.primaryItemId,
    )!;
    const sequence =
      BigInt(detail.reviewSequence) > BigInt(selected.reviewSequence)
        ? detail.reviewSequence
        : selected.reviewSequence;
    sessionId = (
      await command<CountSessionSummary>(
        owner,
        `/${opening.sessionId}/review`,
        {
          action: "recount",
          expectedRevision: detail.revision,
          expectedReviewSequence: sequence,
          entryIds: [selected.entryId],
          additionalScopes: [],
          assignedTo: data.users.qa_count_manager.id,
          reason: "Recuento ficticio para verificar el límite de identidad",
        },
      )
    ).sessionId;
  } finally {
    await owner.close();
  }
  await page.goto(`${pageRoot}?sessionId=${sessionId}`);
  await expect(page.locator("[data-count-entry]")).toHaveCount(1, {
    timeout: 30_000,
  });
  await page
    .getByRole("tab", { name: "Mis declaraciones", exact: true })
    .click();
  await page
    .locator("section[aria-label='Mis declaraciones'] summary")
    .first()
    .click();
  await expect(page.getByText(historyCanary, { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Planilla de hoy", exact: true }).click();
  index = await get<CountCaptureIndex>(page.context(), "");
  const capture = index.pendingRecounts.find(
    (row) => row.sessionId === sessionId,
  )!;
  const entry = capture.entries[0];
  await page.locator(`#count-${entry.entryId}-quantity`).fill("7");
  await page.locator(`#count-${entry.entryId}-note`).fill(draftCanary);
  await expect(
    page.getByRole("button", { name: "Guardar borrador", exact: true }),
  ).toBeEnabled();
  return { data, sessionId, entryId: entry.entryId };
}
async function loseCommittedResponse(
  page: Page,
  sessionId: string,
  entryId: string,
) {
  const bodies: string[] = [];
  let dropped = false;
  await page.route(
    `**${base}/${sessionId}/entries/${entryId}`,
    async (route) => {
      if (route.request().postDataJSON()?.action !== "save")
        return route.continue();
      bodies.push(route.request().postData()!);
      if (!dropped) {
        expect((await route.fetch()).status()).toBe(200);
        dropped = true;
        return route.abort("failed");
      }
      return route.continue();
    },
  );
  await page
    .getByRole("button", { name: "Guardar borrador", exact: true })
    .click();
  await expect(page.locator("#main-content").getByRole("alert")).toContainText(
    "No pudimos confirmar el guardado",
  );
  expect(bodies).toHaveLength(1);
  return bodies;
}
async function suspend(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
}
async function resume(page: Page) {
  await page.bringToFront();
  // Headless activation is not guaranteed to emit focus; exercise the actual
  // resume listener without claiming native BFCache restoration.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

for (const changed of ["cuenta", "sucursal"] as const) {
  test(`el cambio real de ${changed} en otra pestaña borra captura e historial y no reproduce la solicitud anterior`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const { data, sessionId, entryId } = await prepare(page, browser);
    const bodies = await loseCommittedResponse(page, sessionId, entryId);
    await suspend(page);
    const other = await page.context().newPage();
    try {
      if (changed === "cuenta")
        await authenticate(other.context(), "qa_count_manager2");
      else await selectBranch(other.context(), data.alternateBranchId);
      await other.goto(pageRoot);
      const identity = await (
        await other.request.get("/api/auth/get-session")
      ).json();
      const current = await (
        await other.request.get("/api/branches/current")
      ).json();
      expect(identity.user.id).toBe(
        data.users[
          changed === "cuenta" ? "qa_count_manager2" : "qa_count_manager"
        ].id,
      );
      expect(current.branch.id).toBe(
        changed === "cuenta" ? data.branchId : data.alternateBranchId,
      );
      await resume(page);
      await expect.soft(page.locator(`#count-${entryId}-note`)).toHaveCount(0);
      await expect
        .soft(page.locator("section[aria-label='Mis declaraciones']"))
        .toHaveCount(0);
      await expect
        .soft(page.locator("#main-content"))
        .not.toContainText(historyCanary);
      const retry = page.getByRole("button", {
        name: "Revalidar control",
        exact: true,
      });
      if (await retry.isVisible()) await retry.click();
      expect.soft(bodies).toHaveLength(1);
      await expect(page.locator("#main-content")).toContainText(
        "Tu acceso a este control cambió",
      );
    } finally {
      await other.close();
    }
  });
}

test("la misma identidad conserva el borrador al reanudar y recupera la respuesta incierta con la solicitud original", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { sessionId, entryId } = await prepare(page, browser);
  const note = page.locator(`#count-${entryId}-note`);
  await suspend(page);
  await expect.soft(note).not.toBeVisible();
  await resume(page);
  await expect(note).toBeVisible();
  await expect(note).toHaveValue(draftCanary);
  const bodies = await loseCommittedResponse(page, sessionId, entryId);
  await suspend(page);
  await resume(page);
  await expect(note).toBeVisible();
  await expect(note).toHaveValue(draftCanary);
  await page
    .getByRole("button", { name: "Revalidar control", exact: true })
    .click();
  await expect.poll(() => bodies.length).toBe(2);
  await expect(
    page.getByRole("button", { name: "Revalidando…", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Revalidar control", exact: true }),
  ).toHaveCount(0);
  expect(bodies[1]).toBe(bodies[0]);
  await expect(note).toHaveValue(draftCanary);
  await page
    .getByRole("tab", { name: "Mis declaraciones", exact: true })
    .click();
  await expect(page.getByText(historyCanary, { exact: true })).toBeVisible();
});
