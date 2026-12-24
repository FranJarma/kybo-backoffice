"use client";

import { useState, type FormEvent } from "react";
import { Banknote, CircleCheck, Clock3, CircleDashed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { money } from "@/lib/number-format";
import {
  checkInvoicePayment,
  invoiceBalance,
  localAmount,
  type Invoice,
  type InvoicePayment,
  type Options,
} from "@/modules/pricing/invoices";
import { readAmount } from "@/modules/pricing/shipments";
import { displayDate } from "./financial-summary";

type Draft = Omit<InvoicePayment, "status"> & {
  status: InvoicePayment["status"] | "pending";
};
export const blankPayment = (today: string): Draft => ({
  status: "pending",
  source: "external",
  paymentMethodId: "",
  amount: "",
  paidOn: today,
  reference: "",
});
export const origin = { external: "Fuera de caja", cash: "Efectivo del cajón" };
const modes = [
  { id: "pending", label: "Pendiente", icon: Clock3 },
  { id: "partial", label: "Parcialmente pagada", icon: CircleDashed },
  { id: "paid", label: "Pagada", icon: CircleCheck },
] as const;

export function paymentPreview(
  draft: Draft,
  total: string | null,
  options: Options,
) {
  const { status, source, paymentMethodId, paidOn, reference } = draft;
  const methods = (options.paymentMethods ?? []).filter(
    (m) => source !== "cash" || m.kind === "cash",
  );
  const method = methods.find((m) => m.id === paymentMethodId);
  const paid =
    status === "pending"
      ? "0.00"
      : status === "paid"
        ? total
        : readAmount(draft.amount, 2, true);
  const amountError = !total
    ? "Completá el total del comprobante."
    : status === "pending"
      ? ""
      : !paid
        ? "Ingresá el importe pagado."
        : checkInvoicePayment(total, status, paid);
  const balance =
    total && paid && !amountError ? invoiceBalance(total, paid) : null;
  const error =
    amountError ||
    (status === "pending"
      ? ""
      : !method
        ? "Elegí el medio de pago."
        : !paidOn || paidOn > options.today
          ? "Revisá la fecha de pago."
          : "");
  const payment: InvoicePayment | undefined =
    status !== "pending" && !error && paid
      ? {
          status,
          amount: localAmount(paid),
          paymentMethodId,
          source,
          paidOn,
          reference: reference.trim(),
        }
      : undefined;
  return { paid, balance, error, amountError, methods, method, payment };
}
type Preview = ReturnType<typeof paymentPreview>;

function Amounts({ preview }: { preview: Preview }) {
  return (
    <div
      className="flex flex-wrap justify-between gap-x-5 gap-y-1 text-sm tabular-nums"
      aria-live="polite"
    >
      <span>
        Pago registrado al confirmar{" "}
        <strong className="whitespace-nowrap">{money(preview.paid)}</strong>
      </span>
      <span>
        Saldo pendiente{" "}
        <strong className="whitespace-nowrap">{money(preview.balance)}</strong>
      </span>
    </div>
  );
}
export function PaymentReview({ preview }: { preview: Preview }) {
  const { payment, method } = preview;
  return (
    <section className="space-y-2 rounded-lg border border-line p-3">
      <h4 className="flex items-center gap-2 font-bold">
        <Banknote className="size-5" aria-hidden="true" />
        Pago al proveedor ·{" "}
        {modes.find((m) => m.id === (payment?.status ?? "pending"))?.label}
      </h4>
      {payment && (
        <p className="break-words text-sm text-muted">
          {method?.name} · {origin[payment.source]} ·{" "}
          {displayDate(payment.paidOn)}
          {payment.reference && " · " + payment.reference}
        </p>
      )}
      <Amounts preview={preview} />
      {payment?.source === "cash" && (
        <p className="text-sm font-semibold text-amber-900">
          Se descontarán {money(preview.paid)} de la caja abierta.
        </p>
      )}
    </section>
  );
}

export function PaymentFields({
  value,
  set,
  preview,
  today,
  existing = false,
}: {
  value: Draft;
  set: (d: Draft) => void;
  preview: Preview;
  today: string;
  existing?: boolean;
}) {
  const { methods, method, amountError } = preview;
  const partial = value.status === "partial";
  const update = (patch: Partial<Draft>) => set({ ...value, ...patch });
  const field = "grid min-w-0 content-start gap-1.5 text-sm font-semibold";
  const prefix = existing ? "balance" : "invoice";
  return (
    <fieldset className="min-w-0 space-y-3 border-t border-line pt-4">
      <legend className="float-left mb-2 text-base font-extrabold">
        {existing ? "Importe a registrar" : "Estado del pago"}
      </legend>
      <div
        className={
          "clear-both grid gap-1 rounded-[10px] bg-surface p-1 " +
          (existing ? "grid-cols-2" : "grid-cols-3")
        }
      >
        {modes
          .filter((m) => !existing || m.id !== "pending")
          .map(({ id, label, icon: Icon }) => (
            <label
              key={id}
              className={
                "relative flex min-h-12 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-center text-xs font-bold leading-4 has-focus-visible:outline-2 has-focus-visible:outline-blue sm:flex-row sm:gap-2 sm:text-sm " +
                (value.status === id
                  ? "bg-white text-blue ring-1 ring-blue"
                  : "text-muted hover:text-brand")
              }
            >
              <input
                type="radio"
                className="sr-only"
                name={prefix + "-payment-mode"}
                value={id}
                checked={value.status === id}
                onChange={() =>
                  set(
                    id === "pending"
                      ? blankPayment(today)
                      : { ...value, status: id },
                  )
                }
              />
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {existing
                ? id === "partial"
                  ? "Pago parcial"
                  : "Todo el saldo"
                : label}
            </label>
          ))}
      </div>
      {value.status === "pending" ? (
        <p className="text-[13px] leading-5 text-muted">
          {preview.balance
            ? "Quedan " + money(preview.balance) + " por pagar. "
            : ""}
          Podés registrar el pago después desde el historial de comprobantes.
        </p>
      ) : (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className={field}>
              Origen del dinero
              <Select
                required
                className="form-control"
                value={value.source}
                onChange={(e) => {
                  const source =
                    e.target.value === "cash" ? "cash" : "external";
                  const cash = methods.filter((m) => m.kind === "cash");
                  update({
                    source,
                    paymentMethodId:
                      source === "cash" && cash.length === 1 ? cash[0].id : "",
                  });
                }}
              >
                <option value="external">{origin.external}</option>
                <option value="cash">{origin.cash}</option>
              </Select>
            </label>
            <div className={field}>
              <label htmlFor={prefix + "-method"}>Medio de pago</label>
              <SearchCombobox
                id={prefix + "-method"}
                label="Medio de pago"
                placeholder="Elegí el medio"
                required
                options={methods}
                onSearch={() => {}}
                value={method?.id ?? ""}
                selectedLabel={method?.name ?? ""}
                onChange={(paymentMethodId) => update({ paymentMethodId })}
              />
              {!methods.length && (
                <p className="text-[13px] font-medium text-amber-900">
                  No hay medios activos para este origen.
                </p>
              )}
            </div>
            {partial && (
              <label className={field}>
                Importe pagado ($)
                <Input
                  required
                  inputMode="decimal"
                  maxLength={25}
                  placeholder="0,00"
                  value={value.amount}
                  onChange={(e) => update({ amount: e.target.value })}
                />
              </label>
            )}
            <label className={field}>
              Fecha de pago
              <Input
                type="date"
                className="min-w-0"
                required
                max={today}
                value={value.paidOn}
                onChange={(e) => update({ paidOn: e.target.value })}
              />
            </label>
            <label className={field + (partial ? " sm:col-span-2" : "")}>
              Referencia del pago (opcional)
              <Input
                value={value.reference}
                maxLength={160}
                placeholder="Ej. número de operación"
                onChange={(e) => update({ reference: e.target.value })}
              />
            </label>
          </div>
          <div className="space-y-1.5 rounded-lg bg-surface p-3">
            {amountError ? (
              <p role="status" className="text-sm font-semibold text-amber-900">
                {amountError}
              </p>
            ) : (
              <Amounts preview={preview} />
            )}
            <p className="text-[13px] leading-5 text-muted">
              {value.source === "cash"
                ? "El pago se descuenta del efectivo de la caja abierta."
                : "El pago queda registrado fuera del cajón. Kybo no realiza transferencias."}
            </p>
          </div>
        </>
      )}
    </fieldset>
  );
}

export function BalanceDialog({
  doc,
  balance,
  branchId,
  options,
  close,
  saved,
}: {
  doc: Invoice;
  balance: string;
  branchId: string;
  options: Options;
  close: () => void;
  saved: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({
    ...blankPayment(options.today),
    status: "paid",
  }));
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const preview = paymentPreview(draft, balance, options);
  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (busy || !doc.receiptId) return;
    if (!preview.payment) return setError(preview.error);
    setBusy(true);
    const { source, paymentMethodId, amount, paidOn, reference } =
      preview.payment;
    try {
      const response = await fetch(
        "/api/purchases/" + doc.receiptId + "/payments",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Kybo-Branch-Id": branchId,
          },
          body: JSON.stringify({
            requestId,
            target: "supplier",
            expectedBalance: localAmount(balance),
            source,
            paymentMethodId,
            amount,
            paidOn,
            reference,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok || result.receipt?.id !== doc.receiptId) {
        setError(
          result.error ||
            "Revisá el saldo antes de volver a registrar el pago.",
        );
        return;
      }
      saved();
    } catch {
      setError(
        "No se pudo verificar el pago. Reintentá con los mismos datos o cerrá para actualizar el saldo.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="max-h-[94dvh] overflow-y-auto text-brand sm:max-w-xl"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogTitle>Registrar pago</DialogTitle>
        <DialogDescription className="break-words">
          {doc.vendor} · {doc.number} · Saldo actual {money(balance)}
        </DialogDescription>
        <form onSubmit={confirm}>
          <fieldset className="min-w-0 space-y-4" disabled={busy}>
            <PaymentFields
              value={draft}
              set={(v) => {
                setError("");
                setDraft(v);
              }}
              preview={preview}
              today={options.today}
              existing
            />
            {error && (
              <p role="alert" className="text-sm font-semibold text-red-800">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>
                Cancelar
              </Button>
              <Button type="submit">
                {busy ? "Registrando…" : "Confirmar pago"}
              </Button>
            </div>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
