"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, type Dispatch, type SetStateAction } from "react";
import {
  patchQuery,
  type QueryCodec,
  type QueryUpdates,
} from "@/lib/query-state";

export type QueryHistoryMode = "push" | "replace";

export interface QueryStateOptions {
  mode?: QueryHistoryMode;
  resetKeys?: readonly string[];
}

export function useUrlQuery() {
  const query = useSearchParams() ?? new URLSearchParams();
  const updateQuery = useCallback(
    (updates: QueryUpdates, mode: QueryHistoryMode = "push") => {
      // Native History integrates with Next's useSearchParams. Never patch the
      // render's snapshot: another control may already have changed the URL.
      const { origin, pathname, search, hash } = window.location;
      const current = search + hash;
      const next = patchQuery(current, updates);
      if (next === current) return;
      const url = origin + pathname + next;
      if (mode === "replace") window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    },
    [],
  );
  return { query, updateQuery };
}

export function useQueryState<T>(
  key: string,
  codec: QueryCodec<T>,
  { mode, resetKeys }: QueryStateOptions = {},
): [T, Dispatch<SetStateAction<T>>] {
  const { query, updateQuery } = useUrlQuery();
  // As with URLSearchParams itself, the first value wins for duplicated keys.
  const value = codec.parse(query.get(key));
  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (action) => {
      const current = codec.parse(
        new URLSearchParams(window.location.search).get(key),
      );
      const next =
        typeof action === "function"
          ? (action as (previous: T) => T)(current)
          : action;
      const serialized = codec.serialize(next);
      // Clear pagination or related owned keys only on a real value change.
      // An explicit write may still canonicalize the selected key itself.
      const resets =
        serialized === codec.serialize(current) ? [] : (resetKeys ?? []);
      updateQuery(
        Object.fromEntries([
          ...resets.map((resetKey) => [resetKey, null] as const),
          [key, serialized],
        ]),
        mode,
      );
    },
    [key, codec, mode, resetKeys, updateQuery],
  );
  return [value, setValue];
}
