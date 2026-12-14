"use client";
import { useDraftField } from "@/components/ui/draft-memory";
import { Select } from "@/components/ui/select";
import { useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldCaption } from "@/components/ui/field-caption";
import { OperationNotice } from "@/components/sales/shared";
import type {
  PurchaseAdvanceInput,
  PurchaseOrder,
} from "@/modules/procurement/types";
import { SearchSelect, today, useOperation } from "./shared";

export function PurchaseAdvanceForm({
  actorId,
  order,
  timeZone,
  locked,
  onSaved,
  onBusy,
}: {
  actorId: string;
  order: PurchaseOrder;
  timeZone: string;
  locked: boolean;
  onSaved: () => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [visible, setVisible] = useDraftField("advance.visible", false),
    [source, setSource] = useDraftField<"cash" | "external">(
      "advance.source",
      "external",
    ),
    [paymentMethodId, setMethod] = useDraftField("advance.paymentMethodId", ""),
    [paidOn, setDate] = useDraftField("advance.paidOn", today(timeZone)),
    [amount, setAmount] = useDraftField("advance.amount", ""),
    [reference, setReference] = useDraftField("advance.reference", "");
  const reset = useCallback(() => {
    setVisible(false);
    setAmount("");
    setReference("");
    setSource("external");
    setMethod("");
    setDate(today(timeZone));
  }, [
    setVisible,
    setAmount,
    setReference,
    setSource,
    setMethod,
    setDate,
    timeZone,
  ]);
  const saved = useCallback(() => {
    reset();
    onSaved();
  }, [reset, onSaved]);
  const operation = useOperation<PurchaseAdvanceInput>(
    actorId,
    "purchase-advance",
    saved,
  );
  const canRegister = ["ordered", "partially_received"].includes(order.state);
  useEffect(() => {
    onBusy?.(operation.locked);
    return () => onBusy?.(false);
  }, [operation.locked, onBusy]);
  if (!canRegister && !operation.uncertain) return null;
  return (
    <section className="space-y-4 border-t border-line pt-5">
      <OperationNotice
        error={operation.error}
        eventKey={operation.errorAttempt}
        uncertain={operation.uncertain}
        busy={operation.busy}
        retry={operation.retry}
      />
      {!visible && !operation.uncertain ? (
        <Button
          variant="outline"
          disabled={locked || operation.locked}
          onClick={() => setVisible(true)}
        >
          Registrar anticipo al proveedor
        </Button>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            operation.submit(`/api/procurement/orders/${order.id}/advances`, {
              requestId: crypto.randomUUID(),
              supplierId: order.supplierId,
              expectedRevision: order.revision,
              paymentMethodId,
              paidOn,
              amount,
              source,
              reference: reference || null,
            });
          }}
        >
          <div>
            <h3 className="font-bold">
              Registrar anticipo a {order.supplierName}
            </h3>
            <p className="mt-1 text-sm text-muted">
              Cargá el importe que ya pagaste. Se aplicará al recibir mercadería
              con costo conocido.
            </p>
          </div>
          <fieldset
            disabled={locked || operation.locked}
            className="grid gap-4 sm:grid-cols-2"
          >
            <label className="space-y-2 text-sm font-semibold">
              <FieldCaption required>Origen del dinero</FieldCaption>
              <Select
                required
                className="form-control"
                value={source}
                onChange={(e) => {
                  setSource(e.target.value as "cash" | "external");
                  setMethod("");
                }}
              >
                <option value="external">Fuera de caja</option>
                <option value="cash">Efectivo del cajón</option>
              </Select>
            </label>
            <SearchSelect
              entity="payment-methods"
              label="Medio del anticipo"
              value={paymentMethodId}
              onChange={setMethod}
              references={{ cashOnly: source === "cash" }}
              filter={source === "cash" ? (r) => r.kind === "cash" : undefined}
              required
            />
            <label className="space-y-2 text-sm font-semibold">
              <FieldCaption required>Fecha de pago</FieldCaption>
              <Input
                required
                type="date"
                min={order.orderedOn}
                max={today(timeZone)}
                value={paidOn}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label className="space-y-2 text-sm font-semibold">
              <FieldCaption required>Importe pagado (ARS)</FieldCaption>
              <Input
                required
                inputMode="decimal"
                value={amount}
                placeholder="0,00"
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label className="space-y-2 text-sm font-semibold sm:col-span-2">
              <FieldCaption optional>Referencia</FieldCaption>
              <Input
                value={reference}
                maxLength={160}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
          </fieldset>
          <p className="text-sm text-muted">
            {source === "cash"
              ? "El anticipo se descontará una sola vez de la caja abierta."
              : "Pagado fuera de caja. Este registro no disminuye el efectivo del cajón."}
          </p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={operation.locked}
              onClick={reset}
            >
              Cancelar
            </Button>
            <Button disabled={locked || operation.locked}>
              Confirmar anticipo
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
