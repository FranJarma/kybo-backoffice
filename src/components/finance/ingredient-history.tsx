"use client";
import Link from "next/link";
import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { money, quantity } from "@/lib/number-format";
import type {
  PriceHistory,
  PurchasePoint,
} from "@/modules/pricing/price-history";
import { purchaseTrend, variation } from "@/modules/pricing/purchase-trend";
import {
  canQuoteLocally,
  updateLocalQuote,
  priceFromInvoice,
  factor,
  sameReplacement,
} from "@/modules/pricing/invoices";
import {
  importLabels,
  unitLabel,
  type quoteShipments,
  readAmount,
  type Ingredient,
  type CostSettings,
} from "@/modules/pricing/shipments";
import type { CostSnapshot } from "@/modules/pricing/recipe-analysis";
import { replacement } from "@/modules/pricing/replacement-impact";
import { CostField } from "./costing-fields";
import { displayDate } from "./financial-summary";
const surface =
  "min-w-0 space-y-3 rounded-[13px] border border-line bg-white p-4";
function percent(v: number | null) {
  return v === null
    ? "Sin comparación"
    : (v > 0.005 ? "+" : "") + quantity(v.toFixed(2)) + " %";
}
function Trend({ priced, unit }: { priced: PurchasePoint[]; unit: string }) {
  const series = priced.slice(0, 12).reverse();
  if (series.length < 2)
    return (
      <p className="text-muted">
        La evolución se muestra a partir de dos compras con precio.
      </p>
    );
  const values = series.map((p) => Number(p.price)),
    lo = Math.min(...values),
    hi = Math.max(...values),
    gap = (hi - lo) * 0.2 || hi * 0.05 || 1;
  const dots = series.map((p, i) => ({
    x: 10 + (i / (series.length - 1)) * 580,
    y: 108 - ((values[i] - lo + gap) / (hi - lo + 2 * gap)) * 96,
    title: displayDate(p.day) + " · " + p.vendor + " · " + money(p.price),
  }));
  const path = dots.map((p) => p.x + "," + p.y).join(" ");
  return (
    <figure className="space-y-2">
      <figcaption className="flex flex-wrap justify-between gap-2">
        <strong>
          Últimas {series.length} compras · $ / {unit}
        </strong>
        <span className="text-muted">
          Mín. {money(lo.toFixed(6))} · Máx. {money(hi.toFixed(6))}
        </span>
      </figcaption>
      <svg
        className="h-32 w-full"
        viewBox="0 0 600 120"
        role="img"
        aria-label={
          "Costo con envío por " +
          unit +
          ". " +
          dots.map((d) => d.title).join(". ")
        }
      >
        {[12, 60, 108].map((y) => (
          <line
            key={y}
            x1={0}
            x2={600}
            y1={y}
            y2={y}
            stroke="currentColor"
            className="text-line"
            strokeDasharray="4 4"
          />
        ))}
        <polygon
          points={"10,116 " + path + " 590,116"}
          fill="currentColor"
          className="text-blue-soft"
        />
        <polyline
          points={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          className="text-blue"
        />
        {dots.map((d, i) => (
          <circle
            key={series[i].id}
            cx={d.x}
            cy={d.y}
            r={i === dots.length - 1 ? 5.5 : 4}
            fill="currentColor"
            className={i === dots.length - 1 ? "text-primary" : "text-blue"}
          >
            <title>{d.title}</title>
          </circle>
        ))}
      </svg>
      <div className="flex flex-wrap justify-between text-xs text-muted">
        <span>
          {displayDate(series[0].day)} · {money(series[0].price)}
        </span>
        <span>
          {displayDate(series.at(-1)!.day)} · {money(series.at(-1)!.price)}
        </span>
      </div>
    </figure>
  );
}
type Props = {
  ingredients: boolean;
  snapshot: CostSnapshot;
  items: Ingredient[];
  settings: CostSettings;
  approved: CostSettings;
  quote: ReturnType<typeof quoteShipments>;
  branchId: string;
  revision: number;
  review: (settings: CostSettings, source: string) => void;
};
export function IngredientHistory(props: Props) {
  const { query, updateQuery } = useUrlQuery();
  const list = props.items
    .filter((i) => !i.preparation)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  const initial = props.approved.local?.find((l) =>
    list.some((i) => i.id === l.itemId),
  )?.itemId;
  const selected =
    list.find((i) => i.id === (query.get("ingredient") || initial)) ?? list[0];
  if (!selected) return <p>No hay insumos para consultar.</p>;
  return (
    <section
      className="space-y-4 text-sm"
      aria-label="Histórico de costos por insumo"
    >
      <header className={surface}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">
              Histórico de costos por insumo
            </h2>
            <p className="mt-1 text-muted">
              Las compras confirmadas se incorporan automáticamente, incluso si
              el pago está pendiente.
            </p>
          </div>
          <div className="w-full sm:max-w-sm">
            <label htmlFor="history-item" className="mb-1 block font-semibold">
              Insumo
            </label>
            <SearchCombobox
              id="history-item"
              label="Buscar insumo del histórico"
              value={selected.id}
              selectedLabel={selected.name}
              options={list.map((i) => ({
                id: i.id,
                name: i.name,
                description: unitLabel(i.unit),
              }))}
              onSearch={() => {}}
              onChange={(ingredient) => {
                if (ingredient) updateQuery({ ingredient }, "replace");
              }}
            />
          </div>
        </div>
      </header>
      <HistoryBody {...props} key={selected.id} item={selected} />
    </section>
  );
}
function HistoryBody({
  branchId,
  ingredients,
  snapshot,
  approved,
  item,
  quote,
  settings,
  review,
  revision,
}: Props & { item: Ingredient }) {
  const { updateQuery } = useUrlQuery();
  const [amount, setAmount] = useState("");
  const [data, setData] = useState<PriceHistory>(),
    [error, setError] = useState(""),
    [refresh, setRefresh] = useState(0),
    [size, setSize] = useState(12);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/finance/invoices?ingredient=" + encodeURIComponent(item.id), {
      signal: ctrl.signal,
      cache: "no-store",
      headers: { "X-Kybo-Branch-Id": branchId },
    })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok || j.id !== item.id)
          throw new Error(j.error || "No se pudo consultar el historial.");
        if (!ctrl.signal.aborted) {
          setError("");
          setData(j);
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted)
          setError(e instanceof TypeError ? "No pudimos conectar." : e.message);
      });
    return () => ctrl.abort();
  }, [item.id, branchId, refresh, revision]);
  const unit = unitLabel(item.unit);
  if (!data)
    return error ? (
      <p role="alert">
        {error}{" "}
        <Button variant="outline" onClick={() => setRefresh((n) => n + 1)}>
          Reintentar
        </Button>
      </p>
    ) : (
      <p role="status">Consultando costos de {item.name}…</p>
    );
  const trend = purchaseTrend(data.purchases, data.month);
  const current = replacement(item, quote),
    importSource = quote.importSources.get(item.id),
    kit = item.pack === "cup" && quote.overrides.has(item.id);
  const proposed = readAmount(amount, 2, true);
  const same =
    quote.overrides.has(item.id) &&
    !!proposed &&
    current !== null &&
    Number(proposed) === Number(current);
  const stale = revision !== data.revision || !!error;
  return (
    <>
      <section className={surface}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold">
            {item.name} · $ / {unit}
          </h3>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRefresh((v) => v + 1)}
          >
            Actualizar histórico
          </Button>
        </div>
        {stale && (
          <p role="alert" className="text-amber-900">
            {error ||
              "El costeo cambió en otra sesión. Recargá la página antes de aplicar un precio."}
          </p>
        )}
        <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {[
            [
              "Última compra",
              trend.last,
              trend.priced[0]
                ? displayDate(trend.priced[0].day) +
                  " · " +
                  trend.priced[0].vendor
                : "Sin compras con precio",
            ],
            [
              "Promedio de compras",
              trend.average,
              "Ponderado por cantidad, con flete",
            ],
            [
              "Promedio del stock",
              data.average,
              Number(data.stock) > 0
                ? quantity(
                    (Number(data.stock) / Number(factor(item.unit))).toFixed(6),
                  ) +
                  " " +
                  unit +
                  " en existencia"
                : "Sin stock valuado",
            ],
            [
              "Reposición vigente",
              current,
              importSource
                ? (kit ? "Vaso y tapa juntos · " : "") +
                  importLabels[importSource]
                : quote.unpriced.has(item.id)
                  ? "Provisorio · falta confirmar el flete"
                  : quote.overrides.has(item.id)
                    ? "Costeo guardado"
                    : "Referencia sin cotización específica",
            ],
          ].map(([title, value, hint]) => (
            <div
              key={title}
              className={
                "min-w-0 rounded-lg p-3 " +
                (title === "Reposición vigente"
                  ? "bg-brand text-white"
                  : "bg-surface")
              }
            >
              <dt className="font-semibold">{title}</dt>
              <dd className="my-1 break-words text-xl font-bold tabular-nums">
                {value === null ? "—" : money(value)}
              </dd>
              <dd className="text-xs">{hint}</dd>
            </div>
          ))}
        </dl>
        <IngredientUsage item={item} snapshot={snapshot} />
        {approved.local
          ?.filter((line) => line.itemId === item.id)
          .map((line) => (
            <p key={line.itemId} className="text-sm">
              Cotización guardada · {line.quantity} {unit} por{" "}
              {line.currency === "ARS" ? "$" : "Bs"} {line.amount}
            </p>
          ))}
        {importSource === "shipment" &&
          approved.shipments.map((shipment, i) =>
            shipment.lines.map((line, j) => {
              if (
                line.itemId !== item.id &&
                !(line.itemId === "all-pearls" && item.pack === "pearls")
              )
                return null;
              const cost = quote.shipments[i]?.lines[j];
              return (
                <p key={i + "-" + j}>
                  Pedido · {line.quantity} {unit} por{" "}
                  {line.currency === "BOB" ? "Bs" : "$"} {line.amount} · Cambio
                  ${approved.rate} por Bs · Envío{" "}
                  {money(cost?.freightPerUnit ?? null)} por {unit}
                </p>
              );
            }),
          )}
        {importSource === "box" && quote.pearlBox && (
          <p>
            Precio por kg · Bs {approved.pearlsBobPerKg} × ${approved.rate} +{" "}
            {money(quote.pearlBox.freightPerKg)} de envío
          </p>
        )}
        {canQuoteLocally(item, settings) ? (
          <form
            className="flex flex-wrap items-end gap-3 border-t border-line pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!proposed || same || stale) return;
              const local = updateLocalQuote(settings, {
                itemId: item.id,
                currency: "ARS",
                quantity: "1",
                amount: amount.trim(),
              });
              review(
                { ...settings, local },
                "Cotización manual · " + item.name,
              );
            }}
          >
            <div className="min-w-0 flex-1 sm:min-w-60">
              <CostField
                label={"Probar costo por " + unit + " con envío ($)"}
                value={amount}
                onChange={setAmount}
                disabled={stale}
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              className="h-11"
              disabled={!proposed || same || stale}
            >
              Ver impacto del precio
            </Button>
            <p className="basis-full text-xs text-muted">
              {amount && !proposed
                ? "Ingresá un importe positivo con hasta dos decimales. Usá coma decimal."
                : same
                  ? "Ya es el costo de reposición vigente."
                  : "Podés probar una cotización antes de comprar. Solo cambia la reposición si la confirmás. La prueba no registra una compra."}
            </p>
          </form>
        ) : (
          <p className="text-sm text-muted">
            Para cambiar el costo de importación y revisar el impacto, abrí{" "}
            <button
              className="font-semibold text-blue underline"
              onClick={() => updateQuery({ view: "imports" }, "replace")}
            >
              Pedidos de Bolivia
            </button>{" "}
            y elegí Guardar costeo.
          </p>
        )}
        {data.purchases.length > 0 && (
          <>
            <Trend priced={trend.priced} unit={unit} />
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted">
              <p>
                Última vs. anterior · <b>{percent(trend.lastChange)}</b>
              </p>
              <p>
                Promedio de este mes vs. anterior ·{" "}
                <b>{percent(trend.monthChange)}</b>
              </p>
              <p>
                Desde la primera compra · <b>{percent(trend.cumulative)}</b>
              </p>
            </div>
            {trend.priced.length !== data.purchases.length && (
              <p className="text-amber-900">
                Se excluyen de los cálculos las compras sin precio o con una
                unidad incompatible.
              </p>
            )}
          </>
        )}
      </section>
      <section className={surface}>
        <h3 className="text-base font-bold">
          Compras confirmadas · {data.purchases.length}
        </h3>
        {!data.purchases.length ? (
          <p className="text-muted">
            Todavía no hay compras de este insumo.{" "}
            {ingredients ? (
              <Link
                className="font-semibold text-blue underline"
                href="/finance/costing?view=invoices"
              >
                Cargar comprobante
              </Link>
            ) : (
              <button
                className="font-semibold text-blue underline"
                onClick={() => updateQuery({ view: "invoices" }, "replace")}
              >
                Cargar comprobante
              </button>
            )}
          </p>
        ) : (
          <>
            <p className="text-xs text-muted">
              Incluye recepciones y comprobantes históricos. Cada ingreso figura
              una sola vez. Revisar un precio no cambia el stock ni la factura.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm tabular-nums">
                <thead>
                  <tr className="text-xs text-muted">
                    {[
                      "Fecha y proveedor",
                      "Cantidad",
                      "Mercadería",
                      "Flete asignado",
                      "Costo / " + unit,
                      "Variación",
                      "Reposición",
                    ].map((t) => (
                      <th
                        className="whitespace-nowrap px-2 py-3 first:text-left"
                        key={t}
                      >
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.purchases.slice(0, size).map((p, i) => {
                    const line = p.line,
                      local = priceFromInvoice(line, settings, item);
                    const previous = data.purchases[i + 1];
                    const delta = variation(previous?.price, p.price);
                    return (
                      <tr className="border-t border-line" key={p.id}>
                        <th className="min-w-44 p-2 text-left font-normal">
                          <b>{p.vendor}</b>
                          <p>
                            {displayDate(p.day)} · {p.number || "Sin número"}
                          </p>
                          <p className="text-xs text-muted">
                            {p.historical
                              ? "Compra histórica"
                              : "Recepción de stock"}{" "}
                            {p.photoId && (
                              <a
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue underline"
                                href={
                                  "/api/finance/invoices?photo=" + p.photoId
                                }
                              >
                                Ver foto
                              </a>
                            )}
                          </p>
                        </th>
                        <td className="whitespace-nowrap px-2">
                          {quantity(
                            (
                              Number(line.baseQuantity) /
                              Number(factor(line.unit))
                            ).toFixed(6),
                          )}{" "}
                          {unitLabel(line.unit)}
                        </td>
                        <td className="whitespace-nowrap px-2">
                          {money(line.amount)}
                        </td>
                        <td className="whitespace-nowrap px-2">
                          {money(line.freight)}
                        </td>
                        <td className="whitespace-nowrap px-2 font-bold">
                          {money(p.price)}
                          {line.vat && (
                            <span className="block text-xs font-normal text-muted">
                              {line.vat.credit === "0.00"
                                ? "Sin crédito fiscal"
                                : "IVA descontado · " + money(line.vat.credit)}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2">
                          {delta === null ? "—" : percent(delta)}
                        </td>
                        <td className="min-w-36 px-2">
                          {local &&
                          (!quote.overrides.has(item.id) ||
                            !sameReplacement(item.unit, current, p.price)) ? (
                            <Button
                              disabled={stale}
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                review(
                                  { ...settings, local },
                                  p.vendor +
                                    " · " +
                                    displayDate(p.day) +
                                    " · " +
                                    p.number,
                                )
                              }
                            >
                              Ver impacto
                            </Button>
                          ) : local ? (
                            "Costo vigente"
                          ) : (
                            <span className="text-xs text-muted">
                              {p.price === null
                                ? "Pendiente"
                                : "Revisar cotización"}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {data.purchases.length > size && (
              <Button variant="outline" onClick={() => setSize((n) => n + 20)}>
                Ver más compras
              </Button>
            )}
            {!priceFromInvoice(data.purchases[0].line, settings, item) && (
              <p className="text-xs text-muted">
                Para precios vinculados a un envío, actualizá el pedido en
                Bolivia. Para otros importes pendientes, revisá Costos locales.
              </p>
            )}
          </>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={surface}>
          <h3 className="text-base font-bold">Última compra por proveedor</h3>
          {trend.vendors.length ? (
            trend.vendors.map((p) => (
              <div key={p.id} className="flex flex-wrap justify-between gap-1">
                <span>
                  {p.vendor} · {displayDate(p.day)}
                </span>
                <b>
                  {money(p.price)} / {unit}
                </b>
              </div>
            ))
          ) : (
            <p className="text-muted">Sin compras para comparar.</p>
          )}
          <details open={!trend.vendors.length}>
            <summary className="cursor-pointer font-semibold text-blue">
              Cotizaciones del catálogo · {data.quotes.length}
            </summary>
            <p className="my-2 text-xs text-muted">
              Precios informados por proveedores sin envío. Se excluyen del
              promedio de compras.
            </p>
            {data.quotes.map((q) => (
              <div
                key={q.id}
                className="flex flex-wrap justify-between gap-1 border-t border-line py-2"
              >
                <span>
                  {q.vendor} · {q.pack} · {displayDate(q.day)}
                </span>
                <strong>
                  {money(q.price)} / {unit}
                </strong>
              </div>
            ))}
          </details>
        </section>
        <section className={surface}>
          <h3 className="text-base font-bold">Cambios de reposición</h3>
          {!data.revisions.length ? (
            <p className="text-muted">
              Todavía no hay cambios de cotización guardados.
            </p>
          ) : (
            data.revisions.map((r) => (
              <div
                key={r.revision}
                className="flex flex-wrap justify-between gap-1 border-b border-line pb-2"
              >
                <span>
                  {displayDate(r.day)} · Versión {r.revision}
                  {r.source && " · " + importLabels[r.source]}
                </span>
                <strong>
                  {r.price === null
                    ? "Vuelve a referencia"
                    : money(r.price) + " / " + unit}
                </strong>
              </div>
            ))
          )}
        </section>
      </div>
    </>
  );
}
function IngredientUsage({
  snapshot,
  item,
}: {
  snapshot: CostSnapshot;
  item: Ingredient;
}) {
  const related = useMemo(() => {
    // Include prepared ingredients and all enabled choices, even non-default flavors.
    const ingredients = new Set([item.id]);
    const products = new Set<string>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const i of snapshot.items) {
        if (
          !ingredients.has(i.id) &&
          i.preparation?.parts.some((p) => ingredients.has(p.itemId))
        ) {
          ingredients.add(i.id);
          changed = true;
        }
      }
    }
    for (const product of snapshot.products) {
      const recipe = product.recipe;
      if (
        (product.direct && ingredients.has(product.direct.itemId)) ||
        recipe?.fixed.some((c) => ingredients.has(c.itemId)) ||
        recipe?.groups.some((g) =>
          g.options.some(
            (o) =>
              o.enabled && o.components.some((c) => ingredients.has(c.itemId)),
          ),
        )
      ) {
        products.add(product.id);
      }
    }
    return snapshot.products
      .filter(
        (p) =>
          products.has(p.id) ||
          p.combo?.some((g) => g.options.some((o) => products.has(o.id))),
      )
      .sort((a, b) => a.name.localeCompare(b.name, "es"));
  }, [item.id, snapshot]);
  return (
    <details>
      <summary className="cursor-pointer font-semibold text-blue">
        Productos que lo usan · {related.length}
      </summary>
      <p className="my-2 text-muted">
        Incluye preparaciones, opciones habilitadas y combos. Cada análisis se
        abre con la variante predeterminada.
      </p>
      <ul className="grid sm:grid-cols-2">
        {related.map((p) => (
          <li key={p.id}>
            <a
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center font-semibold text-blue hover:underline"
              href={
                "/finance/costing?view=recipes&product=" +
                encodeURIComponent(p.id)
              }
            >
              {p.name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
