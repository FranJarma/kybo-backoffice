"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { money, quantity } from "@/lib/number-format";
import { Button } from "@/components/ui/button";
import { matchProducts } from "@/modules/fudo/report";
import {
  projectMonth,
  salesByProduct,
  type SalesWeek,
} from "@/modules/fudo/break-even";
import {
  commercialTotals,
  type PriceScenario,
  type RecipeResult,
} from "@/modules/pricing/comparison";
import { CommercialOverview, ContributionLeaders } from "./commercial-overview";
import { readAmount } from "@/modules/pricing/shipments";
import { FinancialSummary, displayDate } from "./financial-summary";
import { CostComparison } from "./costing-comparison";
import { fixedExpenses, periodResult } from "@/modules/fudo/period-result";
import type { SalesPeriod } from "@/modules/fudo/period";
import { PeriodResult } from "./period-result";
import { ProfitRange, useProfitRange, useFudoData } from "./profit-period";
import { CostField } from "./costing-fields";

type Props = {
  active: boolean;
  productsOnly: boolean;
  pricing?: PriceScenario;
  detail: boolean;
  showProducts: () => void;
  showProfit: () => void;
  branchId: string;
  budget: string | null;
  fee: string | null;
  iibb: string | null;
  audit: (period: SalesPeriod) => ReactNode;
  results: RecipeResult[];
  goal: string | null;
  blocked: boolean;
  assumptions: ReactNode;
  counterTaxes?: string;
  taxFields: ReactNode;
  vatOverride?: string;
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

export function MonthlyProjection(props: Props) {
  const range = useProfitRange();
  return <PeriodAnalysis key={range.key} {...props} range={range} />;
}

function PeriodAnalysis({
  range,
  fee,
  iibb,
  audit,
  active,
  productsOnly,
  pricing,
  detail,
  showProducts,
  showProfit,
  branchId,
  budget,
  results,
  goal,
  blocked,
  assumptions,
  counterTaxes,
  taxFields,
  vatOverride,
  taxEdited,
  resetTaxes,
  updateFudo,
  weekly,
  openRecipe,
  children,
}: Props & { range: ReturnType<typeof useProfitRange> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [ticket, setTicket] = useState<string>(),
    [visits, setVisits] = useState<string>(),
    [days, setDays] = useState("30");
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [estimateMissing, setEstimateMissing] = useState(false);
  const [usePayments, setUsePayments] = useState(true);
  const [creditFeeVat, setCreditFeeVat] = useState(false);
  const selected = useFudoData<SalesPeriod>(
    branchId,
    range.key,
    active && !weekly && !pricing,
  );
  const plan = useFudoData<SalesWeek>(
    branchId,
    "projection=week",
    active && !!weekly,
  );
  const request = weekly ? plan : selected;
  const failed = request.error;
  const week = weekly ? plan.data : selected.data;
  const selector = !weekly && (
    <ProfitRange range={range} data={selected.data} />
  );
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
  const fixed =
    productsOnly && !pricing && selected.data?.units
      ? fixedExpenses(selected.data, { budget, includeEmptyDays: includeEmpty })
      : null;
  const commercial = commercialTotals(sales, fixed?.amount ?? null);
  if (productsOnly)
    return (
      <div hidden={detail || blocked} className="space-y-3">
        {!pricing && selector}
        {!pricing && !blocked && selected.data && fixed && (
          <CommercialOverview
            showProfit={showProfit}
            summary={commercial}
            period={selected.data}
            fixed={fixed}
            results={results}
            open={openRecipe}
          />
        )}
        {!pricing && !week?.units && (
          <p className="mb-3 text-sm text-muted">
            {failed
              ? failed + " Mostramos los costos actuales."
              : week === undefined
                ? "Consultando ventas de Fudo…"
                : "Cargá ventas de Fudo para comparar el aporte total."}
            {failed && (
              <Button variant="outline" onClick={request.retry}>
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
            pricing={pricing}
            period={
              !pricing && week?.units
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
        {selector}
        {failed ? (
          <div className={panel}>
            <p role="alert">{failed}</p>
            <Button variant="outline" onClick={request.retry}>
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
  const period = selected.data!;
  const payments = period.payments;
  const common =
    period.recorded &&
    !period.tickets &&
    period.productDates
      .filter((d) => d >= period.recorded!.from && d <= period.recorded!.to)
      .join() === period.salesDates.join()
      ? period.recorded
      : null;
  const eligible =
    payments?.reconciled &&
    payments.since &&
    period.tickets &&
    counterTaxes !== undefined &&
    payments.pending === "0.00";
  const feeMix =
    eligible && usePayments
      ? {
          fee: creditFeeVat ? payments.fee : payments.charge,
          gross: payments.sales,
        }
      : undefined;
  const basis = feeMix ? (
    <>
      Mostrador · Openpay según Fudo {creditFeeVat ? "sin IVA" : "con IVA"} ·{" "}
      {counterTaxes}
    </>
  ) : (
    assumptions
  );
  const paymentInfo = counterTaxes !== undefined && (
    <section className={panel} aria-label="Comisiones de Openpay">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">Openpay · Comisiones estimadas</h3>
        <button
          type="button"
          onClick={updateFudo}
          className="min-h-10 text-sm font-semibold text-blue hover:underline"
        >
          Configurar posnet y cobros
        </button>
      </div>
      {!payments || !payments.since ? (
        <p className="text-sm text-muted">
          {!payments
            ? "Subí Ventas con la hoja Medios de pago para usar los cobros de Fudo."
            : "Falta configurar el posnet."}{" "}
          Mientras tanto se usa el medio elegido en el simulador.
        </p>
      ) : (
        <div className="space-y-2 text-sm">
          <p>
            Desde el {displayDate(payments.since)} · Cobros por Openpay{" "}
            <strong>{money(payments.processed)}</strong> · Arancel{" "}
            {money(payments.fee)} + IVA {money(payments.vat)} · Descuento{" "}
            <strong>{money(payments.charge)}</strong>
          </p>
          {payments.differences.length > 0 && payments.reconciled && (
            <p className="text-amber-900">
              Hay diferencias diarias entre Ventas y Medios de pago que se
              compensan en el período.
            </p>
          )}
          {eligible ? (
            <>
              <label className="flex min-h-9 items-center gap-2">
                <input
                  type="checkbox"
                  checked={usePayments}
                  onChange={(e) => setUsePayments(e.target.checked)}
                />
                Usar estos cobros en el resultado y su proporción en la
                proyección mensual
              </label>
              {usePayments && (
                <label className="flex min-h-9 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={creditFeeVat}
                    onChange={(e) => setCreditFeeVat(e.target.checked)}
                  />
                  Descontar del costo el IVA de la comisión si corresponde
                  crédito fiscal
                </label>
              )}
            </>
          ) : (
            <p className="text-amber-900">
              {!payments.reconciled
                ? "Faltan cobros o los importes no coinciden con Ventas."
                : payments.pending !== "0.00"
                  ? "Falta identificar cómo se cobraron " +
                    money(payments.pending) +
                    "."
                  : "Productos y Ventas cubren días distintos."}{" "}
              Para el cálculo se conserva el medio del simulador.
            </p>
          )}
          {common && payments.reconciled && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-10 whitespace-normal"
              onClick={() => range.apply("custom", common.from, common.to)}
            >
              Ver período común del {displayDate(common.from)} al{" "}
              {displayDate(common.to)}
            </Button>
          )}
          {feeMix && (
            <p className="text-[13px] text-muted">
              El gasto estimado de {money(feeMix.fee)} reemplaza la comisión del
              simulador en estos dos resultados. Revisá los aranceles y los
              cobros QR con tu liquidación.
            </p>
          )}
        </div>
      )}
    </section>
  );
  const result = periodResult(
    period,
    groups,
    results.map((r) => ({
      id: r.product.id,
      cost: r.advice.cost,
      vatRate: r.product.vatRate,
    })),
    {
      fee: blocked ? null : fee,
      paymentFee: feeMix?.fee,
      iibb,
      budget,
      includeEmptyDays: includeEmpty,
      estimateMissing,
      vatOverride,
    },
  );
  const resultProps = {
    period,
    result,
    assumptions: basis,
    includeEmpty,
    estimateMissing,
    onEmpty: setIncludeEmpty,
    onEstimate: setEstimateMissing,
    updateFudo,
  };
  if (!period.units)
    return (
      <>
        {selector}
        <PeriodResult {...resultProps} />
        {paymentInfo}
        {period.trend.length > 1 && (
          <div className={panel}>
            <SalesTrend days={period.trend} />
          </div>
        )}
        <div className={panel}>{taxFields}</div>
        {children}
      </>
    );
  const currentTicket = ticket ?? week.ticket?.replace(".", ",") ?? "";
  const defaultVisits = week.tickets
    ? quantity(String(week.tickets / week.days))
    : "";
  const daily = visits ?? defaultVisits;
  const pace =
    daily === defaultVisits && period.tickets && period.recorded
      ? {
          tickets: period.tickets,
          days: period.days,
          gross: ticket === undefined ? period.recorded.gross : undefined,
        }
      : undefined;
  const parsed = readAmount(currentTicket, 2, true);
  const valid =
    (pace || /^[1-9]\d{0,5}$/.test(daily)) &&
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
          pace ? Math.round(pace.tickets / pace.days) : Number(daily),
          Number(days),
          goal,
          pace,
          feeMix,
        )
      : null;
  const simulated =
    (!!eligible && (!usePayments || creditFeeVat)) ||
    taxEdited ||
    ticket !== undefined ||
    visits !== undefined ||
    days !== "30";
  const missing = groups.filter(
    (g) => !g.history && sales.get(g.id)?.total == null,
  );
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
        assumptions={basis}
        simulated={simulated}
      />
    ) : null;
  const losses = results
    .filter((r) => Number(r.advice.contribution) < 0)
    .sort(
      (a, b) =>
        Number(sales.get(a.product.id)?.total ?? 0) -
        Number(sales.get(b.product.id)?.total ?? 0),
    );
  const unpriced = results.filter((r) => r.advice.cost === null);
  const leaderProps = {
    top: commercial.top,
    results,
    period: displayDate(week.from) + " al " + displayDate(week.to),
    assumptions,
  };
  return (
    <>
      <div
        className="space-y-4"
        role="region"
        aria-label="Rentabilidad del negocio"
      >
        {selector}
        <PeriodResult {...resultProps} />
        {paymentInfo}
        <section aria-label="Proyección mensual" className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">
              Proyección mensual
              {simulated ? " · Simulación" : " · Ritmo del período"}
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
            (missing.length > 0 ||
              losses.length > 0 ||
              unpriced.length > 0) && (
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
          {!blocked && commercial.top.length > 0 && (
            <div className="border-t border-line pt-4">
              <ContributionLeaders {...leaderProps} open={openRecipe} />
            </div>
          )}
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
                  setUsePayments(true);
                  setCreditFeeVat(false);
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
                {week.days} días con ventas. La simulación conserva la
                proporción de productos vendidos y aplica los precios actuales.
                Los cambios de esta simulación son temporales.
              </p>
            ) : (
              <p className="text-sm text-amber-900">
                No hay un informe de Ventas para los mismos días. Cargá un
                ticket promedio y las ventas diarias para simular.
              </p>
            )}
            {model && (
              <details className="text-sm text-muted">
                <summary className="cursor-pointer font-semibold text-brand">
                  Ver cantidades y costos usados
                </summary>
                <p className="mt-2">
                  Aporte medio por producto de {money(model.average)}. Cada
                  combo cuenta una vez. Los costos son de reposición y el
                  resultado es una estimación operativa.
                </p>
                {model.monthlyTickets !== null && (
                  <p>
                    El equilibrio requiere {quantity(model.monthlyTickets)}{" "}
                    tickets al mes, equivalentes a unos{" "}
                    {quantity(model.monthlyUnits!)} productos (
                    {quantity(model.dailyUnits!)} por día) con la mezcla a
                    precios actuales.
                  </p>
                )}
              </details>
            )}
            {missing.length > 0 && (
              <p className="text-xs text-amber-900">
                Sin datos suficientes en este canal ·{" "}
                {missing.map((g) => g.name + " (" + g.units + ")").join(", ")}.
                El resto de las ventas se usa para estimar el promedio.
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
                  Kybo ·{" "}
                  {simulated ? "Simulación mensual" : "Proyección mensual"}
                </h2>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => dialog.current?.close()}
                >
                  Salir de presentación
                </Button>
              </div>
              <PeriodResult {...resultProps} presentation />
              <h3 className="font-bold text-lg">Proyección mensual</h3>
              {summary}
              {commercial.top.length > 0 && (
                <div className="border-t border-line pt-4">
                  <ContributionLeaders {...leaderProps} />
                </div>
              )}
            </div>
          </dialog>
        </section>
        {period.trend.length > 1 && (
          <div className={panel}>
            <SalesTrend days={period.trend} />
          </div>
        )}
        <details className={panel}>
          <summary className="cursor-pointer font-semibold">
            Compras y consumo del período
          </summary>
          {audit(period)}
        </details>
      </div>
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
        <span className="text-muted">{days.length} días informados · Fudo</span>
      </figcaption>
      <div className="overflow-x-auto pt-14">
        <div
          className="flex gap-1 sm:gap-2"
          style={{ minWidth: days.length * 32 }}
        >
          {days.map((d, i) => {
            const value = money(d.gross);
            const label =
              displayDate(d.day) +
              " · " +
              value +
              " · " +
              d.tickets +
              " tickets";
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
      </div>
    </figure>
  );
}
