import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import type { AppDb } from "@/db/client";
import * as schema from "@/db/schema";
import { createAttendanceContext, testPassword } from "./helpers/attendance";
import {
  actorFromHeaders,
  createAuth,
  handleAuthRequest,
  provisionUser,
} from "@/lib/auth";
import { configuredOrigins } from "@/lib/origins";
import { issueTemporaryPassword } from "@/modules/password-policy/service";
let c: Awaited<ReturnType<typeof createAttendanceContext>>;
beforeAll(async () => {
  c = await createAttendanceContext(undefined, {
    attendanceAccess: true,
    passwordPolicy: true,
  });
}, 60000);
afterAll(async () => {
  await c?.close();
});

it("establishes a real username session on the production site and isolated preview", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const baseURL = "https://kybo.example";
  const host = "kybo-123-team.vercel.app";
  const username = "test.owner";
  const id = await provisionUser(c.db, {
    name: "Owner",
    username,
    password: testPassword,
    role: "admin",
  });
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_URL", host);
  vi.stubEnv("VERCEL_BRANCH_URL", "kybo-git-fix-team.vercel.app");
  vi.stubEnv("BETTER_AUTH_URL", baseURL);
  vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "");
  for (const environment of ["production", "preview"]) {
    vi.stubEnv("VERCEL_ENV", environment);
    const auth = createAuth(c.db, {
      baseURL,
      secret: "login-integration-test-only-secret-at-least-32-characters",
    });
    const login = (origin: string) =>
      handleAuthRequest(
        new Request(origin + "/api/auth/sign-in/username", {
          method: "POST",
          headers: {
            origin,
            "content-type": "application/json",
            "x-forwarded-for": "127.0.0.2",
          },
          body: JSON.stringify({ username, password: testPassword }),
        }),
        auth,
        configuredOrigins(),
      );
    const alias = "https://" + host;
    if (environment === "production") {
      const blocked = await login(alias);
      expect(blocked.status).toBe(403);
      expect(blocked.headers.has("set-cookie")).toBe(false);
    }
    const response = await login(environment === "preview" ? alias : baseURL);
    expect(response.status).toBe(200);
    expect((await response.json()).user.id).toBe(id);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("Secure");
    await expect(
      actorFromHeaders(
        new Headers({ cookie: cookie.split(";")[0] }),
        c.db,
        auth,
      ),
    ).resolves.toMatchObject({ id, role: "admin" });
  }
});

it.each([
  { temporary: false, maxQueries: 14 },
  { temporary: true, maxQueries: 16 },
])(
  "bounds the complete password login, including activation and policy checks ($temporary)",
  async ({ temporary, maxQueries }) => {
    const queries: string[] = [];
    const db = drizzle({
      client: c.client,
      schema,
      logger: { logQuery: (query) => queries.push(query) },
    }) as unknown as AppDb;
    const actor = temporary ? c.actors.staff : c.actors.admin;
    if (temporary)
      await db.transaction((tx) =>
        issueTemporaryPassword(tx, actor.id, c.actors.admin.id),
      );
    const origin = "https://kybo.example";
    const auth = createAuth(db, {
      baseURL: origin,
      secret: "login-performance-test-only-secret-at-least-32-characters",
    });
    queries.length = 0;
    const response = await handleAuthRequest(
      new Request(origin + "/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "x-forwarded-for": "127.0.0.1",
        },
        body: JSON.stringify({
          email: actor.id + "@test.local",
          password: testPassword,
        }),
      }),
      auth,
      [origin],
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("session_token");
    const result = await response.json();
    expect(result.passwordPolicy.required).toBe(temporary);
    if (temporary)
      expect(
        new Date(result.passwordPolicy.expiresAt).getTime() -
          new Date(result.passwordPolicy.firstLoginAt).getTime(),
      ).toBe(86400000);
    expect(queries.length).toBeLessThanOrEqual(maxQueries);
  },
);
