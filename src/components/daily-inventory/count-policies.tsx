"use client";
import { useState } from "react";
import Link from "next/link";
import { paths } from "@/lib/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatTransferAmount,
  transferEntryUnit,
} from "@/modules/transfers/quantities";
import { parseCountQuantity } from "@/modules/daily-inventory/quantities";
import type {
  CountCatalog,
  CountFrequency,
  CountMethod,
  CountPolicy,
  CountPresentationMode,
} from "@/modules/daily-inventory/types";

type Change = {
  itemId: string;
  frequency: CountFrequency;
  stationOnly: boolean;
  tolerance: string;
  normalPercent: string;
  criticalPercent: string;
  criticalQuantity: string;
  method: CountMethod;
  kgPerLiter: string;
  tareKg: string;
  extraPackQuantity: string;
  presentationMode: CountPresentationMode;
};
export function CountPolicies({
  policies,
  branchId,
  onSaved,
}: {
  policies: CountPolicy[];
  branchId: string;
  onSaved: (catalog: CountCatalog) => void;
}) {
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  function value(item: CountPolicy) {
    return (
      changes[item.itemId] ?? {
        itemId: item.itemId,
        frequency: item.frequency,
        stationOnly: item.stationOnly ?? false,
        tolerance: formatTransferAmount(item.tolerance, item.baseUnit),
        normalPercent: formatTransferAmount(
          item.thresholds.normalPercent,
          "unit",
        ),
        criticalPercent: formatTransferAmount(
          item.thresholds.criticalPercent,
          "unit",
        ),
        criticalQuantity:
          item.thresholds.criticalQuantity === null
            ? ""
            : formatTransferAmount(
                item.thresholds.criticalQuantity,
                item.baseUnit,
              ),
        method: item.method,
        kgPerLiter:
          item.gramsPerLiter === null
            ? ""
            : formatTransferAmount(item.gramsPerLiter, "g"),
        tareKg:
          item.tareGrams === null
            ? ""
            : formatTransferAmount(item.tareGrams, "g"),
        presentationMode: item.presentationMode ?? "station",
        extraPackQuantity:
          item.extraPackQuantity === null
            ? ""
            : formatTransferAmount(item.extraPackQuantity, item.baseUnit),
      }
    );
  }
  function change(item: CountPolicy, patch: Partial<Change>) {
    setChanges((old) => ({
      ...old,
      [item.itemId]: { ...value(item), ...patch },
    }));
    setMessage("");
    setError("");
  }
  async function save() {
    if (saving || !Object.keys(changes).length) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/inventory/daily-controls", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Kybo-Branch-Id": branchId,
        },
        body: JSON.stringify(
          Object.values(changes).map(({ kgPerLiter, tareKg, ...change }) => ({
            ...change,
            gramsPerLiter: kgPerLiter.trim()
              ? formatTransferAmount(
                  parseCountQuantity(kgPerLiter, "g"),
                  "unit",
                )
              : "",
            tareGrams: tareKg.trim()
              ? formatTransferAmount(parseCountQuantity(tareKg, "g"), "unit")
              : "",
          })),
        ),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      onSaved(data);
      setChanges({});
      setMessage("Configuración guardada.");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "No pudimos guardar la configuración.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">Frecuencia y ubicación por insumo</h2>
          <p className="text-sm text-muted">
            El control diario incluye apertura y cierre. El semanal se hace en
            la apertura cada siete días desde el último conteo completo. Excluir
            quita el insumo de próximos controles y conserva su historial. Para
            medir un líquido por peso, calibrá los kg netos por litro y la tara
            del envase vacío. Si la balanza ya descuenta el envase, ingresá 0 en
            la tara. El límite crítico absoluto se aplica además del porcentaje.
            En apertura, una diferencia por encima de la precisión de medición
            genera una advertencia como mínimo. Los controles ya registrados no
            cambian.
          </p>
        </div>
        <Link
          href={paths.presentations}
          className="text-sm font-semibold text-blue hover:underline"
        >
          Administrar presentaciones de compra
        </Link>
        <Input
          className="h-11 max-w-xs bg-white"
          aria-label="Buscar insumo para configurar"
          placeholder="Buscar insumo…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="overflow-hidden rounded-[13px] border border-line bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Insumo</TableHead>
              <TableHead>Frecuencia</TableHead>
              <TableHead>Contar en</TableHead>
              <TableHead>Método de conteo</TableHead>
              <TableHead>Presentación interna (opcional)</TableHead>
              <TableHead>Normal (%)</TableHead>
              <TableHead>Crítico (&gt; %)</TableHead>
              <TableHead>Límite crítico absoluto</TableHead>
              <TableHead>Precisión apertura</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {policies
              .filter((item) =>
                item.name
                  .toLocaleLowerCase("es-AR")
                  .includes(search.trim().toLocaleLowerCase("es-AR")),
              )
              .map((item) => (
                <TableRow key={item.itemId}>
                  <TableCell className="whitespace-normal font-medium">
                    {item.name}
                  </TableCell>
                  <TableCell>
                    <Select
                      className="h-11 rounded-[9px] border border-line bg-white px-3"
                      aria-label={`Frecuencia de ${item.name}`}
                      value={value(item).frequency}
                      optionOrder="preserve"
                      disabled={saving}
                      onChange={(event) =>
                        change(item, {
                          frequency: event.target.value as CountFrequency,
                        })
                      }
                    >
                      <option value="daily">Diaria</option>
                      <option value="weekly">Semanal</option>
                      <option value="excluded">Excluir</option>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select
                      className="h-11 min-w-44"
                      aria-label={`Ubicación de conteo de ${item.name}`}
                      value={value(item).stationOnly ? "station" : "all"}
                      disabled={saving || value(item).frequency === "excluded"}
                      optionOrder="preserve"
                      onChange={(event) =>
                        change(item, {
                          stationOnly: event.target.value === "station",
                        })
                      }
                    >
                      <option value="all">Ambas ubicaciones</option>
                      <option value="station">Solo estación</option>
                    </Select>
                  </TableCell>
                  <TableCell className="min-w-52 space-y-2">
                    <Select
                      className="h-11 w-full rounded-[9px] border border-line bg-white px-3"
                      aria-label={`Método de ${item.name}`}
                      value={value(item).method}
                      disabled={saving}
                      optionOrder="preserve"
                      onChange={(event) =>
                        change(item, {
                          method: event.target.value as CountMethod,
                        })
                      }
                    >
                      <option value="standard">
                        Envases y cantidad suelta
                      </option>
                      {item.baseUnit === "g" && (
                        <option value="deli">Piezas y feteado</option>
                      )}
                      {(item.baseUnit === "g" || item.baseUnit === "ml") && (
                        <option value="volume_fraction">
                          Envases y fracciones
                        </option>
                      )}
                      {item.baseUnit === "ml" && (
                        <option value="weight_volume">Envases y pesaje</option>
                      )}
                    </Select>
                    {value(item).method === "weight_volume" && (
                      <div className="space-y-2">
                        <label className="block text-xs text-muted">
                          Peso neto por litro (kg)
                          <Input
                            className="mt-1 h-11"
                            inputMode="decimal"
                            value={value(item).kgPerLiter}
                            disabled={saving}
                            onChange={(event) =>
                              change(item, {
                                kgPerLiter: event.target.value,
                              })
                            }
                          />
                        </label>
                        <label className="block text-xs text-muted">
                          Tara del envase vacío (kg)
                          <Input
                            className="mt-1 h-11"
                            inputMode="decimal"
                            value={value(item).tareKg}
                            disabled={saving}
                            onChange={(event) =>
                              change(item, { tareKg: event.target.value })
                            }
                          />
                        </label>
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    {value(item).method !== "deli" && (
                      <div className="space-y-2">
                        <Select
                          aria-label={`Presentaciones por ubicación de ${item.name}`}
                          value={value(item).presentationMode}
                          disabled={saving}
                          optionOrder="preserve"
                          onChange={(event) =>
                            change(item, {
                              presentationMode: event.target
                                .value as CountPresentationMode,
                            })
                          }
                        >
                          <option value="station">
                            Interna solo en estación
                          </option>
                          <option value="both">
                            Interna en ambas ubicaciones
                          </option>
                          <option value="loose_station">
                            Solo suelto en estación
                          </option>
                          <option value="groups_station">
                            Grupos en ambas; solo grupos en estación
                          </option>
                        </Select>
                        {value(item).method === "volume_fraction" && (
                          <p className="text-xs text-muted">
                            Capacidad de un envase abierto (obligatoria).
                          </p>
                        )}
                        <div className="flex items-center gap-2">
                          <Input
                            className="h-11 w-28 text-right"
                            inputMode="decimal"
                            aria-label={`Presentación interna de ${item.name}`}
                            value={value(item).extraPackQuantity}
                            placeholder="—"
                            disabled={saving}
                            onChange={(event) =>
                              change(item, {
                                extraPackQuantity: event.target.value,
                              })
                            }
                          />
                          <span className="text-sm text-muted">
                            {transferEntryUnit(item.baseUnit)?.symbol}
                          </span>
                        </div>
                      </div>
                    )}
                  </TableCell>
                  {(
                    [
                      "normalPercent",
                      "criticalPercent",
                      "criticalQuantity",
                    ] as const
                  ).map((key) => (
                    <TableCell key={key}>
                      <div className="flex items-center gap-1">
                        <Input
                          className="h-11 w-24 text-right"
                          inputMode="decimal"
                          aria-label={`${key === "normalPercent" ? "Tolerancia normal" : key === "criticalPercent" ? "Tolerancia crítica" : "Límite absoluto"} de ${item.name}`}
                          value={value(item)[key]}
                          disabled={saving}
                          placeholder={
                            key === "criticalQuantity" ? "—" : undefined
                          }
                          onChange={(event) =>
                            change(item, { [key]: event.target.value })
                          }
                        />
                        <span className="text-sm text-muted">
                          {key === "criticalQuantity"
                            ? transferEntryUnit(item.baseUnit)?.symbol
                            : "%"}
                        </span>
                      </div>
                    </TableCell>
                  ))}
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Input
                        className="h-11 w-28 text-right"
                        inputMode="decimal"
                        aria-label={`Precisión de apertura de ${item.name}`}
                        value={value(item).tolerance}
                        onChange={(event) =>
                          change(item, { tolerance: event.target.value })
                        }
                        disabled={saving}
                      />
                      <span className="text-sm text-muted">
                        {transferEntryUnit(item.baseUnit)?.symbol}
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-emerald-700">
          {message}
        </p>
      )}
      <div className="sticky bottom-0 flex justify-end rounded-[13px] border border-line bg-white p-3">
        <Button type="submit" disabled={saving || !Object.keys(changes).length}>
          {saving ? "Guardando…" : "Guardar configuración"}
        </Button>
      </div>
    </form>
  );
}
