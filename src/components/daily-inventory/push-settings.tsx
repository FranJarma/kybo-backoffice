"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Settings = { active: boolean; publicKey: string | null };
async function save(branchId: string, data: unknown) {
  const response = await fetch("/api/inventory/daily-controls/devices", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Kybo-Branch-Id": branchId,
    },
    body: JSON.stringify(data),
  });
  const body = await response.json();
  if (!response.ok)
    throw new Error(body.error || "No pudimos guardar el dispositivo.");
  return body as Settings;
}

function support() {
  const ios =
    /iPad|iPod|iPhone/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (
    ios &&
    !window.matchMedia("(display-mode: standalone)").matches &&
    !(navigator as Navigator & { standalone?: boolean }).standalone
  )
    return "En Safari, elegí Compartir y Agregar a inicio. Abrí Kybo desde ese ícono para activar los avisos.";
  if (
    !window.isSecureContext ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  )
    return "Abrí Kybo en un navegador compatible con avisos móviles.";
  if (Notification.permission === "denied")
    return "Habilitá las notificaciones de Kybo en los ajustes de este dispositivo.";
  return "";
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export function PushSettings({ branchId }: { branchId: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    if (settings)
      window.dispatchEvent(
        new CustomEvent("kybo:push-activated", { detail: settings.active }),
      );
  }, [settings]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let ignore = false;
    async function load() {
      const hint = support();
      if (hint) {
        setMessage(hint);
        return;
      }
      const subscription = await currentSubscription();
      const status = await save(branchId, {
        action: "status",
        endpoint: subscription?.endpoint ?? null,
      });
      if (!ignore) setSettings(status);
    }
    load().catch(() => {
      if (!ignore)
        setMessage(
          "No pudimos verificar este dispositivo. Volvé a abrir la campana.",
        );
    });
    return () => {
      ignore = true;
    };
  }, [branchId]);

  async function test() {
    if (busy || !settings?.active) return;
    setBusy(true);
    try {
      const subscription = await currentSubscription();
      const next = subscription
        ? await save(branchId, {
            action: "test",
            endpoint: subscription.endpoint,
          })
        : { ...settings, active: false };
      setSettings(next);
      setMessage(
        next.active
          ? "Prueba enviada. Revisá las notificaciones del celular."
          : "Volvé a activar los avisos en este dispositivo.",
      );
    } catch {
      setMessage("No pudimos enviar la prueba. Volvé a intentarlo.");
    } finally {
      setBusy(false);
    }
  }

  async function toggle() {
    if (!settings || busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (settings.active) {
        const subscription = await currentSubscription();
        if (subscription) {
          setSettings(
            await save(branchId, {
              action: "disable",
              endpoint: subscription.endpoint,
            }),
          );
          await subscription.unsubscribe();
        } else setSettings({ ...settings, active: false });
        return;
      }
      if (!settings.publicKey) return;
      if ((await Notification.requestPermission()) !== "granted") {
        setMessage(
          support() ||
            "Necesitamos tu permiso para mostrar avisos en este dispositivo.",
        );
        return;
      }
      await navigator.serviceWorker.register("/inventory-push.js", {
        scope: "/",
      });
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: settings.publicKey,
      });
      setSettings(
        await save(branchId, {
          action: "enable",
          subscription: subscription.toJSON(),
        }),
      );
    } catch (error) {
      setMessage(
        error instanceof Error && error.message.startsWith("Este dispositivo")
          ? error.message
          : "No pudimos cambiar los avisos. Revisá los permisos y volvé a intentarlo.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Avisos en este dispositivo"
      className="mt-3 space-y-2 border-t border-line pt-3 text-sm"
    >
      <p className="font-semibold">
        {settings?.active
          ? "Avisos activados en este dispositivo"
          : "Avisos en el celular"}
      </p>
      <p role="status" className="text-muted">
        {message ||
          (!settings
            ? "Verificando el dispositivo…"
            : !settings.active && !settings.publicKey
              ? "Los avisos móviles no están disponibles en este entorno."
              : "Recibí avisos de apertura pendiente de aprobación, cierres, desvíos críticos e insumos sin contar, incluso con Kybo cerrado.")}
      </p>
      {settings?.active && settings.publicKey && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => void test()}
          disabled={busy}
        >
          Probar aviso
        </Button>
      )}
      {settings && (settings.publicKey || settings.active) && (
        <Button
          type="button"
          variant={settings.active ? "ghost" : "outline"}
          disabled={busy}
          onClick={() => void toggle()}
          className="w-full"
        >
          {busy
            ? "Un momento…"
            : settings.active
              ? "Desactivar en este dispositivo"
              : "Activar en este dispositivo"}
        </Button>
      )}
    </section>
  );
}
