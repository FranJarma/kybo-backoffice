"use client";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { money, quantity } from "@/lib/number-format";
import type { PriceReview } from "@/modules/pricing/replacement-impact";
import { importLabels, type CostSettings } from "@/modules/pricing/shipments";

const channels = {
  counter: "Mostrador · efectivo",
  pedidosya: "PedidosYa",
  ubereats: "Uber Eats",
};
const metrics = [
  ["cost", "Costo"],
  ["gross", "Margen $"],
  ["percent", "Margen %"],
  ["markup", "Markup %"],
  ["contribution", "Aporte"],
] as const;
const diff = (a: string | null, b: string | null) =>
  a === null || b === null ? null : Number(b) - Number(a);
function Variation({
  value,
  percent = false,
}: {
  value: number | null;
  percent?: boolean;
}) {
  if (value === null) return <span className="text-muted">Sin base</span>;
  return (
    <span
      className={
        "font-semibold " +
        (value < -0.0049
          ? "text-red-800"
          : value > 0.0049
            ? "text-emerald-800"
            : "text-muted")
      }
    >
      {value > 0.0049 ? "+" : ""}
      {percent ? quantity(value.toFixed(2)) + " pp" : money(value.toFixed(2))}
    </span>
  );
}
export function ReplacementReview({
  review,
  settings,
  source,
  includesDraft,
  busy,
  cancel,
  confirm,
}: {
  review: PriceReview;
  settings: CostSettings;
  source: string;
  includesDraft: boolean;
  busy: boolean;
  cancel: () => void;
  confirm: () => void;
}) {
  const [filter, setFilter] = useState("all");
  const { rows, changes } = review;
  const visible = rows.filter((r) => filter === "all" || r.channel === filter);
  const lower = new Set(
    visible
      .filter((r) => (diff(r.before.gross, r.after.gross) ?? 0) < -0.0049)
      .map((r) => r.id),
  ).size;
  const incomplete = new Set(
    visible
      .filter((r) => r.before.gross == null || r.after.gross == null)
      .map((r) => r.id),
  ).size;
  const count = new Set(visible.map((r) => r.id)).size;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) cancel();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 text-brand sm:max-w-5xl"
      >
        <DialogHeader className="shrink-0 border-b border-line px-4 py-4 pr-10 text-left sm:px-6 sm:pr-12">
          <DialogTitle>Impacto en la rentabilidad</DialogTitle>
          <DialogDescription>
            {source} · Antes de guardar, compará los importes por unidad al
            mismo precio de venta.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 text-sm sm:px-6">
          {includesDraft && (
            <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
              La propuesta también incluye los cambios sin guardar de tu
              simulación.
            </p>
          )}
          {changes.length ? (
            <section aria-label="Cambios de reposición">
              <h3 className="mb-2 font-bold">
                Costo de reposición · {changes.length}{" "}
                {changes.length === 1 ? "insumo" : "insumos"}
              </h3>
              <ul className="divide-y divide-line rounded-xl bg-blue-soft px-3">
                {changes.map((c) => {
                  const change = diff(c.before, c.after);
                  return (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <strong>
                        {c.name} / {c.unit}
                        {c.source && (
                          <span className="block text-xs font-medium text-muted">
                            {importLabels[c.source]}
                          </span>
                        )}
                      </strong>
                      <span className="tabular-nums">
                        {money(c.before)} → <b>{money(c.after)}</b>
                        {change !== null && Number(c.before) > 0 && (
                          <>
                            {" "}
                            ({change > 0 ? "+" : ""}
                            {quantity(
                              ((change / Number(c.before)) * 100).toFixed(2),
                            )}{" "}
                            %)
                          </>
                        )}
                        {!c.explicit && " · Vuelve a la referencia"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : (
            <p>
              Los costos de reposición se mantienen. Se guardará la
              configuración del simulador.
            </p>
          )}
          {rows.length > 0 ? (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold">
                  {count}{" "}
                  {count === 1 ? "producto o combo" : "productos y combos"} ·{" "}
                  {lower
                    ? lower + " con menor margen"
                    : incomplete
                      ? "Sin bajas en los márgenes comparables"
                      : "Sin bajas de margen detectadas"}
                  {incomplete > 0 &&
                    " · " + incomplete + " con datos pendientes"}
                </h3>
                {new Set(rows.map((r) => r.channel)).size > 1 && (
                  <label className="flex items-center gap-2">
                    Canal
                    <select
                      className="form-control"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    >
                      <option value="all">Todos</option>
                      {Object.entries(channels)
                        .filter(([id]) => rows.some((r) => r.channel === id))
                        .map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
              </div>
              <p className="text-xs leading-relaxed text-muted">
                Margen sobre venta sin IVA. Markup sobre costo. Aporte después
                de IIBB y comisión, antes de gastos fijos. Mostrador usa
                efectivo al 0 %. Las opciones alternativas se calculan una por
                vez. Las diferencias porcentuales se muestran en puntos
                porcentuales (pp).
              </p>
              {visible.map((p, index) => {
                const loss = diff(p.before.contribution, p.after.contribution);
                return (
                  <article
                    key={p.id + p.channel + index}
                    className="rounded-xl border border-line p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h4 className="font-bold">
                          {p.name} · {money(p.after.price)}
                        </h4>
                        <p className="text-xs text-muted">
                          {channels[p.channel]}
                          {p.variant && " · " + p.variant}
                        </p>
                      </div>
                      <p className="text-sm tabular-nums">
                        Cambio en aporte <Variation value={loss} />
                      </p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="mt-3 w-full whitespace-nowrap text-right text-xs tabular-nums sm:text-sm">
                        <thead>
                          <tr className="text-muted">
                            <th className="text-left font-medium">
                              Por unidad
                            </th>
                            <th>Actual</th>
                            <th>Propuesta</th>
                            <th>Cambio</th>
                          </tr>
                        </thead>
                        <tbody>
                          {metrics.map(([key, label]) => {
                            const pct = key === "percent" || key === "markup";
                            const fmt = (v: string | null) =>
                              pct && v !== null ? quantity(v) + " %" : money(v);
                            const d = diff(p.before[key], p.after[key]);
                            return (
                              <tr key={key} className="border-t border-line">
                                <th className="py-1.5 text-left font-medium">
                                  {label}
                                </th>
                                <td>{fmt(p.before[key])}</td>
                                <td className="font-bold">
                                  {fmt(p.after[key])}
                                </td>
                                <td>
                                  {key === "cost" ? (
                                    d === null ? (
                                      "—"
                                    ) : (
                                      (d > 0 ? "+" : "") + money(d.toFixed(2))
                                    )
                                  ) : (
                                    <Variation value={d} percent={pct} />
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {p.pending.length > 0 && (
                      <p className="mt-2 text-xs text-amber-900">
                        {p.pending.join(" · ")}
                      </p>
                    )}
                    {p.references.length > 0 && (
                      <p className="mt-2 text-xs text-amber-900">
                        La propuesta usa costos provisorios para{" "}
                        {p.references.join(", ")}.
                      </p>
                    )}
                    {p.after.contribution != null &&
                      Number(p.after.contribution) < 0 && (
                        <p className="font-semibold text-red-800">
                          Con este costo, cada venta tiene aporte negativo.
                        </p>
                      )}
                  </article>
                );
              })}
            </section>
          ) : changes.length > 0 ? (
            <p className="rounded-lg bg-amber-50 p-3">
              No se encontraron productos habilitados que usen estos insumos en
              sus fichas actuales.
            </p>
          ) : null}
          <p className="text-xs leading-relaxed text-muted">
            IIBB{" "}
            {review.afterIibb == null
              ? "pendiente"
              : quantity(review.afterIibb) + " %"}{" "}
            · Tipo de cambio{" "}
            {settings.rate ? "$" + settings.rate + " por Bs" : "pendiente"}. La
            confirmación guarda la configuración del costeo y actualiza las
            recetas en el simulador. Conserva las compras, el stock y los
            precios de venta.
          </p>
        </div>
        <DialogFooter className="shrink-0 border-t border-line bg-white p-4">
          <Button variant="outline" disabled={busy} onClick={cancel}>
            Cancelar
          </Button>
          <Button disabled={busy} onClick={confirm}>
            {busy ? "Guardando…" : "Confirmar y guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
