"use client";
import Link from "next/link";
import { useQuerySearch } from "@/components/ui/use-query-search";
import { workspaceRecord, queryFlag } from "@/lib/workspace-query";
import { useVisitedTabs } from "@/components/ui/use-visited-tabs";
import { SortControls, SortHeader, ariaSort } from "@/components/ui/list-sort";
import { Select } from "@/components/ui/select";
import {
  catalogListOrder,
  catalogSortColumns,
  catalogPageSize,
} from "@/modules/catalog/list-order";
import { useUrlQuery, useQueryState } from "@/components/ui/use-query-state";
import { queryInteger, queryEnum } from "@/lib/query-state";
import { money, quantity } from "@/lib/number-format";
import { stockUnitCost } from "@/components/inventory/stock-format";
import { unitLabel } from "@/modules/pricing/shipments";
import { decimal } from "@/modules/inventory/decimal";
import {
  ProductCostSummary,
  useProductCosts,
} from "@/components/catalog/product-costs";
import {
  ReorderHandle,
  type DropPosition,
} from "@/components/catalog/reorder-handle";
import dynamic from "next/dynamic";
import {
  entryUnits,
  costUnitLabels,
  displayCost,
  toBaseCost,
  changeCostUnit,
} from "@/modules/catalog/entry-units";
import { itemClasses, itemClassLabel } from "@/modules/catalog/item-classes";
import { suggestItemCode } from "@/modules/items/code";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { ComboTab } from "@/components/products/combo-tab";
import {
  ProductSetupFields,
  productSetupPayload,
  type ProductSetupDraft,
} from "@/components/products/setup-fields";
import { ProductDirectCost } from "@/components/products/direct-cost";
import { ProductPricePreview } from "@/components/products/price-preview";
import { ProductPrices } from "@/components/catalog/product-price";
import { ProductListRow } from "@/components/catalog/product-list-row";
import { IngredientActions } from "@/components/catalog/ingredient-actions";
import { ProductCostDetails } from "@/components/products/cost-details";
import {
  ProductProfitability,
  useProductProfitability,
} from "@/components/products/profitability";
import { PhotoEditor, ProductPhoto } from "@/components/products/photo";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowRight,
  Box,
  CreditCard,
  CupSoda,
  History,
  Calculator,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Truck,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OperationAlert } from "@/components/ui/operation-alert";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import type {
  CatalogRow,
  Entity,
  EntityDefinition,
  FieldDefinition,
  ListResult,
} from "@/modules/catalog/types";

function CategoryThumbnail({ row }: { row: CatalogRow }) {
  return (
    <ProductPhoto
      id={String(row.imageAssetId ?? row.automaticImageAssetId ?? "") || null}
      src={
        !row.imageAssetId
          ? String(row.automaticPhotoSrc ?? "") || null
          : undefined
      }
      name={row.name}
    />
  );
}
type Draft = Record<string, string>;
function priceIssue(value = "") {
  if (!value.trim()) return "";
  try {
    decimal(value, 2);
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "Revisá este precio.";
  }
}
const formTabClassName = "section-tab";
const ItemSuppliersTab = dynamic(() =>
  import("@/components/items/suppliers-tab").then((m) => m.ItemSuppliersTab),
);
const ItemPurchaseSettings = dynamic(() =>
  import("@/components/items/purchase-settings").then(
    (m) => m.ItemPurchaseSettings,
  ),
);
const ProductRecipeTab = dynamic(() =>
  import("@/components/products/recipe-tab").then((m) => m.ProductRecipeTab),
);

type RefLists = Partial<Record<Entity, CatalogRow[]>>;
function decimalInput(value: unknown) {
  return value === null || value === undefined
    ? ""
    : String(value)
        .replace(/(\.\d*?)0+$/, "$1")
        .replace(/\.$/, "")
        .replace(".", ",");
}
function initialDraft(
  fields: FieldDefinition[],
  row: CatalogRow | null,
): Draft {
  return Object.fromEntries(
    fields.map((field) => [
      field.key,
      row
        ? field.type === "decimal" || field.key === "vatRate"
          ? decimalInput(row[field.key])
          : String(row[field.key] ?? "")
        : field.key === "sortOrder"
          ? "0"
          : field.key.startsWith("enabled")
            ? "true"
            : "",
    ]),
  );
}
function messageForError(status: number, code?: string) {
  if (status === 409 || code === "CONFLICT")
    return "Este registro cambió desde que lo abriste. Otra persona pudo haberlo actualizado. Copiá tus cambios y volvé a cargar antes de guardar.";
  if (status === 401)
    return "Tu sesión terminó. Ingresá de nuevo para guardar.";
  if (status === 403) return "No tenés permiso para realizar esta acción.";
  if (status === 503)
    return "No pudimos guardar porque los datos no están disponibles. Probá de nuevo.";
  return "No pudimos guardar. Revisá los datos e intentá de nuevo.";
}
async function readError(response: Response) {
  try {
    const body = (await response.json()) as { error?: string; code?: string };
    return response.status === 409 && body.code === "CONFLICT"
      ? messageForError(response.status, body.code)
      : body.error || messageForError(response.status, body.code);
  } catch {
    return messageForError(response.status);
  }
}
function displayValue(row: CatalogRow, key: string) {
  const value = row[key];
  if (key === "commissionPercent")
    return value == null ? "Pendiente" : `${quantity(String(value))}%`;
  if (key === "categoryName" && !value) return "Sin categoría";
  if (key === "unitCost" && value === null) return "Pendiente";
  if (value === null || value === undefined || value === "") return "—";
  if (key === "baseUnit") return value === "unit" ? "unidad" : String(value);
  if (key === "class") return itemClassLabel(value);
  if (key === "kind")
    return (
      (
        {
          cash: "Efectivo",
          card: "Tarjeta",
          transfer: "Transferencia",
          other: "Otro",
        } as Record<string, string>
      )[String(value)] ?? String(value)
    );
  if (
    ["unitCost", "priceCounter", "pricePedidosYa", "priceUberEats"].includes(
      key,
    )
  )
    return money(String(value));
  if (key === "baseQuantity") return quantity(String(value));
  return String(value);
}
const columnNames: Record<string, string> = {
  code: "Código",
  class: "Clase",
  categoryName: "Categoría",
  sortOrder: "Orden",
  name: "Nombre",
  email: "Correo",
  phone: "Teléfono",
  kind: "Tipo",
  baseUnit: "Unidad base",
  unitCost: "Costo de referencia",
  priceCounter: "Mostrador",
  prices: "Precios",
  pricePedidosYa: "PedidosYa",
  priceUberEats: "Uber Eats",
  commissionPercent: "Comisión",
  supplierName: "Proveedor",
  itemName: "Insumo",
  baseQuantity: "Cantidad",
};
const entityIcons = {
  suppliers: Truck,
  customers: Users,
  "payment-methods": CreditCard,
  items: Box,
  products: CupSoda,
  categories: Package,
  presentations: Package,
};

function RecordStatus({ row }: { row: CatalogRow }) {
  return (
    <span
      className={`status-pill inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${
        row.archivedAt
          ? "bg-slate-100 text-muted"
          : "bg-emerald-50 text-emerald-700"
      }`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {row.archivedAt ? "Archivado" : "Activo"}
    </span>
  );
}

function ReplacementValue({ row }: { row: CatalogRow }) {
  const price = row.replacementCost;
  const unit = unitLabel(String(row.baseUnit));
  const id = encodeURIComponent(String(row.includedIn || row.id));
  const value = row.includedIn
    ? "Incluida en el vaso"
    : price == null
      ? "Pendiente"
      : money(String(price)) + " /" + unit;
  const amount = (
    <span
      className={
        price == null && !row.includedIn
          ? "font-medium text-amber-800"
          : "font-bold tabular-nums"
      }
    >
      {value}
    </span>
  );
  const source = price != null && (
    <span className="block text-xs font-medium text-muted">
      {row.replacementSource}
    </span>
  );
  if (row.prepared)
    return (
      <span className="text-brand">
        {amount}
        {source}
      </span>
    );
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <Link
        prefetch={false}
        href={"/products/ingredients/costs?ingredient=" + id}
        title={"Editar costo de reposición de " + row.name}
        aria-label={"Editar costo de reposición de " + row.name + " · " + value}
        className="group flex min-h-11 min-w-0 flex-col justify-center rounded text-blue underline-offset-4 focus-visible:outline-2 focus-visible:outline-blue"
      >
        <span className="group-hover:underline">{amount}</span>
        {source}
      </Link>
      <Button
        size="icon"
        variant="ghost"
        className="shrink-0 text-muted hover:bg-blue-50 hover:text-blue"
        asChild
      >
        <Link
          prefetch={false}
          href={"/products/ingredients/costs?view=history&ingredient=" + id}
          aria-label={"Ver histórico de " + row.name}
          title={"Ver histórico de " + row.name}
        >
          <History aria-hidden="true" />
        </Link>
      </Button>
    </span>
  );
}

