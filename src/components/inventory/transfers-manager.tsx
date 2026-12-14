"use client";
import {
  DraftFields,
  DraftMemory,
  useDraftField,
} from "@/components/ui/draft-memory";
import { useGuardedSelection } from "@/components/ui/use-guarded-selection";
import { useQueryState } from "@/components/ui/use-query-state";
import { queryEnum, queryInteger } from "@/lib/query-state";
import { Select } from "@/components/ui/select";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, ArrowLeft, Truck, RefreshCw } from "lucide-react";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { FieldCaption } from "@/components/ui/field-caption";
import { OperationAlert } from "@/components/ui/operation-alert";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import { getJson, useOperation } from "./shared";
import { TransferDraftForm } from "./transfer-draft-form";
import { integer, six } from "@/modules/inventory/decimal";
import {
  transferEntryUnit,
  parseTransferQuantity,
  formatTransferQuantity,
} from "@/modules/transfers/quantities";
import type {
  TransferAllocation as Allocation,
  TransferRecord as Transfer,
  TransferDirectory as Directory,
} from "@/modules/transfers/types";
const labels: Record<string, string> = {
  confirmed: "Reservado",
  in_transit: "En tránsito",
  received: "Recibido",
  resolved: "Diferencia resuelta",
  cancelled: "Anulado",
};
const fieldClass =
  "grid min-w-0 content-start gap-2 text-sm font-semibold text-brand";
const selectClass =
  "min-h-12 w-full rounded-lg border bg-white px-3 text-sm font-normal";
