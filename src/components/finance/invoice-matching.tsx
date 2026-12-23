"use client";
import { Check, CircleHelp, History, PackageOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { unitLabel } from "@/modules/pricing/shipments";
import {
  presentationSize,
  type EditableLine,
  type ResolvedLine,
} from "@/modules/pricing/invoice-matching";

type LineProps = {
  line: ResolvedLine;
  index: number;
  change: (patch: Partial<EditableLine>) => void;
};
export function MatchStatus({
  line,
  suggestion,
  choose,
}: {
  line: ResolvedLine;
  suggestion?: string;
  choose: (id: string) => void;
}) {
  if (!line.label) return null;
  const matched = !!line.itemId;
  const Icon =
    line.source === "memory" ? History : matched ? Check : CircleHelp;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px]">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span
          className={
            "inline-flex items-center gap-1 font-bold " +
            (matched
              ? "text-emerald-800"
              : suggestion
                ? "text-amber-900"
                : "text-red-800")
          }
        >
          <Icon className="size-4 self-center" aria-hidden="true" />
          {line.source === "memory"
            ? "Recordado del proveedor"
            : line.source === "chosen"
              ? "Vinculado"
              : matched
                ? "Identificado"
                : suggestion
                  ? "Sugerido"
                  : "Sin identificar"}
        </span>
        <span className="min-w-0 break-words text-muted">{line.label}</span>
      </div>
      {!matched && suggestion && (
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-10 max-w-full whitespace-normal text-left text-blue"
          onClick={() => choose(line.suggestion)}
        >
          Usar {suggestion}
        </Button>
      )}
    </div>
  );
}

export function PackEditor({
  line,
  index,
  change,
  skipLearning,
}: LineProps & { skipLearning?: boolean }) {
  if (!line.itemId) return null;
  const unit = unitLabel(line.unit);
  const complete = !!line.quantity && !!line.packs && !!line.size;
  const choices = line.presentations.map((p, i) => ({
    id: String(i),
    name: p.name,
    description: presentationSize(p, line.unit) + " " + unit,
  }));
  const showPack = !line.measured || line.source === "chosen";
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 text-[13px]">
      {showPack && (
        <details className="min-w-0 open:w-full">
          <summary
            className={
              "min-h-10 cursor-pointer py-2.5 font-semibold " +
              (line.label && !line.quantity ? "text-amber-900" : "text-blue")
            }
          >
            {complete ? (
              <span className="break-words tabular-nums">
                {line.packs} × {line.size} {unit} = {line.quantity} {unit}
                {line.via && " · " + line.via}
              </span>
            ) : line.label && line.size && !line.packs && !line.quantity ? (
              "Ingresá cuántos bultos de " +
              line.size +
              " " +
              unit +
              " compraste"
            ) : line.label && !line.quantity ? (
              "Completar presentación o cantidad"
            ) : (
              "Cargar por presentación"
            )}
          </summary>
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-surface p-3">
            <label className="col-span-2 grid min-w-0 gap-1 font-semibold">
              Descripción en la factura (opcional)
              <Input
                maxLength={350}
                placeholder="Ej. LCH COSALTA ENT X12"
                value={line.label ?? ""}
                onChange={(e) =>
                  change({
                    label: e.target.value,
                    picked: true,
                    itemId: line.itemId,
                    unit: line.unit,
                  })
                }
              />
            </label>
            {!line.measured && (
              <>
                {choices.length > 0 && (
                  <div className="col-span-2 min-w-0 space-y-1">
                    <label className="font-semibold" htmlFor={"pack-" + index}>
                      Presentaciones del proveedor
                    </label>
                    <SearchCombobox
                      id={"pack-" + index}
                      label={"Presentación " + (index + 1)}
                      value=""
                      selectedLabel=""
                      options={choices}
                      onSearch={() => {}}
                      placeholder="Elegí el envase o la caja"
                      onChange={(v) => {
                        const pack = line.presentations[Number(v)];
                        if (pack)
                          change({
                            size: presentationSize(pack, line.unit),
                            packs: line.packs,
                            manualQuantity: false,
                          });
                      }}
                    />
                  </div>
                )}
                <label className="grid min-w-0 gap-1 font-semibold">
                  Bultos o envases
                  <Input
                    inputMode="numeric"
                    maxLength={12}
                    placeholder="Ej. 2"
                    value={line.packs}
                    onChange={(e) =>
                      change({
                        packs: e.target.value,
                        size: line.size,
                        manualQuantity: false,
                      })
                    }
                  />
                </label>
                <label className="grid min-w-0 gap-1 font-semibold">
                  Contenido por bulto ({unit})
                  <Input
                    inputMode="decimal"
                    maxLength={23}
                    placeholder="Ej. 12"
                    value={line.size}
                    onChange={(e) =>
                      change({
                        packs: line.packs,
                        size: e.target.value,
                        manualQuantity: false,
                      })
                    }
                  />
                </label>
                <p className="col-span-2 flex items-start gap-2 leading-5 text-muted">
                  <PackageOpen
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  {complete
                    ? "Kybo calcula la cantidad total. Para reconocer la próxima compra, usá la descripción del proveedor."
                    : "Ingresá la cantidad de bultos enteros y cuánto trae cada uno, o escribí la cantidad total arriba."}
                </p>
              </>
            )}
          </div>
        </details>
      )}
      {line.canLearn && (
        <label className="flex min-h-10 cursor-pointer items-center gap-2 font-semibold">
          <input
            type="checkbox"
            className="size-4 accent-blue"
            checked={!skipLearning}
            onChange={(e) => change({ skipLearning: !e.target.checked })}
          />
          Recordar {complete ? "insumo y presentación" : "insumo"}
        </label>
      )}
    </div>
  );
}
