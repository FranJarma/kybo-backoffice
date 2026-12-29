"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { money, quantity } from "@/lib/number-format";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useUrlQuery } from "@/components/ui/use-query-state";
import {
  analyzeRecipe,
  type CostSnapshot,
} from "@/modules/pricing/recipe-analysis";
import { scenarioTaxes, type TaxDraft } from "@/modules/pricing/comparison";
import { WeeklyPurchases } from "./purchase-simulator";
import { percentInput } from "@/modules/pricing/recommend";
import {
  importLabels,
  readAmount,
  type CostSettings,
  type quoteShipments,
} from "@/modules/pricing/shipments";
import type { SaleChannel } from "@/modules/sales/types";
import { FudoReports } from "./fudo-reports";
import { InventoryAudit } from "./inventory-audit";
import { MonthlyProjection } from "./monthly-projection";
import { CostPortions } from "./costing-portions";
import { emptyPortions, simulatePortions } from "@/modules/pricing/portions";
import { CostField, Stat } from "./costing-fields";

const channels = {
  counter: "Mostrador",
  pedidosya: "PedidosYa",
  ubereats: "Uber Eats",
};
const statuses = {
  positive: "Aporte positivo",
  zero: "Cubre los costos variables",
  negative: "Pierde por venta",
  pending: "Faltan datos",
};
const tone = {
  positive: "text-brand",
  zero: "text-amber-800",
  negative: "text-red-700",
  pending: "text-muted",
};
function status(value: string | null) {
  return value === null
    ? "pending"
    : Number(value) > 0
      ? "positive"
      : Number(value) < 0
        ? "negative"
        : "zero";
}
const source: Record<string, string> = {
  quote: "Reposición",
  inventory: "Inventario",
  reference: "Referencia",
  preparation: "Preparación",
  missing: "Pendiente",
  untracked: "Referencia",
};
const field = "form-control min-w-0 w-full";
const panel = "rounded-[13px] border border-line bg-white p-4";
type Props = {
  active: boolean;
  settingsOpen: boolean;
  fudo: boolean;
  compare: boolean;
  weekly: boolean;
  snapshot: CostSnapshot;
  settings: CostSettings;
  change: (patch: Partial<CostSettings>) => void;
  quote: ReturnType<typeof quoteShipments>;
};
function local(value: string | null | undefined) {
  return value?.replace(".", ",") ?? "";
}
export function CostRecipes({
  snapshot,
  settings,
  change,
  quote,
  active,
  settingsOpen,
  fudo,
  compare,
  weekly,
}: Props) {
  const { query, updateQuery } = useUrlQuery();
  const products = active && !settingsOpen && !fudo && !compare && !weekly;
  const priceView = products && query.get("pricing") === "simulation";
  const detail = products && !!query.get("product");
  const [channel, setChannel] = useState<SaleChannel>("counter");
  const [method, setMethod] = useState(
    snapshot.methods.find((m) => m.percent === "0.00")?.id ??
      snapshot.methods[0]?.id ??
      "",
  );
  const [filter, setFilter] = useState("all"),
    [search, setSearch] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [portions, setPortions] = useState(emptyPortions);
  const simulation = useMemo(
    () => simulatePortions(snapshot, quote.overrides, portions),
    [snapshot, quote.overrides, portions],
  );
  const [taxDraft, setTaxDraft] = useState<TaxDraft>({});
  const saved = snapshot.overhead;
  const [weekRevision, setWeekRevision] = useState(0);
  const [perListing, setPerListing] = useState(true);
  const [temporary, setTemporary] = useState<
    Partial<{ budget: string; units: string; iibb: string }>
  >({});
  const estimate = settings.estimate ?? { budget: "", units: "", iibb: "" };
  const budget =
    saved.budgetTotal === null
      ? estimate.budget
      : (temporary.budget ?? local(saved.budgetTotal));
  const expected =
    saved.expectedUnits === null
      ? estimate.units
      : (temporary.units ?? String(saved.expectedUnits));
  const iibb =
    saved.iibbRate == null
      ? estimate.iibb
      : (temporary.iibb ?? local(saved.iibbRate));
  function revise(key: keyof typeof estimate, value: string) {
    const actual = {
      budget: saved.budgetTotal,
      units: saved.expectedUnits,
      iibb: saved.iibbRate,
    };
    if (actual[key] == null)
      change({ estimate: { ...estimate, [key]: value } });
    else setTemporary((prev) => ({ ...prev, [key]: value }));
  }
  const useTaxDraft = !fudo && !weekly;
  const taxEdited = useTaxDraft && Object.keys(taxDraft).length > 0;
  const tax = useMemo(
    () => scenarioTaxes(simulation.products, iibb, useTaxDraft ? taxDraft : {}),
    [simulation.products, iibb, useTaxDraft, taxDraft],
  );
  const blocked = quote.errors.length > 0 || !!simulation.error || !!tax.error;
  const taxText =
    (tax.vatText ? "IVA " + tax.vatText + " %" : "IVA por producto") +
    (tax.iibbRate !== null
      ? " · IIBB " + quantity(tax.iibbRate) + " %"
      : " · IIBB pendiente");
  const resetTaxes = () => setTaxDraft({});
  const taxFields = (
    <div className="space-y-2">
      <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
        <CostField
          label="IVA simulado (%)"
          value={tax.vatText}
          placeholder="Por producto"
          onChange={(vat) => setTaxDraft((prev) => ({ ...prev, vat }))}
        />
        <CostField
          label="IIBB simulado (%)"
          value={tax.iibbText}
          placeholder="Ej. 4"
          onChange={(value) =>
            setTaxDraft((prev) => ({ ...prev, iibb: value }))
          }
        />
        <div className="col-span-2 flex flex-wrap items-center gap-2 md:col-span-1">
          <Button
            type="button"
            variant="outline"
            onClick={() => setTaxDraft({ vat: "0", iibb: "0" })}
          >
            Probar sin impuestos
          </Button>
          {taxEdited && (
            <Button type="button" variant="ghost" onClick={resetTaxes}>
              Restaurar tasas
            </Button>
          )}
        </div>
      </div>
      {tax.error && (
        <p role="alert" className="text-sm font-medium text-red-800">
          {tax.error}
        </p>
      )}
      <p className="text-sm text-muted">
        {taxEdited && (
          <strong className="text-amber-900">Simulación temporal. </strong>
        )}
        El IVA se separa del precio final y el IIBB se calcula sobre la venta
        sin IVA. Estas tasas solo afectan el análisis y su Excel. No se guardan
        ni determinan impuestos a pagar.
      </p>
    </div>
  );
  const scenario =
    channels[channel] +
    (channel === "counter"
      ? " · " +
        (snapshot.methods.find((m) => m.id === method)?.name ??
          "Sin medio de pago")
      : "") +
    (taxEdited ? " · Simulación · " + taxText : "");
  const fee =
    channel === "counter"
      ? (snapshot.methods.find((m) => m.id === method)?.percent ?? null)
      : percentInput(settings[channel]);
  const data = useMemo(
    () => ({
      ...snapshot,
      products: tax.products,
      perListing,
      overhead: {
        month: saved.month,
        budgetTotal: readAmount(budget),
        expectedUnits: /^[1-9]\d{0,8}$/.test(expected)
          ? Number(expected)
          : null,
        iibbRate: tax.iibbRate,
      },
    }),
    [budget, expected, tax, saved.month, snapshot, perListing],
  );
  const results = useMemo(
    () =>
      data.products
        .filter(
          (p) =>
            weekly || p.channels.some((c) => c.id === channel && c.enabled),
        )
        .map((p) => {
          const selections = p.recipe?.groups.flatMap((group) =>
            group.options
              .filter((o) => o.enabled)
              .map((o) => ({
                recipeModifierOptionId: o.id,
                count: counts[o.id] ?? o.defaultCount,
              })),
          );
          return analyzeRecipe(
            data,
            p,
            channel,
            fee,
            simulation.overrides,
            settings.target,
            choices,
            selections,
            quote.unpriced,
          );
        }),
    [
      data,
      weekly,
      channel,
      fee,
      quote,
      simulation.overrides,
      settings.target,
      choices,
      counts,
    ],
  );
  const rows = results.filter(
    (r) =>
      (filter === "all" || status(r.advice.contribution) === filter) &&
      r.product.name
        .toLocaleLowerCase("es-AR")
        .includes(search.toLocaleLowerCase("es-AR")),
  );
  const selected =
    rows.find((r) => r.product.id === query.get("product")) ?? rows[0];
  const product = selected?.product,
    a = selected?.advice;
  const references = selected?.recipe.references ?? [];
  function openRecipe(id: string) {
    setFilter("all");
    setSearch("");
    updateQuery({ view: "recipes", product: id }, "replace");
    window.scrollTo({ top: 0 });
  }
  const incomplete = results.filter((r) => r.advice.cost === null);
  const unknown =
    data.overhead.budgetTotal === null ||
    data.overhead.expectedUnits === null ||
    data.overhead.iibbRate === null;
  const [expensesOpen, setExpensesOpen] = useState(unknown);
  const draft =
    saved.budgetTotal === null ||
    saved.expectedUnits === null ||
    saved.iibbRate == null ||
    Object.keys(temporary).length > 0;
  const assumptions = (
    <>
      {scenario}
      {fee !== null ? " · Comisión " + quantity(fee) + " %" : ""}
      {!taxEdited && " · " + taxText}
    </>
  );
  const controls = (
    <section className={compare ? "space-y-3" : panel + " space-y-3"}>
      <div
        className={
          "grid gap-3 sm:grid-cols-2 " +
          (!products || detail ? "lg:grid-cols-3" : "")
        }
      >
        <label className="grid gap-1 text-sm font-medium">
          Canal de venta
          <Select
            className={field}
            value={channel}
            onChange={(e) => setChannel(e.target.value as SaleChannel)}
          >
            {Object.entries(channels).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </label>
        {channel === "counter" ? (
          <label className="grid gap-1 text-sm font-medium">
            Medio de pago
            <Select
              className={field}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {snapshot.methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ·{" "}
                  {m.percent === null
                    ? "Pendiente"
                    : quantity(m.percent) + " %"}
                </option>
              ))}
            </Select>
          </label>
        ) : (
          <CostField
            label={"Comisión total de " + channels[channel] + " (%)"}
            value={settings[channel]}
            onChange={(v) => change({ [channel]: v })}
            placeholder="Incluí el cobro y la plataforma"
          />
        )}
        {(!products || detail) && (
          <CostField
            label="Margen objetivo después de fijos (%)"
            value={settings.target}
            onChange={(target) => change({ target })}
            placeholder="Ej. 20"
          />
        )}
      </div>
      {(!products || detail) && (
        <>
          <p className="text-xs text-muted">
            El objetivo se usa para simular precios después de cubrir los
            gastos. El aporte de cada producto se calcula antes de repartirlos.{" "}
            {channel !== "counter"
              ? "La comisión total reemplaza a la del medio de pago."
              : ""}
          </p>
          <details
            className="border-t border-line pt-3"
            open={expensesOpen}
            onToggle={(event) => setExpensesOpen(event.currentTarget.open)}
          >
            <summary className="cursor-pointer text-sm font-semibold">
              Gastos fijos ·{" "}
              {unknown
                ? "Completá los datos"
                : money(data.overhead.budgetTotal) +
                  " al mes · " +
                  quantity(expected) +
                  " productos · IIBB " +
                  quantity(data.overhead.iibbRate!) +
                  " %"}{" "}
              <span className="font-normal text-muted">
                {draft ? "(simulación)" : "(presupuesto del mes)"}
              </span>
            </summary>
            <div
              className={
                "mt-3 grid gap-3 " +
                (compare || settingsOpen || taxEdited
                  ? "sm:grid-cols-2"
                  : "sm:grid-cols-3")
              }
            >
              <CostField
                label="Gastos fijos del mes ($)"
                value={budget}
                onChange={(v) => revise("budget", v)}
              />
              <CostField
                label="Productos previstos al mes"
                integer
                value={expected}
                onChange={(v) =>
                  revise(
                    "units",
                    /^\d{1,3}(\.\d{3})+$/.test(v) ? v.replaceAll(".", "") : v,
                  )
                }
              />
              {!compare && !settingsOpen && !taxEdited && (
                <CostField
                  label="IIBB (%)"
                  value={iibb}
                  onChange={(v) => revise("iibb", v)}
                />
              )}
            </div>
            <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={perListing}
                onChange={(e) => setPerListing(e.target.checked)}
              />
              Contar cada combo como un producto al repartir los gastos, igual
              que en Fudo
            </label>
            <p className="mt-2 text-sm text-muted">
              Sumá alquiler, sueldos, servicios y otros fijos. Los insumos ya
              están en las recetas. La cantidad de productos sirve solo para
              repartir gastos al simular precios. Un ticket puede incluir varios
              productos.
            </p>
            <p className="mt-1 text-xs text-muted">
              Guardar costeo conserva las estimaciones de los campos sin
              presupuesto. Si ya hay presupuesto, sus cambios acá son
              temporales. Podés registrar el mes en{" "}
              <Link
                className="font-semibold text-blue underline"
                target="_blank"
                rel="noopener"
                href={"/finance/expenses?month=" + saved.month}
              >
                Gastos del negocio
              </Link>
              .
            </p>
          </details>
        </>
      )}
    </section>
  );
  const scenarios = (
    <CostPortions
      items={snapshot.items}
      results={results}
      counts={counts}
      setCounts={setCounts}
      values={portions}
      onChange={setPortions}
      error={simulation.error}
    />
  );
  return (
    <div className="space-y-4">
      {settingsOpen && (
        <>
          {controls}
          <section className={panel}>
            <h3 className="mb-3 font-semibold">Impuestos para la simulación</h3>
            {taxFields}
          </section>
          {scenarios}
        </>
      )}
      {detail && (
        <Button
          variant="outline"
          onClick={() => updateQuery({ product: null }, "replace")}
        >
          Volver a productos y precios
        </Button>
      )}
      {products && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {!detail && (
            <div
              role="group"
              aria-label="Vista de productos y precios"
              className="grid min-w-0 grid-cols-2 gap-1 rounded-xl border border-line bg-white p-1 max-sm:w-full"
            >
              {[
                ["commercial", "Rentabilidad comercial"],
                ["simulation", "Simulación de precios"],
              ].map(([id, label]) => (
                <Button
                  key={id}
                  type="button"
                  variant="ghost"
                  aria-pressed={priceView === (id === "simulation")}
                  className="min-h-11 min-w-0 px-3 text-sm leading-tight whitespace-normal text-muted aria-pressed:bg-blue-50 aria-pressed:text-blue"
                  onClick={() =>
                    updateQuery(
                      { pricing: id === "simulation" ? id : null },
                      "replace",
                    )
                  }
                >
                  {label}
                </Button>
              ))}
            </div>
          )}
          <details className="min-w-0 flex-auto open:order-last open:basis-full open:rounded-[13px] open:border open:border-line open:bg-white open:p-4">
            <summary className="cursor-pointer py-2 text-sm font-semibold text-blue">
              {detail ? (
                "Simular precios, canal y porciones"
              ) : (
                <>
                  Ajustar canal, cobro y porciones{" "}
                  <span className="block text-xs font-normal leading-relaxed text-muted">
                    {assumptions}
                  </span>
                </>
              )}
            </summary>
            <div className="mt-3 space-y-3">
              {controls}
              {scenarios}
            </div>
          </details>
          {!blocked && results.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {detail && selected && (
                <Button
                  variant="outline"
                  onClick={async () => {
                    const m = await import("@/modules/pricing/excel");
                    m.exportCosts([selected], scenario);
                  }}
                >
                  Exportar producto
                </Button>
              )}
              <Button
                variant="outline"
                onClick={async () => {
                  const m = await import("@/modules/pricing/excel");
                  m.exportCosts(results, scenario);
                }}
              >
                Excel de costos y fichas
              </Button>
            </div>
          )}
        </div>
      )}
      {detail && <p className="text-sm text-muted">{assumptions}</p>}
      {products && taxEdited && <div className={panel}>{taxFields}</div>}
      <MonthlyProjection
        counterTaxes={channel === "counter" ? taxText : undefined}
        key={weekRevision}
        active={compare || weekly || products}
        showProfit={() => {
          updateQuery(
            { view: "profitability", product: null, pricing: null },
            "replace",
          );
          window.scrollTo({ top: 0 });
        }}
        productsOnly={products}
        pricing={
          priceView
            ? {
                overhead: data.overhead,
                channel,
                fee,
                goal: percentInput(settings.target),
                perListing,
              }
            : undefined
        }
        detail={detail}
        showProducts={() =>
          updateQuery(
            { view: "recipes", product: null, pricing: null },
            "replace",
          )
        }
        taxFields={taxFields}
        vatOverride={
          useTaxDraft && taxDraft.vat !== undefined && !tax.error
            ? (percentInput(taxDraft.vat) ?? undefined)
            : undefined
        }
        taxEdited={taxEdited}
        resetTaxes={resetTaxes}
        updateFudo={() => {
          updateQuery({ view: "fudo" }, "replace");
          window.scrollTo({ top: 0 });
        }}
        weekly={
          weekly
            ? (week, groups) => (
                <WeeklyPurchases
                  branchId={snapshot.branchId}
                  week={week}
                  groups={groups}
                  results={results}
                  items={snapshot.items}
                  rates={simulation.overrides}
                  settings={settings}
                  blocked={blocked}
                />
              )
            : undefined
        }
        blocked={blocked}
        branchId={snapshot.branchId}
        budget={data.overhead.budgetTotal}
        fee={fee}
        iibb={data.overhead.iibbRate}
        audit={(period) => (
          <InventoryAudit
            key={period.from + period.to}
            selected={period}
            branchId={snapshot.branchId}
            results={results}
            items={snapshot.items}
            rates={simulation.overrides}
            blocked={blocked}
          />
        )}
        results={results}
        assumptions={assumptions}
        goal={percentInput(settings.target)}
        openRecipe={openRecipe}
      >
        <details className={panel} key="assumptions">
          <summary className="cursor-pointer text-sm font-semibold">
            Ajustar gastos fijos, canal y margen objetivo
          </summary>
          <div className="mt-3 space-y-3">
            {controls}
            {scenarios}
          </div>
        </details>
      </MonthlyProjection>
      <FudoReports
        onSaved={() => setWeekRevision((v) => v + 1)}
        active={fudo}
        controls={controls}
        scenarios={scenarios}
        overrides={simulation.overrides}
        bucketLiters={simulation.liters}
        blocked={blocked}
        snapshot={data}
        fee={fee}
        results={blocked ? [] : results}
        scenario={scenario}
        open={openRecipe}
      />
      {weekly && scenarios}
      {!products || tax.error ? null : blocked ? (
        <p className="text-sm text-muted">
          Corregí los datos indicados para volver a calcular los precios.
        </p>
      ) : !detail ? null : (
        <>
          {incomplete.length > 0 && (
            <details className={panel}>
              <summary className="cursor-pointer text-sm font-semibold text-amber-900">
                Costos pendientes en {incomplete.length} de {results.length}{" "}
                productos y combos
              </summary>
              <ul className="mt-2 divide-y divide-line text-sm">
                {incomplete.map(({ product: p, recipe, issues }) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap justify-between gap-2 py-2"
                  >
                    <button
                      className="text-left font-semibold text-blue underline"
                      onClick={() => {
                        setFilter("all");
                        setSearch("");
                        updateQuery({ product: p.id }, "replace");
                      }}
                    >
                      {p.name}
                    </button>
                    <span>
                      {[...recipe.missing, ...issues].join(" · ") ||
                        "Revisá la receta publicada."}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(275px,0.8fr)_minmax(0,1.8fr)]">
            <section className={panel + " min-w-0 space-y-3"}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold">Productos y combos</h2>
                <span className="text-sm text-muted">
                  {rows.length} de {results.length}
                </span>
              </div>
              <Input
                type="search"
                aria-label="Buscar producto"
                className="h-11"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar un producto…"
              />
              <Select
                className={field}
                aria-label="Filtrar por aporte"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">Todos los estados</option>
                {Object.entries(statuses).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label} (
                    {
                      results.filter(
                        (r) => status(r.advice.contribution) === id,
                      ).length
                    }
                    )
                  </option>
                ))}
              </Select>
              <div className="max-h-56 divide-y divide-line overflow-y-auto lg:max-h-[65dvh]">
                {rows.map(({ product: p, advice }) => (
                  <button
                    type="button"
                    key={p.id}
                    aria-pressed={p.id === product?.id}
                    className="block w-full rounded-[9px] px-2 py-3 text-left text-sm hover:bg-slate-50 aria-pressed:bg-primary-soft"
                    onClick={() => updateQuery({ product: p.id }, "replace")}
                  >
                    <span className="block font-semibold">{p.name}</span>
                    <span className="mt-1 flex flex-wrap justify-between gap-1 text-xs">
                      <span className={tone[status(advice.contribution)]}>
                        {advice.contribution === null
                          ? "Faltan datos"
                          : Number(advice.contribution) < 0
                            ? "Pérdida por venta"
                            : advice.contributionPercent === null
                              ? "Aporte por venta"
                              : `Aporte · ${quantity(advice.contributionPercent)} %`}
                      </span>
                      <span
                        className={
                          "font-semibold tabular-nums " +
                          tone[status(advice.contribution)]
                        }
                      >
                        {advice.contribution === null
                          ? "—"
                          : money(advice.contribution)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
              {!rows.length && (
                <p className="text-sm text-muted">
                  No hay productos con esos filtros.
                </p>
              )}
            </section>
            {selected && a && product && (
              <section
                className={panel + " min-w-0 space-y-4"}
                aria-label="Análisis de la receta"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-bold">{product.name}</h2>
                    <p className={"text-sm " + tone[status(a.contribution)]}>
                      {a.contributionPercent !== null
                        ? "Margen antes de gastos fijos · " +
                          quantity(a.contributionPercent) +
                          " % de la venta sin IVA"
                        : statuses[status(a.contribution)]}
                    </p>
                  </div>
                  {product.recipe && (
                    <Button size="sm" variant="outline" asChild>
                      <Link
                        href={
                          "/products/recipes?q=" +
                          encodeURIComponent(product.name)
                        }
                        target="_blank"
                        rel="noopener"
                      >
                        Ver ficha técnica
                      </Link>
                    </Button>
                  )}
                  <Button size="sm" variant="outline" asChild>
                    <Link
                      href={"/products?record=" + product.id}
                      target="_blank"
                      rel="noopener"
                    >
                      Abrir producto
                    </Link>
                  </Button>
                </div>
                {product.combo?.length || product.recipe?.groups.length ? (
                  <div>
                    <h3 className="font-bold">Opciones de la receta</h3>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {product.combo?.map((g) => (
                        <label
                          key={g.id}
                          className="grid min-w-0 gap-1 text-sm"
                        >
                          {g.name} × {g.quantity}
                          <Select
                            className={field}
                            value={choices[g.id] ?? g.options[0]?.id ?? ""}
                            onChange={(e) =>
                              setChoices({ ...choices, [g.id]: e.target.value })
                            }
                          >
                            {g.options.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </Select>
                        </label>
                      ))}
                      {product.recipe?.groups.map((g) => {
                        const active = g.options.filter((o) => o.enabled);
                        const current = active.find(
                          (o) => (counts[o.id] ?? o.defaultCount) > 0,
                        );
                        return g.max === 1 ? (
                          <label
                            key={g.id}
                            className="grid min-w-0 gap-1 text-sm"
                          >
                            {g.name}
                            <Select
                              className={field}
                              value={current?.id ?? ""}
                              onChange={(e) =>
                                setCounts({
                                  ...counts,
                                  ...Object.fromEntries(
                                    active.map((o) => [
                                      o.id,
                                      o.id === e.target.value ? 1 : 0,
                                    ]),
                                  ),
                                })
                              }
                            >
                              {(!g.min || !current) && (
                                <option value="">
                                  {g.min ? "Elegí una opción" : "Sin adicional"}
                                </option>
                              )}
                              {active.map((o) => (
                                <option value={o.id} key={o.id}>
                                  {o.name}
                                </option>
                              ))}
                            </Select>
                          </label>
                        ) : (
                          <fieldset
                            key={g.id}
                            className="col-span-full space-y-2"
                          >
                            <legend className="text-sm font-medium">
                              {g.name} · {g.min} a {g.max}
                            </legend>
                            {active.map((o) => (
                              <label
                                key={o.id}
                                className="flex items-center justify-between gap-2 text-sm"
                              >
                                {o.name}
                                <input
                                  type="number"
                                  className="form-control w-20"
                                  min={0}
                                  max={Math.min(g.max, o.maxCount)}
                                  value={counts[o.id] ?? o.defaultCount}
                                  onChange={(e) =>
                                    setCounts({
                                      ...counts,
                                      [o.id]: Number(e.target.value),
                                    })
                                  }
                                />
                              </label>
                            ))}
                          </fieldset>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                {selected.issues.map((m, i) => (
                  <p className="text-sm text-amber-900" key={i}>
                    {m}
                  </p>
                ))}
                {a.pending.length > 0 && (
                  <p className="rounded-[9px] bg-amber-50 p-3 text-sm text-amber-900">
                    Para recomendar un precio, completá {a.pending.join(" · ")}.{" "}
                    {selected.recipe.missing.length > 0 &&
                      "Revisá " + selected.recipe.missing.join(", ") + ". "}
                  </p>
                )}
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Stat label="Precio final" value={a.price} />
                  <Stat label="Costo de reposición" value={a.cost} />
                  <Stat
                    label="Aporte por venta"
                    value={a.contribution}
                    highlight
                  />
                  <Stat label="Margen $" value={a.grossMargin} />
                  <Stat label="Margen %" value={a.grossMarginPercent} percent />
                  <Stat label="Markup %" value={a.markupPercent} percent />
                </dl>
                <p className="text-sm text-muted">
                  Venta sin IVA {money(a.netPrice)} menos costo de reposición da
                  el margen bruto. Dividilo por la venta sin IVA para obtener el
                  margen % o por el costo para obtener el markup %. El aporte
                  descuenta además IIBB y comisiones.
                </p>
                <p className="text-sm text-muted">
                  {a.contribution === null
                    ? "Faltan datos para saber cuánto deja esta venta."
                    : Number(a.contribution) < 0
                      ? "La venta pierde " +
                        money(a.contribution.slice(1)) +
                        " antes de pagar gastos fijos."
                      : Number(a.contribution) === 0
                        ? "La venta solo cubre sus costos variables."
                        : "De cada venta quedan " +
                          money(a.contribution) +
                          " para pagar alquiler, sueldos y demás gastos fijos. Kybo gana cuando el aporte de todas las ventas supera esos gastos."}{" "}
                  <button
                    type="button"
                    className="font-semibold text-blue underline"
                    onClick={() => {
                      updateQuery({ view: "profitability" }, "replace");
                      window.scrollTo({ top: 0 });
                    }}
                  >
                    Ver resultado mensual
                  </button>
                </p>
                <details className="rounded-[9px] border border-line p-3 text-sm">
                  <summary className="cursor-pointer font-semibold">
                    Simular precio con gastos repartidos
                  </summary>
                  <p className="my-2 text-muted">
                    Los gastos se reparten entre los productos previstos. Es una
                    referencia para simular precios. Para saber si el local
                    gana, mirá el resultado mensual.
                  </p>
                  <dl className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <Stat label="Gastos asignados" value={a.overhead} />
                    <Stat label="Resultado con reparto" value={a.margin} />
                    <Stat
                      label="Margen después de fijos"
                      value={a.marginPercent}
                      percent
                    />
                    <Stat
                      label="Precio de referencia"
                      value={a.suggestedFinal}
                    />
                    <Stat label="Piso sin pérdida" value={a.floor} />
                    <Stat label="Costo máximo de receta" value={a.costLimit} />
                  </dl>
                  {a.status === "keep" ? (
                    <p className="text-sm font-medium text-emerald-800">
                      Mantené el precio para esta combinación. Ya alcanza el
                      margen simulado.
                    </p>
                  ) : a.status === "unreachable" ? (
                    <p className="text-sm text-red-800">
                      Con estas tasas, subir el precio no alcanza. Revisá la
                      comisión y el margen elegido.
                    </p>
                  ) : a.suggestedFinal ? (
                    <div className="space-y-1 rounded-[9px] bg-blue-50 p-3 text-sm">
                      <p>
                        Con un precio final de{" "}
                        <strong>{money(a.suggestedFinal)}</strong> quedarían{" "}
                        {money(a.projectedMargin)} por venta.{" "}
                        {a.suggestedBase !== a.suggestedFinal &&
                          "Usá " +
                            money(a.suggestedBase) +
                            " como precio base antes de los adicionales."}
                      </p>
                      {a.saving ? (
                        <p>
                          Para mantener el precio actual, necesitás ahorrar{" "}
                          {money(a.saving)} por receta.
                        </p>
                      ) : (
                        <p>
                          Los gastos y las comisiones impiden alcanzar el
                          objetivo al precio actual.
                        </p>
                      )}
                    </div>
                  ) : null}
                </details>
                {references.length > 0 && (
                  <p className="text-sm text-amber-800">
                    Estimación provisoria. Verificá los costos de{" "}
                    {references.join(", ")}.
                  </p>
                )}
                <details className="text-sm">
                  <summary className="cursor-pointer font-semibold">
                    Desglose de la venta actual
                  </summary>
                  <dl className="mt-2 divide-y divide-line">
                    {[
                      ["Venta sin IVA", a.netPrice],
                      ["IVA incluido", a.vat],
                      ["Comisión", a.commission],
                      ["IIBB", a.iibb],
                      ["Costo de reposición", a.cost],
                      ["Aporte antes de fijos", a.contribution],
                      [
                        "Costo con valores actuales de Kybo",
                        selected.recipe.base,
                      ],
                    ].map(([name, value]) => (
                      <div
                        key={name}
                        className="flex justify-between gap-3 py-2"
                      >
                        <dt>{name}</dt>
                        <dd className="tabular-nums">{money(value)}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
                <div>
                  <h3 className="font-bold">Insumos por venta</h3>
                  <p className="text-xs text-muted">
                    {selected.labels.join(" · ")}
                  </p>
                </div>
                <div className="divide-y divide-line text-sm">
                  {[...selected.recipe.lines]
                    .sort((x, y) => Number(y.cost) - Number(x.cost))
                    .map((l) => (
                      <div
                        key={l.itemId}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <div>
                          <p className="font-medium">{l.name}</p>
                          <p className="text-xs text-muted">
                            {quantity(l.quantity, l.unit)} ·{" "}
                            {quote.importSources.has(l.itemId)
                              ? importLabels[quote.importSources.get(l.itemId)!]
                              : quote.unpriced.has(l.itemId)
                                ? "Precio de compra pendiente"
                                : source[l.source]}
                          </p>
                        </div>
                        <div className="text-right tabular-nums">
                          <p className="font-semibold">{money(l.cost)}</p>
                          {l.cost && a.cost && Number(a.cost) > 0 && (
                            <p className="text-xs text-muted">
                              {quantity(
                                String((Number(l.cost) * 100) / Number(a.cost)),
                              )}{" "}
                              % del costo
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  La estimación incluye la merma y el rendimiento publicados. Si
                  necesitás subir el precio, se redondea la base hacia arriba a
                  múltiplos de $100. Revisá otras opciones y medios de pago
                  antes de cambiar la carta.
                </p>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
