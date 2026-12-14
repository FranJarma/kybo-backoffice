import type { CountOptionsDTO } from "@/modules/inventory-counts/options";
import type {
  CountReviewDetailsDTO,
  CountReviewListDTO,
} from "@/modules/inventory-counts/review-queries";
import type {
  CountCaptureDTO,
  CountSettings,
} from "@/modules/inventory-counts/types";
import type { CountOpeningStatusDTO } from "@/modules/inventory-counts/opening-gate";
import type {
  CountReconciliationPreview,
  ReconcileCountObservationInput,
} from "@/modules/inventory-counts/reconciliation";
import { CountClientError } from "./capture-state";
import { createCountClient } from "./count-client";
import type { CountReviewFilters } from "./review-model";
import type { CountSettingsInput } from "./count-settings";

const messages: Record<string, string> = {
  COUNT_REVIEW_CHANGED:
    "Se agregó información a la investigación. Actualizá el control, revisá la evidencia nueva y confirmá otra vez. Conservamos lo escrito.",
  COUNT_OBSERVATION_CHANGED:
    "La declaración tiene una corrección posterior. Actualizá el control y revisá la cantidad vigente antes de decidir.",
  COUNT_RECONCILIATION_STALE:
    "El stock o la medición cambió después del conteo. Solicitá un recuento físico y conciliá su resultado; conservamos la distribución escrita.",
  COUNT_ALREADY_RECONCILED:
    "Esta medición ya fue conciliada. Actualizá el control para consultar el documento registrado.",
  COUNT_RESERVED_STOCK:
    "La distribución deja menos unidades que las reservadas. Resolvé las reservas y realizá un recuento antes de conciliar.",
  COUNT_LOT_DISTRIBUTION:
    "Revisá la identificación y la cantidad de cada lote. La suma debe coincidir con el conteo; no se pueden compensar aumentos de un lote con disminuciones de otro. Conservamos las cantidades para corregirlas.",
  COUNT_NO_ADJUSTMENT:
    "La cantidad coincide con el libro. Registrá la revisión sin generar un ajuste.",
  COUNT_OBSERVATION_DISPUTED:
    "La medición está cuestionada. Revisá la evidencia o solicitá un recuento antes de conciliar.",
  COUNT_STOCK_UNTRACKED:
    "Este insumo no controla existencias y no admite conciliación de stock.",
  COUNT_TIMING_CHANGED:
    "Cambió la clasificación de un movimiento. Actualizá el control y revisá su documentación antes de confirmar.",
  COUNT_SCOPE_CHANGED:
    "Cambió el alcance del control. Actualizá los insumos y las ubicaciones; la declaración original se conserva.",
  COUNT_SETTINGS_CHANGED:
    "Cambió la configuración. Consultá la vigente antes de volver a guardar.",
  COUNT_DAY_CLOSED:
    "No hay una jornada habilitada para esta acción. Revisá la política y los horarios del control.",
};

export function privateCountError(error: unknown) {
  if (error instanceof CountClientError)
    return (error.code && messages[error.code]) || error.message;
  return "No pudimos confirmar la acción. Conservamos el formulario; volvé a intentar la misma acción cuando haya conexión.";
}

export function createReviewClient(branchId: string, actorId: string) {
  const client = createCountClient();
  function scoped<T extends { branchId: string }>(data: T): T {
    if (data.branchId !== branchId) throw new CountClientError("forbidden");
    return data;
  }
  async function identity() {
    try {
      const response = await fetch("/api/auth/get-session", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const value = await response.json();
      if (!response.ok || value?.user?.id !== actorId)
        throw new CountClientError("forbidden");
      const branchResponse = await fetch("/api/branches/current", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const current = await branchResponse.json();
      if (
        !branchResponse.ok ||
        current?.branch?.id !== branchId ||
        current?.role !== "admin"
      )
        throw new CountClientError("forbidden");
    } catch (error) {
      if (error instanceof CountClientError) throw error;
      throw new CountClientError("offline");
    }
  }
  async function command<T>(
    path: string,
    method: "POST" | "PATCH",
    input: Record<string, unknown>,
  ) {
    await identity();
    return client.command<T>(path, method, input);
  }
  return {
    identity,
    async recover() {
      await identity();
      await client.recover();
    },
    options: async () => scoped(await client.get<CountOptionsDTO>("/options")),
    settings: async () => scoped(await client.get<CountSettings>("/settings")),
    opening: async () =>
      scoped(await client.get<CountOpeningStatusDTO>("/overrides")),
    capture: async (sessionId: string) =>
      scoped(await client.get<CountCaptureDTO>(`/${sessionId}`)),
    detail: async (sessionId: string) =>
      scoped(await client.get<CountReviewDetailsDTO>(`/${sessionId}/review`)),
    async list(filters: CountReviewFilters) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters))
        if (value) query.set(key, value);
      return scoped(await client.get<CountReviewListDTO>(`/reviews?${query}`));
    },
    review: (sessionId: string, input: Record<string, unknown>) =>
      command(`/${sessionId}/review`, "POST", input),
    async preview(sessionId: string, observationId: string) {
      await identity();
      return client.get<CountReconciliationPreview>(
        `/${sessionId}/reconcile?observationId=${encodeURIComponent(observationId)}`,
      );
    },
    reconcile: (input: Omit<ReconcileCountObservationInput, "requestId">) => {
      const { sessionId, ...body } = input;
      return command(`/${sessionId}/reconcile`, "POST", body);
    },
    async saveSettings(input: CountSettingsInput) {
      scoped(
        await command<{ branchId: string; revision: number; mode: string }>(
          "/settings",
          "PATCH",
          input,
        ),
      );
      return scoped(await client.get<CountSettings>("/settings"));
    },
    override: (input: {
      expectedSettingsRevision: number;
      openingDate: string;
      validUntil: string;
      reason: string;
    }) => command("/overrides", "POST", input),
  };
}
export type ReviewClient = ReturnType<typeof createReviewClient>;
