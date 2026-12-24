"use client";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Download,
  FileImage,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useQuerySearch } from "@/components/ui/use-query-search";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { money } from "@/lib/number-format";
import { integer } from "@/modules/inventory/decimal";
import {
  accountSheets,
  accountTotals,
  dateLabel,
  urgency,
  type AccountData,
  type SupplierAccount,
} from "@/modules/inventory/supplier-account";
import { AccountForm, type Action } from "./supplier-account-form";

const route = "/api/purchases/accounts";
const panel = "min-w-0 rounded-[13px] border border-line bg-white";
const label = "text-xs font-semibold text-muted";
const row = "grid gap-3 border-t border-line px-4 py-4 sm:px-5";
const cols =
  "grid-cols-2 lg:grid-cols-[minmax(160px,1.5fr)_repeat(4,minmax(0,1fr))_24px] lg:items-center lg:text-right";
const filters = {
  all: "Todos los proveedores",
  due: "Con deuda",
  overdue: "Con deuda vencida",
  soon: "Próximos a vencer",
  available: "Con saldo a favor",
  undated: "Sin vencimiento",
  unknown: "Con importes pendientes",
};
function positive(value: string) {
  return integer(value) > 0n;
}
function Export({
  accounts,
  today,
}: {
  accounts: SupplierAccount[];
  today: string;
}) {
  const [failure, setFailure] = useState(false);
  return (
    <div>
      <Button
        variant="outline"
        disabled={!accounts.length}
        onClick={async () => {
          try {
            const { downloadBook } = await import("@/lib/xlsx");
            downloadBook(
              "Kybo-cuentas-" + today,
              accountSheets(accounts, today),
            );
            setFailure(false);
          } catch {
            setFailure(true);
          }
        }}
      >
        <Download />
        Exportar Excel
      </Button>
      {failure && <p role="alert">No se pudo descargar el Excel.</p>}
    </div>
  );
}
export function SupplierAccounts({
  branchId,
  active,
  onBusy,
}: {
  branchId?: string;
  active: boolean;
  onBusy: (b: boolean) => void;
}) {
  const { query, updateQuery } = useUrlQuery();
  const [search, change, flush] = useQuerySearch("supplierQ");
  const [data, setData] = useState<AccountData>(),
    [failure, setFailure] = useState(""),
    [pending, setPending] = useState(true),
    [notice, setNotice] = useState("");
  const [revision, refresh] = useState(0);
  const [editing, edit] = useState<{
    account: SupplierAccount;
    action: Action;
  }>();
  const selected = query.get("supplierAccount"),
    filter = query.get("accountFilter") || "all";
  const account =
    editing?.account ?? data?.accounts.find((a) => a.id === selected);
  const totals = accountTotals(data?.accounts ?? []);
  const owing = data?.accounts.filter((a) => positive(a.due)).length ?? 0;
  const filtered =
    data?.accounts.filter(
      (a) =>
        a.name
          .toLocaleLowerCase("es")
          .includes(search.trim().toLocaleLowerCase("es")) &&
        (filter === "undated" || filter === "unknown"
          ? a[filter] > 0
          : filter === "due" ||
              filter === "overdue" ||
              filter === "soon" ||
              filter === "available"
            ? positive(a[filter])
            : true),
    ) ?? [];
  const reload = () => {
    setPending(true);
    setFailure("");
    refresh((v) => v + 1);
  };
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController(),
      signal = controller.signal;
    async function load() {
      try {
        const res = await fetch(route, {
          cache: "no-store",
          headers: branchId ? { "X-Kybo-Branch-Id": branchId } : {},
          signal,
        });
        const result = await res.json();
        if (signal.aborted) return;
        if (!res.ok || (branchId && result.branchId !== branchId))
          throw new Error(
            result.error || "Revisá la sucursal y volvé a intentar.",
          );
        setData(result);
        setFailure("");
      } catch (e) {
        if (!signal.aborted) {
          setData(undefined);
          setFailure(
            e instanceof Error && !(e instanceof TypeError)
              ? e.message
              : "No pudimos consultar las cuentas.",
          );
        }
      } finally {
        if (!signal.aborted) setPending(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [active, revision, branchId]);
  function choose(id: string | null) {
    setNotice("");
    updateQuery({ supplierAccount: id });
  }
  function show(action: Action) {
    if (!account || pending) return;
    setNotice("");
    onBusy(true);
    edit({ action, account });
  }
  function close(message?: string) {
    edit(undefined);
    onBusy(false);
    if (message) {
      setNotice(message);
      reload();
    }
  }
  return (
    <section
      className="min-w-0 space-y-4 text-sm tabular-nums"
      aria-label="Cuentas corrientes de proveedores"
    >
      {notice && (
        <p role="status" className="rounded-lg bg-blue-soft p-3 font-semibold">
          {notice}
        </p>
      )}
      {failure && (
        <p
          role="alert"
          className="flex flex-wrap items-center justify-between rounded-lg bg-red-50 p-3 text-red-900"
        >
          {failure}
          <Button variant="outline" onClick={reload}>
            Reintentar
          </Button>
        </p>
      )}
      {pending && (
        <p role="status" className="text-muted">
          Actualizando cuentas…
        </p>
      )}
      {data && account ? (
        <AccountDetail
          key={account.id}
          account={account}
          today={data.today}
          goBack={() => choose(null)}
          show={show}
          pending={pending}
          reload={reload}
        />
      ) : (
        data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold">Cuentas corrientes</h2>
                <p className="mt-1 text-muted">
                  Saldos por proveedor al {dateLabel(data.today)} · Pesos
                  argentinos
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  disabled={pending}
                  variant="outline"
                  size="icon"
                  aria-label="Actualizar cuentas"
                  onClick={reload}
                >
                  <RefreshCw />
                </Button>
                <Export accounts={filtered} today={data.today} />
              </div>
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
              {(
                [
                  [
                    "due",
                    "Total por pagar",
                    owing === 1
                      ? "1 proveedor con deuda"
                      : owing + " proveedores con deuda",
                  ],
                  ["overdue", "Deuda vencida", "Antes de hoy"],
                  ["soon", "Próximos 7 días", "Incluye hoy"],
                  ["available", "A favor", "Créditos y anticipos"],
                ] as const
              ).map(([key, name, hint]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => {
                    change("");
                    updateQuery({ accountFilter: filter === key ? null : key });
                  }}
                  className={
                    panel +
                    " flex min-w-0 flex-col gap-2 p-3 text-left transition hover:border-blue focus-visible:outline-blue sm:p-5 " +
                    (key === "due"
                      ? "!border-brand !bg-brand text-white "
                      : "") +
                    (filter === key ? "ring-2 ring-blue ring-offset-1" : "")
                  }
                >
                  <span className="text-xs font-bold sm:text-sm">{name}</span>
                  <strong
                    className={
                      "break-words text-base tracking-tight [overflow-wrap:anywhere] sm:text-xl xl:text-2xl " +
                      (positive(totals[key])
                        ? key === "overdue"
                          ? "text-red-800"
                          : key === "available"
                            ? "text-emerald-800"
                            : ""
                        : "")
                    }
                  >
                    {money(totals[key])}
                  </strong>
                  <span
                    className={
                      "mt-auto text-xs " +
                      (key === "due" ? "text-white/80" : "text-muted")
                    }
                  >
                    {hint}
                  </span>
                </button>
              ))}
            </div>
            {(totals.unknown > 0 || totals.undated > 0) && (
              <div className="flex flex-wrap gap-x-4 rounded-lg bg-amber-50 px-4 py-3 text-amber-950">
                {totals.unknown > 0 && (
                  <button
                    className="underline"
                    onClick={() => updateQuery({ accountFilter: "unknown" })}
                  >
                    Sin importe, fuera de los totales ({totals.unknown})
                  </button>
                )}
                {totals.undated > 0 && (
                  <button
                    className="underline"
                    onClick={() => updateQuery({ accountFilter: "undated" })}
                  >
                    Pendientes sin vencimiento ({totals.undated})
                  </button>
                )}
              </div>
            )}
            {!data.accounts.some((a) => a.movements.length) && (
              <div className="rounded-xl bg-blue-soft p-4">
                <strong>Empezá por los saldos al cierre.</strong> Todavía no hay
                movimientos. Abrí un proveedor para cargar lo que quedó
                pendiente o a favor. Las próximas compras aparecerán
                automáticamente.
              </div>
            )}
            <div className={panel}>
              <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:p-5">
                <label className="relative min-w-0 flex-1">
                  <Search className="absolute top-3.5 left-3.5 size-4 text-muted" />
                  <Input
                    type="search"
                    aria-label="Buscar proveedor"
                    placeholder="Buscar proveedor…"
                    className="pl-10"
                    value={search}
                    onChange={(e) => change(e.target.value)}
                    onBlur={flush}
                  />
                </label>
                <Select
                  className="form-control sm:max-w-64"
                  aria-label="Filtrar proveedores"
                  value={filter}
                  onChange={(e) =>
                    updateQuery({
                      accountFilter:
                        e.target.value === "all" ? null : e.target.value,
                    })
                  }
                >
                  {Object.entries(filters).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </div>
              <div
                className={
                  row +
                  " " +
                  cols +
                  " hidden bg-surface py-3 text-xs font-bold text-muted lg:grid"
                }
              >
                <span className="text-left">Proveedor</span>
                <span>Compras y fletes</span>
                <span>Pagos y anticipos</span>
                <span>A favor</span>
                <span>Por pagar</span>
              </div>
              {filtered.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  aria-label={"Ver cuenta de " + a.name}
                  onClick={() => choose(a.id)}
                  className={
                    row +
                    " " +
                    cols +
                    " w-full text-left hover:bg-blue-soft focus-visible:outline-blue"
                  }
                >
                  <span className="col-span-2 flex min-w-0 items-center justify-between text-left lg:col-span-1">
                    <span className="min-w-0 break-words">
                      <strong>{a.name}</strong>
                      {a.archived && " · Archivado"}
                      <span
                        className={
                          "mt-1 block text-xs " +
                          (positive(a.overdue)
                            ? "font-semibold text-red-800"
                            : "text-muted")
                        }
                      >
                        {positive(a.overdue)
                          ? money(a.overdue) + " vencidos"
                          : a.unknown
                            ? "Falta completar costos"
                            : !a.movements.length
                              ? "Sin movimientos"
                              : positive(a.due)
                                ? a.undated
                                  ? "Con vencimiento pendiente"
                                  : "Al día"
                                : "Sin deuda"}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-blue lg:hidden" />
                  </span>
                  {(
                    [
                      ["Compras y fletes", a.bought],
                      ["Pagos y anticipos", a.paid],
                      ["A favor", a.available],
                      ["Por pagar", a.due],
                    ] as const
                  ).map(([n, v], i) => (
                    <span
                      key={n}
                      className={
                        "min-w-0 break-words " +
                        (i === 3
                          ? "font-extrabold"
                          : i === 2 && positive(v)
                            ? "text-emerald-800"
                            : "")
                      }
                    >
                      <span className={label + " mb-1 block lg:hidden"}>
                        {n}
                      </span>
                      {i === 3 && a.unknown && !positive(v)
                        ? "A confirmar"
                        : money(v)}
                    </span>
                  ))}
                  <ArrowRight className="hidden size-4 text-blue lg:block" />
                </button>
              ))}
              {!filtered.length && (
                <p className="p-6 text-center text-muted">
                  No hay proveedores con estos filtros.
                </p>
              )}
            </div>
            <p className="text-xs leading-5 text-muted">
              Por pagar incluye los saldos iniciales y las facturas pendientes.
              Los créditos se muestran aparte hasta que se aplican. Las compras
              históricas y los gastos generales quedan fuera de esta cuenta.
            </p>
          </>
        )
      )}
      {data && editing && (
        <AccountForm
          account={editing.account}
          action={editing.action}
          data={data}
          close={close}
        />
      )}
    </section>
  );
}

