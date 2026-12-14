"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, RefreshCw, Save, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchCombobox } from "@/components/ui/search-combobox";
import type { CountCaptureDTO } from "@/modules/inventory-counts/types";
import { CountEntry } from "./count-entry";
import {
  CountClientError,
  countEntryIssue,
  countErrorMessage,
  createCountDraft,
  filterCountEntries,
  getCountProgress,
  mergeRevalidatedCapture,
  type CountCaptureActions,
  type CountDraft,
  type CountEntryDraft,
} from "./capture-state";

type Props = {
  identityKey: string;
  capture: CountCaptureDTO;
  actions: CountCaptureActions;
  onCaptureChange?: (capture: CountCaptureDTO) => void;
  initialDraft?: CountDraft;
  onDraftChange?: (draft: CountDraft) => void;
};

/** Remount before rendering a different user, branch or control. */
export function CountForm(props: Props) {
  return (
    <CountFormSession
      key={`${props.identityKey}:${props.capture.sessionId}`}
      {...props}
    />
  );
}

function CountFormSession({
  capture,
  actions,
  onCaptureChange,
  initialDraft,
  onDraftChange,
}: Props) {
  const [draft, setDraft] = useState(() =>
    initialDraft?.sessionId === capture.sessionId && capture.status === "draft"
      ? { ...initialDraft, needsRevalidation: true }
      : createCountDraft(capture),
  );
  const current = useRef(draft);
  const [filters, setFilters] = useState({
    search: "",
    locationId: "",
    onlyPending: false,
  });
  const [busy, setBusy] = useState<"save" | "revalidate" | "submit" | null>(
    null,
  );
  const [starting, setStarting] = useState<string[]>([]);
  const starts = useRef(new Set<string>());
  const startQueue = useRef<Promise<void>>(Promise.resolve());
  const busyRef = useRef(false);
  const alive = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState("");
  const [offline, setOffline] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const [submitted, setSubmitted] = useState(capture.status === "submitted");
  const draftChanged = useRef(onDraftChange);
  useEffect(() => {
    draftChanged.current = onDraftChange;
  }, [onDraftChange]);

  const updateDraft = useCallback(
    (update: (previous: CountDraft) => CountDraft) => {
      const next = update(current.current);
      current.current = next;
      setDraft(next);
      draftChanged.current?.(next);
      return next;
    },
    [],
  );
  useEffect(() => {
    alive.current = true;
    const disconnected = () => {
      setOffline(true);
      setSavedMessage("");
      setError(countErrorMessage("offline"));
      updateDraft((previous) => ({ ...previous, needsRevalidation: true }));
    };
    const connected = () => setOffline(false);
    if (!navigator.onLine) disconnected();
    window.addEventListener("offline", disconnected);
    window.addEventListener("online", connected);
    return () => {
      alive.current = false;
      window.removeEventListener("offline", disconnected);
      window.removeEventListener("online", connected);
    };
  }, [updateDraft]);

  function fail(reason: unknown, entryId?: string) {
    if (!alive.current) return;
    const failure =
      reason instanceof CountClientError
        ? reason
        : new CountClientError("offline");
    setError(failure.message);
    setSavedMessage("");
    if (failure.kind === "forbidden") {
      setAccessLost(true);
      return;
    }
    if (failure.kind !== "validation") {
      const invalid = new Set([
        ...failure.invalidEntryIds,
        ...(entryId ? [entryId] : []),
      ]);
      updateDraft((previous) => {
        const merged = failure.capture
          ? mergeRevalidatedCapture(previous, failure.capture, [...invalid])
          : previous;
        return {
          ...merged,
          needsRevalidation: true,
          entries: merged.entries.map((entry) =>
            invalid.has(entry.entryId)
              ? { ...entry, needsMeasurement: true, measurement: null }
              : entry,
          ),
        };
      });
      if (failure.capture) onCaptureChange?.(failure.capture);
    }
  }

  function startEntry(entryId: string) {
    if (
      busyRef.current ||
      offline ||
      starts.current.has(entryId) ||
      accessLost ||
      submitted ||
      current.current.needsRevalidation
    )
      return;
    const entry = current.current.entries.find(
      (row) => row.entryId === entryId,
    );
    if (!entry || entry.measurement) return;
    starts.current.add(entryId);
    setStarting([...starts.current]);
    setSavedMessage("");
    const work = async () => {
      try {
        if (!alive.current) return;
        // Use the latest returned session state when a different row is focused
        // while a prior request is in flight. Never batch captured revisions.
        const latest = current.current.entries.find(
          (row) => row.entryId === entryId,
        );
        if (!latest || current.current.needsRevalidation) return;
        const result = await actions.startEntry({
          sessionId: capture.sessionId,
          entryId,
          revision: latest.revision,
          sessionRevision: current.current.revision,
        });
        if (!alive.current) return;
        updateDraft((previous) => ({
          ...previous,
          revision: result.sessionRevision,
          entries: previous.entries.map((row) =>
            row.entryId === entryId
              ? {
                  ...row,
                  revision: result.revision,
                  measurement: {
                    token: result.token,
                    revision: result.revision,
                  },
                  dirty: true,
                  needsMeasurement: false,
                }
              : row,
          ),
        }));
      } catch (reason) {
        fail(reason, entryId);
      } finally {
        starts.current.delete(entryId);
        if (alive.current) setStarting([...starts.current]);
      }
    };
    startQueue.current = startQueue.current.then(work, work);
  }

  function changeEntry(
    entryId: string,
    patch: Partial<
      Pick<CountEntryDraft, "input" | "inputUnit" | "remainderInput" | "note">
    >,
  ) {
    setSavedMessage("");
    updateDraft((previous) => ({
      ...previous,
      entries: previous.entries.map((entry) =>
        entry.entryId === entryId ? { ...entry, ...patch, dirty: true } : entry,
      ),
    }));
  }

  async function saveDraft(): Promise<CountCaptureDTO | null> {
    if (
      busyRef.current ||
      offline ||
      starts.current.size ||
      current.current.needsRevalidation
    )
      return null;
    const dirty = current.current.entries.filter((entry) => entry.dirty);
    const invalid = dirty.find(
      (entry) =>
        countEntryIssue(entry) || !entry.measurement || entry.needsMeasurement,
    );
    if (invalid) {
      setError(
        invalid.needsMeasurement || !invalid.measurement
          ? "Volvé a medir las filas indicadas antes de guardar."
          : countErrorMessage("validation"),
      );
      return null;
    }
    busyRef.current = true;
    setBusy("save");
    setError(null);
    setSavedMessage("");
    let latest: CountCaptureDTO | null = null;
    try {
      for (const row of dirty) {
        if (!row.measurement) continue;
        const entry = current.current.entries.find(
          (entry) => entry.entryId === row.entryId,
        )!;
        const conversion = entry.conversions.find(
          (option) => option.unit === entry.inputUnit,
        );
        latest = await actions.saveEntry({
          sessionId: capture.sessionId,
          entryId: entry.entryId,
          revision: entry.revision,
          sessionRevision: current.current.revision,
          token: entry.measurement!.token,
          input: entry.input,
          inputUnit: entry.inputUnit,
          remainderInput: entry.remainderInput,
          note: entry.note,
          conversionRevision: conversion?.revision ?? 0,
        });
        if (!alive.current) return null;
        const savedEntry = latest.entries.find(
          (saved) => saved.entryId === entry.entryId,
        );
        if (!savedEntry)
          throw new CountClientError("conflict", [entry.entryId]);
        const result = latest;
        updateDraft((previous) => {
          const clean = {
            ...previous,
            entries: previous.entries.map((currentEntry) =>
              currentEntry.entryId === entry.entryId
                ? {
                    ...currentEntry,
                    dirty: false,
                    measurement: null,
                    needsMeasurement: false,
                  }
                : currentEntry,
            ),
          };
          return mergeRevalidatedCapture(clean, result);
        });
        onCaptureChange?.(latest);
      }
      if (current.current.declarationDirty) {
        latest = await actions.saveDeclaration({
          sessionId: capture.sessionId,
          revision: current.current.revision,
          pendingMovements: current.current.pendingMovements,
          pendingMovementsNote: current.current.pendingMovementsNote,
        });
        if (!alive.current) return null;
        const result = latest;
        updateDraft((previous) =>
          mergeRevalidatedCapture(
            { ...previous, declarationDirty: false },
            result,
          ),
        );
        onCaptureChange?.(latest);
      }
      if (alive.current) setSavedMessage("Borrador guardado");
      return latest;
    } catch (reason) {
      fail(reason);
      return null;
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }

  async function revalidate() {
    if (busyRef.current || offline || starts.current.size) return;
    busyRef.current = true;
    setBusy("revalidate");
    setError(null);
    setSavedMessage("");
    try {
      const result = await actions.revalidate({
        sessionId: capture.sessionId,
        revision: current.current.revision,
        manifestRevision: current.current.manifestRevision,
      });
      if (!alive.current) return;
      updateDraft((previous) =>
        mergeRevalidatedCapture(
          previous,
          result.capture,
          result.invalidEntryIds,
        ),
      );
      setSubmitted(result.capture.status === "submitted");
      onCaptureChange?.(result.capture);
      if (result.invalidEntryIds.length)
        setError(
          "Volvé a medir las filas indicadas. Conservamos las cantidades y observaciones que escribiste.",
        );
    } catch (reason) {
      fail(reason);
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }

  async function submit() {
    if (busyRef.current || offline || !canSubmit) return;
    busyRef.current = true;
    setBusy("submit");
    setError(null);
    setSavedMessage("");
    try {
      const result = await actions.submit({
        sessionId: capture.sessionId,
        revision: current.current.revision,
        manifestRevision: current.current.manifestRevision,
      });
      if (!alive.current) return;
      if (result.status !== "submitted") throw new CountClientError("conflict");
      setSubmitted(true);
      onCaptureChange?.(result);
    } catch (reason) {
      fail(reason);
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }

  const progress = getCountProgress(draft.entries);
  const filtered = useMemo(
    () => filterCountEntries(draft.entries, filters),
    [draft.entries, filters],
  );
  const locations = useMemo(
    () => [
      ...new Map(
        draft.entries.map((entry) => [
          entry.locationId,
          { id: entry.locationId, name: entry.locationName },
        ]),
      ).values(),
    ],
    [draft.entries],
  );
  const groups = useMemo(() => {
    const result = new Map<
      string,
      { name: string; entries: CountEntryDraft[] }
    >();
    for (const entry of filtered) {
      const group = result.get(entry.locationId) ?? {
        name: entry.locationName,
        entries: [],
      };
      group.entries.push(entry);
      result.set(entry.locationId, group);
    }
    return [...result.entries()];
  }, [filtered]);
  const dirty =
    draft.entries.some((entry) => entry.dirty) || draft.declarationDirty;
  const declarationComplete =
    draft.pendingMovements !== null &&
    (!draft.pendingMovements || draft.pendingMovementsNote.trim().length >= 3);
  const canSubmit =
    draft.entries.length > 0 &&
    !draft.needsRevalidation &&
    !dirty &&
    progress.pending === 0 &&
    progress.invalid === 0 &&
    progress.saved === progress.total &&
    draft.entries.every(
      (entry) => !countEntryIssue(entry) && !entry.needsMeasurement,
    ) &&
    declarationComplete &&
    starting.length === 0;
  const disabled = !!busy || accessLost || submitted;

  if (accessLost)
    return (
      <div
        role="alert"
        className="rounded-xl border border-line bg-white p-6 text-sm text-brand"
      >
        {countErrorMessage("forbidden")}
      </div>
    );
  if (submitted)
    return (
      <section
        aria-labelledby="count-sent-title"
        className="rounded-xl border border-line bg-white px-5 py-8 text-center"
      >
        <CheckCircle2
          aria-hidden="true"
          className="mx-auto mb-3 size-8 text-emerald-800"
        />
        <h2 id="count-sent-title" className="text-xl font-bold text-brand">
          Control enviado
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted">
          Tu declaración quedó registrada. Podés consultarla en Mis
          declaraciones y solicitar una corrección o un recuento si hace falta.
        </p>
      </section>
    );
  if (capture.status === "cancelled")
    return (
      <section className="rounded-xl border border-line bg-white p-6">
        <h2 className="text-xl font-bold">Control cancelado</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Esta planilla está cerrada. Consultá tus declaraciones o elegí un
          control pendiente para continuar.
        </p>
      </section>
    );

  return (
    <div className="space-y-5">
      <section
        aria-label="Avance del control"
        className="rounded-xl border border-line bg-white p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold tabular-nums text-brand" aria-live="polite">
            {progress.completed} de {progress.total} insumos completos
          </p>
          <span role="status" className="text-sm text-muted">
            {busy === "save"
              ? "Guardando…"
              : savedMessage ||
                (dirty
                  ? "Hay cambios sin guardar"
                  : progress.saved
                    ? `${progress.saved} insumos guardados`
                    : "Cantidades sin completar")}
          </span>
        </div>
        <progress
          className="mt-3 h-2 w-full overflow-hidden rounded-full accent-blue"
          aria-label="Insumos completos de todo el control"
          value={progress.completed}
          max={Math.max(1, progress.total)}
        />
        <p className="mt-2 text-xs text-muted">
          El avance incluye todas las ubicaciones, aunque uses filtros.
        </p>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950"
        >
          {error}
        </div>
      )}
      {draft.needsRevalidation && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={!!busy || offline || !!starting.length}
          onClick={() => void revalidate()}
        >
          <RefreshCw aria-hidden="true" />
          {busy === "revalidate" ? "Revalidando…" : "Revalidar control"}
        </Button>
      )}

      <section
        aria-label="Buscar en la planilla"
        className="grid gap-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]"
      >
        <div className="space-y-2">
          <Label htmlFor="count-search">
            Buscar insumo, unidad o presentación
          </Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-4 size-4 text-muted"
              aria-hidden="true"
            />
            <Input
              id="count-search"
              type="search"
              value={filters.search}
              onChange={(event) =>
                setFilters({ ...filters, search: event.target.value })
              }
              placeholder="Por nombre o presentación"
              className="h-12 bg-white pl-10"
            />
          </div>
        </div>
        <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
          <Label htmlFor="count-location">Ubicación</Label>
          <SearchCombobox
            id="count-location"
            label="Ubicación del control"
            value={filters.locationId}
            selectedLabel={
              locations.find((location) => location.id === filters.locationId)
                ?.name ?? ""
            }
            options={locations}
            placeholder="Todas las ubicaciones"
            inputClassName="h-12 bg-white"
            onSearch={() => {}}
            onChange={(locationId) => setFilters({ ...filters, locationId })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button
            type="button"
            variant="outline"
            aria-pressed={filters.onlyPending}
            onClick={() =>
              setFilters({ ...filters, onlyPending: !filters.onlyPending })
            }
            className={
              filters.onlyPending
                ? "border-blue bg-blue-soft text-blue"
                : "bg-white"
            }
          >
            Sólo pendientes
          </Button>
          {(filters.search || filters.locationId || filters.onlyPending) && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                setFilters({ search: "", locationId: "", onlyPending: false })
              }
            >
              Limpiar filtros
            </Button>
          )}
          <p className="ml-auto text-sm text-muted">
            {filtered.length} de {draft.entries.length} filas visibles
          </p>
        </div>
      </section>

      {groups.length ? (
        groups.map(([id, group]) => (
          <section
            key={id}
            aria-labelledby={`location-${id}`}
            className="overflow-visible rounded-xl border border-line bg-white"
          >
            <h2
              id={`location-${id}`}
              className="rounded-t-xl border-b border-line bg-surface px-4 py-4 font-bold text-brand sm:px-5"
            >
              {group.name}
              <span className="ml-3 text-sm font-medium tabular-nums text-muted">
                {group.entries.length} filas
              </span>
            </h2>
            <div className="[&>article:last-child]:rounded-b-xl">
              {group.entries.map((entry) => (
                <CountEntry
                  key={entry.entryId}
                  entry={entry}
                  disabled={disabled || draft.needsRevalidation}
                  starting={starting.includes(entry.entryId)}
                  onChange={changeEntry}
                  onStart={startEntry}
                />
              ))}
            </div>
          </section>
        ))
      ) : (
        <p
          role="status"
          className="rounded-xl border border-line bg-white p-6 text-sm text-muted"
        >
          No hay insumos con estos filtros. El envío incluye toda la planilla.
        </p>
      )}

      <section
        aria-labelledby="count-pending-title"
        className="rounded-xl border border-line bg-white p-4 sm:p-5"
      >
        <h2 id="count-pending-title" className="font-bold text-brand">
          Movimientos físicos pendientes de registrar
        </h2>
        <p
          id="count-pending-help"
          className="mt-2 text-sm leading-6 text-muted"
        >
          ¿Quedan compras, producción, mermas, traslados u otros movimientos
          físicos sin registrar?
        </p>
        <div
          role="group"
          aria-label="Declaración de movimientos pendientes"
          aria-describedby="count-pending-help"
          className="mt-4 flex flex-wrap gap-3"
        >
          {[
            { value: false, label: "No quedan pendientes" },
            { value: true, label: "Sí, hay pendientes" },
          ].map((option) => (
            <Button
              key={String(option.value)}
              type="button"
              variant="outline"
              size="lg"
              disabled={disabled}
              aria-pressed={draft.pendingMovements === option.value}
              className={
                draft.pendingMovements === option.value
                  ? "border-blue bg-blue-soft text-blue"
                  : ""
              }
              onClick={() => {
                setSavedMessage("");
                updateDraft((previous) => ({
                  ...previous,
                  pendingMovements: option.value,
                  declarationDirty: true,
                }));
              }}
            >
              {option.label}
            </Button>
          ))}
        </div>
        {draft.pendingMovements && (
          <div className="mt-4 space-y-2">
            <Label htmlFor="count-pending-note" required>
              Qué falta registrar
            </Label>
            <textarea
              id="count-pending-note"
              rows={3}
              maxLength={2000}
              value={draft.pendingMovementsNote}
              disabled={disabled}
              className="min-h-24 w-full rounded-[9px] border border-line bg-white p-3 text-sm text-brand focus-visible:outline-2 focus-visible:outline-blue"
              placeholder="Describí el movimiento y dónde ocurrió."
              onChange={(event) => {
                setSavedMessage("");
                updateDraft((previous) => ({
                  ...previous,
                  pendingMovementsNote: event.target.value,
                  declarationDirty: true,
                }));
              }}
            />
          </div>
        )}
      </section>

      <footer className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white p-4 shadow-sm">
        <p className="max-w-md text-sm text-muted">
          {offline
            ? "Sin conexión. El envío está pausado."
            : progress.pending
              ? `Quedan ${progress.pending} insumos por completar.`
              : progress.invalid
                ? "Revisá las filas que necesitan otra medición."
                : dirty
                  ? "Guardá el borrador antes de enviar."
                  : !declarationComplete
                    ? "Confirmá si hay movimientos pendientes."
                    : "La planilla está lista para enviar."}
        </p>
        <div className="flex w-full flex-wrap gap-3 sm:w-auto">
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="flex-1 sm:flex-none"
            disabled={
              disabled ||
              offline ||
              !!starting.length ||
              draft.needsRevalidation ||
              !dirty
            }
            onClick={() => void saveDraft()}
          >
            <Save aria-hidden="true" />
            {busy === "save" ? "Guardando…" : "Guardar borrador"}
          </Button>
          <Button
            type="button"
            size="lg"
            className="flex-1 sm:flex-none"
            disabled={disabled || offline || !canSubmit}
            onClick={() => void submit()}
          >
            {busy === "submit" ? "Enviando…" : "Enviar control"}
          </Button>
        </div>
      </footer>
    </div>
  );
}
