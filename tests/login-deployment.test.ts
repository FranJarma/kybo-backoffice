import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import LoginPage from "@/app/login/page";
import { AppError } from "@/lib/errors";
import { requirePageActor } from "@/modules/branches/page-context";
import { operationalActor } from "@/modules/branches/http";

const deployment = "kybo-123-team.vercel.app";
const canonical = "https://kybo.example";
const requestHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  redirect: (url: string) => {
    throw new Error("redirect:" + url);
  },
}));
vi.mock("@/modules/branches/http", () => ({ operationalActor: vi.fn() }));

beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("VERCEL_URL", deployment);
  vi.stubEnv("BETTER_AUTH_URL", canonical);
  vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "https://alias.kybo.example");
  requestHeaders.set("host", deployment);
  requestHeaders.set("x-forwarded-host", "outside.example");
});
afterEach(() => vi.unstubAllEnvs());

function login(returnTo?: string) {
  return LoginPage({ searchParams: Promise.resolve({ returnTo }) });
}

it("sends a production deployment login to the configured site before collecting credentials", async () => {
  await expect(login("/staff/attendance")).rejects.toThrow(
    "redirect:https://kybo.example/login?returnTo=%2Fstaff%2Fattendance",
  );
  await expect(login("//outside.example")).rejects.toThrow(
    /^redirect:https:\/\/kybo\.example\/login$/,
  );
});

it.each(["kybo.example", "alias.kybo.example"])(
  "keeps the production form on %s without a redirect loop",
  async (host) => {
    requestHeaders.set("host", host);
    expect(renderToStaticMarkup(await login())).toContain("Ingresá a Kybo");
  },
);

it("keeps preview credentials on the preview and labels it", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(renderToStaticMarkup(await login())).toContain("Vista previa");
});

it("redirects a signed-out page even if it renders before its layout", async () => {
  vi.mocked(operationalActor).mockRejectedValueOnce(
    new AppError("UNAUTHORIZED", "Iniciá sesión", 401),
  );
  await expect(requirePageActor()).rejects.toThrow("redirect:/login");
  vi.mocked(operationalActor).mockRejectedValueOnce(new Error("database"));
  await expect(requirePageActor()).rejects.toThrow("database");
});
