"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CountReviewDetailsDTO } from "@/modules/inventory-counts/review-queries";
import type { CountReconciliationPreview } from "@/modules/inventory-counts/reconciliation";
import { decimal, integer, six } from "@/modules/inventory/decimal";
import { CountClientError, formatCountQuantity } from "./capture-state";
import { OwnerSection, OwnerText } from "./owner-fields";
import { privateCountError, type ReviewClient } from "./review-client";

const statusLabels: Record<CountReconciliationPreview["status"], string> = {
  ready:
    "El corte físico sigue vigente. Indicá la distribución real por lote para conciliar.",
  stale:
    "Hubo cambios después de la medición. Solicitá un recuento físico antes de conciliar.",
  already_reconciled: "Esta medición ya tiene una conciliación registrada.",
  no_adjustment:
    "La cantidad coincide con el libro. Registrá la revisión sin crear un ajuste.",
  disputed:
    "La medición está cuestionada. Revisá la evidencia o pedí un recuento físico.",
  untracked: "Este insumo no lleva control de existencias.",
};
type LotDraft = { countedQuantity: string; origin: string };

export function CountReconciliation({
  sessionId,
  row,
  client,
  disabled,
  onBusy,
  onRefresh,
  onAccessLost,
}: {
  sessionId: string;
  row: CountReviewDetailsDTO["comparisons"][number];
  client: ReviewClient;
  disabled: boolean;
  onRefresh: () => Promise<void>;
  onAccessLost: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [preview, setPreview] = useState<CountReconciliationPreview | null>(
    null,
  );
  const [lots, setLots] = useState<Record<string, LotDraft>>({});
  const [excessEnabled, setExcessEnabled] = useState(false);
  const [excess, setExcess] = useState({
    quantity: "",
    receivedOn: "",
    expiresOn: "",
    lotCode: "",
    origin: "",
    unitCost: "",
  });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [committed, setCommitted] = useState(false);
  const locked = disabled || busy || committed;

  async function load() {
    if (busy || disabled) return;
    setBusy(true);
    onBusy(true);
    setError("");
    setMessage("");
    try {
      const current = await client.preview(sessionId, row.observationId);
      setPreview(current);
      setLots((previous) =>
        Object.fromEntries(
          current.lots.map((lot) => [
            lot.lotId,
            previous[lot.lotId] ?? { countedQuantity: "", origin: "" },
          ]),
        ),
      );
      setCommitted(current.status === "already_reconciled");
    } catch (error) {
      if (error instanceof CountClientError && error.kind === "forbidden")
        onAccessLost();
      setError(privateCountError(error));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  let total: string | null = null;
  try {
    if (
      preview &&
      preview.lots.every((lot) => !!lots[lot.lotId]?.countedQuantity.trim()) &&
      (!excessEnabled || excess.quantity.trim())
    ) {
      const sum =
        preview.lots.reduce(
          (value, lot) =>
            value + integer(decimal(lots[lot.lotId].countedQuantity, 6)!),
          0n,
        ) + (excessEnabled ? integer(decimal(excess.quantity, 6)!) : 0n);
      total = six(sum);
    }
  } catch {
    /* Validation stays close to the total; the domain validates again. */
  }
  async function reconcile() {
    if (locked || !preview?.canReconcile || total !== preview.observedQuantity)
      return;
    setBusy(true);
    onBusy(true);
    setMessage("");
    setError("");
    let saved = false;
    try {
      await client.reconcile({
        sessionId,
        observationId: preview.observationId,
        expectedRevision: preview.expectedRevision,
        expectedReviewSequence:
          BigInt(row.reviewSequence) > BigInt(preview.reviewSequence)
            ? row.reviewSequence
            : preview.reviewSequence,
        reason,
        lots: preview.lots.map((lot) => ({
          lotId: lot.lotId,
          revision: lot.revision,
          lotRevision: lot.lotRevision,
          countedQuantity: lots[lot.lotId].countedQuantity,
          ...(lots[lot.lotId].origin.trim()
            ? { origin: lots[lot.lotId].origin }
            : {}),
        })),
        ...(excessEnabled
          ? {
              excess: {
                quantity: excess.quantity,
                receivedOn: excess.receivedOn,
                expiresOn: excess.expiresOn || null,
                lotCode: excess.lotCode || null,
                origin: excess.origin,
                ...(excess.unitCost.trim()
                  ? { unitCost: excess.unitCost }
                  : {}),
              },
            }
          : {}),
      });
      saved = true;
      setCommitted(true);
      await onRefresh();
      setMessage(
        "Conciliación registrada. El ajuste tiene su documento y la diferencia original se conserva en la investigación.",
      );
    } catch (error) {
      if (error instanceof CountClientError && error.kind === "forbidden")
        onAccessLost();
      setError(
        saved
          ? "La conciliación quedó registrada. Actualizá la revisión para consultar su documento."
          : privateCountError(error),
      );
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <OwnerSection title="Conciliar existencias por lote">
      <p className="text-sm leading-6 text-muted">
        La conciliación registra un ajuste explícito. Revisá los lotes actuales
        y escribí cuánto pertenece físicamente a cada uno; no se distribuye una
        diferencia de forma automática.
      </p>
      <Button
        size="lg"
        variant="outline"
        disabled={busy || disabled}
        onClick={() => void load()}
      >
        {busy && !preview
          ? "Consultando lotes…"
          : preview
            ? "Actualizar lotes actuales"
            : "Consultar lotes actuales"}
      </Button>
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950"
        >
          {error}
        </p>
      )}
      {message && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950"
        >
          {message}
        </p>
      )}
      {preview && (
        <>
          <p className="text-sm font-semibold">
            {statusLabels[preview.status]}
          </p>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {[
              ["Cantidad observada", preview.observedQuantity],
              ["Libro actual", preview.bookQuantity],
              ["Ajuste necesario", preview.adjustmentNeeded],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="mt-1 font-bold tabular-nums">
                  {formatCountQuantity(value, preview.baseUnit)}
                </dd>
              </div>
            ))}
          </dl>
          {preview.canReconcile && (
            <>
              <div className="space-y-3">
                {preview.lots.map((lot, index) => (
                  <div
                    key={lot.lotId}
                    role="group"
                    aria-labelledby={`lot-label-${index}`}
                    className="space-y-3 rounded-lg border border-line p-4"
                  >
                    <h4 id={`lot-label-${index}`} className="font-semibold">
                      {lot.lotCode
                        ? `Lote ${lot.lotCode}`
                        : `Lote ${index + 1}`}{" "}
                      · recibido el{" "}
                      {lot.receivedOn.split("-").reverse().join("/")}
                    </h4>
                    <p className="text-sm text-muted">
                      Libro:{" "}
                      {formatCountQuantity(lot.quantity, preview.baseUnit)} ·
                      Reservado:{" "}
                      {formatCountQuantity(lot.reserved, preview.baseUnit)}
                      {lot.expiresOn
                        ? ` · Vence ${lot.expiresOn.split("-").reverse().join("/")}`
                        : " · Sin vencimiento registrado"}
                      {lot.blocked ? " · Lote bloqueado" : ""}
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor={`lot-counted-${index}`} required>
                          Cantidad física del lote {index + 1} (
                          {preview.baseUnit === "unit"
                            ? "unidades"
                            : preview.baseUnit}
                          )
                        </Label>
                        <Input
                          id={`lot-counted-${index}`}
                          className="h-12"
                          inputMode="decimal"
                          maxLength={80}
                          value={lots[lot.lotId]?.countedQuantity ?? ""}
                          disabled={locked}
                          onChange={(event) =>
                            setLots({
                              ...lots,
                              [lot.lotId]: {
                                ...lots[lot.lotId],
                                countedQuantity: event.target.value,
                              },
                            })
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`lot-origin-${index}`}>
                          Origen documentado, si aumenta este lote
                        </Label>
                        <Input
                          id={`lot-origin-${index}`}
                          className="h-12"
                          maxLength={2000}
                          value={lots[lot.lotId]?.origin ?? ""}
                          disabled={locked}
                          onChange={(event) =>
                            setLots({
                              ...lots,
                              [lot.lotId]: {
                                ...lots[lot.lotId],
                                origin: event.target.value,
                              },
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <Button
                variant="outline"
                aria-pressed={excessEnabled}
                disabled={locked}
                onClick={() => setExcessEnabled(!excessEnabled)}
              >
                {excessEnabled
                  ? "Quitar lote nuevo de excedente"
                  : "Agregar un lote nuevo de excedente"}
              </Button>
              {excessEnabled && (
                <section className="space-y-4 rounded-lg border border-line p-4">
                  <h4 className="font-semibold">
                    Excedente identificado fuera de los lotes actuales
                  </h4>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {(
                      [
                        ["quantity", "Cantidad del lote nuevo", "text", true],
                        [
                          "receivedOn",
                          "Fecha documentada de recepción",
                          "date",
                          true,
                        ],
                        [
                          "expiresOn",
                          "Vencimiento del lote nuevo",
                          "date",
                          false,
                        ],
                        ["lotCode", "Código del lote nuevo", "text", false],
                        [
                          "unitCost",
                          "Costo unitario documentado",
                          "text",
                          false,
                        ],
                      ] as const
                    ).map(([key, label, type, required]) => (
                      <div key={key} className="space-y-2">
                        <Label
                          htmlFor={`excess-${key}`}
                          required={required}
                          optional={!required}
                        >
                          {label}
                        </Label>
                        <Input
                          id={`excess-${key}`}
                          className="h-12"
                          type={type}
                          inputMode={
                            key === "quantity" || key === "unitCost"
                              ? "decimal"
                              : undefined
                          }
                          value={excess[key]}
                          disabled={locked}
                          onChange={(event) =>
                            setExcess({ ...excess, [key]: event.target.value })
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <OwnerText
                    id="excess-origin"
                    label="Origen y documentación del excedente"
                    value={excess.origin}
                    onChange={(origin) => setExcess({ ...excess, origin })}
                    disabled={locked}
                  />
                  <p className="text-sm text-muted">
                    Si el costo se desconoce, dejalo vacío. La ausencia de costo
                    se conserva.
                  </p>
                </section>
              )}
              <p className="text-sm font-semibold tabular-nums" role="status">
                Suma indicada:{" "}
                {total === null
                  ? "Completá todos los lotes"
                  : formatCountQuantity(total, preview.baseUnit)}
                {" · Cantidad observada: "}
                {formatCountQuantity(
                  preview.observedQuantity,
                  preview.baseUnit,
                )}
              </p>
              <OwnerText
                id="reconcile-reason"
                label="Motivo privado de la conciliación"
                value={reason}
                onChange={setReason}
                disabled={locked}
              />
              <Button
                size="lg"
                disabled={
                  locked ||
                  total !== preview.observedQuantity ||
                  reason.trim().length < 3 ||
                  (excessEnabled &&
                    (!excess.receivedOn || excess.origin.trim().length < 3))
                }
                onClick={() => void reconcile()}
              >
                {busy ? "Conciliando…" : "Confirmar conciliación"}
              </Button>
            </>
          )}
        </>
      )}
    </OwnerSection>
  );
}
