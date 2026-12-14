"use client";
import { createContext, useContext, type ReactNode } from "react";

const PanelVisible = createContext(true);
export function usePanelVisible() {
  return useContext(PanelVisible);
}

// A portal sits outside its panel's DOM. Its dialog also consumes this value
// so an inactive form retains its fields without taking focus.
export function RetainedPanel({
  visible,
  children,
}: {
  visible: boolean;
  children: ReactNode;
}) {
  return (
    <PanelVisible.Provider value={visible}>
      <div hidden={!visible}>{children}</div>
    </PanelVisible.Provider>
  );
}
