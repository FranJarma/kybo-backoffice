"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import { useUrlQuery } from "@/components/ui/use-query-state";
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
  ["weekly", "Compras semanales"],
  ["consumption", "Control de consumo"],
  ["invoices", "Facturas y gastos"],
  ["history", "Histórico de costos"],
  ["recipes", "Costos por producto"],
  ["fudo", "Ventas de Fudo"],
  ["local", "Costos locales"],
  ["imports", "Pedidos de Bolivia"],
  ["frequency", "Frecuencia de compra"],
];
export function CostingManager({ snapshot }: { snapshot: CostSnapshot }) {
  const [saved, setSaved] = useState(snapshot);
  const [settings, setSettings] = useState<CostSettings>(snapshot.settings);
  const { query, updateQuery } = useUrlQuery();
  const view =
    views.find(([id]) => id === query.get("view"))?.[0] ??
    (query.has("product") ? "recipes" : "profitability");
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
  const overview =
    view === "profitability" || view === "weekly" || view === "consumption";
  const setView = (value: string) => updateQuery({ view: value }, "replace");
  const analyze =
    view === "recipes" ||
    view === "fudo" ||
    (overview && view !== "consumption");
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
            Costeo y rentabilidad
          </h1>
          <p className="mt-1 text-sm text-muted">{snapshot.branchName}</p>
        </div>
        {((!overview && view !== "invoices" && view !== "history") ||
          dirty) && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-44">
              <CostField
                label="Pesos por 1 Bs"
                value={settings.rate}
                onChange={(rate) => change({ rate })}
                disabled={busy}
              />
            </div>
            <Button
              onClick={() => void review(settings, "Configuración de costeo")}
              disabled={busy || !dirty || quote.errors.length > 0}
            >
              {busy
                ? pending
                  ? "Guardando…"
                  : "Calculando…"
                : "Guardar costeo"}
            </Button>
          </div>
        )}
      </header>
      {((view !== "fudo" &&
        !overview &&
        view !== "invoices" &&
        view !== "history") ||
        dirty) && (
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
        <Tabs.List
          aria-label="Costeo y precios"
          className="max-w-full flex-nowrap gap-x-4 gap-y-0 md:flex-wrap lg:gap-x-6"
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
        <fieldset disabled={busy} className="min-w-0 pt-4">
          <Tabs.Content
            value={analyze ? view : "recipes"}
            forceMount
            hidden={!analyze}
            className={!analyze ? "hidden" : ""}
          >
            <CostRecipes
              fudo={view === "fudo"}
              compare={view === "profitability"}
              weekly={view === "weekly"}
              snapshot={snapshot}
              settings={settings}
              change={change}
              quote={quote}
            />
          </Tabs.Content>
          <Tabs.Content value="consumption">
            <ConsumptionControl
              key={saved.branchId}
              snapshot={saved}
              rates={savedQuote.overrides}
            />
          </Tabs.Content>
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
              openHistory={(ingredient) =>
                updateQuery({ view: "history", ingredient }, "replace")
              }
              active={view === "invoices"}
            />
          </Tabs.Content>
          <Tabs.Content value="history">
            <IngredientHistory
              {...props}
              branchId={snapshot.branchId}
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
          <Tabs.Content
            value="frequency"
            forceMount
            hidden={view !== "frequency"}
            className={view !== "frequency" ? "hidden" : ""}
          >
            <OrderFrequency items={snapshot.items} settings={settings} />
          </Tabs.Content>
        </fieldset>
      </Tabs.Root>
    </div>
  );
}
