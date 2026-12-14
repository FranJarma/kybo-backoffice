import { normalizeCountQuantity } from "@/modules/inventory-counts/validation";
import type {
  CountCaptureDTO,
  CountCaptureEntryDTO,
} from "@/modules/inventory-counts/types";

export type CountMeasurement = { token: string; revision: number };
export type CountEntryDraft = Omit<
  CountCaptureEntryDTO,
  "input" | "inputUnit"
> & {
  input: string;
  inputUnit: string;
  remainderInput: string;
  dirty: boolean;
  measurement: CountMeasurement | null;
  needsMeasurement: boolean;
};
export type CountDraft = {
  sessionId: string;
  revision: number;
  manifestRevision: number;
  entries: CountEntryDraft[];
  pendingMovements: boolean | null;
  pendingMovementsNote: string;
  declarationDirty: boolean;
  needsRevalidation: boolean;
};
export type CountEntryFilters = {
  search: string;
  locationId: string;
  onlyPending: boolean;
};

const collator = new Intl.Collator("es", {
  numeric: true,
  sensitivity: "base",
});

/** Identity is never inferred from a stored form or a query-string parameter. */
export function captureIdentity(
  actorId: string,
  branchId: string,
  sessionId = "",
) {
  return JSON.stringify([actorId, branchId, sessionId]);
}

function entryDraft(entry: CountCaptureEntryDTO): CountEntryDraft {
  // Explicit capture allowlist: never copy a private DTO into React state.
  return {
    entryId: entry.entryId,
    itemId: entry.itemId,
    locationId: entry.locationId,
    itemName: entry.itemName,
    locationName: entry.locationName,
    baseUnit: entry.baseUnit,
    conversions: entry.conversions,
    required: entry.required,
    exclusionReason: entry.exclusionReason,
    input: entry.input ?? "",
    inputUnit: entry.inputUnit ?? entry.baseUnit,
    remainderInput: entry.remainderInput ?? "",
    note: entry.note,
    measuredBy: entry.measuredBy,
    measuredAt: entry.measuredAt,
    revision: entry.revision,
    dirty: false,
    measurement: null,
    needsMeasurement: false,
  };
}

export function sortCountEntries<
  T extends Pick<CountCaptureEntryDTO, "locationName" | "itemName" | "entryId">,
>(entries: readonly T[]): T[] {
  return [...entries].sort(
    (a, b) =>
      collator.compare(a.locationName, b.locationName) ||
      collator.compare(a.itemName, b.itemName) ||
      a.entryId.localeCompare(b.entryId),
  );
}

export function createCountDraft(capture: CountCaptureDTO): CountDraft {
  return {
    sessionId: capture.sessionId,
    revision: capture.revision,
    manifestRevision: capture.manifestRevision,
    entries: sortCountEntries(capture.entries.map(entryDraft)),
    pendingMovements: capture.pendingMovements,
    pendingMovementsNote: capture.pendingMovementsNote,
    declarationDirty: false,
    needsRevalidation: false,
  };
}

export function normalizeDraftQuantity(entry: CountEntryDraft): string | null {
  return normalizeCountQuantity(
    entry.input,
    entry.inputUnit,
    entry.baseUnit,
    entry.conversions.find((conversion) => conversion.unit === entry.inputUnit),
    entry.remainderInput,
  );
}

export function countEntryIssue(entry: CountEntryDraft): string | null {
  if (!entry.input.trim()) return null;
  try {
    normalizeDraftQuantity(entry);
    return null;
  } catch {
    const presentation = entry.conversions.find(
      (conversion) =>
        conversion.unit === entry.inputUnit &&
        conversion.kind === "presentation",
    );
    return presentation
      ? "Ingresá paquetes cerrados enteros y el remanente en la unidad base."
      : "Usá una cantidad no negativa, coma decimal y una unidad compatible.";
  }
}

export function getCountProgress(entries: readonly CountEntryDraft[]) {
  const required = entries.filter((entry) => entry.required);
  const complete = (entry: CountEntryDraft) =>
    !!entry.input.trim() && !countEntryIssue(entry);
  const completed = required.filter(complete).length;
  return {
    total: required.length,
    completed,
    saved: required.filter(
      (entry) =>
        complete(entry) &&
        !!entry.measuredAt &&
        !entry.dirty &&
        !entry.needsMeasurement,
    ).length,
    pending: required.length - completed,
    invalid: required.filter(
      (entry) => entry.needsMeasurement || !!countEntryIssue(entry),
    ).length,
  };
}

function searchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("es");
}

export function filterCountEntries(
  entries: readonly CountEntryDraft[],
  filters: CountEntryFilters,
) {
  const words = searchText(filters.search).split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    if (filters.locationId && entry.locationId !== filters.locationId)
      return false;
    if (
      filters.onlyPending &&
      entry.input.trim() &&
      !entry.needsMeasurement &&
      !countEntryIssue(entry)
    )
      return false;
    const text = searchText(
      [
        entry.itemName,
        entry.locationName,
        entry.baseUnit,
        ...entry.conversions.map(
          (conversion) => `${conversion.unit} ${conversion.label}`,
        ),
      ].join(" "),
    );
    return words.every((word) => text.includes(word));
  });
}

