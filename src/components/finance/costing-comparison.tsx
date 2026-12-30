"use client";

import { useState } from "react";
import { usePriceSimulation } from "./price-simulation";
import { ProfitabilityBreakdown } from "./profitability-breakdown";
import { ArrowDown, ArrowUp, ArrowUpDown, Calculator } from "lucide-react";
import { money, quantity } from "@/lib/number-format";
import { nameOrderKey } from "@/lib/name-order";
import type { ProductSales } from "@/modules/fudo/break-even";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  compareResults,
  contributionBand,
  contributionLimits,
  coverageSignal,
  marginSignal,
  targetSignal,
  type PriceScenario,
  type RecipeResult,
  type SortColumn,
} from "@/modules/pricing/comparison";

const commercialColumns: [SortColumn, string][] = [
  ["name", "Producto"],
  ["total", "Aporte total"],
  ["sold", "Vendidos"],
  ["contribution", "Aporte unitario"],
  ["contributionPercent", "Margen de aporte"],
  ["price", "Precio actual"],
  ["cost", "Costo de reposición"],
  ["grossMargin", "Margen bruto $"],
  ["grossMarginPercent", "Margen bruto %"],
];
const simulationColumns: [SortColumn, string][] = [
  ["name", "Producto"],
  ["price", "Precio a probar ($)"],
  ["contribution", "Aporte por venta"],
  ["overhead", "Fijos asignados"],
  ["margin", "Resultado tras fijos"],
  ["marginPercent", "Margen tras fijos"],
  ["floor", "Precio de equilibrio"],
  ["suggestedFinal", "Precio con objetivo"],
];
const signals = {
  low: ["Bajo", "text-red-800", "bg-red-50"],
  improving: ["Mejorable", "text-orange-900", "bg-orange-100"],
  acceptable: ["Aceptable", "text-yellow-950", "bg-yellow-100"],
  good: ["Bueno", "text-green-900", "bg-green-100"],
  excellent: ["Excelente", "text-white", "bg-emerald-800"],
  short: ["Aporte insuficiente", "text-amber-900", "bg-amber-50"],
  covered: ["Cubre su parte", "text-emerald-800", "bg-emerald-50"],
  zero: ["Aporte cero", "text-amber-900", "bg-amber-50"],
  negative: ["Aporte negativo", "text-red-800", "bg-red-50"],
  pending: ["Faltan datos", "text-muted", "bg-surface"],
};
const { improving, acceptable, good, excellent } = contributionLimits;
const bandRanges = [
  ["low", `Menos de ${improving} %`],
  ["improving", `${improving} a ${acceptable - 1},99 %`],
  ["acceptable", `${acceptable} a ${good - 1},99 %`],
  ["good", `${good} a ${excellent} %`],
  ["excellent", `Más de ${excellent} %`],
] as const;
const coverageHelp = {
  negative: "Cada venta pierde dinero antes de pagar los gastos fijos.",
  short:
    "La venta cubre los costos variables y queda corta para pagar su parte de los fijos.",
  covered:
    "El aporte cubre los fijos asignados. El excedente es la ganancia estimada.",
};
const filters = {
  all: "Todos",
  loss: "Aporte negativo",
  missing: "Sin costo",
  reference: "Costo provisorio",
};
const commercialFilters = {
  ...filters,
  ...Object.fromEntries(bandRanges.map(([id]) => [id, signals[id][0]])),
};
const simulationFilters = {
  ...filters,
  short: signals.short[0],
  covered: signals.covered[0],
  pending: signals.pending[0],
  review: "Debajo del objetivo",
};
function matches(row: RecipeResult, filter: string) {
  if (filter === "missing") return row.advice.cost === null;
  if (filter === "reference")
    return row.advice.cost !== null && row.recipe.references.length > 0;
  if (filter === "loss") return marginSignal(row.advice) === "negative";
  if (filter === "review") {
    const target = targetSignal(row.advice);
    return target === "below" || target === "unreachable";
  }
  if (filter === "short" || filter === "covered" || filter === "pending")
    return coverageSignal(row.advice) === filter;
  return filter === "all" || contributionBand(row.advice) === filter;
}

function MarginGuide() {
  return (
    <ul
      aria-label="Rangos de margen de aporte"
      className="grid gap-px overflow-hidden rounded-lg text-xs tabular-nums sm:grid-cols-5"
    >
      {bandRanges.map(([id, range]) => {
        const [label, tone, tint] = signals[id];
        return (
          <li
            key={id}
            className={`flex items-center justify-between gap-x-2 px-3 py-1 sm:flex-col sm:py-2 ${tone} ${tint}`}
          >
            <strong>{label}</strong>
            <span>{range}</span>
          </li>
        );
      })}
    </ul>
  );
}

