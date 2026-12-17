import { integer, six } from "@/modules/inventory/decimal";
import type {
  CountMeasurement,
  CountMethodConfig,
} from "@/modules/daily-inventory/types";

/** Internal groups take precedence; otherwise use an unambiguous original pack. */
export function transferPackQuantity(
  config: Pick<
    CountMethodConfig,
    "method" | "presentationMode" | "extraPackQuantity"
  >,
  purchased: string[],
) {
  if (config.method !== "standard" && config.method !== "volume_fraction")
    return undefined;
  if (config.presentationMode !== "loose_station" && config.extraPackQuantity)
    return config.extraPackQuantity;
  const distinct = [...new Set(purchased)];
  return distinct.length === 1 ? distinct[0] : undefined;
}

/** Count only whole measured packages when the depot exposes a compatible field. */
export function countedPackQuantity(
  measurement: CountMeasurement,
  pack: string,
) {
  const size = integer(pack);
  const compatible = measurement.presentations.filter(
    (p) => integer(p.baseQuantity) % size === 0n,
  );
  if (!compatible.length) return undefined;
  return six(
    compatible.reduce((sum, p) => {
      const count = measurement.draft.packs[p.id]?.trim();
      return sum + integer(p.baseQuantity) * BigInt(count || "0");
    }, 0n),
  );
}

/** Round need up and source capacity down. Never transfer an incomplete group. */
export function suggestedTransfer(
  need: bigint,
  available: bigint,
  pack?: string,
) {
  if (need <= 0n || available <= 0n) return 0n;
  if (!pack) return available < need ? available : need;
  const size = integer(pack);
  if (size <= 0n) return 0n;
  const rounded = ((need + size - 1n) / size) * size;
  const capacity = (available / size) * size;
  return capacity < rounded ? capacity : rounded;
}
