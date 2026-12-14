"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { countDateLabel } from "./capture-state";
import type { CountReviewFilters, CountReviewListItem } from "./review-model";

type Option = { id: string; name: string };

export function ReviewList({
  rows,
  filters,
  branches,
  items,
  loading,
  error,
  onFiltersChange,
  onSelect,
  onRefresh,
}: {
  rows: CountReviewListItem[];
  filters: CountReviewFilters;
  branches: Option[];
  items: Option[];
  loading: boolean;
  error: string | null;
  onFiltersChange: (value: Partial<CountReviewFilters>) => void;
  onSelect: (sessionId: string) => void;
  onRefresh: () => void;
}) {
  const summaries = [
    [
      "Controles pendientes",
      rows.filter((row) => row.status === "draft").length,
    ],
    [
      "Controles enviados",
      rows.filter((row) => row.status === "submitted").length,
    ],
    [
      "Filas con faltante",
      rows.reduce((total, row) => total + row.shortages, 0),
    ],
    [
      "Filas con sobrante",
      rows.reduce((total, row) => total + row.surpluses, 0),
    ],
  ];
  return (
    <div className="space-y-5">
      <section
        aria-label="Filtros de revisión"
        className="grid gap-4 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2">
          <Label htmlFor="review-date-from">Desde</Label>
          <Input
            id="review-date-from"
            type="date"
            value={filters.dateFrom}
            className="h-12 bg-white"
            onChange={(event) =>
              onFiltersChange({ dateFrom: event.target.value })
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="review-date-to">Hasta</Label>
          <Input
            id="review-date-to"
            type="date"
            value={filters.dateTo}
            min={filters.dateFrom || undefined}
            className="h-12 bg-white"
            onChange={(event) =>
              onFiltersChange({ dateTo: event.target.value })
            }
          />
        </div>
        <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
          <Label htmlFor="review-branch">Sucursal</Label>
          <SearchCombobox
            id="review-branch"
            label="Sucursal de la revisión"
            options={branches}
            value={filters.branchId}
            selectedLabel={
              branches.find((branch) => branch.id === filters.branchId)?.name ??
              ""
            }
            onSearch={() => {}}
            onChange={(branchId) => onFiltersChange({ branchId })}
            placeholder="Elegí una sucursal"
            inputClassName="h-12 bg-white"
          />
        </div>
        <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
          <Label htmlFor="review-item">Insumo</Label>
          <SearchCombobox
            id="review-item"
            label="Insumo de la revisión"
            options={items}
            value={filters.itemId}
            selectedLabel={
              items.find((item) => item.id === filters.itemId)?.name ?? ""
            }
            onSearch={() => {}}
            onChange={(itemId) => onFiltersChange({ itemId })}
            placeholder="Todos los insumos"
            inputClassName="h-12 bg-white"
          />
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Revisión privada de administración</p>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={onRefresh}
        >
          Actualizar revisión
        </Button>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          {error}
        </p>
      )}
      {loading ? (
        <p
          role="status"
          className="rounded-xl border border-line bg-white p-6 text-sm text-muted"
        >
          Cargando la revisión de esta sucursal…
        </p>
      ) : error ? null : (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {summaries.map(([label, total]) => (
              <div
                key={label}
                className="rounded-xl border border-line bg-white p-4"
              >
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="mt-2 text-2xl font-bold tabular-nums text-brand">
                  {total}
                </dd>
              </div>
            ))}
          </dl>
          {rows.length ? (
            <section aria-label="Controles de inventario" className="space-y-3">
              {rows.map((row) => (
                <article
                  key={row.sessionId}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-white p-4 sm:p-5"
                >
                  <div className="min-w-0">
                    <h2 className="font-bold text-brand">
                      {countDateLabel(row.openingDate)}
                    </h2>
                    <p className="mt-1 text-sm text-muted">
                      {row.branchName} ·{" "}
                      {row.kind === "recount" ? "Recuento" : "Apertura"} ·{" "}
                      {row.status === "draft"
                        ? "Control pendiente"
                        : row.status === "submitted"
                          ? "Control enviado"
                          : "Control cancelado"}
                    </p>
                    <p className="mt-2 text-sm tabular-nums text-muted">
                      {row.comparable} de {row.total} filas comparables ·{" "}
                      {row.unknownCost} sin costo disponible
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => onSelect(row.sessionId)}
                  >
                    Revisar control
                  </Button>
                </article>
              ))}
            </section>
          ) : (
            <section className="rounded-xl border border-line bg-white p-6 text-brand">
              <h2 className="font-bold">No hay controles con estos filtros</h2>
              <p className="mt-2 text-sm text-muted">
                Probá otro período, sucursal o insumo.
              </p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
