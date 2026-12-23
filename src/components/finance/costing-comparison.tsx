"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { money, quantity } from "@/lib/number-format";
import { nameOrderKey } from "@/lib/name-order";
import type { ProductSales } from "@/modules/fudo/break-even";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  compareResults,
  type RecipeResult,
  type SortColumn,
} from "@/modules/pricing/comparison";

const allColumns: [SortColumn, string][] = [
  ["name", "Producto"],
  ["total", "Aporte total"],
  ["sold", "Vendidos"],
  ["contribution", "Por unidad"],
  ["price", "Precio final"],
  ["cost", "Costo"],
  ["grossMargin", "Margen $"],
  ["grossMarginPercent", "Margen %"],
  ["markupPercent", "Markup %"],
  ["contributionPercent", "Margen de aporte"],
  ["margin", "Ganancia con reparto"],
  ["marginPercent", "Margen con reparto"],
  ["suggestedFinal", "Precio con objetivo"],
];
const filters = {
  all: "Todos",
  missing: "Sin costo",
  reference: "Costo provisorio",
  loss: "Aporte negativo",
  review: "Debajo del objetivo",
};
function matches(row: RecipeResult, filter: string) {
  if (filter === "missing") return row.advice.cost === null;
  if (filter === "reference")
    return row.advice.cost !== null && row.recipe.references.length > 0;
  if (filter === "loss")
    return (
      row.advice.contribution !== null && Number(row.advice.contribution) < 0
    );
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
  open,
  sales,
  period,
}: {
  sales: ReadonlyMap<string, ProductSales>;
  period: string | null;
  results: RecipeResult[];
  open: (id: string) => void;
}) {
  const [field, setSort] = useState<SortColumn>();
  const [ascending, setAscending] = useState(false);
  const [allocation, setAllocation] = useState(false);
  const sort = field ?? (period ? "total" : "name");
  const asc = field ? ascending : !period;
  const columns = allColumns.filter(
    ([key]) =>
      (period || (key !== "total" && key !== "sold")) &&
      (allocation ||
        !["margin", "marginPercent", "suggestedFinal"].includes(key)),
  );
  const largest = Math.max(
    0,
    ...Array.from(sales.values(), (p) => Number(p.total)),
  );
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");

  const term = nameOrderKey(search.trim());
  const rows = results
    .filter(
      (r) => matches(r, filter) && nameOrderKey(r.product.name).includes(term),
    )
    .sort((a, b) => compareResults(a, b, sort, asc, sales));
  const missing = results.filter((r) => matches(r, "missing")).length;
  const references = results.filter((r) => matches(r, "reference")).length;
  const count = results.length - missing;

  return (
    <section
      aria-label="Rentabilidad por producto"
      className="min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Aporte por producto</h2>
          <p className="mt-1 text-sm text-muted">
            El margen bruto es la venta sin IVA menos el costo. El margen % se
            calcula sobre esa venta y el markup % sobre el costo.
          </p>
          <p className="mt-1 text-sm text-muted" role="status">
            {count} de {results.length} con costo · {references} provisorios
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

      <p className="text-sm leading-relaxed text-muted">
        {period && (
          <>
            El aporte total multiplica las unidades vendidas del {period} por el
            aporte de cada venta a precios y costos actuales.{" "}
          </>
        )}
        El aporte por unidad descuenta IVA, insumos, comisión e IIBB. Los gastos
        fijos se pagan con la suma de todos los aportes.
      </p>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={allocation}
          onChange={(e) => {
            setAllocation(e.target.checked);
            if (
              !e.target.checked &&
              ["margin", "marginPercent", "suggestedFinal"].includes(sort)
            )
              setSort(undefined);
          }}
        />
        Mostrar precios y márgenes con gastos fijos repartidos
      </label>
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
                    id !== sort ? ArrowUpDown : asc ? ArrowUp : ArrowDown;
                  return (
                    <th
                      scope="col"
                      key={id}
                      aria-sort={
                        sort !== id ? "none" : asc ? "ascending" : "descending"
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
                          setAscending(
                            id === sort
                              ? !asc
                              : id !== "total" && id !== "sold",
                          );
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
                      const impact = sales.get(product.id);
                      const value =
                        key === "total"
                          ? (impact?.total ?? null)
                          : key === "sold"
                            ? (impact?.sold.toString() ?? null)
                            : a[key];
                      const color =
                        value === null
                          ? "text-muted"
                          : Number(value) < 0
                            ? "font-bold text-red-700"
                            : key === "contribution" ||
                                key === "contributionPercent"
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
                                (key === "total" || key === "sold") && !impact
                                  ? "Sin ventas vinculadas"
                                  : a.pending.join(" · ") || "Faltan datos"
                              }
                              aria-label="Pendiente"
                            >
                              —
                            </span>
                          ) : key === "sold" ? (
                            quantity(value)
                          ) : key === "total" ? (
                            <div className="min-w-28 font-bold">
                              {money(value)}
                              {largest > 0 && Number(value) > 0 && (
                                <div
                                  className="mt-1 h-1.5 rounded-sm bg-slate-100"
                                  aria-hidden="true"
                                >
                                  <div
                                    className="h-full rounded-sm bg-blue"
                                    style={{
                                      width:
                                        Math.min(
                                          100,
                                          (Number(value) * 100) / largest,
                                        ) + "%",
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                          ) : key === "grossMarginPercent" ||
                            key === "markupPercent" ||
                            key === "marginPercent" ||
                            key === "contributionPercent" ? (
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
        que faltan datos o ventas vinculadas. Los costos provisorios incluyen
        referencias, compras pendientes de confirmar o preparaciones sin
        valuación. Abrí el producto para ver el desglose.
      </p>
    </section>
  );
}
