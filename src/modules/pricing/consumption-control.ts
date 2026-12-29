import type { CountThresholds } from "@/modules/daily-inventory/types";
import { recommendedThresholds } from "@/modules/daily-inventory/thresholds";
import { expandUsage } from "@/modules/fudo/consumption";
import {
  matchProducts,
  type Mapping,
  type Report,
} from "@/modules/fudo/report";
import {
  cents,
  integer,
  roundedDivision,
  six,
  SCALE,
} from "@/modules/inventory/decimal";
import { factor, type Invoice } from "./invoices";
import { costRecipe } from "./recipe-analysis";
import { unitLabel, type Ingredient } from "./shipments";

export type Reading = {
  id: string;
  day: string;
  phase: "opening" | "closing";
  qty: string | null;
  station: boolean;
  unit: string;
  thresholds: CountThresholds | null;
  movements: Record<string, string>;
};
type Dates = { from: string; to: string };
export const shiftDay = (date: string, offset: number) =>
  new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10);
const boundary = (r: Reading) =>
  r.phase === "opening" ? r.day : shiftDay(r.day, 1);
const valid = (r: Reading) => !r.station && r.qty !== null;

// Closing Monday and opening Tuesday describe the same day boundary.
// Prefer the opening for the start and the closing for the end.
export function countIntervals(readings: Reading[], range?: Dates) {
  const byItem = new Map<string, Map<string, Reading[]>>();
  for (const r of readings) {
    const dates = byItem.get(r.id) ?? new Map<string, Reading[]>();
    const key = boundary(r);
    if (range && key !== range.from && key !== shiftDay(range.to, 1)) continue;
    dates.set(key, [...(dates.get(key) ?? []), r]);
    byItem.set(r.id, dates);
  }
  return [...byItem].map(([id, dates]) => {
    const days = [...dates.keys()].sort();
    const pick = (key: string | undefined, phase: Reading["phase"]) => {
      const matches = key ? dates.get(key) : undefined;
      return (
        matches?.find((r) => valid(r) && r.phase === phase) ??
        matches?.find(valid) ??
        matches?.[0] ??
        null
      );
    };
    const start = range?.from ?? days.at(-2) ?? days.at(-1);
    const end = range
      ? shiftDay(range.to, 1)
      : days.length > 1
        ? days.at(-1)
        : undefined;
    const first = pick(start, "opening"),
      last = pick(end, "closing");
    return {
      id,
      first,
      last,
      from: start!,
      to: end ? shiftDay(end, -1) : null,
    };
  });
}
type Interval = ReturnType<typeof countIntervals>[number];

export function measureCounts(intervals: Interval[], invoices: Invoice[]) {
  const purchases = new Map<
    string,
    { day: string; unit: string; qty: string; historical: boolean }[]
  >();
  for (const inv of invoices) {
    if (inv.kind === "expense") continue;
    for (const l of inv.lines) {
      const lines = purchases.get(l.itemId) ?? [];
      lines.push({
        day: inv.day,
        unit: l.unit,
        qty: l.baseQuantity,
        historical: inv.kind === "historical",
      });
      purchases.set(l.itemId, lines);
    }
  }
  return intervals.map(({ id, first, last, from, to }) => {
    const unit = first?.unit ?? last!.unit;
    const lines = (purchases.get(id) ?? []).filter(
      (l) => l.day >= from && to && l.day <= to,
    );
    const bought = lines.reduce((n, l) => n + integer(l.qty), 0n);
    const physical = lines.reduce(
      (n, l) => n + (l.historical ? 0n : integer(l.qty)),
      0n,
    );
    const movement = (key: string) =>
      integer(last?.movements[key] ?? "0") -
      integer(first?.movements[key] ?? "0");
    const problem =
      first?.station || last?.station
        ? "Solo estación"
        : !first
          ? "Falta inicio"
          : !last
            ? "Falta otro conteo"
            : !valid(first) || !valid(last)
              ? "Conteo incompleto"
              : first.unit !== last.unit || lines.some((l) => l.unit !== unit)
                ? "Revisar unidades"
                : "";
    const made = movement("production") > 0n ? movement("production") : 0n;
    // Physical counts already reflect every outflow. Never subtract sales,
    // transfers between locations, book adjustments or waste a second time.
    const used = problem
      ? null
      : integer(first!.qty!) + bought + made - integer(last!.qty!);
    const point = (r: Reading | null) =>
      r ? { day: r.day, phase: r.phase, qty: valid(r) ? r.qty : null } : null;
    return {
      id,
      unit,
      from,
      to,
      first: point(first),
      last: point(last),
      thresholds: last?.thresholds ?? null,
      bought: six(bought),
      made: problem ? null : six(made),
      waste: problem ? null : six(-movement("waste")),
      internal: problem ? null : six(-movement("internal_use")),
      used: used !== null && used >= 0n ? six(used) : null,
      problem:
        problem ||
        (used !== null && used < 0n
          ? "Revisar ingresos"
          : physical !== movement("receipt")
            ? "Revisar fechas de recepción"
            : ""),
    };
  });
}

