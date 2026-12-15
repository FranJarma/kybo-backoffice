import { createRoot } from "react-dom/client";
import { DailyInventoryManager } from "../../src/components/daily-inventory/manager";

createRoot(document.getElementById("root")!).render(
  <DailyInventoryManager
    initial={{
      today: "2026-12-15",
      items: [
        { itemId: "cups", name: "Vasos", baseUnit: "unit" },
        { itemId: "milk", name: "Leche", baseUnit: "ml" },
      ],
      history: [],
      historyNextBefore: null,
      canReview: false,
      current: null,
    }}
    actorId="manager"
    branchId="branch"
    timeZone="America/Argentina/Buenos_Aires"
  />,
);
