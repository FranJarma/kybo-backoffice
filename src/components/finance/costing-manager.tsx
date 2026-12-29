"use client";

import Link from "next/link";
import { useState, useMemo, useRef, useEffect } from "react";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { ArrowLeft, FileUp, ReceiptText, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { CostField } from "./costing-fields";
import { CostOrders, LocalInputs } from "./costing-orders";
import { IngredientHistory } from "./ingredient-history";
import { ReplacementReview } from "./replacement-review";
import type { PriceReview } from "@/modules/pricing/replacement-impact";
import { InvoiceDesk } from "./invoice-desk";
import { CostRecipes } from "./costing-recipes";
import { ConsumptionControl } from "./consumption-control";
import { OrderFrequency } from "./costing-frequency";
import { quoteShipments, type CostSettings } from "@/modules/pricing/shipments";
import type { CostSnapshot } from "@/modules/pricing/recipe-analysis";

const views = [
  ["profitability", "Rentabilidad"],
  ["recipes", "Productos y precios"],
  ["weekly", "Plan de compras"],
  ["consumption", "Control de consumo"],
];
const ingredientViews = [
  ["local", "Costos locales"],
  ["imports", "Pedidos de Bolivia"],
  ["history", "Histórico de costos"],
];
export function CostingManager({
  snapshot,
  ingredients = false,
}: {
  snapshot: CostSnapshot;
  ingredients?: boolean;
}) {
  const [saved, setSaved] = useState(snapshot);
  const [settings, setSettings] = useState<CostSettings>(snapshot.settings);
  const { query, updateQuery } = useUrlQuery();
  const requested = query.get("view");
  const costView = ingredientViews.find(([id]) => id === requested)?.[0];
  const view =
    costView ??
    (ingredients
      ? "local"
      : requested === "frequency"
        ? "weekly"
        : ["settings", "invoices", "fudo"].includes(requested ?? "")
          ? requested!
          : (views.find(([id]) => id === requested)?.[0] ??
            (query.has("product") ? "recipes" : "profitability")));
  const editing = ingredients || !!costView;
  const rateVisible = view === "settings" || view === "imports";
  const activeTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const tab = activeTab.current,
      list = tab?.parentElement;
    if (!tab || !list || list.scrollWidth <= list.clientWidth) return;
    const box = tab.getBoundingClientRect(),
      bounds = list.getBoundingClientRect();
    if (box.right > bounds.right || box.left < bounds.left)
      list.scrollLeft +=
        box.left - bounds.left - (list.clientWidth - box.width) / 2;
  }, [view]);
  const setView = (value: string) =>
    updateQuery(
      { view: value, ...(value === "recipes" ? { product: null } : {}) },
      "replace",
    );
  const analyze = !editing && view !== "invoices" && view !== "consumption";
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const dirty = JSON.stringify(saved.settings) !== JSON.stringify(settings);
  const quote = useMemo(
    () => quoteShipments(settings, snapshot.items),
    [settings, snapshot.items],
  );
  const savedQuote = useMemo(
    () => quoteShipments(saved.settings, snapshot.items),
    [saved.settings, snapshot.items],
  );
  function change(patch: Partial<CostSettings>) {
    setSettings((prev) => ({ ...prev, ...patch }));
    setSuccess("");
    setError("");
  }
  const [pending, setPending] = useState<{
    data: PriceReview;
    proposed: CostSettings;
    source: string;
    includesDraft: boolean;
  }>();
  async function review(proposed: CostSettings, source: string) {
    if (busy || pending) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/finance/costing", {
        method: "POST",
        headers: {
          "X-Kybo-Branch-Id": snapshot.branchId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ revision: saved.revision, settings: proposed }),
      });
      const data = await res.json();
      if (!res.ok || !data.confirmation) {
        setError(
          data.error ?? "No pudimos calcular el impacto. Revisá el costeo.",
        );
        return;
      }
      setPending({
        data,
        proposed,
        source,
        includesDraft: dirty && proposed !== settings,
      });
    } catch {
      setError("No pudimos calcular el impacto. El costeo sigue igual.");
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (busy || !pending) return;
    const { data, proposed } = pending;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/finance/costing", {
        method: "PUT",
        headers: {
          "X-Kybo-Branch-Id": snapshot.branchId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          revision: saved.revision,
          settings: proposed,
          confirmation: data.confirmation,
        }),
      });
      const next = await res.json();
      if (!res.ok) {
        setError(next.error ?? "Revisá la información e intentá de nuevo.");
        return;
      }
      setSettings(proposed);
      setSaved({
        ...saved,
        settings: proposed,
        revision: next.revision,
        history: [next, ...saved.history].slice(0, 20),
      });
      setSuccess(
        "Costeo guardado para la sucursal. Los precios de venta y las existencias se conservan.",
      );
      // A notification failure must never turn a committed save into an error.
      try {
        const channel = new BroadcastChannel(
          "kybo:costing:" + snapshot.branchId,
        );
        channel.postMessage(next.revision);
        channel.close();
      } catch {
        // The ingredient list also revalidates when the tab becomes visible.
      }
    } catch {
      setError("No pudimos confirmar el guardado. Conservamos tus cambios.");
    } finally {
      setPending(undefined);
      setBusy(false);
    }
  }
  const props = { settings, change, quote, items: snapshot.items };
  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-4 pb-8 text-brand">
      {pending && (
        <ReplacementReview
          review={pending.data}
          settings={pending.proposed}
          source={pending.source}
          includesDraft={pending.includesDraft}
          busy={busy}
          cancel={() => setPending(undefined)}
          confirm={() => void save()}
        />
      )}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            {editing ? "Costos de ingredientes" : "Rentabilidad y costos"}
          </h1>
          <p className="mt-1 text-sm text-muted">{snapshot.branchName}</p>
        </div>
        {editing ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href="/products/ingredients">
                <ArrowLeft /> Ingredientes
              </Link>
            </Button>
            {ingredients ? (
              <Button variant="outline" asChild>
                <Link href="/finance/costing">Rentabilidad y costos</Link>
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() =>
                  setView(
                    query.get("origin") === "invoices"
                      ? "invoices"
                      : "settings",
                  )
                }
              >
                Volver a{" "}
                {query.get("origin") === "invoices"
                  ? "comprobantes"
                  : "configuración"}
              </Button>
            )}
          </div>
        ) : (
          <div className="grid w-full grid-cols-[1.4fr_1fr_1fr] gap-1 sm:flex sm:w-auto sm:flex-wrap sm:gap-2 max-sm:[&_button]:gap-1 max-sm:[&_button]:px-1 max-sm:[&_button]:text-xs">
            <Button
              aria-label="Registrar comprobante"
              aria-pressed={view === "invoices"}
              onClick={() => setView("invoices")}
            >
              <ReceiptText />
              <span className="hidden sm:inline">Registrar comprobante</span>
              <span className="sm:hidden">Comprobante</span>
            </Button>
            <Button
              variant="outline"
              aria-label="Actualizar ventas de Fudo"
              aria-pressed={view === "fudo"}
              onClick={() => setView("fudo")}
            >
              <FileUp />
              <span className="hidden sm:inline">
                Actualizar ventas de Fudo
              </span>
              <span className="sm:hidden">Fudo</span>
            </Button>
            <Button
              variant="outline"
              aria-label="Configuración del costeo"
              aria-pressed={view === "settings"}
              onClick={() => setView("settings")}
            >
              <Settings2 />
              <span className="hidden sm:inline">Configuración del costeo</span>
              <span className="sm:hidden">Ajustes</span>
            </Button>
          </div>
        )}
      </header>
      {editing && (
        <nav
          className="flex flex-wrap gap-2"
          aria-label="Costos de ingredientes"
        >
          {ingredientViews.map(([id, label]) => (
            <Button
              key={id}
              variant={id === view ? "default" : "outline"}
              aria-current={id === view ? "page" : undefined}
              onClick={() => setView(id)}
            >
              {label}
            </Button>
          ))}
        </nav>
      )}
      {(rateVisible || dirty) && (
        <div className="flex flex-wrap items-end gap-2">
          {rateVisible && (
            <div className="w-44">
              <CostField
                label="Pesos por 1 Bs"
                value={settings.rate}
                onChange={(rate) => change({ rate })}
                disabled={busy}
              />
            </div>
          )}
          <Button
            onClick={() => void review(settings, "Configuración de costeo")}
            disabled={busy || !dirty || quote.errors.length > 0}
          >
            {busy ? (pending ? "Guardando…" : "Calculando…") : "Guardar costeo"}
          </Button>
        </div>
      )}
      {(rateVisible || dirty) && (
        <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
          <details className="text-muted">
            <summary className="cursor-pointer font-medium">
              Cotización guardada ·{" "}
              {saved.settings.rate
                ? "$" + saved.settings.rate + " por Bs"
                : "Pendiente"}{" "}
              · Historial
            </summary>
            <ul className="mt-2 max-h-44 overflow-auto">
              {saved.history.map((h) => (
                <li key={h.revision}>
                  {new Date(h.updatedAt).toLocaleString("es-AR", {
                    timeZone: "America/Argentina/Buenos_Aires",
                    dateStyle: "short",
                    timeStyle: "short",
                  })}{" "}
                  · {h.rate ? "$" + h.rate + " por Bs" : "Sin cambio definido"}{" "}
                  · Versión {h.revision}
                </li>
              ))}
            </ul>
          </details>
          {dirty && (
            <div className="text-amber-800">
              Simulación sin guardar ·{" "}
              <button
                className="underline"
                disabled={busy}
                onClick={() => {
                  setSettings(saved.settings);
                  setSuccess("");
                  setError("");
                }}
              >
                Descartar cambios
              </button>
            </div>
          )}
        </div>
      )}
      {view !== "fudo" && dirty && (
        <p className="text-sm text-muted">
          Guardar costeo comparte costos, cotización, comisiones, objetivo y
          estimaciones de gastos con los administradores. Los precios de venta y
          el presupuesto del negocio se mantienen.
        </p>
      )}
      {quote.errors.length > 0 && (
        <p
          role="alert"
          className="rounded-[9px] bg-amber-50 p-3 text-sm text-amber-900"
        >
          {quote.errors.join(" ")}
        </p>
      )}
      {busy && !pending && (
        <p role="status" className="text-sm text-blue">
          Calculando el impacto en las fichas y los combos…
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-[9px] bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}
      {success && (
        <p
          role="status"
          className="rounded-[9px] bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {success}
        </p>
      )}
      <Tabs.Root value={view} onValueChange={setView}>
        {!ingredients && (
          <Tabs.List
            aria-label="Rentabilidad y costos"
            className="max-w-full gap-x-2 gap-y-0 max-sm:grid max-sm:grid-cols-2 max-sm:[&>button]:text-[13px] sm:flex-wrap sm:gap-x-4 lg:gap-x-6"
          >
            {views.map(([id, label]) => (
              <Tabs.Trigger
                key={id}
                value={id}
                ref={id === view ? activeTab : undefined}
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        )}
        <fieldset disabled={busy} className="min-w-0 pt-4">
          {view === "settings" && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[13px] border border-line bg-white p-4">
              <div>
                <h2 className="font-bold">Configuración del costeo</h2>
                <p className="mt-1 text-sm text-muted">
                  Los precios locales, pedidos importados e históricos se
                  administran en Ingredientes.
                </p>
              </div>
              <Button
                variant="outline"
                onClick={() =>
                  updateQuery({ view: "local", origin: null }, "replace")
                }
              >
                Gestionar costos de ingredientes
              </Button>
            </div>
          )}
          {!ingredients && (
            <Tabs.Content
              value={analyze ? view : "recipes"}
              forceMount
              hidden={!analyze}
              className={!analyze ? "hidden" : ""}
            >
              <CostRecipes
                active={analyze}
                settingsOpen={view === "settings"}
                fudo={view === "fudo"}
                compare={view === "profitability"}
                weekly={view === "weekly"}
                snapshot={snapshot}
                settings={settings}
                change={change}
                quote={quote}
              />
              <div hidden={view !== "weekly"} className="mt-4">
                <details
                  key={requested === "frequency" ? "legacy" : "plan"}
                  open={requested === "frequency" || undefined}
                  className="rounded-[13px] border border-line bg-white px-4"
                >
                  <summary className="cursor-pointer py-4 font-semibold">
                    Simular frecuencia de compra y flete de Bolivia
                  </summary>
                  <OrderFrequency items={snapshot.items} settings={settings} />
                </details>
              </div>
            </Tabs.Content>
          )}
          <Tabs.Content value="consumption">
            <ConsumptionControl
              key={saved.branchId}
              snapshot={saved}
              rates={savedQuote.overrides}
            />
          </Tabs.Content>
          {!ingredients && (
            <Tabs.Content
              value="invoices"
              forceMount
              hidden={view !== "invoices"}
              className={view === "invoices" ? "" : "hidden"}
            >
              <InvoiceDesk
                {...props}
                quote={savedQuote}
                branchId={snapshot.branchId}
                review={review}
                initialKind={
                  query.get("kind") === "expense" ? "expense" : "historical"
                }
                openHistory={(ingredient) =>
                  updateQuery(
                    { view: "history", origin: "invoices", ingredient },
                    "replace",
                  )
                }
                active={view === "invoices"}
              />
            </Tabs.Content>
          )}
          <Tabs.Content value="history">
            <IngredientHistory
              {...props}
              branchId={snapshot.branchId}
              ingredients={ingredients}
              snapshot={saved}
              approved={saved.settings}
              quote={savedQuote}
              revision={saved.revision}
              review={review}
            />
          </Tabs.Content>
          <Tabs.Content value="local">
            <LocalInputs {...props} />
          </Tabs.Content>
          <Tabs.Content value="imports">
            <CostOrders {...props} />
          </Tabs.Content>
        </fieldset>
      </Tabs.Root>
    </div>
  );
}
