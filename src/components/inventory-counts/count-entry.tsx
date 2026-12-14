"use client";

import { Check, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchCombobox } from "@/components/ui/search-combobox";
import {
  countEntryIssue,
  formatCountQuantity,
  type CountEntryDraft,
} from "./capture-state";

type EditableFields = Pick<
  CountEntryDraft,
  "input" | "inputUnit" | "remainderInput" | "note"
>;

export function CountEntry({
  entry,
  disabled,
  starting,
  onChange,
  onStart,
}: {
  entry: CountEntryDraft;
  disabled: boolean;
  starting: boolean;
  onChange: (entryId: string, patch: Partial<EditableFields>) => void;
  onStart: (entryId: string) => void;
}) {
  const id = `count-${entry.entryId}`;
  const locked =
    disabled ||
    (!entry.measurement && (!!entry.measuredAt || entry.needsMeasurement));
  const issue = countEntryIssue(entry);
  const conversion = entry.conversions.find(
    (option) => option.unit === entry.inputUnit,
  );
  const presentation = conversion?.kind === "presentation";
  const startBlankMeasurement = () => {
    if (
      !disabled &&
      !starting &&
      !entry.measurement &&
      !entry.measuredAt &&
      !entry.needsMeasurement
    )
      onStart(entry.entryId);
  };
  return (
    <article
      data-count-entry={entry.entryId}
      aria-labelledby={`${id}-title`}
      className={`border-b border-line px-4 py-5 last:border-b-0 sm:px-5 ${entry.needsMeasurement ? "bg-amber-50/60" : "bg-white"}`}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="break-words font-bold text-brand">
            {entry.itemName}
          </h3>
          <p className="mt-1 text-sm text-muted">
            {entry.locationName} ·{" "}
            {entry.required ? "Requerido" : "Registro opcional"}
          </p>
        </div>
        <span
          className={`flex min-h-6 items-center gap-1.5 text-sm ${entry.needsMeasurement ? "font-semibold text-amber-950" : entry.measuredAt && !entry.dirty ? "text-emerald-800" : "text-muted"}`}
        >
          {entry.needsMeasurement ? (
            "Volver a medir"
          ) : starting ? (
            "Preparando medición…"
          ) : entry.measuredAt && !entry.dirty ? (
            <>
              <Check className="size-4" aria-hidden="true" />
              Guardado
            </>
          ) : entry.measurement ? (
            "Medición en curso"
          ) : entry.input.trim() ? (
            "Sin guardar"
          ) : (
            "Pendiente"
          )}
        </span>
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(9rem,0.8fr)_minmax(13rem,1.2fr)_minmax(12rem,1fr)]">
        <div className="space-y-2">
          <Label htmlFor={`${id}-quantity`} required={entry.required}>
            Cantidad física
          </Label>
          <Input
            id={`${id}-quantity`}
            aria-label={`Cantidad física de ${entry.itemName} en ${entry.locationName}`}
            aria-describedby={`${id}-help${issue ? ` ${id}-error` : ""}`}
            aria-invalid={!!issue}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="Sin contar"
            value={entry.input}
            readOnly={locked}
            disabled={disabled}
            className="h-12 bg-white text-lg tabular-nums md:text-lg"
            maxLength={80}
            onFocus={startBlankMeasurement}
            onChange={(event) =>
              onChange(entry.entryId, { input: event.target.value })
            }
          />
          <p id={`${id}-help`} className="text-xs leading-5 text-muted">
            Escribí 0 si no hay. Vacío queda pendiente.
          </p>
        </div>
        <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
          <Label htmlFor={`${id}-unit`} required>
            Unidad o presentación
          </Label>
          <SearchCombobox
            id={`${id}-unit`}
            label={`Unidad de ${entry.itemName} en ${entry.locationName}`}
            value={entry.inputUnit}
            selectedLabel={conversion?.label ?? ""}
            options={entry.conversions.map((option) => ({
              id: option.unit,
              name: option.label,
              description:
                option.kind === "presentation"
                  ? `Equivale a ${formatCountQuantity(option.factor, entry.baseUnit)} · versión ${option.revision}`
                  : undefined,
            }))}
            required
            disabled={locked}
            onSearch={() => {}}
            onChange={(inputUnit) => {
              startBlankMeasurement();
              onChange(entry.entryId, { inputUnit, remainderInput: "" });
            }}
            placeholder="Elegí la unidad"
            inputClassName="h-12 bg-white disabled:text-brand disabled:opacity-100"
          />
          {presentation && (
            <p className="text-xs leading-5 text-muted">
              Una presentación ={" "}
              {formatCountQuantity(conversion.factor, entry.baseUnit)} · versión{" "}
              {conversion.revision}.
            </p>
          )}
        </div>
        {presentation ? (
          <div className="space-y-2">
            <Label htmlFor={`${id}-remainder`} optional>
              Remanente (
              {entry.baseUnit === "unit" ? "unidades" : entry.baseUnit})
            </Label>
            <Input
              id={`${id}-remainder`}
              aria-label={`Remanente de ${entry.itemName} en ${entry.baseUnit}`}
              inputMode="decimal"
              autoComplete="off"
              value={entry.remainderInput}
              placeholder="Sin remanente"
              disabled={locked}
              className="h-12 bg-white tabular-nums"
              maxLength={80}
              onChange={(event) =>
                onChange(entry.entryId, { remainderInput: event.target.value })
              }
            />
            <p className="text-xs leading-5 text-muted">
              Cantidad suelta fuera de las presentaciones cerradas.
            </p>
          </div>
        ) : (
          <div className="hidden md:block" />
        )}
      </div>
      <div className="mt-4 grid items-end gap-3 md:grid-cols-[1fr_auto]">
        <div className="space-y-2">
          <Label htmlFor={`${id}-note`} optional>
            Observación
          </Label>
          <Input
            id={`${id}-note`}
            aria-label={`Observación de ${entry.itemName} en ${entry.locationName}`}
            placeholder="Por ejemplo, bolsa abierta"
            value={entry.note}
            disabled={locked}
            maxLength={2000}
            className="h-12 bg-white"
            onFocus={startBlankMeasurement}
            onChange={(event) =>
              onChange(entry.entryId, { note: event.target.value })
            }
          />
        </div>
        {(entry.measuredAt || entry.needsMeasurement) && !entry.measurement && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={disabled || starting}
            onClick={() => onStart(entry.entryId)}
            aria-label={`Volver a medir ${entry.itemName} en ${entry.locationName}`}
          >
            <RotateCcw aria-hidden="true" />
            {starting ? "Iniciando…" : "Volver a medir"}
          </Button>
        )}
      </div>
      {entry.measurement && (
        <p className="mt-3 text-sm text-blue">
          Confirmá la cantidad física actual antes de guardar el borrador.
        </p>
      )}
      {entry.needsMeasurement && (
        <p className="mt-3 text-sm text-amber-950">
          Conservamos el texto. Iniciá otra medición y confirmá la cantidad
          física actual.
        </p>
      )}
      {issue && (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-3 text-sm text-red-800"
        >
          {issue}
        </p>
      )}
      {!entry.required && entry.exclusionReason && (
        <p className="mt-3 text-sm text-muted">{entry.exclusionReason}</p>
      )}
    </article>
  );
}
