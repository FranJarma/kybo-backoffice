"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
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
import type {
  CountDetail,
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

function SavedCount({
  detail,
  timeZone,
}: {
  detail: CountDetail;
  timeZone: string;
}) {
  const review = detail.review;
  const rows = new Map(review?.rows.map((row) => [row.itemId, row]));
  const missing =
    review?.rows.filter((row) => row.difference?.startsWith("-")) ?? [];
  const totalLoss = missing.reduce(
    (total, row) => total + Number(row.estimatedLoss ?? 0),
    0,
  );
  return (
    <div className="space-y-4">
      <div className="rounded-[13px] border border-line bg-white p-4">
        <div className="font-bold text-emerald-700">Control registrado</div>
        <p className="mt-1 text-sm text-muted">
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
          <h2 className="font-bold">Diferencias de inventario</h2>
          {review.previousDate ? (
            <>
              <p className="mt-2 text-sm text-muted">
                Desde el control del {formatDate(review.previousDate)}.
                Contabiliza los movimientos registrados entre ambos conteos.
              </p>
              <div className="mt-4 flex flex-wrap gap-8">
                <div>
                  <p className="text-sm text-muted">Insumos con faltantes</p>
                  <p className="text-2xl font-bold tabular-nums">
                    {missing.length}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted">
                    Valor estimado de faltantes
                  </p>
                  <p className="text-2xl font-bold tabular-nums">
                    {money(totalLoss.toFixed(2))}
                  </p>
                  {missing.some((row) => row.estimatedLoss === null) && (
                    <p className="text-sm text-muted">
                      Hay faltantes sin costo registrado.
                    </p>
                  )}
                </div>
              </div>
              <p className="mt-3 text-sm text-muted">
                Los ajustes de libro no se suman al conteo físico previo. Si
                hubo operaciones durante el conteo, revisá las diferencias. No
                representan por sí solas una sustracción.
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">
              Este es el primer conteo. Sirve como referencia para comparar el
              próximo control.
            </p>
          )}
        </div>
      )}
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
                  <TableHead className="text-right">Faltante ($)</TableHead>
                  <TableHead>Movimientos</TableHead>
                </>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {detail.entries.map((item) => {
              const row = rows.get(item.itemId);
              return (
                <TableRow key={item.itemId}>
                  <TableCell className="whitespace-normal font-medium">
                    {item.name}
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
                        className={`text-right font-semibold tabular-nums ${row?.difference?.startsWith("-") ? "text-red-700" : ""}`}
                      >
                        {formatAmount(row?.difference ?? null, item.baseUnit)}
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
    </div>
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
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [historyDate, setHistoryDate] = useState(
    initial.history[0]?.businessDate ?? initial.today,
  );
  const [history, setHistory] = useState<CountDetail | null>(initial.current);
  const [historyLoaded, setHistoryLoaded] = useState(!!initial.current);
  const [reading, setReading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef<string | null>(null);
  const readSequence = useRef(0);
  const entered = initial.items.filter((item) =>
    draft[item.itemId]?.trim(),
  ).length;
  const filtered = initial.items.filter((item) =>
    item.name
      .toLocaleLowerCase("es-AR")
      .includes(search.trim().toLocaleLowerCase("es-AR")),
  );
  const branchHeaders = { "X-Kybo-Branch-Id": branchId };
  async function readHistory(date: string) {
    const sequence = ++readSequence.current;
    setReading(true);
    setHistoryError("");
    try {
      const response = await fetch(
        `${endpoint}?date=${encodeURIComponent(date)}`,
        { headers: branchHeaders, cache: "no-store" },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (sequence === readSequence.current) {
        setHistory(data);
        setHistoryLoaded(true);
      }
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
  async function save() {
    if (saving || entered !== initial.items.length || !initial.items.length)
      return;
    setSaving(true);
    setError("");
    requestId.current ??= crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { ...branchHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          date: initial.today,
          actorId,
          requestId: requestId.current,
          quantities: initial.items.map((item) => ({
            itemId: item.itemId,
            quantity: draft[item.itemId],
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data)
        throw new Error(data?.error ?? "No se pudo confirmar el guardado.");
      setCurrent(data);
      setHistory(data);
      setHistoryDate(initial.today);
      setHistoryLoaded(true);
      setDraft({});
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
      <Tabs.Root defaultValue="today">
        <Tabs.List aria-label="Control de inventario">
          <Tabs.Trigger value="today">Control de hoy</Tabs.Trigger>
          <Tabs.Trigger value="history">Historial</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="today" className="space-y-4 pt-4">
          {current ? (
            <SavedCount detail={current} timeZone={timeZone} />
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
                    {entered} de {initial.items.length} insumos contados
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    Contá todo el stock del local, incluido el depósito.
                    Idealmente antes de las 12:00. Ingresá 0 si no queda nada.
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
                      <TableHead className="w-20">Unidad</TableHead>
                      <TableHead className="w-36">Cantidad física</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((item) => (
                      <TableRow key={item.itemId}>
                        <TableCell className="whitespace-normal font-medium">
                          {item.name}
                        </TableCell>
                        <TableCell>
                          {transferEntryUnit(item.baseUnit)?.symbol}
                        </TableCell>
                        <TableCell>
                          <Input
                            inputMode="decimal"
                            autoComplete="off"
                            className="h-12 text-right tabular-nums"
                            aria-label={`Cantidad de ${item.name}`}
                            placeholder="—"
                            maxLength={32}
                            disabled={saving}
                            value={draft[item.itemId] ?? ""}
                            onChange={(event) => {
                              setDraft((previous) => ({
                                ...previous,
                                [item.itemId]: event.target.value,
                              }));
                              setError("");
                            }}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {!filtered.length && (
                  <p className="p-5 text-sm text-muted">
                    {initial.items.length
                      ? "No se encontraron insumos."
                      : "No hay insumos activos con seguimiento de stock."}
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
                  {entered === initial.items.length
                    ? "Control completo"
                    : `Faltan ${initial.items.length - entered} insumos`}
                </span>
                <Button
                  type="submit"
                  size="lg"
                  disabled={
                    saving ||
                    entered !== initial.items.length ||
                    !initial.items.length
                  }
                >
                  {saving ? "Guardando…" : "Guardar control"}
                </Button>
              </div>
            </form>
          )}
        </Tabs.Content>
        <Tabs.Content value="history" className="space-y-4 pt-4">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void readHistory(historyDate);
            }}
          >
            <label className="space-y-1 text-sm font-medium">
              <span className="block">Fecha del control</span>
              <Input
                type="date"
                className="h-11 bg-white"
                required
                max={initial.today}
                value={historyDate}
                onChange={(event) => setHistoryDate(event.target.value)}
              />
            </label>
            <Button
              type="submit"
              variant="outline"
              disabled={reading || !historyDate}
            >
              {reading ? "Consultando…" : "Consultar"}
            </Button>
          </form>
          <div className="flex flex-wrap gap-2">
            {[
              ...(current ? [current.summary] : []),
              ...initial.history.filter(
                (entry) => entry.id !== current?.summary.id,
              ),
            ]
              .slice(0, 7)
              .map((entry) => (
                <Button
                  key={entry.id}
                  variant="outline"
                  type="button"
                  disabled={reading}
                  onClick={() => {
                    setHistoryDate(entry.businessDate);
                    void readHistory(entry.businessDate);
                  }}
                >
                  {formatDate(entry.businessDate)}
                </Button>
              ))}
          </div>
          {historyError && (
            <p role="alert" className="text-sm text-red-700">
              {historyError}
            </p>
          )}
          {history ? (
            <SavedCount detail={history} timeZone={timeZone} />
          ) : historyLoaded ? (
            <p className="rounded-[13px] border border-line bg-white p-5 text-sm text-muted">
              No hay un control registrado para esa fecha.
            </p>
          ) : (
            <p className="text-sm text-muted">
              Elegí la fecha que querés consultar.
            </p>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
