"use client";
import { useState, type FormEvent } from "react";
import { Camera, Paperclip } from "lucide-react";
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
import { cashUploadImage } from "@/components/cash/photo-upload";
import { money } from "@/lib/number-format";
import { cents, integer } from "@/modules/inventory/decimal";
import {
  allocate,
  outstanding,
  dateLabel,
  type AccountData,
  type SupplierAccount,
} from "@/modules/inventory/supplier-account";
import type { AccountCommand } from "@/modules/inventory/supplier-actions";
import { readAmount } from "@/modules/pricing/shipments";
const names = {
  payment: "Registrar pago",
  advance: "Registrar anticipo",
  opening: "Saldo inicial",
  apply: "Aplicar crédito",
  credit: "Nota de crédito",
  terms: "Plazo de pago",
  due: "Vencimiento",
  proof: "Adjuntar comprobante",
};
export type Action = { kind: keyof typeof names; target?: string };
const field = "grid min-w-0 content-start gap-1.5 text-sm font-semibold";
const help = "rounded-lg bg-blue-soft p-3 text-sm leading-5";
const toInput = (n: bigint) => cents(n).replace(".", ",");
async function fileData(file: File) {
  const blob = await cashUploadImage(file);
  if (blob.size > 2500000)
    throw new Error("Elegí una foto más chica o hacé otra toma más cercana.");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la foto."));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(blob);
  });
}
export function AccountForm({
  account: a,
  action,
  data,
  close,
}: {
  account: SupplierAccount;
  action: Action;
  data: AccountData;
  close: (message?: string) => void;
}) {
  const { kind, target } = action;
  const bills = outstanding(a),
    free = a.credits.filter((c) => !c.reserved),
    bill = a.bills.find((b) => b.id === target);
  const assigning = kind === "payment" || kind === "apply",
    paying = kind === "payment" || kind === "advance";
  const [requestId] = useState(() => crypto.randomUUID());
  const [day, setDay] = useState(data.today),
    [due, setDue] = useState(bill?.due ?? ""),
    [days, setDays] = useState(a.days?.toString() ?? "");
  const [isCredit, setIsCredit] = useState(false),
    [creditId, setCreditId] = useState(free[0]?.id ?? "");
  const [selected, setSelected] = useState<string[]>(() =>
    target ? [target] : bills.slice(0, 100).map((b) => b.id),
  );
  const [typed, type] = useState(""),
    [reference, setReference] = useState(""),
    [origin, setOrigin] = useState<"cash" | "external">("external"),
    [methodId, setMethod] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [photo, setPhoto] = useState<string>(),
    [photoName, setPhotoName] = useState("");
  const [review, setReview] = useState<AccountCommand>();
  const methods = data.methods.filter(
    (m) => origin !== "cash" || m.kind === "cash",
  );
  const method = methods.find((m) => m.id === methodId);
  const credit = free.find((c) => c.id === creditId);
  const chosen = bills.filter((b) => selected.includes(b.id));
  const dueAmount = chosen.reduce((n, b) => n + integer(b.balance!), 0n);
  const limit =
    kind === "apply" && credit && integer(credit.available) < dueAmount
      ? integer(credit.available)
      : dueAmount;
  const amount = readAmount(typed, 2, true);
  const parts = assigning && amount ? allocate(chosen, amount) : [];
  const allocations = new Map(parts.map((p) => [p.id, p]));
  const invalidAmount = amount && assigning && integer(amount) > limit;
  const monetary = kind !== "terms" && kind !== "due" && kind !== "proof";
  const description =
    kind === "due"
      ? bill?.label
      : kind === "proof"
        ? a.movements.find((m) => m.id === target)?.detail
        : null;
  async function attach(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    setPhoto(undefined);
    setPhotoName("");
    try {
      setPhoto(await fileData(file));
      setPhotoName(file.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Revisá la imagen.");
    } finally {
      setBusy(false);
    }
  }
  function build(): AccountCommand {
    const base = { requestId, supplierId: a.id };
    if (kind === "terms")
      return { ...base, kind, days: days === "" ? null : Number(days) };
    if (kind === "due")
      return { ...base, kind, targetId: target!, dueOn: due || null };
    if (kind === "proof") {
      if (!photo) throw Error("Elegí un comprobante.");
      return { ...base, kind, targetId: target!, photo };
    }
    if (!amount)
      throw Error("Ingresá un importe positivo con hasta dos decimales.");
    if (assigning && (!parts.length || invalidAmount || parts.length > 100))
      throw Error(
        "Elegí comprobantes e ingresá un importe que no supere el saldo disponible.",
      );
    if (kind === "apply") {
      if (!credit) throw Error("Elegí el crédito.");
      return {
        ...base,
        kind,
        targetId: credit.id,
        expectedCredit: credit.available,
        amount,
        parts,
      };
    }
    const dated = { ...base, day, amount, reference: reference.trim() };
    if (kind === "opening")
      return {
        ...dated,
        kind: isCredit ? "opening_credit" : "opening",
        dueOn: isCredit ? null : due || null,
      };
    if (kind === "credit") {
      if (!dated.reference) throw Error("Ingresá el número de la nota.");
      return { ...dated, kind };
    }
    if (!method) throw Error("Elegí un medio de pago.");
    const transfer = { ...dated, source: origin, methodId, photo };
    return kind === "payment"
      ? { ...transfer, kind, parts }
      : { ...transfer, kind: "advance" };
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!review) {
      try {
        setReview(build());
      } catch (err) {
        setError(err instanceof Error ? err.message : "Revisá los datos.");
      }
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/purchases/accounts", {
        method: "POST",
        headers: {
          "X-Kybo-Branch-Id": data.branchId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(review),
      });
      const result = await response.json();
      if (!response.ok || !result.id) {
        setError(
          (result.error || "Revisá los datos.") +
            (response.status === 409 ? " Cerrá y actualizá la cuenta." : ""),
        );
        return;
      }
      const messages = {
        payment: "Pago registrado",
        advance: "Anticipo registrado",
        opening: "Saldo inicial registrado",
        credit: "Nota de crédito registrada",
        apply: "Crédito aplicado",
        terms: "Plazo actualizado",
        due: "Vencimiento actualizado",
        proof: "Comprobante guardado",
      };
      close(
        messages[kind] +
          (amount ? " por " + money(amount) : "") +
          " · " +
          a.name,
      );
    } catch {
      setError(
        "No pudimos verificar el registro. Reintentá con los mismos datos o actualizá la cuenta.",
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
        className="flex max-h-[94dvh] flex-col gap-0 overflow-hidden p-0 text-brand sm:max-w-xl"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <header className="border-b border-line p-4 pr-10 sm:px-6">
          <DialogTitle>
            {review ? "Revisar movimiento" : names[kind]}
          </DialogTitle>
          <DialogDescription className="mt-1 break-words">
            {a.name}
            {description ? " · " + description : ""}
          </DialogDescription>
        </header>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <div
            key={review ? "review" : "form"}
            className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6"
          >
            {review ? (
              <section className="space-y-4 text-sm">
                <div className={help}>
                  <strong>
                    {kind === "opening"
                      ? isCredit
                        ? "Saldo inicial a favor"
                        : "Deuda inicial"
                      : names[kind]}
                  </strong>
                  {amount && (
                    <p className="mt-1 text-2xl font-extrabold">
                      {money(amount)}
                    </p>
                  )}
                  {paying && (
                    <p>
                      {method?.name} ·{" "}
                      {origin === "cash"
                        ? "Se descontará de la caja abierta"
                        : "Fuera de caja"}
                    </p>
                  )}
                  {kind === "apply" && (
                    <p>{credit?.label} · Sin salida de dinero</p>
                  )}
                  {kind === "terms" && (
                    <p>
                      {days === ""
                        ? "Sin vencimiento automático"
                        : days === "0"
                          ? "Al contado"
                          : days + " días desde la recepción"}{" "}
                      · Solo para nuevas compras
                    </p>
                  )}
                  {monetary && kind !== "apply" && (
                    <p>
                      {dateLabel(day)} {reference && " · " + reference}
                    </p>
                  )}
                  {(kind === "due" || (kind === "opening" && !isCredit)) && (
                    <p>Vencimiento · {dateLabel(due || null)}</p>
                  )}
                  {photo && (
                    <p className="break-words">Adjunto · {photoName}</p>
                  )}
                </div>
                {assigning && (
                  <>
                    <div className="divide-y divide-line">
                      {parts.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap justify-between gap-2 py-3"
                        >
                          <span className="min-w-0 break-words">
                            {bills.find((b) => b.id === p.id)?.label}
                          </span>
                          <div className="text-right">
                            <b>{money(p.amount)}</b>
                            <p className="text-xs text-muted">
                              Quedan{" "}
                              {money(
                                cents(integer(p.expected) - integer(p.amount)),
                              )}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="flex flex-wrap justify-between gap-2 border-t border-line pt-3">
                      Por pagar después del registro{" "}
                      <b>{money(cents(integer(a.due) - integer(amount!)))}</b>
                    </p>
                  </>
                )}
                {kind === "opening" && (
                  <p>
                    Se registra una única apertura para este proveedor. No
                    modifica stock ni caja.
                  </p>
                )}
                {(kind === "credit" || kind === "advance") && (
                  <p>
                    El importe quedará a favor para aplicarlo desde la cuenta.
                  </p>
                )}
                {paying && (
                  <p className="text-muted">
                    Kybo registra el pago. La transferencia se realiza desde tu
                    banco.
                  </p>
                )}
              </section>
            ) : (
              <fieldset className="min-w-0 space-y-4" disabled={busy}>
                {kind === "terms" && (
                  <>
                    <p className={help}>
                      El plazo se cuenta en días corridos desde cada nueva
                      recepción. Los comprobantes anteriores conservan sus
                      fechas.
                    </p>
                    <label className={field}>
                      Días para pagar
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={3650}
                        step={1}
                        value={days}
                        onChange={(e) => setDays(e.target.value)}
                        placeholder="Sin vencimiento automático"
                      />
                    </label>
                    <p className="text-sm text-muted">
                      Usá 0 para pago al contado o dejalo vacío para definir
                      cada fecha.
                    </p>
                  </>
                )}
                {kind === "opening" && (
                  <>
                    <p className={help}>
                      Usá el saldo que quedó antes de empezar a registrar
                      compras en Kybo. Excluí las facturas que ya figuran en
                      esta cuenta. No cambia el stock ni la caja.
                    </p>
                    <label className={field}>
                      Tipo de saldo
                      <Select
                        className="form-control"
                        value={isCredit ? "credit" : "debt"}
                        onChange={(e) =>
                          setIsCredit(e.target.value === "credit")
                        }
                      >
                        <option value="debt">Le debemos al proveedor</option>
                        <option value="credit">Tenemos saldo a favor</option>
                      </Select>
                    </label>
                  </>
                )}
                {kind === "apply" && (
                  <div className={field}>
                    <label htmlFor="account-credit">Crédito disponible</label>
                    <SearchCombobox
                      id="account-credit"
                      label="Crédito disponible"
                      value={creditId}
                      options={free.map((c) => ({
                        id: c.id,
                        name: c.label + " · " + money(c.available),
                        description: dateLabel(c.day),
                      }))}
                      selectedLabel={
                        credit
                          ? credit.label + " · " + money(credit.available)
                          : ""
                      }
                      onSearch={() => {}}
                      onChange={(v) => {
                        setCreditId(v);
                        type("");
                      }}
                      required
                    />
                  </div>
                )}
                {assigning && (
                  <section className="space-y-2 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <b>Comprobantes a cubrir</b>
                      <button
                        type="button"
                        className="min-h-10 font-semibold text-blue"
                        onClick={() =>
                          setSelected(
                            selected.length
                              ? []
                              : bills.slice(0, 100).map((b) => b.id),
                          )
                        }
                      >
                        {selected.length
                          ? "Quitar selección"
                          : "Seleccionar " +
                            (bills.length > 100 ? "100" : "todos")}
                      </button>
                    </div>
                    <div className="max-h-52 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                      {bills.map((b) => (
                        <label
                          key={b.id}
                          className="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2 has-checked:bg-blue-soft"
                        >
                          <input
                            type="checkbox"
                            aria-label={b.label}
                            checked={selected.includes(b.id)}
                            disabled={
                              !selected.includes(b.id) && selected.length >= 100
                            }
                            className="size-4 shrink-0"
                            onChange={(e) =>
                              setSelected(
                                e.target.checked
                                  ? [...selected, b.id]
                                  : selected.filter((id) => id !== b.id),
                              )
                            }
                          />
                          <span className="min-w-0 flex-1 break-words font-semibold">
                            {b.label}
                            <span className="block text-xs font-normal text-muted">
                              {b.due
                                ? "Vence " + dateLabel(b.due)
                                : "Sin vencimiento"}
                            </span>
                          </span>
                          <span className="text-right">
                            {money(b.balance)}
                            {allocations.has(b.id) && (
                              <span className="block text-xs font-semibold text-blue">
                                Aplicar {money(allocations.get(b.id)!.amount)}
                              </span>
                            )}
                          </span>
                        </label>
                      ))}
                    </div>
                    <p className="text-xs leading-5 text-muted">
                      Se cubre primero el vencimiento más antiguo. Los que no
                      tienen fecha van al final.
                    </p>
                  </section>
                )}
                {monetary && (
                  <div className="space-y-2">
                    <label className={field}>
                      Importe ($)
                      <Input
                        inputMode="decimal"
                        value={typed}
                        placeholder="0,00"
                        maxLength={25}
                        onChange={(e) => type(e.target.value)}
                        required
                      />
                    </label>
                    {assigning && (
                      <button
                        type="button"
                        className="min-h-10 font-bold text-blue"
                        disabled={!limit}
                        onClick={() => type(toInput(limit))}
                      >
                        Usar {money(cents(limit))}
                      </button>
                    )}
                    {invalidAmount && (
                      <p role="alert" className="text-sm text-red-800">
                        El importe supera el disponible para esta selección.
                      </p>
                    )}
                  </div>
                )}
                {paying && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className={field}>
                        Origen del dinero
                        <Select
                          className="form-control"
                          value={origin}
                          onChange={(e) => {
                            const cash = e.target.value === "cash";
                            setOrigin(cash ? "cash" : "external");
                            const options = data.methods.filter(
                              (m) => m.kind === "cash",
                            );
                            setMethod(
                              cash && options.length === 1 ? options[0].id : "",
                            );
                          }}
                        >
                          <option value="external">Fuera de caja</option>
                          <option value="cash">Efectivo del cajón</option>
                        </Select>
                      </label>
                      <div className={field}>
                        <label htmlFor="account-method">Medio de pago</label>
                        <SearchCombobox
                          id="account-method"
                          label="Medio de pago"
                          value={methodId}
                          options={methods}
                          selectedLabel={method?.name ?? ""}
                          onSearch={() => {}}
                          onChange={setMethod}
                          required
                          placeholder="Elegí el medio"
                        />
                      </div>
                    </div>
                    {origin === "cash" && (
                      <p className="text-sm font-semibold text-amber-900">
                        El importe se descontará de la caja abierta.
                      </p>
                    )}
                  </>
                )}
                {monetary && kind !== "apply" && (
                  <>
                    <label className={field}>
                      {kind === "opening"
                        ? "Fecha de corte"
                        : kind === "credit"
                          ? "Fecha de emisión"
                          : "Fecha de pago"}
                      <Input
                        type="date"
                        className="min-w-0"
                        required
                        value={day}
                        max={data.today}
                        onChange={(e) => setDay(e.target.value)}
                      />
                    </label>
                    <label className={field}>
                      {kind === "credit"
                        ? "Número de nota de crédito"
                        : "Referencia (opcional)"}
                      <Input
                        maxLength={160}
                        required={kind === "credit"}
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                      />
                    </label>
                  </>
                )}
                {(kind === "due" || (kind === "opening" && !isCredit)) && (
                  <label className={field}>
                    Fecha de vencimiento
                    <Input
                      type="date"
                      className="min-w-0"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                    />
                  </label>
                )}
                {(paying || kind === "proof") && (
                  <div className="space-y-2 text-sm">
                    <strong>Comprobante {paying ? "(opcional)" : ""}</strong>
                    <div className="flex flex-wrap gap-2">
                      {[false, true].map((camera) => (
                        <label
                          key={String(camera)}
                          className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 font-semibold has-focus-visible:outline-2 has-focus-visible:outline-blue"
                        >
                          {camera ? (
                            <Camera className="size-4" />
                          ) : (
                            <Paperclip className="size-4" />
                          )}
                          {camera ? "Sacar foto" : "Adjuntar imagen"}
                          <input
                            type="file"
                            className="sr-only"
                            accept="image/jpeg,image/png,image/webp"
                            capture={camera ? "environment" : undefined}
                            onChange={(e) => {
                              void attach(e.target.files?.[0]);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    {photo ? (
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 break-words">{photoName}</span>
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => {
                            setPhoto(undefined);
                            setPhotoName("");
                          }}
                        >
                          Quitar
                        </Button>
                      </div>
                    ) : (
                      <p className="text-xs text-muted">
                        JPG, PNG o WebP. Solo visible para responsables de esta
                        sucursal.
                      </p>
                    )}
                  </div>
                )}
              </fieldset>
            )}
          </div>
          <footer className="space-y-2 border-t border-line bg-white p-3 sm:p-4">
            {error && (
              <p role="alert" className="text-sm font-semibold text-red-800">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (review) {
                    setReview(undefined);
                    setError("");
                  } else close();
                }}
              >
                {review ? "Editar" : "Cancelar"}
              </Button>
              <Button type="submit" disabled={busy || !!invalidAmount}>
                {busy
                  ? "Procesando…"
                  : review
                    ? kind === "payment"
                      ? "Confirmar pago"
                      : "Confirmar"
                    : "Revisar"}
              </Button>
            </div>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
