"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { money, quantity } from "@/lib/number-format";
import { nameOrderKey } from "@/lib/name-order";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  applyChoice,
  choiceValue,
  compareResults,
  sharedChoices,
  type RecipeResult,
  type SortColumn,
} from "@/modules/pricing/comparison";

const columns: [SortColumn, string][] = [
  ["name", "Producto"],
  ["price", "Precio final"],
  ["cost", "Costo"],
  ["contribution", "Aporte"],
  ["margin", "Ganancia"],
  ["marginPercent", "Margen"],
  ["suggestedFinal", "Sugerido"],
];
const filters = {
  all: "Todos",
  missing: "Sin costo",
  reference: "Costo provisorio",
  loss: "En pérdida",
  review: "Debajo del objetivo",
};
function matches(row: RecipeResult, filter: string) {
  if (filter === "missing") return row.advice.cost === null;
  if (filter === "reference")
    return row.advice.cost !== null && row.recipe.references.length > 0;
  if (filter === "loss")
    return row.advice.margin !== null && Number(row.advice.margin) < 0;
  if (filter === "review")
    return (
      row.advice.status === "review" ||
      row.advice.status === "loss" ||
      row.advice.status === "unreachable"
    );
  return true;
}

export function CostComparison({
  results,
  counts,
  setCounts,
  open,
}: {
  results: RecipeResult[];
  counts: Record<string, number>;
  setCounts: (counts: Record<string, number>) => void;
  open: (id: string) => void;
}) {
  const [sort, setSort] = useState<SortColumn>("name");
  const [ascending, setAscending] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const groups = useMemo(
    () => sharedChoices(results.map((r) => r.product)),
    [results],
  );
  const term = nameOrderKey(search.trim());
  const rows = results
    .filter(
      (r) => matches(r, filter) && nameOrderKey(r.product.name).includes(term),
    )
    .sort((a, b) => compareResults(a, b, sort, ascending));
  const missing = results.filter((r) => matches(r, "missing")).length;
  const references = results.filter((r) => matches(r, "reference")).length;
  const count = results.length - missing;
  const estimated = results.filter((r) => r.advice.margin !== null).length;
  return (
    <section
      aria-label="Rentabilidad por producto"
      className="min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Rentabilidad por producto</h2>
          <p className="mt-1 text-sm text-muted" role="status">
            {count} de {results.length} con costo · {references} provisorios ·{" "}
            {estimated} con ganancia calculada
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          <Input
            type="search"
            className="h-11 min-w-0 flex-1 sm:w-52"
            placeholder="Buscar producto…"
            aria-label="Buscar en rentabilidad"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            className="form-control max-w-full"
            aria-label="Estado de rentabilidad"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {Object.entries(filters).map(([id, label]) => (
              <option key={id} value={id}>
                {label} ({results.filter((r) => matches(r, id)).length})
              </option>
            ))}
          </Select>
        </div>
      </div>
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
                    <option value="">Según cada receta</option>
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
      <p className="text-sm leading-relaxed text-muted">
        El aporte es lo que queda de la venta sin IVA después del costo y la
        comisión. Para calcular la ganancia se descuentan también IIBB y gastos
        asignados. El margen se calcula sobre la venta sin IVA.
      </p>
      {rows.length ? (
        <div className="max-h-[68dvh] overflow-auto rounded-[9px] border border-line">
          <table
            aria-label="Comparación por unidad vendida"
            className="w-full text-right text-sm tabular-nums"
          >
            <thead className="sticky top-0 z-20 bg-brand text-white">
              <tr>
                {columns.map(([id, label]) => {
                  const Icon =
                    id !== sort ? ArrowUpDown : ascending ? ArrowUp : ArrowDown;
                  return (
                    <th
                      scope="col"
                      key={id}
                      aria-sort={
                        sort !== id
                          ? "none"
                          : ascending
                            ? "ascending"
                            : "descending"
                      }
                      className={
                        id === "name" ? "sticky left-0 bg-brand text-left" : ""
                      }
                    >
                      <button
                        type="button"
                        className={
                          "inline-flex min-h-11 w-full items-center gap-1 px-3 whitespace-nowrap hover:underline " +
                          (id === "name" ? "" : "justify-end")
                        }
                        onClick={() => {
                          setSort(id);
                          setAscending(id === sort ? !ascending : true);
                        }}
                      >
                        {label}
                        <Icon className="size-3.5" aria-hidden="true" />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(({ product, recipe, issues, advice: a, labels }) => {
                const pending = [...issues, ...recipe.missing].join(" · ");
                const selected = [...new Set(labels)].join(" · ");
                return (
                  <tr key={product.id} className="group hover:bg-surface">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 w-1/4 min-w-40 bg-white px-3 py-2 text-left font-normal group-hover:bg-surface sm:min-w-52"
                    >
                      <button
                        className="block min-h-8 text-left font-bold text-blue hover:underline"
                        onClick={() => open(product.id)}
                        type="button"
                      >
                        {product.name}
                      </button>
                      {selected && (
                        <span
                          className="block max-w-64 truncate text-xs text-muted"
                          title={selected}
                        >
                          {selected}
                        </span>
                      )}
                      {a.cost === null ? (
                        <span className="block text-xs text-amber-900">
                          {pending || "Falta el costo"}
                        </span>
                      ) : (
                        recipe.references.length > 0 && (
                          <span
                            className="block text-xs text-amber-800"
                            title={recipe.references.join(", ")}
                          >
                            Costo provisorio
                          </span>
                        )
                      )}
                    </th>
                    {columns.slice(1).map(([key]) => {
                      if (key === "name") return null;
                      const value = a[key];
                      const color =
                        value === null
                          ? "text-muted"
                          : Number(value) < 0
                            ? "font-bold text-red-700"
                            : key === "margin" || key === "marginPercent"
                              ? "font-bold text-brand"
                              : key === "suggestedFinal" &&
                                  a.status === "review"
                                ? "font-bold text-amber-800"
                                : "";
                      return (
                        <td
                          key={key}
                          className={"px-3 py-3 whitespace-nowrap " + color}
                        >
                          {value === null ? (
                            <span
                              title={
                                a.pending.join(" · ") || "Objetivo inviable"
                              }
                              aria-label="Pendiente"
                            >
                              —
                            </span>
                          ) : key === "marginPercent" ? (
                            quantity(value) + " %"
                          ) : (
                            money(value)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">No hay productos con esos filtros.</p>
      )}
      <p className="text-xs leading-relaxed text-muted">
        {rows.length} de {results.length} productos y combos. El guion indica
        que el valor no se puede calcular. Los costos provisorios incluyen
        referencias, compras pendientes de confirmar o preparaciones sin
        valuación. Abrí el producto para ver el desglose.
      </p>
    </section>
  );
}
