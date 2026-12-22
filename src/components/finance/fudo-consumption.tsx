"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { money, quantity } from "@/lib/number-format";
import { nameOrderKey } from "@/lib/name-order";
import {
  compareStock,
  type ingredientUsage,
  type StockInput,
} from "@/modules/fudo/consumption";
import { CostField } from "./costing-fields";

type Usage = ReturnType<typeof ingredientUsage>;
export type StockDraft = Record<string, StockInput>;
const empty = { opening: "", bought: "", closing: "" };
const format = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 3 });
function amount(value: string | null, unit: string) {
  if (value === null) return "Pendiente";
  const n = Number(value);
  const label =
    n !== 0 && Math.abs(n) < 0.001
      ? (n < 0 ? "−" : "") + "<0,001"
      : format.format(n);
  return label + " " + unit;
}

export function FudoConsumption({
  usage,
  units,
  draft,
  onChange,
  bucketLiters,
}: {
  usage: Usage;
  units: number;
  draft: StockDraft;
  onChange: (next: StockDraft) => void;
  bucketLiters: string | null;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const term = nameOrderKey(search.trim());
  const rows = usage.rows.filter((r) => nameOrderKey(r.name).includes(term));
  return (
    <details className="min-w-0 rounded-[9px] border border-line p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-blue">
        Consumo de insumos · {usage.rows.length}
      </summary>
      <div className="mt-3 space-y-3">
        <p>
          Calculado sobre{" "}
          <strong>
            {quantity(String(usage.covered))} de {quantity(String(units))}{" "}
            unidades
          </strong>{" "}
          del período, con merma y opciones seleccionadas. Las preparaciones se
          desglosan en ingredientes. Cada cantidad se incluye aunque falte su
          precio.
        </p>
        {usage.skipped.length > 0 && (
          <details className="text-amber-900">
            <summary className="cursor-pointer font-medium">
              Sin vínculo o receta utilizable · {usage.skipped.length} productos
            </summary>
            <p className="mt-1 break-words">{usage.skipped.join(" · ")}</p>
          </details>
        )}
        {usage.rows.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                type="search"
                aria-label="Buscar en consumo de insumos"
                className="h-11 min-w-0 sm:max-w-64"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar insumo…"
              />
              <span className="text-muted">
                Abrí una fila para comparar compras y stock.
              </span>
            </div>
            <p className="text-xs text-muted">
              Los sabores de fruta, perlas explosivas y helado en balde se
              agrupan por familia.{" "}
              {bucketLiters
                ? "Cada balde equivale a " + quantity(bucketLiters) + " L. "
                : ""}
              La reposición usa costos actuales. Estas pruebas se borran al
              cambiar el período o el informe y no modifican el inventario.
            </p>
            <div className="divide-y divide-line">
              <div className="hidden grid-cols-[1.5fr_1fr_1fr_1fr_1fr] gap-2 bg-surface px-2 py-2 text-right text-xs font-semibold text-muted md:grid">
                <span className="text-left">Insumo</span>
                <span>Teórico</span>
                <span>Reposición</span>
                <span>Según stock</span>
                <span>Diferencia</span>
              </div>
              {!rows.length && (
                <p className="py-3 text-muted">
                  No hay insumos con ese nombre.
                </p>
              )}
              {rows.map((r) => {
                const key =
                  r.unit === "baldes" ? r.id + ":" + bucketLiters : r.id;
                const values = draft[key] ?? empty;
                const comparison = compareStock(r.quantity, values);
                const open = selected === key;
                const entry = (field: keyof StockInput, label: string) => (
                  <CostField
                    label={label + " (" + r.unit + ")"}
                    value={values[field]}
                    onChange={(v) =>
                      onChange({ ...draft, [key]: { ...values, [field]: v } })
                    }
                  />
                );
                return (
                  <div key={key}>
                    <button
                      type="button"
                      className="grid min-h-12 w-full grid-cols-2 items-center gap-2 px-2 py-2 text-right tabular-nums hover:bg-surface md:grid-cols-[1.5fr_1fr_1fr_1fr_1fr]"
                      aria-expanded={open}
                      onClick={() => setSelected(open ? "" : key)}
                    >
                      <span className="col-span-2 text-left font-semibold break-words text-blue md:col-span-1">
                        {r.name} {open ? "−" : "+"}
                      </span>
                      <span>
                        <span className="mr-1 text-xs text-muted md:hidden">
                          Teórico
                        </span>
                        {amount(r.quantity, r.unit)}
                      </span>
                      <span>
                        <span className="mr-1 text-xs text-muted md:hidden">
                          Reposición
                        </span>
                        {r.included ? "Incluida en vaso" : money(r.cost)}
                      </span>
                      <span
                        className={
                          comparison.actual === null
                            ? "hidden text-muted md:block"
                            : ""
                        }
                      >
                        <span className="mr-1 text-xs text-muted md:hidden">
                          Según stock
                        </span>
                        {amount(comparison.actual, r.unit)}
                      </span>
                      <span
                        className={
                          comparison.error
                            ? "text-red-700"
                            : comparison.difference === null
                              ? "hidden text-muted md:block"
                              : Number(comparison.difference) > 0
                                ? "font-semibold text-amber-900"
                                : "font-medium"
                        }
                      >
                        <span className="mr-1 text-xs text-muted md:hidden">
                          Diferencia
                        </span>
                        {comparison.error
                          ? "Revisar"
                          : amount(comparison.difference, r.unit)}
                      </span>
                    </button>
                    {open && (
                      <div className="space-y-3 rounded-[9px] bg-surface p-3">
                        <div className="grid gap-3 sm:grid-cols-3">
                          {entry("opening", "Stock inicial")}
                          {entry("bought", "Compras")}
                          {entry("closing", "Stock final")}
                        </div>
                        {comparison.error ? (
                          <p role="alert" className="text-red-700">
                            {comparison.error}
                          </p>
                        ) : (
                          <p>
                            {comparison.actual === null
                              ? "Completá las tres cantidades, sumando depósito y estación. Si no hubo compras, ingresá 0."
                              : "Consumo según stock " +
                                amount(comparison.actual, r.unit) +
                                " · Diferencia con la receta " +
                                amount(comparison.difference, r.unit) +
                                "."}
                          </p>
                        )}
                        <p className="text-xs text-muted">
                          Stock inicial + compras − stock final. Las bajas y
                          otros movimientos pueden explicar diferencias.
                        </p>
                        <details>
                          <summary className="cursor-pointer font-semibold text-blue">
                            Consumo por producto ({r.sources.length})
                          </summary>
                          <ul className="mt-2 divide-y divide-line">
                            {r.sources.map((s) => (
                              <li
                                key={s.name}
                                className="flex justify-between gap-4 py-1"
                              >
                                <span>{s.name}</span>
                                <span className="shrink-0 tabular-nums">
                                  {amount(s.quantity, r.unit)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => onChange({ ...draft, [key]: empty })}
                        >
                          Limpiar cantidades
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
