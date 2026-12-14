import { OwnerWorkspace } from "@/components/inventory-counts/owner-workspace";
import { requireCountPageContext } from "@/components/inventory-counts/page-context";

export default async function InventoryControlSettingsPage() {
  const context = await requireCountPageContext(true);
  return <OwnerWorkspace {...context} view="settings" />;
}
