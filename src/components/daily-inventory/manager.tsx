"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { countSections } from "@/modules/daily-inventory/sections";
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
import Link from "next/link";
import { integer, safeQuantity } from "@/modules/inventory/decimal";
import {
  locationQuantity,
  countLocations,
  forCountLocation,
  isCountDepot,
} from "@/modules/daily-inventory/quantities";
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
  usesTaredScale,
  type QuantityDraft,
} from "./count-fields";
import { InitialStockApproval } from "./initial-stock";
import { CountPolicies } from "./count-policies";
import { canConsolidateWorkLocations } from "@/modules/daily-inventory/types";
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
  estimated_lids: "Tapas estimadas por ventas de vasos",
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
  for (const entry of detail.entries)
    if (entry.quantity === null) differentItems.add(entry.itemId);
  const [onlyDifferences, setOnlyDifferences] = useState(
    !!review && differentItems.size > 0,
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
        {detail.result?.saleChecks && (
          <p className="mt-2 text-sm font-semibold" role="status">
            Recuentos por ventas confirmados ·{" "}
            {detail.result.saleChecks.verified}
            {detail.result.saleChecks.pending > 0 && (
              <span className="block text-amber-800">
                Quedan {detail.result.saleChecks.pending} pendientes. Revisá los
                insumos sin contar, los pedidos reservados y los lotes antes del
                próximo control.
              </span>
            )}
          </p>
        )}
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
                  ? "Compara con el último cierre o conteo semanal y los movimientos posteriores."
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
      {detail.replenishment && detail.replenishment.length > 0 && (
        <section className="space-y-3 rounded-[13px] border border-line bg-white p-4">
          <h2 className="font-bold">Reposición al registrar el control</h2>
          <p className="text-sm text-muted">
            Sugerencias basadas en el conteo físico y las reglas de reposición.
            Los traslados se registran por separado; revisá la disponibilidad
            antes de ejecutarlos.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Insumo</TableHead>
                <TableHead>Destino</TableHead>
                <TableHead>Acción</TableHead>
                <TableHead className="text-right">Cantidad</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.replenishment.map((row) => (
                <TableRow key={row.itemId + ":" + row.locationName}>
                  <TableCell className="whitespace-normal font-medium">
                    {row.itemName}
                  </TableCell>
                  <TableCell>{row.locationName}</TableCell>
                  <TableCell className="whitespace-normal">
                    {row.kind === "transfer"
                      ? "Trasladar desde " + row.sources.join(", ")
                      : row.reviewSource || row.completePackUnavailable
                        ? "Revisar stock del depósito"
                        : row.kind === "production"
                          ? "Producir"
                          : "Comprar"}
                    {row.reviewSource && (
                      <div className="text-xs font-semibold text-amber-800">
                        Revisá la diferencia de stock del depósito antes de
                        comprar o completar el traslado.
                      </div>
                    )}
                    {row.completePackUnavailable && (
                      <div className="text-xs font-semibold text-amber-800">
                        No hay un grupo completo disponible para trasladar.
                      </div>
                    )}
                    {Number(row.remainingQuantity) > 0 && (
                      <div className="text-xs text-muted">
                        Faltaría abastecer{" "}
                        {formatTransferAmount(
                          row.remainingQuantity,
                          row.baseUnit,
                        )}{" "}
                        {transferEntryUnit(row.baseUnit)?.symbol}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatTransferAmount(row.quantity, row.baseUnit)}{" "}
                    {transferEntryUnit(row.baseUnit)?.symbol}
                    {row.transferPackQuantity && (
                      <div className="text-xs text-muted">
                        {(
                          integer(row.quantity) /
                          integer(row.transferPackQuantity)
                        ).toString()}{" "}
                        ×{" "}
                        {formatTransferAmount(
                          row.transferPackQuantity,
                          row.baseUnit,
                        )}{" "}
                        {transferEntryUnit(row.baseUnit)?.symbol}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Link
            className="inline-block text-sm font-semibold text-blue underline"
            href="/inventory/replenishment"
          >
            Ir a reposición y traslados
          </Link>
        </section>
      )}
      {review && differentItems.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">
            {onlyDifferences
              ? `${differentItems.size} insumos para revisar`
              : `${detail.entries.length} insumos registrados`}
          </span>
          <Button
            type="button"
            variant="outline"
            aria-pressed={onlyDifferences}
            onClick={() => setOnlyDifferences((previous) => !previous)}
          >
            {onlyDifferences
              ? "Ver todos los insumos"
              : "Diferencias y sin contar"}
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
                      {item.locationCounts?.map((location) => {
                        const difference = row?.locationDifferences?.find(
                          (entry) => entry.locationId === location.locationId,
                        );
                        return (
                          <div
                            key={location.locationId}
                            className="text-sm font-normal text-muted"
                          >
                            {location.locationName}:{" "}
                            {location.quantity === null ? (
                              <span className="font-bold text-amber-800">
                                No contado
                              </span>
                            ) : (
                              <>
                                {formatTransferAmount(
                                  location.quantity,
                                  item.baseUnit,
                                )}{" "}
                                {transferEntryUnit(item.baseUnit)?.symbol}
                              </>
                            )}
                            {location.measurement?.draft.note && (
                              <span className="block break-words">
                                {location.measurement.draft.note}
                              </span>
                            )}
                            {location.measurement?.draft.openFraction && (
                              <span className="ml-1 text-xs">
                                · {location.measurement.draft.openFraction} env.
                                abiertos estimados
                              </span>
                            )}
                            {difference?.difference != null &&
                              Number(difference.difference) !== 0 && (
                                <span className="ml-1 font-semibold text-amber-800">
                                  (
                                  {Number(difference.difference) > 0 ? "+" : ""}
                                  {formatTransferAmount(
                                    difference.difference,
                                    item.baseUnit,
                                  )}
                                  )
                                </span>
                              )}
                          </div>
                        );
                      })}
                      {row?.possibleTransfer && (
                        <p className="mt-1 text-sm font-semibold text-amber-800">
                          Posible traslado no registrado
                        </p>
                      )}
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
                                  {item.measurement.draft.openContainers}{" "}
                                  envases abiertos ·{" "}
                                  {item.measurement.draft.grossKg} kg{" "}
                                  {usesTaredScale(
                                    item.measurement.config.tareGrams,
                                  )
                                    ? "netos"
                                    : "brutos"}
                                </div>
                              )}
                              {item.measurement.draft.openFraction && (
                                <div>
                                  Envases abiertos estimados:{" "}
                                  {item.measurement.draft.openFraction}
                                </div>
                              )}
                              {item.measurement.draft.looseKg && (
                                <div>
                                  Suelto: {item.measurement.draft.looseKg} kg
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
                      {item.quantity === null
                        ? "NC"
                        : formatAmount(item.quantity, item.baseUnit)}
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
  const initialControl = records.find(
    (r) => r.initialStock && r.summary.businessDate === initial.today,
  );
  const [phase, setPhase] = useState<CountPhase>(initial.phase);
  const [controlDate, setControlDate] = useState(initial.today);
  const [starting, setStarting] = useState(false);
  const [draft, setDraft] = useState<Record<string, QuantityDraft>>({});
  const [catalog, setCatalog] = useState<CountCatalog>({
    items: initial.items,
    policies: initial.policies,
    locations: initial.locations,
  });
  const [search, setSearch] = useState("");
  const [selectedLocation, setSelectedLocation] = useState(
    initial.locations[0]?.id ?? "",
  );
  const locationId = catalog.locations.some(
    (location) => location.id === selectedLocation,
  )
    ? selectedLocation
    : (catalog.locations[0]?.id ?? "");
  const draftKey = (id: string, itemId: string) => id + ":" + itemId;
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
  const [consolidating, setConsolidating] = useState(false);
  const [consolidationError, setConsolidationError] = useState("");
  const consolidationRequest = useRef<string | null>(null);
  async function consolidate() {
    if (
      consolidating ||
      saving ||
      Object.keys(draft).length ||
      !window.confirm(
        "¿Unificar el stock de Barra y Cocina en Estación de Trabajo y conservar Depósito? Se registrará un traslado de inventario.",
      )
    )
      return;
    setConsolidating(true);
    setConsolidationError("");
    consolidationRequest.current ??= crypto.randomUUID();
    try {
      const response = await fetch(endpoint + "?consolidate=1", {
        method: "PATCH",
        headers: {
          "X-Kybo-Branch-Id": branchId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ requestId: consolidationRequest.current }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      window.location.reload();
    } catch (failure) {
      setConsolidationError(
        failure instanceof Error
          ? failure.message
          : "No pudimos consolidar las ubicaciones.",
      );
      setConsolidating(false);
    }
  }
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
  const countedByLocation = new Map<string, number>();
  const packaging = new Map<string, { cup?: number; lid?: number }>();
  const pending = new Map<string, string>();
  const totals = new Map(
    catalog.items.map((item) => {
      let sum = 0n;
      let skipped = false;
      const required = countLocations(item, catalog.locations);
      let complete = required.length > 0;
      for (const location of required) {
        const value = draft[draftKey(location.id, item.itemId)];
        if (!value) {
          if (!pending.has(location.id)) pending.set(location.id, item.itemId);
          complete = false;
          continue;
        }
        try {
          const quantity = locationQuantity(
            forCountLocation(item, location.name),
            value,
            location.name,
          );
          if (quantity === null) skipped = true;
          else sum += integer(quantity);
          if (item.packaging500 && quantity !== null) {
            const pair = packaging.get(location.id) ?? {};
            pair[item.packaging500] = Number(quantity);
            packaging.set(location.id, pair);
          }
          countedByLocation.set(
            location.id,
            (countedByLocation.get(location.id) ?? 0) + 1,
          );
        } catch {
          if (!pending.has(location.id)) pending.set(location.id, item.itemId);
          complete = false;
        }
      }
      try {
        return [
          item.itemId,
          !complete
            ? undefined
            : skipped
              ? null
              : formatTransferAmount(safeQuantity(sum), item.baseUnit),
        ] as const;
      } catch {
        return [item.itemId, undefined] as const;
      }
    }),
  );
  const entered = catalog.items.filter(
    (item) => totals.get(item.itemId) !== undefined,
  ).length;
  const skipped = catalog.items.filter(
    (item) => totals.get(item.itemId) === null,
  ).length;
  const itemsByLocation = useMemo(
    () =>
      new Map(
        catalog.locations.map((place) => [
          place.id,
          catalog.items.filter((item) =>
            countLocations(item, catalog.locations).includes(place),
          ),
        ]),
      ),
    [catalog.items, catalog.locations],
  );
  const sections = useMemo(
    () => countSections(itemsByLocation.get(locationId) ?? [], search),
    [itemsByLocation, locationId, search],
  );
  function goToPending() {
    const target = pending.has(locationId)
      ? locationId
      : pending.keys().next().value;
    if (!target) return;
    const id = pending.get(target);
    setSearch("");
    setSelectedLocation(target);
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(
        `[data-count-item="${id}"]`,
      );
      row?.scrollIntoView({ block: "center" });
      row
        ?.querySelector<HTMLInputElement>('input:not([type="checkbox"])')
        ?.focus({ preventScroll: true });
    });
  }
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
      setSelectedLocation(data.locations?.[0]?.id ?? "");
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
    if (saving || entered !== catalog.items.length || entered === skipped)
      return;
    if (
      catalog.items.some((item) => item.saleChecks) &&
      !window.confirm(
        "¿Guardar el control y actualizar el stock en las ubicaciones marcadas por ventas? Los insumos sin contar o con movimientos posteriores a la apertura de esta planilla quedarán pendientes.",
      )
    )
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
            locations: countLocations(item, catalog.locations).map(
              (location) => ({
                locationId: location.id,
                saleCheck: item.saleChecks?.[location.id],
                measurement: draft[draftKey(location.id, item.itemId)]!,
              }),
            ),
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
        ...previous
          .filter((row) => row.summary.id !== data.summary.id)
          .map((row) =>
            data.summary.phase === "closing" && row.initialStock === "pending"
              ? { ...row, initialStock: undefined }
              : row,
          ),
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
            <Tabs.Trigger value="settings">
              Frecuencias y configuración
            </Tabs.Trigger>
          )}
        </Tabs.List>
        {initial.canReview && initialControl && (
          <InitialStockApproval
            key={initialControl.summary.id}
            detail={initialControl}
            actorId={actorId}
            branchId={branchId}
            onApproved={() =>
              setRecords((prev) =>
                prev.map((r) =>
                  r.summary.id === initialControl.summary.id
                    ? { ...r, initialStock: "approved" }
                    : r,
                ),
              )
            }
          />
        )}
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
                    {entered} de {catalog.items.length} insumos registrados
                    {skipped > 0 && (
                      <span className="text-amber-800">
                        {" "}
                        · {skipped} sin contar
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {phase === "opening"
                      ? "Realizá el conteo antes de comenzar las ventas."
                      : "Realizá el conteo después de finalizar las ventas."}{" "}
                    Usá 0 si no hay stock o «NC» con motivo si no pudiste
                    contar.
                  </p>
                  {catalog.items.some((i) => i.saleChecks) && (
                    <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm font-semibold text-amber-950">
                      Hubo ventas con diferencias de stock. Al guardar, se
                      actualizarán las cantidades contadas en las ubicaciones
                      marcadas.
                    </p>
                  )}
                </div>
                <Input
                  className="h-11 max-w-xs bg-white"
                  aria-label="Buscar insumo"
                  placeholder="Buscar insumo o rubro…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
              <Tabs.Root value={locationId} onValueChange={setSelectedLocation}>
                <Tabs.List aria-label="Ubicación de stock">
                  {catalog.locations.map((location) => (
                    <Tabs.Trigger key={location.id} value={location.id}>
                      {location.name} ({countedByLocation.get(location.id) ?? 0}
                      /{itemsByLocation.get(location.id)?.length ?? 0})
                    </Tabs.Trigger>
                  ))}
                </Tabs.List>
                {!catalog.locations.length && (
                  <p className="p-3 text-sm text-red-700">
                    No hay ubicaciones de stock activas.
                  </p>
                )}
                {catalog.locations.map((location) => {
                  const { cup, lid } = packaging.get(location.id) ?? {};
                  return (
                    <Tabs.Content key={location.id} value={location.id}>
                      <div className="overflow-hidden rounded-[13px] border border-line bg-white">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Insumo</TableHead>
                              {initial.canReview && (
                                <TableHead>Stock esperado</TableHead>
                              )}
                              <TableHead>
                                {isCountDepot(location.name)
                                  ? "Bultos / cantidad"
                                  : "Envases cerrados"}
                              </TableHead>
                              <TableHead>
                                {isCountDepot(location.name)
                                  ? "Abierto / suelto (excepción)"
                                  : "Suelto / abierto"}
                              </TableHead>
                              <TableHead className="text-right">
                                Total
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {sections.map((section) => (
                              <Fragment key={section.title}>
                                <TableRow className="bg-blue-soft">
                                  <TableHead
                                    colSpan={initial.canReview ? 5 : 4}
                                    className="bg-blue-soft font-bold text-brand"
                                  >
                                    {section.title}
                                  </TableHead>
                                </TableRow>
                                {section.items.map((item) => (
                                  <CountFields
                                    key={location.id + ":" + item.itemId}
                                    saleCheck={!!item.saleChecks?.[location.id]}
                                    item={{
                                      ...forCountLocation(item, location.name),
                                      expectedQuantity:
                                        item.expectedByLocation?.[location.id],
                                    }}
                                    draft={
                                      draft[
                                        draftKey(location.id, item.itemId)
                                      ] ?? emptyQuantity()
                                    }
                                    locationName={location.name}
                                    disabled={saving || starting}
                                    showExpected={initial.canReview}
                                    onChange={(value) => {
                                      setDraft((previous) => ({
                                        ...previous,
                                        [draftKey(location.id, item.itemId)]:
                                          value,
                                      }));
                                      setError("");
                                    }}
                                  />
                                ))}
                                {cup !== undefined &&
                                  lid !== undefined &&
                                  section.items.some(
                                    (item) => item.packaging500,
                                  ) && (
                                    <TableRow>
                                      <TableCell
                                        colSpan={initial.canReview ? 5 : 4}
                                        className="bg-blue-soft whitespace-normal font-medium text-brand"
                                        aria-live="polite"
                                      >
                                        {Math.min(cup, lid).toLocaleString(
                                          "es-AR",
                                        )}{" "}
                                        vasos con tapa disponibles
                                        {cup !== lid &&
                                          ` · ${Math.abs(cup - lid).toLocaleString("es-AR")} ${cup > lid ? "vasos sin tapa" : "tapas sin vaso"}`}
                                      </TableCell>
                                    </TableRow>
                                  )}
                              </Fragment>
                            ))}
                          </TableBody>
                        </Table>
                        {!sections.length && (
                          <p className="p-5 text-sm text-muted">
                            {catalog.items.length
                              ? "No se encontraron insumos."
                              : "No hay insumos previstos para contar hoy."}
                          </p>
                        )}
                      </div>
                    </Tabs.Content>
                  );
                })}
              </Tabs.Root>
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
                    ? skipped
                      ? `${skipped} sin contar`
                      : "Control completo"
                    : `Faltan ${catalog.items.length - entered} insumos`}
                </span>
                {pending.size > 0 && (
                  <Button type="button" variant="outline" onClick={goToPending}>
                    Ir al pendiente
                  </Button>
                )}
                <Button
                  type="submit"
                  size="lg"
                  disabled={
                    saving ||
                    starting ||
                    entered !== catalog.items.length ||
                    entered === skipped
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
            {canConsolidateWorkLocations(catalog.locations) && (
              <section className="rounded-[13px] border border-line bg-white p-4">
                <h2 className="font-bold">Ubicaciones de stock</h2>
                <p className="my-2 text-sm text-muted">
                  Unificá Barra y Cocina en Estación de Trabajo. Conserva los
                  movimientos, las reglas de reposición y las estaciones de
                  preparación de pedidos.
                </p>
                <Button
                  disabled={
                    consolidating || saving || Object.keys(draft).length > 0
                  }
                  onClick={() => void consolidate()}
                >
                  {consolidating ? "Consolidando…" : "Unificar ubicaciones"}
                </Button>
                {Object.keys(draft).length > 0 && (
                  <p className="mt-2 text-sm text-muted">
                    Terminá el conteo en curso antes de unificar.
                  </p>
                )}
                {consolidationError && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    {consolidationError}
                  </p>
                )}
              </section>
            )}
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
