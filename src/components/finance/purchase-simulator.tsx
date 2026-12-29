"use client";
import { cents } from "@/modules/inventory/decimal";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { money, quantity } from "@/lib/number-format";
import { nameOrderKey, sortByName } from "@/lib/name-order";
import type { SalesWeek } from "@/modules/fudo/break-even";
import type { RecipeResult } from "@/modules/pricing/comparison";
import {
  weeklyPurchases,
  groupWeeklySpend,
  type WeeklyPlan,
  type SupplyInputs,
} from "@/modules/pricing/purchase-simulator";
import { displayDate } from "./financial-summary";
import { CostField } from "./costing-fields";

type Props = Pick<WeeklyPlan, "items" | "rates" | "settings"> & {
  branchId: string;
  week: SalesWeek;
  groups: WeeklyPlan["sales"];
  results: RecipeResult[];
  blocked: boolean;
};

const format = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 3 });
function qty(value: string, unit: string) {
  return (
    (Number(value) > 0 && Number(value) < 0.001
      ? "< 0,001"
      : format.format(Number(value))) +
    " " +
    unit
  );
}

export function WeeklyPurchases({
  branchId,
  week,
  groups,
  results,
  items,
  rates,
  settings,
  blocked,
}: Props) {
  const [inputs, setInputs] = useState<SupplyInputs>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [expected, setExpected] = useState(String(week.units));
  const [buffer, setBuffer] = useState("0");
  const [useStock, setUseStock] = useState(false);
  const [edits, setEdits] = useState<WeeklyPlan["edits"]>({});
  const [search, setSearch] = useState("");
  const [needed, setNeeded] = useState(false);
  const [bySupplier, setBySupplier] = useState(false);
  const [leadDays, setLeadDays] = useState("3");
  const [bySpend, setBySpend] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/finance/fudo?projection=supplies", {
      signal: ctrl.signal,
      cache: "no-store",
      headers: { "X-Kybo-Branch-Id": branchId },
    })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!Array.isArray(data)) throw Error();
        if (!ctrl.signal.aborted) setInputs(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [branchId, refresh]);
  const plan = useMemo(
    () =>
      inputs && !blocked
        ? weeklyPurchases({
            sales: groups,
            results,
            items,
            rates,
            settings,
            inputs,
            expected,
            buffer,
            useStock,
            leadDays,
            edits,
          })
        : null,
    [
      blocked,
      inputs,
      groups,
      results,
      items,
      rates,
      settings,
      expected,
      buffer,
      useStock,
      leadDays,
      edits,
    ],
  );
  const set = (id: string, key: "stock" | "pack", value: string) =>
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id], [key]: value } }));
  const filtered = sortByName(
    plan?.rows.filter(
      (row) =>
        (!needed || row.buy === null || Number(row.buy) > 0) &&
        nameOrderKey(row.name).includes(nameOrderKey(search.trim())),
    ) ?? [],
  );
  if (bySpend)
    filtered.sort((a, b) => Number(b.spend ?? -1) - Number(a.spend ?? -1));
  if (bySupplier)
    filtered.sort((a, b) => a.supplier.localeCompare(b.supplier, "es"));
  const totals = groupWeeklySpend(filtered);
  const count = plan?.rows.filter((r) => Number(r.buy) > 0).length;
  const showTarget = useStock || Number(buffer.replace(",", ".")) > 0;
  return (
    <section
      aria-label="Simulador de compras semanales"
      className="min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Compra para los próximos 7 días</h2>
          <p className="text-muted">
            Fudo · {displayDate(week.from)} al {displayDate(week.to)} ·{" "}
            {quantity(String(week.units))} productos en {week.days} días con
            ventas
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => {
            setFailed(false);
            setInputs(undefined);
            setRefresh((v) => v + 1);
          }}
        >
          Actualizar existencias
        </Button>
      </div>
      <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[1fr_1fr_auto_auto]">
        <CostField
          label="Productos previstos en 7 días"
          integer
          value={expected}
          onChange={setExpected}
        />
        <CostField
          label="Reserva extra (%)"
          value={buffer}
          onChange={setBuffer}
        />
        <label className="col-span-2 flex min-h-11 items-center gap-2 font-semibold sm:col-span-1">
          <input
            type="checkbox"
            checked={useStock}
            onChange={(e) => setUseStock(e.target.checked)}
          />
          Descontar stock utilizable
        </label>
        <Button
          variant="outline"
          onClick={() => {
            setExpected(String(week.units));
            setBuffer("0");
            setUseStock(false);
            setBySupplier(false);
            setLeadDays("3");
            setEdits({});
            setNeeded(false);
            setBySpend(false);
            setSearch("");
          }}
        >
          Restablecer
        </Button>
      </div>
      {useStock && (
        <div className="flex flex-wrap items-center gap-3 bg-surface p-3 rounded-lg">
          <div className="max-w-48">
            <CostField
              label="Entrega (días)"
              integer
              value={leadDays}
              onChange={setLeadDays}
            />
          </div>
          <p className="min-w-52 flex-1 text-muted">
            La cobertura divide las existencias de cada insumo por el consumo
            diario previsto. La fecha sugerida anticipa la entrega y la reserva.
            No incluye el stock de preparaciones.
          </p>
        </div>
      )}
      <p className="text-muted">
        {useStock
          ? "Se descuentan las preparaciones y los insumos utilizables. Podés corregir el stock en la tabla."
          : "Semana completa sin descontar existencias."}{" "}
        Solo simulación.
      </p>
      {week.days < 7 && (
        <p className="text-amber-900">
          El informe tiene menos de siete días con ventas. Ajustá los productos
          previstos si faltan días de actividad.
        </p>
      )}
      {failed ? (
        <div role="alert">
          No se pudo consultar el inventario.{" "}
          <Button
            variant="ghost"
            onClick={() => {
              setFailed(false);
              setRefresh((v) => v + 1);
            }}
          >
            Reintentar
          </Button>
        </div>
      ) : !inputs ? (
        <p role="status">Consultando existencias y presentaciones…</p>
      ) : blocked ? (
        <p role="alert">
          Revisá los costos o las porciones antes de estimar la compra.
        </p>
      ) : !plan ? (
        <p role="alert" className="text-red-800">
          {useStock && !/^\d{1,3}$/.test(leadDays)
            ? "Ingresá de 0 a 999 días de entrega."
            : "Ingresá entre 1 y 9.999.999 productos y una reserva de 0 a 100 %."}
        </p>
      ) : (
        <>
          <dl
            className="grid gap-3 border-y border-line py-4 tabular-nums sm:grid-cols-2 lg:grid-cols-3"
            aria-live="polite"
          >
            <div>
              <dt className="font-medium text-muted">
                Consumo semanal{plan.partial || plan.missing ? " parcial" : ""}
              </dt>
              <dd className="text-xl font-bold">
                {!plan.rows.length || plan.missing === plan.rows.length
                  ? "Pendiente"
                  : money(plan.cost)}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-muted">
                Compra estimada
                {plan.partial || plan.unpricedPurchases || plan.invalid
                  ? " parcial"
                  : ""}
              </dt>
              <dd className="text-xl font-extrabold text-blue">
                {!plan.rows.length ||
                plan.invalid ||
                plan.unpricedPurchases === plan.rows.length
                  ? "Pendiente"
                  : money(plan.spend)}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-muted">Insumos a comprar</dt>
              <dd className="text-xl font-bold">
                {count} de {plan.rows.length}
              </dd>
            </div>
          </dl>
          <div className="space-y-1 text-muted">
            <details>
              <summary className="cursor-pointer py-2 font-semibold text-blue">
                Cómo se calcula la compra
              </summary>
              <p>
                El cálculo usa las ventas y las recetas actuales con su merma.
                La reserva aumenta la cantidad a cubrir. La simulación no genera
                pedidos ni mueve stock.
              </p>
              <p>
                El consumo estima lo que usarías. La compra incluye el flete
                cargado y redondea a envases completos. Lo que sobre queda para
                la semana siguiente. Los totales incluyen toda la lista.
              </p>
              <p>
                Se pudieron calcular {quantity(String(plan.covered))} de{" "}
                {quantity(String(plan.sold))} productos vendidos. Fudo agrupa
                las ventas por producto. Kybo usa las opciones simuladas al pie
                de esta pantalla. Revisá el reparto por sabor antes de pedir.
              </p>
            </details>
            {plan.skipped.length > 0 && (
              <p className="font-semibold text-amber-900">
                Sin incluir por falta de vínculo o receta ·{" "}
                {plan.skipped.join(", ")}.
              </p>
            )}
            {plan.missing > 0 && (
              <p className="font-semibold text-amber-900">
                Falta costo en{" "}
                {plan.rows
                  .filter((r) => r.perUnit === null)
                  .map((r) => r.name)
                  .join(", ")}
                . Los importes pendientes quedan fuera de la suma.
              </p>
            )}
            {plan.invalid > 0 && (
              <p role="alert" className="font-semibold text-red-800">
                Corregí los campos marcados. Usá coma decimal para kg y litros,
                y números enteros para unidades.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Input
              type="search"
              className="h-11 sm:max-w-64"
              aria-label="Buscar insumo en la compra"
              placeholder="Buscar insumo…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={needed}
                onChange={(e) => setNeeded(e.target.checked)}
              />
              Solo lo que falta comprar
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={bySpend}
                onChange={(e) => setBySpend(e.target.checked)}
              />
              Mayor gasto primero
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={bySupplier}
                onChange={(e) => setBySupplier(e.target.checked)}
              />
              Agrupar por proveedor
            </label>
          </div>
          <div className="max-h-[65dvh] overflow-auto rounded-[9px] border border-line">
            <table
              aria-label="Compra semanal por insumo"
              className="w-full text-right tabular-nums"
            >
              <thead className="sticky top-0 z-20 bg-brand text-white">
                <tr>
                  <th
                    scope="col"
                    className="sticky left-0 bg-brand p-3 text-left"
                  >
                    Insumo
                  </th>
                  {[
                    "Comprar",
                    "Gasto semanal",
                    ...(useStock ? ["Cobertura", "Pedir el"] : []),
                    "Consumo",
                    ...(showTarget ? ["A cubrir"] : []),
                    ...(useStock ? ["Disponible"] : []),
                    "Por envase",
                    "Precio por kg, L o un.",
                  ].map((t) => (
                    <th
                      scope="col"
                      key={t}
                      className="px-3 py-2 whitespace-nowrap"
                    >
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((row, index) => (
                  <Fragment key={row.id}>
                    {bySupplier &&
                      filtered[index - 1]?.supplier !== row.supplier && (
                        <tr className="bg-secondary">
                          <th
                            scope="row"
                            className="sticky left-0 bg-secondary p-3 text-left"
                          >
                            {row.supplier}
                          </th>
                          <td colSpan={2} className="p-3 font-bold">
                            {totals.get(row.supplier)?.partial
                              ? "Parcial · "
                              : ""}
                            {money(cents(totals.get(row.supplier)!.total))}
                          </td>
                          <td
                            colSpan={
                              3 + Number(showTarget) + (useStock ? 3 : 0)
                            }
                            className="px-3 text-left text-xs"
                          >
                            Subtotal visible
                          </td>
                        </tr>
                      )}
                    <tr key={row.id} className="group hover:bg-surface">
                      <th
                        scope="row"
                        className="sticky left-0 z-10 min-w-32 bg-white px-3 py-2 text-left font-semibold group-hover:bg-surface sm:min-w-48"
                      >
                        {row.name}
                        {row.simulatedFlavor && (
                          <span className="block text-xs font-normal text-muted">
                            Sabor simulado
                          </span>
                        )}
                        {row.reference && (
                          <span className="block text-xs font-normal text-amber-900">
                            Costo de referencia
                          </span>
                        )}
                        {row.error && (
                          <span className="block text-xs text-red-800">
                            {row.error}
                          </span>
                        )}
                      </th>
                      <td className="px-3 py-2 font-bold whitespace-nowrap">
                        {row.buy === null
                          ? "Revisar"
                          : Number(row.buy) === 0
                            ? "Cubierto"
                            : qty(row.buy, row.unit)}
                        {row.packs && Number(row.packs) > 0 && (
                          <span className="block text-xs font-normal text-muted">
                            {quantity(row.packs)}{" "}
                            {row.packs === "1" ? "envase" : "envases"}
                          </span>
                        )}
                      </td>
                      <td
                        className={
                          "px-3 py-2 font-bold whitespace-nowrap " +
                          (row.spend === null ? "text-amber-900" : "text-brand")
                        }
                      >
                        {money(row.spend)}
                      </td>
                      {useStock && (
                        <>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.coverage === null
                              ? "—"
                              : row.coverage >= 3650
                                ? "10 años o más"
                                : row.coverage +
                                  (row.coverage === 1 ? " día" : " días")}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.orderOn ? (
                              row.orderOn === inputs[0]?.today ? (
                                <strong className="text-amber-900">Hoy</strong>
                              ) : (
                                displayDate(row.orderOn)
                              )
                            ) : (
                              "—"
                            )}
                          </td>
                        </>
                      )}
                      <td className="px-3 py-2 whitespace-nowrap">
                        {qty(row.usage, row.unit)}
                        <span className="block text-xs text-muted">
                          {money(row.cost)}
                        </span>
                      </td>
                      {showTarget && (
                        <td className="px-3 py-2 whitespace-nowrap">
                          {qty(row.target, row.unit)}
                        </td>
                      )}
                      {(["stock", "pack"] as const).map((k) =>
                        k === "stock" && !useStock ? null : (
                          <td key={k} className="px-2 py-1.5">
                            <div className="flex items-center justify-end gap-1">
                              <Input
                                className="h-11 w-24 px-2 text-right tabular-nums"
                                inputMode={
                                  row.unit === "un." ? "numeric" : "decimal"
                                }
                                aria-label={
                                  (k === "pack"
                                    ? "Por envase de "
                                    : "Disponible de ") +
                                  row.name +
                                  " (" +
                                  row.unit +
                                  ")"
                                }
                                value={
                                  k === "pack" ? row.packText : row.stockText
                                }
                                maxLength={20}
                                placeholder={
                                  row.unit === "un." ? "1" : "Suelto"
                                }
                                onChange={(e) => set(row.id, k, e.target.value)}
                              />
                              <span className="text-xs text-muted">
                                {row.unit}
                              </span>
                            </div>
                          </td>
                        ),
                      )}
                      <td className="px-3 py-2 whitespace-nowrap text-muted">
                        {money(row.perUnit)}
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
            {!filtered.length && (
              <p className="p-4 text-muted">
                No hay insumos para mostrar con estos filtros.
              </p>
            )}
          </div>
          <p className="text-xs leading-relaxed text-muted">
            Por envase usa la cotización de importación o la menor presentación
            activa. Si falta, se compra por unidad, gramo o mililitro. Podés
            editar las cantidades para esta prueba. Las perlas con costo común
            se agrupan por caja, distribuí los sabores según la demanda. El lote
            de vasos con tapa contempla las dos cajas.
          </p>
        </>
      )}
    </section>
  );
}
