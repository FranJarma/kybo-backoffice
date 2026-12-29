"use client";
import { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { money, quantity } from "@/lib/number-format";
import { cents, roundedDivision } from "@/modules/inventory/decimal";
import {
  matchProducts,
  salesImpact,
  summarizeReport,
  type HistoricalCost,
  type Mapping,
  type Report,
  type ReportHeader,
  type SavedReport,
} from "@/modules/fudo/report";
import type {
  analyzeRecipe,
  CostSnapshot,
} from "@/modules/pricing/recipe-analysis";
import { CostField, Stat } from "./costing-fields";
import { breakEven, compareReceipts } from "@/modules/fudo/break-even";
import { readAmount } from "@/modules/pricing/shipments";
import { vatRates } from "@/modules/pricing/amounts";
import { ingredientUsage } from "@/modules/fudo/consumption";
import { FudoConsumption, type StockDraft } from "./fudo-consumption";

import { PaymentPanel, TerminalEditor } from "./fudo-payments";
import type { TerminalRecord, Payments } from "@/modules/fudo/payments";
const date = (iso: string) => iso.split("-").reverse().join("/");
const pesos = (n: number) => cents(BigInt(n));
const panel =
  "min-w-0 space-y-3 rounded-[13px] border border-line bg-white p-4";
const cell = "px-2 py-3 text-right tabular-nums whitespace-nowrap";
const caption = (h: ReportHeader) =>
  (h.kind === "products" ? "Productos" : "Ventas") +
  " · " +
  date(h.from) +
  " a " +
  date(h.to) +
  " · " +
  money(pesos(h.amount));
type Props = {
  fee: string | null;
  active: boolean;
  onSaved: () => void;
  controls: React.ReactNode;
  scenarios: React.ReactNode;
  overrides: Map<string, string | null>;
  bucketLiters: string | null;
  blocked: boolean;
  snapshot: CostSnapshot;
  results: ReturnType<typeof analyzeRecipe>[];
  open: (id: string) => void;
  scenario: string;
};
type Draft = { report: Report; links: Mapping; header?: ReportHeader };

function HistoricalCostEditor({
  name,
  initial,
  onApply,
  onCancel,
}: {
  name: string;
  initial?: HistoricalCost;
  onApply: (value: HistoricalCost) => void;
  onCancel: () => void;
}) {
  const [raw, setRaw] = useState(
    initial
      ? initial.cost.replace(/0+$/, "").replace(/\.$/, "").replace(".", ",")
      : "",
  );
  const [rate, setRate] = useState<HistoricalCost["vatRate"]>(
    initial?.vatRate ?? "21.00",
  );
  const [note, setNote] = useState(initial?.note ?? "");
  const [estimated, setEstimated] = useState(initial?.estimated ?? true);
  const cost = readAmount(raw, 6, true);
  return (
    <section
      aria-label={"Costo histórico de " + name}
      className="mt-2 space-y-2 border-l-2 border-blue pl-3"
    >
      <h4 className="font-bold">Costo histórico</h4>
      <p className="text-sm text-muted">
        Se aplica a todas las ventas de este producto en el informe, incluso
        fuera del filtro de fechas. El importe de Fudo se conserva.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <CostField
          label="Costo por unidad ($)"
          value={raw}
          onChange={setRaw}
          placeholder="Ej. 2.000"
        />
        <label className="grid gap-1 font-medium">
          IVA incluido en la venta
          <Select
            className="form-control w-full min-w-0"
            value={rate}
            onChange={(e) =>
              setRate(e.target.value as HistoricalCost["vatRate"])
            }
          >
            {vatRates.map((value) => (
              <option key={value} value={value}>
                {quantity(value)} %
              </option>
            ))}
          </Select>
        </label>
      </div>
      {raw && !cost && (
        <p className="text-red-800" role="alert">
          Ingresá un costo mayor a cero. Usá coma para los decimales.
        </p>
      )}
      <label className="grid gap-1 font-medium">
        Origen del costo (opcional)
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={180}
          placeholder="Ej. Última factura del proveedor"
        />
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={estimated}
          onChange={(e) => setEstimated(e.target.checked)}
        />{" "}
        Es un costo estimado
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!cost}
          onClick={() =>
            cost &&
            onApply({
              cost,
              vatRate: rate,
              estimated,
              ...(note.trim() ? { note: note.trim() } : {}),
            })
          }
        >
          Aplicar al informe
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </section>
  );
}
const parseCount = (value: string) =>
  /^(?:[1-9]\d{0,8}|[1-9]\d{0,2}(?:\.\d{3}){1,2})$/.test(value.trim())
    ? Number(value.trim().replaceAll(".", ""))
    : null;

