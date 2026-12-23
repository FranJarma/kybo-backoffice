"use client";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { Camera, Plus, ReceiptText, Trash2 } from "lucide-react";
import { money, quantity } from "@/lib/number-format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import {
  factor,
  sameReplacement,
  invoiceLines,
  landed,
  priceFromInvoice,
  totalOf,
  type Options,
  type DocumentKind,
  type DraftLine,
  type Invoice,
  type InvoiceLine,
} from "@/modules/pricing/invoices";
import { readInvoiceText } from "@/modules/pricing/scan-invoice";
import {
  quoteShipments,
  readAmount,
  unitLabel,
  type Ingredient,
  type CostSettings,
} from "@/modules/pricing/shipments";
import { displayDate } from "./financial-summary";
import { prepareInvoice, recognizePhoto } from "./invoice-ocr";
import { CostField } from "./costing-fields";
const route = "/api/finance/invoices";
const kinds = {
  receipt: "Compra con ingreso de stock",
  historical: "Compra ya incluida en el stock",
  expense: "Gasto general",
};
const blank = (): DraftLine => ({
  itemId: "",
  quantity: "",
  unit: "",
  amount: "",
});
type Props = {
  branchId: string;
  items: Ingredient[];
  settings: CostSettings;
  review: (settings: CostSettings, source: string) => void;
  openHistory: (id: string) => void;
  quote: ReturnType<typeof quoteShipments>;
  active: boolean;
};
const panel =
  "min-w-0 space-y-4 rounded-[13px] border border-line bg-white p-4";
