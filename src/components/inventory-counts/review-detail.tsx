"use client";

import { useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchCombobox } from "@/components/ui/search-combobox";
import {
  CountClientError,
  countDateLabel,
  countErrorMessage,
  formatCountQuantity,
} from "./capture-state";
import {
  comparisonStatusLabels,
  reviewDocumentHref,
  type CountReviewRow,
  type CountReviewView,
} from "./review-model";

export type CountReviewActions = {
  recordReview?: (input: {
    sessionId: string;
    resolution: "resolved" | "unresolved";
    reason: string;
  }) => Promise<void>;
  requestRecount?: (input: {
    sessionId: string;
    entryIds: string[];
    assignedTo: string;
    reason: string;
  }) => Promise<void>;
};

type Props = {
  review: CountReviewView;
  timeZone: string;
  identityKey?: string;
  actions?: CountReviewActions;
  assignees?: { id: string; name: string }[];
};

export function ReviewDetail(props: Props) {
  return (
    <ReviewDetailContent
      key={`${props.identityKey ?? ""}:${props.review.branchId}:${props.review.sessionId}`}
      {...props}
    />
  );
}

function ReviewDetailContent({
  review,
  timeZone,
  actions,
  assignees = [],
}: Props) {
  const [reason, setReason] = useState("");
  const [resolution, setResolution] = useState<"resolved" | "unresolved">(
    "unresolved",
  );
  const [recountReason, setRecountReason] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [entryIds, setEntryIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [accessLost, setAccessLost] = useState(false);
  async function run(action: () => Promise<void>, message: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(message);
    } catch (failure) {
      if (failure instanceof CountClientError && failure.kind === "forbidden")
        setAccessLost(true);
      setError(
        failure instanceof CountClientError
          ? failure.message
          : countErrorMessage("unavailable"),
      );
    } finally {
      setBusy(false);
    }
  }
  if (accessLost)
    return (
      <p
        role="alert"
        className="rounded-xl border border-line bg-white p-6 text-sm text-brand"
      >
        {countErrorMessage("forbidden")}
      </p>
    );
  return (
    <div className="space-y-6 text-brand">
      <header>
        <h2 className="text-xl font-bold">
          {review.kind === "recount" ? "Recuento" : "Apertura"} ·{" "}
          {countDateLabel(review.openingDate)}
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">
          La diferencia del período describe lo ocurrido entre conteos físicos.
          La diferencia con el libro indica la corrección contable al corte. El
          autor de un registro no identifica a quien pudo causar una pérdida.
        </p>
      </header>
      {review.pendingMovements && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h3 className="font-bold text-amber-950">
            Se declararon movimientos físicos pendientes
          </h3>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-amber-950">
            {review.pendingMovementsNote}
          </p>
          <p className="mt-2 text-sm text-amber-950">
            Revisá su documentación y su momento físico antes de concluir el
            período.
          </p>
        </section>
      )}
      {!review.rows.length && (
        <p className="rounded-xl border border-line bg-white p-6 text-sm text-muted">
          {review.status === "draft"
            ? "Este control está pendiente de envío."
            : "Todavía no hay una comparación disponible para este control."}
        </p>
      )}
      {review.rows.map((row) => (
        <ReviewEntry key={row.comparisonId} row={row} timeZone={timeZone} />
      ))}
      {message && (
        <p
          role="status"
          className="rounded-xl border border-line bg-white p-4 text-sm"
        >
          {message}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          {error}
        </p>
      )}
      {actions?.recordReview && (
        <section
          aria-labelledby="review-resolution-title"
          className="rounded-xl border border-line bg-white p-5"
        >
          <h3 id="review-resolution-title" className="font-bold">
            Registrar investigación
          </h3>
          <p className="mt-2 text-sm leading-6 text-muted">
            La explicación se agrega al historial y conserva las cantidades y
            comparaciones originales.
          </p>
          <div
            className="mt-4 flex flex-wrap gap-3"
            role="group"
            aria-label="Resultado de la investigación"
          >
            {[
              { value: "unresolved" as const, label: "Sin resolver" },
              { value: "resolved" as const, label: "Resuelta" },
            ].map((option) => (
              <Button
                key={option.value}
                type="button"
                variant="outline"
                size="lg"
                disabled={busy}
                aria-pressed={resolution === option.value}
                className={
                  resolution === option.value
                    ? "border-blue bg-blue-soft text-blue"
                    : ""
                }
                onClick={() => setResolution(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <div className="mt-4 space-y-2">
            <Label htmlFor="review-explanation" required>
              Explicación y documentación revisada
            </Label>
            <textarea
              id="review-explanation"
              value={reason}
              rows={4}
              maxLength={2000}
              disabled={busy}
              className="w-full rounded-[9px] border border-line p-3 text-sm focus-visible:outline-2 focus-visible:outline-blue"
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <Button
            type="button"
            className="mt-4"
            size="lg"
            disabled={busy || reason.trim().length < 3}
            onClick={() =>
              void run(
                () =>
                  actions.recordReview!({
                    sessionId: review.sessionId,
                    resolution,
                    reason: reason.trim(),
                  }),
                "Revisión registrada. La evidencia original se conserva.",
              )
            }
          >
            {busy ? "Guardando…" : "Guardar revisión"}
          </Button>
        </section>
      )}
      {actions?.requestRecount && (
        <section
          aria-labelledby="review-recount-title"
          className="rounded-xl border border-line bg-white p-5"
        >
          <h3 id="review-recount-title" className="font-bold">
            Solicitar un recuento
          </h3>
          <p className="mt-2 text-sm leading-6 text-muted">
            La persona asignada recibirá una planilla nueva con una solicitud
            neutral. El conteo anterior se conserva.
          </p>
          <fieldset className="mt-4">
            <legend className="text-sm font-semibold">
              Insumos a volver a contar
            </legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {review.rows.map((row) => (
                <label
                  key={row.entryId}
                  className="flex min-h-12 cursor-pointer items-center gap-3 rounded-[9px] border border-line px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={entryIds.includes(row.entryId)}
                    disabled={busy}
                    className="size-5 accent-blue"
                    onChange={(event) =>
                      setEntryIds(
                        event.target.checked
                          ? [...entryIds, row.entryId]
                          : entryIds.filter((id) => id !== row.entryId),
                      )
                    }
                  />
                  <span>
                    {row.itemName} · {row.locationName}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
              <Label htmlFor="recount-assignee" required>
                Responsable del recuento
              </Label>
              <SearchCombobox
                id="recount-assignee"
                label="Responsable del recuento"
                options={assignees}
                value={assignedTo}
                selectedLabel={
                  assignees.find((person) => person.id === assignedTo)?.name ??
                  ""
                }
                onSearch={() => {}}
                onChange={setAssignedTo}
                disabled={busy}
                required
                inputClassName="h-12"
                placeholder="Elegí una cuenta personal"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="recount-reason" required>
                Motivo de la solicitud
              </Label>
              <textarea
                id="recount-reason"
                value={recountReason}
                rows={3}
                maxLength={2000}
                disabled={busy}
                className="w-full rounded-[9px] border border-line p-3 text-sm focus-visible:outline-2 focus-visible:outline-blue"
                onChange={(event) => setRecountReason(event.target.value)}
              />
            </div>
          </div>
          <Button
            type="button"
            size="lg"
            variant="outline"
            className="mt-4"
            disabled={
              busy ||
              !entryIds.length ||
              !assignedTo ||
              recountReason.trim().length < 3
            }
            onClick={() =>
              void run(
                () =>
                  actions.requestRecount!({
                    sessionId: review.sessionId,
                    entryIds,
                    assignedTo,
                    reason: recountReason.trim(),
                  }),
                "Recuento solicitado. La declaración anterior se conserva.",
              )
            }
          >
            {busy ? "Solicitando…" : "Solicitar recuento"}
          </Button>
        </section>
      )}
    </div>
  );
}

function ReviewEntry({
  row,
  timeZone,
}: {
  row: CountReviewRow;
  timeZone: string;
}) {
  const dateTime = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat("es-AR", {
          dateStyle: "short",
          timeStyle: "short",
          timeZone,
        }).format(new Date(value))
      : "Hora no disponible";
  const quantities = [
    ["Esperado del período", row.expectedQuantity],
    ["Observado", row.observedQuantity],
    ["Diferencia del período", row.periodVariance],
    ["Saldo del libro al corte", row.bookQuantity],
    ["Diferencia con el libro", row.bookVariance],
  ];
  return (
    <article className="overflow-hidden rounded-xl border border-line bg-white">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-surface p-4 sm:p-5">
        <div>
          <h3 className="text-lg font-bold">{row.itemName}</h3>
          <p className="mt-1 text-sm text-muted">
            {row.locationName} · Comparación {row.version}
          </p>
        </div>
        <span className="rounded-md border border-line bg-white px-3 py-2 text-sm font-semibold">
          {comparisonStatusLabels[row.status]}
        </span>
      </header>
      <div className="space-y-5 p-4 sm:p-5">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-5">
          {quantities.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="mt-1 break-words text-lg font-bold tabular-nums">
                {formatCountQuantity(value, row.unit)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <div>
            <h4 className="text-sm font-bold">Conteo físico de referencia</h4>
            <p className="mt-1 text-sm text-muted">
              {row.baseline
                ? `${formatCountQuantity(row.baseline.quantity, row.unit)} · ${dateTime(row.baseline.measuredAt)}`
                : "Sin referencia física disponible para este período."}
            </p>
            {row.baseline?.measuredBy && (
              <p className="mt-1 text-sm text-muted">
                Registrado por {row.baseline.measuredBy}
              </p>
            )}
          </div>
          <div>
            <h4 className="text-sm font-bold">Medición actual</h4>
            <p className="mt-1 text-sm text-muted">
              {dateTime(row.measuredAt)}
            </p>
            {row.measuredBy && (
              <p className="mt-1 text-sm text-muted">
                Registrada por {row.measuredBy}
              </p>
            )}
          </div>
        </div>
        <section className="border-t border-line pt-4">
          <h4 className="text-sm font-bold">Pérdidas declaradas del período</h4>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-muted">Merma documentada</dt>
              <dd className="mt-1 font-semibold tabular-nums">
                {formatCountQuantity(row.documentedWaste, row.unit)}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted">
                Consumo interno documentado
              </dt>
              <dd className="mt-1 font-semibold tabular-nums">
                {formatCountQuantity(row.documentedInternalUse, row.unit)}
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-sm text-muted">
            Estas salidas permanecen visibles aunque expliquen la diferencia.
          </p>
        </section>
        <section className="border-t border-line pt-4">
          <h4 className="text-sm font-bold">Costo estimado de referencia</h4>
          <p className="mt-1 text-sm tabular-nums text-muted">
            {row.unitCost === null
              ? "Costo no disponible"
              : `$ ${formatCountQuantity(row.unitCost)} por ${row.unit === "unit" ? "unidad" : row.unit}`}
          </p>
          {row.costMethod && (
            <p className="mt-1 text-xs text-muted">
              {row.costMethod}
              {row.costAsOf ? ` · ${dateTime(row.costAsOf)}` : ""}
            </p>
          )}
        </section>
        {!!row.limitations.length && (
          <section className="rounded-lg border border-amber-300 bg-amber-50 p-4">
            <h4 className="text-sm font-bold text-amber-950">
              Límites de esta comparación
            </h4>
            <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-6 text-amber-950">
              {row.limitations.map((limitation, index) => (
                <li key={`${limitation}:${index}`}>{limitation}</li>
              ))}
            </ul>
          </section>
        )}
        <section className="border-t border-line pt-4">
          <h4 className="text-sm font-bold">
            Movimientos y documentos del intervalo
          </h4>
          {row.documents === null ? (
            <p className="mt-2 text-sm text-muted">
              El detalle documental no está disponible en esta consulta.
            </p>
          ) : row.documents.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              No se registraron movimientos en este intervalo.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {row.documents.map((document) => (
                <li
                  key={document.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"
                >
                  <div className="min-w-0">
                    {reviewDocumentHref(document.href) ? (
                      <Link
                        href={reviewDocumentHref(document.href)!}
                        prefetch={false}
                        className="inline-flex min-h-11 items-center gap-2 font-semibold text-blue underline underline-offset-4"
                      >
                        {document.label}
                        <ExternalLink className="size-4" aria-hidden="true" />
                      </Link>
                    ) : (
                      <p className="font-semibold">{document.label}</p>
                    )}
                    <p className="mt-1 text-muted">
                      {document.kind} · {dateTime(document.occurredAt)}
                    </p>
                  </div>
                  <p className="py-2 tabular-nums">
                    {formatCountQuantity(document.quantity, row.unit)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </article>
  );
}
