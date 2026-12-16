"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { Select } from "@/components/ui/select";
import { useUrlQuery } from "@/components/ui/use-query-state";
import {
  historyRangeFromQuery,
  historyRangeSchema,
  historyRowsMatching,
  recentHistoryRange,
} from "@/modules/daily-inventory/history-filters";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { money } from "@/lib/number-format";
import {
  formatTransferAmount,
  transferEntryUnit,
} from "@/modules/transfers/quantities";
import {
  historyRow,
  summarizeCountReview,
} from "@/modules/daily-inventory/comparison";
import { ResultSummary, SeverityBadge } from "./result";
import { CountHistoryTable } from "./history-table";
import {
  CountFields,
  emptyQuantity,
  totalAmount,
  type QuantityDraft,
} from "./count-fields";
import { CountPolicies } from "./count-policies";
import type {
  CountDetail,
  CountPhase,
  CountCatalog,
  CountHistoryRange,
  CountHistoryRow,
  CountWorkspace,
} from "@/modules/daily-inventory/types";

const labels: Record<string, string> = {
  receipt: "Compras",
  sale_consume: "Ventas",
  direct_dispatch: "Despachos",
  waste: "Mermas",
  production: "Producción",
  production_review: "Revisión de producción",
  transfer: "Transferencias",
  return: "Devoluciones",
  internal_use: "Consumo interno",
  opening: "Apertura de libro (sin efecto físico)",
  count: "Ajustes de libro (sin efecto físico)",
  reassign: "Reasignaciones",
};
const formatAmount = (value: string | null, unit: string) =>
  value === null ? "—" : formatTransferAmount(value, unit);
const formatDate = (date: string) => date.split("-").reverse().join("/");
const endpoint = "/api/inventory/daily-controls";
const phaseLabel = (phase: CountPhase) =>
  phase === "opening" ? "Apertura" : "Cierre";