export function TransfersManager({ actorId }: { actorId: string }) {
  const [requestedTab, setTab] = useQueryState(
    "selectedTab",
    queryEnum<string>(["new", "active", "history"], "new"),
  );
  const [draftPending, setDraftPending] = useState(false);
  const [data, setData] = useState<Directory>(),
    [reading, setLoading] = useState(true),
    [version, setVersion] = useState(0);
  const [error, setError, errorAttempt] = useErrorFeedback();
  const [drafts] = useState(() => new DraftMemory());
  const onSuccess = useCallback(() => {
    setLoading(true);
    setVersion((value) => value + 1);
    setError("");
  }, [setError]);
  const operation = useOperation<Record<string, unknown>>(
    actorId,
    "transfer",
    onSuccess,
  );
  const tab = useGuardedSelection(
    requestedTab,
    draftPending || operation.locked,
  );
  const [offset, setOffset] = useQueryState(
    tab === "history" ? "historyOffset" : "offset",
    queryInteger(0, 1000000),
  );
  const scope = tab === "history" ? "history" : "active";
  const [settledQuery, setSettledQuery] = useState("");
  const queryKey = scope + ":" + offset;
  const loading = reading || settledQuery !== queryKey;
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    getJson<Directory>(
      `/api/transfers?scope=${scope}&offset=${offset}`,
      controller.signal,
    )
      .then((result) => {
        if (live) {
          setData(result);
          setSettledQuery(queryKey);
          setLoading(false);
          setError("");
        }
      })
      .catch((failure) => {
        if (live) {
          setSettledQuery(queryKey);
          setLoading(false);
          setError(
            failure.name === "AbortError"
              ? "La consulta demoró demasiado. Volvé a actualizar los traslados."
              : failure.message,
          );
        }
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timeout);
    };
  }, [version, scope, offset, queryKey, setError]);
  return (
    <section data-transfers className="space-y-7 text-brand">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold">Traslados</h1>
          <p className="mt-2 max-w-3xl text-muted">
            Agregá los insumos a la lista, revisá el destino de cada uno y
            confirmá todo de una sola vez.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="min-h-12"
          disabled={loading || operation.locked || draftPending}
          onClick={() => {
            setLoading(true);
            setVersion((value) => value + 1);
          }}
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Actualizando…" : "Actualizar traslados"}
        </Button>
      </header>
      <OperationAlert
        title="No pudimos completar el traslado"
        message={operation.error}
        eventKey={operation.errorAttempt}
        tone="error"
      />
      {error && (
        <div
          key={errorAttempt}
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <p className="font-semibold">
            Actualizá los traslados para continuar
          </p>
          <p className="mt-1">{error}</p>
          <p className="mt-1">
            La lista que estabas preparando se conserva. No se confirmará ningún
            traslado hasta recuperar los datos.
          </p>
        </div>
      )}
      {operation.uncertain && (
        <Button onClick={operation.retry} disabled={operation.busy}>
          Reintentar el mismo envío
        </Button>
      )}
      <Tabs.Root
        value={tab}
        onValueChange={(value) => {
          setTab(value);
          if (value !== "new") {
            setLoading(true);
            setVersion((version) => version + 1);
          }
        }}
        className="space-y-5"
      >
        <Tabs.List aria-label="Traslados">
          <Tabs.Trigger value="new" disabled={operation.locked || draftPending}>
            Nuevo traslado
          </Tabs.Trigger>
          <Tabs.Trigger
            value="active"
            disabled={operation.locked || draftPending}
          >
            Pendientes
          </Tabs.Trigger>
          <Tabs.Trigger
            value="history"
            disabled={operation.locked || draftPending}
          >
            Historial
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="new" forceMount hidden={tab !== "new"}>
          <TransferDraftForm
            actorId={actorId}
            directory={data}
            blocked={operation.locked || loading || !!error || !data}
            onBusy={setDraftPending}
            onSuccess={onSuccess}
          />
        </Tabs.Content>
        <Tabs.Content value={scope} forceMount hidden={tab === "new"}>
          <section className="space-y-4" aria-label="Seguimiento de traslados">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold">Seguimiento de traslados</h2>
                <p className="mt-1 text-sm text-muted">
                  {scope === "active"
                    ? "Reservas por completar y envíos que todavía no llegaron."
                    : "Traslados recibidos, diferencias resueltas y reservas anuladas."}
                </p>
              </div>
            </div>
            {loading || !data || error ? (
              <p
                role="status"
                className="rounded-xl border bg-white p-6 text-sm text-muted"
              >
                {error
                  ? "No pudimos consultar los traslados."
                  : "Cargando traslados…"}
              </p>
            ) : !data.rows.length ? (
              <div className="rounded-xl border border-dashed bg-white p-7 text-center">
                <Truck
                  className="mx-auto mb-3 size-7 text-muted"
                  aria-hidden="true"
                />
                <h3 className="font-semibold">
                  {scope === "active"
                    ? "No hay traslados pendientes"
                    : "Todavía no hay traslados finalizados"}
                </h3>
                <p className="mt-2 text-sm text-muted">
                  {scope === "active"
                    ? "Los envíos en tránsito y las reservas pendientes aparecen acá. Los traslados internos confirmados están en «Finalizados y anulados»."
                    : "Acá vas a encontrar los traslados completados y las reservas anuladas."}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {data.rows.map((row) => {
                  const from = data.destinations.find(
                      (d) => d.id === row.originLocationId,
                    ),
                    to = data.destinations.find(
                      (d) => d.id === row.destinationLocationId,
                    ),
                    internal = row.originBranchId === row.destinationBranchId;
                  return (
                    <Card key={row.id} className="gap-4 p-5 sm:p-6">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="flex flex-wrap items-center gap-2 font-bold">
                            <span>{from?.name ?? "Origen"}</span>
                            <ArrowRight
                              className="size-4 text-muted"
                              aria-hidden="true"
                            />
                            <span>{to?.name ?? "Destino"}</span>
                          </h3>
                          {!internal && (
                            <p className="mt-1 text-xs text-muted">
                              {from?.branchName} → {to?.branchName}
                            </p>
                          )}
                          <p className="mt-2 break-words text-sm text-muted">
                            {row.reason}
                          </p>
                        </div>
                        <span className="rounded-md bg-secondary px-3 py-1.5 text-xs font-semibold text-brand">
                          {labels[row.state]}
                        </span>
                      </div>
                      {row.allocations.map((a) => {
                        const action =
                          row.destinationBranchId === data.branchId
                            ? "receive"
                            : "resolve";
                        const identity = `${data.branchId}:${row.id}:${row.revision}:${a.id}:${action}`;
                        return (
                          <DraftFields.Provider
                            key={identity}
                            value={drafts.fields(identity)}
                          >
                            <AllocationForm
                              allocation={a}
                              transfer={row}
                              branchId={data.branchId}
                              locked={
                                operation.locked ||
                                draftPending ||
                                loading ||
                                !!error
                              }
                              submit={(url, payload) =>
                                operation.submit(url, payload, () =>
                                  drafts.forget(identity),
                                )
                              }
                            />
                          </DraftFields.Provider>
                        );
                      })}
                      {row.state === "confirmed" &&
                        row.originBranchId === data.branchId && (
                          <div className="space-y-3 border-t pt-4">
                            <p className="text-sm text-muted">
                              {internal
                                ? `Confirmá cuando los insumos estén en ${to?.name ?? "destino"}. El stock se actualiza en las dos ubicaciones.`
                                : "Confirmá el despacho cuando los insumos salgan de origen. En destino deberán registrar la recepción."}
                            </p>
                            <div className="flex flex-wrap gap-3">
                              <Button
                                className="min-h-12"
                                disabled={
                                  operation.locked ||
                                  draftPending ||
                                  loading ||
                                  !!error
                                }
                                onClick={() =>
                                  operation.submit(
                                    `/api/transfers/${row.id}/dispatch`,
                                    {
                                      requestId: crypto.randomUUID(),
                                      expectedRevision: row.revision,
                                    },
                                  )
                                }
                              >
                                {internal
                                  ? "Confirmar traslado realizado"
                                  : "Confirmar despacho"}
                              </Button>
                              <Button
                                variant="outline"
                                className="min-h-12"
                                disabled={
                                  operation.locked ||
                                  draftPending ||
                                  loading ||
                                  !!error
                                }
                                onClick={() =>
                                  operation.submit(
                                    `/api/transfers/${row.id}/cancel`,
                                    {
                                      requestId: crypto.randomUUID(),
                                      expectedRevision: row.revision,
                                    },
                                  )
                                }
                              >
                                Anular reserva
                              </Button>
                            </div>
                          </div>
                        )}
                    </Card>
                  );
                })}
              </div>
            )}
            {data && (offset > 0 || data.hasMore) && (
              <nav
                aria-label="Páginas de traslados"
                className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
              >
                <p className="text-sm text-muted">Página {offset / 100 + 1}</p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="min-h-12 gap-2"
                    disabled={offset === 0 || loading}
                    onClick={() => {
                      setOffset((v) => Math.max(0, v - 100));
                      setLoading(true);
                    }}
                  >
                    <ArrowLeft className="size-4" aria-hidden="true" />
                    Página anterior
                  </Button>
                  <Button
                    variant="outline"
                    className="min-h-12 gap-2"
                    disabled={!data.hasMore || loading}
                    onClick={() => {
                      setOffset((v) => v + 100);
                      setLoading(true);
                    }}
                  >
                    Página siguiente
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </nav>
            )}
          </section>
        </Tabs.Content>
      </Tabs.Root>
    </section>
  );
}

