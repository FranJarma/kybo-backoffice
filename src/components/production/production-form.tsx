"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  MapPin,
  RotateCcw,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { Field, inputDecimal, unitLabel } from "@/components/recipes/shared";
import { money, today } from "@/components/inventory/shared";
import { isCountDepot } from "@/modules/daily-inventory/quantities";
import { decimal } from "@/modules/inventory/decimal";
import {
  productionQuantity as quantity,
  suggestedConsumption,
} from "@/modules/production/quantities";
import type {
  Preparation,
  ProductionCatalog,
  ProductionInput,
  ProductionOperation,
  ProductionPreview,
} from "@/modules/production/types";

type Draft = { optionId: string | null; amount?: string };
type Props = {
  recipe: Preparation;
  places: ProductionCatalog["locations"];
  people: ProductionCatalog["people"];
  timeZone: string;
  branchId: string;
  locked: boolean;
  canManage: boolean;
  reviewing: boolean;
  onReviewing: (value: boolean) => void;
  onConfirm: (input: ProductionOperation) => boolean;
  onReload: () => void;
  onEdit: () => void;
  onChangeRecipe: () => void;
};

function validAmount(value: string) {
  try {
    return !!decimal(value, 6, true, true);
  } catch {
    return false;
  }
}

function Amount({
  id,
  label,
  value,
  unit,
  invalid,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  unit: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative w-full min-w-0">
      <Input
        id={id}
        aria-label={label}
        aria-invalid={invalid}
        value={value}
        required
        autoComplete="off"
        inputMode="decimal"
        placeholder="0"
        className="h-12 scroll-mt-28 pr-14 text-right text-base font-semibold tabular-nums md:text-base"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onChange(e.target.value)}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-px right-px grid w-12 place-items-center rounded-r-lg border-l border-line bg-surface text-xs font-semibold text-muted"
      >
        {unitLabel(unit)}
      </span>
    </div>
  );
}

