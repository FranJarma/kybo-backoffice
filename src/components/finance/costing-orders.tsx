"use client";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { money, quantity } from "@/lib/number-format";
import { replacement, displayCost } from "@/modules/pricing/replacement-impact";
import { Input } from "@/components/ui/input";
import { History, RotateCcw, Search, ArrowUpRight } from "lucide-react";
import {
  purchaseItems,
  importLabels,
  unitLabel,
  type CostSettings,
  type Ingredient,
  type QuoteLine,
  type Shipment,
  type quoteShipments,
} from "@/modules/pricing/shipments";
import { CostField, Stat } from "./costing-fields";
import { ImportCosts } from "./import-costs";

type Props = {
  settings: CostSettings;
  items: Ingredient[];
  change: (p: Partial<CostSettings>) => void;
  quote: ReturnType<typeof quoteShipments>;
};
const panel = "space-y-4 rounded-[13px] border border-line bg-white p-4";
export function CostOrders({ settings, items, change, quote }: Props) {
  const options = purchaseItems(items);
  function update(i: number, patch: Partial<Shipment>) {
    change({
      shipments: settings.shipments.map((s, j) =>
        i === j ? { ...s, ...patch } : s,
      ),
    });
  }
  function line(i: number, j: number, patch: Partial<QuoteLine>) {
    update(i, {
      lines: settings.shipments[i].lines.map((l, k) =>
        j === k ? { ...l, ...patch } : l,
      ),
    });
  }
  const blank: QuoteLine = {
    itemId: "",
    amount: "",
    quantity: "",
    currency: "BOB",
  };
  return (
    <div className="space-y-4">
      <ImportCosts {...{ settings, items, options, change, quote }} />
      <div className="grid items-end gap-3 pt-2 sm:grid-cols-[1fr_220px]">
        <div>
          <h2 className="text-lg font-bold">Pedidos de Bolivia</h2>
          <p className="mt-1 text-sm text-muted">
            Cargá los importes sin envío. El flete real reemplaza la tarifa por
            caja. El total de gastos se reparte según el valor de cada insumo.
          </p>
        </div>
        <CostField
          label="Tarifa estimada por caja ($)"
          value={settings.boxPrice}
          onChange={(boxPrice) => change({ boxPrice })}
        />
      </div>
      {settings.shipments.map((s, i) => {
        const calc = quote.shipments[i];
        const paid = Number(s.boxes) - Number(s.free || 0);
        return (
          <section
            key={i}
            id={"shipment-" + i}
            className={panel + " scroll-mt-20"}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">Envío {i + 1}</h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  change({
                    shipments: settings.shipments.filter((_, j) => i !== j),
                  })
                }
              >
                Quitar del escenario
              </Button>
            </div>
            <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-3 xl:grid-cols-5">
              <CostField
                label="Factura sin flete (Bs)"
                value={s.totalBob ?? ""}
                placeholder="Sumar detalle"
                onChange={(totalBob) => update(i, { totalBob })}
              />
              <CostField
                label="Cambio pagado ($/Bs)"
                value={s.purchaseRate ?? ""}
                onChange={(purchaseRate) => update(i, { purchaseRate })}
              />
              <CostField
                label="Cajas totales"
                placeholder="Si estimás el flete"
                value={s.boxes}
                integer
                onChange={(boxes) => update(i, { boxes })}
              />
              <CostField
                label="Grandes"
                value={s.large ?? ""}
                integer
                onChange={(large) => update(i, { large })}
              />
              <CostField
                label="Bonificadas"
                value={s.free ?? ""}
                integer
                onChange={(free) => update(i, { free })}
              />
            </div>
            <div className="grid items-end gap-3 sm:grid-cols-3">
              <CostField
                label="Flete real ($)"
                value={s.freight ?? ""}
                placeholder="Estimar por caja"
                onChange={(freight) => update(i, { freight })}
              />
              <CostField
                label="Flete nacional adicional ($)"
                value={s.domesticFreight ?? ""}
                placeholder="Opcional"
                onChange={(domesticFreight) => update(i, { domesticFreight })}
              />
              <CostField
                label="Otros gastos de importación ($)"
                value={s.otherCosts ?? ""}
                placeholder="Opcional"
                onChange={(otherCosts) => update(i, { otherCosts })}
              />
            </div>
            <p className="text-sm text-muted">
              Si el flete real ya incluye el traslado nacional, dejá vacío el
              adicional.
            </p>
            {s.boxes && paid >= 0 && (
              <p className="text-sm text-muted">
                {s.large
                  ? s.large +
                    " grandes · " +
                    (Number(s.boxes) - Number(s.large)) +
                    " chicas · "
                  : ""}
                {paid} cobradas ·{" "}
                {s.freight ? "Flete informado" : "Flete estimado"}
                {calc.total &&
                  Number(calc.total) > 0 &&
                  " · " +
                    quantity(
                      String((Number(calc.freight) / Number(calc.total)) * 100),
                    ) +
                    " % del total"}
              </p>
            )}
            <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <Stat
                label="Total al cambio pagado"
                value={calc.historicalTotal}
              />
              <Stat label="Mercadería al cambio simulado" value={calc.goods} />
              <Stat label="Envío y gastos" value={calc.freight} />
              <Stat
                label="Total del pedido al cambio actual"
                value={calc.total}
                highlight
              />
            </dl>
            {calc.unassignedBob && (
              <p className="rounded-[9px] bg-amber-50 p-3 text-sm text-amber-900">
                Faltan desglosar {quantity(calc.unassignedBob)} Bs y{" "}
                {money(calc.unassignedShipping)} de envío. Las líneas sin
                importe usan el precio de reposición disponible o el costo de
                Kybo.
              </p>
            )}
            {s.lines.map((l, j) => {
              const item = options.find((o) => o.id === l.itemId);
              const value = calc.lines[j],
                unit = unitLabel(item?.unit ?? "unit");
              return (
                <div
                  key={j}
                  className="grid grid-cols-2 items-end gap-3 border-t border-line pt-3 md:grid-cols-4 xl:grid-cols-[minmax(220px,2fr)_1fr_100px_1fr_1.4fr_auto]"
                >
                  <div className="col-span-2 min-w-0 space-y-1 xl:col-span-1">
                    <span className="text-sm font-medium">Insumo</span>
                    <SearchCombobox
                      id={"import-" + i + "-" + j}
                      label={"Insumo de envío " + (i + 1) + " fila " + (j + 1)}
                      options={options}
                      value={l.itemId}
                      selectedLabel={item?.name ?? ""}
                      onChange={(itemId) =>
                        line(i, j, { itemId, quantity: "", amount: "" })
                      }
                      onSearch={() => {}}
                    />
                  </div>
                  <CostField
                    label={"Cantidad (" + unit + ")"}
                    value={l.quantity}
                    onChange={(quantity) => line(i, j, { quantity })}
                  />
                  <label className="grid min-w-0 gap-1 text-sm font-medium">
                    Moneda
                    <Select
                      className="form-control w-full"
                      value={l.currency}
                      onChange={(event) =>
                        line(i, j, {
                          currency:
                            event.target.value === "ARS" ? "ARS" : "BOB",
                        })
                      }
                    >
                      <option value="BOB">Bs</option>
                      <option value="ARS" disabled={!!s.totalBob}>
                        ARS
                      </option>
                    </Select>
                  </label>
                  <CostField
                    label={
                      "Total sin flete (" +
                      (l.currency === "BOB" ? "Bs" : "$") +
                      ")"
                    }
                    value={l.amount}
                    onChange={(amount) => line(i, j, { amount })}
                    placeholder="Pendiente"
                  />
                  <div className="col-span-2 text-sm tabular-nums xl:col-span-1">
                    <p className="text-xs text-muted">
                      Gastos de la línea{" "}
                      {value.shipping === null
                        ? "pendientes"
                        : money(value.shipping)}
                    </p>
                    {value.goodsPerUnit !== null &&
                      value.freightPerUnit !== null && (
                        <p className="mt-1 text-xs text-muted">
                          Por {unit} · Mercadería {money(value.goodsPerUnit)} +
                          gastos {money(value.freightPerUnit)}
                        </p>
                      )}
                    <p className="py-2 font-semibold">
                      {value.perUnit
                        ? money(value.perUnit) + " / " + unit
                        : "Sin desglosar"}
                    </p>
                    {settings.importCosts?.some(
                      (cost) =>
                        cost.itemId === l.itemId && cost.mode === "final",
                    ) && (
                      <p className="text-xs font-medium text-blue">
                        Las recetas usan el precio final cargado arriba.
                      </p>
                    )}
                    {settings.importCosts?.some(
                      (cost) => cost.itemId === l.itemId && cost.mode === "box",
                    ) && (
                      <p className="text-xs font-medium text-blue">
                        Las recetas usan el flete de la caja de perlas. El envío
                        de este pedido se conserva por separado.
                      </p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={s.lines.length === 1}
                    aria-label={"Quitar " + (item?.name ?? "fila")}
                    onClick={() =>
                      update(i, { lines: s.lines.filter((_, k) => k !== j) })
                    }
                  >
                    Quitar
                  </Button>
                </div>
              );
            })}
            <Button
              variant="outline"
              onClick={() => update(i, { lines: [...s.lines, blank] })}
            >
              Agregar insumo
            </Button>
          </section>
        );
      })}
      <Button
        variant="outline"
        onClick={() =>
          change({
            shipments: [
              ...settings.shipments,
              { boxes: "", purchaseRate: settings.rate, lines: [blank] },
            ],
          })
        }
      >
        Agregar envío
      </Button>
    </div>
  );
}
const localRow =
  "grid grid-cols-2 items-center gap-x-3 gap-y-2 px-4 @min-[660px]:grid-cols-[minmax(130px,1.55fr)_minmax(125px,1.1fr)_minmax(96px,0.85fr)_minmax(120px,1fr)_92px] @min-[940px]:gap-x-6";

