"use client";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { money, quantity } from "@/lib/number-format";
import { displayCost } from "@/modules/catalog/entry-units";
import {
  purchaseItems,
  unitLabel,
  type CostSettings,
  type Ingredient,
  type QuoteLine,
  type Shipment,
  type quoteShipments,
} from "@/modules/pricing/shipments";
import { CostField, Stat } from "./costing-fields";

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
      <section className={panel}>
        <h2 className="text-lg font-bold">Perlas explosivas</h2>
        <div className="grid items-end gap-3 sm:grid-cols-2">
          <CostField
            label="Precio mayorista (Bs/kg)"
            value={settings.pearlsBobPerKg ?? ""}
            onChange={(pearlsBobPerKg) => change({ pearlsBobPerKg })}
            placeholder="Usar costo del pedido"
          />
          <dl>
            <Stat label="Costo por kg sin flete" value={quote.pearlsArsPerKg} />
          </dl>
        </div>
        <p className="text-sm text-muted">
          Este precio se aplica a todos los sabores con la cotización actual,
          sin sumar flete ni modificar los pedidos. Dejalo vacío para volver al
          costo del pedido o al de Kybo.
        </p>
      </section>
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_200px]">
        <p className="text-sm text-muted">
          Ingresá el importe total de cada insumo. Si conocés el flete real,
          tiene prioridad sobre la estimación por caja. Se reparte
          proporcionalmente al valor de la mercadería.
        </p>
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
          <section key={i} className={panel}>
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
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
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
              <CostField
                label="Flete real total ($)"
                value={s.freight ?? ""}
                placeholder="Estimar por caja"
                onChange={(freight) => update(i, { freight })}
              />
            </div>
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
              <Stat label="Envío" value={calc.freight} />
              <Stat label="Total de reposición" value={calc.total} highlight />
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
                  className="grid gap-3 border-t border-line pt-3 md:grid-cols-[minmax(180px,2fr)_1fr_1fr_1.1fr_auto] md:items-end"
                >
                  <div className="min-w-0 space-y-1">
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
                  <CostField
                    label={
                      "Importe (" + (l.currency === "BOB" ? "Bs" : "$") + ")"
                    }
                    value={l.amount}
                    onChange={(amount) => line(i, j, { amount })}
                    placeholder="Pendiente"
                  />
                  <div className="text-sm tabular-nums">
                    <p className="text-xs text-muted">
                      Flete de la línea{" "}
                      {value.shipping === null
                        ? "pendiente"
                        : money(value.shipping)}
                    </p>
                    {value.goodsPerUnit !== null &&
                      value.freightPerUnit !== null && (
                        <p className="mt-1 text-xs text-muted">
                          Por {unit} · Mercadería {money(value.goodsPerUnit)} +
                          flete {money(value.freightPerUnit)}
                        </p>
                      )}
                    <p className="py-2 font-semibold">
                      {value.perUnit
                        ? money(value.perUnit) + " / " + unit
                        : "Sin desglosar"}
                    </p>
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
export function LocalInputs({ settings, items, change, quote }: Props) {
  const [filter, setFilter] = useState("");
  const [view, setView] = useState("all");
  const local = settings.local ?? [];
  const options = items
    .filter((i) => !i.preparation && i.pack !== "cup" && i.pack !== "lid")
    .sort((a, b) => a.name.localeCompare(b.name, "es-AR"));
  const list = options.filter(
    (item) =>
      item.name
        .toLocaleLowerCase("es-AR")
        .includes(filter.toLocaleLowerCase("es-AR")) &&
      (view === "all" ||
        (view === "missing" && !item.cost) ||
        (view === "edited" && local.some((l) => l.itemId === item.id))),
  );
  function patch(itemId: string, data: Partial<QuoteLine>) {
    const previous = local.find((l) => l.itemId === itemId);
    const next: QuoteLine = {
      itemId,
      quantity: "1",
      amount: "",
      currency: "ARS",
      ...previous,
      ...data,
    };
    change({ local: [...local.filter((l) => l.itemId !== itemId), next] });
  }
  return (
    <section className={panel}>
      <h2 className="text-lg font-bold">Costos locales de reposición</h2>
      <p className="text-sm text-muted">
        Cargá el precio total en pesos y el contenido. Por ejemplo, para seis
        botellas de 1,5 L ingresá 9 L. Guardar aplica estos valores en Costeo y
        precios. Las compras y el valor contable del stock se conservan.
      </p>
      <div className="flex flex-wrap gap-3">
        <input
          className="form-control min-w-0 flex-1"
          type="search"
          aria-label="Buscar insumo"
          placeholder="Buscar leche, jugo, café…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Select
          className="form-control"
          aria-label="Estado del insumo"
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          <option value="all">Todos</option>
          <option value="missing">Sin costo en Kybo</option>
          <option value="edited">Con precio de reposición</option>
        </Select>
      </div>
      {!list.length && (
        <p className="text-sm text-muted">No hay insumos con esos filtros.</p>
      )}
      {list.map((item) => {
        const line = local.find((l) => l.itemId === item.id);
        const imported =
          !line &&
          (quote.overrides.has(item.id) || quote.unpriced.has(item.id));
        const unit = unitLabel(item.unit);
        const display = (n: string | null) =>
          n === null
            ? "Pendiente"
            : money(
                displayCost(
                  unit === "L" ? "l" : unit === "kg" ? "kg" : "unit",
                  n,
                ).replace(",", "."),
              ) +
              " / " +
              unit;
        return (
          <div
            key={item.id}
            className="grid grid-cols-2 items-end gap-3 border-t border-line py-3 sm:grid-cols-[minmax(150px,2fr)_1fr_1fr_1.2fr_auto]"
          >
            <div className="col-span-2 text-sm sm:col-span-1">
              <Link
                className="font-semibold text-blue underline underline-offset-4"
                href={"/inventory/items?record=" + item.id}
                target="_blank"
                rel="noopener"
              >
                {item.name}
              </Link>
              <p className="mt-1 text-xs text-muted">
                Kybo · {display(item.cost)}
              </p>
            </div>
            {imported ? (
              <p className="col-span-2 text-sm text-muted sm:col-span-4">
                Se administra en Pedidos de Bolivia.
              </p>
            ) : (
              <>
                <CostField
                  label={"Contenido (" + unit + ")"}
                  value={line?.quantity ?? ""}
                  placeholder="1"
                  onChange={(quantity) => patch(item.id, { quantity })}
                />
                <CostField
                  label="Precio total ($)"
                  value={line?.amount ?? ""}
                  placeholder="Sin cambio"
                  onChange={(amount) => patch(item.id, { amount })}
                />
                <div className="text-sm">
                  <p className="text-xs text-muted">Reposición</p>
                  <p className="mt-1 font-semibold tabular-nums">
                    {display(
                      line ? (quote.overrides.get(item.id) ?? null) : item.cost,
                    )}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!line}
                  onClick={() =>
                    change({ local: local.filter((l) => l.itemId !== item.id) })
                  }
                >
                  Restablecer
                </Button>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
