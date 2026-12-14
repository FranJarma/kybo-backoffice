import { z } from "zod";
import type { QueryCodec } from "./query-state";
export function workspaceRecord(raw: string | null) {
  return raw === "new" || z.uuid().safeParse(raw).success ? raw : null;
}
export function queryFlag(defaultValue = false): QueryCodec<boolean> {
  return {
    parse: (raw) =>
      raw === "true" ? true : raw === "false" ? false : defaultValue,
    serialize: (value) => (value === defaultValue ? null : String(value)),
  };
}
export function queryDate(defaultValue: string): QueryCodec<string> {
  const valid = (value: string) => z.iso.date().safeParse(value).success;
  return {
    parse: (raw) => (raw && valid(raw) ? raw : defaultValue),
    serialize: (value) =>
      valid(value) && value !== defaultValue ? value : null,
  };
}
