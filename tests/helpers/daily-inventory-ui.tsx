import { QueryStateProvider } from "./query-state-provider";
import { createRoot } from "react-dom/client";
import { DailyInventoryManager } from "../../src/components/daily-inventory/manager";

createRoot(document.getElementById("root")!).render(
  <QueryStateProvider>
    <DailyInventoryManager
      initial={{
        today: "2026-12-15",
        locations: [
          { id: "depot", name: "Depósito" },
          { id: "work", name: "Estación de Trabajo" },
        ],
        items: [
          {
            itemId: "cups",
            name: "Vasos",
            baseUnit: "unit",
            frequency: "daily",
            presentations: [],
            method: "standard",
            gramsPerLiter: null,
            tareGrams: null,
            extraPackQuantity: null,
            expectedQuantity: "10.000000",
            referenceDate: "2026-12-14",
          },
          {
            itemId: "milk",
            name: "Leche",
            baseUnit: "ml",
            frequency: "daily",
            presentations: [],
            method: "standard",
            gramsPerLiter: null,
            tareGrams: null,
            extraPackQuantity: null,
            expectedQuantity: "10.000000",
            referenceDate: "2026-12-14",
          },
        ],
        policies: null,
        history: [],
        historyRange: { dateFrom: "2026-11-16", dateTo: "2026-12-15" },
        canReview: false,
        current: null,
        opening: null,
        phase: "opening",
        previousClosingDate: null,
      }}
      actorId="manager"
      branchId="branch"
      timeZone="America/Argentina/Buenos_Aires"
    />
  </QueryStateProvider>,
);
