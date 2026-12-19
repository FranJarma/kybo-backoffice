import { decimal, integer, safeQuantity } from "@/modules/inventory/decimal";
import { AppError } from "@/lib/errors";
import { formatTransferAmount } from "@/modules/transfers/quantities";

export function parseCountQuantity(value: string, baseUnit: string) {
  return safeQuantity(integer(decimal(value, baseUnit === "unit" ? 6 : 9)!));
}

// The total is always normalized to the ledger unit. Empty fields are not a count.
export function countTotal(
  loose: string,
  packages: string,
  packQuantity: string | undefined,
  baseUnit: string,
) {
  if (!loose.trim() && (!packQuantity || !packages.trim())) return null;
  const looseQuantity = integer(decimal(loose.trim() || "0", 6)!);
  if (!packQuantity || !packages.trim())
    return formatTransferAmount(safeQuantity(looseQuantity), baseUnit);
  if (!/^\d{1,12}$/.test(packages.trim()))
    throw new AppError("VALIDATION", "Ingresá envases cerrados enteros.", 400);
  return formatTransferAmount(
    safeQuantity(
      looseQuantity + BigInt(packages.trim()) * integer(packQuantity),
    ),
    baseUnit,
  );
}

import { roundedDivision, SCALE } from "@/modules/inventory/decimal";
import type {
  CountCatalogItem,
  CountMethodConfig,
  CountPresentation,
  QuantityDraft,
} from "./types";
import { z } from "zod";

const amount = z.string().max(32);
export const draftSchema = z
  .object({
    note: z.string().max(240).optional(),
    notCounted: z.boolean().optional(),
    loose: amount,
    looseKg: amount.optional(),
    openFraction: amount.optional(),
    packs: z.record(z.string(), amount),
    pieces: amount,
    sealedKg: amount,
    openKg: amount,
    slicedKg: amount,
    openContainers: amount,
    grossKg: amount,
  })
  .strict();
export const defaultCountMethod: CountMethodConfig = {
  method: "standard",
  gramsPerLiter: null,
  tareGrams: null,
  extraPackQuantity: null,
};
export function emptyDraft(): QuantityDraft {
  return {
    loose: "",
    looseKg: "",
    openFraction: "",
    packs: {},
    pieces: "",
    sealedKg: "",
    openKg: "",
    slicedKg: "",
    openContainers: "",
    grossKg: "",
  };
}
function whole(value: string) {
  if (!/^\d{1,12}$/.test(value.trim()))
    throw new AppError(
      "VALIDATION",
      "Ingresá una cantidad entera de envases o piezas.",
      400,
    );
  return BigInt(value.trim());
}
export function countPresentations(
  packs: CountPresentation[],
  config: CountMethodConfig,
) {
  if (
    !config.extraPackQuantity ||
    packs.some((pack) => pack.baseQuantity === config.extraPackQuantity)
  )
    return packs;
  return [
    ...packs,
    {
      id: "extra",
      name:
        config.method === "volume_fraction" ||
        config.presentationMode === "both"
          ? "Envase cerrado"
          : config.presentationMode === "groups_station"
            ? "Grupo completo"
            : "Presentación interna",
      baseQuantity: config.extraPackQuantity,
    },
  ];
}
export function isCountDepot(locationName?: string) {
  return (
    locationName
      ?.normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .startsWith("deposito") ?? false
  );
}

export function countClosedFirst(
  item: Pick<CountCatalogItem, "method" | "presentations">,
  locationName?: string,
) {
  return (
    isCountDepot(locationName) &&
    (item.method === "deli" || item.presentations.length > 0)
  );
}

// A location outside the policy is neither zero stock nor a missed measurement.
export function countLocations<T extends { name: string }>(
  item: { stationOnly?: boolean | null },
  locations: T[],
) {
  return item.stationOnly
    ? locations.filter((place) => !isCountDepot(place.name))
    : locations;
}

// Use the same presentation list in the UI and on the server.
export function locationPresentations(
  packs: CountPresentation[],
  config: CountMethodConfig,
  locationName: string,
) {
  const mode = config.presentationMode ?? "station";
  const isDepot = isCountDepot(locationName);
  if (mode === "both") return packs;
  if (isDepot)
    return mode === "groups_station"
      ? packs
      : packs.filter((pack) => pack.id !== "extra");
  if (mode === "loose_station") return [];
  if (mode === "groups_station" && config.extraPackQuantity)
    return packs.filter(
      (pack) => pack.baseQuantity === config.extraPackQuantity,
    );
  return packs;
}
export function forCountLocation(
  item: CountCatalogItem,
  locationName: string,
): CountCatalogItem {
  return {
    ...item,
    presentations: locationPresentations(
      item.presentations,
      item,
      locationName,
    ),
  };
}
export function hasQuantity(draft: QuantityDraft) {
  return Object.entries(draft).some(([key, value]) =>
    key === "packs"
      ? Object.values(draft.packs).some((amount) => amount.trim())
      : key !== "note" && typeof value === "string" && value.trim(),
  );
}

