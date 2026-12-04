"use client";
import { Select } from "@/components/ui/select";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { businessDate } from "@/modules/operations/business-date";
import {
  salesListSchema,
  salesQueryInput,
  salesDateBounds,
  salesRangeIssue,
} from "@/modules/sales/list-filters";
import { OperationAlert } from "@/components/ui/operation-alert";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ReceiptText } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getJson, money } from "@/components/inventory/shared";
import {
  type SaleList,
  type SaleSummary,
  originLabels,
  channelLabels,
  statusLabels,
} from "@/modules/sales/types";
import { Control, selectClass } from "./shared";
function DateControls({
  from,
  to,
  allDates,
  onChange,
}: {
  from: string;
  to: string;
  allDates: boolean;
  onChange: (from: string, to: string, all: boolean) => void;
}) {
  const [draft, setDraft] = useState({ from, to });
  const issue = salesRangeIssue(draft.from, draft.to);
  useEffect(() => {
    const restore = () => setDraft({ from, to });
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [from, to]);
  function change(next: typeof draft) {
    setDraft(next);
    if (!salesRangeIssue(next.from, next.to))
      onChange(next.from, next.to, false);
  }
  return (
    <>
      <Control label="Desde">
        <Input
          type="date"
          value={draft.from}
          onChange={(e) => change({ ...draft, from: e.target.value })}
        />
      </Control>
      <Control label="Hasta">
        <Input
          type="date"
          value={draft.to}
          onChange={(e) => change({ ...draft, to: e.target.value })}
        />
      </Control>
      <Button
        className="self-end"
        variant="outline"
        aria-pressed={allDates}
        onClick={() => {
          setDraft({ from: "", to: "" });
          onChange("", "", true);
        }}
      >
        Todas las fechas
      </Button>
      {issue && (!allDates || draft.from || draft.to) && (
        <p role="alert" className="self-end text-sm text-destructive">
          {issue}
        </p>
      )}
    </>
  );
}

function HistorySearch({
  value,
  draft,
  setDraft,
  onCommit,
}: {
  value: string;
  draft: string | null;
  setDraft: (value: string | null) => void;
  onCommit: (q: string) => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const cancel = () => {
      clearTimeout(timer.current);
      setDraft(null);
    };
    window.addEventListener("popstate", cancel);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("popstate", cancel);
    };
  }, [setDraft]);
  function commit(q: string) {
    clearTimeout(timer.current);
    onCommit(q);
    setDraft(null);
  }
  return (
    <Control label="Buscar venta">
      <Input
        value={draft ?? value}
        maxLength={160}
        placeholder="N° de venta, cliente o pedido."
        onBlur={() => {
          if (draft !== null) commit(draft);
        }}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(next), 180);
        }}
      />
    </Control>
  );
}

