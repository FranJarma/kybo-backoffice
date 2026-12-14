"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { Select } from "@/components/ui/select";
import type { CountSettings as CountSettingsDTO } from "@/modules/inventory-counts/types";
import {
  CountClientError,
  countErrorMessage,
  formatCountQuantity,
} from "./capture-state";

type Option = { id: string; name: string };
export type CountSettingsInput = Omit<
  CountSettingsDTO,
  "branchId" | "revision"
> & {
  expectedSettingsRevision: number;
  reason: string;
};
type Props = {
  identityKey: string;
  branchName: string;
  settings: CountSettingsDTO;
  locations: Option[];
  items: Option[];
  onSave: (input: CountSettingsInput) => Promise<CountSettingsDTO>;
  onRefresh: () => Promise<CountSettingsDTO>;
};

function settingsDraft(settings: CountSettingsDTO): CountSettingsInput {
  return {
    expectedSettingsRevision: settings.revision,
    mode: settings.mode,
    timeZone: settings.timeZone,
    effectiveFrom: settings.effectiveFrom,
    effectiveThrough: settings.effectiveThrough,
    openingWeekdays: [...settings.openingWeekdays],
    openingTime: settings.openingTime,
    deadlineTime: settings.deadlineTime,
    dayBoundary: settings.dayBoundary,
    policyVersion: settings.policyVersion,
    locationIds: [...settings.locationIds],
    exclusions: settings.exclusions.map((exclusion) => ({
      itemId: exclusion.itemId,
      locationId: exclusion.locationId,
      reason: exclusion.reason,
    })),
    itemTolerances: settings.itemTolerances.map((tolerance) => ({
      itemId: tolerance.itemId,
      absolute: formatCountQuantity(tolerance.absolute),
      relativePercent: formatCountQuantity(tolerance.relativePercent),
    })),
    reason: "",
  };
}

export function CountSettings(props: Props) {
  return (
    <SettingsForm
      key={`${props.identityKey}:${props.settings.branchId}`}
      {...props}
    />
  );
}

