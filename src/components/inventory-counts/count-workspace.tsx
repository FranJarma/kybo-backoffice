"use client";

import { useEffect, useState } from "react";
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
      key={captureIdentity(props.actorId, props.branchId)}
      {...props}
    />
  );
}

function Workspace(context: CountPageContext & { initialSessionId: string }) {
  const [client] = useState(() => createCaptureClient(context.branchId));
  const [index, setIndex] = useState<CountCaptureIndex | null>(null);
  const [selected, setSelected] = useState<CountCaptureDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessLost, setAccessLost] = useState(false);

  function failure(error: unknown) {
    if (error instanceof CountClientError && error.kind === "forbidden") {
      setAccessLost(true);
      setSelected(null);
      setIndex(null);
    }
    setError(
      error instanceof CountClientError
        ? error.message
        : countErrorMessage("unavailable"),
    );
  }

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const current = await client.index(controller.signal);
        let chosen = current.current;
        if (context.initialSessionId)
          chosen =
            [
              current.current,
              ...current.pendingRecounts,
              ...current.history,
            ].find((row) => row?.sessionId === context.initialSessionId) ??
            (await client.capture(context.initialSessionId));
        else if (!chosen) chosen = current.pendingRecounts[0] ?? null;
        if (!active) return;
        setIndex(current);
        setSelected(chosen);
      } catch (error) {
        if (active) failure(error);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [client, context.initialSessionId]);

  function changed(capture: CountCaptureDTO) {
    if (capture.branchId !== context.branchId) {
      failure(new CountClientError("forbidden"));
      return;
    }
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
    if (!index || starting) return;
    setStarting(true);
    setError(null);
    try {
      const capture = await client.start(index.settingsRevision);
      setIndex((current) => current && { ...current, current: capture });
      setSelected(capture);
    } catch (error) {
      failure(error);
    } finally {
      setStarting(false);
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
        const capture = available.find((row) => row.sessionId === id);
        if (capture) {
          setSelected(capture);
          const url = new URL(window.location.href);
          url.searchParams.set("sessionId", id);
          window.history.replaceState(null, "", url.pathname + url.search);
        }
      }}
      onRequestCorrection={client.requestCorrection}
    />
  );
}
