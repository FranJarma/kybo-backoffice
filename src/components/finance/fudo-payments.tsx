import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { money } from "@/lib/number-format";
import { cents } from "@/modules/inventory/decimal";
import {
  referenceRates,
  terminalInput,
  methodNames,
  paymentSummary,
  type TerminalSettings,
  type TerminalRecord,
  type Payments,
} from "@/modules/fudo/payments";
import type { Report } from "@/modules/fudo/report";

const date = (s: string) => s.split("-").reverse().join("/");
const field = "grid min-w-0 gap-1 text-[13px] font-semibold";
const box =
  "min-w-0 space-y-3 rounded-[13px] border border-line bg-white p-4 text-sm";
const terms = {
  immediate: "Inmediato",
  "2": "2 días hábiles",
  "10": "10 días hábiles",
  custom: "Personalizado",
};
const presets = {
  debit: { immediate: "3,19", "2": "2,99", "10": "" },
  credit: { immediate: "6,19", "2": "5,49", "10": "2,99" },
};
export function TerminalEditor({
  record,
  save,
}: {
  record: TerminalRecord | null;
  save: (data: TerminalRecord) => void;
}) {
  const initial: TerminalSettings = record?.settings ?? {
    since: "",
    rates: referenceRates,
    debitTerm: "2",
    creditTerm: "2",
  };
  const [draft, set] = useState(initial);
  const dirty = JSON.stringify(initial) !== JSON.stringify(draft);
  const valid = terminalInput.safeParse(draft).success;
  function editRate(key: keyof typeof referenceRates, label: string) {
    return (
      <label className={field}>
        {label} (%)
        <Input
          value={draft.rates[key]}
          maxLength={6}
          inputMode="decimal"
          onChange={(e) =>
            set({ ...draft, rates: { ...draft.rates, [key]: e.target.value } })
          }
        />
      </label>
    );
  }
  return (
    <details className={box}>
      <summary className="cursor-pointer font-semibold">
        Configuración del posnet · Openpay Smart
        <span className="mt-1 block text-xs leading-5 font-normal text-balance text-muted">
          {record
            ? "Desde el " +
              date(record.settings.since) +
              " · QR " +
              record.settings.rates.qr +
              " % · Débito " +
              record.settings.rates.debit +
              " % · Crédito " +
              record.settings.rates.credit +
              " %"
            : "Configurá la fecha de inicio y los aranceles de esta sucursal."}
        </span>
      </summary>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={field}>
          Primer día con Openpay
          <Input
            type="date"
            value={draft.since}
            onChange={(e) => set({ ...draft, since: e.target.value })}
          />
        </label>
        {(["debit", "credit"] as const).map((key) => {
          const term = key === "debit" ? "debitTerm" : "creditTerm";
          return (
            <label key={key} className={field}>
              Plazo de {key === "debit" ? "débito" : "crédito"}
              <Select
                className="form-control"
                optionOrder="preserve"
                value={draft[term]}
                onChange={(e) => {
                  const value = e.target.value as keyof typeof terms;
                  if (key === "debit" && value === "10") return;
                  set({
                    ...draft,
                    [term]: value,
                    rates: {
                      ...draft.rates,
                      [key]:
                        value === "custom"
                          ? draft.rates[key]
                          : presets[key][value],
                    },
                  });
                }}
              >
                {Object.entries(terms)
                  .filter(([v]) => key === "credit" || v !== "10")
                  .map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
              </Select>
            </label>
          );
        })}
        {editRate("vat", "IVA sobre aranceles")}
        {editRate("qr", "QR · dinero en cuenta")}
        {editRate("debit", "Débito")}
        {editRate("credit", "Crédito")}
      </div>
      <p className="text-[13px] leading-5 text-muted">
        Aranceles estimados sin IVA. El plazo inicial de 2 días es una
        referencia. Al cambiar el plazo se sugiere la{" "}
        <a
          className="font-semibold text-blue underline"
          href="https://www.openpayargentina.com.ar/comisiones"
          target="_blank"
          rel="noreferrer"
        >
          tarifa de referencia
        </a>
        . Ajustala según tu liquidación de BBVA. Los cambios recalculan todos
        los informes de esta sucursal desde la fecha elegida.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={!dirty || !valid}
          onClick={() =>
            save({ settings: draft, revision: record?.revision ?? 0 })
          }
        >
          Guardar configuración
        </Button>
        {dirty && (
          <Button type="button" variant="outline" onClick={() => set(initial)}>
            Cancelar
          </Button>
        )}
        {!valid && (
          <span className="text-amber-900">
            Ingresá la fecha y tasas de 0 a 100 con hasta dos decimales.
          </span>
        )}
      </div>
    </details>
  );
}
export function PaymentPanel({
  report,
  payments,
  config,
  from,
  to,
  onChange,
}: {
  report: Report;
  payments?: Payments;
  config?: TerminalSettings;
  from: string;
  to: string;
  onChange: (p: Payments) => void;
}) {
  if (!payments)
    return (
      <p className="rounded-md bg-surface p-3 text-sm">
        Para estimar las comisiones de Openpay, volvé a subir el Excel de Ventas
        con la hoja Medios de pago. Se conserva una sola copia.
      </p>
    );
  const source = { rows: report.rows, payments };
  const summary = paymentSummary(
    new Map(
      report.rows
        .filter((r) => r.day >= from && (!to || r.day <= to))
        .map((r) => [r.day, source]),
    ),
    config,
  );
  if (!summary) return null;
  return (
    <section
      aria-label="Medios de pago de Fudo"
      className="space-y-3 border-t border-line pt-4 text-sm"
    >
      <h3 className="text-base font-bold">Medios de pago · Openpay</h3>
      {config ? (
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-surface p-3 lg:grid-cols-4">
          {[
            ["Cobros por Openpay", summary.processed],
            ["Comisión sin IVA", summary.fee],
            ["IVA sobre comisión", summary.vat],
            ["Descuento estimado", summary.charge],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="mt-1 break-all text-base font-bold tabular-nums">
                {money(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-amber-900">
          Guardá la configuración del posnet para calcular las comisiones.
        </p>
      )}
      {!summary.reconciled && (
        <p className="rounded-md bg-amber-50 p-2 text-amber-950">
          Medios de pago suma {money(summary.reported)} y Ventas{" "}
          {money(summary.sales)}. Hay detalle en {summary.covered} de{" "}
          {summary.days} días. Revisá el período antes de aplicar comisiones.
        </p>
      )}
      {summary.differences.length > 0 && (
        <details>
          <summary className="cursor-pointer text-amber-900">
            Hay diferencias diarias en {summary.differences.length} fechas
            {summary.reconciled ? " que se compensan en el período" : ""}
          </summary>
          {summary.differences.map((d) => (
            <p key={d.day}>
              {date(d.day)} · Medios de pago menos Ventas {money(d.delta)}
            </p>
          ))}
        </details>
      )}
      <p className="text-[13px] leading-5 text-muted">
        Cada asignación vale para todo el informe. Guardá los cambios arriba.{" "}
        {config &&
          "Se estiman comisiones desde el " + date(config.since) + ". "}
        Si el QR incluye tarjetas, revisá la tasa con tu liquidación.
      </p>
      <div className="hidden gap-3 text-xs font-semibold text-muted sm:grid sm:grid-cols-4">
        <span>Medio en Fudo</span>
        <span className="text-right">Cobrado</span>
        <span>Cómo se cobra</span>
        <span className="text-right">Comisión sin IVA</span>
      </div>
      <ul className="divide-y divide-line">
        {summary.methods
          .sort((a, b) => b.amount - a.amount)
          .map((m) => (
            <li
              key={m.name}
              className="grid grid-cols-2 items-center gap-2 py-2 tabular-nums sm:grid-cols-4 sm:gap-3"
            >
              <strong className="break-words">{m.name}</strong>
              <span className="text-right">
                {money(cents(BigInt(m.amount)))}
                {config &&
                  m.kind !== "pending" &&
                  m.kind !== "excluded" &&
                  m.amount !== m.eligible && (
                    <span className="block text-xs text-muted">
                      Con arancel {money(cents(BigInt(m.eligible)))}
                    </span>
                  )}
              </span>
              <Select
                className="form-control col-span-2 min-w-0 sm:col-span-1"
                aria-label={"Cobro de " + m.name}
                value={m.kind}
                onChange={(e) =>
                  onChange({
                    ...payments,
                    methods: payments.methods.map((v) =>
                      v.name === m.name
                        ? { ...v, kind: e.target.value as typeof m.kind }
                        : v,
                    ),
                  })
                }
              >
                {Object.entries(methodNames).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </Select>
              <div className="col-span-2 flex justify-between text-right sm:col-span-1 sm:block">
                <span className="block text-xs text-muted sm:hidden">
                  Comisión sin IVA
                </span>
                {m.kind === "pending"
                  ? "Pendiente"
                  : !config || !m.eligible
                    ? "—"
                    : money(m.commission)}
              </div>
            </li>
          ))}
      </ul>
      {config && summary.prior !== "0.00" && (
        <p>Fuera de la fecha de inicio · {money(summary.prior)}</p>
      )}
      {summary.pending !== "0.00" && (
        <p className="text-amber-900">
          Quedan {money(summary.pending)} por identificar. Elegí cómo se
          cobraron para incluirlos en el cálculo.
        </p>
      )}
    </section>
  );
}
