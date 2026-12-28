"use client";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { queryEnum } from "@/lib/query-state";
import { LatestOrderPrinting } from "@/components/printing/order-printing";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import {
  CashStatusGate,
  type CashGateStatus,
} from "@/components/cash/status-gate";
import type { ComboSaleConfiguration } from "./combo-configurator";
import { OrderConfigurationDialog } from "./order-configuration-dialog";
import {
  saveConfiguredLine,
  type OrderConfiguration,
} from "./order-configuration";
import { CustomerPicker } from "./customer-picker";
import { OrderControls, OrderFulfillmentFields } from "./order-controls";
import type { PublicConfiguration } from "@/modules/recipes/configuration";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  Plus,
  RotateCw,
  ArrowLeft,
  Info,
  MessageSquare,
  SlidersHorizontal,
  ShoppingBag,
  Trash2,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OperationAlert } from "@/components/ui/operation-alert";
import { FieldCaption } from "@/components/ui/field-caption";
import { ReplenishmentPanel } from "./replenishment-panel";
import { PosRequestCache } from "./request-cache";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { getJson, money, useOperation } from "@/components/inventory/shared";
import { inputDecimal } from "@/components/recipes/shared";
import { decimal, integer } from "@/modules/inventory/decimal";
import type { Actor } from "@/lib/access";
import {
  type SaleChannel,
  type SaleOrigin,
  type SaleDetail,
  type TableView,
  type SaleLookup,
} from "@/modules/sales/types";
import {
  Cart,
  ProductPicker,
  newCartLine,
  cartTotal,
  appendCartLine,
  type CartLine,
} from "./cart";
import { Control, SalesScope, OperationNotice } from "./shared";
import { SaleConfirmation } from "./sale-confirmation";
import { validSaleResult } from "./sale-result";
import {
  PaymentDialog,
  type CashPaymentSummary,
  type PaymentDraft,
} from "./payment-dialog";
import { SaleDetailDialog } from "./sale-detail-dialog";
import { SaleHistory } from "./history";
import { LocatorPicker } from "@/components/pickup/locator-picker";
import { useLocators } from "@/components/pickup/use-locators";
import { LocatorFleetProvider } from "@/components/pickup/locator-fleet-context";
import {
  locatorSelection,
  nextAvailableLocator,
} from "@/modules/pickup/selection";
import { PickupActions } from "@/components/pickup/locator-manager";
import { WorkplaceActions } from "@/components/workplace/actions";
import { WorkplaceSummary } from "@/components/workplace/summary";
import { QrCode } from "lucide-react";

const workspaceTab = queryEnum(["new", "history"], "new");
function readWorkspaceLocation(query: Pick<URLSearchParams, "get">) {
  return {
    tab: workspaceTab.parse(query.get("selectedTab")),
    account: query.get("account") || undefined,
    table: query.get("table") || undefined,
  };
}

type WorkspaceView = "new" | "history" | "append";
type DraftSnapshot = {
  lines: CartLine[];
  origin: SaleOrigin;
  channel: SaleChannel;
  fulfillment: string;
  tableId: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  externalId: string;
  notes: string;
  locatorNumber: number | null;
  locatorMode: "automatic" | "manual";
  tabletPanel: "products" | "order";
};