function SavedCount({
  detail,
  timeZone,
}: {
  detail: CountDetail;
  timeZone: string;
}) {
  const review = detail.review;
  const rows = new Map(review?.rows.map((row) => [row.itemId, row]));
  const comparison = review ? summarizeCountReview(review) : null;
  const differentItems = new Set(
    review?.rows
      .filter(
        (row) =>
          row.severity === "critical" ||
          row.severity === "warning" ||
          (row.difference !== null && Number(row.difference) !== 0),
      )
      .map((row) => row.itemId),
  );
  const [onlyDifferences, setOnlyDifferences] = useState(
    differentItems.size > 0,
  );
  const visibleEntries = onlyDifferences
    ? detail.entries.filter((item) => differentItems.has(item.itemId))
    : detail.entries;
  return (
    <div className="space-y-4">
      <div className="rounded-[13px] border border-line bg-white p-4">
        <div className="font-bold text-emerald-700">Control registrado</div>
        <p className="mt-1 text-sm text-muted">
          {phaseLabel(detail.summary.phase)} ·{" "}
          {formatDate(detail.summary.businessDate)} ·{" "}
          {new Intl.DateTimeFormat("es-AR", {
            timeZone,
            timeStyle: "short",
          }).format(new Date(detail.summary.submittedAt))}{" "}
          · {detail.summary.actorName}
        </p>
      </div>
      {review && (
        <div className="rounded-[13px] border border-line bg-white p-4">
          <h2 className="font-bold">
            Diferencias de inventario · {phaseLabel(detail.summary.phase)}
          </h2>
          {review.previousDate && comparison ? (
            <>
              <p className="mt-2 text-sm text-muted">
                {detail.summary.phase === "opening"
                  ? "Compara con el último cierre registrado y los movimientos posteriores."
                  : "Compara con la apertura de esta jornada y los movimientos posteriores."}
              </p>
              <div className="mt-3">
                <ResultSummary result={detail.result} />
              </div>
              <div className="mt-4 flex flex-wrap gap-8">
                <div>
                  <p className="text-sm text-muted">Insumos con faltantes</p>
                  <p className="text-2xl font-bold tabular-nums text-red-700">
                    {comparison.missingCount}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted">Insumos con sobrantes</p>
                  <p className="text-2xl font-bold tabular-nums text-amber-800">
                    {comparison.excessCount}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted">
                    Valor estimado de faltantes
                  </p>
                  <p className="text-2xl font-bold tabular-nums">
                    {comparison.missingCount > 0 &&
                    comparison.missingCostCount === comparison.missingCount
                      ? "Sin costo"
                      : money(comparison.estimatedLoss)}
                  </p>
                  {comparison.missingCostCount > 0 && (
                    <p className="text-sm text-muted">
                      Hay faltantes sin costo registrado.
                    </p>
                  )}
                </div>
              </div>
              {comparison.missingCount + comparison.excessCount > 0 && (
                <p className="mt-3 text-sm font-semibold">
                  {comparison.outsideToleranceCount} insumos fuera de
                  tolerancia.
                </p>
              )}
              {comparison.uncomparedCount > 0 && (
                <p className="mt-3 text-sm text-muted">
                  {comparison.uncomparedCount} insumos sin referencia previa.
                </p>
              )}
              <p className="mt-3 text-sm text-muted">
                Los ajustes de libro no se suman al conteo físico previo. Si
                hubo operaciones durante el conteo, revisá las diferencias. No
                representan por sí solas una sustracción.
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">
              No hay un control de referencia para esta etapa. El conteo
              guardado sirve como referencia para la siguiente etapa.
            </p>
          )}
        </div>
      )}
      {review && differentItems.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">
            {onlyDifferences
              ? `${differentItems.size} insumos con diferencias`
              : `${detail.entries.length} insumos registrados`}
          </span>
          <Button
            type="button"
            variant="outline"
            aria-pressed={onlyDifferences}
            onClick={() => setOnlyDifferences((previous) => !previous)}
          >
            {onlyDifferences ? "Ver todos los insumos" : "Solo diferencias"}
          </Button>
        </div>
      )}
      {detail.entries.length > 0 && (
        <div className="overflow-hidden rounded-[13px] border border-line bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Insumo</TableHead>
                <TableHead>Unidad</TableHead>
                {review && (
                  <>
                    <TableHead className="text-right">Anterior</TableHead>
                    <TableHead className="text-right">Esperado</TableHead>
                  </>
                )}
                <TableHead className="text-right">Contado</TableHead>
                {review && (
                  <>
                    <TableHead className="text-right">Diferencia</TableHead>
                    <TableHead>Desviación / estado</TableHead>
                    <TableHead className="text-right">Faltante ($)</TableHead>
                    <TableHead>Movimientos</TableHead>
                  </>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleEntries.map((item) => {
                const row = rows.get(item.itemId);
                return (
                  <TableRow key={item.itemId}>
                    <TableCell className="whitespace-normal font-medium">
                      {item.name}
                      {item.measurement && (
                        <div className="space-y-0.5 text-xs font-normal text-muted">
                          {item.measurement.config.method === "deli" ? (
                            <div>
                              {item.measurement.draft.pieces} piezas cerradas ·{" "}
                              {item.measurement.draft.sealedKg} kg cerradas ·{" "}
                              {item.measurement.draft.openKg} kg abiertas ·{" "}
                              {item.measurement.draft.slicedKg} kg feteados
                            </div>
                          ) : (
                            <>
                              {item.measurement.presentations
                                .filter((pack) =>
                                  item.measurement?.draft.packs[
                                    pack.id
                                  ]?.trim(),
                                )
                                .map((pack) => (
                                  <div key={pack.id}>
                                    {item.measurement!.draft.packs[pack.id]} ×{" "}
                                    {pack.name}
                                  </div>
                                ))}
                              {item.measurement.draft.grossKg && (
                                <div>
                                  {item.measurement.draft.openContainers} tachos
                                  abiertos · {item.measurement.draft.grossKg} kg
                                  bruto
                                </div>
                              )}
                              {item.measurement.draft.loose && (
                                <div>
                                  Suelto: {item.measurement.draft.loose}{" "}
                                  {item.baseUnit}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {transferEntryUnit(item.baseUnit)?.symbol}
                    </TableCell>
                    {review && (
                      <>
                        <TableCell className="text-right tabular-nums">
                          {formatAmount(
                            row?.previousQuantity ?? null,
                            item.baseUnit,
                          )}
                          {row?.previousDate && (
                            <div className="text-xs text-muted">
                              {formatDate(row.previousDate)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatAmount(
                            row?.expectedQuantity ?? null,
                            item.baseUnit,
                          )}
                        </TableCell>
                      </>
                    )}
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(item.quantity, item.baseUnit)}
                    </TableCell>
                    {review && (
                      <>
                        <TableCell
                          className={`text-right font-semibold tabular-nums ${row?.severity === "critical" ? "text-red-700" : row?.severity === "warning" ? "text-amber-800" : ""}`}
                        >
                          {formatAmount(row?.difference ?? null, item.baseUnit)}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {row && (
                            <>
                              <SeverityBadge severity={row.severity} />
                              <div className="mt-1 font-semibold tabular-nums">
                                {row.deviationPercent === null
                                  ? row.expectedQuantity !== null &&
                                    Number(row.expectedQuantity) <= 0
                                    ? "Revisar stock teórico"
                                    : "—"
                                  : `${Number(row.deviationPercent).toLocaleString("es-AR", { maximumFractionDigits: 2 })}%`}
                              </div>
                              {row.thresholds && (
                                <p className="text-xs text-muted">
                                  {detail.summary.phase === "opening" ? (
                                    <>
                                      Precisión ≤{" "}
                                      {formatAmount(
                                        row.tolerance,
                                        item.baseUnit,
                                      )}{" "}
                                      {transferEntryUnit(item.baseUnit)?.symbol}
                                    </>
                                  ) : (
                                    <>
                                      Normal ≤{" "}
                                      {Number(
                                        row.thresholds.normalPercent,
                                      ).toLocaleString("es-AR")}
                                      %
                                    </>
                                  )}
                                  {" · "}Crítico &gt;{" "}
                                  {Number(
                                    row.thresholds.criticalPercent,
                                  ).toLocaleString("es-AR")}
                                  %
                                  {row.thresholds.criticalQuantity !== null && (
                                    <>
                                      {" "}
                                      o ≥{" "}
                                      {formatAmount(
                                        row.thresholds.criticalQuantity,
                                        item.baseUnit,
                                      )}{" "}
                                      {transferEntryUnit(item.baseUnit)?.symbol}
                                    </>
                                  )}
                                </p>
                              )}
                            </>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row?.difference?.startsWith("-")
                            ? money(row.estimatedLoss)
                            : "—"}
                        </TableCell>
                        <TableCell className="min-w-36 whitespace-normal text-sm text-muted">
                          {row?.previousQuantity === null
                            ? "Sin referencia"
                            : Object.entries(row?.movements ?? {}).map(
                                ([action, amount]) => (
                                  <div key={action}>
                                    {labels[action] ?? action}:{" "}
                                    {formatAmount(amount, item.baseUnit)}
                                  </div>
                                ),
                              )}
                        </TableCell>
                      </>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function HistoryDateControls({
  range,
  today,
  onChange,
}: {
  range: CountHistoryRange;
  today: string;
  onChange: (range: CountHistoryRange) => void;
}) {
  const [draft, setDraft] = useState(range);
  const valid =
    historyRangeSchema.safeParse(draft).success && draft.dateTo <= today;
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onChange(draft);
      }}
    >
      <label className="space-y-1 text-sm font-medium">
        <span className="block">Desde</span>
        <Input
          type="date"
          className="h-11 bg-white"
          required
          max={today}
          value={draft.dateFrom}
          onChange={(event) =>
            setDraft((previous) => ({
              ...previous,
              dateFrom: event.target.value,
            }))
          }
        />
      </label>
      <label className="space-y-1 text-sm font-medium">
        <span className="block">Hasta</span>
        <Input
          type="date"
          className="h-11 bg-white"
          required
          max={today}
          value={draft.dateTo}
          onChange={(event) =>
            setDraft((previous) => ({
              ...previous,
              dateTo: event.target.value,
            }))
          }
        />
      </label>
      <Button type="submit" variant="outline" disabled={!valid}>
        Aplicar
      </Button>
      {[7, 30].map((days) => (
        <Button
          type="button"
          key={days}
          variant="outline"
          onClick={() => {
            const next = recentHistoryRange(today, days);
            setDraft(next);
            onChange(next);
          }}
        >
          Últimos {days} días
        </Button>
      ))}
      {!valid && (
        <p role="alert" className="text-sm text-red-700">
          Revisá el rango de fechas.
        </p>
      )}
    </form>
  );
}

export function DailyInventoryManager({
  initial,
  actorId,
  branchId,
  timeZone,
}: {
  initial: CountWorkspace;
  actorId: string;
  branchId: string;
  timeZone: string;
}) {
  const [current, setCurrent] = useState(initial.current);
  const [records, setRecords] = useState<CountDetail[]>(
    [initial.opening, initial.current].filter(
      (row): row is CountDetail => row !== null,
    ),
  );
  const [phase, setPhase] = useState<CountPhase>(initial.phase);
  const [controlDate, setControlDate] = useState(initial.today);
  const [starting, setStarting] = useState(false);
  const [draft, setDraft] = useState<Record<string, QuantityDraft>>({});
  const [catalog, setCatalog] = useState<CountCatalog>({
    items: initial.items,
    policies: initial.policies,
  });
  const [search, setSearch] = useState("");
  const { query, updateQuery } = useUrlQuery();
  const range = historyRangeFromQuery(query, initial.today);
  const rangeKey = range.dateFrom + ":" + range.dateTo;
  const [historyResult, setHistoryResult] = useState({
    key: initial.historyRange.dateFrom + ":" + initial.historyRange.dateTo,
    range: initial.historyRange,
    rows: initial.history,
    error: "",
  });
  const responsible = query.get("responsible") ?? "";
  const requestedStatus = query.get("status");
  const status =
    ["normal", "warning", "critical", "uncompared"].includes(
      requestedStatus ?? "",
    ) ||
    (initial.canReview &&
      (requestedStatus === "different" || requestedStatus === "equal"))
      ? (requestedStatus ?? "")
      : "";
  const tab =
    initial.canReview && query.get("tab") === "settings"
      ? "settings"
      : query.get("tab") === "history"
        ? "history"
        : query.get("tab") === "today"
          ? "today"
          : initial.canReview && initial.history.length
            ? "history"
            : "today";
  const loadingHistory = historyResult.key !== rangeKey;
  const saved = records
    .filter(
      (row) =>
        row.summary.businessDate >= historyResult.range.dateFrom &&
        row.summary.businessDate <= historyResult.range.dateTo,
    )
    .map(historyRow);
  const historyList = [
    ...saved,
    ...historyResult.rows.filter(
      (row) => !saved.some((record) => record.id === row.id),
    ),
  ].sort(
    (a, b) =>
      b.businessDate.localeCompare(a.businessDate) ||
      a.phase.localeCompare(b.phase),
  );
  const people = new Map(
    historyList.map((row) => [row.actorId, row.actorName]),
  );
  const visibleHistory = historyRowsMatching(
    historyList,
    responsible,
    status,
    initial.canReview,
  );
  const [history, setHistory] = useState<CountDetail | null>(null);
  const [reading, setReading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef<string | null>(null);
  const readSequence = useRef(0);
  const detailRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (history) detailRef.current?.scrollIntoView({ block: "start" });
  }, [history]);
  useEffect(() => {
    if (historyResult.key === rangeKey) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
    });
    fetch(`${endpoint}?${params}`, {
      headers: { "X-Kybo-Branch-Id": branchId },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (!controller.signal.aborted)
          setHistoryResult({
            key: rangeKey,
            range: { dateFrom: range.dateFrom, dateTo: range.dateTo },
            rows: data as CountHistoryRow[],
            error: "",
          });
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setHistoryResult((previous) => ({
            ...previous,
            key: rangeKey,
            error:
              failure instanceof Error
                ? failure.message
                : "No pudimos consultar los controles.",
          }));
      });
    return () => controller.abort();
  }, [rangeKey, range.dateFrom, range.dateTo, historyResult.key, branchId]);
  function changeRange(next: CountHistoryRange) {
    if (next.dateFrom === range.dateFrom && next.dateTo === range.dateTo) {
      if (historyResult.error) retryHistory();
      return;
    }
    updateQuery({ ...next, tab: "history" });
  }
  function retryHistory() {
    setHistoryResult((previous) => ({ ...previous, key: "", error: "" }));
  }
  const totals = new Map(
    catalog.items.map((item) => [
      item.itemId,
      totalAmount(item, draft[item.itemId]),
    ]),
  );
  const entered = catalog.items.filter(
    (item) => totals.get(item.itemId) !== null,
  ).length;
  const filtered = catalog.items.filter((item) =>
    item.name
      .toLocaleLowerCase("es-AR")
      .includes(search.trim().toLocaleLowerCase("es-AR")),
  );
  const branchHeaders = { "X-Kybo-Branch-Id": branchId };
  async function readHistory(date: string, stage: CountPhase) {
    const cached = records.find(
      (row) => row.summary.businessDate === date && row.summary.phase === stage,
    );
    if (cached) {
      ++readSequence.current;
      setHistory(cached);
      setHistoryError("");
      setReading(false);
      return;
    }
    const sequence = ++readSequence.current;
    setReading(true);
    setHistoryError("");
    try {
      const response = await fetch(
        `${endpoint}?date=${encodeURIComponent(date)}&phase=${stage}`,
        { headers: branchHeaders, cache: "no-store" },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (sequence === readSequence.current) setHistory(data);
    } catch (failure) {
      if (sequence === readSequence.current)
        setHistoryError(
          failure instanceof Error
            ? failure.message
            : "No pudimos consultar el control.",
        );
    } finally {
      if (sequence === readSequence.current) setReading(false);
    }
  }
  async function startSession(date: string, stage: CountPhase) {
    if (starting || saving) return;
    if (
      Object.keys(draft).length &&
      !window.confirm(
        "¿Cambiar de jornada? Se descartarán las cantidades sin guardar.",
      )
    )
      return;
    setStarting(true);
    setError("");
    try {
      const response = await fetch(
        `${endpoint}?catalog=1&date=${date}&phase=${stage}`,
        { headers: branchHeaders, cache: "no-store" },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setCatalog(data);
      setCurrent(null);
      setControlDate(date);
      setPhase(stage);
      setDraft({});
      setSearch("");
      requestId.current = null;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "No pudimos preparar el control.",
      );
    } finally {
      setStarting(false);
    }
  }
  async function save() {
    if (saving || entered !== catalog.items.length || !catalog.items.length)
      return;
    setSaving(true);
    setError("");
    requestId.current ??= crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { ...branchHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          date: controlDate,
          phase,
          actorId,
          requestId: requestId.current,
          quantities: catalog.items.map((item) => ({
            itemId: item.itemId,
            quantity: totals.get(item.itemId)!,
            measurement: draft[item.itemId]!,
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data)
        throw new Error(data?.error ?? "No se pudo confirmar el guardado.");
      setCurrent(data);
      if (initial.canReview && data.result?.criticalCount)
        window.dispatchEvent(new Event("kybo:inventory-control-changed"));
      setRecords((previous) => [
        data,
        ...previous.filter((row) => row.summary.id !== data.summary.id),
      ]);
      setDraft({});
      requestId.current = null;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "No pudimos guardar el control. Conservamos las cantidades.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-8 text-brand">
      <header>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          Control de Inventario Diario
        </h1>
        <p className="mt-1 text-sm text-muted">{formatDate(initial.today)}</p>
      </header>
      <Tabs.Root
        value={tab}
        onValueChange={(value) => updateQuery({ tab: value })}
      >
        <Tabs.List aria-label="Control de inventario">
          <Tabs.Trigger value="today">Control de hoy</Tabs.Trigger>
          <Tabs.Trigger value="history">Controles registrados</Tabs.Trigger>
          {initial.canReview && (
            <Tabs.Trigger value="settings">Configuración</Tabs.Trigger>
          )}
        </Tabs.List>
        <Tabs.Content value="today" className="space-y-4 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">
              {phaseLabel(phase)} · {formatDate(controlDate)}
            </h2>
            {current?.summary.phase === "opening" && (
              <Button
                variant="outline"
                disabled={starting}
                onClick={() => void startSession(controlDate, "closing")}
              >
                Comenzar cierre
              </Button>
            )}
            {initial.previousClosingDate &&
              controlDate === initial.today &&
              !records.some(
                (row) =>
                  row.summary.businessDate === initial.today &&
                  row.summary.phase === "opening",
              ) &&
              !records.some(
                (row) =>
                  row.summary.businessDate === initial.previousClosingDate &&
                  row.summary.phase === "closing",
              ) && (
                <Button
                  variant="outline"
                  disabled={starting || saving}
                  onClick={() =>
                    void startSession(initial.previousClosingDate!, "closing")
                  }
                >
                  Cerrar jornada anterior
                </Button>
              )}
            {controlDate !== initial.today && (
              <Button
                variant="outline"
                disabled={starting || saving}
                onClick={() => void startSession(initial.today, "opening")}
              >
                Ir a apertura de hoy
              </Button>
            )}
          </div>
          {current ? (
            <>
              {error && (
                <p role="alert" className="text-sm text-red-700">
                  {error}
                </p>
              )}
              <SavedCount
                key={current.summary.id}
                detail={current}
                timeZone={timeZone}
              />
              {!initial.canReview && (
                <Button
                  variant="outline"
                  onClick={() =>
                    updateQuery({
                      tab: "history",
                      responsible: null,
                      status: null,
                      ...(current.summary.businessDate < range.dateFrom ||
                      current.summary.businessDate > range.dateTo
                        ? {
                            dateFrom: current.summary.businessDate,
                            dateTo: current.summary.businessDate,
                          }
                        : {}),
                    })
                  }
                >
                  Ver resultado del control
                </Button>
              )}
            </>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
              className="space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold">
                    {entered} de {catalog.items.length} insumos contados
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {phase === "opening"
                      ? "Realizá el conteo antes de comenzar las ventas."
                      : "Realizá el conteo después de finalizar las ventas."}{" "}
                    Contá el stock físico e ingresá 0 si no queda nada.
                  </p>
                </div>
                <Input
                  className="h-11 max-w-xs bg-white"
                  aria-label="Buscar insumo"
                  placeholder="Buscar insumo…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
              <div className="overflow-hidden rounded-[13px] border border-line bg-white">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Insumo</TableHead>
                      {initial.canReview && (
                        <TableHead>Stock esperado</TableHead>
                      )}
                      <TableHead>Envases cerrados</TableHead>
                      <TableHead>Suelto / abierto</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((item) => (
                      <CountFields
                        key={item.itemId}
                        item={item}
                        draft={draft[item.itemId] ?? emptyQuantity()}
                        disabled={saving || starting}
                        showExpected={initial.canReview}
                        onChange={(value) => {
                          setDraft((previous) => ({
                            ...previous,
                            [item.itemId]: value,
                          }));
                          setError("");
                        }}
                      />
                    ))}
                  </TableBody>
                </Table>
                {!filtered.length && (
                  <p className="p-5 text-sm text-muted">
                    {catalog.items.length
                      ? "No se encontraron insumos."
                      : "No hay insumos previstos para contar hoy."}
                  </p>
                )}
              </div>
              {error && (
                <p
                  role="alert"
                  className="rounded-[9px] border border-red-200 bg-red-50 p-3 text-sm text-red-800"
                >
                  {error} Las cantidades ingresadas se conservan.
                </p>
              )}
              <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-[13px] border border-line bg-white p-4">
                <span className="text-sm font-medium">
                  {entered === catalog.items.length
                    ? "Control completo"
                    : `Faltan ${catalog.items.length - entered} insumos`}
                </span>
                <Button
                  type="submit"
                  size="lg"
                  disabled={
                    saving ||
                    starting ||
                    entered !== catalog.items.length ||
                    !catalog.items.length
                  }
                >
                  {saving ? "Guardando…" : "Guardar control"}
                </Button>
              </div>
            </form>
          )}
        </Tabs.Content>
        {initial.canReview && catalog.policies && (
          <Tabs.Content value="settings" className="space-y-4 pt-4">
            <CountPolicies
              policies={catalog.policies}
              branchId={branchId}
              onSaved={(next) => {
                if (controlDate === initial.today) setCatalog(next);
                else
                  setCatalog((previous) => ({
                    ...previous,
                    policies: next.policies,
                  }));
              }}
            />
          </Tabs.Content>
        )}
        <Tabs.Content value="history" className="space-y-4 pt-4">
          <HistoryDateControls
            key={rangeKey}
            range={range}
            today={initial.today}
            onChange={changeRange}
          />
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-40 space-y-1 text-sm font-medium">
              <span className="block">Responsable</span>
              <Select
                className="h-11 w-full rounded-[9px] border border-line bg-white px-3"
                value={responsible}
                onChange={(event) =>
                  updateQuery({ responsible: event.target.value || null })
                }
              >
                <option value="">Todos los responsables</option>
                {responsible && !people.has(responsible) && (
                  <option value={responsible}>
                    Responsable sin registros en el período
                  </option>
                )}
                {Array.from(people, ([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="min-w-40 space-y-1 text-sm font-medium">
              <span className="block">Estado</span>
              <Select
                className="h-11 w-full rounded-[9px] border border-line bg-white px-3"
                value={status}
                onChange={(event) =>
                  updateQuery({ status: event.target.value || null })
                }
                optionOrder="preserve"
              >
                <option value="">Todos los estados</option>
                <option value="normal">Normal</option>
                <option value="warning">Advertencia</option>
                <option value="critical">Crítico</option>
                <option value="uncompared">Sin referencia</option>
                {initial.canReview && (
                  <>
                    <option value="different">Con diferencias</option>
                    <option value="equal">Sin diferencias</option>
                  </>
                )}
              </Select>
            </label>
          </div>
          <div
            ref={listRef}
            className="flex scroll-mt-4 flex-wrap items-center justify-between gap-3"
          >
            <span className="text-sm font-semibold">
              {visibleHistory.length} controles registrados
            </span>
            {loadingHistory && (
              <span role="status" className="text-sm text-muted">
                Actualizando período…
              </span>
            )}
          </div>
          {!loadingHistory && historyResult.error && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-sm text-red-700">
                {historyResult.error} Se muestran los resultados anteriores.
              </p>
              <Button variant="outline" onClick={retryHistory}>
                Reintentar
              </Button>
            </div>
          )}
          <CountHistoryTable
            rows={visibleHistory}
            canReview={initial.canReview}
            timeZone={timeZone}
            selectedId={history?.summary.id}
            reading={reading}
            onSelect={(date, stage) => void readHistory(date, stage)}
          />
          {historyError && (
            <p role="alert" className="text-sm text-red-700">
              {historyError}
            </p>
          )}
          {history &&
          visibleHistory.some((row) => row.id === history.summary.id) ? (
            <div ref={detailRef} className="space-y-3 scroll-mt-4">
              <Button
                variant="outline"
                type="button"
                onClick={() =>
                  listRef.current?.scrollIntoView({ block: "start" })
                }
              >
                Volver al listado
              </Button>
              <SavedCount
                key={history.summary.id}
                detail={history}
                timeZone={timeZone}
              />
            </div>
          ) : null}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
