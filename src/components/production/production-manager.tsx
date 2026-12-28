"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  CircleCheck,
  History,
  PackageCheck,
} from "lucide-react";
import { useGuardedSelection } from "@/components/ui/use-guarded-selection";
import { workspaceRecord } from "@/lib/workspace-query";
import { useQueryState, useUrlQuery } from "@/components/ui/use-query-state";
import { queryEnum, queryInteger } from "@/lib/query-state";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import { OperationAlert } from "@/components/ui/operation-alert";
import { paths } from "@/lib/navigation";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  date,
  getJson,
  money,
  useOperation,
} from "@/components/inventory/shared";
import { productionQuantity as quantity } from "@/modules/production/quantities";
import { SummaryLine } from "@/components/recipes/shared";
import type {
  BatchDetail,
  BatchSummary,
  ProductionCatalog,
  ProductionOperation,
} from "@/modules/production/types";
import { ProductionForm } from "./production-form";
import styles from "./production.module.css";

export function ProductionManager({
  actorId,
  branchId,
  timeZone,
  canManage,
}: {
  actorId: string;
  branchId: string;
  timeZone: string;
  canManage: boolean;
}) {
  const [requestedMode, setMode] = useQueryState(
    "selectedTab",
    queryEnum<string>(["record", "history"], "record"),
  );
  const { query, updateQuery } = useUrlQuery();
  const [catalog, setCatalog] = useState<ProductionCatalog | null>(null);
  const [loadError, setLoadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [saved, setSaved] = useState<BatchDetail | null>(null);
  const [batch, setBatch] = useState<BatchDetail | null>(null);
  const [history, setHistory] = useState<{
    rows: BatchSummary[];
    total: number;
  }>({ rows: [], total: 0 });
  const [historyOffset, setHistoryOffset] = useQueryState(
    "batchOffset",
    queryInteger(0, 1000000),
  );
  const [historyReading, setHistoryLoading] = useState(true);
  const [settledHistoryOffset, setSettledHistoryOffset] = useState(-1);
  const historyLoading =
    historyReading || historyOffset !== settledHistoryOffset;
  const [historyError, setHistoryError, historyErrorAttempt] =
    useErrorFeedback();

  const [batchLoading, setBatchLoading] = useState(false);

  const onSaved = useCallback(
    (result: unknown) => {
      setSaved(result as BatchDetail);
      updateQuery(
        { recipe: null, item: null, batchOffset: null, selectedTab: null },
        "replace",
      );
      setHistoryRefresh((n) => n + 1);
    },
    [updateQuery],
  );
  const operation = useOperation<ProductionOperation>(
    actorId,
    "production",
    onSaved,
    branchId,
  );
  const locked = operation.locked || reviewing;
  const mode = useGuardedSelection(
    canManage ? requestedMode : "record",
    locked,
  );
  const recipeId = useGuardedSelection(
    workspaceRecord(query.get("recipe")),
    locked,
  );
  const itemId = useGuardedSelection(
    workspaceRecord(query.get("item")),
    locked,
  );
  const selected = catalog?.recipes.find((r) =>
    recipeId ? r.id === recipeId : r.targetId === itemId,
  );
  useEffect(() => {
    const abort = new AbortController();
    getJson<ProductionCatalog>("/api/production/preparations", abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) {
          setCatalog(data);
          setLoadError("");
        }
      })
      .catch((err) => {
        if (!abort.signal.aborted) setLoadError(err.message);
      });
    return () => abort.abort();
  }, [refresh]);
  function reload() {
    setLoadError("");
    setCatalog(null);
    setRefresh((n) => n + 1);
  }
  useEffect(() => {
    if (mode !== "history") return;
    let live = true;
    getJson<{ rows: BatchSummary[]; total: number }>(
      `/api/production?offset=${historyOffset}`,
    )
      .then((data) => {
        if (live) {
          setHistory(data);
          setHistoryError("");
        }
      })
      .catch((error) => {
        if (live) setHistoryError(error.message);
      })
      .finally(() => {
        if (live) {
          setSettledHistoryOffset(historyOffset);
          setHistoryLoading(false);
        }
      });
    return () => {
      live = false;
    };
  }, [mode, historyRefresh, historyOffset, setHistoryError]);
  async function showBatch(id: string) {
    setBatchLoading(true);
    try {
      setBatch(await getJson<BatchDetail>(`/api/production/${id}`));
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : "No pudimos cargar el lote.",
      );
    } finally {
      setBatchLoading(false);
    }
  }

  function choose(id: string | null) {
    if (locked) return;
    operation.clearError();
    updateQuery({ recipe: id, item: null, selectedTab: null });
  }
  const register = (
    <>
      {operation.error && (
        <OperationAlert
          eventKey={operation.errorAttempt}
          tone="error"
          title={
            operation.uncertain
              ? "Queda un envío por confirmar"
              : "No se pudo guardar"
          }
          message={operation.error}
        />
      )}
      {operation.uncertain && (
        <div className="my-4 flex flex-wrap gap-3">
          <Button
            type="button"
            disabled={operation.busy}
            onClick={operation.retry}
          >
            Reintentar mismo envío
          </Button>
          {operation.canDiscard && (
            <Button
              variant="outline"
              type="button"
              onClick={operation.discardRejected}
            >
              Descartar envío rechazado
            </Button>
          )}
        </div>
      )}
      {saved ? (
        <section className="surface-panel space-y-4 p-5 sm:p-6">
          <h2
            className="flex items-center gap-2 text-lg font-bold"
            role="status"
          >
            <CircleCheck className="text-emerald-700" />
            Producción registrada
          </h2>
          <p className="text-sm">
            Se sumaron{" "}
            <strong>
              {quantity(saved.actualOutput, saved.baseUnit)} de{" "}
              {saved.outputName}
            </strong>{" "}
            al stock y se descontaron los insumos controlados.
          </p>
          {saved.preparedByName && (
            <p className="text-sm">
              Preparó <strong>{saved.preparedByName}</strong>
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              onClick={() => {
                setSaved(null);
                choose(null);
              }}
            >
              Registrar otra preparación
            </Button>
            {canManage && (
              <Button
                variant="outline"
                size="lg"
                onClick={() => setBatch(saved)}
              >
                Ver detalle
              </Button>
            )}
          </div>
        </section>
      ) : loadError ? (
        <div className="surface-panel space-y-3 p-5">
          <p role="alert">{loadError}</p>
          <Button variant="outline" onClick={reload}>
            Reintentar
          </Button>
        </div>
      ) : !catalog ? (
        <div className="surface-panel p-6 text-sm text-muted" role="status">
          Cargando preparaciones…
        </div>
      ) : !catalog.recipes.length || !catalog.locations.length ? (
        <div className="surface-panel p-6 text-sm" role="status">
          {!catalog.locations.length
            ? "Falta una ubicación activa en la sucursal."
            : "Todavía no hay preparaciones activas. Cada preparación necesita una ficha técnica."}
        </div>
      ) : selected ? (
        <ProductionForm
          key={selected.id + ":" + selected.revision}
          recipe={selected}
          branchId={branchId}
          timeZone={timeZone}
          places={catalog.locations}
          people={catalog.people}
          canManage={canManage}
          locked={locked}
          reviewing={reviewing}
          onReviewing={setReviewing}
          onChangeRecipe={() => choose(null)}
          onReload={reload}
          onConfirm={(data) => operation.submit("/api/production", data)}
          onEdit={operation.clearError}
        />
      ) : (
        <section className="surface-panel px-4 py-5 sm:px-6">
          <h2 className="mb-3 text-lg font-bold">¿Qué preparaste?</h2>
          {(recipeId || itemId) && (
            <p role="alert" className="mb-3 text-sm text-amber-900">
              Esa preparación ya no está disponible. Elegí otra ficha.
            </p>
          )}
          <ul className="grid grid-cols-1 gap-x-7 sm:grid-cols-2">
            {catalog.recipes.map((recipe) => (
              <li key={recipe.id} className="min-w-0 border-t border-line">
                <Button
                  variant="ghost"
                  type="button"
                  disabled={locked}
                  onClick={() => choose(recipe.id)}
                  className="h-auto min-h-16 w-full justify-between py-3 text-left whitespace-normal"
                >
                  <span className="min-w-0 break-words">
                    {recipe.name}
                    <span className="mt-1 block text-xs font-medium text-muted">
                      Receta para{" "}
                      {quantity(recipe.yieldQuantity, recipe.baseUnit)}
                    </span>
                  </span>
                  <ChevronRight className="text-blue" />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 pb-5 text-brand">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          Registro de producción
        </h1>
        {canManage && (
          <Button variant="outline" asChild>
            <Link href={paths.recipes}>
              <BookOpen /> Fichas técnicas
            </Link>
          </Button>
        )}
      </header>
      {canManage ? (
        <Tabs.Root
          value={mode}
          onValueChange={(v) => {
            if (!locked) setMode(v);
          }}
        >
          <Tabs.List aria-label="Registro de producción" className="mb-4">
            <Tabs.Trigger disabled={locked} value="record">
              <PackageCheck size={17} />
              Registrar
            </Tabs.Trigger>
            <Tabs.Trigger disabled={locked} value="history">
              <History size={17} />
              Historial
            </Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content forceMount value="record" className={styles.panel}>
            {register}
          </Tabs.Content>
          <Tabs.Content value="history" className={styles.panel}>
            <section
              className={styles.historySection}
              aria-label="Lotes registrados"
            >
              <header className={styles.ordersHeading}>
                <div>
                  <h2>Lotes registrados</h2>
                  <p>
                    Consultá las cantidades y los costos de cada preparación.
                  </p>
                </div>
                <span className={styles.status}>{history.total} lotes</span>
              </header>
              {historyError && (
                <OperationAlert
                  eventKey={historyErrorAttempt}
                  tone="error"
                  title="No pudimos cargar las producciones"
                  message={historyError}
                />
              )}
              {historyError && (
                <Button
                  className="m-4"
                  variant="outline"
                  onClick={() => {
                    setHistoryLoading(true);
                    setHistoryRefresh((n) => n + 1);
                  }}
                >
                  Reintentar
                </Button>
              )}
              {historyLoading ? (
                <p role="status" className="p-6 text-sm text-muted">
                  Cargando lotes…
                </p>
              ) : !history.rows.length ? (
                <div className={styles.empty}>
                  <History />
                  <h3>Todavía no hay lotes registrados</h3>
                  <p>
                    Cuando registres una preparación, vas a ver acá cuánto se
                    produjo y qué insumos se usaron.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {history.rows.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        disabled={batchLoading}
                        className={styles.historyRow}
                        onClick={() => void showBatch(row.id)}
                        aria-label={`Ver lote ${row.lotCode ?? row.id.slice(0, 8)}`}
                      >
                        <PackageCheck size={24} />
                        <span className="min-w-0 flex-1">
                          <span className={styles.historyTitle}>
                            {row.outputName}
                          </span>
                          <span className={styles.historyInfo}>
                            {date(row.producedOn)} ·{" "}
                            {row.preparedByName ?? row.actorName} ·{" "}
                            {row.lotCode ?? row.id.slice(0, 8)}
                          </span>
                        </span>
                        <span className={styles.historyAmount}>
                          {quantity(row.actualOutput, row.baseUnit)}
                          <span className={styles.historyInfo}>
                            {money(row.totalCost)}
                          </span>
                        </span>
                        <ArrowRight size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {history.total > 50 && (
                <div className={styles.pagination}>
                  <span>
                    Lotes {historyOffset + 1}–
                    {Math.min(historyOffset + 50, history.total)} de{" "}
                    {history.total}
                  </span>
                  <div>
                    <Button
                      variant="outline"
                      disabled={!historyOffset || locked}
                      onClick={() => {
                        setHistoryLoading(true);
                        setHistoryOffset((n) => n - 50);
                      }}
                    >
                      Página anterior
                    </Button>
                    <Button
                      variant="outline"
                      disabled={historyOffset + 50 >= history.total || locked}
                      onClick={() => {
                        setHistoryLoading(true);
                        setHistoryOffset((n) => n + 50);
                      }}
                    >
                      Página siguiente
                    </Button>
                  </div>
                </div>
              )}
            </section>
          </Tabs.Content>
        </Tabs.Root>
      ) : (
        register
      )}
      {canManage && (
        <Dialog
          open={!!batch}
          onOpenChange={(open) => {
            if (!open) setBatch(null);
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Detalle de producción</DialogTitle>
              <DialogDescription>
                Consumos y costos registrados al crear este lote.
              </DialogDescription>
            </DialogHeader>
            {batch && <BatchView batch={batch} />}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
function BatchView({ batch }: { batch: BatchDetail }) {
  return (
    <div>
      <h3 className="text-lg font-bold">{batch.outputName}</h3>
      <p className="mt-1 text-xs text-muted">
        {date(batch.producedOn)} · Registro de {batch.actorName} · Versión{" "}
        {batch.recipeRevision}
      </p>
      <dl className="my-3">
        <SummaryLine
          label="Preparó"
          value={batch.preparedByName ?? batch.actorName}
        />
        {batch.locationName && (
          <SummaryLine label="Ubicación" value={batch.locationName} />
        )}
        <SummaryLine
          label="Lote"
          value={batch.lotCode ?? batch.id.slice(0, 8)}
        />

        <SummaryLine
          label="Producido"
          value={quantity(batch.actualOutput, batch.baseUnit)}
        />
        <SummaryLine label="Costo total" value={money(batch.totalCost)} />
        <SummaryLine
          label="Vencimiento"
          value={
            batch.expiresOn ? date(batch.expiresOn) : "Sin fecha registrada"
          }
        />
      </dl>
      <h4 className="mb-2 text-sm font-bold">Insumos utilizados</h4>
      <ul className="divide-y divide-line rounded-xl border border-line px-4">
        {batch.selections.map(
          (row) =>
            row.optionId &&
            row.itemName &&
            row.baseUnit && (
              <li
                key={row.lineId}
                className="flex justify-between gap-4 py-2 text-sm"
              >
                <span className="min-w-0 break-words">{row.itemName}</span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {quantity(row.quantity, row.baseUnit)}
                </span>
              </li>
            ),
        )}
      </ul>
      {batch.allocations.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer py-3 font-semibold text-blue">
            Consumos por lote
          </summary>
          <ul className="divide-y divide-line rounded-xl border border-line px-4">
            {batch.allocations.map((row, i) => (
              <li
                key={`${row.lotId}:${i}`}
                className="flex justify-between gap-4 py-3 text-sm"
              >
                <span className="min-w-0 break-words">
                  {row.itemName}
                  <span className="mt-1 block text-xs text-muted">
                    Lote {row.lotId.slice(0, 8)}
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  {quantity(row.quantity, row.baseUnit)}
                  <span className="mt-1 block text-xs text-muted">
                    {money(row.totalCost)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {batch.notes && (
        <p className="mt-4 whitespace-pre-wrap text-sm text-muted">
          {batch.notes}
        </p>
      )}
      <Button className="mt-4" variant="outline" asChild>
        <Link href={paths["inventory"]}>Ver inventario</Link>
      </Button>
    </div>
  );
}
