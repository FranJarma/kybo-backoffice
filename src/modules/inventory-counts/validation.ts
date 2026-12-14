import { z } from "zod";
import { AppError } from "@/lib/errors";
import {
  decimal,
  exactDivision,
  integer,
  safeQuantity,
  SCALE,
} from "@/modules/inventory/decimal";
import type { CountBaseUnit, CountConversion } from "./types";

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const date = z.iso.date();
const timeZone = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value }).format();
      return true;
    } catch {
      return false;
    }
  }, "Elegí una zona horaria válida.");
export const countCommandMetaSchema = z.object({ requestId: z.uuid() });
export const ensureOpeningSessionSchema = countCommandMetaSchema
  .extend({ expectedSettingsRevision: z.number().int().nonnegative() })
  .strict();
const toleranceDecimal = z
  .string()
  .max(80)
  .transform((text, ctx) => {
    try {
      return decimal(text, 6)!;
    } catch {
      ctx.addIssue({
        code: "custom",
        message:
          "Usá una cantidad no negativa con hasta seis decimales y coma decimal.",
      });
      return z.NEVER;
    }
  });
export const countSettingsSchema = countCommandMetaSchema
  .extend({
    expectedSettingsRevision: z.number().int().nonnegative(),
    mode: z.enum(["disabled", "monitor", "required"]),
    timeZone,
    effectiveFrom: date.nullable().default(null),
    effectiveThrough: date.nullable().default(null),
    openingWeekdays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    openingTime: time.nullable().default(null),
    deadlineTime: time.nullable().default(null),
    dayBoundary: time.nullable().default(null),
    policyVersion: z.literal(1).default(1),
    locationIds: z.array(z.uuid()),
    exclusions: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            locationId: z.uuid().nullable(),
            reason: z.string().trim().min(3).max(2000),
          })
          .strict(),
      )
      .default([]),
    itemTolerances: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            absolute: toleranceDecimal,
            relativePercent: toleranceDecimal.refine(
              (v) => integer(v) <= 100n * SCALE,
              "El porcentaje no puede superar 100.",
            ),
          })
          .strict(),
      )
      .default([]),
    reason: z.string().trim().min(3).max(2000),
  })
  .strict()
  .superRefine((v, ctx) => {
    const problem = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (
      new Set(v.openingWeekdays).size !== v.openingWeekdays.length ||
      new Set(v.locationIds).size !== v.locationIds.length
    )
      problem("No repitas días ni ubicaciones.");
    if (
      new Set(v.exclusions.map((e) => `${e.itemId}/${e.locationId ?? "*"}`))
        .size !== v.exclusions.length
    )
      problem("No repitas exclusiones.");
    if (
      new Set(v.itemTolerances.map((t) => t.itemId)).size !==
      v.itemTolerances.length
    )
      problem("No repitas tolerancias para un artículo.");
    if (
      v.effectiveThrough &&
      (!v.effectiveFrom || v.effectiveThrough < v.effectiveFrom)
    )
      problem("Revisá la vigencia de la configuración.");
    if (
      v.mode !== "disabled" &&
      (!v.effectiveFrom ||
        !v.openingWeekdays.length ||
        !v.openingTime ||
        !v.deadlineTime ||
        !v.dayBoundary ||
        !v.locationIds.length)
    )
      problem(
        "Confirmá vigencia, días, horarios y ubicaciones para activar el control.",
      );
    if (v.openingTime && v.deadlineTime && v.dayBoundary) {
      const offset = (t: string) =>
        (minuteOfDay(t) - minuteOfDay(v.dayBoundary!) + 1440) % 1440;
      if (offset(v.deadlineTime) < offset(v.openingTime))
        problem(
          "La hora límite debe pertenecer a la misma jornada y ser igual o posterior a la apertura.",
        );
    }
  });
export const refreshCountScopeSchema = countCommandMetaSchema
  .extend({
    sessionId: z.uuid(),
    expectedRevision: z.number().int().positive(),
    expectedManifestRevision: z.number().int().positive(),
  })
  .strict();
export const assignCountSessionSchema = countCommandMetaSchema
  .extend({
    sessionId: z.uuid(),
    expectedRevision: z.number().int().positive(),
    assignedTo: z.string().min(1).max(255),
    reason: z.string().trim().min(3).max(2000),
  })
  .strict();
export function minuteOfDay(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}
/** UI input uses decimal commas; no float arithmetic or guessed package content. */
export function normalizeCountQuantity(
  input: string,
  inputUnit: string,
  baseUnit: CountBaseUnit,
  presentation?: CountConversion,
  remainderInput = "",
): string | null {
  if (!input.trim()) return null;
  const quantity = decimal(input, 6)!;
  let factor = "1.000000";
  let usesPresentation = false;
  if (inputUnit === baseUnit) {
    /* already in the base unit */
  } else if (
    (inputUnit === "kg" && baseUnit === "g") ||
    (inputUnit === "l" && baseUnit === "ml")
  )
    factor = "1000.000000";
  else if (
    presentation?.kind === "presentation" &&
    presentation.unit === inputUnit &&
    presentation.presentationId &&
    Number.isInteger(presentation.revision) &&
    presentation.revision > 0 &&
    /^\d{1,12}\.\d{6}$/.test(presentation.factor) &&
    integer(presentation.factor) > 0n
  ) {
    if (integer(quantity) % SCALE !== 0n)
      throw new AppError(
        "VALIDATION",
        "Ingresá presentaciones cerradas enteras y el remanente en unidad base.",
        400,
      );
    factor = presentation.factor;
    usesPresentation = true;
  } else
    throw new AppError(
      "VALIDATION",
      "La unidad no tiene una conversión compatible confirmada.",
      400,
    );
  const remainder = remainderInput.trim()
    ? decimal(remainderInput, 6)!
    : "0.000000";
  if (integer(remainder) !== 0n && !usesPresentation)
    throw new AppError(
      "VALIDATION",
      "El remanente corresponde a una presentación confirmada.",
      400,
    );
  return safeQuantity(
    exactDivision(integer(quantity) * integer(factor), SCALE) +
      integer(remainder),
  );
}
