import { useLayoutEffect, useState, type ReactNode } from "react";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

// Isolated browser fixtures don't mount an App Router. Mirror its documented
// native-History integration while using the real Next useSearchParams hook.
export function QueryStateProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState(
    () => new URLSearchParams(location.search),
  );
  useLayoutEffect(() => {
    const sync = () => setQuery(new URLSearchParams(location.search));
    const push = history.pushState;
    const replace = history.replaceState;
    history.pushState = function (...args) {
      push.apply(this, args);
      sync();
    };
    history.replaceState = function (...args) {
      replace.apply(this, args);
      sync();
    };
    window.addEventListener("popstate", sync);
    return () => {
      history.pushState = push;
      history.replaceState = replace;
      window.removeEventListener("popstate", sync);
    };
  }, []);
  return (
    <SearchParamsContext.Provider value={query}>
      {children}
    </SearchParamsContext.Provider>
  );
}
