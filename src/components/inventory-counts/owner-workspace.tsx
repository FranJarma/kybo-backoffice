"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUrlQuery } from "@/components/ui/use-query-state";
import type { CountOptionsDTO } from "@/modules/inventory-counts/options";
import type {
  CountCaptureDTO,
  CountSettings as Settings,
} from "@/modules/inventory-counts/types";
import type {
  CountReviewDetailsDTO,
  CountReviewListDTO,
} from "@/modules/inventory-counts/review-queries";
import type { CountOpeningStatusDTO } from "@/modules/inventory-counts/opening-gate";
import type { CountPageContext } from "./page-context";
import {
  CountClientError,
  captureIdentity,
  countErrorMessage,
  formatCountQuantity,
} from "./capture-state";
import { createReviewClient, privateCountError } from "./review-client";
import { ReviewList } from "./review-list";
import { ReviewDetail } from "./review-detail";
import { ReviewActions } from "./review-actions";
import { CountSettings } from "./count-settings";
import { OpeningStatus } from "./opening-status";
import { OwnerSelect } from "./owner-fields";
import {
  actorLabel,
  investigationLabels,
  reviewViewFromDetails,
  type CountReviewFilters,
} from "./review-model";

type Data = {
  options: CountOptionsDTO;
  settings: Settings;
  opening: CountOpeningStatusDTO;
  list: CountReviewListDTO | null;
  detail: CountReviewDetailsDTO | null;
  capture: CountCaptureDTO | null;
};
type Props = CountPageContext & { view: "reviews" | "settings" };

export function OwnerWorkspace(props: Props) {
  return (
    <Workspace
      key={captureIdentity(props.actorId, props.branchId)}
      {...props}
    />
  );
}