// A skipped location is never a zero quantity or a replenishment source.
export function locationQuantity(
  item: Parameters<typeof measuredQuantity>[0],
  draft: QuantityDraft,
  locationName: string,
) {
  if (!draft.notCounted) return measuredQuantity(item, draft, locationName);
  if (!draft.note?.trim() || hasQuantity(draft))
    throw new AppError(
      "VALIDATION",
      "Indicá el motivo sin ingresar cantidades para un insumo no contado.",
      400,
    );
  return null;
}

export function measuredQuantity(
  item: Pick<
    CountCatalogItem,
    "baseUnit" | "method" | "gramsPerLiter" | "tareGrams" | "presentations"
  > &
    Partial<Pick<CountCatalogItem, "extraPackQuantity">>,
  draft: QuantityDraft,
  locationName?: string,
) {
  if (draft.notCounted)
    throw new AppError(
      "VALIDATION",
      "Registrá el motivo en la ubicación correspondiente.",
      400,
    );
  const closedFirst = countClosedFirst(item, locationName);
  if (
    draft.openFraction?.trim() &&
    (item.method !== "volume_fraction" || draft.loose.trim())
  )
    throw new AppError(
      "VALIDATION",
      "Ingresá una fracción estimada o la cantidad medida, no ambas.",
      400,
    );
  if (
    item.method === "volume_fraction" &&
    (!["g", "ml"].includes(item.baseUnit) ||
      !item.extraPackQuantity ||
      integer(item.extraPackQuantity) <= 0n)
  )
    throw new AppError(
      "VALIDATION",
      "Configurá la capacidad del envase antes de contar fracciones.",
      400,
    );
  if (
    draft.looseKg?.trim() &&
    (item.baseUnit !== "g" || item.method !== "standard" || draft.loose.trim())
  )
    throw new AppError(
      "VALIDATION",
      "Usá una sola unidad de pesaje en kg.",
      400,
    );
  if (item.method === "deli") {
    const pieces = whole(draft.pieces);
    const sealed = integer(parseCountQuantity(draft.sealedKg, "g"));
    const opened = integer(
      parseCountQuantity(
        closedFirst && !draft.openKg.trim() ? "0" : draft.openKg,
        "g",
      ),
    );
    const sliced = integer(
      parseCountQuantity(
        closedFirst && !draft.slicedKg.trim() ? "0" : draft.slicedKg,
        "g",
      ),
    );
    if ((pieces === 0n) !== (sealed === 0n))
      throw new AppError(
        "VALIDATION",
        "El peso de las piezas cerradas debe coincidir con la cantidad de piezas.",
        400,
      );
    return safeQuantity(sealed + opened + sliced);
  }
  let total = 0n;
  let entered = false;
  for (const [id, value] of Object.entries(draft.packs)) {
    if (!value.trim()) continue;
    const pack = item.presentations.find((p) => p.id === id);
    if (!pack)
      throw new AppError(
        "VALIDATION",
        "La presentación de conteo cambió.",
        400,
      );
    total += whole(value) * integer(pack.baseQuantity);
    entered = true;
  }
  if (
    item.method === "weight_volume" &&
    item.gramsPerLiter &&
    item.tareGrams !== null
  ) {
    // A completed count of sealed packages doesn't require measuring absent open containers.
    if (
      closedFirst &&
      entered &&
      !draft.openContainers.trim() &&
      !draft.grossKg.trim()
    )
      return safeQuantity(total);
    const containers = whole(draft.openContainers);
    const gross = integer(parseCountQuantity(draft.grossKg, "g"));
    const net = gross - containers * integer(item.tareGrams);
    if (net < 0n || (containers === 0n && gross !== 0n))
      throw new AppError(
        "VALIDATION",
        "Revisá el peso y la cantidad de tachos abiertos.",
        400,
      );
    total += roundedDivision(net * 1000n * SCALE, integer(item.gramsPerLiter));
    entered = true;
  } else if (draft.openFraction?.trim()) {
    const fraction = integer(decimal(draft.openFraction, 6)!);
    if (fraction % (SCALE / 4n) !== 0n)
      throw new AppError(
        "VALIDATION",
        "Usá cuartos de envase: 0,25; 0,5; 0,75 o cantidades completas.",
        400,
      );
    total += roundedDivision(
      fraction * integer(item.extraPackQuantity!),
      SCALE,
    );
    entered = true;
  } else if (draft.looseKg?.trim()) {
    total += integer(parseCountQuantity(draft.looseKg, "g"));
    entered = true;
  } else if (draft.loose.trim()) {
    const loose = integer(decimal(draft.loose, 6)!);
    if (item.baseUnit === "unit" && loose % SCALE !== 0n)
      throw new AppError("VALIDATION", "Ingresá unidades enteras.", 400);
    total += loose;
    entered = true;
  }
  if (!entered)
    throw new AppError(
      "VALIDATION",
      "Ingresá el stock físico, incluso si es cero.",
      400,
    );
  return safeQuantity(total);
}
