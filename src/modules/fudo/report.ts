import { z } from "zod";
import { rowInput, paymentInput, defaultPayments } from "./payments";
import { cents, integer, roundedDivision } from "@/modules/inventory/decimal";
import { vatRates } from "@/modules/pricing/amounts";

const text = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^[^\u0000-\u001f]+$/);
export const reportInput = z
  .object({
    kind: z.enum(["products", "sales"]),
    rows: z.array(rowInput).min(1).max(15000),
    payments: paymentInput.optional(),
  })
  .strict()
  .refine(({ kind, rows, payments }) => {
    if (kind !== "sales") return !payments;
    const dates = new Set(rows.map((r) => r.day));
    return (
      rows.every((r) => /^([01]\d|2[0-3]):00$/.test(r.name)) &&
      (!payments || payments.rows.every((r) => dates.has(r.day)))
    );
  });
// A single Fudo export owns the historical basis. It must never become a
// catalog alias or get picked up by stock and purchasing as a recipe.
const historyInput = z
  .object({
    cost: z
      .string()
      .regex(/^(?:0|[1-9]\d{0,11})\.\d{6}$/)
      .refine((s) => s !== "0.000000"),
    vatRate: z.enum(vatRates),
    estimated: z.boolean(),
    note: text.optional(),
  })
  .strict();
export type HistoricalCost = z.infer<typeof historyInput>;
export const mappingInput = z
  .array(
    z
      .object({
        name: text,
        id: z.union([z.uuid(), z.literal("")]),
        history: historyInput.optional(),
      })
      .strict()
      .refine((link) => !link.history || !link.id),
  )
  .max(1000);
