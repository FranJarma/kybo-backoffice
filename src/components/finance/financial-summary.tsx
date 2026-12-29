"use client";

import type { ReactNode } from "react";
import { money, quantity } from "@/lib/number-format";
import type { projectMonth, SalesWeek } from "@/modules/fudo/break-even";

type Forecast = NonNullable<ReturnType<typeof projectMonth>>;
type Props = {
  model: Forecast;
  week: SalesWeek;
  budget: string;
  ticket: string;
  daily: string;
  days: string;
  goal: string | null;
  assumptions: ReactNode;
  simulated: boolean;
};
export const displayDate = (iso: string) => iso.split("-").reverse().join("/");

export function FinancialSummary({
  model: m,
  week,
  budget,
  ticket,
  daily,
  days,
  goal,
  assumptions,
  simulated,
}: Props) {
  const loss = Number(m.profit) < 0,
    surplus = Number(m.profit) > 0;
  const color = loss
    ? "text-red-800"
    : surplus
      ? "text-emerald-800"
      : "text-brand";
  const covering =
    m.coverage === null ? null : Math.max(0, Math.min(100, Number(m.coverage)));
  const entries = [
    ["Ventas proyectadas", m.gross],
    ...(Number(m.vat) ? [["IVA estimado dentro del precio", m.vat]] : []),
    ...(m.breakdown
      ? [
          ["Insumos y envases estimados", m.breakdown.supplies],
          ...(Number(m.breakdown.iibb)
            ? [["IIBB estimado", m.breakdown.iibb]]
            : []),
          ["Comisiones estimadas", m.breakdown.commission],
        ]
      : [["Insumos, envases, IIBB y comisiones", m.variables]]),
    ["Aporte de las ventas", m.totalContribution],
    ["Gastos fijos", budget],
  ];
  return (
    <div className="space-y-4 tabular-nums">
      <div className="grid items-start gap-x-8 gap-y-4 lg:grid-cols-[1fr_1.05fr]">
        <div className="min-w-0">
          <h3
            className={
              "text-2xl font-extrabold leading-tight sm:text-3xl " + color
            }
          >
            {loss
              ? "Pérdida estimada"
              : surplus
                ? "Ganancia estimada"
                : "En equilibrio"}
            <span className="mt-1 block break-words">
              {money(loss ? m.profit.slice(1) : m.profit)}
            </span>
          </h3>
          <p className="mt-2 text-sm">
            Margen de {quantity(m.margin)} % sobre las ventas netas del
            escenario.
          </p>
          {covering !== null && (
            <div className="mt-4 space-y-2">
              <div className="flex flex-wrap justify-between gap-x-2 text-sm font-semibold">
                <span>Gastos fijos cubiertos</span>
                <span>{quantity(m.coverage!)} %</span>
              </div>
              <div
                className="h-3 overflow-hidden rounded-[4px] bg-slate-200"
                aria-hidden="true"
              >
                <div
                  className={
                    "h-full transition-[width] motion-reduce:transition-none " +
                    (loss ? "bg-blue" : "bg-emerald-700")
                  }
                  style={{ width: covering + "%" }}
                />
              </div>
              <p className="text-sm font-semibold">
                {loss
                  ? "Faltan " +
                    money(m.profit.slice(1)) +
                    " de aporte para cubrir los gastos fijos del mes."
                  : "El aporte proyectado cubre los gastos fijos del mes."}
              </p>
              <p className="text-sm leading-relaxed text-muted">
                Después de los costos variables y las tasas simuladas, las
                ventas dejan{" "}
                <strong>{money(m.dailyContribution)} por día</strong>. Para
                cubrir los fijos hacen falta{" "}
                <strong>{money(m.dailyFixed)}</strong> por día.
              </p>
            </div>
          )}
        </div>
        <dl className="text-sm">
          {entries.map(([label, value], i) => (
            <div
              key={label}
              className={
                "flex flex-wrap items-baseline justify-between gap-x-3 py-2 " +
                (i === entries.length - 2
                  ? "border-y border-line font-bold"
                  : i === 0
                    ? "font-semibold"
                    : "text-muted")
              }
            >
              <dt>{label}</dt>
              <dd className="ml-auto text-right">
                {i !== 0 && i !== entries.length - 2 && Number(value) > 0
                  ? "− "
                  : ""}
                {money(value)}
              </dd>
            </div>
          ))}
          <div className="flex flex-wrap justify-between gap-x-3 border-t border-line pt-2 font-bold">
            <dt>Resultado del mes</dt>
            <dd className={color}>{money(m.profit)}</dd>
          </div>
        </dl>
      </div>
      <div className="border-t border-line pt-4">
        <h3 className="font-bold">
          {loss ? "Cómo llegar al equilibrio" : "Punto de equilibrio"}
        </h3>
        {m.revenue === null ? (
          <p className="mt-2 text-sm text-red-800">
            El aporte medio es cero o negativo. Revisá los precios y los costos
            antes de aumentar el volumen de ventas.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm leading-relaxed">
              Para cubrir los gastos hace falta facturar{" "}
              <strong>{money(m.revenue)}</strong> al mes, unos{" "}
              <strong>{money(m.dailyRevenue)} por día</strong>.
              {loss && (
                <>
                  {" "}
                  Faltan <strong>{money(m.revenueGap)}</strong> en ventas. Podés
                  alcanzar el equilibrio por cualquiera de estas dos vías.
                </>
              )}
            </p>
            <div className="mt-3 grid gap-3 rounded-[9px] bg-surface px-4 py-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
              <div>
                <p className="text-sm text-muted">
                  Con {daily} tickets por día
                </p>
                <p className="mt-0.5 text-lg font-bold">
                  {money(m.minimumTicket)} por ticket
                </p>
                {loss && (
                  <p className="text-sm text-blue">
                    Subir el promedio en {money(m.ticketGap)}
                  </p>
                )}
              </div>
              <div
                className="text-sm font-semibold text-muted"
                aria-label="o bien"
              >
                o
              </div>
              <div>
                <p className="text-sm text-muted">
                  Con un ticket de {money(ticket)}
                </p>
                <p className="mt-0.5 text-lg font-bold">
                  {quantity(m.dailyTickets!)} tickets por día
                </p>
                {loss && (
                  <p className="text-sm text-blue">
                    Sumar {m.dailyGap}{" "}
                    {m.dailyGap === "1" ? "ticket diario" : "tickets diarios"}
                  </p>
                )}
              </div>
            </div>
          </>
        )}
        {goal && Number(goal) > 0 && (
          <p className="mt-3 text-sm leading-relaxed">
            {m.goalTicket === null ? (
              "Con esta mezcla de ventas el margen objetivo de " +
              quantity(goal) +
              " % requiere mejorar precios o costos."
            ) : Number(ticket) >= Number(m.goalTicket) ? (
              <>
                Con este ticket alcanzás el objetivo de{" "}
                <strong>{quantity(goal)} %</strong> de margen sobre las ventas
                netas del escenario.
              </>
            ) : (
              <>
                Para alcanzar un margen del <strong>{quantity(goal)} %</strong>{" "}
                con {daily} tickets diarios, el ticket promedio tendría que
                llegar a <strong>{money(m.goalTicket)}</strong>.
              </>
            )}
          </p>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted">
        {simulated ? "Escenario editado" : "Ritmo de Fudo"} · {daily} tickets
        por día × {money(ticket)} × {days} días. {assumptions}. Precios y costos
        actuales para {quantity(String(m.units))} de{" "}
        {quantity(String(week.units))} productos vendidos del{" "}
        {displayDate(week.from)} al {displayDate(week.to)}. Al subir el ticket
        se proyecta más consumo en la misma proporción. Incluye costos
        provisorios.
      </p>
    </div>
  );
}
