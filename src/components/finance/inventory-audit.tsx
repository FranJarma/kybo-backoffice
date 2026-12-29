"use client";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { money, quantity } from "@/lib/number-format";
import { reconcile, type Period } from "@/modules/pricing/reconciliation";
import type { SalesPeriod } from "@/modules/fudo/period";
import type { RecipeResult } from "@/modules/pricing/comparison";
import type { Ingredient } from "@/modules/pricing/shipments";
import { displayDate } from "./financial-summary";

export function InventoryAudit({
  selected,
  branchId,
  results,
  items,
  rates,
  blocked,
}: {
  selected: SalesPeriod;
  branchId: string;
  results: RecipeResult[];
  items: Ingredient[];
  rates: Map<string, string | null>;
  blocked: boolean;
}) {
  const [period, setPeriod] = useState<Period | null>(null),
    [range, setRange] = useState(
      "?from=" + selected.from + "&to=" + selected.to,
    ),
    [message, setMessage] = useState(""),
    [refresh, setRefresh] = useState(0);
  const { updateQuery } = useUrlQuery();
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/finance/invoices" + range, {
      signal: ctrl.signal,
      cache: "no-store",
      headers: { "X-Kybo-Branch-Id": branchId },
    })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok || !j.groups)
          throw new Error(j.error ?? "No se pudo cargar la auditoría.");
        if (!ctrl.signal.aborted)
          setPeriod(
            j.from === selected.from && j.to === selected.to
              ? {
                  ...j,
                  groups: selected.groups,
                  links: selected.links,
                  units: selected.units,
                  days: selected.days,
                }
              : j,
          );
      })
      .catch((e) => {
        if (!ctrl.signal.aborted)
          setMessage(
            e instanceof TypeError
              ? "No se pudo cargar la auditoría."
              : e.message,
          );
      });
    return () => ctrl.abort();
  }, [branchId, range, refresh, selected]);
  const data = useMemo(
    () =>
      period ? reconcile(period, blocked ? [] : results, items, rates) : null,
    [period, blocked, results, items, rates],
  );
  const review = () => {
    setMessage("");
    setVerified(false);
    setPeriod(null);
    setRefresh((v) => v + 1);
  };
  const visible = !!data?.counted && (!!data.receipts || verified);
  return (
    <section
      aria-label="Compras y consumo"
      className="min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Compras y consumo</h2>
          {period && (
            <p className="text-muted">
              Del {displayDate(period.from)} al {displayDate(period.to)} ·
              Importes del período, sin proyección
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              updateQuery({ view: "consumption" }, "replace");
              window.scrollTo({ top: 0 });
            }}
          >
            Control de consumo
          </Button>
          <Button
            variant="outline"
            onClick={() => updateQuery({ view: "invoices" }, "replace")}
          >
            Facturas y gastos
          </Button>
        </div>
      </div>
      {message ? (
        <div role="alert">
          {message}{" "}
          <button
            className="text-blue underline"
            onClick={() => {
              setRange("");
              review();
            }}
          >
            Volver a intentar
          </button>
        </div>
      ) : !data || !period ? (
        <p role="status">Consultando compras y conteos…</p>
      ) : (
        <>
          <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {[
              [
                "Compras reales",
                data.spent,
                data.receipts
                  ? data.valued +
                    " de " +
                    data.receipts +
                    " compras con importe y flete"
                  : "Sin compras registradas",
              ],
              [
                "Consumo teórico",
                data.estimated,
                blocked
                  ? "Revisá los costos"
                  : period.units
                    ? data.covered +
                      " de " +
                      period.units +
                      " unidades de Fudo · " +
                      data.priced +
                      " insumos valuados"
                    : "Falta el informe de Productos",
              ],
              [
                "Consumo real",
                visible && !blocked ? data.actual : null,
                blocked
                  ? "Revisá los costos"
                  : data.counted
                    ? data.measured +
                      " de " +
                      data.rows.length +
                      " insumos con conteos y costo"
                    : "Faltan conteos comparables",
              ],
              [
                "Desvío",
                visible && !blocked ? data.difference : null,
                visible && data.compared
                  ? data.compared +
                    " insumos · Real menos teórico comparable de " +
                    money(data.comparable)
                  : "Pendiente de conciliación",
              ],
            ].map(([title, value, hint]) => (
              <div className="min-w-0 rounded-lg bg-surface p-3" key={title}>
                <dt className="font-semibold">{title}</dt>
                <dd
                  className={
                    "mt-1 break-words text-lg font-bold tabular-nums " +
                    (title === "Desvío" && Number(value) > 0
                      ? "text-amber-800"
                      : "")
                  }
                >
                  {value === null ? "Pendiente" : money(value)}
                </dd>
                <dd className="mt-1 text-xs text-muted">{hint}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs leading-relaxed text-muted">
            Compras recibidas e históricas con flete, aunque estén pendientes de
            pago. El consumo teórico usa recetas y opciones del escenario a
            costo de reposición. El real usa apertura más compras menos cierre,
            valuado al mismo costo. Un desvío positivo indica mayor consumo. Los
            importes pueden ser parciales. Verificá que estén todas las compras,
            preparaciones y mermas del período.
          </p>
          {!data.receipts && data.counted > 0 && (
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              Confirmo que no hubo compras en este período para hacer la
              comparación.
            </label>
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              setRange("?from=" + d.get("from") + "&to=" + d.get("to"));
              review();
            }}
          >
            <label className="text-xs font-semibold">
              Desde
              <Input
                type="date"
                name="from"
                required
                defaultValue={period.from}
                max={period.today}
              />
            </label>
            <label className="text-xs font-semibold">
              Hasta
              <Input
                type="date"
                name="to"
                required
                defaultValue={period.to}
                max={period.today}
              />
            </label>
            <Button variant="outline" type="submit">
              Consultar período
            </Button>
            {range && (
              <button
                type="button"
                className="p-2 text-blue underline"
                onClick={() => {
                  setRange("");
                  review();
                }}
              >
                Último informe
              </button>
            )}
          </form>
          {data.skipped.length > 0 && (
            <p className="text-amber-900">
              Sin receta o vínculo suficiente · {data.skipped.join(" · ")}
            </p>
          )}
          {data.rows.length > 0 && (
            <details>
              <summary className="cursor-pointer font-bold text-blue">
                Ver consumo y diferencias por insumo
              </summary>
              <p className="my-3 text-xs text-muted">
                Para cada familia se necesitan todos los sabores contados. Se
                usa la apertura del primer día o el cierre anterior y el cierre
                del último día. Los conteos parciales quedan pendientes.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs tabular-nums">
                  <thead>
                    <tr>
                      {[
                        "Insumo",
                        "Inicio",
                        "Comprado",
                        "Cierre",
                        "Teórico",
                        "Real",
                        "Desvío",
                        "Costo teórico",
                        "Costo real",
                        "Desvío $",
                      ].map((c) => (
                        <th
                          key={c}
                          className="whitespace-nowrap px-2 py-3 first:text-left"
                        >
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.id} className="border-t border-line">
                        <th className="min-w-44 px-2 py-3 text-left">
                          {r.name} · {r.unit}
                          {r.negative && (
                            <span className="block text-amber-900">
                              Revisá ingresos faltantes
                            </span>
                          )}
                        </th>
                        {[
                          r.first,
                          r.bought,
                          r.last,
                          r.quantity,
                          visible ? r.used : null,
                          visible ? r.diff : null,
                        ].map((v, i) => (
                          <td className="px-2" key={i}>
                            {v == null ? "—" : quantity(v)}
                          </td>
                        ))}
                        <td className="whitespace-nowrap px-2">
                          {money(r.cost)}
                        </td>
                        <td className="whitespace-nowrap px-2">
                          {money(visible && !blocked ? r.amount : null)}
                        </td>
                        <td className="whitespace-nowrap px-2">
                          {money(visible && !blocked ? r.delta : null)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