export function LocalInputs({
  settings,
  items,
  change,
  quote,
  savedQuote,
}: Props & { savedQuote: Props["quote"] }) {
  const { query, updateQuery } = useUrlQuery();
  const local = new Map(settings.local?.map((l) => [l.itemId, l]));
  const options = items
    .filter((i) => !i.preparation && i.pack !== "cup" && i.pack !== "lid")
    .sort((a, b) => a.name.localeCompare(b.name, "es-AR"));
  const [filter, setFilter] = useState(
    () =>
      options.find(
        (i) =>
          i.id === query.get("ingredient") &&
          !savedQuote.importSources.has(i.id),
      )?.name ?? "",
  );
  const [view, setView] = useState("all");
  const term = filter.trim().toLocaleLowerCase("es-AR");
  const list = options.filter(
    (item) =>
      item.name.toLocaleLowerCase("es-AR").includes(term) &&
      (view === "all" ||
        (view === "missing" &&
          (savedQuote.unpriced.has(item.id) ||
            replacement(item, savedQuote) == null)) ||
        (view === "edited" && local.has(item.id))),
  );
  function patch(itemId: string, data: Partial<QuoteLine>) {
    const previous = local.get(itemId);
    const next: QuoteLine = {
      ...(previous ?? { itemId, quantity: "1", amount: "", currency: "ARS" }),
      ...data,
    };
    const lines = settings.local ?? [];
    change({
      local: previous
        ? lines.map((l) => (l.itemId === itemId ? next : l))
        : [...lines, next],
    });
  }

  return (
    <section
      className="@container rounded-[13px] border border-line bg-white text-sm"
      aria-label="Costos locales de reposición"
    >
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-lg font-bold">Costo de reposición</h2>
          <span className="text-[13px] text-muted tabular-nums" role="status">
            {list.length} de {options.length} insumos
          </span>
        </div>
        <p className="text-muted">
          Ingresá el contenido y el precio total del paquete. Compará el nuevo
          costo por kg, litro o unidad con el que usan las fichas técnicas.
        </p>
        <div className="grid items-end gap-3 @min-[340px]:grid-cols-[minmax(0,1fr)_140px] @min-[540px]:grid-cols-[minmax(0,1fr)_220px]">
          <label className="grid gap-1 text-[13px] font-semibold">
            Buscar insumo
            <span className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2 text-muted"
              />
              <Input
                type="search"
                className="h-11 rounded-[9px] pl-10 font-normal"
                placeholder="Leche, café…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </span>
          </label>
          <label className="grid gap-1 text-[13px] font-semibold">
            Estado del insumo
            <Select
              className="form-control font-normal"
              value={view}
              onChange={(e) => setView(e.target.value)}
            >
              <option value="all">Todos</option>
              <option value="missing">Sin confirmar</option>
              <option value="edited">Precio local</option>
            </Select>
          </label>
        </div>
      </div>
      <div
        className={
          localRow +
          " sticky top-16 z-[1] hidden border-t border-line bg-surface py-3 text-[13px] font-bold lg:top-18 @min-[660px]:grid"
        }
        aria-hidden="true"
      >
        <span>Insumo</span>
        <span>Reposición vigente</span>
        <span>Contenido</span>
        <span>Precio total ($)</span>
        <span className="text-center">Acciones</span>
      </div>
      {!list.length && (
        <div className="border-t border-line p-6 text-center text-muted">
          <p>No hay insumos con esos filtros.</p>
          <Button
            variant="link"
            onClick={() => {
              setFilter("");
              setView("all");
            }}
          >
            Limpiar filtros
          </Button>
        </div>
      )}
      {list.map((item) => {
        const line = local.get(item.id);
        const imported =
          !line &&
          (quote.overrides.has(item.id) || quote.unpriced.has(item.id));
        const unit = unitLabel(item.unit);
        const display = (price: string | null) =>
          price == null ? "Pendiente" : money(price) + " / " + unit;
        const current = replacement(item, savedQuote);
        const next = replacement(item, quote);
        const method = savedQuote.importSources.get(item.id);
        const source = method
          ? importLabels[method]
          : savedQuote.unpriced.has(item.id)
            ? "Provisorio"
            : savedQuote.overrides.has(item.id)
              ? "Costo local"
              : item.source === "inventory"
                ? "Promedio de stock"
                : "Referencia";
        const restore =
          "Restablecer " +
          item.name +
          " al valor de respaldo · " +
          display(displayCost(item, item.cost));
        return (
          <div
            key={item.id}
            role="group"
            aria-label={item.name}
            className={
              localRow +
              " border-t border-line py-3 hover:bg-slate-50/60 focus-within:bg-blue-50/50 " +
              (next !== current ? "bg-blue-50/40" : "")
            }
          >
            <div className="min-w-0">
              <Link
                className="inline-flex min-h-11 max-w-full items-center gap-1 font-semibold [overflow-wrap:anywhere] text-brand hover:text-blue hover:underline"
                href={"/inventory/items?record=" + item.id}
                target="_blank"
                rel="noopener"
              >
                {item.name}
                <ArrowUpRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted"
                />
              </Link>
            </div>
            <div className="min-w-0 text-right tabular-nums @min-[660px]:text-left">
              <p className="text-xs text-muted @min-[660px]:sr-only">
                Reposición vigente
              </p>
              <p
                className={
                  "font-bold " +
                  (current === null ? "text-amber-800" : "text-brand")
                }
              >
                {display(current)}
              </p>
              {next !== current ? (
                <p
                  className="text-[13px] font-semibold text-blue"
                  aria-live="polite"
                >
                  {next === null
                    ? "Revisá el importe y el contenido"
                    : "Nuevo · " + display(next)}
                </p>
              ) : (
                current !== null && (
                  <p className="text-xs text-muted">{source}</p>
                )
              )}
            </div>
            {imported ? (
              <div className="col-span-2">
                <Button
                  type="button"
                  className="px-0"
                  variant="link"
                  onClick={() =>
                    updateQuery(
                      { view: "imports", ingredient: item.id },
                      "replace",
                    )
                  }
                >
                  Revisar pedido de Bolivia
                </Button>
              </div>
            ) : (
              <>
                <label className="grid min-w-0 gap-1 text-[13px] font-semibold">
                  <span className="@min-[660px]:sr-only">
                    Contenido ({unit})
                  </span>
                  <span className="relative">
                    <Input
                      className="h-11 rounded-[9px] bg-white pr-10 font-normal tabular-nums"
                      inputMode="decimal"
                      maxLength={24}
                      placeholder="1"
                      value={line?.quantity ?? ""}
                      onChange={(e) =>
                        patch(item.id, { quantity: e.target.value })
                      }
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted"
                    >
                      {unit}
                    </span>
                  </span>
                </label>
                <label className="grid min-w-0 gap-1 text-[13px] font-semibold">
                  <span className="@min-[660px]:sr-only">Precio total ($)</span>
                  <Input
                    className="h-11 rounded-[9px] bg-white font-normal tabular-nums"
                    maxLength={24}
                    inputMode="decimal"
                    placeholder="Sin cambio"
                    value={line?.amount ?? ""}
                    onChange={(e) => patch(item.id, { amount: e.target.value })}
                  />
                </label>
              </>
            )}
            <div className="col-span-2 flex flex-wrap items-center justify-between gap-1 @min-[660px]:col-span-1 @min-[660px]:justify-end">
              <Button
                type="button"
                variant="ghost"
                className="px-1 text-blue @min-[660px]:size-11"
                title={"Ver histórico de " + item.name}
                aria-label={"Ver histórico de " + item.name}
                onClick={() =>
                  updateQuery(
                    { view: "history", ingredient: item.id },
                    "replace",
                  )
                }
              >
                <History aria-hidden="true" />
                <span className="@min-[660px]:hidden">Ver histórico</span>
              </Button>
              {!imported && (
                <Button
                  type="button"
                  variant="ghost"
                  className="px-1 text-muted @min-[660px]:size-11"
                  disabled={!line}
                  title={restore}
                  aria-label={restore}
                  onClick={() =>
                    change({
                      local: (settings.local ?? []).filter(
                        (l) => l.itemId !== item.id,
                      ),
                    })
                  }
                >
                  <RotateCcw aria-hidden="true" />
                  <span className="@min-[660px]:hidden">Restablecer</span>
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
