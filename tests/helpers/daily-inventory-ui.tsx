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
            itemId: "prepared",
            name: "Preparado de te chai",
            baseUnit: "ml",
            frequency: "daily",
            stationOnly: true,
            presentations: [],
            method: "standard",
            gramsPerLiter: null,
            tareGrams: null,
            extraPackQuantity: null,
          },
          {
            itemId: "eggs",
            name: "Huevo",
            baseUnit: "unit",
            frequency: "weekly",
            presentations: [
              {
                id: "six",
                name: "Caja de 6 marca A",
                baseQuantity: "6.000000",
              },
              {
                id: "extra",
                name: "Envase cerrado",
                baseQuantity: "30.000000",
              },
            ],
            method: "standard",
            presentationMode: "both",
            gramsPerLiter: null,
            tareGrams: null,
            extraPackQuantity: "30.000000",
          },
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
            presentations: [
              { id: "box", name: "Caja", baseQuantity: "12000.000000" },
              { id: "extra", name: "Sachet", baseQuantity: "1000.000000" },
            ],
            method: "volume_fraction",
            presentationMode: "groups_station",
            gramsPerLiter: null,
            tareGrams: null,
            extraPackQuantity: "1000.000000",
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
