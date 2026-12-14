import { CountClientError } from "./capture-state";

const base = "/api/inventory/daily-controls";
type CommandEnvelope<T> = { result: T; operationId: string; replayed: boolean };
type PendingCommand = {
  path: string;
  method: string;
  signature: string;
  body: string;
  dispatched: boolean;
};

/** One transport per mounted identity, never a module cache or localStorage.
 * Only an unknown outcome retains its exact request ID and request bytes. */
export function createCountClient(
  options: {
    authorize?: (signal: AbortSignal) => Promise<void>;
    onForbidden?: () => void;
  } = {},
) {
  let pending: PendingCommand | null = null;
  let generation = 0;
  let paused = false;
  let disposed = false;
  let controller = new AbortController();

  function assertCurrent(ticket: number, allowPaused = false) {
    if (disposed) throw new CountClientError("forbidden");
    if (ticket !== generation || (paused && !allowPaused))
      throw new CountClientError("offline");
  }
  function pause() {
    if (disposed) return;
    paused = true;
    generation++;
    controller.abort();
    controller = new AbortController();
    if (pending && !pending.dispatched) pending = null;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    paused = true;
    generation++;
    pending = null;
    controller.abort();
  }
  function forbidden() {
    if (disposed) return;
    dispose();
    options.onForbidden?.();
  }
  async function authorize(
    ticket: number,
    signal: AbortSignal,
    allowPaused = false,
  ) {
    assertCurrent(ticket, allowPaused);
    try {
      await options.authorize?.(signal);
    } catch (error) {
      assertCurrent(ticket, allowPaused);
      if (error instanceof CountClientError && error.kind === "forbidden")
        forbidden();
      throw error;
    }
    assertCurrent(ticket, allowPaused);
  }

  async function read<T>(
    path: string,
    init?: RequestInit,
    ticket = generation,
    authorized = false,
  ): Promise<T> {
    assertCurrent(ticket);
    const signal = init?.signal
      ? AbortSignal.any([controller.signal, init.signal])
      : controller.signal;
    if (!authorized) await authorize(ticket, signal);
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(base + path, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        signal,
      });
      body = await response.json();
    } catch (error) {
      assertCurrent(ticket);
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new CountClientError("offline");
    }
    // Fetch mocks, completed responses and body parsing may outlive an abort.
    // A response from a hidden/lost identity can never update current state.
    assertCurrent(ticket);
    const result = body as { code?: string; result?: { status?: string } };
    // A 409 with this neutral envelope committed a saved invalidation.
    if (
      !response.ok &&
      !(response.status === 409 && result.result?.status === "recount_required")
    ) {
      const failure = new CountClientError(
        response.status === 401 ||
          response.status === 403 ||
          response.status === 404
          ? "forbidden"
          : response.status === 409
            ? "conflict"
            : response.status === 400 || response.status === 413
              ? "validation"
              : "unavailable",
        [],
        undefined,
        result.code,
      );
      // A real 4xx definitively ended the attempted command. A server/network
      // failure may have lost the commit response and must be retried exactly.
      if (init?.method && response.status < 500) pending = null;
      if (failure.kind === "forbidden") forbidden();
      throw failure;
    }
    return body as T;
  }

  async function send<T>(request: PendingCommand): Promise<T> {
    const ticket = generation;
    let envelope: CommandEnvelope<T>;
    try {
      await authorize(ticket, controller.signal);
      request.dispatched = true;
      envelope = await read<CommandEnvelope<T>>(
        request.path,
        {
          method: request.method,
          headers: { "Content-Type": "application/json" },
          body: request.body,
        },
        ticket,
        true,
      );
    } catch (error) {
      // No mutation was sent if authorization failed or the page was suspended
      // first. Only a dispatched request has an uncertain outcome to retain.
      if (!request.dispatched && pending === request) pending = null;
      throw error;
    }
    if (
      !envelope ||
      !("result" in envelope) ||
      typeof envelope.operationId !== "string"
    )
      throw new CountClientError("offline");
    pending = null;
    return envelope.result;
  }

  return {
    pause,
    dispose,
    resume() {
      assertCurrent(generation, true);
      paused = false;
    },
    async verify(signal?: AbortSignal) {
      const combined = signal
        ? AbortSignal.any([controller.signal, signal])
        : controller.signal;
      await authorize(generation, combined, true);
    },
    get: <T>(path: string, signal?: AbortSignal) => read<T>(path, { signal }),
    async command<T>(
      path: string,
      method: "POST" | "PATCH",
      value: Record<string, unknown>,
    ): Promise<T> {
      assertCurrent(generation);
      const signature = JSON.stringify([path, method, value]);
      if (pending && pending.signature !== signature)
        throw new CountClientError("offline");
      const request = pending ?? {
        path,
        method,
        signature,
        body: JSON.stringify({ ...value, requestId: crypto.randomUUID() }),
        dispatched: false,
      };
      pending = request;
      return send<T>(request);
    },
    async recover() {
      if (pending) await send(pending);
    },
  };
}

export type CountClient = ReturnType<typeof createCountClient>;
