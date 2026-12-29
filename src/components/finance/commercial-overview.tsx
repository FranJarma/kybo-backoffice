import type { ReactNode } from "react";
import { money, quantity } from "@/lib/number-format";
import type { SalesPeriod } from "@/modules/fudo/period";
import type { fixedExpenses } from "@/modules/fudo/period-result";
import type {
  commercialTotals,
  RecipeResult,
} from "@/modules/pricing/comparison";

type Summary = ReturnType<typeof commercialTotals>;
type Products = { results: RecipeResult[]; open?: (id: string) => void };

export function ContributionLeaders({
  top,
  results,
  open,
  period,
  assumptions,
}: Products & {
  top: Summary["top"];
  period?: string;
  assumptions?: ReactNode;
}) {
  return (
    <section
      aria-label="Productos con mayor aporte estimado"
      className="min-w-0"
    >
      <h3 className="font-bold">Productos con mayor aporte estimado</h3>
      {period && (
        <p className="mt-1 text-sm text-muted">
          Unidades del {period} a precios y costos actuales · {assumptions}
        </p>
      )}
      <ol className="mt-1 divide-y divide-line text-sm">
        {top.map(({ id, total, sold }, index) => {
          const row = results.find((r) => r.product.id === id);
          if (!row) return null;
          const content = (
            <>
              <span className="text-sm font-bold text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span
                  className={
                    open
                      ? "font-semibold text-blue group-hover:underline"
                      : "font-semibold"
                  }
                >
                  {row.product.name}
                </span>
                <span className="block text-xs text-muted">
                  {quantity(String(sold))} × {money(row.advice.contribution)} de
                  aporte
                </span>
              </span>
              <strong className="tabular-nums">{money(total)}</strong>
            </>
          );
          const style =
            "group flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left";
          return (
            <li key={id}>
              {open ? (
                <button
                  type="button"
                  className={style}
                  onClick={() => open(id)}
                >
                  {content}
                </button>
              ) : (
                <div className={style}>{content}</div>
              )}
            </li>
          );
        })}
      </ol>
      {!top.length && (
        <p className="mt-2 text-sm text-muted">
          Sin ventas vinculadas con aporte positivo en este período.
        </p>
      )}
    </section>
  );
}

export function CommercialOverview({
  summary,
  period,
  fixed,
  results,
  open,
  showProfit,
}: Products & {
  showProfit: () => void;
  summary: Summary;
  period: SalesPeriod;
  fixed: ReturnType<typeof fixedExpenses>;
}) {
  const { contribution, balance, coverage, covered, top } = summary;
  const loss = balance?.startsWith("-");
  const partial = covered < period.units;
  const days = fixed.parts.reduce((n, p) => n + p.days, 0);
  return (
    <section
      aria-label="Cobertura comercial de gastos fijos"
      className="grid min-w-0 gap-5 rounded-[13px] border border-line bg-white p-4 md:grid-cols-[1.1fr_1fr] lg:gap-6 lg:p-5"
    >
      <div className="min-w-0 tabular-nums md:border-r md:border-line md:pr-4">
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <h2 className="font-bold">Cobertura estimada de fijos</h2>
          <span className="text-sm font-semibold text-muted">
            {days} de {period.calendarDays} días
          </span>
        </div>
        <p
          className={
            "mt-2 text-xl leading-tight font-extrabold sm:text-2xl " +
            (balance === null
              ? "text-muted"
              : loss
                ? "text-red-800"
                : "text-emerald-800")
          }
        >
          {balance === null
            ? contribution === null
              ? "Aporte pendiente"
              : "Faltan los gastos fijos"
            : loss
              ? "Faltan " + money(balance.slice(1)) + " de aporte"
              : Number(balance) === 0
                ? "Gastos fijos cubiertos"
                : "Excedente de " + money(balance)}
        </p>
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
          <span>
            Aporte <strong>{money(contribution)}</strong> · Fijos{" "}
            <strong>{money(fixed.amount)}</strong>
          </span>
          {coverage !== null && (
            <strong>{quantity(coverage)} % cubierto</strong>
          )}
        </div>
        {coverage !== null && (
          <div
            aria-hidden="true"
            className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-200"
          >
            <div
              className={"h-full " + (loss ? "bg-blue" : "bg-emerald-700")}
              style={{ width: Math.min(Number(coverage), 100) + "%" }}
            />
          </div>
        )}
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Cantidades de Fudo a precios y costos actuales.{" "}
          <button
            type="button"
            className="text-left font-semibold text-blue hover:underline"
            onClick={showProfit}
          >
            Ver resultado con los importes vendidos
          </button>
        </p>
        {(partial || days < period.calendarDays) && (
          <p className="mt-1 text-sm text-amber-900">
            <strong>Cálculo parcial.</strong>{" "}
            {partial && (
              <>
                {quantity(String(covered))} de {quantity(String(period.units))}{" "}
                unidades con aporte calculable en este canal.{" "}
              </>
            )}
            {days < period.calendarDays &&
              "Se consideran solo los días con productos."}
          </p>
        )}
      </div>
      <ContributionLeaders top={top} results={results} open={open} />
    </section>
  );
}
