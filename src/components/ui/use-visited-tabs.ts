"use client";
import { useState } from "react";
export function useVisitedTabs(selected: string, context?: string) {
  const [state, setState] = useState(() => ({
    context,
    visited: new Set([selected]),
  }));
  if (state.context !== context || !state.visited.has(selected)) {
    const visited =
      state.context === context
        ? new Set(state.visited).add(selected)
        : new Set([selected]);
    setState({ context, visited });
    return visited;
  }
  return state.visited;
}
