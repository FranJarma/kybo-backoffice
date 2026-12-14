import { CountClientError } from "./capture-state";

const base = "/api/inventory/daily-controls";
type CommandEnvelope<T> = { result: T; operationId: string; replayed: boolean };
type PendingCommand = {
  path: string;
  method: string;
  signature: string;
  body: string;
};

/** One transport per mounted identity, never a module cache or localStorage.
 * Only an unknown outcome retains its exact request ID and request bytes. */
export function createCountClient() {
  let pending: PendingCommand | null = null;

  async function read<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(base + path, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
      });
      body = await response.json();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new CountClientError("offline");
    }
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
      throw failure;
    }
    return body as T;
  }

  async function send<T>(request: PendingCommand): Promise<T> {
    const envelope = await read<CommandEnvelope<T>>(request.path, {
      method: request.method,
      headers: { "Content-Type": "application/json" },
      body: request.body,
    });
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
    get: <T>(path: string, signal?: AbortSignal) => read<T>(path, { signal }),
    async command<T>(
      path: string,
      method: "POST" | "PATCH",
      value: Record<string, unknown>,
    ): Promise<T> {
      const signature = JSON.stringify([path, method, value]);
      if (pending && pending.signature !== signature)
        throw new CountClientError("offline");
      const request = pending ?? {
        path,
        method,
        signature,
        body: JSON.stringify({ ...value, requestId: crypto.randomUUID() }),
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
