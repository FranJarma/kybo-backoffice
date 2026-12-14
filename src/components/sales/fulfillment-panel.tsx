"use client";
import { Select } from "@/components/ui/select";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import { FieldCaption } from "@/components/ui/field-caption";
import { OperationAlert } from "@/components/ui/operation-alert";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { getJson, useOperation, quantity } from "@/components/inventory/shared";
import { LocationSelect } from "@/components/branches/location-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OperationNotice } from "./shared";
import { decimal, integer, six } from "@/modules/inventory/decimal";
type Row = {
  notes?: string | null;
  returnLots: { lotId: string; lotCode: string | null; quantity: string }[];
  lineId: string;
  name: string;
  orderId: string;
  progress: {
    mode: string;
    ordered: number;
    completed: number;
    delivered: number;
    cancelled: number;
  };
  task: {
    id: string;
    status: string;
    revision: number;
    assigneeId: string | null;
  } | null;
};
type State = {
  capabilities?: { deliver: boolean };
  combos?: {
    id: string;
    name: string;
    progress: { ordered: number; delivered: number; cancelled: number };
  }[];
  rows: Row[];
  cancelled: boolean;
  resolution: { id: string; state: string } | null;
};
export function SaleFulfillmentPanel({
  actorId,
  saleId,
  canManage,
  renderOrders,
  onChanged,
  onBusy,
}: {
  actorId: string;
  saleId: string;
  canManage: boolean;
  renderOrders?: (renderProgress: (lineId: string) => ReactNode) => ReactNode;
  onChanged?: () => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [data, setData] = useState<State>(),
    [version, setVersion] = useState(0),
    [error, setError, errorAttempt] = useErrorFeedback();
  const [resolutionBusy, setResolutionBusy] = useState(false);
  const refresh = useCallback(() => {
    setVersion((v) => v + 1);
    onChanged?.();
  }, [onChanged]);
  const operation = useOperation<Record<string, unknown>>(
    actorId,
    "fulfillment",
    refresh,
  );
  useEffect(() => {
    onBusy?.(operation.busy || operation.uncertain || resolutionBusy);
    return () => onBusy?.(false);
  }, [operation.busy, operation.uncertain, resolutionBusy, onBusy]);
  useEffect(() => {
    let live = true;
    getJson<State>(`/api/fulfillment/state?saleId=${saleId}`)
      .then((r) => {
        if (live) setData(r);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [saleId, version, setError]);
  return (
    <div className={renderOrders ? "space-y-4" : "surface-panel space-y-4 p-5"}>
      {!renderOrders && <h3 className="font-bold">Preparación y entrega</h3>}
      {error && (
        <OperationAlert
          eventKey={errorAttempt}
          tone="error"
          title="No pudimos completar la operación"
          message={error}
        />
      )}
      <OperationNotice
        error={operation.error}
        eventKey={operation.errorAttempt}
        uncertain={operation.uncertain}
        busy={operation.busy}
        retry={operation.retry}
        canDiscard={operation.canDiscard}
        onDiscard={operation.discardRejected}
      />
      {!renderOrders &&
        data?.combos?.map((combo) => (
          <p key={combo.id} className="rounded-lg bg-surface p-3 text-sm">
            <strong>{combo.name}</strong> · {combo.progress.delivered} de{" "}
            {combo.progress.ordered} combos entregados
            {combo.progress.cancelled
              ? ` · ${combo.progress.cancelled} cancelados`
              : ""}
          </p>
        ))}
      {renderOrders
        ? renderOrders((lineId) => {
            const row = data?.rows.find((row) => row.lineId === lineId);
            return row ? (
              <ProgressRow
                key={`${row.lineId}:${version}`}
                row={row}
                actorId={actorId}
                canDeliver={data?.capabilities?.deliver ?? canManage}
                disabled={operation.locked || !!data?.cancelled}
                submit={operation.submit}
                compact
              />
            ) : !data ? (
              <p className="mt-2 text-xs text-muted">
                Consultando preparación y entrega…
              </p>
            ) : null;
          })
        : data?.rows.map((row) => (
            <ProgressRow
              key={`${row.lineId}:${version}`}
              row={row}
              actorId={actorId}
              canDeliver={data.capabilities?.deliver ?? canManage}
              disabled={operation.locked || data.cancelled}
              submit={operation.submit}
            />
          ))}
      {canManage &&
        data?.rows
          .filter((r) => r.returnLots.length > 0)
          .map((row) => (
            <ReturnRow
              key={`return:${row.lineId}:${version}`}
              row={row}
              disabled={operation.locked}
              submit={operation.submit}
            />
          ))}
      {data?.rows.length === 0 && (
        <p className="text-sm text-muted">
          Venta anterior al corte de inventario. Se conserva su historial sin
          generar consumos retroactivos.
        </p>
      )}
      {data?.resolution?.state === "pending" &&
        (canManage ? (
          <ResolutionPanel
            key={`${data.resolution.id}:${version}`}
            id={data.resolution.id}
            actorId={actorId}
            onSaved={refresh}
            onBusy={setResolutionBusy}
          />
        ) : (
          <p role="status">
            Un encargado debe resolver los materiales de la preparación
            cancelada.
          </p>
        ))}
    </div>
  );
}
function ProgressRow({
  row: r,
  actorId,
  canDeliver,
  disabled,
  submit,
  compact = false,
}: {
  row: Row;
  actorId: string;
  canDeliver: boolean;
  disabled: boolean;
  submit: (url: string, payload: Record<string, unknown>) => void;
  compact?: boolean;
}) {
  const [amount, setAmount] = useState(1);
  const completing =
    r.progress.mode === "recipe" &&
    r.task?.status === "preparing" &&
    r.task.assigneeId === actorId;
  const remaining = completing
    ? r.progress.ordered - r.progress.completed - r.progress.cancelled
    : (r.progress.mode === "direct"
        ? r.progress.ordered - r.progress.cancelled
        : r.progress.completed) - r.progress.delivered;
  function save(e: FormEvent) {
    e.preventDefault();
    submit(`/api/fulfillment/${completing ? "complete" : "deliver"}`, {
      requestId: crypto.randomUUID(),
      lines: [{ saleLineId: r.lineId, quantity: amount }],
      ...(completing
        ? { taskId: r.task!.id, expectedRevision: r.task!.revision }
        : { orderId: r.orderId }),
    });
  }
  return (
    <div className={compact ? "mt-3 space-y-2" : "space-y-2 border-t pt-3"}>
      {!compact && (
        <p className="text-sm font-semibold">
          {r.name}
          {r.notes?.startsWith("Combo:") && (
            <span className="ml-2 text-xs font-normal text-muted">
              {r.notes}
            </span>
          )}
        </p>
      )}
      {compact ? (
        <p
          className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${r.progress.cancelled === r.progress.ordered ? "bg-red-50 text-red-700" : r.progress.delivered + r.progress.cancelled === r.progress.ordered ? "bg-emerald-50 text-emerald-800" : "bg-blue-50 text-brand"}`}
        >
          {r.progress.cancelled === r.progress.ordered
            ? "Cancelado"
            : r.progress.delivered + r.progress.cancelled === r.progress.ordered
              ? "Entregado"
              : r.progress.mode === "direct" ||
                  r.progress.completed + r.progress.cancelled ===
                    r.progress.ordered
                ? "Listo para entregar"
                : r.task?.status === "pending"
                  ? "Pendiente de preparación"
                  : "En preparación"}
          {r.progress.ordered > 1
            ? ` · ${r.progress.delivered} de ${r.progress.ordered} entregados`
            : ""}
        </p>
      ) : (
        <p className="text-xs text-muted">
          Pedido: {r.progress.ordered} · Preparado: {r.progress.completed} ·
          Entregado: {r.progress.delivered} · Cancelado: {r.progress.cancelled}
        </p>
      )}
      {remaining > 0 && (completing || canDeliver) && (
        <form onSubmit={save} className="flex items-end gap-3">
          <label className="text-sm">
            <FieldCaption required>Cantidad</FieldCaption>
            <Input
              type="number"
              min={1}
              max={remaining}
              step={1}
              required
              disabled={disabled}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          </label>
          <Button type="submit" disabled={disabled}>
            {completing ? "Terminar preparación" : "Entregar"}
          </Button>
        </form>
      )}
      {remaining > 0 && !completing && !canDeliver && (
        <p className="text-sm text-muted">
          La entrega se registra desde el puesto del local.
        </p>
      )}
    </div>
  );
}
type Resolution = {
  revision: number;
  lines: {
    id: string;
    itemName?: string;
    pending: string;
    consumed: string;
    unused: string;
  }[];
};
function ResolutionPanel({
  id,
  actorId,
  onSaved,
  onBusy,
}: {
  id: string;
  actorId: string;
  onSaved: () => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [data, setData] = useState<Resolution>(),
    [error, setError, errorAttempt] = useErrorFeedback();
  const operation = useOperation<Record<string, unknown>>(
    actorId,
    "stock-resolution",
    onSaved,
  );
  useEffect(() => {
    onBusy?.(operation.busy || operation.uncertain);
    return () => onBusy?.(false);
  }, [operation.busy, operation.uncertain, onBusy]);
  useEffect(() => {
    let live = true;
    getJson<Resolution>(`/api/stock-resolutions/${id}`)
      .then((r) => {
        if (live) setData(r);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [id, setError]);
  return (
    <div className="space-y-3 rounded-lg border border-amber-300 p-4">
      <h4 className="font-semibold">Materiales de la preparación cancelada</h4>
      <p className="text-sm">
        Indicá lo realmente consumido y lo que quedó sin usar.
      </p>
      {(error || operation.error) && (
        <OperationAlert
          eventKey={error ? errorAttempt : operation.errorAttempt}
          tone="error"
          title="No pudimos completar la operación"
          message={error || operation.error}
        />
      )}
      {operation.uncertain && (
        <Button onClick={operation.retry}>Reintentar el mismo envío</Button>
      )}
      {data?.lines.map((line) => (
        <ResolutionRow
          key={line.id}
          id={id}
          revision={data.revision}
          line={line}
          locked={operation.locked}
          submit={operation.submit}
        />
      ))}
    </div>
  );
}
function ResolutionRow({
  id,
  revision,
  line,
  locked,
  submit,
}: {
  id: string;
  revision: number;
  line: Resolution["lines"][number];
  locked: boolean;
  submit: (url: string, payload: Record<string, unknown>) => void;
}) {
  const [used, setUsed] = useState("0"),
    [unused, setUnused] = useState("0"),
    [reason, setReason] = useState(""),
    [error, setError, errorAttempt] = useErrorFeedback();
  const remaining = six(
    integer(line.pending) - integer(line.consumed) - integer(line.unused),
  );
  if (integer(remaining) === 0n) return null;
  function save(e: FormEvent) {
    e.preventDefault();
    try {
      submit(`/api/stock-resolutions/${id}`, {
        requestId: crypto.randomUUID(),
        expectedRevision: revision,
        reason,
        lines: [
          {
            resolutionLineId: line.id,
            consumed: decimal(used, 6),
            unused: decimal(unused, 6),
          },
        ],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Revisá las cantidades.");
    }
  }
  return (
    <form onSubmit={save} className="border-t pt-3">
      <p className="mb-2 text-sm font-semibold">
        {line.itemName ?? "Material reservado"} · pendiente{" "}
        {quantity(remaining)}
      </p>
      <fieldset disabled={locked} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <FieldCaption required>Consumido</FieldCaption>
          <Input
            required
            value={used}
            inputMode="decimal"
            onChange={(e) => setUsed(e.target.value)}
          />
        </label>
        <label className="text-sm">
          <FieldCaption required>Sin usar</FieldCaption>
          <Input
            required
            value={unused}
            inputMode="decimal"
            onChange={(e) => setUnused(e.target.value)}
          />
        </label>
        <label className="text-sm">
          <FieldCaption required>Motivo</FieldCaption>
          <Input
            required
            maxLength={2000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <Button type="submit">Guardar resolución</Button>
      </fieldset>
      {error && (
        <OperationAlert
          eventKey={errorAttempt}
          tone="error"
          title="No pudimos completar la operación"
          message={error}
        />
      )}
    </form>
  );
}

function ReturnRow({
  row,
  disabled,
  submit,
}: {
  row: Row;
  disabled: boolean;
  submit: (url: string, payload: Record<string, unknown>) => void;
}) {
  const [lot, setLot] = useState(""),
    [location, setLocation] = useState(""),
    [amount, setAmount] = useState(""),
    [reason, setReason] = useState(""),
    [error, setError, errorAttempt] = useErrorFeedback();
  function save(e: FormEvent) {
    e.preventDefault();
    try {
      submit("/api/fulfillment/return", {
        requestId: crypto.randomUUID(),
        saleLineId: row.lineId,
        lotId: lot,
        locationId: location,
        quantity: decimal(amount, 6, true, true),
        reason,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Revisá la cantidad.");
    }
  }
  return (
    <details className="border-t pt-3">
      <summary className="cursor-pointer text-sm font-semibold">
        Devolución física · {row.name}
        {row.notes?.startsWith("Combo:") && (
          <span className="ml-2 text-xs font-normal text-muted">
            {row.notes}
          </span>
        )}
      </summary>
      <p className="my-2 text-sm text-muted">
        Registrá sólo mercadería que efectivamente volvió al local. Esto no
        realiza un reintegro de dinero.
      </p>
      <form onSubmit={save}>
        <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <FieldCaption required>Lote entregado</FieldCaption>
            <Select
              optionOrder="preserve"
              required
              value={lot}
              onChange={(e) => setLot(e.target.value)}
              className="block w-full rounded border p-2"
            >
              <option value="">Elegí el lote</option>
              {row.returnLots.map((l) => (
                <option key={l.lotId} value={l.lotId}>
                  {l.lotCode ?? l.lotId.slice(0, 8)} · hasta{" "}
                  {quantity(l.quantity)} unidades base
                </option>
              ))}
            </Select>
          </label>
          <LocationSelect value={location} onChange={setLocation} />
          <label className="text-sm">
            <FieldCaption required>Cantidad en unidad base</FieldCaption>
            <Input
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
            />
          </label>
          <label className="text-sm">
            <FieldCaption required>Motivo</FieldCaption>
            <Input
              required
              value={reason}
              maxLength={2000}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <Button type="submit">Registrar devolución física</Button>
        </fieldset>
        {error && (
          <OperationAlert
            eventKey={errorAttempt}
            tone="error"
            title="No pudimos completar la operación"
            message={error}
          />
        )}
      </form>
    </details>
  );
}