/** A refresh retains local text; it never creates a measurement token. */
export function mergeRevalidatedCapture(
  draft: CountDraft,
  capture: CountCaptureDTO,
  invalidEntryIds: readonly string[] = [],
): CountDraft {
  if (capture.sessionId !== draft.sessionId) return createCountDraft(capture);
  const invalid = new Set(invalidEntryIds);
  const previous = new Map(
    draft.entries.map((entry) => [entry.entryId, entry]),
  );
  const entries = capture.entries.map((entry) => {
    const latest = entryDraft(entry);
    const local = previous.get(entry.entryId);
    const stale =
      invalid.has(entry.entryId) ||
      (!!local?.dirty && local.revision !== entry.revision);
    if (!local) return latest;
    // A lost save response can be confirmed by the fresh saved declaration.
    // Equal text alone is insufficient: a measurement must still be valid.
    if (
      local.dirty &&
      latest.measuredAt &&
      !invalid.has(entry.entryId) &&
      !local.needsMeasurement &&
      local.revision !== entry.revision &&
      local.input === latest.input &&
      local.inputUnit === latest.inputUnit &&
      local.remainderInput === latest.remainderInput &&
      local.note === latest.note
    )
      return latest;
    if (!local.dirty && !stale) return latest;
    return {
      ...latest,
      input: local.input,
      inputUnit: local.inputUnit,
      remainderInput: local.remainderInput,
      note: local.note,
      dirty: local.dirty || stale,
      measurement: stale ? null : local.measurement,
      needsMeasurement: stale || local.needsMeasurement,
    };
  });
  // An old row with local text cannot disappear silently while a form is open.
  for (const local of draft.entries) {
    if (!capture.entries.some((entry) => entry.entryId === local.entryId)) {
      entries.push({ ...local, measurement: null, needsMeasurement: true });
    }
  }
  return {
    ...draft,
    revision: capture.revision,
    manifestRevision: capture.manifestRevision,
    entries: sortCountEntries(entries),
    pendingMovements: draft.declarationDirty
      ? draft.pendingMovements
      : capture.pendingMovements,
    pendingMovementsNote: draft.declarationDirty
      ? draft.pendingMovementsNote
      : capture.pendingMovementsNote,
    declarationDirty:
      draft.declarationDirty &&
      (draft.pendingMovements !== capture.pendingMovements ||
        draft.pendingMovementsNote !== capture.pendingMovementsNote),
    needsRevalidation: false,
  };
}

export function formatCountQuantity(value: string | null, unit = "") {
  if (value === null) return "Sin dato";
  const [whole, fraction = ""] = value.split(".");
  const decimals = fraction.replace(/0+$/, "");
  const amount = `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${decimals ? `,${decimals}` : ""}`;
  return `${amount}${unit ? ` ${unit === "unit" ? "un." : unit}` : ""}`;
}

export function countConversionLabel(
  conversion?: CountCaptureEntryDTO["conversions"][number],
) {
  if (!conversion) return "";
  return conversion.kind !== "presentation" && conversion.unit === "unit"
    ? "Unidades"
    : conversion.label;
}

export function countDateLabel(date: string) {
  return new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

export type CountClientErrorKind =
  "offline" | "conflict" | "forbidden" | "validation" | "unavailable";
export class CountClientError extends Error {
  constructor(
    public readonly kind: CountClientErrorKind,
    public readonly invalidEntryIds: string[] = [],
    public readonly capture?: CountCaptureDTO,
    public readonly code?: string,
  ) {
    super(countErrorMessage(kind));
  }
}
export function countErrorMessage(kind: CountClientErrorKind) {
  switch (kind) {
    case "offline":
      return "No pudimos confirmar el guardado. Conservamos lo que escribiste. Recuperá la conexión y revalidá el control.";
    case "conflict":
      return "El control cambió. Conservamos lo que escribiste. Revalidá y volvé a medir las filas indicadas antes de enviar.";
    case "forbidden":
      return "Tu acceso a este control cambió. Volvé a abrirlo con tu cuenta personal y la sucursal correspondiente.";
    case "validation":
      return "Revisá las cantidades, unidades y campos requeridos antes de guardar.";
    case "unavailable":
      return "No pudimos consultar el control. Conservamos lo que escribiste; volvé a intentarlo.";
  }
}

export type CountCaptureActions = {
  startEntry(input: {
    sessionId: string;
    entryId: string;
    revision: number;
    sessionRevision: number;
  }): Promise<{ token: string; revision: number; sessionRevision: number }>;
  saveEntry(input: {
    sessionId: string;
    entryId: string;
    revision: number;
    sessionRevision: number;
    token: string;
    input: string;
    inputUnit: string;
    remainderInput: string;
    note: string;
    conversionRevision: number;
  }): Promise<CountCaptureDTO>;
  saveDeclaration(input: {
    sessionId: string;
    revision: number;
    pendingMovements: boolean | null;
    pendingMovementsNote: string;
  }): Promise<CountCaptureDTO>;
  revalidate(input: {
    sessionId: string;
    revision: number;
    manifestRevision: number;
  }): Promise<{ capture: CountCaptureDTO; invalidEntryIds: string[] }>;
  submit(input: {
    sessionId: string;
    revision: number;
    manifestRevision: number;
  }): Promise<CountCaptureDTO>;
};
