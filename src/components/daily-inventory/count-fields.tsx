import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  formatTransferAmount,
  transferEntryUnit,
} from "@/modules/transfers/quantities";
import {
  emptyDraft,
  hasQuantity,
  measuredQuantity,
  countClosedFirst,
  isCountDepot,
} from "@/modules/daily-inventory/quantities";
import type {
  CountCatalogItem,
  CountPresentation,
  QuantityDraft,
} from "@/modules/daily-inventory/types";
export type { QuantityDraft } from "@/modules/daily-inventory/types";

export function usesTaredScale(tareGrams: string | null) {
  return tareGrams !== null && Number(tareGrams) === 0;
}

export function emptyQuantity(): QuantityDraft {
  return emptyDraft();
}

// Supplier names belong to purchases. The same capacity is counted once.
function packLabel(pack: CountPresentation, item: CountCatalogItem) {
  const eggs = item.baseUnit === "unit" && /^huevos?$/i.test(item.name.trim());
  const kind =
    eggs && Number(pack.baseQuantity) === 30
      ? "Maple"
      : (pack.name.match(
          /^(tacho|maple|bolsa|botella|bulto|caja|paquete|sachet|pieza|grupo|envase)\b/i,
        )?.[0] ?? "Envase");
  const small = item.baseUnit !== "unit" && Number(pack.baseQuantity) < 1000;
  const unit = small
    ? item.baseUnit
    : item.baseUnit === "ml"
      ? "L"
      : transferEntryUnit(item.baseUnit)?.symbol;
  return `${kind} de ${formatTransferAmount(pack.baseQuantity, small ? "unit" : item.baseUnit)} ${unit}`;
}
export function totalAmount(
  item: CountCatalogItem,
  draft?: QuantityDraft,
  locationName?: string,
) {
  if (!draft) return null;
  try {
    return formatTransferAmount(
      measuredQuantity(item, draft, locationName),
      item.baseUnit,
    );
  } catch {
    return null;
  }
}
export function CountFields({
  item,
  saleCheck,
  locationName,
  draft,
  disabled,
  showExpected,
  onChange,
}: {
  item: CountCatalogItem;
  saleCheck?: boolean;
  locationName: string;
  draft: QuantityDraft;
  disabled: boolean;
  showExpected: boolean;
  onChange: (draft: QuantityDraft) => void;
}) {
  const unit = transferEntryUnit(item.baseUnit)?.symbol;
  const total = totalAmount(item, draft, locationName);
  const closedFirst = countClosedFirst(item, locationName);
  const directDepot = isCountDepot(locationName) && !closedFirst;
  const exceptionPacks =
    closedFirst &&
    item.presentationMode === "groups_station" &&
    item.presentations.some((pack) => pack.id !== "extra")
      ? item.presentations.filter((pack) => pack.id === "extra")
      : [];
  const primaryPacks = item.presentations.filter(
    (pack) => !exceptionPacks.includes(pack),
  );
  const [openExpanded, setOpenExpanded] = useState(false);
  const hasOpen =
    [
      draft.loose,
      draft.looseKg,
      draft.openFraction,
      draft.openKg,
      draft.slicedKg,
      draft.openContainers,
      draft.grossKg,
    ].some((value) => value?.trim()) ||
    exceptionPacks.some((pack) => draft.packs[pack.id]?.trim());
  const eggs = item.baseUnit === "unit" && /^huevos?$/i.test(item.name.trim());
  const showOpen = eggs || !closedFirst || openExpanded || hasOpen;
  const deli = item.method === "deli";
  const fraction = item.method === "volume_fraction";
  const weight =
    item.method === "weight_volume" &&
    item.gramsPerLiter !== null &&
    item.tareGrams !== null;
  const untouched = !hasQuantity(draft);
  const [editingNote, setEditingNote] = useState(false);
  const showNote = editingNote || draft.notCounted || !!draft.note;
  function field(
    label: string,
    key: Exclude<keyof QuantityDraft, "packs" | "note" | "notCounted">,
    suffix: string,
    numeric = false,
  ) {
    return (
      <label key={key} className="block space-y-1 text-sm text-muted">
        {label}
        <div className="flex items-center gap-1">
          <Input
            inputMode={numeric ? "numeric" : "decimal"}
            autoComplete="off"
            disabled={disabled}
            className="h-11 text-right text-brand tabular-nums"
            aria-label={`${label} de ${item.name}`}
            placeholder="—"
            maxLength={32}
            value={draft[key] ?? ""}
            onChange={(event) =>
              onChange({
                ...draft,
                ...(fraction && key === "openFraction" ? { loose: "" } : {}),
                ...(fraction && key === "loose" ? { openFraction: "" } : {}),
                [key]: event.target.value,
              })
            }
          />
          <span className="shrink-0 text-xs">{suffix}</span>
        </div>
      </label>
    );
  }
  const chosen = primaryPacks.filter((p) => Object.hasOwn(draft.packs, p.id));
  const visible = chosen.length ? chosen : primaryPacks.slice(0, 1);
  const unused = primaryPacks.filter((p) => !visible.includes(p));
  function changeSize(pack: CountPresentation, next?: string) {
    const packs = { ...draft.packs };
    delete packs[pack.id];
    if (next) packs[next] = draft.packs[pack.id] ?? "";
    onChange({ ...draft, packs });
  }
  function packField(pack: CountPresentation) {
    const label = packLabel(pack, item);
    const selectable = primaryPacks.length > 1 && visible.includes(pack);
    return (
      <div key={pack.id} className="space-y-1 text-sm text-muted">
        {selectable && unused.length ? (
          <Select
            aria-label={`Presentación de ${item.name} — ${label}`}
            value={pack.id}
            className="h-11 w-full text-brand"
            disabled={disabled}
            optionOrder="preserve"
            onChange={(event) => changeSize(pack, event.target.value)}
          >
            {primaryPacks
              .filter((p) => p === pack || unused.includes(p))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {packLabel(p, item)}
                </option>
              ))}
          </Select>
        ) : (
          label
        )}
        <div className="flex items-center gap-1">
          <Input
            inputMode="numeric"
            autoComplete="off"
            disabled={disabled}
            className="h-11 text-right text-brand tabular-nums"
            aria-label={`Envases cerrados de ${item.name} — ${label}`}
            placeholder="—"
            maxLength={12}
            value={draft.packs[pack.id] ?? ""}
            onChange={(event) =>
              onChange({
                ...draft,
                packs: { ...draft.packs, [pack.id]: event.target.value },
              })
            }
          />
          {selectable && visible.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={`Quitar ${label} de ${item.name}`}
              onClick={() => changeSize(pack)}
            >
              Quitar
            </Button>
          )}
        </div>
      </div>
    );
  }
  const openFields = deli ? (
    <div className="space-y-2">
      {field("Piezas abiertas (neto)", "openKg", "kg")}
      {field("Feteado (neto)", "slicedKg", "kg")}
    </div>
  ) : weight ? (
    <div className="space-y-2">
      {field("Envases abiertos", "openContainers", "unid.", true)}
      {usesTaredScale(item.tareGrams) ? (
        <>
          {field("Peso neto total", "grossKg", "kg")}
          <p className="text-xs text-muted">
            Tará la balanza con un envase vacío igual. Sumá el peso neto de los
            abiertos.
          </p>
        </>
      ) : (
        field("Peso bruto total", "grossKg", "kg")
      )}
    </div>
  ) : fraction ? (
    <div className="space-y-2">
      {field("Envases abiertos (estimado)", "openFraction", "unid.")}
      <div className="flex flex-wrap gap-1">
        {[
          ["¼", "0,25"],
          ["½", "0,5"],
          ["¾", "0,75"],
          ["1", "1"],
        ].map(([label, value]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={draft.openFraction === value ? "default" : "outline"}
            disabled={disabled}
            aria-label={`${label} de envase de ${item.name}`}
            aria-pressed={draft.openFraction === value}
            onClick={() =>
              onChange({ ...draft, openFraction: value, loose: "" })
            }
          >
            {label}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted">
        Cada envase:{" "}
        {item.extraPackQuantity &&
          formatTransferAmount(item.extraPackQuantity, item.baseUnit)}{" "}
        {unit}. Sumá fracciones si hay varios abiertos.
      </p>
      {item.baseUnit === "ml" &&
        field("O medir el volumen restante", "loose", "ml")}
    </div>
  ) : (
    <div className="space-y-1">
      {item.baseUnit === "g"
        ? field("Peso neto", "looseKg", "kg")
        : field(
            eggs ? "Huevos sueltos" : "Cantidad",
            "loose",
            item.baseUnit === "unit" ? "unid." : item.baseUnit,
            item.baseUnit === "unit",
          )}
      {item.method === "weight_volume" && (
        <p className="text-xs text-muted">
          Medí en ml hasta calibrar el peso del insumo.
        </p>
      )}
    </div>
  );
  return (
    <TableRow data-count-item={item.itemId}>
      <TableCell className="min-w-44 whitespace-normal font-medium">
        {item.name}
        {saleCheck && (
          <span className="mt-1 block text-xs font-bold text-amber-800">
            Recuento por venta
          </span>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-1">
          {untouched && !draft.notCounted && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              aria-label={`Sin stock de ${item.name}`}
              onClick={() =>
                onChange({
                  ...emptyQuantity(),
                  ...(draft.note ? { note: draft.note } : {}),
                  ...(deli
                    ? {
                        pieces: "0",
                        sealedKg: "0",
                        ...(closedFirst ? {} : { openKg: "0", slicedKg: "0" }),
                      }
                    : closedFirst
                      ? {
                          packs: Object.fromEntries(
                            (primaryPacks.length
                              ? primaryPacks
                              : item.presentations
                            )
                              .slice(0, 1)
                              .map((pack) => [pack.id, "0"]),
                          ),
                        }
                      : weight
                        ? { openContainers: "0", grossKg: "0" }
                        : fraction
                          ? { openFraction: "0" }
                          : item.baseUnit === "g"
                            ? { looseKg: "0" }
                            : { loose: "0" }),
                })
              }
            >
              Sin stock
            </Button>
          )}
          {!showNote && (
            <Button
              type="button"
              size="sm"
              variant="link"
              disabled={disabled}
              aria-label={`Observación o no contado de ${item.name}`}
              onClick={() => setEditingNote(true)}
            >
              {untouched ? "Nota / NC" : "Nota"}
            </Button>
          )}
        </div>
        {showNote && (
          <div className="space-y-1">
            {untouched && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-5"
                  disabled={disabled}
                  aria-label={`No contado de ${item.name}`}
                  checked={!!draft.notCounted}
                  onChange={(event) =>
                    onChange({ ...draft, notCounted: event.target.checked })
                  }
                />
                No contado
              </label>
            )}
            <Input
              className="h-11 bg-white"
              maxLength={240}
              disabled={disabled}
              placeholder={
                draft.notCounted ? "Motivo obligatorio" : "Observación"
              }
              aria-label={`Observación de ${item.name}`}
              required={!!draft.notCounted}
              value={draft.note ?? ""}
              onChange={(event) =>
                onChange({ ...draft, note: event.target.value })
              }
            />
          </div>
        )}
      </TableCell>
      {showExpected && (
        <TableCell className="text-muted tabular-nums">
          {item.expectedQuantity == null
            ? "Sin referencia"
            : `${formatTransferAmount(item.expectedQuantity, item.baseUnit)} ${unit}`}
          {item.referenceDate && (
            <div className="text-xs">
              {item.referenceDate.split("-").reverse().join("/")}
            </div>
          )}
        </TableCell>
      )}
      {draft.notCounted ? (
        <TableCell colSpan={3} className="whitespace-normal text-amber-800">
          {draft.note?.trim()
            ? "No contado · sin comparación"
            : "Indicá el motivo para continuar."}
        </TableCell>
      ) : (
        <>
          <TableCell className="min-w-44">
            {deli ? (
              <div className="space-y-2">
                {field("Piezas cerradas", "pieces", "unid.", true)}
                {field("Peso neto de piezas cerradas", "sealedKg", "kg")}
              </div>
            ) : item.presentations.length ? (
              <div className="space-y-2">
                {visible.map(packField)}
                {unused.length > 0 && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    disabled={disabled}
                    aria-label={`Agregar otra presentación de ${item.name}`}
                    onClick={() =>
                      onChange({
                        ...draft,
                        packs: {
                          ...draft.packs,
                          [visible[0].id]: draft.packs[visible[0].id] ?? "",
                          [unused[0].id]: "",
                        },
                      })
                    }
                  >
                    + Otra presentación
                  </Button>
                )}
              </div>
            ) : directDepot ? (
              openFields
            ) : (
              <span className="text-muted">—</span>
            )}
          </TableCell>
          <TableCell className="min-w-36">
            {directDepot ? (
              <span className="text-muted">—</span>
            ) : showOpen ? (
              <div className="space-y-2">
                {exceptionPacks.map(packField)}
                {openFields}
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="link"
                disabled={disabled}
                aria-label={`Registrar abierto / suelto de ${item.name}`}
                onClick={() => setOpenExpanded(true)}
              >
                Registrar abierto / suelto
              </Button>
            )}
          </TableCell>
          <TableCell className="text-right font-semibold tabular-nums">
            {total !== null ? `${total} ${unit}` : "—"}
          </TableCell>
        </>
      )}
    </TableRow>
  );
}
