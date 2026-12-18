import { OwnerActions } from "@/components/owner-actions";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { InitialStockApproval } from "@/components/daily-inventory/initial-stock";
import { InventoryAlerts } from "@/components/daily-inventory/alerts";

function Admin() {
  const [approved, setApproved] = useState(false);
  return (
    <>
      <InventoryAlerts branchId="branch" />
      <OwnerActions
        items={[
          {
            title: "Activar avisos en tu celular",
            hint: "Desde el celular",
            href: "#avisos",
          },
        ]}
      />
      <InitialStockApproval
        actorId="owner"
        branchId="branch"
        onApproved={() => setApproved(true)}
        detail={{
          summary: {
            id: "count",
            businessDate: "2026-12-18",
            phase: "opening",
            actorId: "manager",
            actorName: "Encargada",
            submittedAt: "2026-12-18T14:00:00Z",
          },
          initialStock: approved ? "approved" : "pending",
          entries: [],
          review: null,
          result: null,
        }}
      />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Admin />);
