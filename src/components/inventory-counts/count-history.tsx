"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchCombobox } from "@/components/ui/search-combobox";
import type { CountCaptureDTO } from "@/modules/inventory-counts/types";
import {
  CountClientError,
  countConversionLabel,
  countDateLabel,
  countErrorMessage,
  sortCountEntries,
} from "./capture-state";

export type CountCorrectionRequest = {
  sessionId: string;
  entryIds: string[];
  revision: number;
  reason: string;
};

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
  const [selected, setSelected] = useState<string[]>([]);
  const [uncertain, setUncertain] = useState<CountCorrectionRequest | null>(
    null,
  );
  async function request() {
    if (
      !onRequestCorrection ||
      busy ||
      reason.trim().length < 3 ||
      !selected.length
    )
      return;
    setBusy(true);
    setError("");
    const input = uncertain ?? {
      sessionId: capture.sessionId,
      entryIds: selected,
      revision: capture.revision,
      reason: reason.trim(),
    };
    try {
      await onRequestCorrection(input);
      setUncertain(null);
      setMessage("Solicitud registrada. La declaración original se conserva.");
      setRequesting(false);
      setReason("");
    } catch (failure) {
      const unknown =
        !(failure instanceof CountClientError) ||
        failure.kind === "offline" ||
        failure.kind === "unavailable";
      setUncertain(unknown ? input : null);
      setError(
        unknown
          ? "No pudimos confirmar la solicitud. Conservamos lo escrito; usá Confirmar solicitud anterior para verificarla sin enviarla dos veces."
          : failure instanceof CountClientError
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
                  : `${entry.input} ${countConversionLabel(entry.conversions.find((conversion) => conversion.unit === entry.inputUnit)) || (entry.baseUnit === "unit" ? "un." : entry.baseUnit)}`}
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
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-semibold">
                Filas que necesitás corregir
              </legend>
              <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11">
                <Label htmlFor={`correction-entry-${capture.sessionId}`}>
                  Agregar insumo y ubicación
                </Label>
                <SearchCombobox
                  id={`correction-entry-${capture.sessionId}`}
                  label="Agregar insumo y ubicación a la solicitud"
                  value=""
                  selectedLabel=""
                  options={sortCountEntries(capture.entries)
                    .filter(
                      (entry) =>
                        entry.measuredAt && !selected.includes(entry.entryId),
                    )
                    .map((entry) => ({
                      id: entry.entryId,
                      name: `${entry.itemName} · ${entry.locationName}`,
                    }))}
                  onChange={(id) => {
                    if (id) setSelected((previous) => [...previous, id]);
                  }}
                  onSearch={() => {}}
                  placeholder="Buscá una fila de tu declaración"
                  inputClassName="h-12"
                  disabled={busy || !!uncertain}
                />
              </div>
              <ul className="space-y-2">
                {selected.map((id) => {
                  const entry = capture.entries.find(
                    (row) => row.entryId === id,
                  );
                  return (
                    <li
                      key={id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-line bg-white px-3 py-2 text-sm"
                    >
                      <span>
                        {entry?.itemName ?? "Insumo no disponible"} ·{" "}
                        {entry?.locationName ?? "Ubicación no disponible"}
                      </span>
                      <Button
                        variant="ghost"
                        disabled={busy || !!uncertain}
                        onClick={() =>
                          setSelected((previous) =>
                            previous.filter((value) => value !== id),
                          )
                        }
                        aria-label={`Quitar ${entry?.itemName ?? "fila"} de la solicitud`}
                      >
                        Quitar
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
            <Label htmlFor={`correction-${capture.sessionId}`} required>
              Qué necesitás corregir o volver a contar
            </Label>
            <textarea
              id={`correction-${capture.sessionId}`}
              rows={3}
              maxLength={2000}
              value={reason}
              disabled={busy || !!uncertain}
              className="w-full rounded-[9px] border border-line bg-white p-3 text-sm focus-visible:outline-2 focus-visible:outline-blue"
              onChange={(event) => setReason(event.target.value)}
            />
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                size="lg"
                disabled={busy || reason.trim().length < 3 || !selected.length}
                onClick={() => void request()}
              >
                {busy
                  ? "Enviando…"
                  : uncertain
                    ? "Confirmar solicitud anterior"
                    : "Enviar solicitud"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={busy || !!uncertain}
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
