import { z } from "zod";
import { cents, roundedDivision } from "../inventory/decimal";
import { shiftDay } from "../pricing/consumption-control";
import { AppError } from "@/lib/errors";
import {
  summarizeReport,
  type Mapping,
  type Report,
  type PeriodGroup,
} from "./report";

import { paymentSummary, type TerminalSettings } from "./payments";
export const periods = {
  month: "Mes actual",
  previous: "Mes anterior",
  "7d": "Últimos 7 días",
  "30d": "Últimos 30 días",
  custom: "Personalizado",
} as const;
export type PeriodKey = keyof typeof periods;
export type PeriodRequest = { period: string; from?: string; to?: string };
export type MonthCost = {
  month: string;
  amount: string;
  source: "actual" | "budget";
};
export type ReportSource = Report & { links: Mapping };

export function periodBounds(today: string, input: PeriodRequest) {
  let to = today;
  let from = today.slice(0, 7) + "-01";
  switch (input.period) {
    case "month":
      break;
    case "previous":
      to = shiftDay(from, -1);
      from = to.slice(0, 7) + "-01";
      break;
    case "7d":
    case "30d":
      from = shiftDay(today, input.period === "7d" ? -6 : -29);
      break;
    case "custom":
      from = input.from ?? "";
      to = input.to ?? "";
      break;
    default:
      throw new AppError("VALIDATION", "Elegí un período válido.", 400);
  }
  if (
    !z.iso.date().safeParse(from).success ||
    !z.iso.date().safeParse(to).success ||
    from < "0001-01-01" ||
    from > to ||
    to > today ||
    Date.parse(to) - Date.parse(from) > 365 * 86400000
  )
    throw new AppError(
      "VALIDATION",
      "Elegí fechas en orden, hasta hoy y un máximo de 366 días.",
      400,
    );
  return { from, to, today };
}

// Exports arrive newest first. A correction replaces a complete day for its
// report type. Keep the mapping of the export that supplied each product.
export function summarizePeriod(
  bounds: ReturnType<typeof periodBounds>,
  reports: ReportSource[],
  costs: MonthCost[],
  settings?: TerminalSettings,
) {
  const { from, to } = bounds;
  const products = new Map<string, ReportSource>();
  const sales = new Map<string, ReportSource>();
  const sold = new Map<string, PeriodGroup>();
  const tickets: Report["rows"] = [];
  for (const report of new Set(reports)) {
    const days = report.kind === "sales" ? sales : products;
    const links = new Map(report.links.map((l) => [l.name, l]));
    for (const row of report.rows) {
      if (row.day < from || row.day > to) continue;
      if (!days.has(row.day)) days.set(row.day, report);
      if (days.get(row.day) !== report) continue;
      if (report.kind === "sales") {
        tickets.push(row);
        continue;
      }
      const mapping = links.get(row.name);
      const link = mapping?.id;
      const history = mapping?.history;
      const key = JSON.stringify([row.name, link, history]);
      const group = sold.get(key) ?? {
        name: row.name,
        units: 0,
        amount: 0,
        link,
        history,
      };
      group.units += row.units;
      group.amount += row.amount;
      sold.set(key, group);
    }
  }
  const daily = summarizeReport({ kind: "sales", rows: tickets });
  const groups = [...sold.values()].sort((a, b) => b.amount - a.amount);
  const productDates = [...products.keys()].sort();
  const salesDates = daily.daily.map((r) => r.name);
  const sameDays =
    productDates.length > 0 &&
    productDates.length === salesDates.length &&
    productDates.every((day, i) => day === salesDates[i]);
  const recorded = daily.units
    ? {
        from: daily.from,
        to: daily.to,
        tickets: daily.units,
        gross: cents(BigInt(daily.amount)),
        ticket: cents(
          roundedDivision(BigInt(daily.amount), BigInt(daily.units)),
        ),
      }
    : null;
  return {
    ...bounds,
    productDates,
    salesDates,
    ...(sales.size
      ? { payments: paymentSummary(sales, settings) ?? undefined }
      : {}),
    costs,
    calendarDays: 1 + (Date.parse(to) - Date.parse(from)) / 86400000,
    days: productDates.length,
    gross: cents(groups.reduce((sum, g) => sum + BigInt(g.amount), 0n)),
    units: groups.reduce((sum, g) => sum + g.units, 0),
    groups,
    links: [] as Mapping,
    trend: daily.daily.map((d) => ({
      day: d.name,
      gross: cents(BigInt(d.amount)),
      tickets: d.units,
    })),
    recorded,
    tickets: sameDays ? (recorded?.tickets ?? null) : null,
    ticket: sameDays && daily.amount ? (recorded?.ticket ?? null) : null,
  };
}
export type SalesPeriod = ReturnType<typeof summarizePeriod>;
