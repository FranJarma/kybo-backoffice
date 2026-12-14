"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CountCaptureIndex } from "@/modules/inventory-counts/capture-queries";
import type { CountCaptureDTO } from "@/modules/inventory-counts/types";
import type { CountPageContext } from "./page-context";
import { CountPage } from "./count-page";
import { createCaptureClient } from "./capture-client";
import {
  CountClientError,
  captureIdentity,
  countErrorMessage,
} from "./capture-state";

export function CountWorkspace(
  props: CountPageContext & { initialSessionId: string },
) {
  return (
    <Workspace
      key={`${captureIdentity(props.actorId, props.branchId)}:${props.role}`}
      {...props}
    />
  );
}

function Workspace(context: CountPageContext & { initialSessionId: string }) {
  const [index, setIndex] = useState<CountCaptureIndex | null>(null);
  const [selected, setSelected] = useState<CountCaptureDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessLost, setAccessLost] = useState(false);
  const [verified, setVerified] = useState(false);
  const [retry, setRetry] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const ready = useRef(false);
  const mounted = useRef(false);
  const selection = useRef({ initialized: false, id: "", requestedId: "" });

  const loseAccess = useCallback(() => {
    generation.current++;
    ready.current = false;
    if (container.current) container.current.hidden = true;
    if (!mounted.current) return;
    // Unmount CountPage as well as the selected form: its draft map and own
    // history belong to the former identity and must not survive this loss.
    setVerified(false);
    setAccessLost(true);
    setSelected(null);
    setIndex(null);
  }, []);
  const [client] = useState(() =>
    createCaptureClient(context.branchId, context.actorId, context.role),
  );
  const failure = useCallback(
    (error: unknown) => {
      if (error instanceof CountClientError && error.kind === "forbidden") {
        client.dispose();
        loseAccess();
      }
      setError(
        error instanceof CountClientError
          ? error.message
          : countErrorMessage("unavailable"),
      );
    },
    [client, loseAccess],
  );

  useEffect(() => {
    let active = true;
    mounted.current = true;
    client.setAccessLostHandler(loseAccess);
    let controller: AbortController | undefined;
    const invalidate = () => {
      // Invalidate synchronously, before React effects or an old response can
      // run. A same-identity resume keeps the mounted draft, hidden and inert.
      generation.current++;
      ready.current = false;
      controller?.abort();
      client.pause();
    };
    const conceal = () => {
      invalidate();
      if (container.current) container.current.hidden = true;
      setVerified(false);
    };
    const verify = async () => {
      if (!active) return;
      conceal();
      const ticket = generation.current;
      controller = new AbortController();
      setError(null);
      try {
        await client.verify(controller.signal);
        if (!active || ticket !== generation.current) return;
        client.resume();
        const current = await client.index(controller.signal);
        const requestChanged =
          !selection.current.initialized ||
          selection.current.requestedId !== context.initialSessionId;
        const needsSelection = requestChanged || !selection.current.id;
        let chosen = current.current;
        if (needsSelection) {
          if (requestChanged && context.initialSessionId)
            chosen =
              [
                current.current,
                ...current.pendingRecounts,
                ...current.history,
              ].find((row) => row?.sessionId === context.initialSessionId) ??
              (await client.capture(context.initialSessionId));
          else if (!chosen) chosen = current.pendingRecounts[0] ?? null;
        }
        if (!active || ticket !== generation.current) return;
        setIndex(current);
        if (needsSelection) {
          selection.current = {
            initialized: true,
            id: chosen?.sessionId ?? "",
            requestedId: context.initialSessionId,
          };
          setSelected(chosen);
        }
        setLoading(false);
        setStarting(false);
        ready.current = true;
        setVerified(true);
      } catch (error) {
        if (active && ticket === generation.current) failure(error);
      }
    };
    const resume = () => void verify();
    const visibility = () =>
      document.visibilityState === "hidden" ? conceal() : resume();
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) resume();
    };
    void Promise.resolve().then(verify);
    window.addEventListener("pagehide", conceal);
    window.addEventListener("pageshow", show);
    window.addEventListener("blur", conceal);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      mounted.current = false;
      invalidate();
      client.setAccessLostHandler();
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("blur", conceal);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", visibility);
      // React Strict Mode immediately sets the effect up again. Permanently
      // discard pending command bytes only after a real unmount or access loss.
      queueMicrotask(() => {
        if (!mounted.current) client.dispose();
      });
    };
  }, [client, context.initialSessionId, failure, loseAccess, retry]);

  function changed(capture: CountCaptureDTO) {
    if (!ready.current) return;
    if (capture.branchId !== context.branchId) {
      failure(new CountClientError("forbidden"));
      return;
    }
    selection.current.id = capture.sessionId;
    setSelected(capture);
    setIndex(
      (current) =>
        current && {
          ...current,
          current:
            current.current?.sessionId === capture.sessionId
              ? capture
              : current.current,
          pendingRecounts: current.pendingRecounts
            .map((row) => (row.sessionId === capture.sessionId ? capture : row))
            .filter((row) => row.status === "draft"),
          history:
            capture.status === "submitted"
              ? [
                  capture,
                  ...current.history.filter(
                    (row) => row.sessionId !== capture.sessionId,
                  ),
                ]
              : current.history,
        },
    );
  }

  async function start() {
    if (!index || starting || !ready.current) return;
    const ticket = generation.current;
    setStarting(true);
    setError(null);
    try {
      const capture = await client.start(index.settingsRevision);
      if (ticket !== generation.current || !ready.current) return;
      selection.current.id = capture.sessionId;
      setIndex((current) => current && { ...current, current: capture });
      setSelected(capture);
    } catch (error) {
      if (ticket === generation.current) failure(error);
    } finally {
      if (ticket === generation.current) setStarting(false);
    }
  }

  if (accessLost)
    return (
      <p
        role="alert"
        className="rounded-xl border border-line bg-white p-6 text-sm text-brand"
      >
        {countErrorMessage("forbidden")}
      </p>
    );
  const available = index
    ? [
        ...new Map(
          [index.current, ...index.pendingRecounts, selected].flatMap((row) =>
            row ? [[row.sessionId, row] as const] : [],
          ),
        ).values(),
      ]
    : [];
  return (
    <>
      {!verified && (
        <section className="rounded-xl border border-line bg-white p-6 text-sm text-brand">
          {error ? (
            <>
              <p role="alert">{error}</p>
              <Button
                type="button"
                variant="outline"
                className="mt-4"
                onClick={() => setRetry((value) => value + 1)}
              >
                Verificar acceso
              </Button>
            </>
          ) : (
            <p role="status">Verificando el acceso al control…</p>
          )}
        </section>
      )}
      <div ref={container} hidden={!verified} inert={!verified}>
        <CountPage
          actorId={context.actorId}
          branchId={context.branchId}
          branchName={context.branchName}
          timeZone={index?.timeZone ?? context.timeZone}
          canReview={context.role === "admin"}
          capture={selected}
          history={index?.history ?? []}
          availableCaptures={available}
          schedule={
            index?.schedule ?? {
              openingDate: null,
              state: "disabled",
              required: false,
              mode: "disabled",
              opensAt: null,
              deadlineAt: null,
              endsAt: null,
            }
          }
          actions={client.actions}
          loading={loading}
          error={error}
          starting={starting}
          onStartControl={() => void start()}
          onCaptureChange={changed}
          onSelectCapture={(id) => {
            if (!ready.current) return;
            const capture = available.find((row) => row.sessionId === id);
            if (capture) {
              selection.current.id = capture.sessionId;
              setSelected(capture);
              const url = new URL(window.location.href);
              url.searchParams.set("sessionId", id);
              window.history.replaceState(null, "", url.pathname + url.search);
            }
          }}
          onRequestCorrection={client.requestCorrection}
        />
      </div>
    </>
  );
}