function AccountDetail({
  account: a,
  today,
  goBack,
  show,
  pending,
  reload,
}: {
  account: SupplierAccount;
  today: string;
  goBack: () => void;
  show: (action: Action) => void;
  pending: boolean;
  reload: () => void;
}) {
  const [view, setView] = useState<"bills" | "statement">(
    positive(a.due) || a.unknown ? "bills" : "statement",
  );
  const [paid, setPaid] = useState(false);
  const free = a.credits.filter((c) => !c.reserved);
  const bills = a.bills.filter((b) => paid || b.balance !== "0.00");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={goBack}>
          <ArrowLeft />
          Proveedores
        </Button>
        <div className="flex gap-2">
          <Button
            variant="outline"
            aria-label="Actualizar cuenta"
            size="icon"
            disabled={pending}
            onClick={reload}
          >
            <RefreshCw />
          </Button>
          <Export accounts={[a]} today={today} />
        </div>
      </div>
      <section className={panel + " p-4 sm:p-6"}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words text-2xl font-extrabold">{a.name}</h2>
            <button
              onClick={() => show({ kind: "terms" })}
              disabled={a.archived || pending}
              className="mt-1 flex min-h-10 items-center gap-2 text-blue hover:underline"
            >
              <CalendarDays className="size-4" />
              {a.days === null
                ? "Configurar plazo de pago"
                : a.days === 0
                  ? "Pago al contado"
                  : a.days + " días desde la recepción"}
            </button>
          </div>
          <Button
            disabled={pending || !positive(a.due)}
            onClick={() => show({ kind: "payment" })}
          >
            <Wallet />
            Registrar pago
          </Button>
        </div>
        <dl className="mt-3 grid gap-4 border-y border-line py-5 sm:grid-cols-3">
          {(
            [
              ["Por pagar", a.due],
              ["A favor", a.available],
              ["Saldo neto", a.net],
            ] as const
          ).map(([name, v]) => (
            <div key={name}>
              <dt className={label}>{name}</dt>
              <dd className="mt-1 break-words text-xl font-extrabold">
                {a.unknown && name === "Por pagar" && !positive(v)
                  ? "A confirmar"
                  : money(v)}
              </dd>
            </div>
          ))}
        </dl>
        {a.unknown > 0 && (
          <p className="mt-3 text-amber-900">
            Los totales son provisorios.{" "}
            {a.unknown === 1
              ? "Falta el costo de un comprobante."
              : "Faltan costos en " + a.unknown + " comprobantes."}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {!a.hasOpening && !a.archived && (
            <Button
              disabled={pending}
              variant={a.movements.length ? "outline" : "default"}
              onClick={() => show({ kind: "opening" })}
            >
              <Plus />
              Saldo inicial
            </Button>
          )}
          {!a.archived && (
            <Button
              disabled={pending}
              variant="outline"
              onClick={() => show({ kind: "advance" })}
            >
              Registrar anticipo
            </Button>
          )}
          <Button
            disabled={pending}
            variant="outline"
            onClick={() => show({ kind: "credit" })}
          >
            Nota de crédito
          </Button>
          {free.length > 0 && positive(a.due) && (
            <Button
              disabled={pending}
              variant="outline"
              onClick={() => show({ kind: "apply" })}
            >
              Aplicar crédito
            </Button>
          )}
        </div>
        {a.credits.length > 0 && (
          <div className="mt-4 space-y-2 rounded-lg bg-blue-soft p-3">
            {a.credits.map((c) => (
              <p key={c.id} className="break-words">
                {c.label} · {dateLabel(c.day)} · <b>{money(c.available)}</b>{" "}
                {c.reserved ? "reservado al pedido" : "disponible"}
              </p>
            ))}
          </div>
        )}
      </section>
      <div className={panel}>
        <div className="flex flex-wrap gap-2 p-3 sm:p-4">
          {(["bills", "statement"] as const).map((k) => (
            <Button
              key={k}
              aria-pressed={view === k}
              variant={view === k ? "secondary" : "ghost"}
              className={view === k ? "bg-blue-soft text-blue" : ""}
              onClick={() => setView(k)}
            >
              {k === "bills" ? "Comprobantes" : "Movimientos"}
            </Button>
          ))}
          {view === "bills" && (
            <label className="flex min-h-11 items-center gap-2 sm:ml-auto">
              <input
                type="checkbox"
                checked={paid}
                onChange={(e) => setPaid(e.target.checked)}
              />
              Incluir saldados
            </label>
          )}
        </div>
        {view === "bills" ? (
          <>
            {bills.map((b) => (
              <div
                key={b.id}
                className={
                  row +
                  " grid-cols-2 items-center sm:grid-cols-[1.2fr_1fr_1fr_1fr_auto]"
                }
              >
                <div className="min-w-0 break-words">
                  <strong>{b.label}</strong>
                  <p className={label}>{dateLabel(b.day)}</p>
                </div>
                <div>
                  <p className={label}>Vencimiento</p>
                  {b.balance !== "0.00" ? (
                    <button
                      disabled={pending}
                      className={
                        "min-h-10 font-bold underline " +
                        (urgency(b.due, today) === "overdue"
                          ? "text-red-800"
                          : "text-blue")
                      }
                      onClick={() => show({ kind: "due", target: b.id })}
                    >
                      {b.due ? dateLabel(b.due) : "Definir fecha"}
                    </button>
                  ) : (
                    dateLabel(b.due)
                  )}
                </div>
                <div>
                  <p className={label}>Total</p>
                  {money(b.total)}
                </div>
                <div>
                  <p className={label}>Por pagar</p>
                  <b>{money(b.balance)}</b>
                </div>
                {b.balance && positive(b.balance) ? (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => show({ kind: "payment", target: b.id })}
                  >
                    Pagar
                  </Button>
                ) : (
                  <span className={label}>
                    {b.balance ? "Saldado" : "Falta costo"}
                  </span>
                )}
              </div>
            ))}
            {!bills.length && (
              <p className="p-6 text-center text-muted">
                No hay comprobantes {paid ? "registrados" : "pendientes"}.
              </p>
            )}
          </>
        ) : (
          <>
            <div
              className={
                row +
                " hidden bg-surface text-xs font-bold text-muted md:grid md:grid-cols-[100px_2fr_1fr_1fr_1fr] md:text-right"
              }
            >
              <span className="text-left">Fecha</span>
              <span className="text-left">Movimiento</span>
              <span>Debe</span>
              <span>Haber</span>
              <span>Saldo neto</span>
            </div>
            {[...a.movements].reverse().map((m) => (
              <div
                className={
                  row +
                  " grid-cols-3 md:grid-cols-[100px_2fr_1fr_1fr_1fr] md:text-right"
                }
                key={m.id}
              >
                <span className="col-span-3 text-left text-muted md:col-span-1">
                  {dateLabel(m.day)}
                </span>
                <div className="col-span-3 min-w-0 break-words text-left md:col-span-1">
                  <b>{m.label}</b>
                  <p className="mt-0.5 text-xs leading-5 text-muted">
                    {m.detail}
                  </p>
                  {m.proof ? (
                    <a
                      href={route + "?proof=" + m.proof}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-10 items-center gap-2 text-blue"
                    >
                      <FileImage className="size-4" />
                      Ver comprobante
                    </a>
                  ) : (
                    m.canAttach && (
                      <button
                        disabled={pending}
                        className="flex min-h-10 items-center gap-2 text-blue"
                        onClick={() => show({ kind: "proof", target: m.id })}
                      >
                        <Paperclip className="size-4" />
                        Adjuntar comprobante
                      </button>
                    )
                  )}
                </div>
                {(
                  [
                    ["Debe", m.debit],
                    ["Haber", m.credit],
                    ["Saldo neto", m.balance],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="min-w-0 break-words">
                    <span className={label + " block md:hidden"}>{k}</span>
                    <span className={k === "Saldo neto" ? "font-bold" : ""}>
                      {v ? money(v) : "—"}
                    </span>
                  </div>
                ))}
              </div>
            ))}
            {!a.movements.length && (
              <p className="p-6 text-center text-muted">
                Las compras y los pagos de este proveedor aparecerán acá.
              </p>
            )}
            <p className="border-t border-line p-4 text-xs leading-5 text-muted">
              El saldo neto descuenta todos los créditos, incluso los reservados
              a pedidos. Un valor negativo indica saldo a favor.
            </p>
          </>
        )}
      </div>
    </>
  );
}
