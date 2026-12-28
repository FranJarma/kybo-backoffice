"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { money, quantity } from "@/lib/number-format";
import { Button } from "@/components/ui/button";
import { matchProducts } from "@/modules/fudo/report";
import {
  projectMonth,
  salesByProduct,
  type SalesWeek,
} from "@/modules/fudo/break-even";
import type { RecipeResult } from "@/modules/pricing/comparison";
import { readAmount } from "@/modules/pricing/shipments";
import { FinancialSummary, displayDate } from "./financial-summary";
import { CostComparison } from "./costing-comparison";
import { CostField } from "./costing-fields";

type Props = {
  active: boolean;
  branchId: string;
  budget: string | null;
  results: RecipeResult[];
  goal: string | null;
  blocked: boolean;
  assumptions: ReactNode;
  taxFields: ReactNode;
  taxEdited: boolean;
  resetTaxes: () => void;
  updateFudo: () => void;
  weekly?: (
    week: SalesWeek,
    groups: ReturnType<typeof matchProducts>,
  ) => ReactNode;
  openRecipe: (id: string) => void;
  children: ReactNode;
};
const panel =
  "min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4";

export function MonthlyProjection({
  active,
  branchId,
  budget,
  results,
  goal,
  blocked,
  assumptions,
  taxFields,
  taxEdited,
  resetTaxes,
  updateFudo,
  weekly,
  openRecipe,
  children,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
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
        if (!controller.signal.aborted) setWeek(data?.groups ? data : null);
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

  const quotes = results.map(({ product, advice }) => ({
    id: product.id,
    price: advice.price,
    netPrice: advice.netPrice,
    contribution: advice.contribution,
    iibb: advice.iibb,
    commission: advice.commission,
  }));
  const sales = salesByProduct(groups, quotes);
  const refreshSales = (
    <Button type="button" variant="outline" size="sm" onClick={updateFudo}>
      Actualizar ventas de Fudo
    </Button>
  );
  const table = !blocked && (
    <CostComparison
      results={results}
      open={openRecipe}
      sales={sales}
      goal={goal}
      period={
        week ? displayDate(week.from) + " al " + displayDate(week.to) : null
      }
    />
  );
  if (!week)
    return (
      <>
        {failed ? (
          <div className={panel}>
            <p>No pudimos consultar el último informe de Fudo.</p>
            <Button variant="outline" onClick={() => setFailed(false)}>
              Volver a intentar
            </Button>
          </div>
        ) : week === undefined ? (
          <p className="text-sm text-muted" role="status">
            Consultando ventas de Fudo…
          </p>
        ) : (
          <p className={panel}>
            Para proyectar ventas y compras, guardá un informe de Productos en
            Ventas de Fudo. El informe de Ventas de los mismos días completa el
            ticket promedio.
          </p>
        )}
        {week !== undefined || failed ? refreshSales : null}
        {!weekly && (
          <>
            <div className={panel}>{taxFields}</div>
            {children}
            {table}
          </>
        )}
      </>
    );
  if (weekly) return weekly(week, groups);
  const currentTicket = ticket ?? week.ticket?.replace(".", ",") ?? "";
  const defaultVisits = week.tickets
    ? String(Math.round(week.tickets / week.days))
    : "";
  const daily = visits ?? defaultVisits;
  const parsed = readAmount(currentTicket, 2, true);
  const valid =
    /^[1-9]\d{0,5}$/.test(daily) &&
    /^[1-9]\d?$/.test(days) &&
    Number(days) <= 31 &&
    !!parsed;
  const model =
    valid && !blocked
      ? projectMonth(
          groups,
          quotes,
          budget,
          parsed,
          Number(daily),
          Number(days),
          goal,
        )
      : null;
  const simulated =
    taxEdited ||
    parsed !== week.ticket ||
    daily !== defaultVisits ||
    days !== "30";
  const missing = groups.filter((g) => sales.get(g.id)?.total == null);
  const summary =
    model && parsed && budget ? (
      <FinancialSummary
        model={model}
        week={week}
        budget={budget}
        ticket={parsed}
        daily={daily}
        days={days}
        goal={goal}
        assumptions={assumptions}
        simulated={simulated}
      />
    ) : null;
  const reported = week.recorded;
  const receipts = reported && (
    <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 border-b border-line pb-3 text-sm">
      <p className="font-semibold">
        Ventas registradas en Fudo{" "}
        <span className="font-normal text-muted">
          · {displayDate(reported.from)} al {displayDate(reported.to)}
        </span>
      </p>
      <p className="tabular-nums">
        <strong>{money(reported.gross)}</strong> ·{" "}
        {quantity(String(reported.tickets))} tickets · {money(reported.ticket)}{" "}
        por venta
      </p>
    </div>
  );
  const top = results
    .map((r) => ({
      id: r.product.id,
      name: r.product.name,
      unit: r.advice.contribution,
      volume: sales.get(r.product.id),
    }))
    .filter((r) => Number(r.volume?.total) > 0)
    .sort((a, b) => Number(b.volume?.total) - Number(a.volume?.total))
    .slice(0, 3);
  return (
    <>
      <section aria-label="Rentabilidad del negocio" className={panel}>
        {receipts}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">
            {simulated ? "Simulación mensual" : "Proyección al ritmo de Fudo"}
          </h2>
          <div className="flex flex-wrap gap-2">
            {refreshSales}
            {summary && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => dialog.current?.showModal()}
              >
                Presentar al equipo
              </Button>
            )}
          </div>
        </div>
        {summary ?? (
          <p className="text-sm text-amber-900" role="status">
            {!valid
              ? "Ingresá un ticket positivo, una cantidad entera de ventas por día y entre 1 y 31 días."
              : "Revisá los gastos fijos, las tasas y las comisiones. Hace falta al menos un producto de Fudo con precio y costo completos en este canal."}
          </p>
        )}
        <div className="space-y-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">Simular ventas del mes</h3>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!simulated}
              onClick={() => {
                setTicket(undefined);
                setVisits(undefined);
                setDays("30");
                resetTaxes();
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
          {taxFields}
          <p className="text-sm text-muted" aria-live="polite">
            {model ? (
              <>
                <strong className="text-brand">
                  Resultado estimado {money(model.profit)}
                </strong>{" "}
                · Ventas proyectadas {money(model.gross)}
              </>
            ) : (
              "Completá el escenario para calcular el resultado."
            )}
          </p>
          {week.tickets ? (
            <p className="text-sm text-muted">
              Fudo registró {quantity(String(week.tickets))} tickets en{" "}
              {week.days} días con ventas. La simulación conserva la proporción
              de productos vendidos y aplica los precios actuales. Los cambios
              de esta simulación son temporales.
            </p>
          ) : (
            <p className="text-sm text-amber-900">
              No hay un informe de Ventas para los mismos días. Cargá un ticket
              promedio y las ventas diarias para simular.
            </p>
          )}
          {model && (
            <details className="text-sm text-muted">
              <summary className="cursor-pointer font-semibold text-brand">
                Ver cantidades y costos usados
              </summary>
              <p className="mt-2">
                Aporte medio por producto de {money(model.average)}. Cada combo
                cuenta una vez. Los costos son de reposición y el resultado es
                una estimación operativa.
              </p>
              {model.monthlyTickets !== null && (
                <p>
                  El equilibrio requiere {quantity(model.monthlyTickets)}{" "}
                  tickets al mes, equivalentes a unos{" "}
                  {quantity(model.monthlyUnits!)} productos (
                  {quantity(model.dailyUnits!)} por día) con la mezcla a precios
                  actuales.
                </p>
              )}
            </details>
          )}
          {missing.length > 0 && (
            <p className="text-xs text-amber-900">
              Sin datos suficientes en este canal ·{" "}
              {missing.map((g) => g.name + " (" + g.units + ")").join(", ")}. El
              resto de las ventas se usa para estimar el promedio.
            </p>
          )}
        </div>
        <dialog
          ref={dialog}
          aria-label="Resumen para el equipo"
          className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overscroll-contain overflow-y-auto bg-white p-0 text-brand backdrop:bg-brand"
        >
          <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-8">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xl font-extrabold">
                Kybo · {simulated ? "Simulación mensual" : "Proyección mensual"}
              </h2>
              <Button
                type="button"
                variant="outline"
                onClick={() => dialog.current?.close()}
              >
                Salir de presentación
              </Button>
            </div>
            {receipts}
            {summary}
            {top.length > 0 && (
              <section className="border-t border-line pt-4">
                <h3 className="font-bold">
                  Productos con mayor aporte estimado
                </h3>
                <p className="mb-1 text-sm text-muted">
                  Cantidades vendidas del {displayDate(week.from)} al{" "}
                  {displayDate(week.to)} a precios y costos actuales.
                </p>
                {top.map(({ id, name, unit, volume }) => (
                  <p
                    key={id}
                    className="flex flex-wrap justify-between gap-x-3 border-b border-line py-2 text-sm"
                  >
                    <span>
                      {name} · {volume?.sold} × {money(unit)} de aporte
                    </span>
                    <strong>{money(volume!.total)}</strong>
                  </p>
                ))}
              </section>
            )}
          </div>
        </dialog>
      </section>
      {children}
      {table}
    </>
  );
}