async function request<T>(
  branchId: string,
  query: string,
  signal?: AbortSignal,
  body?: unknown,
) {
  const r = await fetch(route + query, {
    signal,
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: {
      "X-Kybo-Branch-Id": branchId,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json();
  if (!r.ok)
    throw new Error(json.error || "No se pudo procesar el comprobante.");
  return json as T;
}
function errorText(e: unknown) {
  return e instanceof Error && !(e instanceof TypeError)
    ? e.message
    : "Revisá la conexión y volvé a intentar.";
}
function currentUnit(
  l: InvoiceLine,
  items: Ingredient[],
  quote: Props["quote"],
) {
  const i = items.find((x) => x.id === l.itemId);
  if (!i || i.unit !== l.unit || i.pack === "cup" || i.pack === "lid")
    return null;
  const raw = quote.overrides.has(i.id) ? quote.overrides.get(i.id) : i.cost;
  return raw == null ? null : (Number(raw) * Number(factor(i.unit))).toFixed(6);
}
function PriceCheck({
  line,
  items,
  quote,
}: {
  line: InvoiceLine;
  items: Ingredient[];
  quote: Props["quote"];
}) {
  const before = currentUnit(line, items, quote),
    next = landed(line);
  const diff =
    next !== null && Number(before) > 0
      ? (Number(next) / Number(before) - 1) * 100
      : null;
  return (
    <p className="text-xs leading-relaxed text-muted">
      Con envío{" "}
      <strong className="text-brand">
        {money(next)} / {unitLabel(line.unit)}
      </strong>{" "}
      · Costo actual {money(before)}{" "}
      {diff !== null && (
        <span
          className={
            diff > 0.01
              ? "font-semibold text-amber-900"
              : "font-semibold text-brand"
          }
        >
          ({diff > 0 ? "+" : ""}
          {quantity(diff.toFixed(2))} %)
        </span>
      )}
    </p>
  );
}
export function InvoiceDesk(props: Props) {
  const { branchId, active, items, quote, settings, review, openHistory } =
    props;
  const [options, setOptions] = useState<Options>(),
    [history, setHistory] = useState<Invoice[]>([]);
  const [notice, setNotice] = useState(""),
    [failure, setFailure] = useState(""),
    [refresh, setRefresh] = useState(0),
    [loaded, setLoaded] = useState(false);
  const [range, setRange] = useState<{ from: string; to: string }>(),
    [form, setForm] = useState(false),
    [opened, setOpened] = useState("");
  useEffect(() => {
    if (!active || options) return;
    const c = new AbortController();
    request<Options>(branchId, "?options=1", c.signal)
      .then((o) => {
        if (!c.signal.aborted) setOptions(o);
      })
      .catch((e) => {
        if (!c.signal.aborted) setFailure(errorText(e));
      });
    return () => c.abort();
  }, [active, branchId, options, refresh]);
  const from = range?.from ?? options?.today.slice(0, 7) + "-01",
    to = range?.to ?? options?.today;
  useEffect(() => {
    if (!options || !active || !to) return;
    const c = new AbortController();
    request<Invoice[]>(
      branchId,
      "?history=1&from=" + from + "&to=" + to,
      c.signal,
    )
      .then((h) => {
        if (!c.signal.aborted) {
          setHistory(h);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setFailure(errorText(e));
      });
    return () => c.abort();
  }, [options, active, branchId, from, to, refresh]);
  const update = () => {
    setLoaded(false);
    setFailure("");
    setRefresh((x) => x + 1);
  };
  const purchases = history.filter((v) => v.kind !== "expense");
  const sum = (entries: Invoice[]) =>
    entries.length === 0
      ? "Sin registros"
      : entries.some((d) => d.total === null)
        ? "Importes pendientes"
        : money(entries.reduce((a, b) => a + Number(b.total), 0).toFixed(2));
  return (
    <section className="space-y-4 text-sm">
      <header className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Facturas y gastos</h2>
            <p className="mt-1 text-muted">
              Cargá una compra o un gasto en pesos. Podés leer una foto o
              completar los datos a mano.
            </p>
          </div>
          {!form && (
            <Button
              disabled={!options}
              onClick={() => {
                setForm(true);
                setNotice("");
              }}
            >
              <Camera className="size-4" />
              Nuevo comprobante
            </Button>
          )}
        </div>
        <p className="text-xs text-muted">
          Las recepciones de{" "}
          <Link
            className="font-semibold text-blue underline"
            href="/inventory/purchases?selectedTab=receipts"
          >
            Compras
          </Link>{" "}
          ya figuran en el historial. Registrá los pagos desde allí. Los gastos
          generales se guardan como comprobantes y no modifican Caja ni el
          presupuesto mensual.
        </p>
      </header>
      {failure && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">
          {failure}{" "}
          <button onClick={update} className="underline">
            Reintentar
          </button>
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-blue-soft p-3 font-semibold">
          {notice}
        </p>
      )}
      {form && options && (
        <InvoiceForm
          {...props}
          options={options}
          refreshOptions={setOptions}
          cancel={() => setForm(false)}
          saved={(id, day, kind) => {
            setForm(false);
            setOpened(id);
            setRange({
              from: day.slice(0, 7) + "-01",
              to:
                day.slice(0, 7) === options.today.slice(0, 7)
                  ? options.today
                  : day,
            });
            setNotice(
              kind === "receipt"
                ? "Compra registrada en stock y en el histórico. El pago queda pendiente en Compras. Revisá el impacto antes de actualizar la reposición."
                : kind === "historical"
                  ? "Compra incorporada al histórico sin modificar stock, caja ni reposición."
                  : "Gasto registrado sin movimientos de stock ni de caja.",
            );
            update();
          }}
        />
      )}
      <div className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-bold">Historial de la sucursal</h3>
          {options && (
            <form
              key={from + "-" + to}
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                setRange({
                  from: String(fd.get("from")),
                  to: String(fd.get("to")),
                });
                setOpened("");
                update();
              }}
            >
              <label>
                Desde
                <Input
                  type="date"
                  name="from"
                  required
                  defaultValue={from}
                  max={options.today}
                />
              </label>
              <label>
                Hasta
                <Input
                  type="date"
                  name="to"
                  required
                  defaultValue={to}
                  max={options.today}
                />
              </label>
              <Button variant="outline" type="submit">
                Consultar
              </Button>
            </form>
          )}
        </div>
        {!loaded ? (
          <p className="text-muted">
            {failure ? "Historial pendiente." : "Buscando comprobantes…"}
          </p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["Compras con flete", sum(purchases)],
                [
                  "Gastos generales",
                  sum(history.filter((v) => v.kind === "expense")),
                ],
              ].map(([label, value]) => (
                <div className="rounded-lg bg-surface p-3" key={label}>
                  {label}
                  <strong className="mt-1 block text-lg">{value}</strong>
                </div>
              ))}
            </div>
            {!history.length && (
              <p className="text-muted">
                Todavía no hay comprobantes en estas fechas.
              </p>
            )}
            {history.map((doc) => (
              <details
                open={opened === doc.id}
                key={doc.id}
                className="border-t border-line pt-3"
                onToggle={(e) => {
                  if (e.currentTarget.open) setOpened(doc.id);
                  else setOpened((old) => (old === doc.id ? "" : old));
                }}
              >
                <summary className="cursor-pointer font-semibold">
                  {displayDate(doc.day)} · {doc.vendor} {doc.number} ·{" "}
                  {money(doc.total)}{" "}
                  <span className="font-normal text-muted">
                    {" "}
                    · {kinds[doc.kind]}
                  </span>
                </summary>
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>{doc.concept}</span>
                    {Number(doc.shipping) > 0 && (
                      <span>Envío incluido {money(doc.shipping)}</span>
                    )}
                    {doc.photo && (
                      <a
                        className="font-bold text-blue underline"
                        href={route + "?photo=" + doc.id}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Ver comprobante
                      </a>
                    )}
                  </div>
                  {doc.lines.map((l, i) => {
                    const item = items.find((k) => k.id === l.itemId),
                      next = landed(l),
                      before = currentUnit(l, items, quote);
                    const local = priceFromInvoice(l, settings, item);
                    const repeated =
                      doc.lines.filter((k) => k.itemId === l.itemId).length > 1;
                    return (
                      <div
                        key={i}
                        className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2"
                      >
                        <div>
                          <strong>{l.name}</strong> ·{" "}
                          {quantity(
                            (
                              Number(l.baseQuantity) / Number(factor(l.unit))
                            ).toFixed(6),
                          )}{" "}
                          {unitLabel(l.unit)} · {money(l.amount)}
                          <PriceCheck line={l} items={items} quote={quote} />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {item && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openHistory(l.itemId)}
                            >
                              Ver histórico
                            </Button>
                          )}
                          {repeated ? (
                            <span>
                              Revisá el precio unificado en el histórico.
                            </span>
                          ) : local ? (
                            <Button
                              size="sm"
                              disabled={
                                !next ||
                                (quote.overrides.has(l.itemId) &&
                                  sameReplacement(l.unit, before, next))
                              }
                              variant="outline"
                              onClick={() =>
                                review(
                                  { ...settings, local },
                                  doc.vendor +
                                    " · " +
                                    displayDate(doc.day) +
                                    " · " +
                                    doc.number,
                                )
                              }
                            >
                              {quote.overrides.has(l.itemId) &&
                              sameReplacement(l.unit, before, next)
                                ? "Costo vigente"
                                : "Ver impacto"}
                            </Button>
                          ) : (
                            <span className="text-xs text-muted">
                              Revisá la cotización o el importe en Costos
                              locales o Pedidos de Bolivia.
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </details>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
function InvoiceForm({
  branchId,
  items,
  options,
  quote,
  saved,
  cancel,
  refreshOptions,
}: Props & {
  options: Options;
  refreshOptions: (options: Options) => void;
  saved: (id: string, day: string, kind: DocumentKind) => void;
  cancel: () => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<DocumentKind>("historical"),
    [vendor, setVendor] = useState(""),
    [supplier, setSupplier] = useState(""),
    [place, setPlace] = useState("");
  const [day, setDay] = useState(options.today),
    [number, setNumber] = useState(""),
    [concept, setConcept] = useState(""),
    [total, setTotal] = useState(""),
    [shipping, setShipping] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([blank()]),
    [photo, setPhoto] = useState(""),
    [original, setOriginal] = useState("");
  const [busy, setBusy] = useState(false),
    [reading, setReading] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [review, setReview] = useState(false);
  const purchase = kind !== "expense",
    receive = kind === "receipt";
  const available = useMemo(
    () =>
      items
        .filter((i) => options.purchasable.includes(i.id))
        .sort((a, b) => a.name.localeCompare(b.name, "es-AR")),
    [items, options.purchasable],
  );
  const names = available.map((i) => ({
    id: i.id,
    name: i.name,
    description: unitLabel(i.unit),
  }));
  const update = (index: number, patch: Partial<DraftLine>) =>
    setLines((old) =>
      old.map((v, j) => (index === j ? { ...v, ...patch } : v)),
    );
  const selected = options.vendors.find((v) => v.id === supplier);
  const seller = receive ? (selected?.name ?? "") : vendor;
  const freight = readAmount(shipping || "0");
  let preview: InvoiceLine[] = [];
  let reason = "";
  if (purchase) {
    try {
      if (!freight) throw new Error("Revisá el flete.");
      preview = invoiceLines(lines, available, freight);
      if (new Set(lines.map((l) => l.itemId)).size !== lines.length)
        reason = "Agrupá los renglones repetidos del mismo insumo.";
    } catch (e) {
      reason = errorText(e);
    }
  }
  const sum = preview.length && freight ? totalOf(preview, freight) : null;
  const matches = !!sum && sum === readAmount(total, 2, true);
  async function read(file: File) {
    setMessage("");
    setError("");
    setReading(true);
    setOriginal("");
    setPhoto("");
    try {
      const url = await prepareInvoice(file);
      setPhoto(url);
      const result = await Promise.race([
        recognizePhoto(url),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Tiempo agotado.")), 65000),
        ),
      ]);
      setOriginal(result);
      const info = readInvoiceText(result, available);
      if (info.vendor && !vendor) setVendor(info.vendor);
      const guess = options.vendors.find(
        (v) => v.name.toLowerCase() === info.vendor.toLowerCase(),
      );
      if (guess && !supplier) setSupplier(guess.id);
      if (info.number && !number) setNumber(info.number);
      if (info.day && info.day <= options.today) setDay(info.day);
      if (info.total && !total) setTotal(info.total);
      if (info.shipping && !shipping) setShipping(info.shipping);
      if (
        info.lines.length &&
        lines.length === 1 &&
        !lines[0].itemId &&
        !lines[0].amount &&
        !lines[0].quantity
      )
        setLines(info.lines);
      setMessage(
        (info.balanced
          ? "Los importes detectados coinciden con el total. "
          : "Lectura parcial. ") +
          "Verificá fecha, cantidades, unidades y total con la foto.",
      );
    } catch (e) {
      setMessage(
        e instanceof Error && e.message.startsWith("Elegí")
          ? e.message
          : "No se pudo leer la foto automáticamente. Revisá la imagen y completá los datos a mano.",
      );
    } finally {
      setReading(false);
    }
  }
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const doc = await request<{ id: string }>(branchId, "", undefined, {
        id,
        kind,
        day,
        vendor: seller,
        number,
        concept,
        shipping: purchase ? shipping : "",
        total,
        ...(receive ? { supplierId: supplier, locationId: place } : {}),
        ...(photo ? { photo: photo.split(",")[1] } : {}),
        lines: purchase
          ? lines.map(({ itemId, unit, amount, quantity }) => ({
              itemId,
              unit,
              quantity,
              amount,
            }))
          : [],
      });
      saved(doc.id, day, kind);
    } catch (e) {
      setError(errorText(e));
      setReview(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={panel}>
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <ReceiptText className="size-5" />
        {review ? "Revisá antes de registrar" : "Nuevo comprobante"}
      </h3>
      {error && (
        <p className="text-red-800" role="alert">
          {error}
        </p>
      )}
      {photo && (
        <details open={!review}>
          <summary className="cursor-pointer font-semibold">
            Foto del comprobante
          </summary>
          <a download="comprobante.jpg" href={photo}>
            {/* Local data URLs stay in the browser until confirmation. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt="Comprobante para contrastar con la carga"
              className="mt-2 max-h-80 max-w-full rounded-md object-contain"
              src={photo}
            />
          </a>
          {original && (
            <details>
              <summary className="cursor-pointer text-blue">
                Texto reconocido
              </summary>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs">
                {original}
              </pre>
            </details>
          )}
          {!review && !reading && (
            <button
              type="button"
              onClick={() => {
                setPhoto("");
                setMessage("");
                setOriginal("");
              }}
              className="mt-2 text-sm text-blue underline"
            >
              Quitar foto y conservar datos
            </button>
          )}
        </details>
      )}
      {review ? (
        <div className="space-y-3">
          <p>
            {displayDate(day)} · {seller} · {number} · {concept}
          </p>
          <p className="font-semibold">
            {kinds[kind]}
            {receive
              ? " · " + options.locations.find((o) => o.id === place)?.name
              : ""}
          </p>
          {preview.map((l) => (
            <div key={l.itemId} className="border-t border-line pt-2">
              <strong>{l.name}</strong> ·{" "}
              {quantity(
                (Number(l.baseQuantity) / Number(factor(l.unit))).toFixed(6),
              )}{" "}
              {unitLabel(l.unit)} · {money(l.amount)}
              <PriceCheck line={l} items={items} quote={quote} />
            </div>
          ))}
          <p className="text-lg font-bold">Total {money(readAmount(total))}</p>
          <p className="rounded-lg bg-primary-soft p-3">
            {receive
              ? "Al confirmar se registra la recepción, aumenta el stock y queda pendiente el pago."
              : "Este registro no mueve existencias ni caja."}{" "}
            Los costos de reposición se revisan por separado.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => setReview(false)}
            >
              Volver a editar
            </Button>
            <Button disabled={busy} onClick={() => void confirm()}>
              {busy
                ? "Registrando…"
                : receive
                  ? "Confirmar e ingresar stock"
                  : "Confirmar comprobante"}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (
              !seller.trim() ||
              !number.trim() ||
              !readAmount(total, 2, true) ||
              (!purchase && !concept.trim()) ||
              (receive && (!place || !supplier))
            ) {
              setError(
                "Completá el proveedor, el número, el total y los datos del movimiento.",
              );
              return;
            }
            if (purchase && (reason || !matches)) {
              setError(
                reason ||
                  "Los renglones más el envío deben coincidir con el total.",
              );
              return;
            }
            setReview(true);
          }}
        >
          <fieldset disabled={reading} className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="grid gap-1 font-medium">
                Tipo de registro
                <Select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as DocumentKind);
                    setError("");
                  }}
                >
                  {Object.entries(kinds).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </label>
              {!photo && (
                <label className="grid gap-1 font-medium">
                  Foto de factura o ticket
                  <Input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="h-11"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void read(file);
                    }}
                  />
                </label>
              )}
            </div>
            <p className="text-xs leading-relaxed text-muted">
              La lectura se hace en tu dispositivo. Al confirmar, la foto se
              guarda en privado para los administradores de esta sucursal. Usá
              una imagen nítida y sin datos de tarjeta.
            </p>
            {(reading || message) && (
              <p role="status" className="text-sm font-medium text-blue">
                {reading
                  ? "Leyendo el comprobante… La primera vez puede demorar un minuto."
                  : message}
              </p>
            )}
            {receive && (
              <p className="text-xs">
                Si falta el proveedor,{" "}
                <Link
                  href="/inventory/suppliers"
                  target="_blank"
                  className="text-blue underline"
                >
                  crealo en Proveedores
                </Link>{" "}
                y{" "}
                <button
                  type="button"
                  className="text-blue underline"
                  onClick={() => {
                    void request<Options>(branchId, "?options=1")
                      .then(refreshOptions)
                      .catch((e) => setError(errorText(e)));
                  }}
                >
                  actualizá el listado
                </button>
                .
              </p>
            )}
            <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {receive ? (
                <div>
                  <p className="mb-1 font-medium">Proveedor</p>
                  <SearchCombobox
                    id="invoice-vendor"
                    label="Proveedor"
                    required
                    value={supplier}
                    selectedLabel={selected?.name ?? ""}
                    options={options.vendors}
                    onChange={setSupplier}
                    onSearch={() => {}}
                  />
                </div>
              ) : (
                <label>
                  Proveedor o comercio
                  <Input
                    required
                    value={vendor}
                    maxLength={160}
                    onChange={(e) => setVendor(e.target.value)}
                  />
                </label>
              )}
              <label>
                Fecha de {receive ? "recepción" : "comprobante"}
                <Input
                  type="date"
                  value={day}
                  required
                  max={options.today}
                  onChange={(e) => setDay(e.target.value)}
                />
              </label>
              <label>
                Número o referencia única
                <Input
                  maxLength={100}
                  required
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                />
              </label>
              {receive && (
                <label>
                  Destino del stock
                  <Select
                    required
                    value={place}
                    onChange={(e) => setPlace(e.target.value)}
                  >
                    <option value="">Elegí una ubicación</option>
                    {options.locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              <label>
                {purchase ? "Observaciones" : "Concepto del gasto"}
                <Input
                  value={concept}
                  required={!purchase}
                  maxLength={180}
                  placeholder={
                    purchase ? "Opcional" : "Ej. Electricidad de enero"
                  }
                  onChange={(e) => setConcept(e.target.value)}
                />
              </label>
            </div>
            {purchase && (
              <>
                <p className="text-muted">
                  Usá cantidades totales en kg, litros o unidades. Por ejemplo,
                  para una caja de 12 leches de un litro, ingresá 12 L y el
                  importe de toda la caja. Cargá el importe final de cada línea
                  con descuentos e impuestos, sin flete. Al confirmar la
                  reposición se tomará ese valor con su parte del envío, sin
                  descontar IVA automáticamente.
                </p>
                {lines.map((l, i) => (
                  <div key={i} className="space-y-2 border-t border-line pt-3">
                    {l.label && (
                      <p className="text-xs text-muted">Lectura · {l.label}</p>
                    )}
                    <div className="grid grid-cols-2 items-end gap-2 md:grid-cols-[2fr_1fr_1fr_auto]">
                      <div className="col-span-2 min-w-0 md:col-span-1">
                        <p className="mb-1 font-medium">Insumo {i + 1}</p>
                        <SearchCombobox
                          id={"inv-item-" + i}
                          label={"Insumo " + (i + 1)}
                          required
                          value={l.itemId}
                          options={names}
                          selectedLabel={
                            names.find((n) => n.id === l.itemId)?.name ?? ""
                          }
                          onChange={(v) => {
                            const item = available.find((x) => x.id === v);
                            update(i, {
                              itemId: v,
                              unit: item?.unit ?? "",
                              quantity: item?.unit === l.unit ? l.quantity : "",
                            });
                          }}
                          onSearch={() => {}}
                        />
                      </div>
                      <CostField
                        label={
                          "Cantidad" +
                          (l.unit ? " (" + unitLabel(l.unit) + ")" : "")
                        }
                        value={l.quantity}
                        onChange={(quantity) => update(i, { quantity })}
                      />
                      <CostField
                        label="Importe de línea ($)"
                        value={l.amount}
                        onChange={(amount) => update(i, { amount })}
                      />
                      <Button
                        variant="outline"
                        type="button"
                        aria-label={"Quitar línea " + (i + 1)}
                        onClick={() =>
                          setLines(
                            lines.length === 1
                              ? [blank()]
                              : lines.filter((_, j) => j !== i),
                          )
                        }
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                    {preview[i] && (
                      <PriceCheck
                        line={preview[i]}
                        items={items}
                        quote={quote}
                      />
                    )}
                  </div>
                ))}
                <Button
                  variant="outline"
                  type="button"
                  disabled={lines.length >= 30}
                  onClick={() => setLines([...lines, blank()])}
                >
                  <Plus className="size-4" />
                  Agregar insumo
                </Button>
              </>
            )}
            <div className="flex flex-wrap items-end gap-3">
              {purchase && (
                <CostField
                  label="Envío del proveedor ($)"
                  value={shipping}
                  placeholder="0"
                  onChange={setShipping}
                />
              )}
              <CostField
                label="Total comprobante con envío ($)"
                value={total}
                onChange={setTotal}
              />
              {purchase && sum && (
                <p
                  className={
                    matches
                      ? "font-bold text-emerald-800"
                      : "font-bold text-amber-900"
                  }
                >
                  Suma con envío {money(sum)} ·{" "}
                  {matches ? "Coincide" : "Revisar total"}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" type="button" onClick={cancel}>
                Cancelar
              </Button>
              <Button type="submit">Revisar comprobante</Button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