function CoverageGuide() {
  return (
    <ul
      aria-label="Qué significa cada estado"
      className="grid gap-x-5 gap-y-2 border-y border-line py-3 text-sm md:grid-cols-3"
    >
      {(["negative", "short", "covered"] as const).map((id) => {
        const [label, tone] = signals[id];
        return (
          <li key={id}>
            <strong className={"flex items-center gap-2 " + tone}>
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-current"
              />
              {label}
            </strong>
            <p className="mt-1 text-muted">{coverageHelp[id]}</p>
          </li>
        );
      })}
    </ul>
  );
}

function TargetPrice({
  advice,
  goal,
}: {
  advice: RecipeResult["advice"];
  goal: string | null;
}) {
  const state = targetSignal(advice);
  if (state === "unreachable")
    return (
      <span className="block whitespace-normal text-sm font-medium text-muted">
        Meta inalcanzable
      </span>
    );
  if (state === "pending" || goal === null)
    return (
      <span aria-label="Pendiente" title={advice.pending.join(" · ")}>
        —
      </span>
    );
  return (
    <>
      {money(advice.suggestedFinal)}
      <span className="mt-0.5 block text-xs font-normal whitespace-normal text-muted">
        {state === "meets" ? "Ya alcanza el " : "Para lograr el "}
        {quantity(goal)} %
      </span>
    </>
  );
}

