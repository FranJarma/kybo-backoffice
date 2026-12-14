"use client";
import { useState } from "react";
// Browser history can change while an existing operation disables its controls.
// Keep the operation's context until the same guard releases it.
export function useGuardedSelection<T extends string | null>(
  requested: T,
  locked: boolean,
): T {
  const [applied, setApplied] = useState(requested);
  if (!locked && applied !== requested) setApplied(requested);
  return locked ? applied : requested;
}