export function SalesManager({
  actorId,
  branchId,
  role,
  accountKind = "personal",
  fontClassName = "",
  timeZone = "America/Argentina/Salta",
}: {
  actorId: string;
  branchId: string;
  role: Actor["role"];
  accountKind?: Actor["accountKind"];
  fontClassName?: string;
  timeZone?: string;
}) {
  const { query, updateQuery } = useUrlQuery();
  const {
    account: routeAccount,
    table: routeTable,
    tab: routeTab,
  } = readWorkspaceLocation(query);
  const [seenTab, setSeenTab] = useState(routeTab);
  const [seenTable, setSeenTable] = useState(routeTable);
  const [tabletPanel, setTabletPanel] = useState<"products" | "order">(
    "products",
  );
  const [toolsOpen, setToolsOpen] = useState(false);
  const [view, setView] = useState<"new" | "history" | "detail" | "append">(
    routeAccount ? "detail" : routeTab,
  );
  const [returnView, setReturnView] = useState<WorkspaceView>(routeTab);
  const [seenAccount, setSeenAccount] = useState(routeAccount);
  const workspaceView = view === "detail" ? returnView : view;
  const [appendSale, setAppendSale] = useState<SaleDetail | null>(null);
  // Editing and inspecting this same account share its URL. Only an explicit
  // inspection displays its details over the local append draft.
  const [inspectAppendOwner, setInspectAppendOwner] = useState(false);
  const savedDraft = useRef<{
    view: WorkspaceView;
    draft: DraftSnapshot;
  } | null>(null);
  const [historyOpened, setHistoryOpened] = useState(routeTab === "history");
  const detailRequest = useRef({ revision: 0 });
  const activeDetailId = useRef("");
  const modalOpener = useRef<HTMLElement | null>(null);
  const [detailLoading, setDetailLoading] = useState(!!routeAccount);
  const [detailError, setDetailError] = useState("");
  const [fulfillmentBusy, setFulfillmentBusy] = useState(false);
  const [origin, setOrigin] = useState<SaleOrigin>(
      routeTable ? "table" : "counter",
    ),
    [channel, setChannel] = useState<SaleChannel>("counter"),
    [fulfillment, setFulfillment] = useState(
      routeTable ? "dine_in" : "takeaway",
    ),
    [tableId, setTableId] = useState(routeTable ?? ""),
    [customerId, setCustomerId] = useState(""),
    [customerName, setCustomerName] = useState(""),
    [customerEmail, setCustomerEmail] = useState(""),
    [externalId, setExternalId] = useState(""),
    [notes, setNotes] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]),
    [tables, setTables] = useState<TableView[]>([]),
    [detail, setDetail] = useState<SaleDetail | null>(null),
    [loading, setLoading] = useState(false),
    [refresh, setRefresh] = useState(0),
    [error, setError, errorAttempt] = useErrorFeedback(),
    [notice, setNotice] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false),
    [cancelOpen, setCancelOpen] = useState(false),
    [cancelReason, setCancelReason] = useState(""),
    [refundConfirmed, setRefundConfirmed] = useState(false);
  const [lastSale, setLastSale] = useState<SaleDetail | null>(null);
  const [cashStatus, setCashStatus] = useState<CashGateStatus | null>(null);
  const cashClosed = !!(
    cashStatus?.available &&
    cashStatus.activated &&
    !cashStatus.open
  );
  const receipt = useRef<{
    requestId: string;
    cash?: CashPaymentSummary;
  } | null>(null);
  const [confirmation, setConfirmation] = useState<{
    sale: SaleDetail;
    cash?: CashPaymentSummary;
  } | null>(null);
  const [locatorNumber, setLocatorNumber] = useState<number | null>(null);
  const [locatorMode, setLocatorMode] = useState<"automatic" | "manual">(
    "automatic",
  );
  const { fleet: locatorFleet, error: locatorError } = useLocators(refresh);
  const displayedLocator =
    locatorMode === "automatic"
      ? nextAvailableLocator(locatorFleet)
      : locatorNumber;
  const locatorState = locatorSelection(locatorFleet, locatorNumber);
  const locatorIssue =
    locatorMode === "automatic"
      ? ""
      : locatorError ||
        (!locatorFleet
          ? "Consultando la disponibilidad de localizadores…"
          : !locatorState.valid
            ? locatorNumber === null
              ? "Elegí un localizador para continuar."
              : `El localizador ${locatorNumber} ya está ocupado o no está disponible. Elegí otro.`
            : "");
  const [clearOpen, setClearOpen] = useState(false);
  const [stockHelpOpen, setStockHelpOpen] = useState(false);
  const [orderNoteOpen, setOrderNoteOpen] = useState(false);
  const [orderNoteDraft, setOrderNoteDraft] = useState("");
  const [paymentMethods, setPaymentMethods] = useState<SaleLookup["rows"]>([]);
  const [methodsError, setMethodsError] = useState("");
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [methodsRefresh, setMethodsRefresh] = useState(0);
  const [catalogueRefresh, setCatalogueRefresh] = useState(0);
  const [draftGeneration, setDraftGeneration] = useState(0);
  const cache = useRef(
    new PosRequestCache<PublicConfiguration | ComboSaleConfiguration>(),
  );
  const catalogueRows = useRef(new Map<string, SaleLookup["rows"][number]>());
  const preloads = useRef({ generation: 0 });
  useEffect(() => {
    const state = preloads.current;
    catalogueRows.current.clear();
    state.generation++;
    return () => {
      state.generation++;
    };
  }, [branchId, channel, catalogueRefresh]);
  const configRequest = useRef(false);
  const restoreDraft = useCallback((draft: DraftSnapshot) => {
    setLines(draft.lines);
    setOrigin(draft.origin);
    setChannel(draft.channel);
    setFulfillment(draft.fulfillment);
    setTableId(draft.tableId);
    setCustomerId(draft.customerId);
    setCustomerName(draft.customerName);
    setCustomerEmail(draft.customerEmail);
    setExternalId(draft.externalId);
    setNotes(draft.notes);
    setLocatorNumber(draft.locatorNumber);
    setLocatorMode(draft.locatorMode);
    setTabletPanel(draft.tabletPanel);
    setDraftGeneration((n) => n + 1);
  }, []);
  const loadSaleDetail = useCallback(async (id: string) => {
    const request = ++detailRequest.current.revision;
    activeDetailId.current = id;
    try {
      const sale = await getJson<SaleDetail>(
        `/api/sales/${encodeURIComponent(id)}`,
      );
      if (detailRequest.current.revision !== request) return;
      setDetail(sale);
      setConfirmation((previous) =>
        previous?.sale.id === sale.id && previous.sale.revision < sale.revision
          ? null
          : previous,
      );
    } catch (error) {
      if (detailRequest.current.revision === request)
        setDetailError(
          error instanceof Error
            ? error.message
            : "No pudimos consultar la venta.",
        );
    } finally {
      if (detailRequest.current.revision === request) setDetailLoading(false);
    }
  }, []);
  const success = useCallback(
    (
      result: unknown,
      command: { url: string; payload: Record<string, unknown> },
    ) => {
      const sale = result as SaleDetail;
      // Back/Forward can land before Next publishes the new render. Only
      // transition to the result if the command still owns this destination.
      const latest = readWorkspaceLocation(
        new URLSearchParams(window.location.search),
      );
      const deferredNavigation =
        latest.tab !== seenTab ||
        latest.account !== seenAccount ||
        latest.table !== seenTable;
      const cash =
        receipt.current?.requestId === command.payload.requestId
          ? receipt.current?.cash
          : undefined;
      receipt.current = null;
      const isCollection =
        command.url === "/api/sales" || command.url.endsWith("/payments");
      setConfirmation(isCollection ? { sale, cash } : null);
      if (view === "detail" && activeDetailId.current !== sale.id) {
        setRefresh((n) => n + 1);
        setNotice(`Venta #${sale.number} actualizada.`);
        return;
      }
      if (view === "detail" || view === "append") {
        if (
          view === "append" ||
          (appendSale?.id === sale.id && sale.status === "cancelled")
        ) {
          if (savedDraft.current) {
            restoreDraft(savedDraft.current.draft);
            setReturnView(savedDraft.current.view);
            savedDraft.current = null;
          }
          setAppendSale(null);
        }
        ++detailRequest.current.revision;
        activeDetailId.current = sale.id;
        setDetail(sale);
        setDetailLoading(false);
        setDetailError("");
        setView("detail");
        setLastSale((previous) => (previous?.id === sale.id ? sale : previous));
        setPaymentOpen(false);
        setCancelOpen(false);
        setError("");
        setNotice(isCollection ? "" : `Venta #${sale.number} actualizada.`);
        setRefresh((n) => n + 1);
        if (view === "append" && !deferredNavigation)
          updateQuery({ account: sale.id }, "replace");
        return;
      }
      const nextCustomer =
        view === "new" &&
        sale.origin === "counter" &&
        sale.status !== "cancelled";
      if (!deferredNavigation) {
        updateQuery(
          {
            account: nextCustomer ? null : sale.id,
            selectedTab: null,
            table: null,
          },
          "replace",
        );
        setDetail(nextCustomer ? null : sale);
        activeDetailId.current = nextCustomer ? "" : sale.id;
        setReturnView("new");
        setView(nextCustomer ? "new" : "detail");
      }
      setLastSale(sale);
      if (nextCustomer) setTabletPanel("products");
      setLines([]);
      setNotes("");
      setCustomerId("");
      setCustomerName("");
      setCustomerEmail("");
      setExternalId("");
      setTableId("");
      setOrigin("counter");
      setChannel("counter");
      setFulfillment("takeaway");
      setLocatorNumber(null);
      setLocatorMode("automatic");
      setDraftGeneration((n) => n + 1);
      setPaymentOpen(false);
      setCancelOpen(false);
      setNotice("");
      setError("");
      setRefresh((n) => n + 1);
    },
    [
      view,
      appendSale,
      restoreDraft,
      seenTab,
      seenAccount,
      seenTable,
      setError,
      updateQuery,
    ],
  );
  const operation = useOperation<Record<string, unknown>>(
    actorId,
    "sale",
    success,
    undefined,
    validSaleResult,
  );
  const locked = operation.locked || loading;
  useEffect(() => {
    if (operation.status === 409 && operation.errorCode === "CASH_CLOSED")
      window.dispatchEvent(
        new CustomEvent("kybo:cash-changed", { detail: { branchId } }),
      );
  }, [branchId, operation.status, operation.errorCode]);
  useEffect(() => {
    let live = true;
    getJson<SaleLookup>("/api/sales/lookup?kind=payment-methods")
      .then((data) => {
        if (live) {
          setPaymentMethods(data.rows);
          setMethodsError(
            data.total > data.rows.length
              ? "Se muestran los primeros 30 medios de pago."
              : "",
          );
        }
      })
      .catch((e) => {
        if (live) setMethodsError((e as Error).message);
      })
      .finally(() => {
        if (live) setMethodsLoading(false);
      });
    return () => {
      live = false;
    };
  }, [branchId, methodsRefresh]);
  useEffect(() => {
    if (origin !== "table" && fulfillment !== "dine_in") return;
    let live = true;
    getJson<TableView[]>("/api/sales/tables")
      .then((r) => {
        if (live) setTables(r);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [origin, fulfillment, refresh, setError]);
  const openDetailAccount = view === "detail" ? seenAccount : undefined;
  const loadQueriedDetail = useEffectEvent((id: string) => {
    if (detail?.id !== id) return loadSaleDetail(id);
  });
  useEffect(() => {
    if (!openDetailAccount) {
      activeDetailId.current = "";
      return;
    }
    let live = true;
    const requests = detailRequest.current;
    void Promise.resolve().then(() => {
      if (live) return loadQueriedDetail(openDetailAccount);
    });
    return () => {
      live = false;
      ++requests.revision;
    };
  }, [openDetailAccount]);
  // The URL can change while an operation is being reconciled. Keep its
  // mounted workflow until it settles, then apply the latest navigation.
  if (!locked && !fulfillmentBusy && !paymentOpen && !cancelOpen) {
    const resumeAppend =
      appendSale &&
      (!routeAccount ||
        (routeAccount === appendSale.id && !inspectAppendOwner));
    const destination = resumeAppend
      ? "append"
      : routeAccount
        ? "detail"
        : routeTab;
    const appendViewChanged = !!appendSale && view !== destination;
    if (
      seenTab !== routeTab ||
      seenAccount !== routeAccount ||
      appendViewChanged
    ) {
      setSeenTab(routeTab);
      setReturnView(
        appendSale && destination === "detail" ? "append" : routeTab,
      );
      setView(destination);
      if (routeTab === "history") setHistoryOpened(true);
      if (seenAccount !== routeAccount || appendViewChanged) {
        setSeenAccount(routeAccount);
        const needsDetail =
          destination === "detail" &&
          (view === "append" || detail?.id !== routeAccount);
        if (destination !== "detail" || needsDetail) setDetail(null);
        setDetailLoading(needsDetail);
        setDetailError("");
      }
    }
    if (!appendSale && !lines.length && seenTable !== routeTable) {
      setSeenTable(routeTable);
      // A counter seat can share the ID of the requested table account.
      // When a local origin change clears both IDs, keep that chosen origin.
      if (routeTable || tableId) {
        setTableId(routeTable ?? "");
        setOrigin(routeTable ? "table" : "counter");
        setChannel("counter");
        setFulfillment(routeTable ? "dine_in" : "takeaway");
      }
    }
  }
  const total = cartTotal(lines),
    selectedTable = tables.find((t) => t.id === tableId),
    isAppend = workspaceView === "append";
  const customerIssue =
    !isAppend &&
    !customerId &&
    customerName.trim() &&
    customerEmail.trim() &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())
      ? "Revisá el email del cliente o dejalo vacío."
      : "";
  let valid =
    !!lines.length && total !== null && !locatorIssue && !customerIssue;
  for (const line of lines) {
    try {
      if (
        decimal(line.price, 2) !== line.expectedPrice &&
        !line.priceReason.trim()
      )
        valid = false;
    } catch {
      valid = false;
    }
  }
  if (
    !isAppend &&
    ((origin === "table" && (!selectedTable || selectedTable.saleId)) ||
      (origin === "delivery" && !externalId.trim()))
  )
    valid = false;
  if (!isAppend && tableId && !selectedTable) valid = false;
  function newSale() {
    updateQuery({ selectedTab: null, account: null });
    setView("new");
    setReturnView("new");
    setConfirmation(null);
    setError("");
    setNotice("");
    operation.clearError();
  }
  function selectTable(id: string) {
    setTableId(id);
    if (origin === "table") updateQuery({ table: id || null });
  }
  function changeOrigin(next: SaleOrigin) {
    setConfirmation(null);
    setOrigin(next);
    setChannel(next === "delivery" ? "pedidosya" : "counter");
    setFulfillment(
      next === "table"
        ? "dine_in"
        : next === "delivery"
          ? "delivery"
          : "takeaway",
    );
    selectTable("");
    setNotice("");
  }
  const [configuring, setConfiguring] = useState<OrderConfiguration | null>(
    null,
  );
  const loadConfiguration = useCallback(
    (row: SaleLookup["rows"][number]) => {
      const combo = row.kind === "combo";
      const key = `${branchId}:${channel}:${catalogueRefresh}:${row.id}:${row.pricingRevision ?? ""}:${row.fulfillmentVersionId ?? ""}:${row.price ?? ""}:${combo}`;
      return cache.current.get(key, () =>
        getJson<PublicConfiguration | ComboSaleConfiguration>(
          `/api/sales/products/${row.id}/${combo ? "combo" : "configuration"}?channel=${channel}`,
        ),
      );
    },
    [branchId, channel, catalogueRefresh],
  );
  const warmConfigurations = useCallback(
    (rows: SaleLookup["rows"][number][]) => {
      catalogueRows.current = new Map(rows.map((row) => [row.id, row]));
      const generation = ++preloads.current.generation;
      // Prepare the whole menu with only two requests in flight. A scope change
      // stops the old queue; touching an in-flight product shares its request.
      const queue = rows.filter(
        (row) =>
          !row.temporarilySoldOut &&
          !row.vatPending &&
          row.configured !== false,
      );
      let index = 0;
      const worker = async () => {
        while (
          index < queue.length &&
          generation === preloads.current.generation
        ) {
          const row = queue[index++];
          try {
            await loadConfiguration(row);
          } catch {
            /* A touch retries failed preloads. */
          }
        }
      };
      void worker();
      void worker();
    },
    [loadConfiguration],
  );
  async function configure(row: SaleLookup["rows"][number], index?: number) {
    if (
      locked ||
      configRequest.current ||
      row.temporarilySoldOut ||
      row.vatPending ||
      row.configured === false
    )
      return;
    configRequest.current = true;
    setConfirmation(null);
    setLoading(true);
    setError("");
    try {
      // Cart edit events carry only id/name. Use the catalogue's base price and
      // fulfillment version so editing shares the same scoped cache as adding.
      const source = catalogueRows.current.get(row.id) ?? {
        ...row,
        kind:
          index !== undefined && lines[index]?.expectedComboVersionId
            ? "combo"
            : row.kind,
      };
      const config = await loadConfiguration(source);
      if ("definition" in config) {
        setConfiguring({ row, config, index });
        return;
      }
      if (config.model === "configurable" && config.groups.length)
        setConfiguring({ row, config, index });
      else if (index === undefined) {
        if (config.basePrice === null)
          throw new Error(
            "Este producto no tiene precio para el canal seleccionado.",
          );
        const item = {
          ...newCartLine({
            ...row,
            price: config.basePrice,
            fulfillmentVersionId: config.fulfillmentVersionId,
            pricingRevision: config.pricingRevision,
          }),
          ...(config.model === "configurable"
            ? {
                expectedRecipeVersionId: config.recipeVersionId ?? undefined,
                modifiers: [],
              }
            : {}),
        };
        setLines((current) => appendCartLine(current, item));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      configRequest.current = false;
      setLoading(false);
    }
  }
  function submitPayment(
    url: string,
    payload: Record<string, unknown>,
    cash?: CashPaymentSummary,
  ) {
    const requestId = crypto.randomUUID();
    if (operation.submit(url, { ...payload, requestId }))
      receipt.current = { requestId, cash };
  }
  function submit(
    payments: PaymentDraft[] = [],
    cash?: CashPaymentSummary,
    stockConfirmation?: string,
  ) {
    if (locked || !valid) return;
    const linePayload = lines.map(
      ({
        productId,
        quantity,
        price,
        expectedPrice,
        priceReason,
        notes,
        expectedRecipeVersionId,
        expectedPricingRevision,
        expectedFulfillmentVersionId,
        modifiers,
        expectedComboVersionId,
        comboChoices,
      }) => ({
        expectedComboVersionId,
        comboChoices,
        expectedRecipeVersionId,
        expectedPricingRevision,
        expectedFulfillmentVersionId,
        modifiers,
        productId,
        quantity,
        price,
        expectedPrice,
        priceReason,
        notes,
      }),
    );
    if (isAppend && appendSale) {
      operation.submit(`/api/sales/${appendSale.id}/orders`, {
        requestId: crypto.randomUUID(),
        stockConfirmation,
        revision: appendSale.revision,
        lines: linePayload,
        notes,
        locatorMode,
        locatorNumber: locatorMode === "manual" ? locatorNumber : undefined,
      });
      return;
    }
    submitPayment(
      "/api/sales",
      {
        stockConfirmation,
        origin,
        channel,
        fulfillment,
        tableId: tableId || undefined,
        customerId: customerId || undefined,
        newCustomer:
          !customerId && customerName.trim()
            ? {
                name: customerName.trim(),
                email: customerEmail.trim() || undefined,
              }
            : undefined,
        externalId: origin === "delivery" ? externalId.trim() : undefined,
        notes,
        lines: linePayload,
        payments,
        locatorMode,
        locatorNumber: locatorMode === "manual" ? locatorNumber : undefined,
      },
      cash,
    );
  }
  function selectSale(id: string) {
    if (operation.locked || fulfillmentBusy) return;
    if (view !== "detail") {
      modalOpener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    setError("");
    setNotice("");
    if (appendSale) setInspectAppendOwner(id === appendSale.id);
    updateQuery({ account: id });
  }
  function closeSaleDetail() {
    if (operation.locked || fulfillmentBusy) return;
    setInspectAppendOwner(false);
    updateQuery({ account: appendSale?.id ?? null });
  }
  async function refreshLocatorDetail() {
    setRefresh((n) => n + 1);
    if (view === "detail" && activeDetailId.current) {
      setDetailError("");
      await loadSaleDetail(activeDetailId.current);
    }
  }
  async function refreshPrices() {
    cache.current.clear();
    setCatalogueRefresh((n) => n + 1);
    setMethodsRefresh((n) => n + 1);
    setLoading(true);
    setError("");
    try {
      const updated = await Promise.all(
        lines.map(async (line) => {
          if (line.expectedComboVersionId)
            throw new Error(
              `Revisá las opciones de ${line.name} con Editar opciones.`,
            );
          const config = await getJson<PublicConfiguration>(
            `/api/sales/products/${line.productId}/configuration?channel=${channel}`,
          );
          if (config.groups.length)
            throw new Error(
              `Revisá las opciones de ${line.name} con Editar opciones.`,
            );
          const result = await getJson<SaleLookup>(
              `/api/sales/lookup?kind=products&channel=${channel}&q=${line.productId}`,
            ),
            row = result.rows.find((r) => r.id === line.productId);
          if (!row)
            throw new Error(
              `El producto ${line.name} ya no está disponible. Quitalo del pedido.`,
            );
          let defaultPrice = false;
          try {
            defaultPrice = decimal(line.price, 2) === line.expectedPrice;
          } catch {}
          return {
            ...line,
            expectedFulfillmentVersionId:
              config.fulfillmentVersionId ?? undefined,
            expectedRecipeVersionId:
              config.model === "configurable"
                ? config.recipeVersionId
                : undefined,
            modifiers: config.model === "configurable" ? [] : undefined,
            configurable: false,
            name: row.name,
            expectedPricingRevision: row.pricingRevision,
            expectedPrice: row.price ?? null,
            price: defaultPrice
              ? row.price === null || row.price === undefined
                ? ""
                : inputDecimal(row.price)
              : line.price,
          };
        }),
      );
      setLines(updated);
      setRefresh((n) => n + 1);
      operation.clearError();
      setNotice("Precios actualizados. Revisá el total antes de confirmar.");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No pudimos actualizar los precios.",
      );
    } finally {
      setLoading(false);
    }
  }
  const showCart = workspaceView === "new" || workspaceView === "append";
  const quantities: Record<string, number> = {};
  for (const line of lines)
    quantities[line.productId] =
      (quantities[line.productId] ?? 0) + line.quantity;
  const surfaceClassName = `pos-surface ${fontClassName}`;
  const orderActions = (
    <>
      <LocatorPicker
        compact
        surfaceClassName={surfaceClassName}
        value={displayedLocator}
        automatic={locatorMode === "automatic"}
        onAutomatic={() => setLocatorMode("automatic")}
        onChange={(number) => {
          setLocatorNumber(number);
          setLocatorMode(number === null ? "automatic" : "manual");
        }}
        disabled={locked}
        fleet={locatorFleet}
        issue={locatorIssue}
      />
      {!isAppend && (
        <CustomerPicker
          compact
          key={draftGeneration}
          id={customerId}
          name={customerName}
          email={customerEmail}
          issue={customerIssue}
          disabled={locked}
          onChange={(id, name, email) => {
            setCustomerId(id);
            setCustomerName(name);
            setCustomerEmail(email);
          }}
        />
      )}
    </>
  );
  const workspace = (
    <div
      data-pos
      data-pos-active-panel={showCart ? tabletPanel : undefined}
      className={`${surfaceClassName} flex h-full min-h-0 flex-col gap-2 [&>div:not([data-pos-workspace])]:shrink-0`}
    >
      <CashStatusGate
        key={branchId}
        branchId={branchId}
        actorId={actorId}
        onStatusChange={setCashStatus}
      />
      <OrderConfigurationDialog
        configuration={configuring}
        line={
          configuring?.index === undefined
            ? undefined
            : lines[configuring.index]
        }
        channel={channel}
        fontClassName={fontClassName}
        onClose={() => setConfiguring(null)}
        onConfirm={(configuration) => {
          if (!configuring) return;
          setLines((current) =>
            saveConfiguredLine(current, configuring, configuration),
          );
          setConfiguring(null);
        }}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line">
        <div>
          <h1
            data-pos-title
            tabIndex={-1}
            className="text-xl font-extrabold tracking-tight text-brand"
          >
            Punto de venta
          </h1>
        </div>
        <div className="order-3 flex w-full min-w-0 items-center gap-1 overflow-x-auto sm:order-none sm:w-auto sm:flex-1">
          <button
            disabled={locked || view === "append"}
            aria-pressed={showCart}
            onClick={() => {
              if (view !== "new" || confirmation) newSale();
            }}
            className={`min-h-12 border-b-2 px-3 text-sm font-bold ${showCart ? "border-blue text-blue" : "border-transparent text-muted"}`}
          >
            Nueva venta
          </button>
          <button
            disabled={locked || view === "append"}
            aria-pressed={view === "history"}
            onClick={() => {
              setHistoryOpened(true);
              updateQuery({ selectedTab: "history", account: null });
              setNotice("");
            }}
            className={`min-h-12 border-b-2 px-3 text-sm font-bold ${view === "history" ? "border-blue text-blue" : "border-transparent text-muted"}`}
          >
            Historial
          </button>
          {lastSale && (
            <Button
              className="min-h-12"
              variant="ghost"
              disabled={locked || view === "append"}
              onClick={() => void selectSale(lastSale.id)}
            >
              Última venta #{lastSale.number}
            </Button>
          )}
        </div>
        <Button
          variant="outline"
          className="ml-auto min-h-12"
          aria-expanded={toolsOpen}
          aria-controls="pos-tools"
          onClick={() => setToolsOpen((open) => !open)}
        >
          <SlidersHorizontal size={18} />
          Herramientas
        </Button>
        <div
          id="pos-tools"
          className={`${toolsOpen ? "flex" : "hidden"} order-4 w-full flex-wrap gap-2 rounded-xl border border-line bg-white p-3`}
        >
          <PickupActions
            key={branchId}
            actorId={actorId}
            onChanged={() => void refreshLocatorDetail()}
            onOpenSale={(id) => void selectSale(id)}
          />
          {accountKind === "store" && (
            <>
              <WorkplaceActions branchId={branchId} />
              <Button type="button" variant="outline" asChild>
                <a
                  href="/staff/attendance/qr"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <QrCode size={17} />
                  Mostrar QR de asistencia
                </a>
              </Button>
            </>
          )}
          {accountKind !== "store" && (
            <ReplenishmentPanel
              actorId={actorId}
              role={role}
              refresh={refresh}
            />
          )}
          <Button
            variant="ghost"
            className="min-h-12"
            disabled={locked}
            onClick={refreshPrices}
          >
            <RotateCw size={17} />
            Actualizar carta
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-12 text-muted"
            onClick={() => setStockHelpOpen(true)}
          >
            <Info size={16} />
            Ayuda de stock
          </Button>
          {!showCart && (
            <Button onClick={newSale} disabled={locked}>
              <Plus size={17} />
              {lines.length ? "Continuar pedido" : "Nueva venta"}
            </Button>
          )}
        </div>
      </div>
      {accountKind === "store" && (
        <WorkplaceSummary key={branchId} branchId={branchId} />
      )}
      {confirmation &&
        confirmation.sale.id === lastSale?.id &&
        view === "new" &&
        !lines.length && (
          <SaleConfirmation
            {...confirmation}
            onNewSale={() => {
              setConfirmation(null);
              setTabletPanel("products");
              document.querySelector<HTMLElement>("[data-pos-title]")?.focus();
            }}
          />
        )}
      {lastSale && view === "new" && (
        <LatestOrderPrinting
          key={`${actorId}:${branchId}:${lastSale.id}`}
          actorId={actorId}
          branchId={branchId}
          saleId={lastSale.id}
          onOpen={() => void selectSale(lastSale.id)}
        />
      )}
      {view !== "detail" && !paymentOpen && !cancelOpen && (
        <OperationNotice
          onConfirmStock={
            operation.stockConfirmation &&
            (isAppend ||
              origin !== "counter" ||
              (total && integer(total) === 0n))
              ? () => submit([], undefined, operation.stockConfirmation)
              : undefined
          }
          stockDisabled={locked || !valid}
          eventKey={operation.errorAttempt}
          error={operation.error}
          uncertain={operation.uncertain}
          busy={operation.busy}
          retry={operation.retry}
          canDiscard={operation.canDiscard}
          onDiscard={operation.discardRejected}
        />
      )}
      {error && (
        <OperationAlert
          eventKey={errorAttempt}
          tone="error"
          title="No pudimos completar la operación"
          message={error}
        />
      )}
      <OperationAlert
        title="Punto de venta"
        message={notice}
        viewportClassName="bottom-[200px] sm:bottom-[200px]"
      />
      {loading && showCart && (
        <p role="status" className="text-sm text-muted">
          Preparando selección…
        </p>
      )}
      <div hidden={!showCart} className={showCart ? "contents" : "hidden"}>
        <div className="@container shrink-0">
          {isAppend && appendSale ? (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-blue-100 bg-blue-50 p-3">
              <div>
                <p className="text-sm font-bold text-brand">
                  Nuevo pedido · {appendSale.tableName}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Venta #{appendSale.number} · saldo actual{" "}
                  {money(appendSale.balanceDue)}
                </p>
              </div>
              <Button
                disabled={locked}
                variant="ghost"
                onClick={() => {
                  if (savedDraft.current) {
                    restoreDraft(savedDraft.current.draft);
                    setReturnView(savedDraft.current.view);
                    savedDraft.current = null;
                  }
                  setDetail(appendSale);
                  setDetailLoading(false);
                  setDetailError("");
                  activeDetailId.current = appendSale.id;
                  setAppendSale(null);
                  updateQuery({ account: appendSale.id }, "replace");
                  setView("detail");
                }}
              >
                <ArrowLeft size={15} />
                Volver a la cuenta
              </Button>
              <fieldset className="w-full min-w-0 border-t border-blue-100 pt-3">
                <legend className="px-1 text-xs font-semibold text-muted">
                  Acciones
                </legend>
                <div className="mt-1 max-w-sm">{orderActions}</div>
              </fieldset>
            </div>
          ) : (
            <OrderControls
              origin={origin}
              fulfillment={fulfillment}
              locked={locked}
              originLocked={lines.length > 0}
              onOriginChange={changeOrigin}
              onFulfillmentChange={(value) => {
                setFulfillment(value);
                selectTable("");
              }}
              actions={orderActions}
              details={
                <OrderFulfillmentFields
                  origin={origin}
                  fulfillment={fulfillment}
                  channel={channel}
                  externalId={externalId}
                  tableId={tableId}
                  tables={tables}
                  selectedTable={selectedTable}
                  locked={locked}
                  originLocked={lines.length > 0}
                  onChannelChange={setChannel}
                  onExternalIdChange={setExternalId}
                  onTableChange={selectTable}
                  onOpenAccount={(saleId) => void selectSale(saleId)}
                />
              }
            />
          )}
        </div>
        <div
          data-pos-workspace
          className="grid min-h-0 gap-3 flex-1 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_440px] 2xl:grid-cols-[minmax(0,1fr)_480px]"
        >
          <div
            data-pos-catalogue
            className={`${tabletPanel === "products" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-3 lg:flex`}
          >
            <ProductPicker
              key={channel}
              channel={channel}
              locked={locked || lines.length >= 50}
              onAdd={configure}
              refresh={catalogueRefresh}
              onCatalogueLoaded={warmConfigurations}
              quantities={quantities}
              resetToken={draftGeneration}
            />
          </div>
          <div
            data-pos-order
            className={`${tabletPanel === "order" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-2 lg:flex`}
          >
            <Cart
              key={`${branchId}:${channel}:${draftGeneration}`}
              onEdit={(index) =>
                configure(
                  { id: lines[index].productId, name: lines[index].name },
                  index,
                )
              }
              lines={lines}
              onChange={setLines}
              locked={locked}
              allowPrice={role !== "staff" || channel !== "counter"}
              total={total}
              fontClassName={fontClassName}
              tools={
                <div className="pos-order-tools">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="pos-order-note"
                    disabled={locked}
                    onClick={() => {
                      setOrderNoteDraft(notes);
                      setOrderNoteOpen(true);
                    }}
                  >
                    <MessageSquare size={16} />
                    <span className="truncate">
                      {notes ? `Nota: ${notes}` : "Agregar nota al pedido"}
                    </span>
                  </Button>
                  {lines.length > 0 && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label="Actualizar precios"
                        disabled={locked}
                        onClick={refreshPrices}
                      >
                        <RotateCw size={14} />
                        Precios
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label="Vaciar pedido"
                        disabled={locked}
                        onClick={() => setClearOpen(true)}
                      >
                        <Trash2 size={14} />
                        Vaciar
                      </Button>
                    </>
                  )}
                </div>
              }
            >
              {isAppend ? (
                <Button
                  className="min-h-14 w-full text-base"
                  disabled={locked || !valid}
                  onClick={() => submit()}
                >
                  Guardar pedido
                </Button>
              ) : origin === "table" ? (
                <Button
                  className="min-h-14 w-full text-base"
                  disabled={locked || !valid}
                  onClick={() => submit()}
                >
                  Abrir cuenta
                </Button>
              ) : (
                <>
                  <Button
                    className="min-h-14 w-full text-base"
                    disabled={locked || !valid}
                    onClick={() => {
                      if (total && integer(total) === 0n) submit();
                      else {
                        operation.clearError();
                        setPaymentOpen(true);
                      }
                    }}
                  >
                    {lines.length > 0 && total === "0.00"
                      ? "Registrar sin cargo"
                      : "Continuar al cobro"}
                  </Button>
                  {origin === "delivery" && (
                    <Button
                      data-pos-order-pending
                      className="w-full"
                      variant="outline"
                      disabled={locked || !valid}
                      onClick={() => submit()}
                    >
                      Registrar pendiente de cobro
                    </Button>
                  )}
                </>
              )}
              <Button
                type="button"
                variant="outline"
                className="w-full lg:hidden"
                onClick={() => setTabletPanel("products")}
              >
                <ArrowLeft size={18} />
                Seguir agregando
              </Button>
            </Cart>
          </div>
        </div>
        {tabletPanel === "products" && (
          <div className="sticky bottom-0 z-10 bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
            <Button
              data-pos-order-summary
              className="min-h-16 w-full justify-between gap-4 rounded-xl px-5 text-base shadow-lg"
              onClick={() => setTabletPanel("order")}
            >
              <span className="flex items-center gap-3">
                <ShoppingBag size={22} />
                <span>
                  Ver pedido ·{" "}
                  {lines.reduce((sum, line) => sum + line.quantity, 0)} unid.
                </span>
              </span>
              <span
                className="flex items-center gap-3"
                aria-live="polite"
                aria-atomic="true"
              >
                {total === null ? "Revisar total" : money(total)}
                <ArrowRight size={20} />
              </span>
            </Button>
          </div>
        )}
      </div>
      <Dialog open={stockHelpOpen} onOpenChange={setStockHelpOpen}>
        <DialogContent showCloseButton={false} className={surfaceClassName}>
          <DialogHeader>
            <DialogTitle>Stock y preparación</DialogTitle>
            <DialogDescription>
              Cómo se reserva y descuenta el stock de los pedidos.
            </DialogDescription>
          </DialogHeader>
          <SalesScope />
          <Button
            type="button"
            className="min-h-12"
            onClick={() => setStockHelpOpen(false)}
          >
            Entendido
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog
        open={orderNoteOpen}
        onOpenChange={(open) => {
          if (!locked) setOrderNoteOpen(open);
        }}
      >
        <DialogContent showCloseButton={false} className={surfaceClassName}>
          <DialogHeader>
            <DialogTitle>Observaciones del pedido</DialogTitle>
            <DialogDescription>
              Agregá indicaciones para todo el pedido.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!locked) {
                setNotes(orderNoteDraft);
                setOrderNoteOpen(false);
              }
            }}
          >
            <Control label="Observaciones del pedido" optional>
              <Input
                autoFocus
                className="min-h-12"
                value={orderNoteDraft}
                disabled={locked}
                maxLength={500}
                placeholder="Aclaraciones para el pedido"
                onChange={(event) => setOrderNoteDraft(event.target.value)}
              />
            </Control>
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="outline"
                className="min-h-12"
                disabled={locked}
                onClick={() => setOrderNoteOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" className="min-h-12" disabled={locked}>
                Guardar nota
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={clearOpen} onOpenChange={setClearOpen}>
        <DialogContent showCloseButton={false} className={surfaceClassName}>
          <DialogHeader>
            <DialogTitle>¿Vaciar el pedido?</DialogTitle>
            <DialogDescription>
              Se quitarán los productos del pedido actual.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-3">
            <Button
              className="min-h-12"
              variant="outline"
              onClick={() => setClearOpen(false)}
            >
              Conservar pedido
            </Button>
            <Button
              className="min-h-12"
              disabled={locked}
              onClick={() => {
                setLines([]);
                setLocatorNumber(null);
                setLocatorMode("automatic");
                setDraftGeneration((n) => n + 1);
                setNotes("");
                operation.clearError();
                setClearOpen(false);
              }}
            >
              Vaciar pedido
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {(historyOpened || workspaceView === "history") && (
        <div hidden={workspaceView !== "history"}>
          <SaleHistory
            timeZone={timeZone}
            refresh={refresh}
            locked={locked}
            onSelect={(sale) => void selectSale(sale.id)}
          />
        </div>
      )}
      {view === "detail" && (
        <SaleDetailDialog
          surfaceClassName={surfaceClassName}
          actorId={actorId}
          sale={detail}
          loading={detailLoading}
          error={detailError}
          canCancel={role !== "staff"}
          canAdd={!appendSale}
          locked={operation.locked || fulfillmentBusy}
          onBusy={setFulfillmentBusy}
          onChanged={() => void refreshLocatorDetail()}
          onOpenSale={(id) => void selectSale(id)}
          onClose={closeSaleDetail}
          onRetry={() => {
            setDetailLoading(true);
            setDetailError("");
            void loadSaleDetail(activeDetailId.current);
          }}
          restoreFocus={() => {
            if (modalOpener.current?.isConnected)
              modalOpener.current.focus({ preventScroll: true });
            else
              document
                .querySelector<HTMLElement>("[data-pos-title]")
                ?.focus({ preventScroll: true });
          }}
          feedback={
            !paymentOpen && !cancelOpen ? (
              <>
                {confirmation && confirmation.sale.id === detail?.id && (
                  <SaleConfirmation {...confirmation} />
                )}
                <OperationNotice
                  eventKey={operation.errorAttempt}
                  error={operation.error}
                  uncertain={operation.uncertain}
                  busy={operation.busy}
                  retry={operation.retry}
                  canDiscard={operation.canDiscard}
                  onDiscard={operation.discardRejected}
                />
              </>
            ) : null
          }
          onPay={() => {
            operation.clearError();
            setPaymentOpen(true);
          }}
          onAdd={() => {
            if (!detail || appendSale) return;
            savedDraft.current = {
              view: returnView,
              draft: {
                lines,
                origin,
                channel,
                fulfillment,
                tableId,
                customerId,
                customerName,
                customerEmail,
                externalId,
                notes,
                locatorNumber,
                locatorMode,
                tabletPanel,
              },
            };
            setInspectAppendOwner(false);
            setAppendSale(detail);
            setView("append");
            setTabletPanel("products");
            setLocatorNumber(null);
            setLocatorMode("automatic");
            setChannel("counter");
            setLines([]);
            setDraftGeneration((n) => n + 1);
            setNotes("");
            setNotice("");
          }}
          onCancel={() => {
            operation.clearError();
            setCancelReason("");
            setRefundConfirmed(false);
            setCancelOpen(true);
          }}
        />
      )}
      {paymentOpen && (
        <PaymentDialog
          fontClassName={fontClassName}
          eventKey={operation.errorAttempt}
          methods={paymentMethods}
          methodsError={methodsError}
          methodsLoading={methodsLoading}
          canManageMethods={role === "admin"}
          onRefreshMethods={() => {
            setMethodsLoading(true);
            setMethodsError("");
            setMethodsRefresh((n) => n + 1);
          }}
          amount={view === "detail" ? detail!.balanceDue : total!}
          delivery={
            view === "detail"
              ? detail!.origin === "delivery"
              : origin === "delivery"
          }
          exact={view !== "detail" && origin === "counter"}
          locked={operation.locked}
          cashClosed={cashClosed}
          checkoutIssue={view === "detail" ? "" : locatorIssue || customerIssue}
          busy={operation.busy}
          error={operation.error}
          uncertain={operation.uncertain}
          onRetry={operation.retry}
          canDiscard={operation.canDiscard}
          onDiscard={operation.discardRejected}
          stockConfirmation={
            view === "detail" ? undefined : operation.stockConfirmation
          }
          onClose={() => {
            if (operation.stockConfirmation) operation.clearError();
            setPaymentOpen(false);
          }}
          onConfirm={(payments, cash, stockConfirmation) => {
            if (view === "detail" && detail)
              submitPayment(
                `/api/sales/${detail.id}/payments`,
                {
                  revision: detail.revision,
                  payments,
                },
                cash,
              );
            else submit(payments, cash, stockConfirmation);
          }}
        />
      )}
      {cancelOpen && detail && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !operation.locked) setCancelOpen(false);
          }}
        >
          <DialogContent
            showCloseButton={!operation.locked}
            className={surfaceClassName}
          >
            <DialogHeader>
              <DialogTitle>Anular venta #{detail.number}</DialogTitle>
              <DialogDescription>
                Se conserva la venta y su historial. Esta acción no envía
                devoluciones a un banco ni a una plataforma.
              </DialogDescription>
            </DialogHeader>
            <OperationNotice
              eventKey={operation.errorAttempt}
              error={operation.error}
              uncertain={operation.uncertain}
              busy={operation.busy}
              retry={operation.retry}
              canDiscard={operation.canDiscard}
              onDiscard={operation.discardRejected}
            />
            <Control label="Motivo de anulación" required>
              <Input
                required
                value={cancelReason}
                disabled={operation.locked}
                maxLength={500}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </Control>
            {integer(detail.paidAmount) > 0n && (
              <label className="flex items-start gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
                <input
                  className="mt-1 size-4"
                  type="checkbox"
                  disabled={operation.locked}
                  checked={refundConfirmed}
                  required
                  onChange={(e) => setRefundConfirmed(e.target.checked)}
                />
                <span>
                  <FieldCaption required>
                    Confirmo que ya se devolvieron {money(detail.paidAmount)}{" "}
                    por los medios originales o que la plataforma confirmó su
                    devolución.
                  </FieldCaption>
                </span>
              </label>
            )}
            <Button
              disabled={
                operation.locked ||
                !cancelReason.trim() ||
                (integer(detail.paidAmount) > 0n && !refundConfirmed)
              }
              onClick={() =>
                operation.submit(`/api/sales/${detail.id}/cancel`, {
                  requestId: crypto.randomUUID(),
                  revision: detail.revision,
                  reason: cancelReason,
                  refundConfirmed,
                })
              }
            >
              Confirmar anulación
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
  return (
    <LocatorFleetProvider value={{ fleet: locatorFleet, error: locatorError }}>
      {workspace}
    </LocatorFleetProvider>
  );
}
