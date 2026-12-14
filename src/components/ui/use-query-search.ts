"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useUrlQuery } from "./use-query-state";

export function useQuerySearch(key: string, offsetKey?: string) {
  const { query, updateQuery } = useUrlQuery();
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    if (next !== (new URLSearchParams(window.location.search).get(key) ?? "")) {
      updateQuery(
        { [key]: next || null, ...(offsetKey ? { [offsetKey]: null } : {}) },
        "replace",
      );
    }
    setDraft(null);
  }, [key, offsetKey, updateQuery]);
  useEffect(() => {
    function cancel() {
      clearTimeout(timer.current);
      pending.current = null;
      setDraft(null);
    }
    window.addEventListener("popstate", cancel);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("popstate", cancel);
    };
  }, []);
  function change(next: string) {
    setDraft(next);
    pending.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 180);
  }
  return [draft ?? query.get(key) ?? "", change, flush] as const;
}
