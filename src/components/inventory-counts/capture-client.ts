import type { CountCaptureIndex } from "@/modules/inventory-counts/capture-queries";
import type {
  CountCaptureDTO,
  CountSessionSummary,
} from "@/modules/inventory-counts/types";
import type {
  RevalidateCountSessionResult,
  SaveCountDraftResult,
  SubmitCountSessionResult,
} from "@/modules/inventory-counts/commands";
import { CountClientError, type CountCaptureActions } from "./capture-state";
import type { CountCorrectionRequest } from "./count-history";
import { createCountClient } from "./count-client";
import { assertCountIdentity } from "./count-identity";

export function createCaptureClient(
  branchId: string,
  actorId: string,
  role: "admin" | "manager",
  onAccessLost?: () => void,
) {
  let accessLostHandler = onAccessLost;
  const client = createCountClient({
    authorize: (signal) => assertCountIdentity(actorId, branchId, role, signal),
    onForbidden: () => accessLostHandler?.(),
  });
  function scoped<T extends { branchId: string }>(value: T) {
    if (value.branchId !== branchId) {
      client.dispose();
      accessLostHandler?.();
      throw new CountClientError("forbidden");
    }
    return value;
  }
  const capture = async (sessionId: string) =>
    scoped(await client.get<CountCaptureDTO>(`/${sessionId}`));
  const actions: CountCaptureActions = {
    async startEntry(input) {
      const result = await client.command<{
        stockToken: string;
        revision: number;
        sessionRevision: number;
      }>(`/${input.sessionId}/entries/${input.entryId}`, "POST", {
        action: "start",
        expectedRevision: input.revision,
        expectedSessionRevision: input.sessionRevision,
      });
      return {
        token: result.stockToken,
        revision: result.revision,
        sessionRevision: result.sessionRevision,
      };
    },
    async saveEntry(input) {
      const result = await client.command<SaveCountDraftResult>(
        `/${input.sessionId}/entries/${input.entryId}`,
        "POST",
        {
          action: "save",
          expectedRevision: input.revision,
          expectedSessionRevision: input.sessionRevision,
          stockToken: input.token,
          input: input.input,
          inputUnit: input.inputUnit,
          remainderInput: input.remainderInput,
          note: input.note,
          conversionRevision: input.conversionRevision,
        },
      );
      scoped(result.capture);
      if (result.status === "recount_required")
        throw new CountClientError(
          "conflict",
          result.affectedEntryIds,
          result.capture,
        );
      return result.capture;
    },
    async saveDeclaration(input) {
      return scoped(
        await client.command<CountCaptureDTO>(`/${input.sessionId}`, "PATCH", {
          action: "declaration",
          expectedRevision: input.revision,
          pendingMovements: input.pendingMovements,
          pendingMovementsNote: input.pendingMovementsNote,
        }),
      );
    },
    async revalidate(input) {
      // Resolve an uncertain start/save with its original key before reading
      // current revisions. Refresh does not start any physical measurement.
      await client.recover();
      const current = await capture(input.sessionId);
      if (current.status !== "draft")
        return { capture: current, invalidEntryIds: [] };
      const refreshed = await client.command<CountSessionSummary>(
        `/${input.sessionId}`,
        "PATCH",
        {
          action: "refresh_scope",
          expectedRevision: current.revision,
          expectedManifestRevision: current.manifestRevision,
        },
      );
      const result = await client.command<RevalidateCountSessionResult>(
        `/${input.sessionId}`,
        "PATCH",
        {
          action: "revalidate",
          expectedRevision: refreshed.revision,
          expectedManifestRevision: refreshed.manifestRevision,
        },
      );
      return {
        capture: scoped(result.capture),
        invalidEntryIds: result.affectedEntryIds,
      };
    },
    async submit(input) {
      const result = await client.command<SubmitCountSessionResult>(
        `/${input.sessionId}/submit`,
        "POST",
        {
          expectedRevision: input.revision,
          expectedManifestRevision: input.manifestRevision,
        },
      );
      if (result.status === "recount_required")
        throw new CountClientError(
          "conflict",
          result.affectedEntryIds,
          scoped(result.capture),
        );
      return capture(result.sessionId);
    },
  };
  return {
    setAccessLostHandler(handler?: () => void) {
      accessLostHandler = handler;
    },
    pause: client.pause,
    resume: client.resume,
    dispose: client.dispose,
    verify: client.verify,
    actions,
    capture,
    async index(signal?: AbortSignal) {
      const index = await client.get<CountCaptureIndex>("", signal);
      for (const row of [
        index.current,
        ...index.pendingRecounts,
        ...index.history,
      ])
        if (row) scoped(row);
      return index;
    },
    async start(settingsRevision: number) {
      const session = await client.command<CountSessionSummary>("", "POST", {
        expectedSettingsRevision: settingsRevision,
      });
      return capture(scoped(session).sessionId);
    },
    async requestCorrection(input: CountCorrectionRequest) {
      await client.command(`/${input.sessionId}/corrections`, "POST", {
        expectedRevision: input.revision,
        entryIds: input.entryIds,
        reason: input.reason,
      });
    },
  };
}
