"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { compareNames, nameOrderKey } from "@/lib/name-order";
import { money, quantity } from "@/lib/number-format";
import {
  compareConsumption,
  type ConsumptionInput,
  type ConsumptionRow,
} from "@/modules/pricing/consumption-control";
import {
  analyzeRecipe,
  type CostSnapshot,
} from "@/modules/pricing/recipe-analysis";
import { displayDate } from "./financial-summary";

const status = {
  critical: ["Revisar", "text-red-800"],
  warning: ["Atención", "text-amber-900"],
  normal: ["En rango", "text-emerald-800"],
  estimate: ["Sabor estimado", "text-blue"],
  pending: ["Pendiente", "text-muted"],
};
const review = (r: ConsumptionRow) =>
  r.level === "critical" ||
  r.level === "warning" ||
  r.problem.startsWith("Revisar");
const num = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 3 });
function qty(value: string | null, unit: string, signed = false) {
  if (value === null) return "—";
  const n = Number(value);
  const magnitude = Math.abs(n);
  const sign = n < 0 ? "−" : signed && n > 0 ? "+" : "";
  return (
    sign +
    (magnitude > 0 && magnitude < 0.001 ? "<0,001" : num.format(magnitude)) +
    " " +
    unit
  );
}
function point(value: ConsumptionRow["opening"]) {
  return value
    ? (value.phase === "opening" ? "Apertura " : "Cierre ") +
        displayDate(value.day)
    : "Sin conteo";
}
function period(row: ConsumptionRow) {
  if (!row.to || !row.from) return point(row.opening);
  return (
    displayDate(row.from) +
    (row.from === row.to ? "" : " al " + displayDate(row.to))
  );
}
function Detail({ row: r }: { row: ConsumptionRow }) {
  return (
    <div className="space-y-3 bg-surface p-4 text-sm">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          [point(r.opening), r.first],
          ["+ Compras", r.bought],
          ["+ Producción", r.made],
          ["− " + point(r.closing), r.last],
          ["Consumo real", r.used],
        ].map(([name, v], index) => (
          <div key={index}>
            <dt className="text-muted">{name}</dt>
            <dd className="font-bold">{qty(v, r.unit)}</dd>
          </div>
        ))}
      </dl>
      {r.first !== null && !r.closing && (
        <p>
          El conteo de {qty(r.first, r.unit)} queda como punto de partida. Falta
          un segundo conteo en otra fecha de corte.
        </p>
      )}
      {r.problem === "Solo estación" && (
        <p>
          Para comparar con las compras se necesita el total de la sucursal,
          incluido el depósito.
        </p>
      )}
      {r.problem === "Revisar ingresos" && (
        <p>
          El cierre supera el inicio más las entradas registradas. Revisá las
          cantidades, las fechas y las compras faltantes.
        </p>
      )}
      {r.problem === "Revisar fechas de recepción" && (
        <p>
          Las recepciones entre los conteos no coinciden con las fechas de
          compra. Revisá los comprobantes antes de interpretar el resultado.
        </p>
      )}
      {r.bought !== null && Number(r.bought) === 0 && (
        <p className="text-amber-900">
          Sin compras registradas de este insumo. Si hubo una entrega, cargá el
          comprobante para corregir el cálculo.
        </p>
      )}
      {r.missingDays > 0 && (
        <p>
          Hay {r.missingDays} días sin ventas informadas en Fudo. Revisá el
          período y los días sin actividad.
        </p>
      )}
      {r.skipped.length > 0 && (
        <p>Ventas sin vínculo o receta completa · {r.skipped.join(", ")}.</p>
      )}
      {r.flavor && (
        <p>
          Fudo agrupa sabores. El consumo real es del sabor contado y el teórico
          depende de las opciones predeterminadas. Revisá la mezcla antes de
          sacar conclusiones.
        </p>
      )}
      {r.used !== null && (
        <p>
          Mermas registradas <b>{qty(r.waste, r.unit)}</b> · Consumo interno{" "}
          <b>{qty(r.internal, r.unit)}</b>. Ambos están incluidos en el consumo
          real.
        </p>
      )}
      {r.diff !== null && (
        <>
          <p>
            Desvío = real − teórico. Un valor positivo indica mayor consumo.{" "}
            {r.pct === null
              ? "Con teórico cero no se calcula un porcentaje."
              : ""}{" "}
            {r.kit
              ? "La tapa se valúa junto con el vaso."
              : r.delta === null
                ? "Falta el costo de reposición."
                : "El importe usa el costo de reposición guardado."}
          </p>
          {!r.flavor && (
            <p className="text-muted">
              Límites del insumo · Atención por encima del{" "}
              {quantity(r.limits.normalPercent)} %. Revisar por encima del{" "}
              {quantity(r.limits.criticalPercent)} %
              {r.criticalQty !== null
                ? " o desde " + qty(r.criticalQty, r.unit)
                : ""}{" "}
              de diferencia en cualquier dirección.
            </p>
          )}
        </>
      )}
    </div>
  );
}
export function ConsumptionControl({
  snapshot,
  rates,
}: {
  snapshot: CostSnapshot;
  rates: Map<string, string | null>;
}) {
  const { updateQuery } = useUrlQuery();
  const [data, setData] = useState<ConsumptionInput>();
  const [range, setRange] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState("");
  const [closed, setClosed] = useState<string[]>([]);
  const branchId = snapshot.branchId;
  useEffect(() => {
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      setFailed(false);
      setLoading(true);
      setRefresh((n) => n + 1);
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/finance/invoices?consumption=1" + range, {
      cache: "no-store",
      signal: ctrl.signal,
      headers: { "X-Kybo-Branch-Id": branchId },
    })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const value = await res.json();
        if (!Array.isArray(value.measurements)) throw Error();
        if (!ctrl.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [branchId, range, refresh]);
  const reload = (next = range) => {
    if (next !== range) {
      setRange(next);
      setData(undefined);
      setClosed([]);
      setOpen("");
      setFilter("all");
    }
    setLoading(true);
    setFailed(false);
    setRefresh((v) => v + 1);
  };
  const rows = useMemo(() => {
    if (!data) return [];
    const results = snapshot.products.map((product) =>
      analyzeRecipe(
        snapshot,
        product,
        "counter",
        "0.00",
        rates,
        snapshot.settings.target,
      ),
    );
    const priority = (r: ConsumptionRow) =>
      review(r) ? 0 : r.diff !== null ? 1 : r.first !== null ? 2 : 3;
    return compareConsumption(
      data,
      snapshot.items,
      results,
      rates,
      closed,
    ).sort((a, b) => priority(a) - priority(b) || compareNames(a.name, b.name));
  }, [data, snapshot, rates, closed]);
  const gaps =
    data?.days
      .filter((d) => d.rows.length === 0)
      .map((d) => d.day)
      .sort() ?? [];
  const go = (view: string) => {
    updateQuery({ view }, "replace");
    window.scrollTo({ top: 0 });
  };
  const filters = [
    { id: "all", label: "Todos", test: () => true },
    { id: "review", label: "Para revisar", test: review },
    {
      id: "ready",
      label: "Comparados",
      test: (r: ConsumptionRow) => r.diff !== null,
    },
    {
      id: "pending",
      label: "Pendientes",
      test: (r: ConsumptionRow) => r.diff === null,
    },
  ];
  const visible = rows
    .filter(filters.find((f) => f.id === filter)!.test)
    .filter((r) => nameOrderKey(r.name).includes(nameOrderKey(search.trim())));
  const params = new URLSearchParams(range);
  const rangeFrom = params.get("from"),
    rangeTo = params.get("to");
  return (
    <section
      aria-label="Control de consumo"
      className="min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Consumo real y teórico</h2>
          <p className="text-muted">
            {rangeFrom && rangeTo
              ? displayDate(rangeFrom) + " al " + displayDate(rangeTo)
              : "Últimos dos cortes de cada insumo"}
            {data &&
              " · " +
                (data.latestReport
                  ? "Fudo hasta el " + displayDate(data.latestReport)
                  : "Sin informe de Productos")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => go("invoices")}>
            Facturas y gastos
          </Button>
          <Button variant="outline" onClick={() => go("fudo")}>
            Actualizar Fudo
          </Button>
          <Button
            variant="outline"
            aria-label="Actualizar consumo"
            disabled={loading}
            onClick={() => reload()}
          >
            <RefreshCw size={16} aria-hidden />
            <span className="hidden sm:inline">Actualizar</span>
          </Button>
        </div>
      </div>
      <p className="max-w-[90ch] text-muted">
        El consumo real se calcula con los conteos y las entradas registradas.
        El teórico usa las ventas de Fudo de esos días y las fichas vigentes con
        sus opciones predeterminadas. Abrí un insumo para ver la cuenta.
      </p>
      <div className="flex flex-wrap items-start justify-between gap-x-3 border-y border-line">
        <details className="min-w-0">
          <summary className="cursor-pointer py-3 font-semibold text-blue">
            Elegir período
          </summary>
          <form
            className="flex flex-wrap items-end gap-3 pb-3"
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              reload("&from=" + fields.get("from") + "&to=" + fields.get("to"));
            }}
          >
            <label className="grid gap-1">
              Desde
              <Input
                type="date"
                name="from"
                defaultValue={rangeFrom ?? ""}
                max={data?.today}
                required
              />
            </label>
            <label className="grid gap-1">
              Hasta
              <Input
                type="date"
                name="to"
                defaultValue={rangeTo ?? ""}
                max={data?.today}
                required
              />
            </label>
            <Button type="submit" disabled={loading}>
              Comparar período
            </Button>
          </form>
          <p className="pb-3 text-muted">
            Hasta 366 días. Se usan la apertura del primer día y el cierre del
            último, o los cortes equivalentes.
          </p>
        </details>
        {range && (
          <Button variant="ghost" onClick={() => reload("")}>
            Últimos cortes
          </Button>
        )}
        <Link
          className="py-3 font-semibold text-blue hover:underline"
          href="/operations/inventory-control"
        >
          Ir a conteos de stock
        </Link>
      </div>
      {loading && <p role="status">Consultando conteos, compras y ventas…</p>}
      {failed && (
        <p role="alert" className="text-red-800">
          No se pudo actualizar el consumo. Revisá las fechas y volvé a
          intentar. {data && "Se mantiene la última lectura."}
        </p>
      )}
      {data && (
        <>
          {gaps.length > 0 && (
            <details className="rounded-[9px] bg-amber-50 px-3 text-amber-950">
              <summary className="cursor-pointer py-3 font-semibold">
                Fechas sin ventas en el informe ·{" "}
                {gaps.filter((day) => closed.includes(day)).length} de{" "}
                {gaps.length} confirmadas como cierre
              </summary>
              <p>
                Marcá solo las fechas en que el local estuvo cerrado. Se toman
                como cero ventas para esta consulta. Si abriste, actualizá Fudo.
              </p>
              <div className="flex flex-wrap gap-x-5">
                {gaps.map((day) => (
                  <label key={day} className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={closed.includes(day)}
                      onChange={() =>
                        setClosed((prev) =>
                          prev.includes(day)
                            ? prev.filter((d) => d !== day)
                            : [...prev, day],
                        )
                      }
                    />
                    Cerrado el {displayDate(day)}
                  </label>
                ))}
              </div>
            </details>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filtrar por estado"
              className="flex flex-wrap gap-1"
            >
              {filters.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className="min-h-11 cursor-pointer rounded-[9px] px-3 font-semibold hover:bg-surface aria-pressed:bg-secondary aria-pressed:text-blue"
                >
                  {f.label} · {rows.filter(f.test).length}
                </button>
              ))}
            </div>
            <Input
              className="h-11 sm:max-w-64"
              type="search"
              aria-label="Buscar insumo en consumo"
              placeholder="Buscar insumo…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {rows.length > 0 && rows.every((r) => !r.first || !r.last) && (
            <p className="border-l-4 border-amber-500 bg-amber-50 p-3 text-amber-950">
              Todavía no hay dos conteos totales comparables. La primera
              cantidad queda como referencia. Un conteo pendiente se muestra con
              un guion.
            </p>
          )}
          {rows.some((r) => r.used !== null) &&
            rows.every((r) => !Number(r.bought)) && (
              <p className="border-l-4 border-amber-500 bg-amber-50 p-3 text-amber-950">
                No hay compras registradas entre estos conteos. Verificá las
                entregas antes de interpretar los desvíos.
              </p>
            )}
          <div className="max-h-[68dvh] overflow-auto rounded-[9px] border border-line">
            <table
              aria-label="Consumo por insumo"
              className="w-full text-right tabular-nums"
            >
              <thead className="sticky top-0 z-20 bg-brand text-white">
                <tr>
                  {[
                    "Insumo y período",
                    "Real",
                    "Teórico",
                    "Desvío",
                    "Desvío %",
                    "Desvío $",
                    "Estado",
                  ].map((c, i) => (
                    <th
                      key={c}
                      scope="col"
                      className={
                        "px-3 py-3 whitespace-nowrap " +
                        (i === 0
                          ? "sticky left-0 bg-brand text-left"
                          : i > 2
                            ? "hidden md:table-cell"
                            : "")
                      }
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const [label, tone] = status[r.level];
                  const expanded = open === r.id;
                  return (
                    <Fragment key={r.id}>
                      <tr className="group border-b border-line hover:bg-surface">
                        <th
                          scope="row"
                          className="sticky left-0 z-10 min-w-32 bg-white text-left group-hover:bg-surface md:w-72 md:min-w-52"
                        >
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-label={"Ver cálculo de " + r.name}
                            className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-blue"
                            onClick={() => setOpen(expanded ? "" : r.id)}
                          >
                            <ChevronDown
                              size={16}
                              className={
                                "shrink-0 " + (expanded ? "rotate-180" : "")
                              }
                              aria-hidden
                            />
                            <span>
                              {r.name}
                              <span className="mt-0.5 block text-xs font-normal text-muted">
                                {period(r)}
                              </span>
                              {r.first !== null && !r.closing && (
                                <span className="block text-xs text-brand">
                                  Inicio · {qty(r.first, r.unit)}
                                </span>
                              )}
                              <span
                                className={"block text-xs md:hidden " + tone}
                              >
                                {r.problem || label}
                                {r.diff !== null && (
                                  <span className="block">
                                    {qty(r.diff, r.unit, true)}
                                    {r.pct !== null
                                      ? " · " + qty(r.pct, "%", true)
                                      : ""}
                                    {r.delta !== null
                                      ? " · " + money(r.delta)
                                      : ""}
                                  </span>
                                )}
                              </span>
                            </span>
                          </button>
                        </th>
                        <td className="px-1.5 py-2 font-semibold md:px-3 md:whitespace-nowrap">
                          {qty(r.used, r.unit)}
                        </td>
                        <td className="px-1.5 py-2 md:px-3 md:whitespace-nowrap">
                          {qty(r.expected, r.unit)}
                          {r.partial && r.expected !== null && (
                            <span className="block text-xs text-amber-900">
                              Parcial
                            </span>
                          )}
                        </td>
                        <td
                          className={
                            "hidden px-3 py-2 font-bold whitespace-nowrap md:table-cell " +
                            tone
                          }
                        >
                          {qty(r.diff, r.unit, true)}
                        </td>
                        <td className="hidden px-3 py-2 whitespace-nowrap md:table-cell">
                          {qty(r.pct, "%", true)}
                        </td>
                        <td className="hidden px-3 py-2 whitespace-nowrap md:table-cell">
                          {r.delta === null
                            ? "—"
                            : (Number(r.delta) > 0 ? "+" : "") + money(r.delta)}
                        </td>
                        <td
                          className={
                            "hidden px-3 py-2 font-semibold md:table-cell " +
                            (r.problem.startsWith("Revisar")
                              ? "text-red-800"
                              : tone)
                          }
                        >
                          {r.problem || label}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="border-b border-line text-left">
                          <td colSpan={7} className="p-0">
                            <div className="sticky left-0 max-w-full md:w-[calc(100vw-5rem)] lg:w-auto">
                              <Detail row={r} />
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {!visible.length && (
              <p className="p-4 text-muted">
                No hay insumos para mostrar con estos filtros.
              </p>
            )}
          </div>
          <p className="text-muted">
            Se comparan conteos totales de la sucursal del último año. Las
            compras sin cargar pueden alterar el resultado. Los importes de
            distintos períodos, preparaciones e ingredientes se muestran por
            separado.
          </p>
        </>
      )}
    </section>
  );
}
