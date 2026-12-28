"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { Select } from "@/components/ui/select";
import { money } from "@/lib/number-format";
import { replacement } from "@/modules/pricing/replacement-impact";
import {
  importLabels,
  importMatches,
  unitLabel,
  type CostSettings,
  type ImportCost,
  type Ingredient,
  type quoteShipments,
} from "@/modules/pricing/shipments";
import { CostField } from "./costing-fields";

export function ImportCosts({
  settings,
  items,
  options,
  change,
  quote,
}: {
  settings: CostSettings;
  items: Ingredient[];
  options: Ingredient[];
  change: (patch: Partial<CostSettings>) => void;
  quote: ReturnType<typeof quoteShipments>;
}) {
  const costs = settings.importCosts ?? [];
  const drafts = useRef(new Map<string, string>());
  const orders = new Map<string, { index: number; line: number }>();
  settings.shipments.forEach((order, index) =>
    order.lines.forEach((line, j) =>
      orders.set(line.itemId, { index, line: j }),
    ),
  );
  const keys = new Set([...orders.keys(), ...costs.map((c) => c.itemId)]);
  const separateFlavors = items.some(
    (i) => i.pack === "pearls" && keys.has(i.id),
  );
  if (!separateFlavors && settings.pearlsBobPerKg !== undefined)
    keys.add("all-pearls");
  const local = new Set(settings.local?.map((l) => l.itemId));
  const choices = options.filter(
    (o) =>
      o.id !== "bags" &&
      (!local.has(o.id) || costs.some((c) => c.itemId === o.id)),
  );
  const available = choices.filter(
    (o) =>
      !keys.has(o.id) &&
      !(o.pack === "pearls" && keys.has("all-pearls")) &&
      !(
        o.id === "all-pearls" &&
        (separateFlavors ||
          items.some((i) => i.pack === "pearls" && local.has(i.id)))
      ),
  );
  const rows = choices
    .filter((o) => keys.has(o.id))
    .sort(
      (a, b) => Number(b.id === "all-pearls") - Number(a.id === "all-pearls"),
    );
  function update(id: string, entry?: ImportCost) {
    const rest = costs.filter((c) => c.itemId !== id);
    change({ importCosts: entry ? [...rest, entry] : rest });
  }
  return (
    <section
      className="rounded-[13px] border border-line bg-white p-4"
      aria-label="Insumos internacionales"
    >
      <h2 className="text-lg font-bold">Insumos internacionales</h2>
      <p className="mt-1 text-sm text-muted">
        Elegí el costo que usan las recetas. El precio final queda fijo en
        pesos. El cálculo por pedido se actualiza con el cambio y los gastos del
        envío.
      </p>
      {rows.map((option) => {
        const id = option.id;
        const item = items.find((i) => importMatches(i, id));
        if (!item) return null;
        const entry = costs.find((c) => c.itemId === id);
        const order = orders.get(id);
        const detail = order && quote.shipments[order.index].lines[order.line];
        const unit = unitLabel(option.unit);
        const source = quote.importSources.get(item.id);
        const isWholesale =
          item.pack === "pearls" && settings.pearlsBobPerKg !== undefined;
        const mode =
          entry?.mode ??
          (isWholesale && (settings.pearlsBobPerKg?.trim() || !detail?.perUnit)
            ? "wholesale"
            : "shipment");
        const price = replacement(item, quote);
        const needsWholesale =
          item.pack === "pearls" &&
          order &&
          settings.shipments[order.index].totalBob &&
          !settings.shipments[order.index].lines[order.line].amount;
        return (
          <div
            key={id}
            className="mt-4 grid items-center gap-3 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-[1.15fr_1fr_1fr_1fr]"
            role="group"
            aria-label={option.name}
          >
            <div>
              <h3 className="font-bold">{option.name}</h3>
              {order && (
                <a
                  className="text-sm font-medium text-blue underline underline-offset-4"
                  href={"#shipment-" + order.index}
                >
                  Ver envío {order.index + 1}
                </a>
              )}
              {!order && entry && (
                <Button variant="ghost" size="sm" onClick={() => update(id)}>
                  Quitar cotización
                </Button>
              )}
            </div>
            <label className="grid min-w-0 gap-1 text-sm font-medium">
              Cálculo
              <Select
                className="form-control w-full"
                value={mode}
                optionOrder="preserve"
                onChange={(event) => {
                  if (entry?.mode === "final")
                    drafts.current.set(id, entry.arsPerUnit);
                  const next = event.target.value;
                  if (next === "final")
                    update(id, {
                      itemId: id,
                      mode: "final",
                      arsPerUnit: drafts.current.get(id) ?? "",
                    });
                  else if (next === "shipment")
                    update(id, { itemId: id, mode: "shipment" });
                  else update(id);
                }}
              >
                <option value="final">Final con envío</option>
                <option value="shipment" disabled={!order}>
                  Flete del pedido
                </option>
                {isWholesale &&
                  (mode === "wholesale" || settings.pearlsBobPerKg?.trim()) && (
                    <option value="wholesale">Mayorista sin flete</option>
                  )}
              </Select>
            </label>
            {entry?.mode === "final" ? (
              <CostField
                label={"Precio final ($/" + unit + ")"}
                value={entry.arsPerUnit}
                placeholder="Envío incluido"
                onChange={(arsPerUnit) => update(id, { ...entry, arsPerUnit })}
              />
            ) : mode === "wholesale" || needsWholesale ? (
              <CostField
                label="Precio mayorista (Bs/kg)"
                value={settings.pearlsBobPerKg ?? ""}
                onChange={(pearlsBobPerKg) => change({ pearlsBobPerKg })}
              />
            ) : (
              <div className="text-sm text-muted tabular-nums">
                {detail?.perUnit ? (
                  <>
                    <p>Mercadería {money(detail.goodsPerUnit)}</p>
                    <p>Envío y gastos {money(detail.freightPerUnit)}</p>
                  </>
                ) : (
                  "Completá el importe en el envío para calcular el costo."
                )}
              </div>
            )}
            <div
              className="rounded-[9px] bg-surface px-3 py-2"
              aria-live="polite"
            >
              <p className="text-xs font-medium text-muted">
                Reposición por {unit}
              </p>
              <p className="break-words text-lg font-bold tabular-nums">
                {money(price)}
              </p>
              <p
                className={
                  "text-xs " +
                  (quote.unpriced.has(item.id)
                    ? "text-amber-800"
                    : "text-muted")
                }
              >
                {source
                  ? importLabels[source]
                  : price
                    ? "Referencia de Kybo"
                    : "Revisá los datos"}
              </p>
            </div>
            {source === "estimated" && price && quote.pearlsArsPerKg && (
              <p className="text-sm text-amber-800 sm:col-span-2 lg:col-span-4">
                Por kg se suman {money(quote.pearlsArsPerKg)} de mercadería y{" "}
                {money(
                  (Number(price) - Number(quote.pearlsArsPerKg)).toFixed(2),
                )}{" "}
                de gastos estimados según el pedido. Completá el importe de las
                perlas en el envío para usar el reparto real.
              </p>
            )}
            {!order && (
              <p className="text-sm text-muted sm:col-span-2 lg:col-span-4">
                Para calcular por pedido, agregá este insumo a un envío.
              </p>
            )}
          </div>
        );
      })}
      {costs
        .filter((c) => !choices.some((o) => o.id === c.itemId))
        .map((c) => (
          <div
            key={c.itemId}
            className="flex flex-wrap items-center justify-between gap-2 text-sm text-amber-800"
          >
            El insumo de esta cotización ya no está disponible.
            <Button variant="outline" onClick={() => update(c.itemId)}>
              Quitar cotización
            </Button>
          </div>
        ))}
      <div className="mt-4 grid gap-2 border-t border-line pt-4 sm:grid-cols-[minmax(240px,1fr)_2fr] sm:items-end">
        <div className="space-y-1">
          <span className="text-sm font-medium">
            Agregar insumo con precio final
          </span>
          <SearchCombobox
            id="import-final"
            label="Agregar insumo con precio final"
            options={available}
            value=""
            selectedLabel=""
            placeholder="Buscar insumo…"
            onSearch={() => {}}
            onChange={(itemId) => {
              if (itemId)
                update(itemId, { itemId, mode: "final", arsPerUnit: "" });
            }}
          />
        </div>
        <p className="text-sm text-muted">
          Podés cargar un precio final sin crear un pedido. Si ya tenés el
          envío, su detalle y el reparto original se conservan.
        </p>
      </div>
    </section>
  );
}
