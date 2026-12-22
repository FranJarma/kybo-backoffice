"use client";

import { useEffect, useMemo, useState } from "react";
import { money, quantity } from "@/lib/number-format";
import { Button } from "@/components/ui/button";
import { matchProducts } from "@/modules/fudo/report";
import { projectMonth, type SalesWeek } from "@/modules/fudo/break-even";
import type { RecipeResult } from "@/modules/pricing/comparison";
import { readAmount } from "@/modules/pricing/shipments";
import { CostField, Stat } from "./costing-fields";

type Props = {
  active: boolean;
  branchId: string;
  budget: string | null;
  results: RecipeResult[];
  scenario: string;
};
const date = (s: string) => s.split("-").reverse().join("/");
const panel =
  "min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4";

export function MonthlyProjection({
  active,
  branchId,
  budget,
  results,
  scenario,
}: Props) {
  const [week, setWeek] = useState<SalesWeek | null>();
  const [failed, setFailed] = useState(false);
  const [ticket, setTicket] = useState<string>(),
    [visits, setVisits] = useState<string>(),
    [days, setDays] = useState("30");
  useEffect(() => {
    if (!active || week !== undefined || failed) return;
    const controller = new AbortController();
    fetch("/api/finance/fudo?projection=week", {
      headers: { "X-Kybo-Branch-Id": branchId },
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json() as Promise<SalesWeek | null>;
      })
      .then((data) => {
        if (!controller.signal.aborted) setWeek(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [active, branchId, week, failed]);
  const groups = useMemo(
    () =>
      week
        ? matchProducts(
            week.groups,
            results.map((r) => r.product),
            week.links,
          )
        : [],
    [week, results],
  );
  if (!active) return null;
  if (failed)
    return (
      <div className={panel}>
        <p>No pudimos consultar el último informe de Fudo.</p>
        <Button variant="outline" onClick={() => setFailed(false)}>
          Volver a intentar
        </Button>
      </div>
    );
  if (week === undefined)
    return (
      <p className="text-sm text-muted" role="status">
        Leyendo los últimos siete días de Fudo…
      </p>
    );
  if (!week)
    return (
      <p className={panel}>
        Para proyectar el mes, guardá un informe de Productos en Ventas de Fudo.
        Con el de Ventas del mismo período también se completa el ticket
        promedio.
      </p>
    );
  const currentTicket = ticket ?? week.ticket?.replace(".", ",") ?? "";
  const daily =
    visits ??
    (week.tickets ? String(Math.round(week.tickets / week.days)) : "");
  const parsed = readAmount(currentTicket, 2, true);
  const valid =
    /^[1-9]\d{0,5}$/.test(daily) &&
    /^[1-9]\d?$/.test(days) &&
    Number(days) <= 31 &&
    !!parsed;
  const model = valid
    ? projectMonth(
        groups,
        results.map(({ product, advice }) => ({
          id: product.id,
          price: advice.price,
          netPrice: advice.netPrice,
          contribution: advice.contribution,
        })),
        budget,
        parsed,
        Number(daily),
        Number(days),
      )
    : null;
  const covered = new Set(
    results
      .filter((r) => r.advice.contribution !== null && r.advice.price !== null)
      .map((r) => r.product.id),
  );
  const missing = groups.filter((g) => !covered.has(g.id));
  return (
    <section aria-label="Rentabilidad del negocio" className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">Resultado mensual del negocio</h2>
          <p className="text-sm text-muted">
            Fudo del {date(week.from)} al {date(week.to)} ·{" "}
            {quantity(String(week.units))} productos
            {week.tickets
              ? " en " + quantity(String(week.tickets)) + " tickets"
              : ""}{" "}
            · {week.days} días con ventas
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setTicket(undefined);
            setVisits(undefined);
            setDays("30");
          }}
        >
          Restablecer simulación
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <CostField
            label="Ticket promedio ($)"
            value={currentTicket}
            onChange={setTicket}
            placeholder="Importe por venta"
          />
        </div>
        <CostField
          label="Tickets por día"
          value={daily}
          integer
          onChange={setVisits}
        />
        <CostField
          label="Días abiertos al mes"
          value={days}
          integer
          onChange={setDays}
        />
      </div>
      {!week.tickets && (
        <p className="text-sm text-amber-900">
          Falta un informe de Ventas para los mismos días. Ingresá el ticket y
          la cantidad de ventas por día.
        </p>
      )}
      {!valid ? (
        <p className="text-sm text-amber-900">
          Ingresá un ticket positivo, una cantidad entera de ventas por día y
          entre 1 y 31 días.
        </p>
      ) : !model ? (
        <p className="text-sm text-amber-900">
          Completá los gastos fijos, IIBB y la comisión. Se necesita al menos un
          producto de Fudo con precio y costo completos en este canal.
        </p>
      ) : (
        <>
          <div className="grid items-stretch gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <div
              className="flex flex-col justify-center rounded-[9px] bg-brand p-4 text-white"
              role="status"
            >
              <p className="text-sm font-semibold">
                {Number(model.profit) < 0
                  ? "Pérdida estimada"
                  : Number(model.profit) > 0
                    ? "Ganancia estimada"
                    : "Resultado en equilibrio"}
              </p>
              <p className="my-1 break-words text-2xl font-bold tabular-nums">
                {money(model.profit)}
              </p>
              <p className="text-sm">
                Margen sobre ventas sin IVA · {quantity(model.margin)} %
              </p>
            </div>
            <dl className="divide-y divide-line text-sm">
              {[
                ["Facturación con IVA", model.gross],
                ["Aporte total antes de fijos", model.totalContribution],
                ["Gastos fijos del mes", budget],
                ["Aporte medio por producto", model.average],
              ].map(([label, value]) => (
                <div
                  className="flex flex-wrap justify-between gap-x-2 py-1.5"
                  key={label}
                >
                  <dt>{label}</dt>
                  <dd className="font-semibold tabular-nums">{money(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="space-y-2 border-t border-line pt-3">
            <h3 className="font-bold">Punto de equilibrio</h3>
            {model.revenue === null ? (
              <p className="text-sm text-red-700">
                El aporte promedio es cero o negativo. Revisá precios y costos
                antes de proyectar más ventas.
              </p>
            ) : (
              <>
                <dl className="grid gap-2 sm:grid-cols-3">
                  <Stat
                    label="Facturación mínima mensual"
                    value={model.revenue}
                  />
                  <Stat
                    label="Ticket mínimo con estas ventas"
                    value={model.minimumTicket}
                  />
                  <div className="rounded-[9px] bg-slate-50 p-3 text-brand">
                    <dt className="text-xs text-muted">
                      Con el ticket simulado
                    </dt>
                    <dd className="mt-1 text-lg font-bold tabular-nums">
                      {quantity(model.dailyTickets!)} tickets/día
                    </dd>
                  </div>
                </dl>
                <p className="text-sm">
                  Para cubrir los gastos necesitás{" "}
                  {quantity(model.monthlyTickets!)} tickets al mes. Con la
                  mezcla de productos a precios actuales, el equilibrio equivale
                  a {quantity(model.monthlyUnits!)} productos al mes (
                  {quantity(model.dailyUnits!)} por día).
                </p>
              </>
            )}
          </div>
          <div className="space-y-1 text-xs leading-relaxed text-muted">
            <p>
              {scenario} · Calculado con {quantity(String(model.units))} de{" "}
              {quantity(String(week.units))} unidades a precios y costos
              actuales, incluidos los provisorios. Cada combo cuenta una vez.
            </p>
            {missing.length > 0 && (
              <p className="text-amber-900">
                Fuera del cálculo por falta de datos o vínculo en este canal ·{" "}
                {missing.map((g) => g.name + " (" + g.units + ")").join(", ")}.
              </p>
            )}
            <p>
              El ticket y las ventas diarias parten de caja cuando hay datos.
              Cambiarlos simula más o menos consumo con la misma proporción de
              productos. Los gastos fijos se descuentan una sola vez. Estos tres
              campos son de prueba.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
