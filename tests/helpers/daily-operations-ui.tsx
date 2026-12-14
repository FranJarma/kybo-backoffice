import { QueryStateProvider } from "./query-state-provider";
import { createRoot } from "react-dom/client";
import { DailyOperationsManager } from "../../src/components/daily-operations/manager";
const root = document.createElement("div");
root.style.padding = "20px";
document.body.appendChild(root);
createRoot(root).render(
  <QueryStateProvider>
    <DailyOperationsManager actorId="manager" role="manager" />
  </QueryStateProvider>,
);
