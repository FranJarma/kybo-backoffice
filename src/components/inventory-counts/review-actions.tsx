"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { CountCaptureDTO } from "@/modules/inventory-counts/types";
import type { CountOptionsDTO } from "@/modules/inventory-counts/options";
import type { CountReviewDetailsDTO } from "@/modules/inventory-counts/review-queries";
import {
  CountClientError,
  countConversionLabel,
  formatCountQuantity,
} from "./capture-state";
import {
  investigationLabels,
  movementLabels,
  selectedReviewSequence,
} from "./review-model";
import { OwnerSection, OwnerSelect, OwnerText } from "./owner-fields";
import { privateCountError, type ReviewClient } from "./review-client";
import { CountReconciliation } from "./review-reconciliation";

type Comparison = CountReviewDetailsDTO["comparisons"][number];
type Perform = (
  body: Record<string, unknown>,
  message: string,
) => Promise<boolean>;

export function ReviewActions({
  detail,
  capture,
  selected,
  options,
  client,
  onRefresh,
  onAccessLost,
}: {
  detail: CountReviewDetailsDTO;
  capture: CountCaptureDTO;
  selected: Comparison | undefined;
  options: CountOptionsDTO;
  client: ReviewClient;
  onRefresh: () => Promise<void>;
  onAccessLost: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [mustRefresh, setMustRefresh] = useState(false);
  const perform: Perform = async (body, success) => {
    if (busy || mustRefresh) return false;
    setBusy(true);
    setError("");
    setMessage("");
    let committed = false;
    try {
      await client.review(detail.sessionId, body);
      committed = true;
      await onRefresh();
      setMessage(success);
      return true;
    } catch (error) {
      if (error instanceof CountClientError && error.kind === "forbidden")
        onAccessLost();
      if (committed) {
        setMustRefresh(true);
        setError(
          "La acción quedó registrada. Actualizá el control antes de continuar; todavía no pudimos cargar la evidencia nueva.",
        );
      } else {
        setError(privateCountError(error));
        if (error instanceof CountClientError && error.kind === "conflict")
          setMustRefresh(true);
      }
      return false;
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || mustRefresh;
  return (
    <section aria-label="Acciones privadas del control" className="space-y-4">
      {message && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950"
        >
          {message}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <p>{error}</p>
          {mustRefresh && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onRefresh();
                  setMustRefresh(false);
                  setError(
                    "Revisá la evidencia actualizada antes de confirmar otra vez.",
                  );
                } catch (error) {
                  setError(privateCountError(error));
                  if (
                    error instanceof CountClientError &&
                    error.kind === "forbidden"
                  )
                    onAccessLost();
                } finally {
                  setBusy(false);
                }
              }}
            >
              Actualizar evidencia y conservar formulario
            </Button>
          )}
        </div>
      )}
      {capture.status === "draft" && (
        <Assignment
          capture={capture}
          options={options}
          disabled={disabled}
          perform={perform}
        />
      )}
      {selected && (
        <ObservationActions
          key={selected.entryId}
          row={selected}
          capture={capture}
          disabled={disabled}
          perform={perform}
        />
      )}
      {detail.status === "submitted" && (
        <Recount
          detail={detail}
          capture={capture}
          options={options}
          disabled={disabled}
          perform={perform}
        />
      )}
      {selected && (
        <Timing
          key={`timing:${selected.entryId}`}
          row={selected}
          disabled={disabled}
          perform={perform}
        />
      )}
      {selected && (
        <CountReconciliation
          key={`lots:${selected.observationId}`}
          sessionId={detail.sessionId}
          row={selected}
          client={client}
          disabled={disabled}
          onBusy={setBusy}
          onRefresh={onRefresh}
          onAccessLost={onAccessLost}
        />
      )}
    </section>
  );
}

