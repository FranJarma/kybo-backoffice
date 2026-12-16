import { z } from "zod";
import type { CountHistoryRange, CountHistoryRow } from "./types";

const date = z.iso.date().refine((value) => !value.startsWith("0000"));
export const historyRangeSchema = z
  .object({ dateFrom: date, dateTo: date })
  .refine(({ dateFrom, dateTo }) => dateFrom <= dateTo, {
    message: "La fecha desde debe ser anterior o igual a la fecha hasta.",
  });

export function recentHistoryRange(
  today: string,
  days = 30,
): CountHistoryRange {
  const from = new Date(today + "T00:00:00Z");
  from.setUTCDate(from.getUTCDate() - days + 1);
  return { dateFrom: from.toISOString().slice(0, 10), dateTo: today };
}

export function historyRangeFromQuery(
  query: Pick<URLSearchParams, "get">,
  today: string,
): CountHistoryRange {
  const defaults = recentHistoryRange(today);
  const parsed = historyRangeSchema.safeParse({
    dateFrom: query.get("dateFrom") ?? defaults.dateFrom,
    dateTo: query.get("dateTo") ?? defaults.dateTo,
  });
  return parsed.success ? parsed.data : defaults;
}

export function historyRowsMatching(
  rows: CountHistoryRow[],
  actorId: string,
  status: string,
  canReview: boolean,
) {
  return rows.filter((row) => {
    if (actorId && row.actorId !== actorId) return false;
    if (["normal", "warning", "critical", "uncompared"].includes(status))
      return row.result?.severity === status;
    if (!canReview) return true;
    const c = row.comparison;
    if (status === "different")
      return (
        !!c &&
        c.missingCount + c.excessCount + (c.possibleTransferCount ?? 0) > 0
      );
    if (status === "equal")
      return (
        !!c &&
        c.comparedCount > 0 &&
        c.uncomparedCount === 0 &&
        c.missingCount + c.excessCount + (c.possibleTransferCount ?? 0) === 0
      );
    return true;
  });
}
