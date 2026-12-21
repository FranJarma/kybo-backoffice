"use client";
import Link from "next/link";
import {
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CircleCheck,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OperationAlert } from "@/components/ui/operation-alert";
import { safeLoginReturn } from "@/lib/login-return";
import { passwordChangeLocation } from "@/modules/password-policy/validation";
const subscribe = () => () => {};

export function loginErrorMessage(
  status: number,
  result: { code?: string; error?: string } | null,
) {
  if (status === 429) return "Demasiados intentos. Probá de nuevo más tarde.";
  if (status >= 500)
    return "El servicio de ingreso no está disponible. Probá de nuevo en unos minutos.";
  if (result?.code === "INVITATION_INVALID")
    return "La invitación no está vigente o la cuenta no está habilitada. Pedí una nueva invitación a Administración.";
  if (
    (result?.code === "TEMPORARY_PASSWORD_EXPIRED" ||
      result?.code === "PASSWORD_POLICY_STALE") &&
    typeof result.error === "string"
  )
    return result.error;
  if (
    status === 403 &&
    ["FORBIDDEN", "INVALID_ORIGIN"].includes(result?.code ?? "")
  )
    return "Este enlace no permite iniciar sesión. Abrí Kybo desde el enlace oficial del local.";
  if (!result || status < 400)
    return "No recibimos una respuesta válida de Kybo. Actualizá la página y volvé a intentar.";
  return "Revisá el usuario y la contraseña.";
}

export function LoginForm({
  returnTo = "/",
  invitationToken,
}: { returnTo?: string; invitationToken?: string } = {}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"idle" | "verifying" | "opening">("idle");
  const [navigating, startNavigation] = useTransition();
  const busy = phase !== "idle" || navigating;
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (username.includes("@")) {
      setError("Ingresá tu nombre de usuario, no tu correo electrónico.");
      return;
    }
    setPhase("verifying");
    try {
      const response = await fetch("/api/auth/sign-in/username", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(invitationToken ? { "X-Kybo-Invitation": invitationToken } : {}),
        },
        body: JSON.stringify({
          username: username.trim().toLowerCase(),
          password,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.user?.id) {
        setPhase("idle");
        setError(loginErrorMessage(response.status, result));
        return;
      }
      setPassword("");
      setPasswordVisible(false);
      setPhase("opening");
      const destination = safeLoginReturn(returnTo);
      const nextPage = result.passwordPolicy?.required
        ? passwordChangeLocation(
            destination,
            result.onboarding?.needed === true,
          )
        : result.onboarding?.needed
          ? `/onboarding?returnTo=${encodeURIComponent(destination)}`
          : destination;
      startNavigation(() => {
        router.replace(nextPage);
        // The cookie was set by a fetch, so invalidate any pre-login route data.
        router.refresh();
      });
    } catch {
      setError("No hay conexión. Probá de nuevo.");
      setPhase("idle");
    }
  }
  return (
    <form onSubmit={submit} aria-busy={busy} aria-describedby="login-progress">
      <fieldset disabled={!hydrated || busy} className="space-y-6">
        <div>
          <Label htmlFor="username" required>
            Usuario
          </Label>
          <div className="relative">
            <UserRound
              size={18}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
            />
            <Input
              id="username"
              name="username"
              autoComplete="username"
              type="text"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Tu nombre de usuario"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="h-12 pl-11"
            />
          </div>
        </div>
        <div>
          <Label htmlFor="password" required>
            Contraseña
          </Label>
          <div className="relative">
            <LockKeyhole
              size={18}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
            />
            <Input
              id="password"
              autoComplete="current-password"
              type={passwordVisible ? "text" : "password"}
              placeholder="Ingresá tu contraseña"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 pl-11 pr-14"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={
                passwordVisible ? "Ocultar contraseña" : "Mostrar contraseña"
              }
              aria-pressed={passwordVisible}
              aria-controls="password"
              onClick={() => setPasswordVisible((visible) => !visible)}
              className="absolute right-0.5 top-1/2 -translate-y-1/2 text-muted"
            >
              {passwordVisible ? (
                <EyeOff size={18} aria-hidden="true" />
              ) : (
                <Eye size={18} aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>
        <Link
          href={`/recover-password?returnTo=${encodeURIComponent(safeLoginReturn(returnTo))}`}
          className="inline-flex min-h-11 items-center rounded text-sm font-semibold text-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:pointer-events-none aria-disabled:opacity-50"
          aria-disabled={busy}
          tabIndex={busy ? -1 : undefined}
        >
          Olvidé mi contraseña
        </Link>
        <OperationAlert
          title="No pudimos iniciar sesión"
          message={error}
          tone="error"
        />
        <Button
          type="submit"
          disabled={busy}
          className="h-12 w-full disabled:opacity-100"
        >
          {phase === "opening"
            ? "Abriendo Kybo…"
            : busy
              ? "Verificando acceso…"
              : "Ingresar"}
          {busy ? (
            <LoaderCircle
              size={18}
              aria-hidden="true"
              className="motion-safe:animate-spin"
            />
          ) : (
            <ArrowRight size={18} aria-hidden="true" />
          )}
        </Button>
      </fieldset>
      <p
        id="login-progress"
        role="status"
        aria-live="polite"
        className="mt-4 flex min-h-5 items-start gap-2 text-xs leading-5 text-muted"
      >
        {phase === "opening" ? (
          <>
            <CircleCheck
              size={16}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-emerald-600"
            />
            <span>Acceso confirmado. Estamos abriendo tu espacio.</span>
          </>
        ) : phase === "verifying" ? (
          "Estamos verificando tu acceso."
        ) : null}
      </p>
    </form>
  );
}
