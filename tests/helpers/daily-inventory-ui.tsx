import { QueryStateProvider } from "./query-state-provider";
import { createRoot } from "react-dom/client";
import { DailyInventoryManager } from "../../src/components/daily-inventory/manager";

createRoot(document.getElementById("root")!).render(
  <QueryStateProvider>
    <DailyInventoryManager
      initial={{
        today: "2026-12-15",
        items: [
          {
            itemId: "cups",
            name: "Vasos",
            baseUnit: "unit",
            frequency: "daily",
            presentations: [],
          },
          {
            itemId: "milk",
            name: "Leche",
            baseUnit: "ml",
            frequency: "daily",
            presentations: [],
          },
        ],
        policies: null,
        history: [],
        historyRange: { dateFrom: "2026-11-16", dateTo: "2026-12-15" },
        canReview: false,
        current: null,
      }}
      actorId="manager"
      branchId="branch"
      timeZone="America/Argentina/Buenos_Aires"
    />
  </QueryStateProvider>,
);
