"use client";
import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  PenLine,
  Plus,
  ReceiptText,
  Trash2,
  X,
  ArrowRight,
  FileCheck2,
  PackagePlus,
  Wallet,
  CircleAlert,
  ImageIcon,
  ListFilter,
} from "lucide-react";
import { money, quantity } from "@/lib/number-format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import {
  factor,
  invoiceBalance,
  localAmount,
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
import {
  readInvoiceText,
  reconcileAdjustments,
  type Adjustment,
} from "@/modules/pricing/scan-invoice";
import {
  resolveLine,
  supplierScope,
  teachingFor,
  type EditableLine,
} from "@/modules/pricing/invoice-matching";
import { MatchStatus, PackEditor } from "./invoice-matching";
import {
  quoteShipments,
  readAmount,
  unitLabel,
  type Ingredient,
  type CostSettings,
} from "@/modules/pricing/shipments";
import { displayDate } from "./financial-summary";
import { prepareInvoice, recognizePhoto } from "./invoice-ocr";
import { cn } from "@/lib/utils";
import { cents, integer } from "@/modules/inventory/decimal";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { DropArea, InvoiceActions, InvoicePhoto } from "./invoice-source";
import {
  BalanceDialog,
  blankPayment,
  PaymentFields,
  PaymentReview,
  paymentPreview,
} from "./invoice-payment";
import {
  splitInvoiceVat,
  type InvoiceVat,
  type VatDraft,
} from "@/modules/pricing/invoice-vat";
import { vatRates } from "@/modules/pricing/amounts";
const route = "/api/finance/invoices";
function VatSummary({ vat }: { vat: InvoiceVat }) {
  return (
    <section className="space-y-2 rounded-lg bg-surface p-3 text-sm">
      <h4 className="font-bold">
        Factura A ·{" "}
        {vat.creditable ? "IVA computable" : "IVA incluido en el costo"}
      </h4>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Neto sin IVA", vat.net],
          ["IVA discriminado", vat.tax],
          ["Crédito fiscal", vat.credit],
          ["Costo", vat.cost],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="break-all font-semibold tabular-nums">
              {money(value)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
function RateField({
  label,
  value,
  change,
}: {
  label: string;
  value: VatDraft["rate"];
  change: (v: VatDraft["rate"]) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[13px] font-semibold">
      {label}
      <Select
        className="form-control"
        optionOrder="preserve"
        value={value}
        onChange={(e) => change(e.target.value as VatDraft["rate"])}
      >
        {vatRates.map((r) => (
          <option value={r} key={r}>
            {localAmount(r)} %
          </option>
        ))}
      </Select>
    </label>
  );
}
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
  initialKind?: DocumentKind;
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
  return <BranchInvoices key={props.branchId} {...props} />;
}
function BranchInvoices(props: Props) {
  const { branchId, active, quote, settings, review, openHistory } = props;
  const [options, setOptions] = useState<Options>(),
    [history, setHistory] = useState<Invoice[]>([]);
  const [paying, setPaying] = useState<{ doc: Invoice; balance: string }>();
  const items = useMemo(() => {
    const known = new Map(props.items.map((i) => [i.id, i]));
    for (const item of options?.catalog ?? []) {
      known.set(item.id, {
        cost: null,
        source: "missing",
        ...known.get(item.id),
        ...item,
      });
    }
    return Array.from(known.values());
  }, [props.items, options]);
  const [notice, setNotice] = useState(""),
    [failure, setFailure] = useState(""),
    [refresh, setRefresh] = useState(0),
    [loaded, setLoaded] = useState(false);
  const [range, setRange] = useState<{ from: string; to: string }>(),
    [draft, resetDraft] = useState(0),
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
  const withVat = history.flatMap((d) => (d.vat ? [d.vat] : []));
  const vatTotal = (key: "tax" | "credit") =>
    money(cents(withVat.reduce((s, v) => s + integer(v[key]), 0n)));
  const purchases = history.filter((v) => v.kind !== "expense");
  const sum = (entries: Invoice[]) =>
    entries.length === 0
      ? "Sin registros"
      : entries.some((d) => d.total === null)
        ? "Importes pendientes"
        : money(entries.reduce((a, b) => a + Number(b.total), 0).toFixed(2));
  return (
    <section className="space-y-4 text-sm">
      {!options && !failure && (
        <div role="status" className={panel}>
          Preparando la carga de comprobantes…
        </div>
      )}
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
      {options && (
        <InvoiceForm
          key={draft}
          {...props}
          items={items}
          options={options}
          refreshOptions={setOptions}
          cancel={() => resetDraft((v) => v + 1)}
          started={() => setNotice("")}
          saved={(id, day, kind, paymentNotice) => {
            resetDraft((v) => v + 1);
            setOptions(undefined);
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
                ? "Compra registrada en Compras y stock actualizado. " +
                    paymentNotice
                : kind === "historical"
                  ? "Compra incorporada al histórico sin modificar stock, caja ni reposición."
                  : "Gasto registrado sin movimientos de stock ni de caja.",
            );
            update();
          }}
        />
      )}
      {paying && options && active && (
        <BalanceDialog
          {...paying}
          branchId={branchId}
          options={options}
          close={() => {
            setPaying(undefined);
            update();
          }}
          saved={() => {
            setNotice(
              "Pago registrado en Compras. El stock se mantiene sin cambios.",
            );
            setPaying(undefined);
            update();
          }}
        />
      )}
      <section
        className="min-w-0 rounded-[13px] border border-line bg-white"
        aria-label="Historial de comprobantes"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div>
            <h3 className="text-lg font-extrabold">
              Historial de comprobantes
            </h3>
            <p className="mt-1 text-sm text-muted">
              Incluye las recepciones de{" "}
              <Link
                className="font-semibold text-blue hover:underline"
                href="/inventory/purchases?selectedTab=receipts"
              >
                Compras
              </Link>
              . Abrí una compra para registrar un pago o consultá los saldos por
              proveedor en{" "}
              <Link
                className="font-semibold text-blue hover:underline"
                href="/inventory/purchases?selectedTab=accounts"
              >
                Cuentas corrientes
              </Link>
              .
            </p>
          </div>
          {options && (
            <form
              key={from + "-" + to}
              className="grid w-full min-w-0 grid-cols-2 items-end gap-2 sm:w-auto sm:grid-cols-[1fr_1fr_auto]"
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
              <label className="grid min-w-0 gap-1 text-xs font-semibold text-muted">
                Desde
                <Input
                  className="min-w-0 text-brand"
                  type="date"
                  name="from"
                  required
                  defaultValue={from}
                  max={options.today}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-semibold text-muted">
                Hasta
                <Input
                  className="min-w-0 text-brand"
                  type="date"
                  name="to"
                  required
                  defaultValue={to}
                  max={options.today}
                />
              </label>
              <Button
                variant="outline"
                className="col-span-2 sm:col-span-1"
                type="submit"
              >
                <ListFilter />
                Consultar
              </Button>
            </form>
          )}
        </div>
        {!loaded ? (
          <p className="border-t border-line p-5 text-muted">
            {failure ? "Historial pendiente." : "Buscando comprobantes…"}
          </p>
        ) : (
          <>
            {history.length > 0 && (
              <div className="flex flex-wrap gap-x-10 gap-y-2 border-y border-line bg-surface px-4 py-3 sm:px-5">
                {[
                  ["Compras con flete", sum(purchases)],
                  [
                    "Gastos generales",
                    sum(history.filter((v) => v.kind === "expense")),
                  ],
                  ...(withVat.length
                    ? [
                        ["IVA de facturas A", vatTotal("tax")],
                        ["Crédito fiscal registrado", vatTotal("credit")],
                      ]
                    : []),
                ].map(([label, value]) => (
                  <div
                    className="flex flex-wrap items-baseline gap-2 text-sm text-muted"
                    key={label}
                  >
                    {label}
                    <strong className="text-base font-extrabold tabular-nums text-brand">
                      {value}
                    </strong>
                  </div>
                ))}
              </div>
            )}
            {!history.length && (
              <div className="grid justify-items-center gap-1 border-t border-line px-5 py-10 text-center sm:py-12">
                <ReceiptText
                  className="mb-2 size-8 text-muted"
                  strokeWidth={1.5}
                />
                <p className="text-base font-bold">
                  Sin comprobantes en este período
                </p>
                <p className="text-sm text-muted">
                  Probá con otras fechas o cargá tu primer comprobante.
                </p>
              </div>
            )}
            {history.map((doc) => {
              const balance =
                doc.kind === "receipt" && doc.total && doc.paidAmount
                  ? invoiceBalance(doc.total, doc.paidAmount)
                  : null;
              const settled = balance === "0.00";
              return (
                <details
                  open={opened === doc.id}
                  key={doc.id}
                  className="group min-w-0 border-b border-line last:border-b-0"
                  onToggle={(e) => {
                    if (e.currentTarget.open) setOpened(doc.id);
                    else setOpened((old) => (old === doc.id ? "" : old));
                  }}
                >
                  <summary className="grid min-h-16 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 p-4 hover:bg-surface focus-visible:outline-2 focus-visible:outline-blue sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] sm:px-5 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0">
                      <strong className="flex items-center gap-2 break-words [overflow-wrap:anywhere]">
                        {doc.vendor}
                        {doc.photo && (
                          <ImageIcon
                            className="size-4 shrink-0 text-blue"
                            aria-label="Con foto"
                          />
                        )}
                      </strong>
                      <span className="mt-0.5 block break-words text-xs text-muted">
                        {displayDate(doc.day)}
                        {doc.number && " · " + doc.number}
                      </span>
                    </span>
                    <span className="col-span-3 row-start-2 text-xs text-muted sm:col-span-1 sm:row-start-auto sm:text-sm">
                      {kinds[doc.kind]}
                      {balance !== null && (
                        <span
                          className={cn(
                            "mt-0.5 block text-[13px] font-bold",
                            settled ? "text-emerald-800" : "text-amber-900",
                          )}
                        >
                          {settled
                            ? "Pagada"
                            : doc.paidAmount === "0.00"
                              ? "Pendiente"
                              : "Parcialmente pagada"}
                          {!settled && " · Saldo " + money(balance)}
                        </span>
                      )}
                    </span>
                    <strong className="text-right tabular-nums">
                      {money(doc.total)}
                    </strong>
                    <ChevronDown className="size-4 text-muted group-open:rotate-180" />
                  </summary>
                  <div className="space-y-2 bg-surface px-4 pb-3 sm:px-5">
                    {balance !== null && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-3">
                        <span className="tabular-nums">
                          Pagado{" "}
                          <strong>{money(doc.paidAmount ?? null)}</strong> ·
                          Saldo <strong>{money(balance)}</strong>
                        </span>
                        {!settled &&
                          (doc.receiptId ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setPaying({ doc, balance });
                                setNotice("");
                              }}
                            >
                              Registrar pago
                            </Button>
                          ) : (
                            <Link
                              href="/inventory/purchases?selectedTab=receipts"
                              className="text-blue underline"
                            >
                              Ver proveedor y transportista en Compras
                            </Link>
                          ))}
                      </div>
                    )}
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
                    {doc.vat && <VatSummary vat={doc.vat} />}
                    {doc.lines.map((l, i) => {
                      const item = items.find((k) => k.id === l.itemId),
                        next = landed(l),
                        before = currentUnit(l, items, quote);
                      const local = priceFromInvoice(l, settings, item);
                      const repeated =
                        doc.lines.filter((k) => k.itemId === l.itemId).length >
                        1;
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
                            {l.vat &&
                              " · IVA " +
                                localAmount(l.vat.rate) +
                                " % · " +
                                money(l.vat.tax)}
                            {l.link && (
                              <p className="mt-1 break-words text-[13px] text-muted">
                                Vinculación confirmada · {l.link.key}
                                {l.link.size &&
                                  " · " +
                                    l.link.size +
                                    " " +
                                    unitLabel(l.unit) +
                                    " por bulto"}
                              </p>
                            )}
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
              );
            })}
          </>
        )}
      </section>
    </section>
  );
}
function InvoiceForm({
  initialKind = "historical",
  active,
  started,
  branchId,
  items,
  options,
  quote,
  saved,
  cancel,
  refreshOptions,
}: Props & {
  started: () => void;
  options: Options;
  refreshOptions: (options: Options) => void;
  saved: (
    id: string,
    day: string,
    kind: DocumentKind,
    paymentNotice: string,
  ) => void;
  cancel: () => void;
}) {
  const [open, setOpen] = useState(false),
    [discard, setDiscard] = useState(false);
  const scanner = useRef<AbortController | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      scanner.current?.abort();
    },
    [],
  );
  const [id] = useState(() => crypto.randomUUID());
  const [invoiceA, setInvoiceA] = useState(false);
  const [tax, setTax] = useState<VatDraft>({
    basis: "gross",
    rate: "21.00",
    rates: [],
    shippingRate: "21.00",
    creditable: false,
    printed: "",
  });
  const [payment, setPayment] = useState(() => blankPayment(options.today));
  const [kind, setKind] = useState<DocumentKind>(initialKind),
    [vendor, setVendor] = useState(""),
    [supplier, setSupplier] = useState(""),
    [place, setPlace] = useState("");
  const [day, setDay] = useState(options.today),
    [number, setNumber] = useState(""),
    [concept, setConcept] = useState(""),
    [total, setTotal] = useState(""),
    [shipping, setShipping] = useState("");
  const [drafts, setLines] = useState<EditableLine[]>([blank()]),
    [adjustments, setAdjustments] = useState<Adjustment[]>([]),
    [allocated, setAllocated] = useState(false),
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
  const update = (index: number, patch: Partial<EditableLine>) =>
    setLines((old) =>
      old.map((v, j) => (index === j ? { ...v, ...patch } : v)),
    );
  const selected = options.vendors.find((v) => v.id === supplier);
  const seller = receive ? (selected?.name ?? "") : vendor;
  const scope = supplierScope(
    options.vendors,
    seller,
    receive ? supplier : undefined,
  );
  const lines = useMemo(
    () =>
      drafts.map((line) =>
        resolveLine(line, available, {
          scope,
          links: options.links ?? [],
          presentations: options.presentations ?? [],
        }),
      ),
    [drafts, available, scope, options],
  );
  const learning = lines.map((line, i) =>
    drafts[i].skipLearning ? undefined : teachingFor(line),
  );
  const remembered = learning.filter(Boolean).length;
  function choose(index: number, itemId: string) {
    const old = lines[index];
    if (old.itemId === itemId) return;
    const unit = available.find((i) => i.id === itemId)?.unit ?? "";
    update(index, {
      itemId,
      unit,
      picked: true,
      size: undefined,
      packs: undefined,
      manualQuantity: !old.label && (!old.unit || old.unit === unit),
      quantity:
        !old.label && (!old.unit || old.unit === unit) ? old.quantity : "",
    });
    setError("");
  }
  const allocation =
    !allocated && purchase && !invoiceA
      ? reconcileAdjustments(lines, adjustments, shipping, total)
      : null;
  function refreshCatalog() {
    void request<Options>(branchId, "?options=1")
      .then(refreshOptions)
      .catch((e) => setError(errorText(e)));
  }
  const typedTotal = readAmount(total, 2, true);
  const draftVat: VatDraft | undefined = invoiceA
    ? {
        ...tax,
        basis: purchase ? tax.basis : "gross",
        rates: purchase ? drafts.map((l) => l.vatRate ?? tax.rate) : [],
      }
    : undefined;
  const netEntry = draftVat?.basis === "net";
  let freight = readAmount(purchase ? shipping || "0" : "0");
  let preview: InvoiceLine[] = [];
  let breakdown: InvoiceVat | null = null;
  let reason = "";
  try {
    if (!freight) throw new Error("Revisá el flete.");
    const split = splitInvoiceVat(
      purchase ? invoiceLines(lines, available, freight) : [],
      freight,
      typedTotal,
      draftVat,
    );
    preview = split.lines;
    freight = split.shipping;
    breakdown = split.vat;
    if (purchase && new Set(lines.map((l) => l.itemId)).size !== lines.length)
      reason = "Agrupá los renglones repetidos del mismo insumo.";
  } catch (e) {
    reason = errorText(e);
  }
  const settlement = paymentPreview(payment, typedTotal, options);
  const matches =
    preview.length > 0 && !!freight && totalOf(preview, freight) === typedTotal;
  const parsed = lines.map((l) => readAmount(l.amount, 2, true));
  const subtotal = parsed.every(Boolean)
    ? cents(parsed.reduce((s, x) => s + integer(x!), 0n))
    : null;
  const expected =
    breakdown && purchase
      ? totalOf(preview, freight!)
      : !invoiceA && subtotal && freight
        ? cents(integer(subtotal) + integer(freight))
        : null;
  const delta =
    expected && typedTotal ? integer(typedTotal) - integer(expected) : null;
  const dirty = !!(
    invoiceA ||
    reading ||
    vendor ||
    supplier ||
    place ||
    number ||
    concept ||
    total ||
    shipping ||
    photo ||
    day !== options.today ||
    kind !== initialKind ||
    lines.length > 1 ||
    lines[0].amount ||
    lines[0].itemId ||
    lines[0].quantity ||
    lines[0].label
  );
  function edit() {
    setOpen(true);
    setDiscard(false);
    started();
  }
  function pause() {
    if (!busy) {
      setOpen(false);
      setDiscard(false);
      if (!dirty) cancel();
    }
  }
  function go(toReview: boolean) {
    setReview(toReview);
    setError("");
    setDiscard(false);
    body.current?.scrollTo(0, 0);
    editor.current?.scrollTo(0, 0);
    body.current?.focus({ preventScroll: true });
  }
  function skip() {
    scanner.current?.abort();
    setReading(false);
    setMessage("Foto adjunta. Completá los datos a mano.");
  }
  async function read(file: File) {
    if (busy || reading) return;
    edit();
    setReview(false);
    setMessage("");
    setError("");
    setReading(true);
    const task = new AbortController();
    scanner.current = task;
    let prepared = false;
    const timer = window.setTimeout(() => {
      task.abort();
      setReading(false);
      setMessage(
        prepared
          ? "La lectura demoró demasiado. La imagen sigue adjunta, podés completar los datos a mano."
          : "No se pudo abrir el archivo. Probá con una foto más chica.",
      );
    }, 65000);
    task.signal.addEventListener("abort", () => window.clearTimeout(timer), {
      once: true,
    });
    try {
      const url = await prepareInvoice(file);
      if (task.signal.aborted) return;
      const previous = readInvoiceText(original, available);
      setPhoto(url);
      setOriginal("");
      setAdjustments([]);
      setAllocated(false);
      prepared = true;
      const result = await recognizePhoto(url, task.signal);
      if (task.signal.aborted) return;
      setOriginal(result);
      const info = readInvoiceText(result, available);
      setAdjustments(info.adjustments);
      if (/\bfactura\s*["'“”]?\s*A\b/i.test(result)) {
        setInvoiceA(true);
        const taxes = info.adjustments.filter((a) =>
          /^i\.?v\.?a\b/i.test(a.label),
        );
        if (taxes.length) {
          const sum = taxes.reduce(
            (s, a) => s + integer(readAmount(a.amount)!),
            0n,
          );
          const input = info.lines.reduce(
            (s, a) => s + integer(readAmount(a.amount) ?? "0.00"),
            integer(readAmount(info.shipping) ?? "0.00"),
          );
          setTax((t) => ({
            ...t,
            printed: localAmount(cents(sum)),
            basis:
              input + sum === integer(readAmount(info.total) ?? "0.00")
                ? "net"
                : "gross",
          }));
        }
      }
      // Keep manual corrections when the user retakes a photo.
      function fill(value: string, old: string, next: string) {
        return !value || value === old ? next : value;
      }
      setVendor((value) => fill(value, previous.vendor, info.vendor));
      const vendorId = (text: string) => {
        const id = supplierScope(options.vendors, text);
        return id.startsWith("supplier:") ? id.slice(9) : "";
      };
      setSupplier((value) =>
        fill(value, vendorId(previous.vendor), vendorId(info.vendor)),
      );
      setNumber((value) => fill(value, previous.number, info.number));
      setDay((value) =>
        !value || value === options.today || value === previous.day
          ? info.day && info.day <= options.today
            ? info.day
            : options.today
          : value,
      );
      setTotal((value) => fill(value, previous.total, info.total));
      setShipping((value) => fill(value, previous.shipping, info.shipping));
      setLines((old) =>
        (old.length === 1 &&
          !old[0].itemId &&
          !old[0].quantity &&
          !old[0].amount) ||
        JSON.stringify(old) === JSON.stringify(previous.lines)
          ? info.lines.length
            ? info.lines
            : [blank()]
          : old,
      );
      setMessage(
        info.balanced
          ? "Importes detectados. Revisá los datos con la foto."
          : reconcileAdjustments(
                info.lines,
                info.adjustments,
                info.shipping,
                info.total,
              )
            ? "Hay ajustes que explican la diferencia. Revisalos al pie del detalle."
            : result.trim()
              ? "Lectura parcial. Revisá y completá los campos."
              : "No se detectó texto. Probá otra foto o completá los datos a mano.",
      );
    } catch (e) {
      if (task.signal.aborted) return;
      setMessage(
        prepared
          ? "No se pudo leer el texto. La imagen sigue adjunta. Podés completar los datos a mano."
          : (e instanceof Error && !(e instanceof DOMException)
              ? e.message
              : "No se pudo abrir la imagen. Elegí un JPG, PNG o WebP.") +
              (photo ? " Se conservó la foto anterior." : ""),
      );
    } finally {
      window.clearTimeout(timer);
      if (!task.signal.aborted) setReading(false);
    }
  }
  function validate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (reading || busy) return;
    if (
      !seller.trim() ||
      !number.trim() ||
      (!purchase && !concept.trim()) ||
      (receive && (!place || !supplier))
    )
      return setError("Completá los datos del comprobante.");
    if (!typedTotal)
      return setError("Ingresá el total en pesos. Usá coma para los centavos.");
    if (invoiceA && !breakdown) return setError(reason || "Revisá el IVA.");
    if (purchase && (reason || !matches))
      return setError(
        reason || "Revisá el total y el envío antes de continuar.",
      );
    if (receive && settlement.error) return setError(settlement.error);
    go(true);
  }
  async function confirm() {
    if (busy || !review || reading) return;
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
        vat: draftVat,
        total,
        ...(receive
          ? {
              supplierId: supplier,
              locationId: place,
              payment: settlement.payment,
            }
          : {}),
        ...(photo ? { photo: photo.split(",")[1] } : {}),
        lines: purchase
          ? lines.map(({ itemId, unit, amount, quantity }, i) => ({
              itemId,
              unit,
              quantity,
              amount,
              learn: learning[i],
            }))
          : [],
      });
      saved(
        doc.id,
        day,
        kind,
        settlement.payment
          ? "Pago registrado por " +
              money(settlement.paid) +
              ". Saldo pendiente " +
              money(settlement.balance) +
              "."
          : "Pago pendiente por " + money(typedTotal) + ".",
      );
    } catch (e) {
      setError(errorText(e));
      setReview(false);
      body.current?.scrollTo(0, 0);
      editor.current?.scrollTo(0, 0);
    } finally {
      setBusy(false);
    }
  }
  const details = receive
    ? "Se registrará la compra y se sumará la mercadería al stock. Indicá el estado del pago debajo del total."
    : purchase
      ? "La compra va al histórico. Para registrar una compra nueva y su pago, elegí Ingresar stock."
      : "Guardá el gasto sin mover stock, caja ni presupuesto mensual.";
  const field =
    "grid min-w-0 content-start gap-1.5 text-sm font-semibold text-ink";
  const attached = !!photo || !review;
  const entry = (
    <div className="flex min-w-0 items-center gap-4">
      <div className="hidden size-14 shrink-0 items-center justify-center rounded-xl bg-secondary text-blue sm:flex">
        <ReceiptText strokeWidth={1.65} className="size-7" />
      </div>
      <div className="min-w-0">
        <h2 className="text-xl font-extrabold tracking-tight">
          {dirty ? "Comprobante en curso" : "Nuevo comprobante"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {dirty
            ? [seller, number].filter(Boolean).join(" · ") ||
              "Tenés una carga sin confirmar."
            : "Kybo lee la imagen y vos revisás los datos antes de guardar."}
        </p>
      </div>
    </div>
  );
  return (
    <>
      {dirty ? (
        <div
          className={cn(
            panel,
            "flex flex-wrap items-center justify-between gap-4 space-y-0 sm:p-5",
          )}
        >
          {entry}
          <Button type="button" onClick={edit}>
            <PenLine />
            Continuar carga
          </Button>
        </div>
      ) : (
        <DropArea
          pick={read}
          className="flex flex-wrap items-center justify-between gap-4 rounded-[13px] border border-line bg-white p-4 sm:p-5"
        >
          {entry}
          {active && !open && (
            <div className="w-full min-w-0 sm:w-auto">
              <InvoiceActions pick={read} manual={edit} />
            </div>
          )}
        </DropArea>
      )}
      <Dialog
        open={open && active}
        onOpenChange={(next) => {
          if (!next) pause();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className={cn(
            "flex max-h-[96dvh] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 text-sm text-brand sm:max-h-[94dvh] sm:max-w-[min(94vw,1120px)] [@media(max-height:440px)]:overflow-y-auto",
            !attached && "sm:max-w-2xl",
          )}
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            body.current?.focus();
          }}
        >
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2 sm:px-6 sm:py-2">
            <div className="flex min-w-0 items-center gap-3">
              <ReceiptText className="hidden size-6 text-blue sm:block" />
              <DialogTitle className="text-lg font-extrabold tracking-tight sm:text-xl">
                {review ? "Revisá el comprobante" : "Nuevo comprobante"}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Comprobá los datos, los importes y el efecto sobre el stock
                antes de registrar.
              </DialogDescription>
            </div>
            <Button
              type="button"
              aria-label={dirty ? "Cerrar y conservar borrador" : "Cerrar"}
              title={dirty ? "Cerrar y conservar borrador" : "Cerrar"}
              variant="ghost"
              size="icon"
              className="-mr-2"
              onClick={pause}
              disabled={busy}
            >
              <X className="size-5" />
            </Button>
          </header>
          <div
            tabIndex={-1}
            ref={body}
            className={cn(
              "min-h-0 overflow-y-auto overscroll-contain outline-none [@media(max-height:440px)]:shrink-0",
              attached &&
                "lg:grid lg:grid-cols-[minmax(20rem,34%)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden",
            )}
          >
            {attached && (
              <InvoicePhoto
                url={photo}
                text={original}
                reading={reading}
                message={message}
                pick={read}
                skip={skip}
                clear={() => {
                  setPhoto("");
                  setOriginal("");
                  setAdjustments([]);
                  setMessage("");
                }}
                review={review}
              />
            )}
            <div
              ref={editor}
              className={cn(
                "min-w-0 space-y-5 p-4 sm:px-6 sm:py-5",
                attached &&
                  "lg:overflow-y-auto lg:overscroll-contain lg:scroll-p-5",
              )}
            >
              {review ? (
                <div className="space-y-5">
                  <section>
                    <h3 className="break-words text-xl font-extrabold">
                      {seller}
                    </h3>
                    <p className="mt-1 break-words text-muted">
                      {displayDate(day)} · {number}
                    </p>
                    {concept && <p className="mt-2 break-words">{concept}</p>}
                  </section>
                  <section className="rounded-[9px] bg-secondary p-3 leading-5">
                    <h4 className="font-bold">
                      {kinds[kind]}
                      {receive &&
                        " · " +
                          options.locations.find((l) => l.id === place)?.name}
                    </h4>
                    <p className="mt-1">
                      {receive
                        ? "La mercadería se sumará al stock al confirmar."
                        : details}
                      {purchase &&
                        " Cualquier cambio de reposición requiere otra confirmación."}
                    </p>
                    {purchase && remembered > 0 && (
                      <p className="mt-2 font-semibold">
                        Al confirmar, Kybo recordará{" "}
                        {remembered === 1
                          ? "una vinculación"
                          : remembered + " vinculaciones"}{" "}
                        de {seller} en esta sucursal.
                      </p>
                    )}
                    {purchase && allocated && (
                      <p className="mt-2">
                        Los importes incluyen los ajustes distribuidos.
                      </p>
                    )}
                  </section>
                  {receive && <PaymentReview preview={settlement} />}
                  {purchase && (
                    <div className="divide-y divide-line">
                      {preview.map((l, i) => (
                        <div key={l.itemId} className="space-y-1 py-3">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span>
                              <strong>{l.name}</strong> ·{" "}
                              {quantity(
                                (
                                  Number(l.baseQuantity) /
                                  Number(factor(l.unit))
                                ).toFixed(6),
                              )}{" "}
                              {unitLabel(l.unit)}
                            </span>
                            <strong className="tabular-nums">
                              {money(l.amount)}
                              {l.vat && (
                                <span className="block text-xs font-medium">
                                  IVA {localAmount(l.vat.rate)} % ·{" "}
                                  {money(l.vat.tax)}
                                </span>
                              )}
                            </strong>
                          </div>
                          {learning[i] && (
                            <p className="break-words text-[13px] text-muted">
                              {learning[i].label}{" "}
                              {learning[i].size &&
                                " · " +
                                  learning[i].size +
                                  " " +
                                  unitLabel(l.unit) +
                                  " por bulto"}
                            </p>
                          )}
                          <PriceCheck line={l} items={items} quote={quote} />
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-2 pt-3">
                        <span>Envío</span>
                        <span className="tabular-nums">{money(freight)}</span>
                      </div>
                    </div>
                  )}
                  {breakdown && <VatSummary vat={breakdown} />}
                </div>
              ) : (
                <form
                  id="invoice-editor"
                  className="space-y-4"
                  onSubmit={validate}
                  onChange={() => setError("")}
                >
                  <fieldset className="min-w-0">
                    <legend className="mb-2 text-base font-extrabold">
                      Tipo de registro
                    </legend>
                    <div className="grid grid-cols-3 gap-1 rounded-[10px] bg-surface p-1">
                      {(
                        [
                          ["historical", "Ya en stock", FileCheck2],
                          ["receipt", "Ingresar stock", PackagePlus],
                          ["expense", "Gasto general", Wallet],
                        ] as const
                      ).map(([value, title, Icon]) => (
                        <label
                          className={cn(
                            "relative flex min-h-11 cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] px-1 py-1.5 text-center text-xs leading-4 font-bold transition-colors has-focus-visible:outline-2 has-focus-visible:outline-blue sm:flex-row sm:gap-2 sm:text-sm",
                            kind === value
                              ? "bg-white text-blue ring-1 ring-blue"
                              : "text-muted hover:bg-secondary hover:text-brand",
                          )}
                          key={value}
                        >
                          <input
                            type="radio"
                            className="sr-only"
                            name="kind"
                            checked={kind === value}
                            onChange={() => {
                              setPayment(blankPayment(options.today));
                              setKind(value);
                              setError("");
                            }}
                            value={value}
                          />
                          <Icon
                            aria-hidden="true"
                            className="size-4 shrink-0"
                          />
                          {title}
                        </label>
                      ))}
                    </div>
                    <p
                      aria-live="polite"
                      className="mt-2 text-[13px] leading-5 text-muted"
                    >
                      {details}
                    </p>
                  </fieldset>
                  <div className="grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-x-4">
                    {receive ? (
                      <div className={field}>
                        <label htmlFor="invoice-vendor">Proveedor</label>
                        <SearchCombobox
                          id="invoice-vendor"
                          label="Proveedor"
                          required
                          value={supplier}
                          selectedLabel={selected?.name ?? ""}
                          options={options.vendors}
                          onChange={(id) => {
                            setSupplier(id);
                            setVendor(
                              options.vendors.find((v) => v.id === id)?.name ??
                                "",
                            );
                          }}
                          onSearch={() => {}}
                          placeholder="Buscar proveedor"
                        />
                      </div>
                    ) : purchase ? (
                      <div className={field}>
                        <label htmlFor="invoice-seller">
                          Proveedor o comercio
                        </label>
                        <SearchCombobox
                          id="invoice-seller"
                          label="Proveedor o comercio"
                          value={supplier || vendor}
                          selectedLabel={vendor}
                          options={options.vendors}
                          maxLength={160}
                          required
                          commitOnBlur
                          onChange={(id) => {
                            setSupplier(id);
                            setVendor(
                              options.vendors.find((v) => v.id === id)?.name ??
                                "",
                            );
                          }}
                          onSearch={() => {}}
                          createLabel="Usar este nombre"
                          onCreate={(name) => {
                            setVendor(name);
                            setSupplier("");
                          }}
                          placeholder="Buscar o escribir un nombre"
                        />
                      </div>
                    ) : (
                      <label className={field}>
                        Proveedor o comercio
                        <Input
                          required
                          value={vendor}
                          maxLength={160}
                          onChange={(e) => setVendor(e.target.value)}
                          placeholder="Nombre o razón social"
                        />
                      </label>
                    )}
                    {receive && (
                      <label className={field}>
                        Destino del stock
                        <Select
                          className="form-control"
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
                    {receive && (
                      <div className="flex flex-wrap items-center gap-x-3 text-[13px] sm:col-span-2">
                        <Link
                          href="/inventory/suppliers"
                          target="_blank"
                          className="font-semibold text-blue hover:underline"
                        >
                          Crear proveedor
                        </Link>
                        <button
                          type="button"
                          className="font-semibold text-blue hover:underline"
                          onClick={refreshCatalog}
                        >
                          Actualizar lista
                        </button>
                      </div>
                    )}
                    <label className={field}>
                      Fecha de {receive ? "recepción" : "comprobante"}
                      <Input
                        type="date"
                        value={day}
                        required
                        max={options.today}
                        onChange={(e) => setDay(e.target.value)}
                      />
                    </label>
                    <label className={field}>
                      Número o referencia única
                      <Input
                        maxLength={100}
                        required
                        value={number}
                        placeholder="Ej. 0001-00002418"
                        onChange={(e) => setNumber(e.target.value)}
                      />
                    </label>
                    <label className={field}>
                      {purchase
                        ? "Observaciones (opcional)"
                        : "Concepto del gasto"}
                      <Input
                        value={concept}
                        required={!purchase}
                        maxLength={180}
                        placeholder={
                          purchase
                            ? "Agregar una nota"
                            : "Ej. Electricidad de enero"
                        }
                        onChange={(e) => setConcept(e.target.value)}
                      />
                    </label>
                  </div>
                  <section className="space-y-2 border-t border-line pt-3 text-sm">
                    <label className="flex min-h-10 cursor-pointer items-center gap-2 font-bold">
                      <input
                        className="size-4"
                        type="checkbox"
                        checked={invoiceA}
                        onChange={(e) => setInvoiceA(e.target.checked)}
                      />
                      Factura A · separar IVA
                    </label>
                    {invoiceA && (
                      <>
                        <div className="grid items-end gap-3 sm:grid-cols-2">
                          {purchase && (
                            <label className={field}>
                              Importes de insumos y envío
                              <Select
                                className="form-control"
                                value={tax.basis}
                                onChange={(e) =>
                                  setTax({
                                    ...tax,
                                    basis: e.target.value as VatDraft["basis"],
                                  })
                                }
                              >
                                <option value="gross">Con IVA incluido</option>
                                <option value="net">Netos, sin IVA</option>
                              </Select>
                            </label>
                          )}
                          <RateField
                            label={
                              purchase
                                ? "IVA general de los insumos"
                                : "IVA del gasto"
                            }
                            value={tax.rate}
                            change={(rate) => {
                              setTax({ ...tax, rate });
                              setLines(
                                drafts.map((d) => ({
                                  ...d,
                                  vatRate: undefined,
                                })),
                              );
                            }}
                          />
                          <label className={field}>
                            IVA impreso ($) · opcional
                            <Input
                              inputMode="decimal"
                              value={tax.printed}
                              placeholder="Calcular según alícuotas"
                              maxLength={24}
                              onChange={(e) =>
                                setTax({ ...tax, printed: e.target.value })
                              }
                            />
                          </label>
                          {purchase && !!Number(readAmount(shipping)) && (
                            <RateField
                              label="IVA del envío"
                              value={tax.shippingRate}
                              change={(shippingRate) =>
                                setTax({ ...tax, shippingRate })
                              }
                            />
                          )}
                        </div>
                        <label className="flex min-h-10 cursor-pointer items-center gap-2 font-semibold">
                          <input
                            className="size-4 shrink-0"
                            type="checkbox"
                            checked={tax.creditable}
                            onChange={(e) =>
                              setTax({ ...tax, creditable: e.target.checked })
                            }
                          />
                          Descontar del costo el IVA computable
                        </label>
                        <p className="text-[13px] leading-5 text-muted">
                          Marcá esta opción solo si podés tomar el crédito
                          fiscal. El total a pagar siempre incluye IVA.{" "}
                          {purchase &&
                            "Revisá la tasa de cada insumo y del envío."}
                        </p>
                      </>
                    )}
                  </section>
                  {purchase && (
                    <section className="min-w-0 space-y-2 border-t border-line pt-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-base font-extrabold">Insumos</h3>
                        <details className="max-w-[75%] text-right text-[13px]">
                          <summary className="cursor-pointer font-semibold text-blue">
                            Cómo cargar una caja
                          </summary>
                          <p className="mt-2 text-left leading-5 text-muted">
                            Elegí el insumo y cargá los bultos y su contenido.
                            Dos cajas de 12 litros suman 24 L. También podés
                            escribir el total directamente. Cargá el importe
                            después de descuentos y el envío una sola vez, al
                            pie.{" "}
                            {netEntry
                              ? "Usá importes sin IVA."
                              : "Incluí los impuestos."}
                          </p>
                        </details>
                      </div>
                      {lines.some((l) => l.label) && (
                        <p className="text-[13px] leading-5 text-muted">
                          {scope
                            ? "Kybo usa las vinculaciones confirmadas de este proveedor. Revisá los bultos y el contenido antes de guardar."
                            : "Indicá el proveedor para recuperar sus vinculaciones y presentaciones."}
                        </p>
                      )}
                      {lines.map((l, i) => (
                        <div
                          key={i}
                          className="min-w-0 space-y-1.5 border-b border-line py-2 last-of-type:border-0"
                        >
                          <MatchStatus
                            line={l}
                            suggestion={
                              names.find((n) => n.id === l.suggestion)?.name
                            }
                            choose={(id) => choose(i, id)}
                          />
                          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_minmax(0,1.1fr)_auto]">
                            <div
                              className={cn(field, "col-span-3 sm:col-span-1")}
                            >
                              <label htmlFor={"inv-item-" + i}>
                                Insumo {i + 1}
                              </label>
                              <SearchCombobox
                                id={"inv-item-" + i}
                                label={"Insumo " + (i + 1)}
                                required
                                value={l.itemId}
                                options={names}
                                selectedLabel={
                                  names.find((n) => n.id === l.itemId)?.name ??
                                  ""
                                }
                                placeholder="Buscar insumo"
                                onChange={(v) => choose(i, v)}
                                onSearch={() => {}}
                              />
                            </div>
                            <label className={field}>
                              Cantidad
                              {l.unit ? " (" + unitLabel(l.unit) + ")" : ""}
                              <Input
                                inputMode="decimal"
                                required
                                className="tabular-nums"
                                placeholder="0"
                                maxLength={23}
                                value={l.quantity}
                                onChange={(e) =>
                                  update(i, {
                                    quantity: e.target.value,
                                    manualQuantity: true,
                                    size: undefined,
                                  })
                                }
                              />
                            </label>
                            <label className={field}>
                              {netEntry ? "Neto ($)" : "Importe ($)"}
                              <Input
                                inputMode="decimal"
                                required
                                className="tabular-nums"
                                placeholder="0,00"
                                maxLength={23}
                                value={l.amount}
                                onChange={(e) =>
                                  update(i, { amount: e.target.value })
                                }
                              />
                            </label>
                            <Button
                              size="icon"
                              variant="ghost"
                              type="button"
                              aria-label={"Quitar línea " + (i + 1)}
                              disabled={
                                lines.length === 1 &&
                                !l.itemId &&
                                !l.amount &&
                                !l.quantity &&
                                !l.label
                              }
                              className="text-muted hover:bg-red-50 hover:text-red-800"
                              onClick={() => {
                                setError("");
                                setLines(
                                  lines.length === 1
                                    ? [blank()]
                                    : drafts.filter((_, j) => j !== i),
                                );
                              }}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                          {invoiceA && (
                            <div className="max-w-48">
                              <RateField
                                label={"IVA del insumo " + (i + 1)}
                                value={drafts[i].vatRate ?? tax.rate}
                                change={(vatRate) => update(i, { vatRate })}
                              />
                            </div>
                          )}
                          <PackEditor
                            line={l}
                            index={i}
                            change={(patch) => update(i, patch)}
                            skipLearning={drafts[i].skipLearning}
                          />
                          {preview[i] && (
                            <PriceCheck
                              line={preview[i]}
                              items={items}
                              quote={quote}
                            />
                          )}
                        </div>
                      ))}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <Button
                          variant="outline"
                          className="text-blue"
                          type="button"
                          disabled={lines.length >= 30}
                          onClick={() => {
                            setLines([...drafts, blank()]);
                            setError("");
                            requestAnimationFrame(() =>
                              document
                                .getElementById("inv-item-" + lines.length)
                                ?.focus(),
                            );
                          }}
                        >
                          <Plus />
                          Agregar insumo
                        </Button>
                        <Link
                          className="flex min-h-11 items-center text-[13px] font-semibold text-blue hover:underline"
                          href="/inventory/items"
                          target="_blank"
                          rel="noopener"
                        >
                          Crear insumo ↗
                        </Link>
                        <button
                          type="button"
                          className="min-h-11 text-[13px] font-semibold text-blue hover:underline"
                          onClick={refreshCatalog}
                        >
                          Actualizar insumos
                        </button>
                      </div>
                    </section>
                  )}
                  {purchase && adjustments.length > 0 && (
                    <section className="space-y-1.5 rounded-lg bg-surface p-3 text-[13px] leading-5">
                      <h3 className="font-bold">
                        Descuentos e impuestos detectados
                      </h3>
                      {adjustments.map((a, i) => (
                        <p key={i} className="break-words tabular-nums">
                          {a.label}
                        </p>
                      ))}
                      {allocation ? (
                        <>
                          <p>
                            Estos ajustes explican la diferencia. Podés
                            repartirlos según el importe de cada insumo si
                            corresponden a toda la compra.
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setLines(
                                drafts.map((l, i) => ({
                                  ...l,
                                  amount: allocation[i],
                                })),
                              );
                              setAllocated(true);
                              setError("");
                            }}
                          >
                            Distribuir ajustes
                          </Button>
                        </>
                      ) : (
                        <p className="text-muted">
                          {invoiceA
                            ? "Revisá los descuentos y las alícuotas. Kybo separa el IVA una sola vez."
                            : allocated
                              ? "Ajustes distribuidos. Revisá los importes finales."
                              : delta === 0n
                                ? "Los importes ya coinciden. No se aplican ajustes adicionales."
                                : "Revisá los importes finales de cada insumo. No se sumaron ajustes automáticamente."}
                        </p>
                      )}
                    </section>
                  )}
                  <section className="space-y-2 border-t border-line pt-3">
                    <div className="grid items-end gap-3 sm:grid-cols-2 sm:gap-4">
                      {purchase && (
                        <label className={field}>
                          {netEntry
                            ? "Envío neto ($) · opcional"
                            : "Envío ($) · opcional"}
                          <Input
                            inputMode="decimal"
                            className="tabular-nums"
                            value={shipping}
                            placeholder="0,00"
                            maxLength={24}
                            onChange={(e) => setShipping(e.target.value)}
                          />
                        </label>
                      )}
                      <label
                        className={cn(field, !purchase && "sm:col-span-2")}
                      >
                        {purchase
                          ? "Total con envío ($)"
                          : "Total del gasto ($)"}
                        <Input
                          required
                          inputMode="decimal"
                          value={total}
                          maxLength={24}
                          className="font-bold tabular-nums"
                          placeholder="0,00"
                          onChange={(e) => setTotal(e.target.value)}
                        />
                      </label>
                    </div>
                  </section>
                  {breakdown && <VatSummary vat={breakdown} />}
                  {invoiceA && reason && typedTotal && (
                    <p className="text-sm text-amber-900">{reason}</p>
                  )}
                  {receive && (
                    <PaymentFields
                      value={payment}
                      set={(value) => {
                        setPayment(value);
                        setError("");
                      }}
                      preview={settlement}
                      today={options.today}
                    />
                  )}
                </form>
              )}
            </div>
          </div>
          <footer className="shrink-0 space-y-2 border-t border-line bg-white p-3 sm:px-6">
            {error && (
              <p
                role="alert"
                className="flex items-start gap-2 text-sm font-semibold text-red-800"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                {error}
              </p>
            )}
            {discard ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">¿Descartar el borrador?</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDiscard(false)}
                  >
                    Seguir editando
                  </Button>
                  <Button variant="destructive" type="button" onClick={cancel}>
                    Descartar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="grid w-full gap-0.5 sm:w-auto"
                  aria-live="polite"
                >
                  <div className="flex items-baseline justify-between gap-3 sm:justify-start">
                    <span className="text-sm font-semibold text-muted">
                      {!review && purchase && expected && !typedTotal
                        ? "Insumos y envío"
                        : "Total"}
                    </span>
                    <strong className="break-all text-lg leading-6 font-extrabold tabular-nums">
                      {typedTotal
                        ? money(typedTotal)
                        : !review && purchase && expected
                          ? money(expected)
                          : "—"}
                    </strong>
                  </div>
                  {!review &&
                    purchase &&
                    delta !== null &&
                    (delta === 0n ? (
                      <strong className="flex items-center gap-1 text-xs text-emerald-800">
                        <Check className="size-4" />
                        El total coincide
                      </strong>
                    ) : (
                      <strong className="text-xs text-amber-900">
                        {delta > 0n ? "Faltan " : "Sobran "}
                        {money(cents(delta > 0n ? delta : -delta))} en el
                        detalle
                      </strong>
                    ))}
                </div>{" "}
                <div
                  className={cn(
                    "flex w-full flex-wrap justify-end gap-2 sm:w-auto",
                    review && "max-sm:[&>button]:w-full",
                    !review && "max-sm:[&>button]:px-2",
                  )}
                >
                  {review ? (
                    <>
                      <Button
                        type="button"
                        disabled={busy}
                        variant="outline"
                        onClick={() => go(false)}
                      >
                        Volver a editar
                      </Button>
                      <Button
                        type="button"
                        disabled={busy}
                        onClick={() => void confirm()}
                      >
                        {busy
                          ? "Registrando…"
                          : receive
                            ? settlement.payment
                              ? "Confirmar compra y pago"
                              : "Confirmar e ingresar stock"
                            : "Confirmar comprobante"}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => (dirty ? setDiscard(true) : cancel())}
                      >
                        Cancelar
                      </Button>
                      <Button
                        form="invoice-editor"
                        type="submit"
                        disabled={busy || reading}
                      >
                        Revisar comprobante
                        <ArrowRight className="hidden sm:inline" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )}
          </footer>
        </DialogContent>
      </Dialog>
    </>
  );
}
