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
  productsOnly: boolean;
  detail: boolean;
  showProducts: () => void;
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
  productsOnly,
  detail,
  showProducts,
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
  if (productsOnly)
    return (
      <div hidden={detail || blocked}>
        {!week && (
          <p className="mb-3 text-sm text-muted">
            {failed
              ? "Fudo no está disponible. Mostramos los costos actuales."
              : week === undefined
                ? "Consultando ventas de Fudo…"
                : "Cargá ventas de Fudo para comparar el aporte total."}
            {failed && (
              <Button variant="outline" onClick={() => setFailed(false)}>
                Volver a intentar
              </Button>
            )}
          </p>
        )}
        {!blocked && (
          <CostComparison
            results={results}
            open={openRecipe}
            sales={sales}
            goal={goal}
            period={
              week
                ? displayDate(week.from) + " al " + displayDate(week.to)
                : null
            }
          />
        )}
      </div>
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
        {!weekly && (
          <>
            <div className={panel}>{taxFields}</div>
            {children}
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
  const losses = results
    .filter((r) => Number(r.advice.contribution) < 0)
    .sort(
      (a, b) =>
        Number(sales.get(a.product.id)?.total ?? 0) -
        Number(sales.get(b.product.id)?.total ?? 0),
    );
  const unpriced = results.filter((r) => r.advice.cost === null);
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
        {!blocked &&
          (missing.length > 0 || losses.length > 0 || unpriced.length > 0) && (
            <section
              aria-label="Para revisar"
              className="space-y-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950"
            >
              <h3 className="font-bold">Para revisar</h3>
              {losses.length > 0 && (
                <p>
                  El aporte por venta es negativo en {losses.length} de{" "}
                  {results.length} productos.{" "}
                  <button
                    type="button"
                    className="font-semibold underline"
                    onClick={() => openRecipe(losses[0].product.id)}
                  >
                    Revisar {losses[0].product.name} (
                    {money(losses[0].advice.contribution!)} por venta)
                  </button>
                </p>
              )}
              {unpriced.length > 0 && (
                <p>
                  Falta el costo en {unpriced.length} de {results.length}{" "}
                  productos.{" "}
                  <button
                    type="button"
                    className="font-semibold underline"
                    onClick={() => openRecipe(unpriced[0].product.id)}
                  >
                    Completar {unpriced[0].product.name}
                  </button>
                </p>
              )}
              {missing.length > 0 && (
                <p>
                  La proyección excluye{" "}
                  {missing.reduce((sum, g) => sum + g.units, 0)} unidades sin
                  aporte calculable.{" "}
                  <button
                    type="button"
                    className="font-semibold underline"
                    onClick={updateFudo}
                  >
                    Revisar vínculos de Fudo
                  </button>
                </p>
              )}
            </section>
          )}
        {week.trend?.length > 1 && <SalesTrend days={week.trend} />}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <Button type="button" variant="outline" onClick={showProducts}>
            Ver productos y precios
          </Button>
          <span className="text-sm text-muted">
            {week.days} días con ventas en la base de cálculo
          </span>
        </div>
        <details
          className="space-y-3 border-t border-line pt-3"
          open={!week.ticket || undefined}
        >
          <summary className="cursor-pointer py-1 text-sm font-semibold text-blue">
            Simular escenario{simulated ? " · Editado" : ""}
          </summary>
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
        </details>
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
    </>
  );
}
function SalesTrend({ days }: { days: SalesWeek["trend"] }) {
  const max = Math.max(...days.map((d) => Number(d.gross)), 1);
  return (
    <figure
      className="border-t border-line pt-3"
      aria-label="Evolución de ventas de Fudo"
    >
      <figcaption className="flex flex-wrap justify-between gap-1 text-sm">
        <strong>Ventas por día</strong>
        <span className="text-muted">
          Últimos {days.length} días informados · Fudo
        </span>
      </figcaption>
      <div className="mt-2 flex gap-1 sm:gap-2">
        {days.map((d, i) => {
          const value = money(d.gross);
          const label =
            displayDate(d.day) + " · " + value + " · " + d.tickets + " tickets";
          return (
            <div
              className="group relative flex min-w-0 flex-1 flex-col items-center"
              key={d.day}
              tabIndex={0}
              aria-label={label}
              role="img"
            >
              <div className="flex h-16 w-full max-w-16 items-end">
                <div
                  className="w-full rounded-t bg-blue/70 group-hover:bg-blue group-focus:bg-blue"
                  style={{
                    height: Math.max(0, (100 * Number(d.gross)) / max) + "%",
                  }}
                />
              </div>
              <span className="pt-1 text-xs tabular-nums text-muted">
                {d.day.slice(8)}
                <span className="hidden sm:inline">/{d.day.slice(5, 7)}</span>
              </span>
              <span
                className={
                  "pointer-events-none absolute bottom-full z-10 hidden w-36 rounded-lg bg-brand p-2 text-center text-xs text-white group-hover:block group-focus:block " +
                  (i < days.length / 2 ? "left-0" : "right-0")
                }
              >
                {label}
              </span>
            </div>
          );
        })}
      </div>
    </figure>
  );
}
