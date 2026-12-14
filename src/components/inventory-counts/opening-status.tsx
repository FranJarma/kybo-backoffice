"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CountOpeningStatusDTO } from "@/modules/inventory-counts/opening-gate";
import { CountClientError, countDateLabel } from "./capture-state";
import { OwnerText } from "./owner-fields";
import { actorLabel } from "./review-model";
import { privateCountError, type ReviewClient } from "./review-client";

export function OpeningStatus({
  status,
  actors,
  client,
  onRefresh,
  onAccessLost,
}: {
  status: CountOpeningStatusDTO;
  actors: { id: string; name: string }[];
  client: ReviewClient;
  onRefresh: () => Promise<void>;
  onAccessLost: () => void;
}) {
  const [minutes, setMinutes] = useState("15");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<{
    signature: string;
    body: {
      expectedSettingsRevision: number;
      openingDate: string;
      validUntil: string;
      reason: string;
    };
  } | null>(null);
  const time = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat("es-AR", {
          dateStyle: "short",
          timeStyle: "short",
          timeZone: status.timeZone,
        }).format(new Date(value))
      : "Sin horario activo";
  async function authorize() {
    if (busy || !status.openingDate || !status.endsAt) return;
    const duration = Number(minutes);
    if (!Number.isInteger(duration) || duration < 1 || reason.trim().length < 3)
      return;
    const signature = JSON.stringify([
      status.settingsRevision,
      status.openingDate,
      duration,
      reason,
    ]);
    const body =
      pending.current?.signature === signature
        ? pending.current.body
        : {
            expectedSettingsRevision: status.settingsRevision,
            openingDate: status.openingDate,
            validUntil: new Date(
              Math.min(
                Date.now() + duration * 60_000,
                Date.parse(status.endsAt),
              ),
            ).toISOString(),
            reason,
          };
    pending.current = { signature, body };
    setBusy(true);
    setError("");
    setMessage("");
    let saved = false;
    try {
      await client.override(body);
      saved = true;
      pending.current = null;
      await onRefresh();
      setMessage(
        "Excepción registrada para esta apertura. El conteo pendiente y la evidencia original se conservan.",
      );
      setReason("");
    } catch (error) {
      if (error instanceof CountClientError && error.kind === "forbidden")
        onAccessLost();
      if (
        error instanceof CountClientError &&
        error.kind !== "offline" &&
        error.kind !== "unavailable"
      )
        pending.current = null;
      setError(
        saved
          ? "La excepción quedó registrada. Actualizá el estado para consultar su vigencia."
          : privateCountError(error),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Estado de la apertura"
      className="space-y-4 rounded-xl border border-line bg-white p-4 sm:p-5"
    >
      <header className="flex flex-wrap justify-between gap-3">
        <h2 className="text-lg font-bold">Estado de la apertura</h2>
        <span className="text-sm font-semibold">
          {status.mode === "disabled"
            ? "Desactivado"
            : status.mode === "monitor"
              ? "Piloto de seguimiento"
              : "Obligatorio para abrir"}
        </span>
      </header>
      <p className="text-sm font-semibold">
        {status.state === "complete"
          ? "Cobertura física completa"
          : status.state === "overdue"
            ? "Control de apertura fuera de término"
            : status.state === "pending"
              ? "Control de apertura pendiente"
              : "Sin obligación de apertura vigente"}
      </p>
      {status.openingDate && (
        <p className="text-sm text-muted">
          {countDateLabel(status.openingDate)} · {status.timeZone}
        </p>
      )}
      <dl className="grid gap-4 sm:grid-cols-3">
        {[
          ["Apertura", status.opensAt],
          ["Límite del control", status.deadlineAt],
          ["Fin de la jornada", status.endsAt],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="mt-1 text-sm font-semibold">{time(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm leading-6 text-muted">
        {status.blocked
          ? "Las nuevas ventas, pedidos agregados y aperturas de caja esperan el conteo completo o una excepción administrativa vigente."
          : status.mode === "monitor"
            ? "El piloto permite operar mientras administración sigue los controles pendientes."
            : "La política vigente permite iniciar operaciones."}
      </p>
      {status.coverage && (
        <p className="text-sm tabular-nums">
          {status.coverage.observed} filas observadas ·{" "}
          {status.coverage.required} requeridas · {status.coverage.excluded}{" "}
          excluidas.{" "}
          {status.coverage.complete
            ? "La declaración tiene cobertura completa."
            : "La declaración conserva cobertura parcial."}
        </p>
      )}
      {status.configurationChanged && (
        <p className="text-sm text-amber-950">
          La configuración cambió después de crear el control. La cobertura
          declarada se conserva.
        </p>
      )}
      {status.complete && !status.physicalDayMatches && (
        <p className="text-sm text-amber-950">
          La medición pertenece a una definición de jornada anterior. Revisá la
          política y realizá el control correspondiente o autorizá una
          excepción.
        </p>
      )}
      {status.override && (
        <div className="space-y-2 rounded-lg border border-blue/20 bg-blue-soft p-4 text-sm">
          <p className="font-semibold">
            Excepción vigente hasta {time(status.override.validUntil)}
          </p>
          <p>
            Autorizada por {actorLabel(status.override.authorizedBy, actors)}
          </p>
          <p className="whitespace-pre-wrap">{status.override.reason}</p>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-emerald-900">
          {message}
        </p>
      )}
      {status.mode === "required" &&
        status.openingDate &&
        status.endsAt &&
        status.state !== "complete" && (
          <details className="border-t border-line pt-4">
            <summary className="flex min-h-11 cursor-pointer items-center font-bold focus-visible:outline-2 focus-visible:outline-blue">
              Autorizar excepción temporal de apertura
            </summary>
            <div className="mt-4 space-y-4">
              <p className="text-sm leading-6 text-muted">
                La autorización comienza al registrarse y termina al cumplirse
                la duración indicada o al cerrar esta jornada, lo que ocurra
                primero. Un cambio de política termina su vigencia.
              </p>
              <div className="max-w-sm space-y-2">
                <Label htmlFor="opening-duration" required>
                  Duración de la excepción (minutos)
                </Label>
                <Input
                  id="opening-duration"
                  className="h-12"
                  type="number"
                  min="1"
                  max="1440"
                  value={minutes}
                  onChange={(event) => setMinutes(event.target.value)}
                  disabled={busy}
                />
              </div>
              <OwnerText
                id="opening-reason"
                label="Motivo privado de la excepción"
                value={reason}
                onChange={setReason}
                disabled={busy}
              />
              <Button
                size="lg"
                disabled={
                  busy ||
                  reason.trim().length < 3 ||
                  !/^\d+$/.test(minutes) ||
                  Number(minutes) < 1 ||
                  Number(minutes) > 1440
                }
                onClick={() => void authorize()}
              >
                {busy ? "Registrando…" : "Autorizar excepción temporal"}
              </Button>
            </div>
          </details>
        )}
    </section>
  );
}