type ProductReport = Dates & { rows: Report["rows"]; links: Mapping };
// Reports are ordered newest first. Never sum two exports of the same day.
export function reportDays(reports: ProductReport[], from: string, to: string) {
  const days = new Map<
    string,
    { name: string; units: number; link?: string }[]
  >();
  for (const report of reports) {
    const links = new Map(report.links.map((x) => [x.name, x.id]));
    const current = new Map<
      string,
      { name: string; units: number; link?: string }[]
    >();
    for (const r of report.rows) {
      if (r.day < from || r.day > to || days.has(r.day)) continue;
      const rows = current.get(r.day) ?? [];
      rows.push({ name: r.name, units: r.units, link: links.get(r.name) });
      current.set(r.day, rows);
    }
    for (const [day, rows] of current) days.set(day, rows);
  }
  // Empty dates inside an export may be holidays. They count only after
  // explicit confirmation. Never offer dates outside the imported range.
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    if (!days.has(day) && reports.some((r) => r.from < day && day < r.to))
      days.set(day, []);
  }
  return [...days].map(([day, rows]) => ({ day, rows }));
}
export type ConsumptionInput = {
  today: string;
  catalog: string[];
  measurements: ReturnType<typeof measureCounts>;
  days: ReturnType<typeof reportDays>;
  latestReport: string | null;
};
const absolute = (v: bigint) => (v < 0n ? -v : v);
const signed = (v: bigint, d: bigint) =>
  v < 0n ? -roundedDivision(-v, d) : roundedDivision(v, d);