function PeriodSales({
  totals,
  target,
}: {
  totals: ReturnType<typeof summarizeReport>;
  target: string | null;
}) {
  const [count, setCount] = useState("");
  const [amount, setAmount] = useState("");
  const tickets = parseCount(count);
  const sales = readAmount(amount, 2, true);
  const actual =
    tickets && sales ? compareReceipts(totals, tickets, sales, target) : null;
  return (
    <details className="rounded-[9px] border border-line p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-blue">
        Comparar con el ticket real de caja
      </summary>
      <p className="my-2 text-xs text-muted">
        Ingresá los totales del {date(totals.from)} al {date(totals.to)}, con el
        mismo corte. Estos datos se borran al cambiar de período y no se guardan
        con el informe.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <CostField
          label="Tickets de caja del período"
          value={count}
          onChange={setCount}
          integer
        />
        <CostField
          label="Ventas netas de caja ($)"
          value={amount}
          onChange={setAmount}
        />
      </div>
      {(count && !tickets) || (amount && !sales) ? (
        <p role="alert" className="mt-2 text-red-700">
          Usá una cantidad entera de tickets y un importe positivo con hasta dos
          decimales.
        </p>
      ) : (
        actual && (
          <div className="mt-3 space-y-2">
            <dl className="grid gap-2 sm:grid-cols-3">
              <Stat label="Ticket real" value={actual.average} highlight />
              <div className="rounded-[9px] bg-slate-50 p-3">
                <dt className="text-xs text-muted">Productos por ticket</dt>
                <dd className="mt-1 text-lg font-bold">
                  {quantity(actual.perTicket)}
                </dd>
              </div>
              <div className="rounded-[9px] bg-slate-50 p-3">
                <dt className="text-xs text-muted">
                  Tickets por día con ventas
                </dt>
                <dd className="mt-1 text-lg font-bold">
                  {quantity(actual.perDay)}
                </dd>
              </div>
            </dl>
            {actual.discrepancy !== "0.00" && (
              <p className="rounded-md bg-amber-50 p-2 text-amber-950">
                Caja menos productos da {money(actual.discrepancy)}. Revisá
                cortes y descuentos. El aporte sigue calculado sobre el informe
                de productos.
              </p>
            )}
            {actual.targetChange !== null && (
              <p>
                Variación del ticket real al objetivo de {money(target)} ·{" "}
                <strong>{quantity(actual.targetChange)} %</strong>
              </p>
            )}
          </div>
        )
      )}
    </details>
  );
}

