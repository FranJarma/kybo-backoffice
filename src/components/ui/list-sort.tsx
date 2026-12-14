import { Button } from "./button";
import { Select } from "./select";

import { parseListOrder, type ListOrder } from "@/lib/list-order";
import { useUrlQuery } from "./use-query-state";
export function useListOrder(keys: readonly string[]) {
  const { query, updateQuery } = useUrlQuery();
  const order = parseListOrder(keys, query.get("sort"), query.get("direction"));
  function onOrder(key: string, direction: "asc" | "desc") {
    if (key !== order.sort || direction !== order.direction)
      updateQuery({
        sort: key === "name" ? null : key,
        direction: direction === "asc" ? null : direction,
        offset: null,
      });
  }
  return { ...order, onOrder };
}
type SortProps = ListOrder & {
  onOrder: (key: string, direction: "asc" | "desc") => void;
};
export function SortControls({
  sort,
  direction,
  onOrder,
  columns,
}: { columns: readonly { key: string; label: string }[] } & SortProps) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-medium text-brand">
        Ordenar por
        <Select
          className="form-control mt-1"
          value={sort}
          onChange={(e) => onOrder(e.target.value, "asc")}
        >
          {columns.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
      </label>
      {sort !== "manual" && (
        <Button
          type="button"
          variant="outline"
          onClick={() => onOrder(sort, direction === "asc" ? "desc" : "asc")}
          aria-label="Cambiar sentido del orden"
        >
          {direction === "asc" ? "Ascendente ↑" : "Descendente ↓"}
        </Button>
      )}
    </div>
  );
}
export function SortHeader({
  column,
  label,
  sort,
  direction,
  onOrder,
}: { column: string; label: string } & SortProps) {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1"
      onClick={() =>
        onOrder(column, sort === column && direction === "asc" ? "desc" : "asc")
      }
    >
      {label}{" "}
      <span aria-hidden="true">
        {sort === column ? (direction === "asc" ? "↑" : "↓") : "↕"}
      </span>
    </button>
  );
}
export function ariaSort(column: string, order: ListOrder) {
  return order.sort === column
    ? order.direction === "asc"
      ? "ascending"
      : "descending"
    : undefined;
}
