import { createRoot } from "react-dom/client";
import { QueryStateProvider } from "./query-state-provider";
import { CostingManager } from "@/components/finance/costing-manager";
import type { CostSnapshot } from "@/modules/pricing/recipe-analysis";

const snapshot = JSON.parse(
  document.getElementById("snapshot")!.textContent!,
) as CostSnapshot;
createRoot(document.getElementById("root")!).render(
  <QueryStateProvider>
    <CostingManager
      snapshot={snapshot}
      ingredients={window.location.pathname === "/products/ingredients/costs"}
    />
  </QueryStateProvider>,
);