function ObservationActions({
  row,
  capture,
  disabled,
  perform,
}: {
  row: Comparison;
  capture: CountCaptureDTO;
  disabled: boolean;
  perform: Perform;
}) {
  const entry = capture.entries.find((entry) => entry.entryId === row.entryId);
  const [status, setStatus] = useState("reviewed");
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [input, setInput] = useState("");
  const [unit, setUnit] = useState(row.baseUnit as string);
  const [remainder, setRemainder] = useState("");
  const [note, setNote] = useState("");
  const [amendReason, setAmendReason] = useState("");
  const [amendEvidence, setAmendEvidence] = useState("");
  const conversion = entry?.conversions.find((option) => option.unit === unit);
  const meta = {
    observationId: row.observationId,
    expectedRevision: row.observationRevision,
    expectedReviewSequence: row.reviewSequence,
  };
  return (
    <>
      <OwnerSection title="Registrar revisión de esta medición">
        <p className="text-sm leading-6 text-muted">
          Estado actual:{" "}
          <strong className="text-brand">
            {investigationLabels[row.investigationState]}
          </strong>
          . Revisada, resuelta y sin resolver validan la medición física como
          referencia. Cuestionada mantiene la medición en disputa.
        </p>
        <div className="space-y-2">
          <Label htmlFor="owner-review-status">Resultado de la revisión</Label>
          <Select
            id="owner-review-status"
            className="h-12 w-full rounded-[9px] border border-line bg-white px-3 text-sm"
            disabled={disabled}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            {Object.entries(investigationLabels)
              .filter(([value]) => value !== "pending")
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </Select>
        </div>
        <OwnerText
          id="owner-review-reason"
          label="Motivo de la revisión"
          value={reason}
          onChange={setReason}
          disabled={disabled}
        />
        <OwnerText
          id="owner-review-evidence"
          label="Documentación revisada"
          value={evidence}
          onChange={setEvidence}
          disabled={disabled}
          required={false}
          evidence
        />
        <Button
          size="lg"
          disabled={
            disabled ||
            reason.trim().length < 3 ||
            (!!evidence.trim() && evidence.trim().length < 3)
          }
          onClick={async () => {
            if (
              await perform(
                {
                  action: "record",
                  ...meta,
                  status,
                  reason,
                  ...(evidence.trim() ? { evidence } : {}),
                },
                "Revisión registrada. Las declaraciones y movimientos originales se conservan.",
              )
            ) {
              setReason("");
              setEvidence("");
            }
          }}
        >
          Guardar revisión de la medición
        </Button>
      </OwnerSection>
      {entry && (
        <OwnerSection title="Corregir una transcripción con evidencia">
          <p className="text-sm leading-6 text-muted">
            Usá esta acción si la cantidad se escribió mal. Conserva el momento
            y el autor de la medición física original. Si necesitás medir
            nuevamente, solicitá un recuento.
          </p>
          <p className="text-sm font-semibold">
            Cantidad registrada:{" "}
            {formatCountQuantity(row.observedQuantity, row.baseUnit)}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="amend-quantity" required>
                Cantidad corregida
              </Label>
              <Input
                id="amend-quantity"
                className="h-12"
                inputMode="decimal"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                disabled={disabled}
                maxLength={80}
              />
            </div>
            <OwnerSelect
              id="amend-unit"
              label="Unidad de la corrección"
              value={unit}
              options={entry.conversions.map((option) => ({
                id: option.unit,
                name: countConversionLabel(option),
                description: `Equivale a ${formatCountQuantity(option.factor, entry.baseUnit)}`,
              }))}
              onChange={(value) => {
                setUnit(value);
                setRemainder("");
              }}
              required
              disabled={disabled}
            />
            {conversion?.kind === "presentation" && (
              <div className="space-y-2">
                <Label htmlFor="amend-remainder">
                  Remanente en{" "}
                  {row.baseUnit === "unit" ? "unidades" : row.baseUnit}
                </Label>
                <Input
                  id="amend-remainder"
                  className="h-12"
                  inputMode="decimal"
                  maxLength={80}
                  value={remainder}
                  onChange={(event) => setRemainder(event.target.value)}
                  disabled={disabled}
                />
              </div>
            )}
          </div>
          <OwnerText
            id="amend-note"
            label="Observación corregida"
            required={false}
            value={note}
            onChange={setNote}
            disabled={disabled}
          />
          <OwnerText
            id="amend-reason"
            label="Motivo de la corrección"
            value={amendReason}
            onChange={setAmendReason}
            disabled={disabled}
          />
          <OwnerText
            id="amend-evidence"
            label="Evidencia de la cantidad original"
            value={amendEvidence}
            onChange={setAmendEvidence}
            disabled={disabled}
            evidence
          />
          <Button
            variant="outline"
            size="lg"
            disabled={
              disabled ||
              !input.trim() ||
              !conversion ||
              amendReason.trim().length < 3 ||
              amendEvidence.trim().length < 3
            }
            onClick={async () => {
              if (
                await perform(
                  {
                    action: "amend",
                    ...meta,
                    input,
                    inputUnit: unit,
                    conversionRevision: conversion!.revision,
                    remainderInput: remainder,
                    note,
                    reason: amendReason,
                    evidence: amendEvidence,
                  },
                  "Corrección agregada. La declaración y la comparación originales permanecen en el historial.",
                )
              ) {
                setInput("");
                setAmendReason("");
                setAmendEvidence("");
              }
            }}
          >
            Registrar corrección de transcripción
          </Button>
        </OwnerSection>
      )}
    </>
  );
}

function Assignment({
  capture,
  options,
  disabled,
  perform,
}: {
  capture: CountCaptureDTO;
  options: CountOptionsDTO;
  disabled: boolean;
  perform: Perform;
}) {
  const [person, setPerson] = useState("");
  const [reason, setReason] = useState("");
  return (
    <OwnerSection title="Asignar el control pendiente">
      <OwnerSelect
        id="count-assignee"
        label="Responsable del control"
        value={person}
        options={options.assignees}
        onChange={setPerson}
        required
        disabled={disabled}
      />
      <OwnerText
        id="assignment-reason"
        label="Motivo de la asignación"
        value={reason}
        onChange={setReason}
        disabled={disabled}
      />
      <Button
        size="lg"
        variant="outline"
        disabled={disabled || !person || reason.trim().length < 3}
        onClick={() =>
          void perform(
            {
              action: "assign",
              expectedRevision: capture.revision,
              assignedTo: person,
              reason,
            },
            "Responsable actualizado. Las mediciones anteriores conservan su autoría.",
          )
        }
      >
        Asignar control
      </Button>
    </OwnerSection>
  );
}

function Recount({
  detail,
  capture,
  options,
  disabled,
  perform,
}: {
  detail: CountReviewDetailsDTO;
  capture: CountCaptureDTO;
  options: CountOptionsDTO;
  disabled: boolean;
  perform: Perform;
}) {
  const [entries, setEntries] = useState<string[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [person, setPerson] = useState("");
  const [reason, setReason] = useState("");
  const source = capture.entries.map((row) => ({
    id: row.entryId,
    name: `${row.itemName} · ${row.locationName}`,
  }));
  const additional = detail.recountOptions.additionalScopes.map((row) => ({
    id: `${row.itemId}/${row.locationId}`,
    name: `${row.itemName} · ${row.locationName}`,
  }));
  return (
    <OwnerSection title="Solicitar un recuento físico">
      <p className="text-sm leading-6 text-muted">
        Seleccioná las filas del control original o los insumos incorporados
        después. La persona asignada recibe una planilla nueva, sin diferencias
        ni notas de esta investigación.
      </p>
      <OwnerSelect
        id="recount-entry"
        label="Agregar fila del control original"
        value=""
        options={source.filter((row) => !entries.includes(row.id))}
        onChange={(id) => {
          if (id) setEntries([...entries, id]);
        }}
        disabled={disabled}
      />
      {additional.length > 0 && (
        <OwnerSelect
          id="recount-additional"
          label="Agregar insumo o ubicación nuevos"
          value=""
          options={additional.filter((row) => !added.includes(row.id))}
          onChange={(id) => {
            if (id) setAdded([...added, id]);
          }}
          disabled={disabled}
        />
      )}
      <ul className="space-y-2">
        {[
          ...entries.map((id) => ({
            id,
            name: source.find((row) => row.id === id)?.name ?? "Fila original",
            original: true,
          })),
          ...added.map((id) => ({
            id,
            name:
              additional.find((row) => row.id === id)?.name ?? "Insumo nuevo",
            original: false,
          })),
        ].map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3 text-sm"
          >
            <span>
              {row.name}
              {!row.original && " · Nuevo alcance"}
            </span>
            <Button
              variant="ghost"
              disabled={disabled}
              aria-label={`Quitar ${row.name}`}
              onClick={() =>
                row.original
                  ? setEntries(entries.filter((id) => id !== row.id))
                  : setAdded(added.filter((id) => id !== row.id))
              }
            >
              Quitar
            </Button>
          </li>
        ))}
      </ul>
      <OwnerSelect
        id="owner-recount-assignee"
        label="Responsable del recuento"
        value={person}
        options={options.assignees}
        onChange={setPerson}
        disabled={disabled}
        required
      />
      <OwnerText
        id="owner-recount-reason"
        label="Motivo privado del recuento"
        value={reason}
        onChange={setReason}
        disabled={disabled}
      />
      <Button
        size="lg"
        disabled={
          disabled ||
          !person ||
          entries.length + added.length === 0 ||
          reason.trim().length < 3
        }
        onClick={async () => {
          if (
            await perform(
              {
                action: "recount",
                entryIds: entries,
                additionalScopes: added.map((key) => {
                  const [itemId, locationId] = key.split("/");
                  return { itemId, locationId };
                }),
                expectedRevision: detail.revision,
                expectedReviewSequence: selectedReviewSequence(detail, entries),
                assignedTo: person,
                reason,
              },
              "Recuento solicitado. La planilla está disponible para la persona asignada.",
            )
          ) {
            setEntries([]);
            setAdded([]);
            setReason("");
          }
        }}
      >
        Solicitar recuento físico
      </Button>
    </OwnerSection>
  );
}

