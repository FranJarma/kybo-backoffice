import { AppError } from "@/lib/errors";
import { localSchedule } from "@/modules/production/schedule-time";
import type { CountSchedule, CountSchedulePolicy } from "./types";

function addDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
/** Repeated wall times use the later instant; a skipped time uses the first real
 * minute after the gap. Both rules avoid a premature opening deadline. */
function wallInstant(date: string, clock: string, zone: string): string {
  const wall = `${date}T${clock}`;
  const wanted = Date.parse(`${wall}:00Z`);
  const offsets = new Set<number>();
  for (let hour = -36; hour <= 36; hour += 6) {
    const instant = wanted + hour * 3_600_000;
    offsets.add(
      Date.parse(
        `${localSchedule(new Date(instant).toISOString(), zone)}:00Z`,
      ) - instant,
    );
  }
  const candidates = [...offsets].map((offset) => wanted - offset);
  const exact = candidates.filter(
    (instant) => localSchedule(new Date(instant).toISOString(), zone) === wall,
  );
  if (exact.length) return new Date(Math.max(...exact)).toISOString();
  // A DST gap is bounded by the candidate offsets. Do not shift the clock by
  // the gap length (02:30 must become 03:00, not an invented 03:30 deadline).
  const start = Math.min(...candidates),
    end = Math.max(...candidates);
  for (let instant = start; instant <= end; instant += 60_000) {
    const shown = localSchedule(new Date(instant).toISOString(), zone);
    if (shown > wall && shown.slice(0, 10) === date)
      return new Date(instant).toISOString();
  }
  throw new AppError(
    "COUNT_SCHEDULE_INVALID",
    "Revisá los horarios y la zona horaria del control.",
    409,
  );
}

export function deriveCountSchedule(
  policy: CountSchedulePolicy | null,
  now = new Date(),
): CountSchedule {
  const empty: CountSchedule = {
    openingDate: null,
    state: "disabled",
    required: false,
    mode: policy?.mode ?? "disabled",
    opensAt: null,
    deadlineAt: null,
    endsAt: null,
  };
  if (!policy || policy.mode === "disabled") return empty;
  if (
    !Number.isFinite(now.getTime()) ||
    !policy.effectiveFrom ||
    !policy.dayBoundary ||
    !policy.openingTime ||
    !policy.deadlineTime ||
    !policy.openingWeekdays.length
  )
    throw new AppError(
      "COUNT_SCHEDULE_INVALID",
      "Administración debe confirmar la jornada antes de activar el control.",
      409,
    );
  const local = localSchedule(now.toISOString(), policy.timeZone);
  const localDate = local.slice(0, 10);
  const boundaryAt = wallInstant(
    localDate,
    policy.dayBoundary,
    policy.timeZone,
  );
  const openingDate =
    now.getTime() < Date.parse(boundaryAt) ? addDate(localDate, -1) : localDate;
  if (
    openingDate < policy.effectiveFrom ||
    (policy.effectiveThrough && openingDate > policy.effectiveThrough)
  )
    return { ...empty, openingDate, state: "inactive" };
  const weekday = new Date(`${openingDate}T12:00:00Z`).getUTCDay() || 7;
  if (!policy.openingWeekdays.includes(weekday))
    return { ...empty, openingDate, state: "closed" };
  const clockDate = (value: string) =>
    value < policy.dayBoundary! ? addDate(openingDate, 1) : openingDate;
  const opensAt = wallInstant(
    clockDate(policy.openingTime),
    policy.openingTime,
    policy.timeZone,
  );
  const deadlineAt = wallInstant(
    clockDate(policy.deadlineTime),
    policy.deadlineTime,
    policy.timeZone,
  );
  return {
    openingDate,
    state: now.getTime() >= Date.parse(deadlineAt) ? "overdue" : "pending",
    required: true,
    mode: policy.mode,
    opensAt,
    deadlineAt,
    endsAt: wallInstant(
      addDate(openingDate, 1),
      policy.dayBoundary,
      policy.timeZone,
    ),
  };
}