export function SaleHistory({
  onSelect,
  locked,
  refresh = 0,
  timeZone,
}: {
  onSelect: (sale: SaleSummary) => void;
  locked: boolean;
  refresh?: number;
  timeZone: string;
}) {
  const { query, updateQuery } = useUrlQuery();
  const [searchDraft, setSearchDraft] = useState<string | null>(null);
  const input = salesQueryInput(query);
  const parsed = salesListSchema.safeParse(input);
  const today = businessDate(new Date(), timeZone);
  const { dateFrom = "", dateTo = "" } = salesDateBounds(input, today);
  const { origin = "", status = "", offset, q } = input;
  const allDates = input.dateRange === "all";
  const request = parsed.success
    ? new URLSearchParams({
        ...(allDates ? { dateRange: "all" } : { dateFrom, dateTo }),
        origin,
        status,
        q,
        offset: String(offset),
      }).toString()
    : null;
  const [result, setResult] = useState<{
    request: string;
    refresh: number;
    data?: SaleList;
    error?: string;
  } | null>(null);
  useEffect(() => {
    if (request === null) return;
    let live = true;
    getJson<SaleList>(`/api/sales?${request}`)
      .then((data) => {
        if (live) setResult({ request, refresh, data });
      })
      .catch((e: Error) => {
        if (live) setResult({ request, refresh, error: e.message });
      });
    return () => {
      live = false;
    };
  }, [request, refresh]);
  const current =
    (searchDraft === null || searchDraft === q) &&
    result?.request === request &&
    result?.refresh === refresh
      ? result
      : null;
  const data = current?.data ?? { total: 0, rows: [] };
  const loading = request !== null && !current;
  const error = parsed.success
    ? current?.error
    : "Revisá los filtros del historial.";
  return (
    <section className="surface-panel p-4 sm:p-6">
      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <DateControls
          key={JSON.stringify([
            input.date,
            input.dateRange,
            input.dateFrom,
            input.dateTo,
            today,
          ])}
          from={dateFrom}
          to={dateTo}
          allDates={allDates}
          onChange={(from, to, all) =>
            updateQuery({
              date: null,
              dateRange: all ? "all" : null,
              dateFrom: all ? null : from,
              dateTo: all ? null : to,
              offset: null,
            })
          }
        />
        <Control label="Origen">
          <Select
            className={selectClass}
            value={origin}
            onChange={(e) => {
              updateQuery({ origin: e.target.value || null, offset: null });
            }}
          >
            <option value="">Todos los orígenes</option>
            <option value="counter">Mostrador</option>
            <option value="table">Mesa</option>
            <option value="delivery">Delivery</option>
          </Select>
        </Control>
        <Control label="Estado">
          <Select
            className={selectClass}
            value={status}
            onChange={(e) => {
              updateQuery({ status: e.target.value || null, offset: null });
            }}
          >
            <option value="">Todos los estados</option>
            <option value="open">Pendiente de cobro</option>
            <option value="closed">Cobrada</option>
            <option value="cancelled">Anulada</option>
          </Select>
        </Control>
        <HistorySearch
          draft={searchDraft}
          setDraft={setSearchDraft}
          value={q}
          onCommit={(next) => {
            if (next !== q)
              updateQuery({ q: next || null, offset: null }, "replace");
          }}
        />
      </div>
      {error ? (
        <OperationAlert
          eventKey={refresh}
          tone="error"
          title="No pudimos completar la operación"
          message={error}
        />
      ) : loading && !data.rows.length ? (
        <p role="status" className="py-12 text-center text-sm text-muted">
          Cargando ventas…
        </p>
      ) : data.rows.length === 0 ? (
        <div className="py-14 text-center">
          <ReceiptText size={30} className="mx-auto mb-3 text-muted" />
          <h2 className="font-bold text-brand">
            No hay ventas para estos filtros
          </h2>
          <p className="mt-2 text-sm text-muted">
            Las ventas confirmadas van a aparecer acá.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-line">
          {data.rows.map((sale) => (
            <button
              key={sale.id}
              disabled={locked}
              onClick={() => onSelect(sale)}
              className="flex w-full items-start justify-between gap-4 py-5 text-left hover:bg-surface/50"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-brand">
                    #{sale.number} ·{" "}
                    {sale.tableName ?? originLabels[sale.origin]}
                  </span>
                  <span
                    className={`rounded-full px-2 py-1 text-[10px] font-bold ${sale.status === "closed" ? "bg-emerald-50 text-emerald-800" : sale.status === "open" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-muted"}`}
                  >
                    {statusLabels[sale.status]}
                  </span>
                </div>
                <p className="mt-2 truncate text-xs text-muted">
                  {sale.customerName ?? "Consumidor ocasional"} ·{" "}
                  {channelLabels[sale.channel]} · {sale.orderCount}{" "}
                  {sale.orderCount === 1 ? "pedido" : "pedidos"}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {new Intl.DateTimeFormat("es-AR", {
                    dateStyle: "short",
                    timeStyle: "short",
                    timeZone,
                  }).format(new Date(sale.createdAt))}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-sm font-extrabold tabular-nums text-brand">
                  {money(sale.totalAmount)}
                </p>
                {sale.status === "open" && (
                  <p className="mt-2 text-xs text-amber-800">
                    Saldo {money(sale.balanceDue)}
                  </p>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-xs text-muted">
          {data.total} {data.total === 1 ? "venta" : "ventas"} · cada cuenta de
          mesa cuenta una vez
        </p>
        <div className="flex gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label="Ventas anteriores"
            disabled={!current?.data || offset === 0 || loading}
            onClick={() =>
              updateQuery({ offset: offset > 30 ? String(offset - 30) : null })
            }
          >
            <ChevronLeft size={16} />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Ventas siguientes"
            disabled={offset + 30 >= data.total || loading}
            onClick={() => updateQuery({ offset: String(offset + 30) })}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      </div>
    </section>
  );
}
