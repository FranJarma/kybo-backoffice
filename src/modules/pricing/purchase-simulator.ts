import { expandUsage } from "../fudo/consumption";
import {
  cents,
  integer,
  roundedDivision,
  SCALE,
  six,
} from "../inventory/decimal";
import type { getSupplyInputs } from "../fudo/service";
import { percentInput } from "./recommend";
import {
  readAmount,
  unitLabel,
  type CostSettings,
  type Ingredient,
} from "./shipments";

export type SupplyInputs = Awaited<ReturnType<typeof getSupplyInputs>>;
export type WeeklyPlan = {
  sales: Parameters<typeof expandUsage>[0];
  results: Parameters<typeof expandUsage>[1];
  items: Ingredient[];
  rates: Map<string, string | null>;
  settings: CostSettings;
  inputs: SupplyInputs;
  expected: string;
  buffer: string;
  useStock: boolean;
  edits: Record<string, { stock?: string; pack?: string }>;
};
const toText = (value: bigint, scale: bigint) =>
  six(roundedDivision(value, scale))
    .replace(/\.?0+$/, "")
    .replace(".", ",");
const amount = (qty: bigint, rate: bigint) =>
  roundedDivision(qty * rate, SCALE * 10000n);

export function weeklyPurchases({
  sales,
  results,
  items,
  rates,
  settings,
  inputs,
  expected,
  buffer,
  useStock,
  edits,
}: WeeklyPlan) {
  const sold = sales.reduce((n, s) => n + s.units, 0);
  const extra = percentInput(buffer);
  if (
    !sold ||
    !/^\d{1,7}$/.test(expected) ||
    Number(expected) < 1 ||
    extra === null
  )
    return null;
  const scale = { numerator: BigInt(expected), denominator: BigInt(sold) };
  const base = expandUsage(sales, results, items, scale);
  const availability = new Map(inputs.map((i) => [i.id, integer(i.available)]));
  const need =
    useStock || Number(extra) > 0
      ? expandUsage(
          sales,
          results,
          items,
          {
            numerator: scale.numerator * (10000n + integer(extra)),
            denominator: scale.denominator * 10000n,
          },
          useStock ? availability : undefined,
        )
      : base;
  const meta = new Map(inputs.map((i) => [i.id, i]));
  const rate = (i: Ingredient) => (rates.has(i.id) ? rates.get(i.id) : i.cost);
  const byItem = new Map(items.map((i) => [i.id, i]));
  const cup = items.find((i) => i.pack === "cup");
  const lid = items.find((i) => i.pack === "lid");
  const kit = cup && rates.has(cup.id) && base.totals.has(cup.id);
  const paired = !!(
    kit &&
    lid &&
    base.totals.get(lid.id) === base.totals.get(cup.id)
  );
  const pearls = items.filter((i) => i.pack === "pearls");
  const box = settings.importCosts?.find((c) => c.mode === "box");
  const boxKg = box && readAmount(box.kgPerBox, 6, true);
  const pool =
    !!boxKg &&
    pearls.length > 0 &&
    pearls.every((i) => i.unit === "g" && rate(i) === rate(pearls[0]));
  const combined = "all-pearls";
  const packFor = (i: Ingredient) => {
    if (i.pack === "pearls" && pool && boxKg) return integer(boxKg) * 1000n;
    // Dedicated import quotes describe one purchasing lot, including both
    // cartons when cups and lids ship separately. Freight is already in rate.
    if (
      (i.pack === "cup" || i.pack === "straw") &&
      settings.importCosts?.some(
        (c) => c.itemId === i.id && c.mode === "shipment",
      )
    ) {
      const line = settings.shipments.find(
        (s) => s.lines.length === 1 && s.lines[0].itemId === i.id,
      )?.lines[0];
      const pack = line && readAmount(line.quantity, 6, true);
      if (pack) return integer(pack);
    }
    const qty = meta.get(i.id)?.size;
    return qty ? integer(qty) : null;
  };
  const grouped = new Map<string, Ingredient>();
  for (const id of base.totals.keys()) {
    const item = byItem.get(id)!;
    if ((item.pack === "lid" && paired) || meta.get(id)?.purchasable === false)
      continue;
    grouped.set(pool && item.pack === "pearls" ? combined : id, item);
  }
  let cost = 0n,
    spend = 0n,
    missing = 0,
    unpricedPurchases = 0,
    invalid = 0;
  const rows = Array.from(grouped, ([id, item]) => {
    const group = id === combined ? pearls : [item];
    const sum = (map: Map<string, bigint>) =>
      group.reduce((n, i) => n + (map.get(i.id) ?? 0n), 0n);
    const usage = sum(base.totals);
    const target = sum(need.totals);
    const unit = unitLabel(item.unit);
    const factor = item.unit === "unit" ? 1n : 1000n;
    const price = rate(item);
    const value = price == null ? null : integer(price);
    const original = packFor(item);
    const available = sum(availability);
    const stock =
      paired &&
      item.pack === "cup" &&
      lid &&
      (availability.get(lid.id) ?? 0n) < available
        ? (availability.get(lid.id) ?? 0n)
        : available;
    const edit = edits[id];
    const stockText = edit?.stock ?? toText(stock, factor);
    const packText = edit?.pack ?? (original ? toText(original, factor) : "");
    const parse = (v: string, positive: boolean) => {
      const qty = readAmount(v, 6, positive);
      if (!qty) return null;
      const raw = integer(qty) * factor;
      return item.unit === "unit" && raw % SCALE !== 0n ? null : raw;
    };
    const pack = packText.trim()
      ? parse(packText, true)
      : original
        ? null
        : SCALE;
    const onHand = useStock
      ? edit?.stock === undefined
        ? stock
        : parse(stockText, false)
      : 0n;
    const error =
      pack === null
        ? "Revisá el tamaño del envase"
        : onHand === null
          ? "Revisá el stock"
          : !meta.has(item.id)
            ? "Actualizá los insumos"
            : "";
    const gap = onHand !== null && onHand < target ? target - onHand : 0n;
    const packs = pack !== null && !error ? (gap + pack - 1n) / pack : null;
    const buy = packs !== null && pack !== null ? packs * pack : null;
    const subtotal =
      buy === 0n
        ? 0n
        : buy === null || value === null
          ? null
          : amount(buy, value);
    const consumed = value === null ? null : amount(usage, value);
    if (error) invalid++;
    if (value === null) missing++;
    if (subtotal === null && !error) unpricedPurchases++;
    cost += consumed ?? 0n;
    spend += subtotal ?? 0n;
    const name =
      id === combined
        ? "Perlas explosivas · todos los sabores"
        : kit && item.pack === "cup"
          ? "Vaso de 500 ml con tapa"
          : item.name;
    return {
      id,
      name,
      simulatedFlavor:
        item.pack === "frozenFruit" ||
        item.pack === "iceCream" ||
        (item.pack === "pearls" && !pool),
      unit,
      stockText,
      packText,
      error,
      usage: six(roundedDivision(usage, factor)),
      target: six(roundedDivision(target, factor)),
      packs: packText.trim() && packs !== null ? packs.toString() : null,
      buy: buy === null ? null : six(roundedDivision(buy, factor)),
      perUnit: value === null ? null : six(value * factor),
      spend: subtotal === null ? null : cents(subtotal),
      cost: consumed === null ? null : cents(consumed),
      reference: !rates.has(item.id) && item.source === "reference",
    };
  });
  return {
    rows,
    covered: base.covered,
    skipped: base.skipped,
    sold,
    cost: cents(cost),
    spend: cents(spend),
    missing,
    unpricedPurchases,
    invalid,
    partial: base.covered < sold || rows.length === 0,
  };
}