export function CostComparison({
  results,
  open,
  sales,
  period,
  pricing,
}: {
  pricing?: PriceScenario;
  sales: ReadonlyMap<string, ProductSales>;
  period: string | null;
  results: RecipeResult[];
  open: (id: string) => void;
}) {
  const simulation = usePriceSimulation(pricing, results);
  const current = simulation?.rows ?? results;
  const [expanded, setExpanded] = useState<string>();
  const detail = current.find((r) => r.product.id === expanded);
  const mode = simulation ? "simulation" : "commercial";
  const [orders, setOrders] = useState<
    Partial<
      Record<
        "simulation" | "commercial",
        { field: SortColumn; ascending: boolean }
      >
    >
  >({});
  const { field, ascending } = orders[mode] ?? {};
  const orderBy = (field: SortColumn, ascending: boolean) =>
    setOrders({ ...orders, [mode]: { field, ascending } });
  const columns = simulation
    ? simulationColumns
    : commercialColumns.filter(
        ([key]) => period || (key !== "total" && key !== "sold"),
      );
  const byVolume = !!period && !simulation;
  const visibleSort = field && columns.some(([key]) => key === field);
  const sort = visibleSort ? field : byVolume ? "total" : "name";
  const asc = visibleSort ? !!ascending : !byVolume;
  const largest = Math.max(
    0,
    ...Array.from(sales.values(), (p) => Number(p.total)),
  );
  const [search, setSearch] = useState("");
  const [choice, setFilter] = useState("all");
  const [editing, setEditing] = useState<{ id: string; index: number }>();
  const options = simulation ? simulationFilters : commercialFilters;
  const filter = Object.hasOwn(options, choice) ? choice : "all";

  const term = nameOrderKey(search.trim());
  const rows = current
    .filter(
      (r) =>
        (matches(r, filter) || (simulation && editing?.id === r.product.id)) &&
        nameOrderKey(r.product.name).includes(term),
    )
    .sort((a, b) => compareResults(a, b, sort, asc, sales));
  // Keep the focused input in place until the user finishes typing.
  if (simulation && editing) {
    const index = rows.findIndex((r) => r.product.id === editing.id);
    if (index >= 0 && index !== editing.index) {
      const [row] = rows.splice(index, 1);
      rows.splice(editing.index, 0, row);
    }
  }
  const missing = results.filter((r) => matches(r, "missing")).length;
  const references = results.filter((r) => matches(r, "reference")).length;
  const count = results.length - missing;

  return (
    <section
      aria-label={
        simulation ? "Simulación de precios" : "Rentabilidad por producto"
      }
      className="min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4"
    >
      {simulation?.controls}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">
            {simulation
              ? "Precio y resultado por unidad"
              : "Aporte por producto"}
          </h2>
          <p className="mt-1 text-sm text-muted" role="status">
            {count} de {results.length} con costo · {references} provisorios
          </p>
        </div>
        <div className="grid min-w-0 gap-2 max-sm:w-full sm:grid-cols-2">
          <Input
            type="search"
            className="h-11 w-full min-w-0"
            placeholder="Buscar producto…"
            aria-label="Buscar en rentabilidad"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            className="form-control max-w-full"
            aria-label="Estado de rentabilidad"
            value={filter}
            onChange={(e) => {
              setEditing(undefined);
              setFilter(e.target.value);
            }}
          >
            {Object.entries(options).map(([id, label]) => (
              <option key={id} value={id}>
                {label} ({current.filter((r) => matches(r, id)).length})
              </option>
            ))}
          </Select>
          <Select
            className="form-control max-w-full sm:col-span-2 md:hidden"
            aria-label="Ordenar productos por"
            value={sort + (asc ? ":asc" : ":desc")}
            onChange={(e) => {
              const [key, direction] = e.target.value.split(":");
              orderBy(key as SortColumn, direction === "asc");
            }}
          >
            {columns.flatMap(([id, label]) => [
              <option key={id + "desc"} value={id + ":desc"}>
                {label} · {id === "name" ? "Z a A" : "mayor primero"}
              </option>,
              <option key={id + "asc"} value={id + ":asc"}>
                {label} · {id === "name" ? "A a Z" : "menor primero"}
              </option>,
            ])}
          </Select>
        </div>
      </div>

      {simulation ? <CoverageGuide /> : <MarginGuide />}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm leading-relaxed">
        <p className="text-muted">
          {simulation
            ? "El color indica si el aporte cubre los fijos asignados. La meta solo afecta el precio sugerido."
            : "El aporte es lo que queda de la venta sin IVA después de insumos, envases, IIBB y comisiones."}
        </p>
        <details className="open:w-full">
          <summary className="cursor-pointer py-1 font-semibold text-blue">
            {simulation
              ? "Cómo se calcula el precio"
              : "Cómo leer los márgenes"}
          </summary>
          {simulation ? (
            <div className="space-y-1">
              <p>
                El aporte por venta es lo que queda del precio sin IVA después
                de insumos, envases, comisiones e IIBB. Dividimos los gastos
                fijos mensuales entre los productos previstos y restamos esa
                parte del aporte. El margen tras fijos expresa el resultado como
                porcentaje de la venta sin IVA.
              </p>
              <p>
                El precio de equilibrio cubre los costos y los fijos asignados.
                Si el precio probado alcanza la meta, lo conservamos como
                referencia. Si queda por debajo, sugerimos uno que la alcance,
                redondeando la base hacia arriba de a $100.
              </p>
              <p>
                Si aumentás las unidades previstas, a cada una le corresponden
                menos gastos fijos. Para saber si el local cubre el total, mirá
                la suma de los aportes en Rentabilidad.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p>
                El margen bruto es la venta sin IVA menos el costo de
                reposición. El margen bruto y el margen de aporte se expresan
                como porcentaje de la venta sin IVA. En «Ver cálculo» también
                podés consultar el markup sobre el costo.
              </p>
              {period && (
                <p>
                  El aporte total multiplica las unidades de Fudo por el aporte
                  unitario actual de la variante elegida. El resumen incluye
                  todo el catálogo, aun cuando filtres la tabla.
                </p>
              )}
              <p>
                El color compara el margen de aporte con los rangos de
                referencia. Un margen bajo puede sumar para pagar gastos fijos.
                Si el aporte unitario es negativo, perdés dinero en cada venta.
              </p>
            </div>
          )}
        </details>
      </div>
      {rows.length ? (
        <div className="md:max-h-[68dvh] md:overflow-auto md:rounded-[9px] md:border md:border-line">
          <table
            aria-label="Comparación por unidad vendida"
            className="w-full text-right text-sm tabular-nums max-md:block"
          >
            <thead className="sticky top-0 z-20 bg-brand text-white max-md:hidden">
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
                          "inline-flex min-h-12 w-full items-center gap-1 px-2 py-2 text-right text-xs leading-tight hover:underline [&_svg]:shrink-0 " +
                          (id === "name" ? "text-left" : "justify-end")
                        }
                        onClick={() => {
                          orderBy(
                            id,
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
            <tbody className="max-md:grid max-md:gap-3 md:divide-y md:divide-line">
              {rows.map((row, index) => {
                const { product, recipe, issues, advice: a, labels } = row;
                const pending = [...issues, ...recipe.missing].join(" · ");
                const selected = [...new Set(labels)].join(" · ");
                const [label, tone, tint] =
                  signals[simulation ? coverageSignal(a) : contributionBand(a)];
                const sign = marginSignal(a);
                return (
                  <tr
                    key={product.id}
                    className="group cursor-pointer hover:bg-surface max-md:grid max-md:grid-cols-2 max-md:gap-1 max-md:rounded-lg max-md:border max-md:border-line max-md:p-2"
                    onFocus={(e) => {
                      if ((e.target as Element).matches("input"))
                        setEditing({ id: product.id, index });
                    }}
                    onBlur={() => setEditing(undefined)}
                    onClick={(event) => {
                      if (
                        !(event.target as Element).closest(
                          "button, a, input, label",
                        ) &&
                        !window.getSelection()?.toString()
                      )
                        open(product.id);
                    }}
                  >
                    <th
                      scope="row"
                      className="bg-white px-2 py-2 text-left font-normal group-hover:bg-surface max-md:col-span-2 max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-center max-md:border-b max-md:border-line md:sticky md:left-0 md:z-10 md:w-1/5 md:min-w-44"
                    >
                      <button
                        title="Abrir ficha con el precio actual"
                        className="block min-h-9 text-left font-bold text-blue hover:underline"
                        onClick={() => open(product.id)}
                        type="button"
                      >
                        {product.name}
                      </button>
                      {selected && (
                        <span
                          className="block max-w-48 truncate text-xs text-muted max-md:col-start-1 max-md:row-start-2"
                          title={selected}
                        >
                          {selected}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={"Ver cálculo de " + product.name}
                        onClick={() => setExpanded(product.id)}
                        className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-blue hover:underline max-md:col-start-2 max-md:row-start-1"
                      >
                        <Calculator size={15} aria-hidden />
                        Ver cálculo
                      </button>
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
                    {columns.slice(1).map(([key, heading]) => {
                      if (key === "name") return null;
                      const impact = sales.get(product.id);
                      const value =
                        key === "total"
                          ? (impact?.total ?? null)
                          : key === "sold"
                            ? (impact?.sold.toString() ?? null)
                            : a[key];
                      const statusCell =
                        key === "contributionPercent" ||
                        key === "marginPercent";
                      const color = statusCell
                        ? tint + " " + tone + " font-bold"
                        : value === null
                          ? "text-muted"
                          : key === "margin" ||
                              (key === "contribution" && simulation)
                            ? "font-bold " + tone
                            : Number(value) < 0
                              ? "font-bold text-red-800"
                              : key === "suggestedFinal" ||
                                  key === "contribution"
                                ? "font-bold"
                                : "";
                      return (
                        <td
                          key={key}
                          className={
                            "px-2 py-2 whitespace-nowrap max-md:rounded-md max-md:text-left " +
                            color +
                            (key === "price" && simulation
                              ? " max-md:col-span-2 max-md:flex max-md:items-center"
                              : "")
                          }
                        >
                          <span
                            className={
                              "block text-xs font-normal whitespace-normal md:hidden" +
                              (statusCell ? "" : " text-muted")
                            }
                          >
                            {heading}
                          </span>
                          {key === "price" && simulation ? (
                            simulation.priceField(row)
                          ) : key === "suggestedFinal" && simulation ? (
                            <TargetPrice advice={a} goal={simulation.goal} />
                          ) : statusCell ? (
                            <>
                              <span>
                                {value === null ? "—" : quantity(value) + " %"}
                              </span>
                              <span className="mt-0.5 block text-xs font-semibold whitespace-normal">
                                {label}
                              </span>
                            </>
                          ) : value === null ? (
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
                          ) : key === "contribution" &&
                            !simulation &&
                            (sign === "negative" || sign === "zero") ? (
                            <>
                              {money(value)}
                              <span
                                className={
                                  "mt-0.5 block text-xs whitespace-normal " +
                                  signals[sign][1]
                                }
                              >
                                {signals[sign][0]}
                              </span>
                            </>
                          ) : key === "sold" ? (
                            quantity(value)
                          ) : key === "total" ? (
                            <div className="font-bold md:min-w-28">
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
                            key === "markupPercent" ? (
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
      {detail && (
        <ProfitabilityBreakdown
          row={detail}
          period={period}
          simulation={!!simulation}
          volume={simulation ? undefined : sales.get(detail.product.id)}
          close={() => setExpanded(undefined)}
        />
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
