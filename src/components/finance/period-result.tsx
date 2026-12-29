import type { ReactNode } from "react";
import { money, quantity } from "@/lib/number-format";
import { cents, integer } from "@/modules/inventory/decimal";
import type { SalesPeriod } from "@/modules/fudo/period";
import type { periodResult } from "@/modules/fudo/period-result";
import { displayDate } from "./financial-summary";

export function PeriodResult({
  period,
  result,
  assumptions,
  includeEmpty,
  estimateMissing,
  onEmpty,
  onEstimate,
  updateFudo,
  presentation = false,
}: {
  period: SalesPeriod;
  result: ReturnType<typeof periodResult>;
  assumptions: ReactNode;
  includeEmpty: boolean;
  estimateMissing: boolean;
  onEmpty: (v: boolean) => void;
  onEstimate: (v: boolean) => void;
  updateFudo: () => void;
  presentation?: boolean;
}) {
  const { recorded, productDates, units, days, calendarDays } = period;
  const {
    figures: f,
    covered,
    missing,
    extrapolated,
    fixed,
    historical,
    unresolved,
  } = result;
  const partialContribution = f && missing > 0 && !extrapolated;
  const difference =
    recorded && period.tickets !== null
      ? integer(recorded.gross) - integer(period.gross)
      : null;
  const partial = days < calendarDays;
  const canInclude = period.salesDates.every((day) =>
    productDates.includes(day),
  );
  const negative = f?.profit && Number(f.profit) < 0;
  const stats = [
    ["Ventas de Fudo", recorded ? money(recorded.gross) : "Sin informe"],
    ["Tickets", recorded ? quantity(String(recorded.tickets)) : "—"],
    ["Ticket promedio", recorded ? money(recorded.ticket) : "—"],
    ["Productos vendidos", units ? quantity(String(units)) : "Sin informe"],
  ];
  const salesRange = days
    ? displayDate(productDates[0]) +
      " al " +
      displayDate(productDates[days - 1])
    : "";
  return (
    <section
      aria-label="Resultado del período"
      className="min-w-0 space-y-3 rounded-[13px] border border-line bg-white p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Resultado del período</h2>
        <span className="text-muted">
          {displayDate(period.from)} al {displayDate(period.to)}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3 border-y border-line py-3 md:grid-cols-4">
        {stats.map(([name, value]) => (
          <div key={name}>
            <dt className="text-xs text-muted">{name}</dt>
            <dd className="mt-1 break-words text-base font-bold tabular-nums sm:text-lg">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {(!units || !recorded || partial || !period.tickets) && (
        <div className="space-y-1 rounded-lg bg-amber-50 p-3 text-amber-950">
          {!units ? (
            <p>
              Falta el informe de Productos del período. El resultado queda
              pendiente.
            </p>
          ) : (
            partial && (
              <p>
                <strong>Datos parciales.</strong> Hay productos del {salesRange}{" "}
                en {days} de {calendarDays} días. Revisá los días sin datos
                antes de tomarlo como cierre.
              </p>
            )
          )}
          {!recorded ? (
            <p>Falta Ventas para conocer los tickets y el ritmo de venta.</p>
          ) : (
            units > 0 &&
            !period.tickets && (
              <p>
                Ventas cubre {period.salesDates.length} días del{" "}
                {displayDate(recorded.from)} al {displayDate(recorded.to)}. Las
                fechas difieren de Productos. No se mezclan los dos informes
                para proyectar.
              </p>
            )
          )}
          {!presentation && (
            <button
              type="button"
              className="min-h-9 font-semibold underline"
              onClick={updateFudo}
            >
              Revisar informes de Fudo
            </button>
          )}
        </div>
      )}
      {units > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-[1fr_1.2fr] sm:gap-6">
            <div className="min-w-0">
              <p className="font-semibold">
                {partialContribution
                  ? "Aporte de las ventas con costo"
                  : f?.profit == null
                    ? "Resultado pendiente"
                    : negative
                      ? "Pérdida estimada"
                      : "Resultado estimado"}
                {partial && !includeEmpty ? " · Parcial" : ""}
              </p>
              {partialContribution && f ? (
                <>
                  <p className="mt-1 text-2xl font-extrabold tabular-nums">
                    {money(f.contribution)}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    Antes de gastos fijos. Revisá las ventas pendientes para
                    calcular el resultado.
                  </p>
                </>
              ) : f?.profit != null ? (
                <>
                  <p
                    className={
                      "mt-1 text-2xl font-extrabold tabular-nums " +
                      (negative ? "text-red-800" : "text-emerald-800")
                    }
                  >
                    {negative ? (
                      <>
                        Faltan {money(f.profit.slice(1))}{" "}
                        <span className="block text-sm font-semibold">
                          de aporte para cubrir los gastos fijos del período.
                        </span>
                      </>
                    ) : (
                      money(f.profit)
                    )}
                  </p>
                  {!negative && (
                    <p className="mt-1 text-sm font-semibold">
                      El aporte cubre los gastos fijos del período.
                    </p>
                  )}
                  {f.margin !== null && (
                    <p className="mt-1">
                      Margen del {quantity(f.margin)} % sobre la venta sin IVA
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 text-amber-900">
                  {!f
                    ? "Revisá costos, tasas, comisiones y vínculos de productos."
                    : "Completá los gastos fijos para calcular el resultado."}
                </p>
              )}
              {f && extrapolated && (
                <p className="mt-1 text-xs font-semibold text-amber-900">
                  Estimación con margen promedio para las ventas sin costo.
                </p>
              )}
            </div>
            <dl className="divide-y divide-line tabular-nums">
              {[
                ["Importe de Productos", money(period.gross)],
                [
                  partialContribution
                    ? "Ventas consideradas"
                    : "Aporte tras costos e impuestos",
                  money(
                    partialContribution
                      ? result.knownGross
                      : (f?.contribution ?? null),
                  ),
                ],
                [
                  "Gastos fijos de " +
                    fixed.parts.reduce((s, m) => s + m.days, 0) +
                    " días",
                  money(fixed.amount),
                ],
              ].map(([name, value]) => (
                <div
                  key={name}
                  className="flex flex-wrap justify-between gap-x-3 py-1.5"
                >
                  <dt>{name}</dt>
                  <dd className="font-bold">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          {unresolved.length > 0 && (
            <details className="rounded-lg bg-amber-50 px-3 text-amber-950">
              <summary className="cursor-pointer py-3 font-semibold">
                {quantity(String(missing))}{" "}
                {missing === 1 ? "unidad por revisar" : "unidades por revisar"}{" "}
                ·{" "}
                {money(
                  cents(integer(period.gross) - integer(result.knownGross)),
                )}
              </summary>
              <ul className="divide-y divide-amber-200 pb-2">
                {unresolved.map((row, i) => (
                  <li
                    className="flex flex-wrap justify-between gap-x-3 py-2"
                    key={i}
                  >
                    <span className="break-words">
                      {row.name} × {row.units} · {row.reason}
                    </span>
                    <strong className="tabular-nums">
                      {money(cents(BigInt(row.amount)))}
                    </strong>
                  </li>
                ))}
              </ul>
              {!presentation && (
                <button
                  type="button"
                  onClick={updateFudo}
                  className="min-h-11 font-semibold underline"
                >
                  Revisar productos en Fudo
                </button>
              )}
            </details>
          )}
          {historical.length > 0 && (
            <details className="border-t border-line">
              <summary className="cursor-pointer py-3 font-semibold text-blue">
                Costos históricos ·{" "}
                {quantity(
                  String(historical.reduce((sum, r) => sum + r.units, 0)),
                )}{" "}
                unid.
                {historical.some((r) => r.history.estimated) &&
                  " · Incluye estimaciones"}
              </summary>
              <p className="text-sm text-muted">
                Estos importes se usan en el período. La proyección mensual usa
                las recetas en venta.
              </p>
              <ul className="divide-y divide-line">
                {historical.map((row, i) => (
                  <li
                    className="flex flex-wrap items-baseline justify-between gap-x-4 py-2"
                    key={i}
                  >
                    <div className="min-w-0 break-words">
                      <span className="font-semibold">{row.name}</span>
                      {row.history.estimated && " · Estimado"}
                      {row.history.note && (
                        <p className="mt-1 text-sm text-muted">
                          {row.history.note}
                        </p>
                      )}
                    </div>
                    <span className="tabular-nums">
                      {row.units} × {money(row.history.cost)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {difference !== null && difference !== 0n && (
            <p className="text-xs text-amber-900">
              Ventas menos Productos da {money(cents(difference))}. Usamos
              Productos para calcular el aporte de cada receta. Revisá cortes y
              descuentos.
            </p>
          )}
          {missing > 0 &&
            !presentation &&
            covered > 0 &&
            Number(result.knownGross) > 0 && (
              <label className="flex min-h-11 items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={estimateMissing}
                  onChange={(e) => onEstimate(e.target.checked)}
                />
                Estimar las {quantity(String(missing))} unidades sin costo con
                el margen promedio de las ventas costeadas
              </label>
            )}
          {partial && canInclude && !presentation && (
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={includeEmpty}
                onChange={(e) => onEmpty(e.target.checked)}
              />
              Incluir gastos fijos de los {calendarDays - days} días sin
              registros por cierre del local
            </label>
          )}
          <details>
            <summary className="cursor-pointer py-1 font-semibold text-blue">
              Ver cálculo y origen de los gastos
            </summary>
            <div className="mt-2 space-y-2 text-sm text-muted">
              {f && (
                <dl className="grid grid-cols-2 gap-2 md:grid-cols-5">
                  {[
                    ["Importe considerado", f.sales],
                    ["IVA incluido", f.vat],
                    ["Insumos y envases", f.supplies],
                    ["IIBB", f.iibb],
                    ["Comisiones", f.commission],
                  ].map(([name, value]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd className="font-semibold text-brand">
                        {money(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <p>
                {assumptions}. Los gastos fijos se prorratean por días
                calendario de cada mes.{" "}
                {includeEmpty
                  ? "Se incluyen los días sin registros."
                  : "Se cuentan los días con productos informados."}
              </p>
              {fixed.parts.map((m) => (
                <p key={m.month}>
                  {m.month} ·{" "}
                  {m.source === "actual"
                    ? "Gastos del cierre"
                    : m.source === "budget"
                      ? "Presupuesto del mes"
                      : "Estimación de la configuración"}{" "}
                  · {money(m.total)} × {m.days} / {m.calendar} ={" "}
                  {money(m.amount)}
                </p>
              ))}
              {partial && (
                <p>
                  Días con productos ·{" "}
                  {productDates
                    .map((d) => d.slice(8) + "/" + d.slice(5, 7))
                    .join(", ")}
                </p>
              )}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
