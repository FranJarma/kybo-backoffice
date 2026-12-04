export interface QueryCodec<T> {
  parse(raw: string | null): T;
  serialize(value: T): string | null;
}

export type QueryUpdates = Readonly<Record<string, string | null>>;

export function queryString(defaultValue = ""): QueryCodec<string> {
  return {
    parse: (raw) => raw ?? defaultValue,
    serialize: (value) => (value === defaultValue ? null : value),
  };
}

export function queryEnum<const T extends string>(
  values: readonly T[],
  defaultValue: T,
): QueryCodec<T> {
  const isValue = (raw: string | null): raw is T =>
    raw !== null && values.includes(raw as T);
  return {
    parse: (raw) => (isValue(raw) ? raw : defaultValue),
    serialize: (value) =>
      value !== defaultValue && isValue(value) ? value : null,
  };
}

export function queryInteger(
  defaultValue = 0,
  max = Number.MAX_SAFE_INTEGER,
): QueryCodec<number> {
  const isValue = (value: number) =>
    Number.isSafeInteger(value) && value >= 0 && value <= max;
  return {
    parse: (raw) => {
      if (raw === null || !/^\d+$/.test(raw)) return defaultValue;
      const value = Number(raw);
      return isValue(value) ? value : defaultValue;
    },
    serialize: (value) =>
      value !== defaultValue && isValue(value) ? String(value) : null,
  };
}

/**
 * Patches a location.search string, optionally followed by location.hash.
 * Reads use URLSearchParams.get() (the first duplicate); explicit writes
 * consolidate duplicates only for updated keys and null deletes an owned key.
 * Unchanged queries retain their original encoding to avoid history entries.
 */
export function patchQuery(search: string, updates: QueryUpdates): string {
  const hashIndex = search.indexOf("#");
  const query = hashIndex === -1 ? search : search.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : search.slice(hashIndex);
  const params = new URLSearchParams(query);
  const before = params.toString();
  for (const [key, value] of Object.entries(updates)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const after = params.toString();
  if (before === after) return search;
  return `${after ? `?${after}` : ""}${hash}`;
}
