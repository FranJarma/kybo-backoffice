import { z } from "zod";

const commercialDate = z.iso
  .date({ error: "Ingresá una fecha comercial válida." })
  .refine((value) => !value.startsWith("0000"), {
    error: "Ingresá una fecha comercial válida.",
  });

export function salesRangeIssue(from?: string, to?: string) {
  if (!from || !to) return "Completá ambas fechas.";
  if (
    !commercialDate.safeParse(from).success ||
    !commercialDate.safeParse(to).success
  )
    return "Ingresá una fecha comercial válida.";
  return from > to
    ? "La fecha desde debe ser anterior o igual a la fecha hasta."
    : "";
}

export const salesListSchema = z
  .strictObject({
    origin: z.enum(["counter", "table", "delivery"]).optional(),
    status: z.enum(["open", "closed", "cancelled"]).optional(),
    date: commercialDate.optional(),
    dateFrom: commercialDate.optional(),
    dateTo: commercialDate.optional(),
    dateRange: z
      .literal("all", { error: "Revisá el rango de fechas." })
      .optional(),
    q: z.string().max(160).default(""),
    offset: z.number().int().min(0).max(1_000_000).default(0),
  })
  .superRefine((input, ctx) => {
    const { date, dateFrom, dateTo, dateRange } = input;
    const hasRange = dateFrom !== undefined || dateTo !== undefined;
    let message = "";
    if (
      (date !== undefined && (hasRange || dateRange)) ||
      (dateRange && hasRange)
    )
      message = "Elegí una sola modalidad de fechas.";
    else if (hasRange) message = salesRangeIssue(dateFrom, dateTo);
    if (message) ctx.addIssue({ code: "custom", message });
  });

export function salesQueryInput(query: Pick<URLSearchParams, "get">) {
  const offset = query.get("offset");
  return {
    origin: query.get("origin") || undefined,
    status: query.get("status") || undefined,
    date: query.get("date") ?? undefined,
    dateFrom: query.get("dateFrom") ?? undefined,
    dateTo: query.get("dateTo") ?? undefined,
    dateRange: query.get("dateRange") ?? undefined,
    q: query.get("q") ?? "",
    offset: offset === null ? 0 : /^\d+$/.test(offset) ? Number(offset) : NaN,
  };
}

export function salesDateBounds(
  input: {
    date?: string;
    dateRange?: string;
    dateFrom?: string;
    dateTo?: string;
  },
  today: string,
) {
  if (input.dateRange === "all") return {};
  if (input.dateFrom !== undefined || input.dateTo !== undefined)
    return { dateFrom: input.dateFrom, dateTo: input.dateTo };
  return { dateFrom: input.date ?? today, dateTo: input.date ?? today };
}
