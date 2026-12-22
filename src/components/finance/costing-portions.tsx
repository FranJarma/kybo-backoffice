"use client";
import { useMemo } from "react";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import {
  applyChoice,
  choiceValue,
  sharedChoices,
  type RecipeResult,
} from "@/modules/pricing/comparison";
import { emptyPortions, type Portions } from "@/modules/pricing/portions";
import type { Ingredient } from "@/modules/pricing/shipments";
import { CostField } from "./costing-fields";

export function CostPortions({
  results,
  items,
  counts,
  setCounts,
  values,
  onChange,
  error,
}: {
  results: RecipeResult[];
  items: Ingredient[];
  counts: Record<string, number>;
  setCounts: (v: Record<string, number>) => void;
  values: Portions;
  onChange: (values: Portions) => void;
  error: string;
}) {
  const groups = useMemo(
    () => sharedChoices(results.map((r) => r.product)),
    [results],
  );
  const ice = items.some((i) => i.pack === "iceCream");
  const pearls = items.filter((i) => i.pack === "pearls");
  const selected = results.filter(({ product }) =>
    product.recipe?.groups.some((g) =>
      g.options.some(
        (o) =>
          o.enabled &&
          (counts[o.id] ?? o.defaultCount) > 0 &&
          o.components.some((c) => pearls.some((i) => i.id === c.itemId)),
      ),
    ),
  ).length;
  const active = Object.values(values).some(Boolean);
  function field(key: keyof Portions, label: string, placeholder: string) {
    return (
      <CostField
        label={label}
        value={values[key]}
        placeholder={placeholder}
        onChange={(value) => onChange({ ...values, [key]: value })}
      />
    );
  }
  if (!groups.length && !ice && !pearls.length) return null;
  return (
    <div className="min-w-0 space-y-2">
      {selected > 0 && (
        <p className="text-sm text-muted">
          Perlas explosivas seleccionadas en {selected}{" "}
          {selected === 1 ? "receta" : "recetas"}. Podés cambiar el sabor o
          elegir «Sin perlas» en cada receta. En caja se elige por pedido.
        </p>
      )}
      {!!groups.length && (
        <details className="rounded-[9px] bg-surface px-3 py-2.5">
          <summary className="cursor-pointer text-sm font-semibold">
            Simular opciones en varias recetas
            {groups.some((g) => choiceValue(g.bindings, counts) !== "") &&
              " · Simulación activa"}
          </summary>
          <p className="mt-2 text-xs text-muted">
            Aplica a los productos individuales que comparten la opción. Los
            combos conservan sus variantes. Podés revisar cada receta desde el
            nombre del producto.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {groups.map((g) => {
              const current = choiceValue(g.bindings, counts);
              const mixed =
                current !== "" && !g.options.some((o) => o.key === current);
              return (
                <label
                  className="grid min-w-0 content-end gap-1 text-sm font-medium"
                  key={g.id}
                >
                  {g.name} ({g.bindings.length})
                  <Select
                    className="form-control w-full min-w-0"
                    value={mixed ? "mixed" : current}
                    onChange={(e) =>
                      setCounts(applyChoice(g.bindings, e.target.value, counts))
                    }
                  >
                    <option value="">Selección inicial del costeo</option>
                    {mixed && (
                      <option disabled value="mixed">
                        Opciones individuales
                      </option>
                    )}
                    {g.options.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.name}
                      </option>
                    ))}
                  </Select>
                </label>
              );
            })}
          </div>
        </details>
      )}
      {(ice || !!pearls.length) && (
        <details className="rounded-[9px] bg-surface px-3 py-2.5">
          <summary className="cursor-pointer text-sm font-semibold">
            Simular porciones y costos {active ? "· Simulación activa" : ""}
          </summary>
          <div className="mt-3 space-y-3 text-sm">
            <p>
              Los campos vacíos conservan la receta. Los cambios se aplican al
              costeo y a Fudo mientras estés en esta pantalla. No se guardan con
              los costos.
            </p>
            {!!pearls.length && (
              <div className="space-y-2">
                <h4 className="font-semibold">Perlas explosivas</h4>
                <p className={selected ? "text-muted" : "text-amber-900"}>
                  {selected
                    ? "Seleccionadas en " +
                      selected +
                      " recetas individuales. El porcentaje solo cambia el consumo medio de las perlas opcionales. Los recargos se mantienen."
                    : "Sin explosivas opcionales seleccionadas. Elegí un sabor en las opciones de las recetas para simular su consumo."}
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  {field("optional", "Porción opcional (g)", "Según receta")}
                  {field("share", "Con esa opción (%)", "100")}
                  {field(
                    "fixed",
                    "Porción fija, p. ej. sundae (g)",
                    "Según receta",
                  )}
                </div>
              </div>
            )}
            {ice && (
              <div className="space-y-2">
                <h4 className="font-semibold">Helado en balde</h4>
                <p className="text-muted">
                  Para pasar de gramos a mililitros usá el volumen y el peso
                  neto del mismo balde. El precio de prueba reemplaza al de
                  todos los sabores. El soft se calcula aparte.
                </p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {field("liters", "Litros por balde", "Volumen")}
                  {field("kilograms", "Peso neto (kg)", "Sin envase")}
                  {field("grams", "Gramos por porción", "Antes de merma")}
                  {field("price", "Precio por balde ($)", "Costo actual")}
                </div>
              </div>
            )}
            {active && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onChange(emptyPortions)}
              >
                Restablecer porciones y costos
              </Button>
            )}
          </div>
        </details>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
