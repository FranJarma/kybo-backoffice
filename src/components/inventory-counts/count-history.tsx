"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { CountCaptureDTO } from "@/modules/inventory-counts/types";
import {
  CountClientError,
  countDateLabel,
  countErrorMessage,
  sortCountEntries,
} from "./capture-state";

export type CountCorrectionRequest = { sessionId: string; reason: string };

export function CountHistory({
  captures,
  timeZone,
  onRequestCorrection,
}: {
  captures: CountCaptureDTO[];
  timeZone: string;
  onRequestCorrection?: (input: CountCorrectionRequest) => Promise<void>;
}) {
  if (!captures.length)
    return (
      <section className="rounded-xl border border-line bg-white p-6 text-brand">
        <h2 className="font-bold">Todavía no hay declaraciones</h2>
        <p className="mt-2 text-sm text-muted">
          Tus controles enviados aparecerán acá.
        </p>
      </section>
    );
  return (
    <section aria-label="Mis declaraciones" className="space-y-3">
      {[...captures]
        .sort(
          (a, b) =>
            b.openingDate.localeCompare(a.openingDate) ||
            b.sessionId.localeCompare(a.sessionId),
        )
        .map((capture) => (
          <Declaration
            key={capture.sessionId}
            capture={capture}
            timeZone={timeZone}
            onRequestCorrection={onRequestCorrection}
          />
        ))}
    </section>
  );
}

function Declaration({
  capture,
  timeZone,
  onRequestCorrection,
}: {
  capture: CountCaptureDTO;
  timeZone: string;
  onRequestCorrection?: (input: CountCorrectionRequest) => Promise<void>;
}) {
  const [requesting, setRequesting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function request() {
    if (!onRequestCorrection || busy || reason.trim().length < 3) return;
    setBusy(true);
    setError("");
    try {
      await onRequestCorrection({
        sessionId: capture.sessionId,
        reason: reason.trim(),
      });
      setMessage("Solicitud registrada. La declaración original se conserva.");
      setRequesting(false);
      setReason("");
    } catch (failure) {
      setError(
        failure instanceof CountClientError
          ? failure.message
          : countErrorMessage("unavailable"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-xl border border-line bg-white px-4 sm:px-5">
      <summary className="min-h-16 cursor-pointer py-4 text-brand focus-visible:outline-2 focus-visible:outline-blue">
        <span className="font-bold">{countDateLabel(capture.openingDate)}</span>
        <span className="ml-3 text-sm text-muted">
          {capture.kind === "recount" ? "Recuento" : "Apertura"} ·{" "}
          {capture.status === "submitted"
            ? "Control enviado"
            : capture.status === "cancelled"
              ? "Control cancelado"
              : "Borrador"}
        </span>
      </summary>
      <div className="space-y-4 border-t border-line py-4">
        {capture.submittedAt && (
          <p className="text-sm text-muted">
            Enviado el{" "}
            {new Intl.DateTimeFormat("es-AR", {
              dateStyle: "short",
              timeStyle: "short",
              timeZone,
            }).format(new Date(capture.submittedAt))}
            .
          </p>
        )}
        <ul className="divide-y divide-line">
          {sortCountEntries(capture.entries).map((entry) => (
            <li
              key={entry.entryId}
              className="flex flex-wrap justify-between gap-x-5 gap-y-2 py-3 text-sm"
            >
              <div className="min-w-0">
                <p className="font-semibold text-brand">{entry.itemName}</p>
                <p className="mt-1 text-muted">{entry.locationName}</p>
                {entry.note && (
                  <p className="mt-2 whitespace-pre-wrap text-muted">
                    {entry.note}
                  </p>
                )}
              </div>
              <p className="tabular-nums text-brand">
                {entry.input === null || entry.input.trim() === ""
                  ? "Sin cantidad declarada"
                  : `${entry.input} ${entry.conversions.find((conversion) => conversion.unit === entry.inputUnit)?.label ?? entry.inputUnit ?? entry.baseUnit}`}
                {entry.remainderInput
                  ? ` + ${entry.remainderInput} ${entry.baseUnit === "unit" ? "un." : entry.baseUnit}`
                  : ""}
              </p>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          {capture.pendingMovements === null
            ? "Sin declaración de movimientos pendientes."
            : capture.pendingMovements
              ? "Se declararon movimientos físicos pendientes de registrar."
              : "Se declaró que no quedaban movimientos físicos pendientes."}
        </p>
        {capture.pendingMovementsNote && (
          <p className="whitespace-pre-wrap text-sm text-muted">
            {capture.pendingMovementsNote}
          </p>
        )}
        {message && (
          <p role="status" className="text-sm text-brand">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-800">
            {error}
          </p>
        )}
        {capture.status === "submitted" &&
          onRequestCorrection &&
          !requesting && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => setRequesting(true)}
            >
              Solicitar corrección o recuento
            </Button>
          )}
        {requesting && (
          <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <Label htmlFor={`correction-${capture.sessionId}`} required>
              Qué necesitás corregir o volver a contar
            </Label>
            <textarea
              id={`correction-${capture.sessionId}`}
              rows={3}
              maxLength={2000}
              value={reason}
              disabled={busy}
              className="w-full rounded-[9px] border border-line bg-white p-3 text-sm focus-visible:outline-2 focus-visible:outline-blue"
              onChange={(event) => setReason(event.target.value)}
            />
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                size="lg"
                disabled={busy || reason.trim().length < 3}
                onClick={() => void request()}
              >
                {busy ? "Enviando…" : "Enviar solicitud"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={busy}
                onClick={() => setRequesting(false)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
