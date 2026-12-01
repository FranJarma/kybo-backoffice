"use client";
import { OperationAlert } from "@/components/ui/operation-alert";
import { ProductCard } from "./product-card";
import { CategoryCard } from "./category-card";
import { categoryCardModels } from "./category-presentation";
import { productCardModel } from "./pos-presentation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { filterCatalogue } from "./touch-selection";
export { appendCartLine } from "./touch-selection";
import { ArrowLeft, Coffee, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createCatalogueLoader,
  emptyCatalogue,
  type CatalogueState,
} from "./catalogue-loader";
import { inputDecimal } from "@/components/recipes/shared";
import { cents, decimal, integer } from "@/modules/inventory/decimal";
import type { SaleChannel, SaleLookup } from "@/modules/sales/types";
export type CartLine = {
  configurable?: boolean;
  expectedComboVersionId?: string;
  comboChoices?: import("@/modules/sales/validation").LineInput["comboChoices"];
  expectedFulfillmentVersionId?: string;
  expectedRecipeVersionId?: string | null;
  expectedPricingRevision?: number;
  modifiers?: import("@/modules/modifiers/types").Selection[];
  modifierLabels?: string[];
  productId: string;
  name: string;
  quantity: number;
  price: string;
  expectedPrice: string | null;
  priceReason: string;
  notes: string;
};
export function cartTotal(lines: CartLine[]) {
  try {
    return cents(
      lines.reduce(
        (total, line) =>
          total + integer(decimal(line.price, 2)!) * BigInt(line.quantity),
        0n,
      ),
    );
  } catch {
    return null;
  }
}
export function ProductPicker({
  channel,
  locked,
  onAdd,
  refresh,
  onCatalogueLoaded,
  quantities = {},
  resetToken = 0,
}: {
  channel: SaleChannel;
  locked: boolean;
  onAdd: (row: SaleLookup["rows"][number]) => void;
  refresh: number;
  onCatalogueLoaded?: (rows: SaleLookup["rows"]) => void;
  quantities?: Readonly<Record<string, number>>;
  resetToken?: number;
}) {
  const [catalogue, setCatalogue] = useState(emptyCatalogue);
  const resource = useRef<ReturnType<typeof createCatalogueLoader> | null>(
    null,
  );
  const loaded = useRef(onCatalogueLoaded);
  useEffect(() => {
    loaded.current = onCatalogueLoaded;
  }, [onCatalogueLoaded]);
  useEffect(() => {
    const loader = createCatalogueLoader({
      channel,
      onChange: setCatalogue,
      onComplete: (rows) => loaded.current?.(rows),
    });
    resource.current = loader;
    void Promise.resolve().then(() => loader.load());
    return () => {
      loader.dispose();
      if (resource.current === loader) resource.current = null;
    };
  }, [channel, refresh]);
  return (
    <CatalogueBrowser
      key={resetToken}
      catalogue={catalogue}
      locked={locked}
      onAdd={onAdd}
      quantities={quantities}
      onRetry={() => void resource.current?.load()}
    />
  );
}

