"use client";
import { useState } from "react";
import { quantity, money } from "@/lib/number-format";
import { coverage, freightComparison } from "@/modules/pricing/frequency";
import {
  readAmount,
  type CostSettings,
  type Ingredient,
} from "@/modules/pricing/shipments";
import { CostField, Stat } from "./costing-fields";

function n(x: string) {
  const v = readAmount(x);
  return v === null ? NaN : Number(v);
}
export function OrderFrequency({
  settings,
  items,
}: {
  settings: CostSettings;
  items: Ingredient[];
}) {
  const [sales, setSales] = useState("150"),
    [share, setShare] = useState("80"),
    [portion, setPortion] = useState("30"),
    [lead, setLead] = useState("3"),
    [safety, setSafety] = useState("1");
  const [first, setFirst] = useState(settings.shipments[0]?.freight ?? ""),
    [second, setSecond] = useState(""),
    [weekly, setWeekly] = useState("");
  const compared = freightComparison(first, second, weekly);
  const ratio = n(share) / 100,
    daily = n(sales),
    pearls = (daily * n(portion)) / 1000;
  const raw = items.find((i) => i.pack === "raw");
  const cooked = items.find((i) => i.pack === "cooked")?.preparation;
  const equivalent =
    Number(cooked?.parts.find((p) => p.itemId === raw?.id)?.quantity) /
    Number(cooked?.yieldQuantity);
  const lines = settings.shipments.flatMap((s) => s.lines);
  function purchased(code: Ingredient["pack"]) {
    return lines
      .filter((l) =>
        l.itemId === "all-pearls"
          ? code === "pearls"
          : items.some((item) => item.pack === code && item.id === l.itemId),
      )
      .reduce((sum, l) => sum + n(l.quantity), 0);
  }
  const rows = [
    ["Vasos y tapas", "un.", purchased("cup"), daily, 1000],
    ["Sorbetes", "un.", purchased("straw"), daily, 1],
    ["Perlas explosivas", "kg", purchased("pearls"), pearls * ratio, 4],
    [
      "Tapioca cruda",
      "kg",
      purchased("raw"),
      pearls * (1 - ratio) * equivalent,
      0.001,
    ],
  ] as const;
  const plan = rows.map(([name, unit, bought, usage, pack]) => ({
    name,
    unit,
    usage,
    bought,
    result:
      ratio <= 1 ? coverage(bought, usage, n(lead), n(safety), pack) : null,
  }));
  const days = plan.flatMap((p) => (p.result ? [p.result.days] : []));
  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-[13px] border border-line bg-white p-4">
        <h2 className="text-lg font-bold">¿Cuánto rinde el pedido?</h2>
        <p className="text-sm text-muted">
          Simulación de bebidas de 500 ml con un vaso, una tapa, un sorbete y
          una porción de perlas. El resto de las bebidas usa tapioca. Ajustá el
          ejemplo según tus ventas. Las cantidades son las del pedido, no las
          existencias del local.
        </p>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <CostField
            label="Bebidas por día"
            value={sales}
            onChange={setSales}
          />
          <CostField
            label="Con explosivas (%)"
            value={share}
            onChange={setShare}
          />
          <CostField
            label="Porción (g)"
            value={portion}
            onChange={setPortion}
          />
          <CostField label="Demora (días)" value={lead} onChange={setLead} />
          <CostField
            label="Reserva (días)"
            value={safety}
            onChange={setSafety}
          />
        </div>
        {days.length > 0 && (
          <p className="rounded-[9px] bg-blue-50 p-3 text-sm font-semibold text-brand">
            {Math.min(...days) < 7
              ? "Para recibir una vez por semana necesitás aumentar las cantidades que no cubren 7 días."
              : "El pedido cubre una semana para los insumos calculados."}{" "}
            El menor rendimiento calculado es de {Math.min(...days)} días
            completos.
          </p>
        )}
        {(!Number.isFinite(ratio) || ratio > 1) && (
          <p role="alert">Ingresá un porcentaje entre 0 y 100.</p>
        )}
        <div className="overflow-auto">
          <table className="w-full text-right text-sm whitespace-nowrap tabular-nums">
            <thead className="text-xs text-muted">
              <tr>
                {[
                  "Insumo",
                  "Pedido",
                  "Consumo diario",
                  "Cobertura",
                  "Consumo en 7 días",
                  "Compra desde cero",
                  "Volver a pedir al quedar",
                ].map((x) => (
                  <th key={x} className="p-2 first:text-left">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plan.map(({ name, unit, bought, usage, result }) => (
                <tr key={name} className="border-t border-line">
                  <th className="p-2 text-left">{name}</th>
                  <td className="p-2">
                    {bought ? quantity(String(bought), unit) : "—"}
                  </td>
                  {result ? (
                    <>
                      <td className="p-2">{quantity(String(usage), unit)}</td>
                      <td
                        className={
                          result.days < 7
                            ? "p-2 font-bold text-amber-800"
                            : "p-2"
                        }
                      >
                        {result.days} días
                      </td>
                      <td className="p-2">
                        {quantity(String(usage * 7), unit)}
                      </td>
                      <td className="p-2">
                        {quantity(String(result.required), unit)}
                      </td>
                      <td className="p-2">
                        {quantity(String(result.reorder), unit)}
                      </td>
                    </>
                  ) : (
                    <td colSpan={5} className="p-2">
                      {usage === 0 ? "Sin consumo" : "Faltan datos"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">
          La compra desde cero cubre 7 días sin stock inicial. Descontá lo
          disponible antes de redondear a cajas de 1.000 vasos con tapas y
          envases de 4 kg de perlas explosivas. Revisá cada sabor antes de
          pedir. La equivalencia de tapioca sale de la receta. La reserva se
          suma a la demora para calcular cuándo pedir.
        </p>
      </section>
      <section className="space-y-4 rounded-[13px] border border-line bg-white p-4">
        <h2 className="text-lg font-bold">Dos envíos o uno por semana</h2>
        <p className="text-sm text-muted">
          Compará cotizaciones para la misma cantidad de mercadería semanal.
          Como referencia, el primer flete toma el importe del primer envío
          cargado.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <CostField
            label="Primer flete ($)"
            value={first}
            onChange={setFirst}
          />
          <CostField
            label="Segundo flete ($)"
            value={second}
            onChange={setSecond}
          />
          <CostField
            label="Un solo flete semanal ($)"
            value={weekly}
            onChange={setWeekly}
          />
        </div>
        {compared ? (
          <>
            <dl className="grid gap-3 sm:grid-cols-3">
              <Stat label="Dos envíos por semana" value={compared.limit} />
              <Stat label="Ahorro al unificar" value={compared.week} />
              <Stat
                label="Ahorro en cuatro semanas"
                value={compared.fourWeeks}
                highlight
              />
            </dl>
            <p className="text-sm">
              {Number(compared.week) > 0
                ? "Unificar baja el flete. Verificá espacio, vencimientos y cobertura antes de cambiar la frecuencia."
                : Number(compared.week) < 0
                  ? "Los dos envíos cuestan menos."
                  : "Ambas opciones cuestan lo mismo."}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">
            {readAmount(first) && readAmount(second)
              ? "Unificar conviene si el flete semanal cuesta menos de " +
                money((n(first) + n(second)).toFixed(2)) +
                "."
              : "Completá ambos fletes y la cotización semanal para comparar."}
          </p>
        )}
      </section>
    </div>
  );
}