export function ProductionForm({
  recipe,
  places,
  people,
  branchId,
  timeZone,
  canManage,
  locked,
  reviewing,
  onReviewing,
  onConfirm,
  onEdit,
  onChangeRecipe,
  onReload,
}: Props) {
  const id = useId();
  const [placeId, setPlaceId] = useState(
    () =>
      (
        places.find((p) => p.name.toLowerCase() === "estación de trabajo") ??
        places.find((p) => !isCountDepot(p.name)) ??
        places[0]
      ).id,
  );
  const [personId, setPersonId] = useState("");
  const person = people?.find((p) => p.id === personId);
  const location = places.find((p) => p.id === placeId)!;
  const [output, setOutput] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    recipe.lines.map((l) => ({ optionId: l.options[0]?.id ?? null })),
  );
  const [lot, setLot] = useState("");
  const [expiry, setExpiry] = useState("");
  const [notes, setNotes] = useState("");
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const [obsolete, setObsolete] = useState(false);
  const [review, setReview] = useState<{
    input: ProductionInput;
    preview: ProductionPreview;
  } | null>(null);
  const sendLock = useRef(false);
  const details = recipe.preparation;
  const rows = recipe.lines.map((line, i) => {
    const option = line.options.find((o) => o.id === drafts[i].optionId);
    const amount = option
      ? (drafts[i].amount ??
        suggestedConsumption(option, output, recipe.yieldQuantity))
      : "0";
    return { line, option, amount };
  });
  const edited = drafts.some((d) => d.amount !== undefined);
  const validOutput = validAmount(output);
  const preview = review?.preview;
  const shortages =
    preview?.items.filter((row) => row.shortfall !== "0.000000") ?? [];
  function edit() {
    setError("");
    setReview(null);
    onEdit();
  }
  function change(index: number, value: Draft) {
    edit();
    setDrafts((old) => old.map((line, i) => (i === index ? value : line)));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (locked || sendLock.current || obsolete) return;
    setChecked(true);
    if (people && !person) {
      setError(
        people.length
          ? "Elegí quién preparó antes de continuar."
          : "No hay personas habilitadas en la sucursal. Avisale a administración.",
      );
      document.getElementById(id + "person")?.focus();
      return;
    }
    if (
      !validOutput ||
      rows.some(({ line, option, amount }) =>
        option ? !validAmount(amount) : !line.optional,
      )
    ) {
      setError(
        "Completá las cantidades con valores mayores que cero. Usá coma para los decimales.",
      );
      const invalidField = !validOutput
        ? "out"
        : rows.find(({ option, amount }) => option && !validAmount(amount))
            ?.line.id;
      if (invalidField) document.getElementById(id + invalidField)?.focus();
      return;
    }
    if (!rows.some((row) => row.option)) {
      setError("Elegí al menos un insumo utilizado.");
      return;
    }
    const input: ProductionInput = {
      ...(person ? { preparedById: person.id } : {}),
      recipeId: recipe.id,
      revision: recipe.revision,
      actualOutput: output,
      locationId: placeId,
      producedOn: today(timeZone),
      lotCode: lot,
      expiresOn: expiry || null,
      notes,
      selections: rows.map(({ line, option, amount }) => ({
        lineId: line.id,
        optionId: option?.id ?? null,
        quantity: amount,
      })),
    };
    sendLock.current = true;
    edit();
    onReviewing(true);
    try {
      const response = await fetch("/api/production/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Kybo-Branch-Id": branchId,
        },
        body: JSON.stringify(input),
      });
      const data = await response.json();
      if (!response.ok) {
        setObsolete(response.status === 409 || response.status === 404);
        setError(
          data.error || "No pudimos revisar la producción. Probá de nuevo.",
        );
        return;
      }
      setReview({ input, preview: data });
    } catch {
      setError(
        "No pudimos revisar el stock. Comprobá la conexión y volvé a intentar.",
      );
    } finally {
      sendLock.current = false;
      onReviewing(false);
    }
  }

  return (
    <form className="surface-panel text-sm" noValidate onSubmit={submit}>
      <fieldset disabled={locked} className="min-w-0 px-4 pt-4 sm:px-6 sm:pt-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 text-lg leading-snug font-extrabold break-words sm:text-xl">
            {recipe.name}
          </h2>
          <Button
            variant="ghost"
            type="button"
            className="text-blue"
            onClick={onChangeRecipe}
          >
            Cambiar
          </Button>
        </div>
        <div
          className={
            people
              ? "mt-3 grid items-start gap-x-4 gap-y-2 sm:grid-cols-3"
              : "mt-3 grid items-start gap-x-4 gap-y-2 sm:grid-cols-2"
          }
        >
          <div>
            <label htmlFor={id + "out"} className="mb-2 block font-bold">
              Cantidad obtenida
            </label>
            <Amount
              label="Cantidad obtenida"
              id={id + "out"}
              unit={recipe.baseUnit}
              value={output}
              invalid={checked && !validOutput}
              onChange={(value) => {
                edit();
                setOutput(value);
              }}
            />
            <Button
              type="button"
              variant="link"
              className="px-0 text-[13px]"
              onClick={() => {
                edit();
                setOutput(inputDecimal(recipe.yieldQuantity));
              }}
            >
              Usar {quantity(recipe.yieldQuantity, recipe.baseUnit)} de la
              receta
            </Button>
          </div>
          {people && (
            <div className="min-w-0">
              <label htmlFor={id + "person"} className="mb-2 block font-bold">
                Quién preparó{" "}
                <span aria-hidden className="text-red-700">
                  *
                </span>
              </label>
              <Select
                id={id + "person"}
                required
                className="h-12 w-full scroll-mt-28 rounded-lg border border-line bg-white px-3"
                value={personId}
                disabled={locked}
                aria-invalid={checked && !person}
                onChange={(e) => {
                  edit();
                  setPersonId(e.target.value);
                }}
              >
                <option value="" disabled>
                  Elegí una persona
                </option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              {!people.length && (
                <p role="alert" className="mt-1 text-red-800">
                  No hay personas habilitadas en esta sucursal.
                </p>
              )}
            </div>
          )}
          <div className="min-w-0">
            <label htmlFor={id + "place"} className="mb-2 block font-bold">
              Ubicación del stock
            </label>
            {places.length === 1 ? (
              <p className="flex min-h-12 items-center gap-2">
                <MapPin size={17} />
                {location.name}
              </p>
            ) : (
              <Select
                id={id + "place"}
                className="h-12 w-full rounded-lg border border-line bg-white px-3"
                value={placeId}
                disabled={locked}
                onChange={(e) => {
                  edit();
                  setPlaceId(e.target.value);
                }}
              >
                {places.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        </div>
        {details && (details.steps.length > 0 || details.observations) && (
          <details className="mb-3">
            <summary className="cursor-pointer py-3 font-semibold text-blue">
              Cómo se prepara
            </summary>
            <ol className="list-decimal space-y-2 pl-5">
              {details.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            {details.observations && (
              <p className="mt-2">{details.observations}</p>
            )}
          </details>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-2 border-t border-line pt-4 sm:mt-1">
          <h3 className="text-base font-extrabold">Insumos utilizados</h3>
          {edited && (
            <Button
              variant="link"
              type="button"
              className="px-0 text-[13px]"
              onClick={() => {
                edit();
                setDrafts((ds) => ds.map((d) => ({ optionId: d.optionId })));
              }}
            >
              <RotateCcw />
              Usar cantidades sugeridas
            </Button>
          )}
        </div>
        <p className="mt-1 mb-2 text-sm text-muted">
          {edited
            ? "Al cambiar la cantidad obtenida, se conservan los consumos editados."
            : "Las sugerencias están redondeadas. Corregilas según lo que usaste."}
        </p>
        {rows.map(({ line, option, amount }, i) => {
          const fieldId = id + line.id;
          const selectable = line.optional || line.options.length > 1;
          const label =
            option?.name ?? line.options[0]?.name ?? "Insumo " + (i + 1);
          const short = shortages.find((x) => x.itemId === option?.itemId);
          return (
            <div
              key={line.id}
              className="grid grid-cols-[minmax(0,1fr)_minmax(7.25rem,38%)] items-center gap-x-3 border-b border-line py-2.5 sm:grid-cols-[minmax(0,1fr)_12rem]"
            >
              <div className="min-w-0">
                {selectable ? (
                  <div className="space-y-1">
                    <label
                      htmlFor={fieldId + "choice"}
                      className="text-xs font-semibold"
                    >
                      {line.optional ? "Opcional" : "Elegí el insumo"}
                    </label>
                    <SearchCombobox
                      id={fieldId + "choice"}
                      label={"Insumo " + (i + 1)}
                      options={line.options}
                      value={option?.id ?? ""}
                      disabled={locked}
                      required={!line.optional}
                      selectedLabel={option?.name ?? ""}
                      placeholder={
                        line.optional ? "Sin usar" : "Elegí un insumo"
                      }
                      onSearch={() => {}}
                      onChange={(value) =>
                        change(i, { optionId: value || null })
                      }
                    />
                  </div>
                ) : (
                  <label
                    htmlFor={fieldId}
                    className="font-semibold break-words"
                  >
                    {label}
                  </label>
                )}
                {drafts[i].amount !== undefined && (
                  <span className="mt-0.5 block text-xs font-semibold text-blue">
                    Editado
                  </span>
                )}
                {option &&
                  validOutput &&
                  !amount &&
                  drafts[i].amount === undefined && (
                    <p className="mt-0.5 text-xs text-muted">
                      Ingresá el consumo real.
                    </p>
                  )}
                {!option && !line.optional && (
                  <p className="text-red-800">
                    Falta un insumo activo en la ficha.
                  </p>
                )}
              </div>
              {option ? (
                <Amount
                  label={"Consumo de " + label}
                  id={fieldId}
                  unit={option.baseUnit}
                  value={amount}
                  invalid={(checked && !validAmount(amount)) || !!short}
                  onChange={(value) =>
                    change(i, { optionId: option.id, amount: value })
                  }
                />
              ) : (
                <span className="text-right text-muted">Sin consumo</span>
              )}
            </div>
          );
        })}
        <details className="group py-1">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 font-semibold text-blue">
            <ChevronDown className="size-4 group-open:rotate-180" />
            Lote, vencimiento y notas{" "}
            <span className="text-xs font-medium text-muted">(opcional)</span>
          </summary>
          <div className="grid min-w-0 gap-3 pb-4 sm:grid-cols-2">
            <Field
              label="Código de lote"
              value={lot}
              onChange={(v) => {
                edit();
                setLot(v);
              }}
            />
            <Field
              label="Vencimiento"
              type="date"
              value={expiry}
              onChange={(v) => {
                edit();
                setExpiry(v);
              }}
            />
            <div className="sm:col-span-2">
              <Field
                label="Notas"
                value={notes}
                onChange={(v) => {
                  edit();
                  setNotes(v);
                }}
              />
            </div>
          </div>
        </details>
      </fieldset>
      <div className="space-y-3 border-t border-line bg-surface/40 p-4 sm:px-6">
        {error && (
          <p role="alert" className="font-medium text-red-800">
            {error}
          </p>
        )}
        {shortages.length > 0 && (
          <div className="rounded-lg bg-red-50 p-3 text-red-900" role="alert">
            <p className="font-bold">Stock insuficiente en {location.name}</p>
            {shortages.map((item) => (
              <p key={item.itemId}>
                {item.name} · Faltan {quantity(item.shortfall, item.baseUnit)}
              </p>
            ))}
            <p className="mt-1">
              Revisá los consumos y la ubicación. Si trajiste insumos de otro
              sector, registrá el traslado antes de continuar.
            </p>
          </div>
        )}
        {preview?.canConfirm && (
          <div role="status" className="space-y-1">
            {person && (
              <p>
                Preparó <strong>{person.name}</strong>
              </p>
            )}
            <p className="font-bold">
              Ingresan {quantity(preview.actualOutput, recipe.baseUnit)} de{" "}
              {recipe.name} en {location.name}.
            </p>
            <p>
              Se descuentan{" "}
              {preview.items
                .filter((x) => x.stockTracked !== false)
                .map((x) => quantity(x.needed, x.baseUnit) + " de " + x.name)
                .join(", ") || "0 insumos de stock"}
              .
            </p>
            {preview.items.some((x) => x.stockTracked === false) && (
              <p className="text-muted">
                Sin descuento de stock ·{" "}
                {preview.items
                  .filter((x) => x.stockTracked === false)
                  .map((x) => x.name)
                  .join(", ")}
              </p>
            )}
            {canManage && (
              <p className="text-muted">
                Costo total · {money(preview.totalCost)}
                {preview.missingCosts.length
                  ? " · Falta costo de " + preview.missingCosts.join(", ")
                  : ""}
              </p>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {obsolete ? (
            <Button type="button" variant="outline" onClick={onReload}>
              Actualizar ficha
            </Button>
          ) : review?.preview.canConfirm ? (
            <Button
              size="lg"
              className="w-full sm:w-auto"
              type="button"
              disabled={locked}
              onClick={() => {
                if (
                  onConfirm({
                    ...review.input,
                    requestId: crypto.randomUUID(),
                    previewToken: review.preview.token,
                  })
                )
                  setReview(null);
              }}
            >
              <Check />
              Confirmar producción
            </Button>
          ) : (
            <Button
              size="lg"
              className="w-full sm:w-auto"
              type="submit"
              disabled={locked}
            >
              {reviewing
                ? "Revisando stock…"
                : locked
                  ? "Guardando…"
                  : shortages.length
                    ? "Volver a revisar"
                    : "Revisar producción"}{" "}
              <ArrowRight />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