function CatalogueBrowser({
  catalogue,
  locked,
  onAdd,
  quantities,
  onRetry,
}: {
  catalogue: CatalogueState;
  locked: boolean;
  onAdd: (row: SaleLookup["rows"][number]) => void;
  quantities: Readonly<Record<string, number>>;
  onRetry: () => void;
}) {
  const { data, loading, error, errorAttempt, complete } = catalogue;
  const [category, setCategory] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const categories = useMemo(() => categoryCardModels(data), [data]);
  const searching = !!q.trim();
  const browsingCategories = category === null && !searching;
  const selectedCategory = categories.find((item) => item.id === category);
  const scroll = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const focusAfterNavigation = useRef<string | null>(null);
  const viewKey = searching ? `search:${q}` : (category ?? "categories");
  useLayoutEffect(() => {
    if (!scroll.current) return;
    scroll.current.scrollTop = scrollPositions.current.get(viewKey) ?? 0;
    const target = focusAfterNavigation.current;
    focusAfterNavigation.current = null;
    if (target === "back") back.current?.focus({ preventScroll: true });
    else if (target)
      scroll.current
        .querySelectorAll<HTMLButtonElement>("[data-pos-category]")
        .forEach((button) => {
          if (button.dataset.posCategory === target)
            button.focus({ preventScroll: true });
        });
  }, [viewKey]);
  const rows = useMemo(
    () => filterCatalogue(data.rows, q, searching ? "" : (category ?? "")),
    [data.rows, q, category, searching],
  );
  return (
    <section className="pos-catalog flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="pos-catalog-header shrink-0">
        <div className="flex items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Search
              size={18}
              className="pointer-events-none absolute left-3.5 top-4 text-muted"
            />
            <Input
              ref={searchInput}
              className="min-h-12 pr-12 pl-10"
              aria-label="Buscar productos"
              value={q}
              placeholder="Buscar en toda la carta…"
              onChange={(e) => setQ(e.target.value)}
            />
            {q && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="pos-search-clear"
                aria-label="Limpiar búsqueda"
                onClick={() => {
                  setQ("");
                  searchInput.current?.focus();
                }}
              >
                <X size={17} />
              </Button>
            )}
          </div>
          <span className="sr-only">{rows.length} productos</span>
        </div>
        <div className="pos-catalog-navigation">
          {browsingCategories ? (
            <h2>Elegí una categoría</h2>
          ) : (
            <Button
              ref={back}
              type="button"
              variant="ghost"
              onClick={() => {
                focusAfterNavigation.current = category;
                setCategory(null);
                setQ("");
              }}
            >
              <ArrowLeft size={17} aria-hidden="true" />
              Categorías
            </Button>
          )}
          {!browsingCategories && (
            <span className="pos-catalog-context">
              {searching
                ? "Toda la carta"
                : (selectedCategory?.name ?? "Productos")}
            </span>
          )}
          <span role="status" className="sr-only">
            {browsingCategories
              ? `${categories.length} categorías`
              : `${rows.length} productos${!complete ? ", carta en carga" : ""}`}
          </span>
        </div>
      </div>
      <div
        ref={scroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) =>
          scrollPositions.current.set(viewKey, event.currentTarget.scrollTop)
        }
      >
        {error && (
          <div className="space-y-3 pb-4 text-sm">
            <OperationAlert
              eventKey={errorAttempt}
              tone="error"
              title={
                data.rows.length
                  ? "Falta completar la carta"
                  : "No pudimos cargar la carta"
              }
              message={error}
            />
            <Button
              type="button"
              variant="outline"
              className="min-h-12"
              onClick={onRetry}
            >
              Reintentar carta
            </Button>
          </div>
        )}
        {loading && data.rows.length > 0 && (
          <p className="pb-3 text-sm text-muted" role="status">
            Completando la carta: {data.rows.length} de {data.total} productos.
            La búsqueda se actualizará al terminar.
          </p>
        )}
        {loading && data.rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted" role="status">
            Cargando carta…
          </p>
        ) : error && data.rows.length === 0 ? null : browsingCategories &&
          categories.length > 0 ? (
          <div
            className="pos-product-grid"
            role="group"
            aria-label="Categorías de productos"
          >
            {categories.map((item) => (
              <CategoryCard
                key={item.id}
                category={item}
                onSelect={() => {
                  focusAfterNavigation.current = "back";
                  setCategory(item.id);
                }}
              />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center">
            <Coffee size={30} className="mx-auto mb-3 text-muted" />
            <p className="text-sm font-semibold text-brand">
              {!complete
                ? "Todavía no hay coincidencias entre los productos cargados"
                : q || category
                  ? "No hay productos con estos filtros"
                  : "Tu carta todavía está vacía"}
            </p>
            <p className="mt-2 text-xs text-muted">
              {!complete
                ? "Falta completar la carta para buscar en todos los productos."
                : q || category
                  ? "Probá otra categoría o buscá por otro nombre."
                  : "Cargá los productos y sus precios para empezar."}
            </p>
          </div>
        ) : (
          <div className="pos-product-grid">
            {rows.map((row) => (
              <ProductCard
                key={row.id}
                product={productCardModel(row)}
                quantity={quantities[row.id] ?? 0}
                locked={locked}
                onSelect={() => onAdd(row)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
export { Cart } from "./cart-order";
export function newCartLine(row: SaleLookup["rows"][number]): CartLine {
  return {
    expectedPricingRevision: row.pricingRevision,
    expectedFulfillmentVersionId: row.fulfillmentVersionId ?? undefined,
    productId: row.id,
    name: row.name,
    quantity: 1,
    price:
      row.price === null || row.price === undefined
        ? ""
        : inputDecimal(row.price),
    expectedPrice: row.price ?? null,
    priceReason: "",
    notes: "",
  };
}
