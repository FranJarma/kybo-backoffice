"use client";
import { createContext, useContext, useLayoutEffect, useState } from "react";

// Each workspace owns this memory for its mounted lifetime. A scope identifies
// the authorized record and the revision on which the user started editing.
export class DraftMemory {
  private scopes = new Map<string, Map<string, unknown>>();
  fields(identity: string) {
    const existing = this.scopes.get(identity);
    if (existing) return existing;
    const fields = new Map<string, unknown>();
    this.scopes.set(identity, fields);
    return fields;
  }
  forget(identity: string) {
    this.scopes.delete(identity);
  }
}
export const DraftFields = createContext<Map<string, unknown> | null>(null);

export function useDraftField<T>(field: string, initial: T | (() => T)) {
  const fields = useContext(DraftFields);
  const [value, setValue] = useState<T>(() =>
    fields?.has(field)
      ? (fields.get(field) as T)
      : typeof initial === "function"
        ? (initial as () => T)()
        : initial,
  );
  useLayoutEffect(() => {
    fields?.set(field, value);
  }, [field, fields, value]);
  return [value, setValue] as const;
}
