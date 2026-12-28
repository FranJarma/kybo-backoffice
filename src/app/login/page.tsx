import Image from "next/image";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { safeLoginReturn } from "@/lib/login-return";
import { configuredOrigins } from "@/lib/origins";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string }>;
}) {
  const returnTo = safeLoginReturn((await searchParams).returnTo);
  const deployment = process.env.VERCEL === "1" && process.env.VERCEL_ENV;
  if (deployment === "production") {
    // A deployment URL can serve the page without being an allowed POST origin.
    // Move only the form, never credentials. The host cannot supply a destination.
    const origins = configuredOrigins();
    const canonical = origins[0];
    const host = (await headers()).get("host")?.toLowerCase();
    if (
      canonical?.startsWith("https://") &&
      host &&
      !origins.includes(`https://${host}`)
    ) {
      const login = new URL("/login", canonical);
      if (returnTo !== "/") login.searchParams.set("returnTo", returnTo);
      redirect(login.href);
    }
  }
  return (
    <main className="grid min-h-dvh bg-white lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-brand lg:block">
        <Image
          src="/assets/login-kybo-artwork.webp"
          alt=""
          fill
          sizes="(min-width: 1024px) 50vw, 1px"
          className="object-cover"
        />
      </div>
      <section
        aria-labelledby="login-heading"
        className="flex min-w-0 flex-col px-6 py-8 sm:px-10 lg:px-12"
      >
        <div className="mx-auto flex w-full max-w-md items-center gap-4">
          <Image
            src="/assets/kybo-logo.png"
            width={130}
            height={70}
            alt="Kybo"
            className="h-auto w-28 object-contain"
            preload
          />
          <span className="rounded-lg bg-amber-100 px-3 py-2 text-sm font-bold text-amber-950">
            Pruebas · Stock ficticio
          </span>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-start py-12 sm:py-16 lg:justify-center">
          <div className="mb-8">
            <h1
              id="login-heading"
              className="text-3xl font-extrabold tracking-tight text-brand"
            >
              Probá Kybo
            </h1>
            <p className="mt-3 max-w-sm text-base leading-7 text-muted">
              Ingresá con tu cuenta habitual. Las ventas, compras y movimientos de esta copia quedan separados del local.
            </p>
          </div>
          <LoginForm returnTo={returnTo} />
        </div>
      </section>
    </main>
  );
}
