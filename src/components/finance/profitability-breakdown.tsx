import { money, quantity } from "@/lib/number-format";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ProductSales } from "@/modules/fudo/break-even";
import type { RecipeResult } from "@/modules/pricing/comparison";

const pct = (v: string | null) =>
  v === null ? "Pendiente" : quantity(v) + " %";
export function ProfitabilityBreakdown({
  row,
  simulation,
  volume,
  period,
  close,
}: {
  row: RecipeResult;
  simulation?: boolean;
  volume?: ProductSales;
  period: string | null;
  close: () => void;
}) {
  const { advice: a, recipe } = row;
  const pending = simulation || a.contribution === null ? a.pending : [];
  const line = (
    title: string,
    value: string | null,
    deduct = false,
    strong = false,
  ) => (
    <div
      className={
        "flex items-baseline justify-between gap-4 py-1.5 " +
        (strong ? "border-t border-line font-bold text-brand" : "text-muted")
      }
    >
      <dt>{title}</dt>
      <dd
        className={
          "shrink-0 font-semibold tabular-nums " +
          (Number(value) < 0 ? "text-red-800" : "")
        }
      >
        {deduct && Number(value) > 0 ? "− " : ""}
        {money(value)}
      </dd>
    </div>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 text-brand sm:max-w-xl">
        <DialogHeader className="shrink-0 border-b border-line px-5 py-4 pr-12 text-left">
          <DialogTitle>Cómo se calcula · {row.product.name}</DialogTitle>
          <DialogDescription>
            Por una unidad
            {row.labels.length ? " · " + row.labels.join(" · ") : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 text-sm">
          <dl>
            {line(simulation ? "Precio simulado" : "Precio final", a.price)}
            {line("IVA incluido en el precio", a.vat, true)}
            {line("Venta neta", a.netPrice, false, true)}
            {line("Insumos y envases", a.cost, true)}
            {line("Margen bruto", a.grossMargin, false, true)}
            {line("IIBB sobre la venta neta", a.iibb, true)}
            {line("Comisión de venta y cobro", a.commission, true)}
            {line("Aporte por unidad", a.contribution, false, true)}
          </dl>
          <dl className="space-y-2 rounded-[9px] bg-surface p-3">
            {[
              [
                "Margen bruto",
                pct(a.grossMarginPercent),
                "Margen bruto en pesos dividido por la venta neta.",
              ],
              [
                "Markup",
                pct(a.markupPercent),
                "El mismo margen en pesos dividido por el costo de la receta.",
              ],
              [
                "Margen de aporte",
                pct(a.contributionPercent),
                "Aporte por unidad dividido por la venta neta.",
              ],
            ].map(([label, value, help]) => (
              <div key={label}>
                <dt className="flex justify-between font-bold">
                  <span>{label}</span>
                  {value}
                </dt>
                <dd className="text-muted">{help}</dd>
              </div>
            ))}
          </dl>
          {period && volume && (
            <div>
              <p className="font-bold">Aporte estimado del {period}</p>
              {volume.total !== null && a.contribution !== null && (
                <p className="mt-1 text-lg font-bold tabular-nums">
                  {quantity(String(volume.sold))} × {money(a.contribution)} ={" "}
                  {money(volume.total)}
                </p>
              )}
              <p className="mt-1 text-muted">
                Fudo informa cuántas unidades del producto se vendieron.
                Aplicamos la variante elegida y los valores actuales a todas. El
                aporte de todos los productos se usa para cubrir los gastos
                fijos.
              </p>
            </div>
          )}
          {simulation && a.overhead !== null && a.margin !== null && (
            <p className="border-t border-line pt-3">
              Si le asignás {money(a.overhead)} de gastos fijos a esta unidad,
              el resultado estimado es{" "}
              <strong>
                {money(a.margin)} ({pct(a.marginPercent)})
              </strong>
              . En la proyección mensual los fijos se restan una sola vez.
            </p>
          )}
          {recipe.lines.length > 0 && (
            <details>
              <summary className="cursor-pointer py-2 font-semibold text-blue">
                Ver costo por insumo
              </summary>
              <dl>
                {recipe.lines.map((l) => (
                  <div
                    key={l.itemId}
                    className="flex justify-between gap-4 border-t border-line py-1.5"
                  >
                    <dt>{l.name}</dt>
                    <dd className="shrink-0 tabular-nums">{money(l.cost)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          {(pending.length > 0 ||
            row.issues.length > 0 ||
            recipe.missing.length > 0) && (
            <p className="text-amber-900">
              Revisá{" "}
              {[...row.issues, ...recipe.missing, ...pending].join(" · ")}.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