function AllocationForm({
  allocation: a,
  transfer: t,
  branchId,
  locked,
  submit,
}: {
  allocation: Allocation;
  transfer: Transfer;
  branchId: string;
  locked: boolean;
  submit: (url: string, payload: Record<string, unknown>) => void;
}) {
  const remaining = six(
    integer(a.quantity) - integer(a.received) - integer(a.resolved),
  );
  const [amount, setAmount] = useDraftField("amount", ""),
    [reason, setReason] = useDraftField("reason", ""),
    [kind, setKind] = useDraftField("kind", "loss"),
    [error, setError, errorAttempt] = useErrorFeedback();
  const receiving = t.destinationBranchId === branchId,
    unit = transferEntryUnit(a.baseUnit);
  function save(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      const q = parseTransferQuantity(amount, a.baseUnit);
      if (integer(q) > integer(remaining))
        throw new Error("La cantidad supera lo pendiente.");
      submit(`/api/transfers/${t.id}/${receiving ? "receive" : "resolve"}`, {
        requestId: crypto.randomUUID(),
        expectedRevision: t.revision,
        ...(receiving
          ? { lines: [{ allocationId: a.id, quantity: q }] }
          : { allocationId: a.id, quantity: q, reason, kind }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cantidad inválida.");
    }
  }
  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">{a.itemName}</h4>
        <span className="font-bold tabular-nums">
          {formatTransferQuantity(a.quantity, a.baseUnit)}
        </span>
      </div>
      {(t.state === "in_transit" ||
        t.state === "received" ||
        t.state === "resolved") && (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted">Recibido</dt>
            <dd className="mt-1 font-medium">
              {formatTransferQuantity(a.received, a.baseUnit)}
            </dd>
          </div>
          {integer(a.resolved) > 0n && (
            <div>
              <dt className="text-muted">Diferencia resuelta</dt>
              <dd className="mt-1 font-medium">
                {formatTransferQuantity(a.resolved, a.baseUnit)}
              </dd>
            </div>
          )}
          {t.state === "in_transit" && (
            <div>
              <dt className="text-muted">Pendiente de recibir o resolver</dt>
              <dd className="mt-1 font-medium">
                {formatTransferQuantity(remaining, a.baseUnit)}
              </dd>
            </div>
          )}
        </dl>
      )}
      {t.state === "in_transit" && integer(remaining) > 0n && (
        <>
          <form onSubmit={save}>
            <fieldset
              disabled={locked}
              className="grid items-end gap-3 sm:grid-cols-2"
            >
              <label className={fieldClass}>
                <FieldCaption required>
                  {receiving ? "Cantidad recibida" : "Cantidad a resolver"}
                  {unit ? ` (${unit.label})` : ""}
                </FieldCaption>
                <Input
                  required
                  disabled={!unit}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal"
                  className="min-h-12"
                  placeholder="Ej.: 2,5"
                />
              </label>
              {!receiving && (
                <>
                  <label className={fieldClass}>
                    <FieldCaption required>Resolución</FieldCaption>
                    <Select
                      required
                      className={selectClass}
                      value={kind}
                      onChange={(e) => setKind(e.target.value)}
                    >
                      <option value="loss">Pérdida en tránsito</option>
                      <option value="return">Regreso a origen</option>
                    </Select>
                  </label>
                  <label className={fieldClass}>
                    <FieldCaption required>Motivo</FieldCaption>
                    <Input
                      required
                      maxLength={2000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="min-h-12"
                    />
                  </label>
                </>
              )}
              <Button type="submit" disabled={!unit} className="min-h-12">
                {receiving ? "Registrar recepción" : "Resolver diferencia"}
              </Button>
            </fieldset>
          </form>
          <OperationAlert
            title={
              receiving
                ? "No pudimos registrar la recepción"
                : "No pudimos resolver la diferencia"
            }
            message={error}
            eventKey={errorAttempt}
            tone="error"
          />
        </>
      )}
    </div>
  );
}
