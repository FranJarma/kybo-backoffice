import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  formatTransferAmount,
  transferEntryUnit,
} from "@/modules/transfers/quantities";
import { countTotal } from "@/modules/daily-inventory/quantities";
import type { CountCatalogItem } from "@/modules/daily-inventory/types";

export type QuantityDraft = {
  loose: string;
  packages: string;
  presentationId: string;
};
export function emptyQuantity(item: CountCatalogItem): QuantityDraft {
  return {
    loose: "",
    packages: "",
    presentationId:
      item.presentations.length === 1 ? item.presentations[0].id : "",
  };
}
export function totalAmount(item: CountCatalogItem, draft?: QuantityDraft) {
  if (!draft) return null;
  try {
    return countTotal(
      draft.loose,
      draft.packages,
      item.presentations.find((pack) => pack.id === draft.presentationId)
        ?.baseQuantity,
      item.baseUnit,
    );
  } catch {
    return null;
  }
}
export function CountFields({
  item,
  draft,
  disabled,
  onChange,
}: {
  item: CountCatalogItem;
  draft: QuantityDraft;
  disabled: boolean;
  onChange: (draft: QuantityDraft) => void;
}) {
  const pack = item.presentations.find((p) => p.id === draft.presentationId);
  const unit = transferEntryUnit(item.baseUnit)?.symbol;
  const total = totalAmount(item, draft);
  return (
    <TableRow>
      <TableCell className="whitespace-normal font-medium">
        {item.name}
        {item.frequency === "weekly" && (
          <div className="text-xs font-normal text-muted">Semanal</div>
        )}
      </TableCell>
      <TableCell className="min-w-44">
        {item.presentations.length ? (
          <div className="flex flex-col gap-1">
            <Select
              disabled={disabled}
              aria-label={`Presentación de ${item.name}`}
              className="h-11 w-full rounded-[9px] border border-line bg-white px-2 text-sm"
              value={draft.presentationId}
              onChange={(event) =>
                onChange({
                  ...draft,
                  presentationId: event.target.value,
                  packages: "",
                })
              }
            >
              <option value="">Sin envases</option>
              {item.presentations.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ·{" "}
                  {formatTransferAmount(p.baseQuantity, item.baseUnit)} {unit}
                </option>
              ))}
            </Select>
            {pack && (
              <Input
                inputMode="numeric"
                autoComplete="off"
                disabled={disabled}
                className="h-11 text-right tabular-nums"
                aria-label={`Envases cerrados de ${item.name}`}
                placeholder="0"
                value={draft.packages}
                onChange={(event) =>
                  onChange({ ...draft, packages: event.target.value })
                }
              />
            )}
          </div>
        ) : (
          <span className="text-muted">—</span>
        )}
      </TableCell>
      <TableCell className="min-w-28">
        <div className="flex items-center gap-1">
          <Input
            inputMode="decimal"
            autoComplete="off"
            className="h-12 text-right tabular-nums"
            aria-label={`Cantidad de ${item.name}`}
            placeholder="—"
            maxLength={32}
            disabled={disabled}
            value={draft.loose}
            onChange={(event) =>
              onChange({ ...draft, loose: event.target.value })
            }
          />
          <span className="text-xs text-muted">
            {item.baseUnit === "unit" ? "unid." : item.baseUnit}
          </span>
        </div>
      </TableCell>
      <TableCell className="text-right font-semibold tabular-nums">
        {total !== null ? (
          `${total} ${unit}`
        ) : draft.loose.trim() || draft.packages.trim() ? (
          <span className="text-xs text-red-700">Revisar</span>
        ) : (
          "—"
        )}
      </TableCell>
    </TableRow>
  );
}
