import { createRoot } from "react-dom/client";
import { QueryStateProvider } from "./query-state-provider";
import { SalesManager } from "../../src/components/sales/sales-manager";
import { FormFeedback } from "../../src/components/ui/form-feedback";

const root = document.createElement("div");
root.style.cssText = "padding:16px;min-height:100vh";
document.body.appendChild(root);
function Fixture() {
  return (
    <QueryStateProvider>
      <SalesManager
        timeZone="America/Los_Angeles"
        actorId="modal-fixture"
        branchId="11111111-1111-4111-8111-111111111111"
        role={
          new URLSearchParams(location.search).get("role") === "staff"
            ? "staff"
            : "admin"
        }
      />
      <FormFeedback />
    </QueryStateProvider>
  );
}
createRoot(root).render(<Fixture />);