export function compareConsumption(
  input: ConsumptionInput,
  items: Ingredient[],
  results: Parameters<typeof expandUsage>[1],
  rates: Map<string, string | null>,
  closed: readonly string[] = [],
) {
  const catalog = new Set(input.catalog);
  const byId = new Map(input.measurements.map((m) => [m.id, m]));
  const products = results.map((r) => r.product);
  const daily = input.days
    .filter((d) => d.rows.length > 0 || closed.includes(d.day))
    .map(({ day, rows }) => ({
      day,
      sales: matchProducts(
        rows.map((r) => ({ ...r, amount: 0 })),
        products,
        rows.flatMap((r) =>
          r.link === undefined ? [] : [{ name: r.name, id: r.link }],
        ),
      ),
    }));
  const cup = items.find((i) => i.pack === "cup"),
    lid = items.find((i) => i.pack === "lid");
  function demand(from: string, to: string) {
    const days = daily.filter((d) => d.day >= from && d.day <= to);
    const sales = new Map<
      string,
      { id: string; name: string; units: number }
    >();
    for (const s of days.flatMap((d) => d.sales)) {
      const k = JSON.stringify([s.id, s.name]);
      const existing = sales.get(k);
      if (existing) existing.units += s.units;
      else sales.set(k, { ...s });
    }
    const expanded = expandUsage([...sales.values()], results, items);
    const totals = new Map([...expanded.totals, ...expanded.preparations]);
    if (cup && lid && totals.has(cup.id) && !totals.has(lid.id))
      totals.set(lid.id, totals.get(cup.id)!);
    const missingDays =
      (Date.parse(to) - Date.parse(from)) / 86400000 + 1 - days.length;
    return {
      totals,
      missingDays,
      skipped: expanded.skipped,
      days: days.length,
    };
  }
  const cache = new Map<string, ReturnType<typeof demand>>();
  const costs = costRecipe(
    items.map((i) => ({ itemId: i.id, quantity: "1.000000" })),
    items,
    rates,
  );
  const unitCosts = new Map(costs.lines.map((l) => [l.itemId, l.unitCost]));
  return items
    .filter((i) => catalog.has(i.id))
    .map((item) => {
      const m = byId.get(item.id);
      const scale = factor(item.unit);
      const quantity = (n: bigint | null) =>
        n === null ? null : six(signed(n, scale));
      const convert = (v?: string | null) =>
        v == null ? null : quantity(integer(v));
      const mismatch = m && m.unit !== item.unit;
      const used = m?.used && !mismatch ? integer(m.used) : null;
      let theory: ReturnType<typeof demand> | undefined;
      if (m?.to && m.first && m.last) {
        const key = m.from + "|" + m.to;
        theory = cache.get(key) ?? demand(m.from, m.to);
        cache.set(key, theory);
      }
      const partial =
        !!theory && (theory.missingDays > 0 || theory.skipped.length > 0);
      const modeled = theory?.totals.get(item.id);
      const expected = theory?.days ? (modeled ?? (partial ? null : 0n)) : null;
      const flavor =
        item.pack === "frozenFruit" ||
        item.pack === "iceCream" ||
        item.pack === "pearls";
      const problem = !m
        ? "Sin conteos"
        : mismatch
          ? "Revisar unidades"
          : m.problem ||
            (!theory?.days
              ? "Falta Fudo"
              : theory.missingDays
                ? "Faltan días de Fudo"
                : theory.skipped.length
                  ? "Faltan vínculos o recetas"
                  : "");
      const diff =
        used === null || expected === null || problem ? null : used - expected;
      const pct =
        diff === null || !expected
          ? null
          : cents(signed(diff * 10000n, expected));
      const price = unitCosts.get(item.id);
      const delta =
        diff === null || price == null
          ? null
          : cents(signed(integer(price) * diff, 10000n * SCALE));
      const limits =
        m?.thresholds ?? recommendedThresholds(item.name, item.unit);
      let level: "pending" | "normal" | "warning" | "critical" | "estimate" =
        "pending";
      if (diff !== null && expected !== null) {
        const n = absolute(diff) * 100n * SCALE;
        level = flavor
          ? "estimate"
          : (limits.criticalQuantity !== null &&
                absolute(diff) >= integer(limits.criticalQuantity) &&
                diff !== 0n) ||
              n > expected * integer(limits.criticalPercent)
            ? "critical"
            : n > expected * integer(limits.normalPercent)
              ? "warning"
              : "normal";
      }
      return {
        id: item.id,
        name: item.name,
        unit: unitLabel(item.unit),
        level,
        problem,
        flavor,
        limits,
        from: m?.from,
        to: m?.to,
        opening: m?.first,
        closing: m?.last,
        first: convert(m?.first?.qty),
        last: convert(m?.last?.qty),
        bought: m?.first && m.last ? convert(m.bought) : null,
        waste: convert(m?.waste),
        internal: convert(m?.internal),
        made: convert(m?.made),
        used: quantity(used),
        expected: quantity(expected),
        diff: quantity(diff),
        pct,
        delta,
        partial,
        skipped: theory?.skipped ?? [],
        missingDays: theory?.missingDays ?? 0,
        criticalQty: convert(limits.criticalQuantity),
        kit: item.pack === "lid" && !!cup && rates.has(cup.id),
      };
    });
}
export type ConsumptionRow = ReturnType<typeof compareConsumption>[number];
