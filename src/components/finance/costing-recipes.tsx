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
import { percentInput } from "@/modules/pricing/recommend";
import {
  readAmount,
  type CostSettings,
  type quoteShipments,
} from "@/modules/pricing/shipments";
import type { SaleChannel } from "@/modules/sales/types";
import { FudoReports } from "./fudo-reports";
import { CostComparison } from "./costing-comparison";
import { CostPortions } from "./costing-portions";
import { emptyPortions, simulatePortions } from "@/modules/pricing/portions";
import { CostField, Stat } from "./costing-fields";

const channels = {
  counter: "Mostrador",
  pedidosya: "PedidosYa",
  ubereats: "Uber Eats",
};
const statuses = {
  loss: "En pérdida",
  review: "Revisar precio",
  pending: "Faltan datos",
  unreachable: "Objetivo inviable",
  keep: "Cumple el objetivo",
};
const tone = {
  loss: "text-red-700",
  review: "text-amber-800",
  pending: "text-muted",
  unreachable: "text-red-700",
  keep: "text-emerald-700",
};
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
  fudo: boolean;
  compare: boolean;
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
  fudo,
  compare,
}: Props) {
  const { query, updateQuery } = useUrlQuery();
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
  const blocked = quote.errors.length > 0 || !!simulation.error;
  const saved = snapshot.overhead;
  const [perListing, setPerListing] = useState(false);
  const [budget, setBudget] = useState(local(saved.budgetTotal)),
    [expected, setExpected] = useState(saved.expectedUnits?.toString() ?? ""),
    [iibb, setIibb] = useState(local(saved.iibbRate));
  const fee =
    channel === "counter"
      ? (snapshot.methods.find((m) => m.id === method)?.percent ?? null)
      : percentInput(settings[channel]);
  const data = useMemo(
    () => ({
      ...snapshot,
      products: simulation.products,
      perListing,
      overhead: {
        month: saved.month,
        budgetTotal: readAmount(budget),
        expectedUnits: /^[1-9]\d{0,8}$/.test(expected)
          ? Number(expected)
          : null,
        iibbRate: percentInput(iibb),
      },
    }),
    [
      budget,
      expected,
      iibb,
      saved.month,
      snapshot,
      perListing,
      simulation.products,
    ],
  );
  const results = useMemo(
    () =>
      data.products
        .filter((p) => p.channels.some((c) => c.id === channel && c.enabled))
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
      (filter === "all" || r.advice.status === filter) &&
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
    updateQuery({ view: null, product: id }, "replace");
    window.scrollTo({ top: 0 });
  }
  const incomplete = results.filter((r) => r.advice.cost === null);
  const unknown =
    data.overhead.budgetTotal === null ||
    data.overhead.expectedUnits === null ||
    data.overhead.iibbRate === null;
  const draft =
    budget !== local(saved.budgetTotal) ||
    expected !== (saved.expectedUnits?.toString() ?? "") ||
    iibb !== local(saved.iibbRate) ||
    perListing;
  const controls = (
    <section className={panel + " space-y-3"}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
        <CostField
          label="Margen de ganancia objetivo (%)"
          value={settings.target}
          onChange={(target) => change({ target })}
          placeholder="Ej. 20"
        />
      </div>
      <p className="text-xs text-muted">
        El margen se calcula sobre la venta sin IVA, después de insumos,
        envases, comisión, IIBB y gastos asignados. Por ejemplo, con un margen
        del 20 % quedan $20 por cada $100 de venta sin IVA.{" "}
        {channel !== "counter"
          ? "La comisión total reemplaza a la del medio de pago."
          : ""}
      </p>
      <details
        className="border-t border-line pt-3"
        open={
          saved.budgetTotal === null ||
          !saved.expectedUnits ||
          saved.iibbRate == null
        }
      >
        <summary className="cursor-pointer text-sm font-semibold">
          Gastos de {saved.month.split("-").reverse().join("/")} ·{" "}
          {unknown
            ? "Faltan datos"
            : draft
              ? "Simulación local"
              : "Presupuesto guardado"}
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <CostField
            label="Gastos del mes ($)"
            value={budget}
            onChange={setBudget}
          />
          <CostField
            label="Unidades previstas"
            integer
            value={expected}
            onChange={setExpected}
          />
          <CostField label="IIBB (%)" value={iibb} onChange={setIibb} />
        </div>
        <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={perListing}
            onChange={(e) => setPerListing(e.target.checked)}
          />
          Contar cada combo como un producto de Fudo al repartir los gastos
        </label>
        <p className="mt-2 text-sm text-muted">
          Estos tres campos sirven para probar escenarios. Para conservarlos,
          completá{" "}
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
      <FudoReports
        active={fudo}
        controls={controls}
        scenarios={scenarios}
        overrides={simulation.overrides}
        bucketLiters={simulation.liters}
        blocked={blocked}
        snapshot={data}
        fee={fee}
        results={blocked ? [] : results}
        scenario={
          channels[channel] +
          (channel === "counter"
            ? " · " +
              (snapshot.methods.find((m) => m.id === method)?.name ??
                "Sin medio de pago")
            : "")
        }
        open={openRecipe}
      />
      {!fudo && controls}
      {!fudo && scenarios}
      {fudo ? null : blocked ? (
        <p className="text-sm text-muted">
          Corregí los datos indicados para volver a calcular los precios.
        </p>
      ) : compare ? (
        <CostComparison results={results} open={openRecipe} />
      ) : (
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
                aria-label="Filtrar por margen"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">Todos los estados</option>
                {Object.entries(statuses).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label} (
                    {results.filter((r) => r.advice.status === id).length})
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
                      <span className={tone[advice.status]}>
                        {statuses[advice.status]}
                        {advice.marginPercent
                          ? " · " + quantity(advice.marginPercent) + " %"
                          : ""}
                      </span>
                      <span className="font-medium tabular-nums">
                        {advice.suggestedFinal
                          ? money(advice.suggestedFinal)
                          : advice.cost
                            ? "Costo " + money(advice.cost)
                            : "—"}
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
                    <p className={"text-sm font-semibold " + tone[a.status]}>
                      {statuses[a.status]}
                      {a.marginPercent &&
                        " · " + quantity(a.marginPercent) + " %"}
                    </p>
                    <h2 className="text-xl font-bold">{product.name}</h2>
                  </div>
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
                  <Stat label="Precio actual con IVA" value={a.price} />
                  <Stat label="Costo de reposición" value={a.cost} />
                  {a.margin === null && a.contribution !== null ? (
                    <Stat
                      label="Antes de IIBB y gastos"
                      value={a.contribution}
                    />
                  ) : (
                    <Stat label="Ganancia estimada" value={a.margin} />
                  )}
                  <Stat label="Piso sin pérdida" value={a.floor} />
                  <Stat label="Costo máximo de receta" value={a.costLimit} />
                  <Stat
                    label="Precio final sugerido"
                    value={a.suggestedFinal}
                    highlight
                  />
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
                        Los gastos y las comisiones impiden alcanzar el objetivo
                        al precio actual.
                      </p>
                    )}
                  </div>
                ) : null}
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
                      ["Gastos asignados", a.overhead],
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
                            {quote.unpriced.has(l.itemId)
                              ? quote.overrides.has(l.itemId)
                                ? "Precio mayorista · flete pendiente"
                                : "Precio de compra pendiente"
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