function RecordValue({
  row,
  column,
  compact = false,
}: {
  row: CatalogRow;
  column: string;
  compact?: boolean;
}) {
  if (column === "prices") {
    const price = (key: string) =>
      row[key] == null || row[key] === "" ? null : String(row[key]);
    return (
      <ProductPrices
        compact={compact}
        counter={price("priceCounter")}
        pedidosya={price("pricePedidosYa")}
        ubereats={price("priceUberEats")}
      />
    );
  }
  if (column === "unitCost" && "replacementCost" in row)
    return <ReplacementValue row={row} />;
  if (column === "unitCost" && row[column] === null)
    return (
      <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700">
        Pendiente
      </span>
    );
  if (column === "unitCost" && row[column] != null)
    return (
      <span className="font-medium text-brand">
        {stockUnitCost(String(row[column]), row.baseUnit)}
      </span>
    );
  return displayValue(row, column);
}

export function CatalogManager({
  entity,
  definition,
  ingredientsOnly = false,
  costingBranchId,
  actorId = "",
  canManagePaymentMethods = false,
  canManagePurchases = false,
}: {
  entity: Entity;
  definition: EntityDefinition;
  ingredientsOnly?: boolean;
  costingBranchId?: string;
  actorId?: string;
  canManagePaymentMethods?: boolean;
  canManagePurchases?: boolean;
}) {
  const { query: urlQuery, updateQuery } = useUrlQuery();
  const { sort, direction } = catalogListOrder(
    entity,
    urlQuery.get("sort"),
    urlQuery.get("direction"),
  );
  const offset = queryInteger(0, 1000000).parse(urlQuery.get("offset"));
  const [loadedQuery, setLoadedQuery] = useState("");
  function changeOrder(nextSort: string, nextDirection: string) {
    if (nextSort === sort && direction === nextDirection) return;
    setLoading(true);
    setDropTarget(null);
    updateQuery({
      sort: nextSort === "name" ? null : nextSort,
      direction: nextDirection === "asc" ? null : nextDirection,
      offset: null,
    });
  }
  const [rows, setRows] = useState<CatalogRow[]>([]),
    [total, setTotal] = useState(0),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError, loadErrorAttempt] = useErrorFeedback();
  const [listReadError, setListReadError] = useState("");
  const [search, setSearch, flushSearch] = useQuerySearch("q", "offset"),
    [copiedFrom, setCopiedFrom] = useState(""),
    [itemClass, setItemClass] = useQueryState(
      "class",
      queryEnum<string>(
        ["", ...itemClasses.map((c) => c.value), "unclassified"],
        "",
      ),
      { resetKeys: ["offset"] },
    ),
    [archived, setArchived] = useQueryState("archived", queryFlag(), {
      resetKeys: ["offset"],
    }),
    [recipesOnly, setRecipesOnly] = useQueryState("recipesOnly", queryFlag(), {
      resetKeys: ["offset"],
    }),
    [refresh, setRefresh] = useState(0);
  const priceBranch =
    ingredientsOnly && !archived ? costingBranchId : undefined;
  const columns = priceBranch
    ? ["name", "unitCost", "class", "baseUnit", "code"]
    : definition.columns;
  const listQuery = new URLSearchParams({
    sort,
    direction,
    offset: String(offset),
    q: search,
    itemScope:
      priceBranch && !recipesOnly
        ? "replacements"
        : ingredientsOnly
          ? "ingredients"
          : "",
    class: entity === "items" ? itemClass : "",
    archived: archived ? "1" : "0",
  }).toString();
  const listUrl = `/api/catalog/${entity}?${listQuery}`;
  const pageKey = priceBranch ? priceBranch + ":" + listUrl : listUrl;
  const currentPage = loadedQuery === pageKey;
  const [dropTarget, setDropTarget] = useState<DropPosition | null>(null);
  const [orderNotice, setOrderNotice] = useState("");
  const reorderFocus = useRef<string | null>(null);
  const formOpener = useRef<HTMLElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (loading || !reorderFocus.current) return;
    const handle = Array.from(
      document.querySelectorAll<HTMLButtonElement>("[data-reorder-id]"),
    ).find(
      (button) =>
        button.dataset.reorderId === reorderFocus.current &&
        button.getClientRects().length,
    );
    handle?.focus({ preventScroll: true });
    reorderFocus.current = null;
  }, [loading, rows]);
  const [editing, setEditing] = useState<CatalogRow | null | undefined>(
      undefined,
    ),
    [draft, setDraft] = useState<Draft>({}),
    [formError, setFormError, formErrorAttempt] = useErrorFeedback(),
    [saving, setSaving] = useState(false),
    [uploading, setUploading] = useState(false),
    [actionId, setActionId] = useState<string | null>(null),
    [referenceLists, setReferenceLists] = useState<RefLists>({}),
    [referenceCache, setReferenceCache] = useState<RefLists>({}),
    [referenceSearch, setReferenceSearch] = useState<
      Partial<Record<Entity, string>>
    >({}),
    [referenceError, setReferenceError] = useState(""),
    [referenceWarning, setReferenceWarning] = useState("");
  const formId = useId();
  const editedPrice =
    editing && priceBranch
      ? rows.find((row) => row.id === editing.id)
      : undefined;
  const contextual = entity === "products" || entity === "items";
  const record = contextual ? workspaceRecord(urlQuery.get("record")) : null;
  const [contextFailure, setContextFailure] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const localContext = useRef<string | null>(null);
  const [recipeBusy, setRecipeBusy] = useState(false);
  const [itemTab, setItemTab] = useQueryState(
    "editorTab",
    queryEnum(
      editing
        ? canManagePurchases
          ? ["details", "suppliers", "purchases"]
          : ["details", "suppliers"]
        : ["details"],
      "details",
    ),
  );
  const [suppliersBusy, setSuppliersBusy] = useState(false);
  const [manualCode, setManualCode] = useState(false);
  const [costRevision, setCostRevision] = useState(0);
  const [productSetup, setProductSetup] = useState<ProductSetupDraft | null>(
    null,
  );
  const [productTab, setProductTab] = useQueryState(
    "editorTab",
    queryEnum(
      editing && productSetup
        ? productSetup.mode === "direct"
          ? ["product", "cost"]
          : draft.kind === "combo"
            ? ["product", "recipe", "cost"]
            : ["product", "recipe", "cost", "preparation"]
        : ["product"],
      "product",
    ),
  );
  const visited = useVisitedTabs(
    entity === "products" ? productTab : itemTab,
    editing?.id,
  );
  const [setupGeneration, setSetupGeneration] = useState(0);
  const costs = useProductCosts(
    entity === "products" ? rows.map((r) => r.id) : [],
    entity === "products" && !loading,
    costRevision,
  );
  const profitability = useProductProfitability(
    editing?.id ?? "",
    entity === "products" && productTab === "cost" && editing !== undefined,
    `${costRevision}:${editing?.revision ?? 0}`,
  );
  function costSummary(row: CatalogRow, compact = false) {
    return (
      <ProductCostSummary
        model={costs?.products[row.id]}
        error={costs?.error}
        compact={compact}
      />
    );
  }
  useEffect(() => {
    if (!priceBranch) return;
    const reload = () => {
      if (document.visibilityState === "visible") setRefresh((n) => n + 1);
    };
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel("kybo:costing:" + priceBranch);
      channel.addEventListener("message", reload);
    } catch {
      // Browsers that restrict cross-tab messaging still refresh on return.
    }
    document.addEventListener("visibilitychange", reload);
    return () => {
      channel?.close();
      document.removeEventListener("visibilitychange", reload);
    };
  }, [priceBranch]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        setLoading(true);
        setLoadError("");
        try {
          const response = await fetch(listUrl, {
            cache: "no-store",
            headers: priceBranch
              ? { "X-Kybo-Branch-Id": priceBranch }
              : undefined,
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(await readError(response));
          const result = (await response.json()) as ListResult;
          if (controller.signal.aborted) return;
          setLoadedQuery(pageKey);
          setRows(result.rows);
          setTotal(result.total);
          setListReadError("");
        } catch (error) {
          if (!controller.signal.aborted) {
            const message =
              error instanceof Error
                ? error.message
                : "No pudimos cargar los registros.";
            setListReadError(message);
            setLoadError(message);
          }
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      },
      search ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [listUrl, pageKey, priceBranch, search, refresh, setLoadError]);
  useEffect(() => {
    const references = [
      ...new Set(
        definition.fields
          .map((f) => f.reference)
          .filter((value): value is Entity => Boolean(value)),
      ),
    ];
    if (!references.length) return;
    let live = true;
    const timer = setTimeout(
      () =>
        Promise.all(
          references.map(async (key) => {
            const query = new URLSearchParams({
              sort: "name",
              archived: "0",
              q: referenceSearch[key] ?? "",
            });
            const response = await fetch(`/api/catalog/${key}?${query}`, {
              cache: "no-store",
            });
            if (!response.ok)
              throw new Error("No pudimos cargar las opciones de referencia.");
            const list = (await response.json()) as ListResult;
            return [key, list.rows, list.total] as const;
          }),
        )
          .then((values) => {
            if (live) {
              setReferenceLists(
                Object.fromEntries(values.map(([key, rows]) => [key, rows])),
              );
              setReferenceCache((current) =>
                Object.fromEntries(
                  references.map((key) => [
                    key,
                    [
                      ...(current[key] ?? []),
                      ...(values.find((value) => value[0] === key)?.[1] ?? []),
                    ].filter(
                      (row, index, all) =>
                        all.findIndex(
                          (candidate) => candidate.id === row.id,
                        ) === index,
                    ),
                  ]),
                ),
              );
              setReferenceWarning(
                values.some(([, rows, total]) => total > rows.length)
                  ? "Se muestran hasta 100 opciones. Usá la búsqueda de proveedor o insumo para encontrar otras."
                  : "",
              );
              setReferenceError("");
            }
          })
          .catch(() => {
            if (live)
              setReferenceError(
                "No pudimos cargar proveedores o artículos. Probá de nuevo más tarde.",
              );
          }),
      Object.values(referenceSearch).some(Boolean) ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [definition, referenceSearch]);
  function initializeForm(
    row: CatalogRow | null,
    duplicate = false,
    opener?: HTMLElement | null,
  ) {
    formOpener.current =
      opener ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    setProductSetup(null);
    setSetupGeneration((n) => n + 1);
    setManualCode(Boolean(row && !duplicate));
    setSuppliersBusy(false);
    setRecipeBusy(false);
    setEditing(duplicate ? null : row);
    setCopiedFrom(duplicate && row ? row.name : "");
    setDraft({
      ...initialDraft(definition.fields, row),
      ...(entity === "items" && row
        ? {
            baseUnit:
              row.baseUnit === "ml"
                ? "l"
                : row.baseUnit === "g"
                  ? "kg"
                  : String(row.baseUnit),
            unitCost: displayCost(
              row.baseUnit === "ml"
                ? "l"
                : row.baseUnit === "g"
                  ? "kg"
                  : "unit",
              row.unitCost === null ? null : String(row.unitCost),
            ),
          }
        : {}),
      ...(!row && entity === "items"
        ? {
            purchasable: "true",
            stockTracked: "true",
            recipeUsable: ingredientsOnly ? "true" : "false",
          }
        : {}),
      ...(!row && ingredientsOnly
        ? { recipeUsable: "true", class: "food" }
        : {}),
      ...(entity === "products"
        ? { kind: String(row?.kind ?? "individual") }
        : {}),
      imageAssetId: String(row?.imageAssetId ?? ""),
      ...(duplicate ? { name: "", code: "" } : {}),
    });
    setFormError(referenceError);
  }
  const [drafts] = useState(
    () =>
      new Map<
        string,
        {
          revision?: number;
          draft: Draft;
          productSetup: ProductSetupDraft | null;
          manualCode: boolean;
          copiedFrom: string;
        }
      >(),
  );
  function rememberForm() {
    if (localContext.current && editing !== undefined)
      drafts.set(localContext.current, {
        revision: editing?.revision,
        draft,
        productSetup,
        manualCode,
        copiedFrom,
      });
  }
  function restoreDraft(key: string, row: CatalogRow | null) {
    const previous = drafts.get(key);
    if (previous && previous.revision === row?.revision) {
      setDraft(previous.draft);
      setProductSetup(previous.productSetup);
      setManualCode(previous.manualCode);
      setCopiedFrom(previous.copiedFrom);
    }
  }
  const rememberOnHistory = useEffectEvent(rememberForm);
  const restoreForm = useEffectEvent((row: CatalogRow | null) => {
    initializeForm(row);
    if (localContext.current) restoreDraft(localContext.current, row);
  });
  const formLocked = saving || uploading || recipeBusy || suppliersBusy;
  useEffect(() => {
    if (!contextual || formLocked) return;
    const key = record ? entity + ":" + record : null;
    if (localContext.current === key) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      rememberOnHistory();
      if (!record) {
        localContext.current = null;
        setEditing(undefined);
        return;
      }
      if (record === "new") {
        localContext.current = key;
        restoreForm(null);
        return;
      }
      localContext.current = null;
      setContextFailure(null);
      setEditing(undefined);
      try {
        const response = await fetch("/api/catalog/" + entity + "/" + record, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(await readError(response));
        const { row } = (await response.json()) as { row: CatalogRow };
        if (controller.signal.aborted) return;
        if (
          ingredientsOnly &&
          (!row.recipeUsable ||
            !["food", "beverage"].includes(String(row.class)))
        )
          throw new Error("No se encontró el ingrediente.");
        localContext.current = key;
        restoreForm(row);
      } catch (e) {
        if (!controller.signal.aborted)
          setContextFailure({
            key: entity + ":" + record,
            message:
              e instanceof Error ? e.message : "No pudimos cargar el registro.",
          });
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [record, entity, ingredientsOnly, contextual, formLocked, refresh]);
  function openForm(
    row: CatalogRow | null,
    duplicate = false,
    opener?: HTMLElement | null,
  ) {
    rememberForm();
    initializeForm(row, duplicate, opener);
    if (contextual) {
      const id = duplicate || !row ? "new" : row.id;
      localContext.current = entity + ":" + id;
      if (!duplicate) restoreDraft(localContext.current, row);
      updateQuery({
        record: id,
        editorTab: null,
        costMonth: null,
        showRemoved: null,
      });
    }
  }
  function clearForm() {
    if (localContext.current) drafts.delete(localContext.current);
    localContext.current = null;
    setEditing(undefined);
    if (contextual)
      updateQuery({
        record: null,
        editorTab: null,
        costMonth: null,
        showRemoved: null,
      });
  }
  function closeForm() {
    if (!saving && !uploading && !recipeBusy && !suppliersBusy) {
      clearForm();
      setFormError("");
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const continueWithSuppliers =
      entity === "items" &&
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
        "data-next-tab",
      ) === "suppliers";
    const continueWithRecipe =
      entity === "products" &&
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
        "data-next-tab",
      ) === "recipe";
    if (editing === undefined || uploading || saving) return;
    if (entity === "products") {
      const invalid = definition.fields.find(
        (field) =>
          field.key.startsWith("price") && priceIssue(draft[field.key]),
      );
      if (invalid) {
        setFormError(`${invalid.label}: ${priceIssue(draft[invalid.key])}`);
        document.getElementById(`${formId}-${invalid.key}`)?.focus();
        return;
      }
    }
    if (entity === "products" && !productSetup) {
      setFormError("Esperá a que cargue la configuración de la sucursal.");
      return;
    }
    setSaving(true);
    setFormError("");
    const payload: Record<string, unknown> = Object.fromEntries(
      definition.fields.map((field) => [field.key, draft[field.key] ?? ""]),
    );
    if (entity === "products" || entity === "categories")
      payload.imageAssetId = draft.imageAssetId || null;
    if (entity === "products" && productSetup) {
      payload.setup = productSetupPayload(productSetup, draft.name);
      payload.kind = productSetup.mode === "combo" ? "combo" : "individual";
    }
    if (ingredientsOnly) payload.recipeUsable = "true";
    if (editing) payload.revision = editing.revision;
    if (entity === "items") {
      try {
        Object.assign(
          payload,
          toBaseCost(draft.baseUnit, draft.unitCost ?? ""),
        );
      } catch (error) {
        setFormError(
          error instanceof Error ? error.message : "Revisá el costo ingresado.",
        );
        setSaving(false);
        return;
      }
    }
    try {
      const response = await fetch(
        editing
          ? `/api/catalog/${entity}/${editing.id}`
          : `/api/catalog/${entity}`,
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        setFormError(await readError(response));
        return;
      }
      if (localContext.current) drafts.delete(localContext.current);
      const currentRecord = workspaceRecord(
        new URLSearchParams(window.location.search).get("record"),
      );
      if (contextual && currentRecord !== record) {
        // History moved while this record was saving. Apply that entry on unlock.
        localContext.current = null;
        setEditing(undefined);
      } else if (continueWithSuppliers) {
        const { row } = (await response.json()) as { row: CatalogRow };
        if (editing) setEditing(row);
        else initializeForm(row);
        localContext.current = entity + ":" + row.id;
        updateQuery({ record: row.id, editorTab: "suppliers" });
      } else if (continueWithRecipe) {
        const { row } = (await response.json()) as { row: CatalogRow };
        if (editing) {
          setEditing(row);
          setProductSetup(null);
          setSetupGeneration((n) => n + 1);
        } else initializeForm(row);
        localContext.current = entity + ":" + row.id;
        updateQuery({ record: row.id, editorTab: "recipe" });
      } else clearForm();
      setCostRevision((n) => n + 1);
      setRefresh((n) => n + 1);
    } catch {
      setFormError(
        "No pudimos confirmar el guardado. Revisá la lista antes de reintentar.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function toggleArchive(row: CatalogRow) {
    if (actionId || loading || listReadError) return;
    setActionId(row.id);
    setLoadError("");
    try {
      const response = await fetch(`/api/catalog/${entity}/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: row.revision,
          archived: !Boolean(row.archivedAt),
        }),
      });
      if (!response.ok) {
        setLoadError(await readError(response));
        return;
      }
      if (
        document.activeElement
          ?.closest("[data-catalog-row]")
          ?.getAttribute("data-catalog-row") === row.id
      ) {
        searchInput.current?.focus({ preventScroll: true });
      }
      setRefresh((n) => n + 1);
    } catch {
      setLoadError(
        "No pudimos confirmar el cambio. Revisá la lista antes de reintentar.",
      );
    } finally {
      setActionId(null);
    }
  }
  async function moveRow(
    row: CatalogRow,
    destination: "up" | "down" | DropPosition,
  ) {
    if (
      sort !== "manual" ||
      !currentPage ||
      actionId ||
      loading ||
      listReadError ||
      search.trim() ||
      archived
    )
      return;
    setActionId(row.id);
    setLoadError("");
    setOrderNotice("Guardando orden…");
    const target =
      typeof destination === "string"
        ? undefined
        : rows.find((r) => r.id === destination.id);
    try {
      const response = await fetch(`/api/catalog/${entity}/${row.id}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          typeof destination === "string"
            ? { revision: row.revision, direction: destination }
            : {
                revision: row.revision,
                targetId: destination.id,
                targetRevision: target?.revision,
                placement: destination.placement,
              },
        ),
      });
      if (!response.ok) {
        setOrderNotice("");
        setLoadError(await readError(response));
        return;
      }
      setLoading(true);
      reorderFocus.current = row.id;
      setOrderNotice(`Orden de ${row.name} guardado.`);
      setRefresh((n) => n + 1);
    } catch {
      setOrderNotice("");
      setLoadError(
        "No pudimos confirmar el orden. Recargá el listado antes de reintentar.",
      );
    } finally {
      setActionId(null);
    }
  }
  function fieldControl(field: FieldDefinition) {
    const id = `${formId}-${field.key}`;
    const value = draft[field.key] ?? "";
    const update = (value: string) => {
      if (entity === "items" && field.key === "code") {
        setManualCode(true);
      }
      if (
        entity === "items" &&
        field.key === "name" &&
        !editing &&
        !manualCode
      ) {
        setDraft((current) => ({
          ...current,
          name: value,
          code: suggestItemCode(value),
        }));
        return;
      }
      if (entity === "items" && field.key === "baseUnit") {
        try {
          const unitCost = changeCostUnit(
            draft.baseUnit,
            value,
            draft.unitCost ?? "",
          );
          setDraft((current) => ({ ...current, baseUnit: value, unitCost }));
          setFormError("");
        } catch (error) {
          setFormError(
            error instanceof Error
              ? error.message
              : "Revisá el costo antes de cambiar la unidad.",
          );
        }
      } else setDraft((current) => ({ ...current, [field.key]: value }));
    };
    const common = {
      id,
      name: field.key,
      value,
      required: field.required,
      "aria-invalid":
        entity === "products" && field.key.startsWith("price")
          ? !!priceIssue(value)
          : undefined,
      "aria-describedby":
        entity === "products" &&
        field.key.startsWith("price") &&
        priceIssue(value)
          ? `${id}-error`
          : undefined,
      onChange: (
        event: React.ChangeEvent<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >,
      ) => update(event.target.value),
    };
    if (field.type === "textarea")
      return (
        <textarea {...common} rows={3} className="form-control resize-y" />
      );
    if (field.type === "select")
      return (
        <Select
          optionOrder={field.key === "vatRate" ? "preserve" : "name"}
          {...common}
          disabled={field.key === "kind" && !!editing}
          className="form-control"
        >
          <option value="">Seleccioná una opción</option>
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      );
    if (field.type === "reference") {
      const options = referenceLists[field.reference!] ?? [];
      const cached = referenceCache[field.reference!]?.find(
        (option) => option.id === value,
      );
      const label =
        cached?.name ??
        (field.key === "supplierId"
          ? editing?.supplierName
          : field.key === "categoryId"
            ? editing?.categoryName
            : editing?.itemName);
      const archived =
        field.key === "categoryId"
          ? value === editing?.categoryId && editing?.categoryArchived
          : cached?.archivedAt;
      return (
        <SearchCombobox
          id={id}
          label={field.label}
          value={value}
          selectedLabel={
            value
              ? `${String(label ?? "Referencia previa")}${archived ? " (archivado)" : ""}`
              : ""
          }
          options={options.map((option) => ({
            id: option.id,
            name: String(option.name),
          }))}
          required={field.required}
          onChange={update}
          onSearch={(query) =>
            setReferenceSearch((current) =>
              current[field.reference!] === query
                ? current
                : { ...current, [field.reference!]: query },
            )
          }
        />
      );
    }
    return (
      <Input
        {...common}
        type={field.type === "email" ? "email" : "text"}
        inputMode={field.type === "decimal" ? "decimal" : undefined}
        autoComplete="off"
        maxLength={
          field.key === "name" ? 160 : field.key === "code" ? 64 : undefined
        }
      />
    );
  }
  function renderField(field: FieldDefinition) {
    return (
      <div
        key={field.key}
        className={
          field.key === "name" ||
          field.type === "textarea" ||
          (entity !== "products" && entity !== "items" && field.hint)
            ? "min-w-0 space-y-2.5 sm:col-span-2"
            : "min-w-0 space-y-2.5"
        }
      >
        <Label
          htmlFor={`${formId}-${field.key}`}
          required={field.required}
          optional={!field.required}
        >
          {field.label}
        </Label>
        {fieldControl(field)}
        {entity === "products" &&
          field.key.startsWith("price") &&
          priceIssue(draft[field.key]) && (
            <p
              id={`${formId}-${field.key}-error`}
              className="text-xs text-destructive"
            >
              {priceIssue(draft[field.key])}
            </p>
          )}
        {entity === "items" &&
          field.key === "code" &&
          !editing &&
          manualCode && (
            <Button
              type="button"
              variant="ghost"
              className="h-auto px-0 py-1 text-xs text-blue"
              onClick={() => {
                setManualCode(false);
                setDraft((current) => ({
                  ...current,
                  code: suggestItemCode(current.name ?? ""),
                }));
              }}
            >
              Usar código del nombre
            </Button>
          )}
        {field.hint && (
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {field.hint}
          </p>
        )}
        {field.key === "baseQuantity" && draft.itemId && (
          <p className="mt-2 text-xs font-semibold text-brand">
            Unidad seleccionada:{" "}
            {referenceCache.items?.find((item) => item.id === draft.itemId)
              ?.baseUnit === "unit"
              ? "unidad"
              : (referenceCache.items?.find((item) => item.id === draft.itemId)
                  ?.baseUnit ??
                editing?.baseUnit ??
                "—")}
          </p>
        )}
      </div>
    );
  }
  function columnLabel(column: string) {
    if (priceBranch && column === "unitCost") return "Costo de reposición";
    if (priceBranch && !recipesOnly && column === "name") return "Insumo";
    return column === "name"
      ? entity === "products"
        ? "Producto"
        : entity === "items"
          ? ingredientsOnly
            ? "Ingrediente"
            : "Artículo"
          : columnNames[column]
      : (columnNames[column] ?? column);
  }
  function columnVisibility(column: string) {
    if (!priceBranch) return "";
    if (column === "code") return "hidden @[1040px]:table-cell";
    if (column === "baseUnit" || column === "class")
      return "hidden @[880px]:table-cell";
    return "";
  }
  function reorderHandle(row: CatalogRow) {
    if (sort !== "manual" || !currentPage || archived) return null;
    return (
      <ReorderHandle
        id={row.id}
        name={row.name}
        disabled={!!actionId || loading || !!listReadError || !!search.trim()}
        onTarget={setDropTarget}
        onDrop={(target) => void moveRow(row, target)}
        onStep={(direction) => void moveRow(row, direction)}
      />
    );
  }
  function dropStyle(id: string) {
    return dropTarget?.id === id
      ? {
          boxShadow:
            dropTarget.placement === "before"
              ? "inset 0 3px 0 #0066ff"
              : "inset 0 -3px 0 #0066ff",
        }
      : undefined;
  }
  function rowActions(row: CatalogRow) {
    if (
      priceBranch &&
      (!row.recipeUsable || !["food", "beverage"].includes(String(row.class)))
    ) {
      return (
        <a
          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-blue hover:underline"
          href={"/inventory/items?record=" + encodeURIComponent(row.id)}
        >
          Ver en inventario <ArrowRight size={15} aria-hidden="true" />
        </a>
      );
    }
    const pending = !!actionId || loading || !!listReadError;
    return (
      <div className="flex flex-nowrap items-center gap-1 md:justify-end">
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => openForm(row)}
          className="text-brand hover:bg-blue-50 hover:text-blue"
        >
          <Pencil size={15} aria-hidden="true" />
          Editar
        </Button>
        <IngredientActions
          name={row.name}
          archived={!!row.archivedAt}
          pending={pending}
          onDuplicate={
            ingredientsOnly
              ? (opener) => openForm(row, true, opener)
              : undefined
          }
          onArchive={() => void toggleArchive(row)}
          onFocusFallback={() =>
            searchInput.current?.focus({ preventScroll: true })
          }
        />
      </div>
    );
  }
  const EntityIcon = entityIcons[entity];
  const basicFields = definition.fields.filter(
    (field) =>
      entity !== "products" ||
      !(
        field.key.startsWith("price") ||
        field.key.startsWith("enabled") ||
        field.key === "vatRate"
      ),
  );
  const priceFields = definition.fields.filter(
    (field) =>
      entity === "products" &&
      (field.key.startsWith("price") || field.key.startsWith("enabled")),
  );

  return (
    <>
      <div className="page-heading mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <h1 className="page-title text-3xl font-bold tracking-tight text-brand">
            {definition.title}
          </h1>
          <p className="page-description mt-1.5 text-sm leading-relaxed text-muted">
            {priceBranch ? (
              <>
                Las fichas técnicas usan el{" "}
                <strong className="font-semibold text-brand">
                  costo de reposición
                </strong>
                . Tocá el importe para editarlo o el reloj para ver el
                histórico.
              </>
            ) : (
              definition.description
            )}
          </p>
        </div>
        <div
          className={
            ingredientsOnly && costingBranchId
              ? "flex shrink-0 flex-wrap gap-2 max-sm:[&_a]:px-3 max-sm:[&_button]:px-3"
              : "flex flex-wrap gap-2"
          }
        >
          {ingredientsOnly && costingBranchId && (
            <Button size="lg" variant="outline" asChild>
              <Link
                href="/products/ingredients/costs"
                aria-label="Costos de ingredientes"
              >
                <Calculator aria-hidden="true" />
                <span>
                  Costos
                  <span className="hidden sm:inline"> de ingredientes</span>
                </span>
              </Link>
            </Button>
          )}
          <Button
            onClick={() => openForm(null)}
            disabled={!!actionId}
            className="w-fit"
            size="lg"
          >
            <Plus size={20} aria-hidden="true" />
            {entity === "categories"
              ? "Crear categoría"
              : `Nuevo ${definition.singular}`}
          </Button>
        </div>
      </div>

      <div
        className={`mb-5 flex flex-wrap justify-between gap-4 ${priceBranch ? "items-end" : "items-center"}`}
      >
        <div className="relative w-full sm:w-auto sm:min-w-64 sm:max-w-md sm:flex-1">
          <Search
            size={19}
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
          />
          <Input
            ref={searchInput}
            aria-label={`Buscar ${definition.title.toLowerCase()}`}
            placeholder={
              priceBranch && !recipesOnly
                ? "Buscar insumo…"
                : `Buscar ${definition.singular}…`
            }
            value={search}
            onBlur={flushSearch}
            onChange={(e) => {
              setLoading(true);

              setSearch(e.target.value);
            }}
            className="h-12 bg-white pl-11"
          />
        </div>
        {priceBranch && (
          <label className="w-full text-xs font-medium text-brand sm:w-56">
            Mostrar insumos
            <Select
              className="form-control mt-1"
              optionOrder="preserve"
              value={recipesOnly ? "recipes" : "all"}
              onChange={(e) => setRecipesOnly(e.target.value === "recipes")}
            >
              <option value="all">Todos los insumos</option>
              <option value="recipes">Ingredientes de recetas</option>
            </Select>
          </label>
        )}
        <SortControls
          sort={sort}
          direction={direction}
          onOrder={changeOrder}
          columns={catalogSortColumns[entity].map((key) => ({
            key,
            label:
              key === "manual"
                ? "Orden manual"
                : key === "unitCost"
                  ? columnLabel(key)
                  : columnNames[key],
          }))}
        />
        {entity === "items" && !ingredientsOnly && (
          <label className="text-xs font-medium text-brand">
            Clase de artículo
            <Select
              pinnedValues={["", "unclassified"]}
              className="form-control mt-1"
              value={itemClass}
              onChange={(event) => {
                setLoading(true);

                setItemClass(event.target.value);
              }}
            >
              <option value="">Todas las clases</option>
              {itemClasses.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
              <option value="unclassified">Sin clasificar</option>
            </Select>
          </label>
        )}
        <div className="flex min-w-0 items-center gap-3">
          <div
            className="flex rounded-xl border border-line bg-white p-1"
            role="group"
            aria-label="Estado de los registros"
          >
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={!archived}
              onClick={() => {
                if (archived) {
                  setLoading(true);

                  setArchived(false);
                }
              }}
              className={
                !archived
                  ? "bg-blue-50 font-semibold text-blue hover:bg-blue-50 hover:text-blue"
                  : "text-muted hover:bg-slate-50"
              }
            >
              Activos
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={archived}
              onClick={() => {
                if (!archived) {
                  setLoading(true);

                  setArchived(true);
                }
              }}
              className={
                archived
                  ? "bg-blue-50 font-semibold text-blue hover:bg-blue-50 hover:text-blue"
                  : "text-muted hover:bg-slate-50"
              }
            >
              Archivados
            </Button>
          </div>
          <Button
            size="icon"
            variant="outline"
            aria-label="Actualizar lista"
            title="Actualizar lista"
            disabled={loading}
            onClick={() => {
              setLoading(true);
              setCostRevision((n) => n + 1);
              setRefresh((n) => n + 1);
            }}
            className="h-12 w-12 text-muted"
          >
            <RefreshCw
              size={18}
              aria-hidden="true"
              className={loading ? "motion-safe:animate-spin" : undefined}
            />
          </Button>
        </div>
        <p
          className={`text-sm text-muted sm:ml-auto ${priceBranch ? "pb-3" : ""}`}
          aria-live="polite"
        >
          {loading
            ? "Cargando…"
            : `${total} ${total === 1 ? "registro" : "registros"}`}
        </p>
      </div>

      <OperationAlert
        title="No pudimos completar la operación"
        message={
          record && contextFailure?.key === entity + ":" + record
            ? contextFailure.message
            : loadError
        }
        eventKey={loadErrorAttempt}
        tone="error"
      />
      {listReadError && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          {listReadError} Actualizá la lista para volver a consultar.{" "}
          {currentPage &&
            rows.length > 0 &&
            "Se conservan los últimos resultados."}
        </p>
      )}
      <Card
        className="@container surface-panel gap-0 overflow-hidden py-0 shadow-none"
        aria-busy={loading}
      >
        {listReadError && (!currentPage || rows.length === 0) ? (
          <p className="p-8 text-center text-sm text-muted">
            Reintentá la consulta para ver los registros.
          </p>
        ) : !currentPage || (loading && rows.length === 0) ? (
          <div className="flex min-h-64 items-center justify-center gap-3 text-sm text-muted">
            <RefreshCw
              size={18}
              aria-hidden="true"
              className="motion-safe:animate-spin"
            />
            Cargando registros…
          </div>
        ) : !loading && rows.length === 0 ? (
          <div className="px-5 py-16 text-center">
            <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-blue-50 text-blue">
              <EntityIcon size={26} aria-hidden="true" />
            </span>
            <p className="font-semibold text-brand">
              {search
                ? "No encontramos coincidencias"
                : archived
                  ? "No hay registros archivados"
                  : "Todavía no hay registros"}
            </p>
            <p className="mt-2 text-sm text-muted">
              {search
                ? "Probá con otro nombre."
                : archived
                  ? "Los registros archivados aparecerán acá."
                  : `Creá un ${definition.singular} para comenzar.`}
            </p>
          </div>
        ) : (
          <>
            <div
              className={
                priceBranch
                  ? "hidden @[680px]:block"
                  : ingredientsOnly
                    ? "hidden md:block"
                    : "hidden @[960px]:block"
              }
            >
              <Table data-density={ingredientsOnly ? "compact" : undefined}>
                <thead>
                  <tr className="border-b border-line bg-slate-50/80">
                    {columns.map((column) => (
                      <TableHead
                        key={column}
                        aria-sort={ariaSort(column, { sort, direction })}
                        className={`h-14 font-medium normal-case ${columnVisibility(column)}`}
                      >
                        {catalogSortColumns[entity].includes(column) ? (
                          <SortHeader
                            column={column}
                            label={columnLabel(column)}
                            sort={sort}
                            direction={direction}
                            onOrder={changeOrder}
                          />
                        ) : (
                          columnLabel(column)
                        )}
                      </TableHead>
                    ))}
                    {entity === "products" && (
                      <TableHead className="h-14 font-medium normal-case">
                        Costo estimado
                      </TableHead>
                    )}
                    <TableHead className="h-14 font-medium normal-case">
                      Estado
                    </TableHead>
                    <TableHead className="h-14 text-right font-medium normal-case">
                      Acciones
                    </TableHead>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      data-catalog-row={row.id}
                      style={dropStyle(row.id)}
                      className="border-b border-line transition-colors last:border-0 hover:bg-blue-50/40"
                    >
                      {columns.map((column) => (
                        <TableCell
                          key={column}
                          className={
                            columnVisibility(column) +
                            " " +
                            (column === "name"
                              ? priceBranch
                                ? "font-semibold text-brand whitespace-normal"
                                : "font-semibold text-brand"
                              : priceBranch && column === "code"
                                ? "max-w-48 whitespace-normal break-words text-xs text-muted"
                                : "text-muted tabular-nums")
                          }
                        >
                          {column === "name" ? (
                            <div className="flex items-center gap-3">
                              {reorderHandle(row)}
                              <span
                                className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${entity === "products" ? "bg-orange-50 text-orange-500" : "bg-slate-50 text-[#577195]"}`}
                              >
                                {entity === "products" ? (
                                  <ProductPhoto
                                    id={String(row.imageAssetId ?? "") || null}
                                    name={row.name}
                                  />
                                ) : entity === "categories" ? (
                                  <CategoryThumbnail row={row} />
                                ) : (
                                  <EntityIcon size={21} aria-hidden="true" />
                                )}
                              </span>
                              <span className="min-w-28 break-words">
                                {row.name}
                              </span>
                            </div>
                          ) : (
                            <RecordValue row={row} column={column} />
                          )}
                        </TableCell>
                      ))}
                      {entity === "products" && (
                        <TableCell>{costSummary(row)}</TableCell>
                      )}
                      <TableCell>
                        <RecordStatus row={row} />
                      </TableCell>
                      <TableCell>{rowActions(row)}</TableCell>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <div
              className={
                priceBranch
                  ? "divide-y divide-line @[680px]:hidden"
                  : ingredientsOnly
                    ? "divide-y divide-line md:hidden"
                    : "divide-y divide-line @[960px]:hidden"
              }
            >
              {rows.map((row) =>
                entity === "products" ? (
                  <ProductListRow
                    key={row.id}
                    row={row}
                    style={dropStyle(row.id)}
                    reorderHandle={reorderHandle(row)}
                    cost={costSummary(row, true)}
                    status={<RecordStatus row={row} />}
                    actions={rowActions(row)}
                  />
                ) : (
                  <article
                    key={row.id}
                    data-catalog-row={row.id}
                    style={dropStyle(row.id)}
                    className="p-4"
                  >
                    <div className="flex items-start gap-3">
                      {reorderHandle(row)}
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue">
                        {entity === "categories" ? (
                          <CategoryThumbnail row={row} />
                        ) : (
                          <EntityIcon size={21} aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="break-words font-semibold text-brand">
                          {row.name}
                        </h2>
                        <div className="mt-1.5">
                          <RecordStatus row={row} />
                        </div>
                      </div>
                    </div>
                    <dl className="mt-4 space-y-2.5">
                      {columns
                        .filter((column) => column !== "name")
                        .map((column) => (
                          <div
                            key={column}
                            className={
                              column === "prices"
                                ? "space-y-2.5 text-sm"
                                : "flex justify-between gap-4 text-sm"
                            }
                          >
                            <dt className="shrink-0 text-muted">
                              {columnLabel(column)}
                            </dt>
                            <dd
                              className={`min-w-0 break-words text-brand tabular-nums ${column === "prices" ? "text-left" : "text-right"}`}
                            >
                              <RecordValue row={row} column={column} compact />
                            </dd>
                          </div>
                        ))}
                    </dl>
                    <div className="mt-4 border-t border-line pt-3">
                      {rowActions(row)}
                    </div>
                  </article>
                ),
              )}
            </div>
          </>
        )}
        {!loading && currentPage && (rows.length > 0 || offset > 0) && (
          <div className="flex items-center gap-3 border-t border-line px-5 py-4 text-xs text-muted">
            {rows.length
              ? `${offset + 1}–${offset + rows.length} de ${total}`
              : `0 de ${total}`}{" "}
            {total === 1 ? "registro" : "registros"}
            {offset > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  updateQuery({
                    offset:
                      offset > catalogPageSize
                        ? String(offset - catalogPageSize)
                        : null,
                  })
                }
              >
                Anterior
              </Button>
            )}
            {offset + rows.length < total && rows.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  updateQuery({ offset: String(offset + catalogPageSize) })
                }
              >
                Siguiente
              </Button>
            )}
          </div>
        )}
      </Card>

      <p role="status" className="sr-only">
        {orderNotice}
      </p>
      <Dialog
        open={editing !== undefined}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
      >
        {editing !== undefined && (
          <DialogContent
            className={`gap-0 bg-white p-5 sm:p-8 ${entity === "items" || entity === "products" ? `catalog-dialog flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] flex-col overflow-hidden ${entity === "products" ? "sm:max-w-7xl" : "sm:max-w-6xl"} lg:px-10` : "max-h-[94dvh] overflow-y-auto sm:max-w-2xl"}`}
            showCloseButton={false}
            aria-busy={saving || uploading || recipeBusy || suppliersBusy}
            onCloseAutoFocus={(event) => {
              if (formOpener.current?.isConnected) {
                event.preventDefault();
                formOpener.current.focus({ preventScroll: true });
              }
            }}
            onEscapeKeyDown={(event) => {
              if (
                event.target instanceof HTMLElement &&
                event.target.matches('[role="combobox"][aria-expanded="true"]')
              )
                event.preventDefault();
            }}
          >
            <div className="mb-4 shrink-0 border-b border-line pb-5 pr-5">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Cerrar formulario"
                className="absolute right-4 top-4"
                disabled={saving || uploading || recipeBusy || suppliersBusy}
                onClick={closeForm}
              >
                <X aria-hidden="true" />
              </Button>
              <DialogTitle className="text-2xl font-bold tracking-tight text-brand">
                {editing
                  ? `Editar ${definition.singular}`
                  : `Crear ${definition.singular}`}
              </DialogTitle>
              <DialogDescription className="mt-2 text-sm leading-relaxed text-muted">
                {copiedFrom
                  ? `Basado en ${copiedFrom}. Completá otro nombre y código, y revisá el costo. El nuevo ingrediente tendrá stock e historial independientes.`
                  : entity === "products" && productTab === "cost"
                    ? "Analizá una venta con sus impuestos, comisiones y gastos asignados."
                    : entity === "items"
                      ? ingredientsOnly
                        ? "Una sola ficha para tus recetas y tu inventario. No necesitás crear otro artículo."
                        : "Definí qué es, cómo lo medís y dónde lo usás."
                      : "Completá los datos del registro. Los campos con * son obligatorios."}
              </DialogDescription>
            </div>
            {entity === "items" && (
              <>
                <div
                  role="tablist"
                  aria-label={
                    ingredientsOnly
                      ? "Ficha del ingrediente"
                      : "Ficha del artículo"
                  }
                  className="mb-4 flex shrink-0 gap-5 overflow-x-auto overflow-y-hidden border-b border-line sm:gap-7"
                  onKeyDown={(event) => {
                    if (
                      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                        event.key,
                      )
                    )
                      return;
                    const tabs = Array.from(
                      event.currentTarget.querySelectorAll<HTMLButtonElement>(
                        '[role="tab"]:not(:disabled)',
                      ),
                    );
                    const current = tabs.indexOf(
                      document.activeElement as HTMLButtonElement,
                    );
                    if (current < 0) return;
                    event.preventDefault();
                    const next =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.length - 1
                          : (current +
                              (event.key === "ArrowRight" ? 1 : -1) +
                              tabs.length) %
                            tabs.length;
                    tabs[next].focus();
                    tabs[next].click();
                  }}
                >
                  {(
                    [
                      [
                        "details",
                        ingredientsOnly
                          ? "Datos del ingrediente"
                          : "Datos del artículo",
                      ],
                      ["suppliers", "Proveedores"],
                      ...(canManagePurchases
                        ? [["purchases", "Reposición y compras"] as const]
                        : []),
                    ] as const
                  ).map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      id={`${formId}-tab-${tab}`}
                      aria-controls={`${formId}-panel-${tab}`}
                      aria-selected={itemTab === tab}
                      tabIndex={itemTab === tab ? 0 : -1}
                      className={formTabClassName}
                      disabled={
                        saving ||
                        suppliersBusy ||
                        (tab !== "details" && !editing)
                      }
                      onClick={() => {
                        setItemTab(tab);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {!editing && (
                  <p className="mb-4 shrink-0 text-xs leading-relaxed text-muted">
                    Guardá el ingrediente y continuá para vincular sus
                    proveedores y presentaciones.
                  </p>
                )}
                {editing && visited.has("suppliers") && (
                  <div
                    role="tabpanel"
                    id={`${formId}-panel-suppliers`}
                    aria-labelledby={`${formId}-tab-suppliers`}
                    hidden={itemTab !== "suppliers"}
                    className={
                      itemTab === "suppliers"
                        ? "flex min-h-0 flex-1 flex-col"
                        : "hidden"
                    }
                  >
                    <ItemSuppliersTab
                      key={editing.id}
                      itemId={editing.id}
                      revision={editing.revision}
                      actorId={actorId}
                      onBusy={setSuppliersBusy}
                    />
                  </div>
                )}
                {editing && canManagePurchases && visited.has("purchases") && (
                  <div
                    role="tabpanel"
                    hidden={itemTab !== "purchases"}
                    id={`${formId}-panel-purchases`}
                    aria-labelledby={`${formId}-tab-purchases`}
                    className="min-h-0 flex-1 overflow-y-auto"
                  >
                    <ItemPurchaseSettings
                      key={editing.id}
                      itemId={editing.id}
                      actorId={actorId}
                      onBusy={setSuppliersBusy}
                      onCancel={() => setItemTab("details")}
                    />
                  </div>
                )}
              </>
            )}
            {entity === "products" && (
              <>
                <div
                  role="tablist"
                  aria-label="Ficha del producto"
                  onKeyDown={(event) => {
                    if (
                      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                        event.key,
                      )
                    )
                      return;
                    const tabs = Array.from(
                      event.currentTarget.querySelectorAll<HTMLButtonElement>(
                        '[role="tab"]:not(:disabled)',
                      ),
                    );
                    const current = tabs.indexOf(
                      document.activeElement as HTMLButtonElement,
                    );
                    if (!tabs.length || current < 0) return;
                    event.preventDefault();
                    const next =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.length - 1
                          : (current +
                              (event.key === "ArrowRight" ? 1 : -1) +
                              tabs.length) %
                            tabs.length;
                    tabs[next].focus();
                    tabs[next].click();
                  }}
                  className="mb-6 flex shrink-0 gap-5 overflow-x-auto overflow-y-hidden border-b border-line sm:gap-7"
                >
                  {(
                    [
                      { id: "product", label: "Producto" },
                      { id: "recipe", label: "Receta" },
                      { id: "cost", label: "Costeo" },
                      { id: "preparation", label: "Preparación" },
                    ] as const
                  )
                    .filter(
                      (tab) =>
                        (draft.kind !== "combo" || tab.id !== "preparation") &&
                        (productSetup?.mode !== "direct" ||
                          tab.id === "product" ||
                          tab.id === "cost"),
                    )
                    .map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        id={`${formId}-tab-${tab.id}`}
                        aria-controls={`${formId}-panel-${tab.id === "cost" || tab.id === "preparation" ? "recipe" : tab.id}`}
                        aria-selected={productTab === tab.id}
                        tabIndex={productTab === tab.id ? 0 : -1}
                        className={formTabClassName}
                        disabled={
                          saving ||
                          uploading ||
                          recipeBusy ||
                          (!productSetup && tab.id !== "product") ||
                          (!editing && tab.id !== "product")
                        }
                        onClick={() => {
                          setProductTab(tab.id);
                        }}
                      >
                        {draft.kind === "combo" && tab.id === "recipe"
                          ? "Componentes"
                          : tab.label}
                      </button>
                    ))}
                </div>
                {!editing && (
                  <p className="mb-5 text-xs text-muted">
                    {draft.kind === "combo"
                      ? "Guardá el combo para elegir los productos incluidos."
                      : "Guardá los datos del producto para agregar su receta y elegir dónde se prepara."}
                  </p>
                )}
                {editing &&
                  (visited.has("cost") ||
                    visited.has("recipe") ||
                    visited.has("preparation")) && (
                    <div
                      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
                      hidden={productTab === "product"}
                      role="tabpanel"
                      id={`${formId}-panel-recipe`}
                      aria-labelledby={`${formId}-tab-${productTab === "cost" ? "cost" : productTab === "preparation" ? "preparation" : "recipe"}`}
                    >
                      <div hidden={productTab !== "cost"}>
                        <ProductProfitability
                          canManagePaymentMethods={canManagePaymentMethods}
                          key={`profitability:${editing.id}`}
                          result={profitability.result}
                          error={profitability.error}
                          onRefresh={profitability.reload}
                          month={profitability.month}
                          onMonthChange={profitability.setMonth}
                        />
                      </div>
                      <ProductCostDetails
                        key={`cost-details:${editing.id}`}
                        active={productTab === "cost"}
                        title={
                          productSetup?.mode === "direct"
                            ? "Origen del costo del producto"
                            : draft.kind === "combo"
                              ? "Costos y disponibilidad de los componentes"
                              : "Ingredientes y variantes"
                        }
                      >
                        {productSetup?.mode === "direct" ? (
                          <ProductDirectCost
                            model={profitability.result?.products.find(
                              (p) => p.productId === editing.id,
                            )}
                            error={profitability.error}
                          />
                        ) : draft.kind === "combo" ? (
                          <ComboTab
                            productId={editing.id}
                            view={productTab === "cost" ? "cost" : "recipe"}
                            onBusy={setRecipeBusy}
                            onSaved={() => setCostRevision((n) => n + 1)}
                            cost={profitability.result?.products.find(
                              (p) => p.productId === editing.id,
                            )}
                          />
                        ) : (
                          <ProductRecipeTab
                            view={
                              productTab === "cost"
                                ? "cost"
                                : productTab === "preparation"
                                  ? "preparation"
                                  : "recipe"
                            }
                            key={`recipe:${editing.id}`}
                            productId={editing.id}
                            actorId={actorId}
                            onBusy={setRecipeBusy}
                            onSaved={() => {
                              setCostRevision((n) => n + 1);
                              setProductSetup(null);
                              setSetupGeneration((n) => n + 1);
                            }}
                            onBack={() => setProductTab("product")}
                          />
                        )}
                      </ProductCostDetails>
                    </div>
                  )}
              </>
            )}
            <form
              id={
                entity === "products"
                  ? `${formId}-panel-product`
                  : entity === "items"
                    ? `${formId}-panel-details`
                    : undefined
              }
              role={
                entity === "products" || entity === "items"
                  ? "tabpanel"
                  : undefined
              }
              aria-labelledby={
                entity === "products"
                  ? `${formId}-tab-product`
                  : entity === "items"
                    ? `${formId}-tab-details`
                    : undefined
              }
              style={
                (entity === "products" && productTab !== "product") ||
                (entity === "items" && itemTab !== "details")
                  ? { display: "none" }
                  : undefined
              }
              onSubmit={submit}
              className={
                entity === "items" || entity === "products"
                  ? "flex min-h-0 flex-1 flex-col"
                  : "space-y-8"
              }
            >
              <div
                className={
                  entity === "items" || entity === "products"
                    ? "catalog-scroll-region min-h-0 space-y-7 overflow-y-auto overscroll-contain px-2 pt-2 pb-6 [scrollbar-gutter:stable]"
                    : "space-y-8"
                }
              >
                {entity === "items" ? (
                  <>
                    <section aria-labelledby={`${formId}-basic`}>
                      <h3
                        id={`${formId}-basic`}
                        className="mb-5 text-sm font-semibold text-brand"
                      >
                        Datos básicos
                      </h3>
                      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                        {basicFields
                          .filter((field) =>
                            ["name", "code", "class"].includes(field.key),
                          )
                          .map((field) =>
                            renderField(
                              field.key === "class"
                                ? { ...field, label: "Tipo", hint: undefined }
                                : field,
                            ),
                          )}
                      </div>
                    </section>
                    <section
                      aria-labelledby={`${formId}-units`}
                      className="border-t border-line pt-6"
                    >
                      <h3
                        id={`${formId}-units`}
                        className="mb-2 text-sm font-semibold text-brand"
                      >
                        Unidad y costo
                      </h3>
                      {priceBranch ? (
                        <div className="mb-5 space-y-2">
                          {editedPrice && "replacementCost" in editedPrice && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-sm">
                              <span className="font-medium">
                                Reposición vigente
                              </span>
                              <ReplacementValue row={editedPrice} />
                            </div>
                          )}
                          <p className="text-sm text-muted">
                            La referencia manual se usa como respaldo. Para
                            modificar la reposición, abrí el importe vigente y
                            revisá el impacto antes de guardar.
                          </p>
                        </div>
                      ) : (
                        <p className="mb-5 text-xs leading-relaxed text-muted">
                          Cargá el costo en la unidad que te resulte cómoda:
                          leche por litro o harina por kilo. Kybo convierte
                          automáticamente a ml o g para el inventario y las
                          recetas.
                        </p>
                      )}
                      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                        {basicFields
                          .filter((field) =>
                            ["baseUnit", "unitCost"].includes(field.key),
                          )
                          .map((field) =>
                            renderField(
                              field.key === "baseUnit"
                                ? {
                                    ...field,
                                    label: "Unidad de carga",
                                    options: entryUnits,
                                  }
                                : {
                                    ...field,
                                    label: `${priceBranch ? "Referencia manual" : "Costo"} por ${costUnitLabels[draft.baseUnit] ?? "unidad de medida"}`,
                                    hint: "En pesos. Usá coma para decimales; dejalo vacío si todavía no lo sabés.",
                                  },
                            ),
                          )}
                      </div>
                    </section>
                    <fieldset className="border-t border-line pt-5">
                      <legend className="pr-3 text-sm font-semibold text-brand">
                        Usos
                      </legend>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {basicFields
                          .filter((field) =>
                            [
                              "purchasable",
                              "recipeUsable",
                              "stockTracked",
                            ].includes(field.key),
                          )
                          .map((field) => (
                            <label
                              key={field.key}
                              className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-4 has-[:checked]:border-blue-300 has-[:checked]:bg-blue-50/50"
                            >
                              <input
                                type="checkbox"
                                className="mt-0.5 size-4 shrink-0 accent-blue-700"
                                checked={draft[field.key] === "true"}
                                onChange={(event) =>
                                  setDraft((current) => ({
                                    ...current,
                                    [field.key]: String(event.target.checked),
                                  }))
                                }
                              />
                              <span>
                                <span className="block text-sm font-medium text-brand">
                                  {field.key === "purchasable"
                                    ? "Lo compro a proveedores"
                                    : field.key === "stockTracked"
                                      ? "Controlar inventario"
                                      : "Lo uso en recetas"}
                                </span>
                                <span className="mt-1 block text-xs leading-relaxed text-muted">
                                  {field.key === "purchasable"
                                    ? "Para recibirlo mediante compras."
                                    : field.key === "stockTracked"
                                      ? "Desactivá para agua de la canilla: no exige existencias ni descuenta stock. Podés cambiarlo mientras no tenga operaciones registradas."
                                      : "Suma costo y consumo como ingrediente o descartable."}
                                </span>
                              </span>
                            </label>
                          ))}
                        {ingredientsOnly && (
                          <p className="self-center text-xs leading-relaxed text-muted">
                            Este ingrediente ya está habilitado para recetas y
                            también aparece en el catálogo de inventario.
                          </p>
                        )}
                      </div>
                    </fieldset>
                  </>
                ) : (
                  <div className="grid gap-x-8 gap-y-7 sm:grid-cols-2">
                    {(entity === "products"
                      ? [
                          ...basicFields.filter(
                            (field) =>
                              field.type !== "textarea" && field.key !== "kind",
                          ),
                          ...basicFields.filter(
                            (field) => field.type === "textarea",
                          ),
                        ]
                      : basicFields
                    ).map(renderField)}
                  </div>
                )}
                {entity === "products" && (
                  <ProductSetupFields
                    key={`${editing?.id ?? "new"}:${setupGeneration}`}
                    productId={editing?.id}
                    initialKind={editing ? String(editing.kind) : undefined}
                    productName={draft.name ?? ""}
                    value={productSetup}
                    onChange={setProductSetup}
                    onKindChange={(kind) =>
                      setDraft((current) => ({ ...current, kind }))
                    }
                    disabled={saving || uploading}
                  />
                )}
                {(entity === "products" || entity === "categories") && (
                  <PhotoEditor
                    category={entity === "categories"}
                    automaticPhotoSrc={
                      String(editing?.automaticPhotoSrc ?? "") || null
                    }
                    automaticImageAssetId={
                      String(editing?.automaticImageAssetId ?? "") || null
                    }
                    value={draft.imageAssetId || null}
                    onChange={(id) =>
                      setDraft((d) => ({ ...d, imageAssetId: id ?? "" }))
                    }
                    onBusy={setUploading}
                    disabled={saving || uploading}
                  />
                )}
                {priceFields.length > 0 && (
                  <fieldset className="rounded-xl border border-line bg-slate-50/60 p-5 sm:p-6">
                    <legend className="px-2 text-sm font-semibold text-brand">
                      Precios e IVA
                    </legend>
                    <div className="mb-6 mt-3 max-w-md">
                      {definition.fields
                        .filter((field) => field.key === "vatRate")
                        .map((field) =>
                          renderField({
                            ...field,
                            hint: "Confirmá la alícuota antes de vender.",
                          }),
                        )}
                    </div>
                    <p className="mb-4 text-xs leading-5 text-muted">
                      Cargá el precio final que paga el cliente. El IVA se
                      desglosa dentro de ese importe en Costeo; no se suma otro
                      porcentaje en caja.
                      {draft.kind === "combo"
                        ? " Los adicionales del combo también son importes finales."
                        : ""}
                    </p>
                    <div className="grid gap-7 pt-3 lg:grid-cols-3">
                      {(["Counter", "PedidosYa", "UberEats"] as const).map(
                        (channel) => (
                          <div
                            key={channel}
                            className="min-w-0 space-y-4 rounded-lg border border-line bg-white p-4"
                          >
                            {priceFields
                              .filter(
                                (field) =>
                                  field.key === `enabled${channel}` ||
                                  (field.key === `price${channel}` &&
                                    (channel === "Counter" ||
                                      draft[`enabled${channel}`] === "true" ||
                                      !!priceIssue(draft[`price${channel}`]))),
                              )
                              .map((field) =>
                                renderField(
                                  field.key === "priceCounter"
                                    ? { ...field, hint: undefined }
                                    : field,
                                ),
                              )}
                            {(channel === "Counter" ||
                              draft[`enabled${channel}`] === "true") &&
                              !priceIssue(draft[`price${channel}`]) &&
                              draft[`price${channel}`]?.trim() && (
                                <ProductPricePreview
                                  price={draft[`price${channel}`] ?? ""}
                                  rate={draft.vatRate ?? ""}
                                  label={
                                    channel === "Counter"
                                      ? "Mostrador"
                                      : channel === "PedidosYa"
                                        ? "PedidosYa"
                                        : "Uber Eats"
                                  }
                                />
                              )}
                          </div>
                        ),
                      )}
                    </div>
                  </fieldset>
                )}
                {referenceWarning && (
                  <p className="rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-800">
                    {referenceWarning}
                  </p>
                )}
                {entity === "customers" && (
                  <p className="rounded-xl bg-blue-50 p-3 text-xs leading-relaxed text-muted">
                    Agregar un cliente no autoriza el envío de promociones.
                  </p>
                )}
                <OperationAlert
                  title="No pudimos guardar la ficha"
                  message={formError}
                  eventKey={formErrorAttempt}
                  tone="error"
                />
              </div>
              <div
                className={`flex shrink-0 flex-wrap justify-end gap-3 border-t border-line bg-white pt-5 ${entity === "items" ? "mt-0" : ""}`}
              >
                <Button
                  type="button"
                  variant="ghost"
                  className="mr-auto text-muted"
                  onClick={closeForm}
                  disabled={saving || uploading}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant={
                    (entity === "products" &&
                      productSetup?.mode !== "direct") ||
                    (entity === "items" && draft.purchasable === "true")
                      ? "outline"
                      : "default"
                  }
                  className={
                    (entity === "products" &&
                      productSetup?.mode !== "direct") ||
                    (entity === "items" && draft.purchasable === "true")
                      ? "border-line bg-white text-brand shadow-none"
                      : undefined
                  }
                  disabled={
                    saving ||
                    uploading ||
                    (entity === "products" && !productSetup)
                  }
                >
                  {saving ? "Guardando…" : "Guardar"}
                </Button>
                {entity === "items" && draft.purchasable === "true" && (
                  <Button
                    type="submit"
                    data-next-tab="suppliers"
                    className="max-w-full whitespace-normal text-center"
                    disabled={saving || uploading}
                  >
                    Guardar y continuar con proveedores
                    <ArrowRight aria-hidden="true" />
                  </Button>
                )}
                {entity === "products" && productSetup?.mode !== "direct" && (
                  <Button
                    type="submit"
                    data-next-tab="recipe"
                    className="max-w-full whitespace-normal text-center"
                    disabled={saving || uploading || !productSetup}
                  >
                    {draft.kind === "combo"
                      ? "Guardar y elegir componentes"
                      : "Guardar y continuar con la receta"}
                    <ArrowRight aria-hidden="true" />
                  </Button>
                )}
              </div>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