function Workspace(context: Props) {
  const { query, updateQuery } = useUrlQuery();
  const filters: CountReviewFilters = {
    dateFrom: query.get("dateFrom") ?? "",
    dateTo: query.get("dateTo") ?? "",
    itemId: query.get("itemId") ?? "",
    branchId: query.get("branchId") || context.branchId,
  };
  const sessionId =
    context.view === "reviews" ? (query.get("sessionId") ?? "") : "";
  const entryId = query.get("entryId") ?? "";
  const queryKey = JSON.stringify([filters, sessionId]);
  const [client] = useState(() =>
    createReviewClient(context.branchId, context.actorId),
  );
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [refreshNumber, setRefreshNumber] = useState(0);
  const [accessLost, setAccessLost] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const generation = useRef(0);

  function loseAccess() {
    generation.current++;
    setData(null);
    setAccessLost(true);
    setError(countErrorMessage("forbidden"));
  }
  async function read(): Promise<Data> {
    // Resolve an uncertain command with its original bytes only after checking
    // the current user and branch. Then load the committed private frontier.
    await client.recover();
    const [options, settings, opening, list, detail, capture] =
      await Promise.all([
        client.options(),
        client.settings(),
        client.opening(),
        context.view === "reviews" && !sessionId ? client.list(filters) : null,
        sessionId ? client.detail(sessionId) : null,
        sessionId ? client.capture(sessionId) : null,
      ]);
    return { options, settings, opening, list, detail, capture };
  }
  async function refresh() {
    const ticket = ++generation.current;
    try {
      const result = await read();
      if (ticket === generation.current) {
        setData(result);
        setError("");
      }
      return result;
    } catch (error) {
      if (
        ticket === generation.current &&
        error instanceof CountClientError &&
        error.kind === "forbidden"
      )
        loseAccess();
      throw error;
    }
  }

  useEffect(() => {
    const ticket = ++generation.current;
    let active = true;
    // The client starts with no private props in RSC. Every query and identity
    // transition authorizes again before rendering fresh private data.
    void Promise.resolve().then(async () => {
      if (!active) return;
      setData(null);
      setError("");
      try {
        const result = await read();
        if (active && ticket === generation.current) {
          setData(result);
          setAccessLost(false);
        }
      } catch (error) {
        if (active && ticket === generation.current) {
          setData(null);
          setError(privateCountError(error));
          if (error instanceof CountClientError && error.kind === "forbidden")
            setAccessLost(true);
        }
      }
    });
    return () => {
      active = false;
    };
    // queryKey includes every filter consumed by read; client is identity-bound.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, queryKey, refreshNumber, context.view]);

  useEffect(() => {
    const conceal = () => {
      generation.current++;
      if (container.current) container.current.hidden = true;
      setData(null);
    };
    const verify = () => {
      generation.current++;
      if (container.current) container.current.hidden = true;
      setData(null);
      setRefreshNumber((value) => value + 1);
    };
    const visibility = () =>
      document.visibilityState === "hidden" ? conceal() : verify();
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) verify();
    };
    window.addEventListener("pagehide", conceal);
    window.addEventListener("pageshow", show);
    window.addEventListener("blur", conceal);
    window.addEventListener("focus", verify);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("blur", conceal);
      window.removeEventListener("focus", verify);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  const selected =
    data?.detail?.comparisons.find((row) => row.entryId === entryId) ??
    data?.detail?.comparisons.find((row) =>
      filters.itemId
        ? row.itemId === filters.itemId
        : row.bookVariance?.startsWith("-"),
    ) ??
    data?.detail?.comparisons[0];
  const actors = data
    ? [...data.options.actors, ...data.options.assignees]
    : [];
  const time = (value: string) =>
    new Intl.DateTimeFormat("es-AR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: data?.settings.timeZone ?? context.timeZone,
    }).format(new Date(value));
  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-6 text-brand">
      <header className="flex flex-wrap justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold sm:text-3xl">
            {context.view === "reviews"
              ? "Revisión privada del inventario"
              : "Configuración del control diario"}
          </h1>
          <p className="mt-2 text-sm text-muted">
            Control de Inventario Diario · {context.branchName}
          </p>
        </div>
        <nav
          aria-label="Administración del control"
          className="flex flex-wrap gap-3"
        >
          <Button asChild variant="outline">
            <Link prefetch={false} href="/operations/inventory-control">
              Planilla diaria
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link
              prefetch={false}
              href={
                context.view === "reviews"
                  ? "/operations/inventory-control/settings"
                  : "/operations/inventory-control/reviews"
              }
            >
              {context.view === "reviews"
                ? "Configurar control"
                : "Revisión privada"}
            </Link>
          </Button>
        </nav>
      </header>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          {error}
        </p>
      )}
      {!data && !accessLost && (
        <>
          <p
            role="status"
            className="rounded-xl border border-line bg-white p-6 text-sm text-muted"
          >
            {error
              ? "La información privada está oculta hasta confirmar el acceso."
              : "Cargando la información autorizada…"}
          </p>
          {error && (
            <Button
              variant="outline"
              onClick={() => setRefreshNumber((value) => value + 1)}
            >
              Volver a consultar
            </Button>
          )}
        </>
      )}
      <div ref={container} hidden={!data || accessLost} className="space-y-6">
        {data && (
          <>
            <OpeningStatus
              status={data.opening}
              actors={actors}
              client={client}
              onRefresh={async () => {
                await refresh();
              }}
              onAccessLost={loseAccess}
            />
            {context.view === "settings" ? (
              <>
                <CountSettings
                  identityKey={captureIdentity(
                    context.actorId,
                    context.branchId,
                  )}
                  branchName={context.branchName}
                  settings={data.settings}
                  locations={data.options.locations}
                  items={data.options.items.map((item) => ({
                    id: item.id,
                    name: `${item.name} · ${item.baseUnit === "unit" ? "unidades" : item.baseUnit}`,
                  }))}
                  onSave={async (input) => {
                    try {
                      const result = await client.saveSettings(input);
                      await refresh();
                      return result;
                    } catch (failure) {
                      if (
                        failure instanceof CountClientError &&
                        failure.kind === "forbidden"
                      )
                        loseAccess();
                      throw failure;
                    }
                  }}
                  onRefresh={async () => (await refresh()).settings}
                />
                <section className="space-y-3 rounded-xl border border-line bg-white p-5">
                  <h2 className="font-bold">Unidades y presentaciones</h2>
                  <p className="text-sm leading-6 text-muted">
                    La planilla utiliza la unidad base y las equivalencias
                    confirmadas de cada insumo. Las declaraciones ya enviadas
                    conservan las equivalencias que se usaron al medir. Los
                    cambios del catálogo se aplican a nuevas aperturas y
                    recuentos.
                  </p>
                  <Button asChild variant="outline">
                    <Link prefetch={false} href="/inventory/presentations">
                      Gestionar presentaciones de compra
                    </Link>
                  </Button>
                </section>
              </>
            ) : data.detail && data.capture ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Button
                    variant="outline"
                    onClick={() =>
                      updateQuery({ sessionId: null, entryId: null })
                    }
                  >
                    Volver a los controles
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      void refresh().catch((error) =>
                        setError(privateCountError(error)),
                      )
                    }
                  >
                    Actualizar evidencia
                  </Button>
                </div>
                <p className="text-sm text-muted">
                  Responsable: {actorLabel(data.capture.assignedTo, actors)} ·{" "}
                  {data.capture.entries.filter((row) => row.measuredAt).length}{" "}
                  de {data.capture.entries.length} filas observadas.{" "}
                  {data.capture.entries.some((row) => !row.measuredAt)
                    ? "Cobertura parcial."
                    : "Cobertura completa."}
                </p>
                {data.detail.scopeChangeNote && (
                  <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                    {data.detail.scopeChangeNote}
                  </p>
                )}
                {!!data.detail.comparisons.length && (
                  <OwnerSelect
                    id="owner-observation"
                    label="Insumo y ubicación a investigar"
                    value={selected?.entryId ?? ""}
                    options={data.detail.comparisons.map((row) => ({
                      id: row.entryId,
                      name: `${row.itemName} · ${row.locationName}`,
                      description: investigationLabels[row.investigationState],
                    }))}
                    onChange={(id) => {
                      if (id) updateQuery({ entryId: id });
                    }}
                  />
                )}
                <ReviewDetail
                  identityKey={captureIdentity(
                    context.actorId,
                    context.branchId,
                  )}
                  review={{
                    ...reviewViewFromDetails(data.detail, data.capture, actors),
                    rows: reviewViewFromDetails(
                      data.detail,
                      data.capture,
                      actors,
                    ).rows.filter((row) => row.entryId === selected?.entryId),
                  }}
                  timeZone={data.settings.timeZone}
                />
                <ReviewActions
                  detail={data.detail}
                  capture={data.capture}
                  selected={selected}
                  options={data.options}
                  client={client}
                  onRefresh={async () => {
                    await refresh();
                  }}
                  onAccessLost={loseAccess}
                />
                <details className="rounded-xl border border-line bg-white p-5">
                  <summary className="flex min-h-11 cursor-pointer items-center font-bold">
                    Historial de decisiones y evidencia
                  </summary>
                  <ol className="mt-4 divide-y divide-line">
                    {data.detail.reviewEvents.map((event) => (
                      <li
                        key={event.eventId}
                        className="space-y-2 py-4 text-sm"
                      >
                        <p className="font-semibold">
                          {event.status
                            ? investigationLabels[event.status]
                            : (eventLabels[event.kind] ??
                              "Registro del control")}{" "}
                          · {time(event.createdAt)}
                        </p>
                        <p className="text-muted">
                          {actorLabel(event.actorId, actors)}
                        </p>
                        <p className="whitespace-pre-wrap">{event.reason}</p>
                        {event.evidence && (
                          <p className="whitespace-pre-wrap text-muted">
                            Evidencia: {event.evidence}
                          </p>
                        )}
                        {event.relatedSessionId && (
                          <Link
                            prefetch={false}
                            href={`/operations/inventory-control/reviews?branchId=${context.branchId}&sessionId=${event.relatedSessionId}`}
                            className="inline-flex min-h-11 items-center text-blue underline"
                          >
                            Consultar recuento relacionado
                          </Link>
                        )}
                      </li>
                    ))}
                  </ol>
                </details>
                {selected && (
                  <details className="rounded-xl border border-line bg-white p-5">
                    <summary className="flex min-h-11 cursor-pointer items-center font-bold">
                      Comparaciones conservadas de este insumo
                    </summary>
                    <ul className="mt-4 divide-y divide-line">
                      {data.detail.history
                        .filter((row) => row.entryId === selected.entryId)
                        .map((row) => (
                          <li
                            key={row.comparisonId}
                            className="space-y-2 py-4 text-sm"
                          >
                            <p className="font-semibold">
                              Publicada el{" "}
                              {time(row.publishedAt ?? row.createdAt)}
                            </p>
                            <p>
                              Declarado:{" "}
                              {formatCountQuantity(
                                row.observedQuantity,
                                row.baseUnit,
                              )}{" "}
                              · Diferencia del período:{" "}
                              {formatCountQuantity(
                                row.periodVariance,
                                row.baseUnit,
                              )}{" "}
                              · Diferencia con el libro:{" "}
                              {formatCountQuantity(
                                row.bookVariance,
                                row.baseUnit,
                              )}
                            </p>
                            <p className="text-muted">
                              Medición física del {time(row.measuredAt)} por{" "}
                              {actorLabel(row.measuredBy, actors)}
                            </p>
                          </li>
                        ))}
                    </ul>
                  </details>
                )}
              </>
            ) : (
              <ReviewList
                rows={(data.list?.rows ?? []).map((row) => ({
                  sessionId: row.sessionId,
                  openingDate: row.openingDate,
                  branchId: row.branchId,
                  branchName: context.branchName,
                  kind: row.kind,
                  status: row.status,
                  comparable: row.comparableCount,
                  total: Math.max(row.requiredCount, row.observedCount),
                  shortages: row.shortageCount,
                  surpluses: row.surplusCount,
                  unknownCost: row.unknownValuedCount,
                }))}
                filters={filters}
                branches={[{ id: context.branchId, name: context.branchName }]}
                items={data.options.items}
                loading={false}
                error={null}
                onFiltersChange={(values) =>
                  updateQuery({ ...values, sessionId: null, entryId: null })
                }
                onSelect={(id) => updateQuery({ sessionId: id, entryId: null })}
                onRefresh={() =>
                  void refresh().catch((error) =>
                    setError(privateCountError(error)),
                  )
                }
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

const eventLabels: Record<string, string> = {
  settings_saved: "Configuración actualizada",
  session_created: "Control preparado",
  session_assigned: "Responsable asignado",
  scope_revised: "Planilla actualizada",
  session_submitted: "Control enviado",
  session_cancelled: "Control cancelado",
  correction_requested: "Corrección solicitada",
  transcription_amended: "Transcripción corregida",
  recount_created: "Recuento solicitado",
  movement_timing_classified: "Momento físico documentado",
  review_recorded: "Revisión registrada",
  opening_override: "Excepción de apertura",
  reconciled: "Conciliación registrada",
};