async function request<T>(
  branchId: string,
  id?: string,
  body?: unknown,
  signal?: AbortSignal,
  terminal = false,
): Promise<T> {
  const response = await fetch(
    "/api/finance/fudo" +
      (terminal
        ? "?projection=terminal"
        : id
          ? "?id=" + encodeURIComponent(id)
          : ""),
    {
      method: body ? "POST" : "GET",
      headers: {
        "X-Kybo-Branch-Id": branchId,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      cache: "no-store",
      signal,
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error ?? "No pudimos consultar el informe.");
  return result;
}
export function FudoReports({
  fee,
  active,
  onSaved,
  controls,
  scenarios,
  overrides,
  bucketLiters,
  blocked,
  snapshot,
  results,
  open,
  scenario,
}: Props) {
  const { branchId } = snapshot;
  const [history, setHistory] = useState<ReportHeader[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [links, setLinks] = useState<Mapping>([]);
  const [payments, setPayments] = useState<Payments>();
  const [terminal, setTerminal] = useState<TerminalRecord | null>();
  const [configError, setConfigError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    request<TerminalRecord | null>(
      branchId,
      undefined,
      undefined,
      controller.signal,
      true,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setConfigError(false);
        setTerminal(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setConfigError(true);
      });
    return () => controller.abort();
  }, [active, branchId, retry]);
  const [error, setError] = useState(""),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [editing, setEditing] = useState(""),
    [unlinked, setUnlinked] = useState(false);
  const [editingCost, setEditingCost] = useState("");
  const [stock, setStock] = useState<StockDraft>({});
  const [ticket, setTicket] = useState("");
  const [monthlyTickets, setMonthlyTickets] = useState("");
  const [openDays, setOpenDays] = useState("");
  const days = parseCount(openDays);
  const target = readAmount(ticket, 2, true);
  const planned = parseCount(monthlyTickets);
  const dirty =
    !!draft &&
    (!draft.header ||
      payments !== draft.report.payments ||
      JSON.stringify(draft.links) !== JSON.stringify(links));
  useEffect(() => {
    if (!active || history !== null) return;
    const controller = new AbortController();
    request<ReportHeader[]>(branchId, undefined, undefined, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setHistory(list);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("No pudimos consultar los informes guardados.");
      });
    return () => controller.abort();
  }, [active, branchId, history, retry]);
  const totals = useMemo(
    () => (draft ? summarizeReport(draft.report, from, to) : null),
    [draft, from, to],
  );
  const options = useMemo(
    () => snapshot.products.map((p) => ({ id: p.id, name: p.name })),
    [snapshot.products],
  );
  const products = draft?.report.kind === "products";
  const matched = useMemo(
    () =>
      matchProducts(
        active && products ? (totals?.groups ?? []) : [],
        options,
        links,
      ),
    [active, products, totals, options, links],
  );
  const usage = useMemo(
    () =>
      !blocked && matched.length
        ? ingredientUsage(
            matched,
            results,
            snapshot.items,
            overrides,
            bucketLiters,
          )
        : null,
    [matched, results, snapshot.items, overrides, bucketLiters, blocked],
  );
  const analyzed = new Map(results.map((r) => [r.product.id, r]));
  const impact = salesImpact(
    matched,
    results.map((r) => ({
      id: r.product.id,
      cost: r.advice.cost,
      suggested: r.advice.suggestedFinal,
    })),
  );
  const unresolved = matched.filter((m) => !m.id && !m.history).length;
  const historical = matched.filter((m) => m.history).length;
  const equilibrium =
    active && products && !blocked
      ? breakEven(
          matched,
          results.map(({ product, advice }) => ({
            id: product.id,
            vatRate: product.vatRate,
            cost: advice.cost,
          })),
          snapshot.overhead.budgetTotal,
          snapshot.overhead.iibbRate ?? null,
          fee,
          target,
          planned,
        )
      : null;
  function show(data: Draft) {
    setDraft(data);
    setPayments(data.report.payments);
    setStock({});
    setLinks(data.links);
    setFrom("");
    setTo("");
    setEditing("");
    setEditingCost("");
    setUnlinked(false);
  }
  async function load(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error &&
          !(e instanceof SyntaxError || e instanceof TypeError)
          ? e.message
          : "No pudimos leer los datos. Conservamos tu informe.",
      );
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (!draft) return;
    void load(async () => {
      const result = await request<SavedReport & { duplicate: boolean }>(
        branchId,
        undefined,
        {
          report: { ...draft.report, payments },
          links,
          revision: draft.header?.revision ?? 0,
        },
      );
      if (!result.duplicate || !links.length) setLinks(result.links);
      else
        setLinks([
          ...result.links.filter((l) => !links.some((x) => x.name === l.name)),
          ...links,
        ]);
      setDraft(result);
      const existing = result.report.payments;
      const rowKey = (p: Payments) =>
        JSON.stringify(
          p.rows
            .map((r) => [r.day, r.name, r.amount, r.units].join("|"))
            .sort(),
        );
      const replace = !!(
        result.duplicate &&
        payments &&
        existing &&
        rowKey(existing) !== rowKey(payments)
      );
      setPayments(
        replace && payments
          ? {
              ...payments,
              methods: payments.methods.map(
                (m) => existing?.methods.find((e) => e.name === m.name) ?? m,
              ),
            }
          : existing,
      );
      onSaved();
      setHistory((old) =>
        old
          ? [result.header, ...old.filter((h) => h.id !== result.header.id)]
          : null,
      );
      setNote(
        replace
          ? "Ya existe el mismo total de Ventas con otro detalle de pagos. Revisalo y guardá los cambios para reemplazar solo ese detalle."
          : result.duplicate && result.report.kind === "sales"
            ? "Ventas ya estaba guardado. Se conservan los medios de pago y la configuración guardada."
            : result.duplicate
              ? "Este informe ya estaba guardado. Se conservó una sola copia. Revisá los vínculos antes de actualizarlos."
              : "Informe guardado para los administradores de esta sucursal.",
      );
    });
  }
  function change(name: string, id: string, history?: HistoricalCost) {
    setLinks([
      ...links.filter((l) => l.name !== name),
      { name, id, ...(history && { history }) },
    ]);
    setEditing("");
    setEditingCost("");
    setNote(
      "Cambio aplicado al borrador. Guardá el informe para actualizar Rentabilidad.",
    );
  }
  if (!active) return null;
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Ventas de Fudo</h2>
            <p className="text-sm text-muted">
              Importá los dos Excel del mismo período, uno por vez. La carga
              actualiza los análisis sin mover caja ni stock.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="fudo-file"
              type="file"
              className="hidden"
              accept=".xlsx"
              aria-label="Archivo Excel de Fudo"
              onChange={(e) => {
                const input = e.currentTarget,
                  file = input.files?.[0];
                input.value = "";
                if (file && !dirty && !editingCost)
                  void load(async () => {
                    const { readFudoFile } =
                      await import("@/modules/fudo/workbook");
                    const report = await readFudoFile(file);
                    show({ report, links: [] });
                    setNote(
                      "Vista previa local. Guardá el informe para consultarlo desde otros dispositivos.",
                    );
                  });
              }}
            />
            <Button
              disabled={dirty || !!editingCost}
              variant={draft ? "outline" : "default"}
              onClick={() => document.getElementById("fudo-file")?.click()}
            >
              <FileSpreadsheet size={18} />
              Abrir Excel
            </Button>
            {dirty && (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (draft?.header) {
                      setLinks(draft.links);
                      setPayments(draft.report.payments);
                    } else setDraft(null);
                    setEditing("");
                    setEditingCost("");
                    setNote("");
                    setError("");
                  }}
                >
                  {draft?.header ? "Descartar cambios" : "Descartar informe"}
                </Button>
                <Button disabled={!!editingCost} onClick={save}>
                  {draft?.header ? "Guardar cambios" : "Guardar informe"}
                </Button>
              </>
            )}
          </div>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>
            En Fudo, exportá <strong>Productos</strong> (hoja Detalle) y{" "}
            <strong>Ventas</strong> (hojas Evolución de ventas y Medios de pago)
            en formato .xlsx. Usá las mismas fechas en ambos archivos. Podés
            importar el mes completo.
          </li>
          <li>
            Elegí <strong>Abrir Excel</strong>, revisá las cantidades y los
            productos vinculados y pulsá <strong>Guardar informe</strong>.
            Repetí con el segundo archivo.
          </li>
          <li>
            Elegí el período en Rentabilidad. Si se superponen informes del
            mismo tipo, se toma la última versión de cada día. Ventas completa
            los tickets si coinciden los días. El Plan de compras mantiene su
            base semanal.
          </li>
        </ol>
        {history?.length ? (
          <label className="grid gap-1 text-sm font-medium">
            Informes guardados
            <Select
              className="form-control w-full min-w-0"
              disabled={dirty || !!editingCost}
              value={draft?.header?.id ?? ""}
              onChange={(e) => {
                const id = e.target.value;
                if (id)
                  void load(async () =>
                    show(await request<SavedReport>(branchId, id)),
                  );
              }}
            >
              <option value="" disabled>
                Elegí un informe
              </option>
              {history.map((h) => (
                <option key={h.id} value={h.id}>
                  {caption(h)}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        <p className="text-xs leading-relaxed text-muted">
          El Excel se lee en este dispositivo. Al guardar se conserva el detalle
          de productos o los totales por hora y medio de pago. Acá podés
          consultar cada informe por separado.
        </p>
        {busy && (
          <p role="status" className="text-sm">
            Procesando informe…
          </p>
        )}
        {note && (
          <p role="status" className="text-sm font-medium text-blue">
            {note}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}{" "}
            {history === null && (
              <button
                className="underline"
                onClick={() => {
                  setError("");
                  setRetry(retry + 1);
                }}
              >
                Reintentar
              </button>
            )}
          </p>
        )}
      </section>
      {configError ? (
        <p className="text-sm text-amber-900">
          No se pudo consultar la configuración del posnet.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => setRetry(retry + 1)}
          >
            Reintentar
          </button>
        </p>
      ) : (
        terminal !== undefined && (
          <TerminalEditor
            record={terminal}
            key={branchId + "-" + (terminal?.revision ?? 0)}
            save={(data) =>
              void load(async () => {
                const result = await request<TerminalRecord>(
                  branchId,
                  undefined,
                  data,
                  undefined,
                  true,
                );
                setTerminal(result);
                onSaved();
                setNote(
                  "Configuración de Openpay guardada. Rentabilidad se recalculó para esta sucursal.",
                );
              })
            }
          />
        )
      )}
      {draft && totals && (
        <section className={panel}>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 className="text-lg font-bold">
              {products ? "Productos vendidos" : "Evolución de ventas"}
            </h2>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-sm">
                Desde
                <Input
                  type="date"
                  disabled={!!editingCost}
                  className="h-11"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setStock({});
                  }}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Hasta
                <Input
                  type="date"
                  disabled={!!editingCost}
                  className="h-11"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setStock({});
                  }}
                />
              </label>
              {(from || to) && (
                <Button
                  variant="ghost"
                  disabled={!!editingCost}
                  onClick={() => {
                    setFrom("");
                    setTo("");
                    setStock({});
                  }}
                >
                  Todo el período
                </Button>
              )}
            </div>
          </div>
          {!totals.units ? (
            <p role="status" className="text-sm">
              {from && to && from > to
                ? "La fecha inicial debe ser anterior o igual a la final."
                : "No hay ventas en ese período."}
            </p>
          ) : (
            <>
              <p className="text-sm text-muted">
                {date(totals.from)} al {date(totals.to)} · {totals.days}{" "}
                {totals.days === 1 ? "día con ventas" : "días con ventas"}
              </p>
              <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Stat
                  label="Facturación informada"
                  value={pesos(totals.amount)}
                  highlight
                />
                <div className="rounded-[9px] bg-slate-50 p-3">
                  <dt className="text-xs text-muted">
                    {products ? "Unidades vendidas" : "Ventas"}
                  </dt>
                  <dd className="mt-1 text-lg font-bold">
                    {quantity(String(totals.units))}
                  </dd>
                </div>
                <Stat
                  label={
                    products ? "Precio medio por unidad" : "Ticket promedio"
                  }
                  value={cents(
                    roundedDivision(
                      BigInt(totals.amount),
                      BigInt(totals.units),
                    ),
                  )}
                />
                <Stat
                  label="Promedio por día con ventas"
                  value={cents(
                    roundedDivision(BigInt(totals.amount), BigInt(totals.days)),
                  )}
                />
              </dl>
              {products ? (
                <>
                  <PeriodSales
                    key={[
                      totals.from,
                      totals.to,
                      totals.units,
                      totals.amount,
                    ].join("/")}
                    totals={totals}
                    target={target}
                  />
                  <div className="space-y-2 border-t border-line pt-3 text-sm">
                    <h3 className="font-bold">Costos y precios · {scenario}</h3>
                    <details className="py-1">
                      <summary className="cursor-pointer font-semibold text-blue">
                        Ajustar canal, margen y gastos
                      </summary>
                      <div className="mt-2">{controls}</div>
                    </details>
                    {scenarios}
                    <div hidden={!usage}>
                      <FudoConsumption
                        usage={usage ?? { rows: [], covered: 0, skipped: [] }}
                        units={totals.units}
                        draft={stock}
                        onChange={setStock}
                        bucketLiters={bucketLiters}
                      />
                    </div>
                    {blocked && (
                      <p role="alert">
                        Revisá los errores del costeo antes de comparar precios.
                      </p>
                    )}
                    <p>
                      Hay costo para {impact.covered} de {totals.units}{" "}
                      unidades. Las sugerencias cubren {impact.priced}. Se usan
                      las recetas y opciones seleccionadas en Kybo.
                      {historical > 0 &&
                        " Los costos históricos solo se usan para el resultado y el equilibrio del informe. No proyectan compras ni precios."}
                    </p>
                    <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                      <Stat
                        label={
                          historical
                            ? "Costo de unidades vendidas"
                            : "Reposición de unidades costeadas"
                        }
                        value={impact.cost}
                      />
                      <Stat
                        label="Ventas con sugerencia"
                        value={impact.baseline}
                      />
                      <Stat
                        label="A precios sugeridos"
                        value={impact.suggested}
                      />
                      <Stat
                        label="Cambio en facturación"
                        value={impact.difference}
                      />
                    </dl>
                    <p className="text-xs text-muted">
                      La comparación mantiene la cantidad vendida y usa solo las
                      filas con sugerencia. La diferencia es facturación bruta
                      simulada. La ganancia histórica requiere los costos de
                      aquel momento.
                    </p>
                  </div>
                  <section
                    aria-label="Punto de equilibrio"
                    className="space-y-3 rounded-[9px] border border-line p-3 text-sm"
                  >
                    <h3 className="font-bold">
                      Equilibrio con precios históricos de Fudo
                    </h3>
                    {!equilibrium ? (
                      <p>
                        Vinculá productos con costo y completá gastos del mes,
                        IVA, IIBB y comisión para estimar el equilibrio.
                      </p>
                    ) : (
                      <>
                        <p>
                          Con los importes cobrados en el período y los costos
                          de reposición actuales, el aporte después de IVA, IIBB
                          y comisión es del{" "}
                          <strong>{quantity(equilibrium.ratio)} %</strong> sobre{" "}
                          {money(equilibrium.gross)} de ventas con datos (
                          {equilibrium.units} de {totals.units} unidades). La
                          proyección supone que se mantiene esa mezcla de ventas
                          y ese porcentaje para el resto.
                        </p>
                        {equilibrium.revenue === null ? (
                          <p className="text-red-700">
                            Con este aporte, vender más no alcanza para cubrir
                            los gastos.
                          </p>
                        ) : (
                          <>
                            <div className="grid gap-3 sm:grid-cols-3">
                              <CostField
                                label="Ticket objetivo ($)"
                                value={ticket}
                                onChange={setTicket}
                                placeholder="Importe por venta"
                              />
                              <CostField
                                label="Tickets previstos al mes"
                                value={monthlyTickets}
                                onChange={setMonthlyTickets}
                                integer
                                placeholder="Cantidad de ventas"
                              />
                              <CostField
                                label="Días abiertos al mes"
                                value={openDays}
                                onChange={setOpenDays}
                                integer
                                placeholder="De 1 a 31"
                              />
                            </div>
                            {((ticket && !target) ||
                              (monthlyTickets && !planned) ||
                              (openDays && (!days || days > 31))) && (
                              <p role="alert" className="text-red-700">
                                Revisá el ticket, la cantidad entera de ventas y
                                los días de apertura (1 a 31).
                              </p>
                            )}
                            <dl className="grid gap-2 sm:grid-cols-3">
                              <Stat
                                label="Facturación de equilibrio"
                                value={equilibrium.revenue}
                                highlight
                              />
                              <div className="rounded-[9px] bg-slate-50 p-3">
                                <dt className="text-xs text-muted">
                                  Tickets necesarios al mes
                                </dt>
                                <dd className="mt-1 text-lg font-bold">
                                  {equilibrium.tickets === null
                                    ? "Pendiente"
                                    : quantity(equilibrium.tickets)}
                                </dd>
                                {equilibrium.tickets !== null &&
                                  days !== null &&
                                  days <= 31 && (
                                    <dd className="text-xs">
                                      {quantity(
                                        (
                                          (BigInt(equilibrium.tickets) +
                                            BigInt(days) -
                                            1n) /
                                          BigInt(days)
                                        ).toString(),
                                      )}{" "}
                                      tickets por día
                                    </dd>
                                  )}
                              </div>
                              <Stat
                                label="Ticket mínimo con esas ventas"
                                value={equilibrium.minimumTicket}
                              />
                            </dl>
                            <p className="text-xs text-muted">
                              Cada ticket puede incluir varios productos. Los
                              objetivos son simulaciones y se conservan mientras
                              tengas abierta esta página.
                            </p>
                          </>
                        )}
                      </>
                    )}
                  </section>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <p className="font-semibold">
                      {matched.length - unresolved - historical} de{" "}
                      {matched.length} productos vinculados
                      {historical > 0 &&
                        " · " + historical + " con costo histórico"}
                    </p>
                    <label className="inline-flex min-h-11 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={unlinked}
                        disabled={!!editingCost}
                        onChange={(e) => setUnlinked(e.target.checked)}
                      />
                      Solo pendientes ({unresolved})
                    </label>
                  </div>
                  <div className="divide-y divide-line">
                    {matched
                      .filter((r) => !unlinked || (!r.id && !r.history))
                      .map((row) => {
                        const analysis = analyzed.get(row.id);
                        const current = options.find((p) => p.id === row.id);
                        const cost =
                          row.history?.cost ?? analysis?.advice.cost ?? null;
                        return (
                          <div
                            key={row.name}
                            className="grid min-w-0 gap-3 py-3 text-sm lg:grid-cols-[minmax(200px,1.4fr)_2fr]"
                          >
                            <div className="min-w-0">
                              <p className="font-bold break-words">
                                {row.name}
                              </p>
                              {row.history && (
                                <p className="mt-1 text-sm text-muted">
                                  Costo histórico
                                  {row.history.estimated ? " estimado" : ""} ·
                                  IVA {quantity(row.history.vatRate)} %
                                  {row.history.note && (
                                    <span className="block break-words">
                                      {row.history.note}
                                    </span>
                                  )}
                                </p>
                              )}
                              {editingCost === row.name ? (
                                <HistoricalCostEditor
                                  name={row.name}
                                  initial={row.history}
                                  onCancel={() => setEditingCost("")}
                                  onApply={(value) =>
                                    change(row.name, "", value)
                                  }
                                />
                              ) : editing === row.name ? (
                                <SearchCombobox
                                  id={"match-" + matched.indexOf(row)}
                                  label={"Producto de Kybo para " + row.name}
                                  value={row.id}
                                  selectedLabel={current?.name ?? ""}
                                  options={options}
                                  onSearch={() => {}}
                                  onChange={(id) => change(row.name, id)}
                                  placeholder="Elegí el producto"
                                />
                              ) : (
                                <div className="flex flex-wrap items-center gap-x-4">
                                  <button
                                    type="button"
                                    disabled={!!editingCost}
                                    className="min-h-11 text-left font-medium text-blue underline"
                                    onClick={() => setEditing(row.name)}
                                  >
                                    {current
                                      ? current.name + " · Cambiar"
                                      : "Vincular con Kybo"}
                                  </button>
                                  {!current && (
                                    <button
                                      type="button"
                                      disabled={!!editingCost}
                                      onClick={() => {
                                        setEditing("");
                                        setEditingCost(row.name);
                                      }}
                                      className="min-h-11 text-left font-medium text-blue underline"
                                    >
                                      {row.history
                                        ? "Editar costo histórico"
                                        : "Cargar costo histórico"}
                                    </button>
                                  )}
                                  {row.history && (
                                    <button
                                      type="button"
                                      disabled={!!editingCost}
                                      className="min-h-11 text-red-800"
                                      onClick={() => change(row.name, "")}
                                    >
                                      Quitar costo
                                    </button>
                                  )}
                                </div>
                              )}
                              {editing === row.name && (
                                <div className="flex gap-3">
                                  <button
                                    className="min-h-11 font-medium"
                                    onClick={() => setEditing("")}
                                  >
                                    Cancelar
                                  </button>
                                  {current && (
                                    <button
                                      className="min-h-11 text-red-700"
                                      onClick={() => change(row.name, "")}
                                    >
                                      Desvincular
                                    </button>
                                  )}
                                </div>
                              )}
                              {current && !analysis && !blocked && (
                                <p className="text-xs text-amber-900">
                                  No disponible en este canal.
                                </p>
                              )}
                              {analysis &&
                                analysis.recipe.references.length > 0 && (
                                  <p className="text-xs text-amber-900">
                                    Con costos de referencia
                                  </p>
                                )}
                            </div>
                            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                              {[
                                [
                                  row.units + " unid.",
                                  money(pesos(row.amount)),
                                ],
                                [
                                  "Venta media",
                                  money(
                                    cents(
                                      roundedDivision(
                                        BigInt(row.amount),
                                        BigInt(row.units),
                                      ),
                                    ),
                                  ),
                                ],
                                ["Costo unitario", money(cost)],
                              ].map(([label, value]) => (
                                <div key={label}>
                                  <dt className="text-xs text-muted">
                                    {label}
                                  </dt>
                                  <dd className="mt-1 font-semibold tabular-nums">
                                    {value}
                                  </dd>
                                </div>
                              ))}
                              <div>
                                <dt className="text-xs text-muted">
                                  Precio sugerido
                                </dt>
                                <dd>
                                  {analysis ? (
                                    <button
                                      onClick={() => open(row.id)}
                                      className="min-h-11 font-semibold text-blue underline"
                                      aria-label={"Ver receta de " + row.name}
                                    >
                                      {analysis.advice.suggestedFinal
                                        ? money(analysis.advice.suggestedFinal)
                                        : "Revisar receta"}
                                    </button>
                                  ) : (
                                    "—"
                                  )}
                                </dd>
                              </div>
                            </dl>
                          </div>
                        );
                      })}
                  </div>
                </>
              ) : (
                <>
                  <PaymentPanel
                    payments={payments}
                    report={draft.report}
                    config={configError ? undefined : terminal?.settings}
                    onChange={setPayments}
                    from={from}
                    to={to}
                  />
                  <p className="text-sm">
                    La hora de mayor facturación fue {totals.groups[0].name} con{" "}
                    <strong>{money(pesos(totals.groups[0].amount))}</strong>.
                    Para analizar por receta abrí el reporte de Productos.
                  </p>
                  <TotalsTable
                    title="Por hora"
                    rows={totals.groups}
                    units="Ventas"
                  />
                </>
              )}
              <details>
                <summary className="cursor-pointer font-semibold">
                  Detalle por día
                </summary>
                <TotalsTable
                  title="Fecha"
                  rows={totals.daily.map((row) => ({
                    ...row,
                    name: date(row.name),
                  }))}
                  units={products ? "Unidades" : "Ventas"}
                />
              </details>
            </>
          )}
        </section>
      )}
    </fieldset>
  );
}
function TotalsTable({
  title,
  rows,
  units,
}: {
  title: string;
  rows: ReturnType<typeof summarizeReport>["groups"];
  units: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="p-2 text-left">{title}</th>
            <th className={cell}>{units}</th>
            <th className={cell}>Facturación</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-line">
              <td className="p-2">{r.name}</td>
              <td className={cell}>{r.units}</td>
              <td className={cell}>{money(pesos(r.amount))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