function Timing({
  row,
  disabled,
  perform,
}: {
  row: Comparison;
  disabled: boolean;
  perform: Perform;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [assignment, setAssignment] = useState("covered_by_observation");
  const [covered, setCovered] = useState(
    row.coverage.observation.originalObservationId,
  );
  const [receipt, setReceipt] = useState(false);
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const options = row.movements.map((movement, index) => ({
    id: movement.movementId,
    name: `${movementLabels[movement.category] ?? "Movimiento"} ${index + 1} · ${formatCountQuantity(movement.quantity, row.baseUnit)}`,
    description: movement.reason ?? undefined,
  }));
  const selectedMovements = row.movements.filter((movement) =>
    selected.includes(movement.movementId),
  );
  const canReceive =
    assignment === "physical_interval" &&
    selectedMovements.length > 0 &&
    selectedMovements.every(
      (movement) =>
        movement.category === "accounting" &&
        !movement.quantity.startsWith("-") &&
        !/^0\.0+$/.test(movement.quantity),
    );
  if (!row.movements.length) return null;
  return (
    <OwnerSection title="Documentar el momento físico de movimientos">
      <p className="text-sm leading-6 text-muted">
        Elegí documentos y explicá la evidencia que los ubica antes de una
        medición o dentro del período. La fecha de registro por sí sola no
        prueba cuándo ocurrió el movimiento físico.
      </p>
      <OwnerSelect
        id="timing-movement"
        label="Agregar movimiento documentado"
        value=""
        options={options.filter((option) => !selected.includes(option.id))}
        onChange={(id) => {
          if (id) setSelected([...selected, id]);
        }}
        disabled={disabled}
      />
      <ul className="space-y-2">
        {selected.map((id) => (
          <li
            key={id}
            className="flex items-center justify-between gap-3 rounded-lg border border-line p-3 text-sm"
          >
            <span>{options.find((option) => option.id === id)?.name}</span>
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() =>
                setSelected(selected.filter((value) => value !== id))
              }
            >
              Quitar
            </Button>
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <Label htmlFor="timing-assignment">Cuándo ocurrió físicamente</Label>
        <Select
          id="timing-assignment"
          className="h-12 w-full rounded-[9px] border border-line bg-white px-3 text-sm"
          value={assignment}
          disabled={disabled}
          onChange={(event) => {
            setAssignment(event.target.value);
            setReceipt(false);
          }}
        >
          <option value="covered_by_observation">
            Ya estaba incluido en una medición
          </option>
          <option value="physical_interval" disabled={!row.baseline}>
            Entre la referencia y la medición actual
          </option>
        </Select>
      </div>
      {assignment === "covered_by_observation" && (
        <OwnerSelect
          id="timing-observation"
          label="Medición que ya lo incluía"
          value={covered}
          options={[
            {
              id: row.coverage.observation.originalObservationId,
              name: "Medición física actual",
            },
            ...(row.baseline
              ? [
                  {
                    id: row.baseline.originalObservationId,
                    name: "Medición física de referencia",
                  },
                ]
              : []),
          ]}
          onChange={setCovered}
          required
          disabled={disabled}
        />
      )}
      {canReceive && (
        <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-line p-3 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-5 accent-blue"
            checked={receipt}
            disabled={disabled}
            onChange={(event) => setReceipt(event.target.checked)}
          />
          La documentación confirma que este aumento contable fue una recepción
          física real dentro del intervalo.
        </label>
      )}
      <OwnerText
        id="timing-reason"
        label="Motivo de la clasificación"
        value={reason}
        onChange={setReason}
        disabled={disabled}
      />
      <OwnerText
        id="timing-evidence"
        label="Evidencia del momento físico"
        value={evidence}
        onChange={setEvidence}
        disabled={disabled}
        evidence
      />
      <Button
        size="lg"
        variant="outline"
        disabled={
          disabled ||
          !selected.length ||
          reason.trim().length < 3 ||
          evidence.trim().length < 3 ||
          (assignment === "covered_by_observation" && !covered) ||
          (assignment === "physical_interval" && !row.baseline)
        }
        onClick={async () => {
          if (
            await perform(
              {
                action: "timing",
                expectedReviewSequence: row.reviewSequence,
                movements: selectedMovements.map((movement) => ({
                  movementId: movement.movementId,
                  expectedVersion: movement.attributionVersion ?? 0,
                })),
                reason,
                evidence,
                ...(assignment === "covered_by_observation"
                  ? { assignment, coveredObservationId: covered }
                  : {
                      assignment,
                      intervalStartObservationId:
                        row.baseline!.originalObservationId,
                      intervalEndObservationId:
                        row.coverage.observation.originalObservationId,
                    }),
                ...(canReceive && receipt
                  ? { physicalClassification: "receipt" }
                  : {}),
              },
              "Momento físico documentado. La evidencia anterior permanece en el historial.",
            )
          ) {
            setSelected([]);
            setReason("");
            setEvidence("");
            setReceipt(false);
          }
        }}
      >
        Guardar clasificación documentada
      </Button>
    </OwnerSection>
  );
}