export type Report = z.infer<typeof reportInput>;
export type Mapping = z.infer<typeof mappingInput>;
export type ReportHeader = {
  id: string;
  kind: Report["kind"];
  from: string;
  to: string;
  units: number;
  amount: number;
  revision: number;
};
export type SavedReport = {
  header: ReportHeader;
  report: Report;
  links: Mapping;
};

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
function isoDay(raw: string) {
  if (/^\d{5}$/.test(raw))
    return new Date((Number(raw) - 25569) * 86400000)
      .toISOString()
      .slice(0, 10);
  const parts = raw.match(/^(\d\d?)\/(\d\d?)\/(\d{4})$/);
  return parts
    ? [parts[3], parts[2].padStart(2, "0"), parts[1].padStart(2, "0")].join("-")
    : raw;
}
function parseCents(raw: string) {
  const value = raw.replace(/^\$\s*/, "");
  const s = /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value)
    ? value.replaceAll(".", "").replace(",", ".")
    : value;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [units, fraction = ""] = s.split(".");
  return 100 * Number(units) + Number(fraction.padEnd(2, "0"));
}
export function parseFudoRows(sheet: string[][], methods?: string[][]): Report {
  const headers = (sheet[0] ?? []).map(normalize);
  const date = headers.indexOf("fecha");
  const kind = headers.includes("producto") ? "products" : "sales";
  const [key, units, amount] = (
    kind === "products"
      ? ["producto", "cantidades vendidas", "monto total"]
      : ["hora", "cantidad de ventas", "ventas"]
  ).map((h) => headers.indexOf(h));
  if ([date, key, units, amount].some((i) => i < 0))
    throw new Error(
      "Usá el reporte de Productos con Detalle o el de Ventas con Evolución de ventas.",
    );
  const rows = sheet.slice(1).flatMap((row, index) => {
    if (!row.some((v) => v?.trim())) return [];
    const value = (i: number) => row[i]?.trim() ?? "";
    const label = value(key);
    const name =
      kind === "products"
        ? label
        : /^([01]?\d|2[0-3])$/.test(label)
          ? label.padStart(2, "0") + ":00"
          : "";
    const line = {
      name,
      day: isoDay(value(date)),
      units: /^\d+$/.test(value(units)) ? Number(value(units)) : 0,
      amount: parseCents(value(amount)),
    };
    if (!reportInput.safeParse({ kind, rows: [line] }).success)
      throw new Error(
        "Revisá fecha, producto u hora, cantidad e importe de la fila " +
          (index + 2) +
          ". No se cargó el informe.",
      );
    return [line];
  });
  if (!rows.length || rows.length > 15000)
    throw new Error("Elegí un período con entre 1 y 15.000 filas de detalle.");
  if (
    kind === "sales" &&
    methods &&
    methods.slice(1).some((r) => r.some((v) => v?.trim()))
  ) {
    const header = methods[0].map(normalize);
    const [day, method, gross, count] = [
      "fecha",
      "medio de pago",
      "ventas",
      "cantidad de ventas",
    ].map((k) => header.indexOf(k));
    if ([day, method, gross, count].some((i) => i < 0))
      throw new Error(
        "Revisá los encabezados de Medios de pago en el Excel de Ventas.",
      );
    const details = methods.slice(1).flatMap((r, i) => {
      if (!r.some((v) => v?.trim())) return [];
      const val = (n: number) => r[n]?.trim() ?? "";
      const parsed = rowInput.safeParse({
        day: isoDay(val(day)),
        name: val(method),
        amount: parseCents(val(gross)),
        units: /^\d+$/.test(val(count)) ? Number(val(count)) : 0,
      });
      if (!parsed.success)
        throw new Error("Revisá la fila " + (i + 2) + " de Medios de pago.");
      return [parsed.data];
    });
    const report = reportInput.safeParse({
      kind,
      rows,
      payments: defaultPayments(details),
    });
    if (!report.success)
      throw new Error(
        "Revisá las fechas y los medios de pago. Deben corresponder al mismo informe de Ventas.",
      );
    return report.data;
  }
  return { kind, rows };
}
type Group = { name: string; units: number; amount: number };
export type PeriodGroup = Group & { link?: string; history?: HistoricalCost };
export function summarizeReport(report: Report, from = "", to = "") {
  const dates = new Map<string, Group>(),
    names = new Map<string, Group>();
  function add(map: Map<string, Group>, name: string, row: Group) {
    const item = map.get(name) ?? { name, amount: 0, units: 0 };
    item.units += row.units;
    item.amount += row.amount;
    map.set(name, item);
  }
  let amount = 0,
    units = 0;
  for (const row of report.rows) {
    if (row.day < from || (to && row.day > to)) continue;
    add(dates, row.day, row);
    add(names, row.name, row);
    amount += row.amount;
    units += row.units;
  }
  const daily = [...dates.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const groups = [...names.values()].sort(
    (a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "es"),
  );
  return {
    from: daily[0]?.name ?? "",
    to: daily.at(-1)?.name ?? "",
    amount,
    units,
    days: dates.size,
    groups,
    daily,
  };
}
export function matchProducts(
  groups: PeriodGroup[],
  options: { id: string; name: string }[],
  links: Mapping,
) {
  const index = new Map<string, string>(),
    ids = new Set(options.map((p) => p.id));
  for (const p of options) {
    const k = normalize(p.name);
    index.set(k, index.has(k) ? "" : p.id);
  }
  const custom = new Map(links.map((l) => [l.name, l]));
  return groups.map((g) => {
    const saved = g.link === undefined ? custom.get(g.name) : undefined;
    const history = g.history ?? saved?.history;
    const candidate = g.link ?? saved?.id ?? index.get(normalize(g.name)) ?? "";
    return {
      ...g,
      history,
      id: !history && ids.has(candidate) ? candidate : "",
    };
  });
}
export type QuotedProduct = {
  id: string;
  cost: string | null;
  suggested: string | null;
};
export function salesImpact(
  groups: (PeriodGroup & { id: string })[],
  quotes: QuotedProduct[],
) {
  const byId = new Map(quotes.map((p) => [p.id, p]));
  let covered = 0,
    gross = 0n,
    cost = 0n,
    priced = 0,
    suggested = 0n,
    base = 0n;
  for (const g of groups) {
    const quote = g.history ? undefined : byId.get(g.id);
    const unitCost = g.history?.cost ?? quote?.cost;
    if (!unitCost) continue;
    covered += g.units;
    gross += BigInt(g.amount);
    cost += integer(unitCost) * BigInt(g.units);
    if (!quote?.suggested) continue;
    priced += g.units;
    base += BigInt(g.amount);
    suggested += integer(quote.suggested) * BigInt(g.units);
  }
  return {
    covered,
    priced,
    gross: covered ? cents(gross) : null,
    cost: covered ? cents(roundedDivision(cost, 10000n)) : null,
    suggested: priced ? cents(suggested) : null,
    baseline: priced ? cents(base) : null,
    difference: priced ? cents(suggested - base) : null,
  };
}
