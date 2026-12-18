"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PushSettings } from "./push-settings";
import { Bell } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import type { CountAlerts } from "@/modules/daily-inventory/types";

const endpoint = "/api/inventory/daily-controls/alerts";
export function InventoryAlerts({ branchId }: { branchId: string }) {
  const [data, setData] = useState<CountAlerts | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    function load() {
      if (document.visibilityState === "hidden") return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      fetch(endpoint, {
        headers: { "X-Kybo-Branch-Id": branchId },
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw new Error();
          const next = (await response.json()) as CountAlerts;
          if (!controller.signal.aborted) {
            setData(next);
            setError("");
          }
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setError("No pudimos consultar las alertas.");
        });
    }
    const openBell = () => setOpen(true);
    window.addEventListener("kybo:open-inventory-bell", openBell);
    load();
    const timer = window.setInterval(load, 60_000);
    window.addEventListener("focus", load);
    window.addEventListener("kybo:inventory-control-changed", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      request.current?.abort();
      window.removeEventListener("kybo:open-inventory-bell", openBell);
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener("kybo:inventory-control-changed", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [branchId]);

  async function markRead(countId: string) {
    if (reading) return;
    setReading(countId);
    request.current?.abort();
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Kybo-Branch-Id": branchId,
        },
        body: JSON.stringify({ countId }),
      });
      if (!response.ok) throw new Error();
      setData((await response.json()) as CountAlerts);
      setError("");
    } catch {
      setError("No pudimos marcar la alerta como leída. Volvé a intentarlo.");
    } finally {
      setReading(null);
    }
  }
  const total = data?.total ?? 0;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative size-11 shrink-0 text-muted hover:text-brand"
          aria-label={`Alertas de inventario${total ? `: ${total} pendientes` : ""}`}
        >
          <Bell size={21} aria-hidden="true" />
          {total > 0 && (
            <span className="absolute top-0.5 right-0.5 min-w-5 rounded-full bg-red-700 px-1 text-center text-xs font-bold text-white">
              {total > 99 ? "99+" : total}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="z-[100] max-h-[min(90dvh,var(--radix-popover-content-available-height))] overflow-y-auto w-[min(360px,calc(100vw-24px))] rounded-[13px] border border-line bg-white p-4 text-brand shadow-lg"
        >
          <h2 className="font-bold">Alertas de inventario</h2>
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {error}
            </p>
          )}
          {!data ? (
            <p className="mt-2 text-sm text-muted">
              {error
                ? "Volvé a intentar al actualizar la página."
                : "Consultando alertas…"}
            </p>
          ) : !total ? (
            <p className="mt-2 text-sm text-muted">
              No tenés avisos pendientes.
            </p>
          ) : (
            <div className="mt-3 max-h-[43dvh] divide-y divide-line overflow-y-auto">
              {data.alerts.map((alert) => (
                <div key={alert.id} className="space-y-2 py-3">
                  {alert.pendingInitial && (
                    <p className="font-semibold">Revisar stock inicial</p>
                  )}
                  {alert.phase === "closing" &&
                    !alert.criticalItems.length &&
                    !alert.notCounted && (
                      <p className="font-semibold">Cierre registrado</p>
                    )}
                  {!!alert.notCounted && (
                    <p className="font-semibold text-amber-800">
                      {alert.notCounted}{" "}
                      {alert.notCounted === 1
                        ? "insumo sin contar"
                        : "insumos sin contar"}
                    </p>
                  )}
                  {alert.criticalItems.length > 0 && (
                    <div className="font-semibold text-red-800">
                      {alert.criticalItems.length}{" "}
                      {alert.criticalItems.length === 1
                        ? "insumo crítico"
                        : "insumos críticos"}
                    </div>
                  )}
                  <p className="text-sm text-muted">
                    {alert.phase === "opening" ? "Apertura" : "Cierre"} ·{" "}
                    {alert.businessDate.split("-").reverse().join("/")} ·{" "}
                    {alert.actorName}
                  </p>
                  <ul className="space-y-1 text-sm">
                    {alert.criticalItems.slice(0, 3).map((item, index) => (
                      <li key={index}>
                        {item.name}
                        {item.deviationPercent === null
                          ? " · Revisar stock"
                          : ` · ${Number(item.deviationPercent).toLocaleString("es-AR", { maximumFractionDigits: 2 })}%`}
                      </li>
                    ))}
                    {alert.criticalItems.length > 3 && (
                      <li className="text-muted">
                        Y {alert.criticalItems.length - 3} más
                      </li>
                    )}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                      <Link
                        onClick={() => setOpen(false)}
                        href={`/operations/inventory-control?tab=history&dateFrom=${alert.businessDate}&dateTo=${alert.businessDate}`}
                      >
                        Ver control
                      </Link>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={reading !== null}
                      onClick={() => void markRead(alert.id)}
                    >
                      Marcar leída
                    </Button>
                  </div>
                </div>
              ))}
              {total > data.alerts.length && (
                <p className="pt-3 text-sm text-muted">
                  Hay más alertas pendientes. Marcá las anteriores como leídas
                  para verlas.
                </p>
              )}
            </div>
          )}
          <PushSettings branchId={branchId} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
