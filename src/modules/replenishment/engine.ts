import { availableQuantity } from "@/modules/inventory/availability";
import { integer, six } from "@/modules/inventory/decimal";
import type { ReplenishmentAlert, ReplenishmentPolicy } from "./types";
import { suggestedTransfer } from "./transfer-packs";

export type ReplenishmentLot = {
  id: string;
  itemId: string;
  locationId: string;
  locationName: string;
  receivedOn: string;
  expiresOn: string | null;
  blocked: boolean;
  locationBlocked: boolean;
  quantity: string;
  reserved: string;
};
export type ActiveReplenishmentProduction =
  ReplenishmentAlert["activeProduction"][number] & {
    itemId: string;
    locationId: string;
  };

/** Pure snapshot calculation: no writes and no expected production added to stock. */
export function buildReplenishmentAlerts(input: {
  policies: ReplenishmentPolicy[];
  lots: ReplenishmentLot[];
  preparationItemIds: string[];
  activeProduction: ActiveReplenishmentProduction[];
  today: string;
  physical?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  transferSourceLocationId?: string;
  transferPacks?: {
    originId: string;
    destinationId: string;
    quantities: ReadonlyMap<string, { pack: string; counted?: string }>;
  };
}): ReplenishmentAlert[] {
  const stock = new Map<
    string,
    Map<string, { name: string; quantity: bigint; gross: bigint }>
  >();
  for (const lot of input.lots) {
    const locations = stock.get(lot.itemId) ?? new Map();
    const current = locations.get(lot.locationId)?.quantity ?? 0n;
    locations.set(lot.locationId, {
      name: lot.locationName,
      gross:
        (locations.get(lot.locationId)?.gross ?? 0n) + integer(lot.quantity),
      quantity:
        current +
        availableQuantity(
          {
            ...lot,
            quantity: integer(lot.quantity),
            reserved: integer(lot.reserved),
          },
          input.today,
        ),
    });
    stock.set(lot.itemId, locations);
  }
  // Physical count is evidence, not a ledger correction. Reserve/blocked/expired
  // quantities remain unavailable; source transfers must also be book-backed.
  const physicalAvailable = new Map<string, Map<string, bigint>>();
  for (const [itemId, locations] of input.physical ?? []) {
    const adjusted = new Map<string, bigint>();
    for (const [locationId, quantity] of locations) {
      const book = stock.get(itemId)?.get(locationId)?.quantity ?? 0n;
      const gross = stock.get(itemId)?.get(locationId)?.gross ?? 0n;
      const usable = integer(quantity) - (gross - book);
      adjusted.set(locationId, usable > 0n ? usable : 0n);
    }
    physicalAvailable.set(itemId, adjusted);
  }
  const preparation = new Set(input.preparationItemIds);
  const orders = new Map<string, ReplenishmentAlert["activeProduction"]>();
  for (const order of input.activeProduction) {
    if (order.state !== "planned" && order.state !== "confirmed") continue;
    const key = `${order.itemId}:${order.locationId}`;
    const current = orders.get(key) ?? [];
    current.push({
      id: order.id,
      plannedQuantity: order.plannedQuantity,
      state: order.state,
      assignedToName: order.assignedToName,
      startedAt: order.startedAt ?? null,
    });
    orders.set(key, current);
  }
  const alerts: ReplenishmentAlert[] = [];
  for (const policy of input.policies) {
    if (!policy.enabled) continue;
    const locations = stock.get(policy.itemId);
    const physical = physicalAvailable.get(policy.itemId);
    if (input.physical && !physical?.has(policy.locationId)) continue;
    const available =
      physical?.get(policy.locationId) ??
      locations?.get(policy.locationId)?.quantity ??
      0n;
    if (available > integer(policy.minimumQuantity)) continue;
    const candidateSources = [...(locations?.entries() ?? [])]
      .map(([id, value]) => {
        const counted = physical?.get(id);
        const quantity = input.physical
          ? counted === undefined
            ? 0n
            : counted < value.quantity
              ? counted
              : value.quantity
          : value.quantity;
        return [id, { ...value, quantity }] as const;
      })
      .filter(
        ([id, value]) =>
          id !== policy.locationId &&
          value.quantity > 0n &&
          (!input.transferSourceLocationId ||
            id === input.transferSourceLocationId),
      )
      .map(([locationId, value]) => {
        const rule = input.transferPacks;
        const group =
          locationId === rule?.originId &&
          policy.locationId === rule.destinationId
            ? rule.quantities.get(policy.itemId)
            : undefined;
        return {
          locationId,
          locationName: value.name,
          availableQuantity: six(value.quantity),
          ...(group
            ? {
                transferPackQuantity: group.pack,
                countedPackQuantity: group.counted,
              }
            : {}),
        };
      });
    const shortfall = integer(policy.targetQuantity) - available;
    let remaining = shortfall;
    let completePackUnavailable = false;
    const sources = candidateSources.filter((source) => {
      let available = integer(source.availableQuantity);
      if (source.transferPackQuantity) {
        const retained = input.policies.find(
          (p) =>
            p.enabled &&
            p.itemId === policy.itemId &&
            p.locationId === source.locationId,
        );
        if (retained) available -= integer(retained.targetQuantity);
        if (source.countedPackQuantity !== undefined) {
          const counted = integer(source.countedPackQuantity);
          if (counted < available) available = counted;
        }
      }
      const quantity = suggestedTransfer(
        remaining,
        available,
        source.transferPackQuantity,
      );
      if (source.transferPackQuantity && quantity === 0n && remaining > 0n) {
        completePackUnavailable = true;
        return false;
      }
      remaining -= quantity;
      return true;
    });
    const unverifiedSourceStock =
      input.transferSourceLocationId &&
      input.transferSourceLocationId !== policy.locationId &&
      (physical?.get(input.transferSourceLocationId) ?? 0n) >
        (locations?.get(input.transferSourceLocationId)?.quantity ?? 0n);
    const suggested = sources.length ? shortfall - remaining : shortfall;
    alerts.push({
      id: policy.id,
      itemId: policy.itemId,
      itemName: policy.itemName,
      baseUnit: policy.baseUnit,
      locationId: policy.locationId,
      locationName: policy.locationName,
      minimumQuantity: policy.minimumQuantity,
      targetQuantity: policy.targetQuantity,
      preparationMinutes: policy.preparationMinutes,
      kind: sources.length
        ? "transfer"
        : preparation.has(policy.itemId)
          ? "production"
          : "purchase",
      severity: available === 0n ? "empty" : "low",
      availableQuantity: six(available),
      suggestedQuantity: six(suggested),
      sources,
      ...(unverifiedSourceStock ? { unverifiedSourceStock: true } : {}),
      ...(completePackUnavailable ? { completePackUnavailable: true } : {}),
      activeProduction:
        orders.get(`${policy.itemId}:${policy.locationId}`) ?? [],
    });
  }
  return alerts.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "empty" ? -1 : 1) ||
      a.locationName.localeCompare(b.locationName) ||
      a.itemName.localeCompare(b.itemName),
  );
}