function SettingsForm({
  settings,
  branchName,
  locations,
  items,
  onSave,
  onRefresh,
}: Props) {
  const [draft, setDraft] = useState(() => settingsDraft(settings));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const patch = (value: Partial<CountSettingsInput>) => {
    setMessage("");
    setDraft((current) => ({ ...current, ...value }));
  };
  async function perform(refresh = false) {
    if (busy || (!refresh && draft.reason.trim().length < 3)) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const saved = refresh ? await onRefresh() : await onSave(draft);
      setDraft(settingsDraft(saved));
      setConflict(false);
      setMessage(
        refresh ? "Configuración vigente cargada." : "Configuración guardada.",
      );
    } catch (failure) {
      if (failure instanceof CountClientError && failure.kind === "forbidden")
        setAccessLost(true);
      if (failure instanceof CountClientError && failure.kind === "conflict")
        setConflict(true);
      setError(
        failure instanceof CountClientError
          ? failure.message
          : "No pudimos confirmar el guardado de la configuración. Los cambios siguen en este formulario.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (accessLost)
    return (
      <p
        role="alert"
        className="rounded-xl border border-line bg-white p-6 text-sm"
      >
        {countErrorMessage("forbidden")}
      </p>
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void perform();
      }}
      className="space-y-6 text-brand"
    >
      <header>
        <h2 className="text-xl font-bold">Configuración de {branchName}</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Empezá con el piloto de seguimiento. Activá el modo obligatorio
          después de validar la cobertura y el funcionamiento de la jornada.
        </p>
      </header>
      {message && (
        <p
          role="status"
          className="rounded-xl border border-line bg-white p-4 text-sm"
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
          {conflict && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void perform(true)}
            >
              Reemplazar el formulario por la configuración vigente
            </Button>
          )}
        </div>
      )}
      <fieldset
        disabled={busy}
        className="space-y-5 rounded-xl border border-line bg-white p-4 sm:p-5"
      >
        <legend className="px-2 font-bold">Jornada de apertura</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="count-settings-mode" required>
              Modo del control
            </Label>
            <Select
              id="count-settings-mode"
              value={draft.mode}
              optionOrder="preserve"
              className="min-h-12 w-full rounded-[9px] border border-line bg-white px-3 text-sm focus-visible:outline-2 focus-visible:outline-blue"
              onChange={(event) =>
                patch({
                  mode: event.target.value as CountSettingsInput["mode"],
                })
              }
            >
              <option value="disabled">Desactivado</option>
              <option value="monitor">Piloto de seguimiento</option>
              <option value="required">Obligatorio para abrir</option>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="count-settings-timezone" required>
              Zona horaria
            </Label>
            <Input
              id="count-settings-timezone"
              required
              value={draft.timeZone}
              className="h-12"
              onChange={(event) => patch({ timeZone: event.target.value })}
            />
            <p className="text-xs leading-5 text-muted">
              Usá el nombre de la zona, por ejemplo
              America/Argentina/Buenos_Aires.
            </p>
          </div>
          <div className="space-y-2">
            <Label
              htmlFor="count-settings-from"
              required={draft.mode !== "disabled"}
            >
              Vigente desde
            </Label>
            <Input
              id="count-settings-from"
              type="date"
              value={draft.effectiveFrom ?? ""}
              required={draft.mode !== "disabled"}
              className="h-12"
              onChange={(event) =>
                patch({ effectiveFrom: event.target.value || null })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="count-settings-through" optional>
              Vigente hasta
            </Label>
            <Input
              id="count-settings-through"
              type="date"
              value={draft.effectiveThrough ?? ""}
              min={draft.effectiveFrom ?? undefined}
              className="h-12"
              onChange={(event) =>
                patch({ effectiveThrough: event.target.value || null })
              }
            />
          </div>
        </div>
        <fieldset>
          <legend className="text-sm font-semibold">Días de apertura</legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              "Lunes",
              "Martes",
              "Miércoles",
              "Jueves",
              "Viernes",
              "Sábado",
              "Domingo",
            ].map((label, index) => (
              <Button
                key={label}
                type="button"
                variant="outline"
                size="lg"
                aria-pressed={draft.openingWeekdays.includes(index + 1)}
                className={
                  draft.openingWeekdays.includes(index + 1)
                    ? "border-blue bg-blue-soft text-blue"
                    : ""
                }
                onClick={() =>
                  patch({
                    openingWeekdays: draft.openingWeekdays.includes(index + 1)
                      ? draft.openingWeekdays.filter((day) => day !== index + 1)
                      : [...draft.openingWeekdays, index + 1].sort(
                          (a, b) => a - b,
                        ),
                  })
                }
              >
                {label}
              </Button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { key: "openingTime" as const, label: "Hora de apertura" },
            { key: "deadlineTime" as const, label: "Hora límite del control" },
            { key: "dayBoundary" as const, label: "Inicio de la jornada" },
          ].map((field) => (
            <div key={field.key} className="space-y-2">
              <Label
                htmlFor={`count-settings-${field.key}`}
                required={draft.mode !== "disabled"}
              >
                {field.label}
              </Label>
              <Input
                id={`count-settings-${field.key}`}
                type="time"
                value={draft[field.key] ?? ""}
                required={draft.mode !== "disabled"}
                className="h-12"
                onChange={(event) =>
                  patch({ [field.key]: event.target.value || null })
                }
              />
            </div>
          ))}
        </div>
        <p className="text-sm leading-6 text-muted">
          El inicio de la jornada define a qué apertura pertenece un horario
          después de medianoche.
        </p>
      </fieldset>
      <fieldset
        disabled={busy}
        className="space-y-4 rounded-xl border border-line bg-white p-4 sm:p-5"
      >
        <legend className="px-2 font-bold">Ubicaciones de control</legend>
        <div className="max-w-lg space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
          <Label htmlFor="count-settings-location">Agregar ubicación</Label>
          <SearchCombobox
            id="count-settings-location"
            label="Agregar ubicación al control"
            options={locations.filter(
              (location) => !draft.locationIds.includes(location.id),
            )}
            value=""
            selectedLabel=""
            onSearch={() => {}}
            onChange={(locationId) => {
              if (locationId)
                patch({ locationIds: [...draft.locationIds, locationId] });
            }}
            placeholder="Buscá una ubicación"
            inputClassName="h-12"
            disabled={busy}
          />
        </div>
        <ul className="space-y-2">
          {draft.locationIds.map((id) => (
            <li
              key={id}
              className="flex items-center justify-between gap-3 rounded-[9px] border border-line px-3 py-1 text-sm"
            >
              <span>
                {locations.find((location) => location.id === id)?.name ??
                  "Ubicación no disponible"}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Quitar ubicación ${locations.find((location) => location.id === id)?.name ?? id}`}
                onClick={() =>
                  patch({
                    locationIds: draft.locationIds.filter(
                      (locationId) => locationId !== id,
                    ),
                  })
                }
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-sm leading-6 text-muted">
          Las ubicaciones que aún tienen existencias se incluyen en el conteo
          hasta resolver su saldo.
        </p>
      </fieldset>
      <fieldset
        disabled={busy}
        className="space-y-4 rounded-xl border border-line bg-white p-4 sm:p-5"
      >
        <legend className="px-2 font-bold">Tolerancias por insumo</legend>
        <p className="text-sm leading-6 text-muted">
          Los insumos sin una tolerancia configurada usan cero. Toda diferencia
          queda registrada, incluso dentro de la tolerancia.
        </p>
        {draft.itemTolerances.map((tolerance, index) => (
          <div
            key={index}
            className="grid gap-4 rounded-xl border border-line p-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
          >
            <Relation
              id={`tolerance-item-${index}`}
              label="Insumo"
              value={tolerance.itemId}
              options={items.filter(
                (item) =>
                  item.id === tolerance.itemId ||
                  !draft.itemTolerances.some(
                    (current) => current.itemId === item.id,
                  ),
              )}
              disabled={busy}
              onChange={(itemId) =>
                patch({
                  itemTolerances: draft.itemTolerances.map(
                    (current, position) =>
                      position === index ? { ...current, itemId } : current,
                  ),
                })
              }
              required
            />
            <div className="space-y-2">
              <Label htmlFor={`tolerance-absolute-${index}`} required>
                Tolerancia en unidad base
              </Label>
              <Input
                id={`tolerance-absolute-${index}`}
                value={tolerance.absolute}
                inputMode="decimal"
                className="h-12"
                required
                onChange={(event) =>
                  patch({
                    itemTolerances: draft.itemTolerances.map(
                      (current, position) =>
                        position === index
                          ? { ...current, absolute: event.target.value }
                          : current,
                    ),
                  })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`tolerance-relative-${index}`} required>
                Tolerancia relativa (%)
              </Label>
              <Input
                id={`tolerance-relative-${index}`}
                value={tolerance.relativePercent}
                inputMode="decimal"
                className="h-12"
                required
                onChange={(event) =>
                  patch({
                    itemTolerances: draft.itemTolerances.map(
                      (current, position) =>
                        position === index
                          ? { ...current, relativePercent: event.target.value }
                          : current,
                    ),
                  })
                }
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              className="self-end"
              aria-label={`Quitar tolerancia ${index + 1}`}
              onClick={() =>
                patch({
                  itemTolerances: draft.itemTolerances.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={() =>
            patch({
              itemTolerances: [
                ...draft.itemTolerances,
                { itemId: "", absolute: "0", relativePercent: "0" },
              ],
            })
          }
        >
          <Plus aria-hidden="true" />
          Agregar tolerancia
        </Button>
      </fieldset>
      <fieldset
        disabled={busy}
        className="space-y-4 rounded-xl border border-line bg-white p-4 sm:p-5"
      >
        <legend className="px-2 font-bold">Exclusiones justificadas</legend>
        <p className="text-sm leading-6 text-muted">
          Los insumos nuevos quedan requeridos. Cada exclusión necesita un
          motivo y no puede ocultar existencias pendientes.
        </p>
        {draft.exclusions.map((exclusion, index) => (
          <div
            key={index}
            className="space-y-4 rounded-xl border border-line p-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Relation
                id={`exclusion-item-${index}`}
                label="Insumo a excluir"
                value={exclusion.itemId}
                options={items}
                disabled={busy}
                onChange={(itemId) =>
                  patch({
                    exclusions: draft.exclusions.map((current, position) =>
                      position === index ? { ...current, itemId } : current,
                    ),
                  })
                }
                required
              />
              <Relation
                id={`exclusion-location-${index}`}
                label="Ubicación de la exclusión"
                value={exclusion.locationId ?? ""}
                options={locations}
                disabled={busy}
                onChange={(locationId) =>
                  patch({
                    exclusions: draft.exclusions.map((current, position) =>
                      position === index
                        ? { ...current, locationId: locationId || null }
                        : current,
                    ),
                  })
                }
                placeholder="Todas las ubicaciones"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`exclusion-reason-${index}`} required>
                Motivo de la exclusión
              </Label>
              <Input
                id={`exclusion-reason-${index}`}
                value={exclusion.reason}
                minLength={3}
                maxLength={2000}
                required
                className="h-12"
                onChange={(event) =>
                  patch({
                    exclusions: draft.exclusions.map((current, position) =>
                      position === index
                        ? { ...current, reason: event.target.value }
                        : current,
                    ),
                  })
                }
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                patch({
                  exclusions: draft.exclusions.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            >
              Quitar exclusión
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={() =>
            patch({
              exclusions: [
                ...draft.exclusions,
                { itemId: "", locationId: null, reason: "" },
              ],
            })
          }
        >
          <Plus aria-hidden="true" />
          Agregar exclusión
        </Button>
      </fieldset>
      <section className="space-y-3 rounded-xl border border-line bg-white p-4 sm:p-5">
        <Label htmlFor="count-settings-reason" required>
          Motivo de este cambio
        </Label>
        <textarea
          id="count-settings-reason"
          value={draft.reason}
          required
          minLength={3}
          maxLength={2000}
          rows={3}
          disabled={busy}
          className="w-full rounded-[9px] border border-line p-3 text-sm focus-visible:outline-2 focus-visible:outline-blue"
          onChange={(event) => patch({ reason: event.target.value })}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            Configuración vigente: versión {draft.expectedSettingsRevision}.
          </p>
          <Button
            type="submit"
            size="lg"
            disabled={busy || conflict || draft.reason.trim().length < 3}
          >
            {busy ? "Guardando…" : "Guardar configuración"}
          </Button>
        </div>
      </section>
    </form>
  );
}

function Relation({
  id,
  label,
  value,
  options,
  disabled,
  required,
  placeholder,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: Option[];
  disabled: boolean;
  required?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      <SearchCombobox
        id={id}
        label={label}
        value={value}
        selectedLabel={
          options.find((option) => option.id === value)?.name ?? ""
        }
        options={options}
        disabled={disabled}
        required={required}
        onSearch={() => {}}
        onChange={onChange}
        placeholder={placeholder ?? "Buscá un insumo"}
        inputClassName="h-12"
      />
    </div>
  );
}
