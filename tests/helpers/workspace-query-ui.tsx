import { createRoot } from "react-dom/client";
import { QueryStateProvider } from "./query-state-provider";
import { ProductionManager } from "@/components/production/production-manager";
import { PurchasesWorkspace } from "@/components/inventory/purchases-workspace";
import { BranchManager } from "@/components/branches/manager";
import { BranchWorkspace } from "@/components/branches/workspace";
import { PreparationBoard } from "@/components/preparation/board";
import { CatalogManager } from "@/components/catalog-manager";
import { InventoryManager } from "@/components/inventory/inventory-manager";
import { PersonalWork } from "@/components/staff-work/personal";
import {
  RecipeEditor,
  RecipesManager,
} from "@/components/recipes/recipes-manager";
import { definitions } from "@/modules/catalog/definitions";
const branch = {
  id: "branch",
  name: "Central",
  code: "C",
  timeZone: "UTC",
  revision: 1,
};
const params = new URLSearchParams(location.search);
createRoot(document.body.appendChild(document.createElement("main"))).render(
  <QueryStateProvider>
    {location.pathname === "/production" ? (
      <ProductionManager
        actorId="user"
        branchId="branch"
        timeZone="UTC"
        canManage
      />
    ) : location.pathname === "/branches" ? (
      <BranchManager admin canEditCatalog initialBranchId="a" />
    ) : location.pathname === "/purchases" ? (
      <PurchasesWorkspace
        actorId="user"
        timeZone="UTC"
        initialConfigurationId={
          params.has("config") ? params.get("item")! : undefined
        }
        initialLines={
          params.has("seed")
            ? [
                {
                  itemId: params.get("item")!,
                  itemName: "Semilla",
                  baseUnit: "unit",
                  quantity: "3",
                  leadDays: 2,
                },
              ]
            : undefined
        }
      />
    ) : location.pathname === "/board" ? (
      <PreparationBoard role="staff" actorId="user" />
    ) : location.pathname === "/inventory" ? (
      <InventoryManager actorId="user" timeZone="UTC" />
    ) : location.pathname === "/work" ? (
      <PersonalWork
        branchId="branch"
        actorId="user"
        initialTab="production"
        showTabControls={!params.has("fixed")}
      />
    ) : location.pathname === "/fixed-recipe" ? (
      <RecipeEditor
        view="preparation"
        kind="product"
        disabled={false}
        error=""
        onCancel={() => {}}
        onSave={() => {}}
      />
    ) : location.pathname === "/recipes" ? (
      <RecipesManager actorId="user" />
    ) : location.pathname === "/items" || location.pathname === "/products" ? (
      <CatalogManager
        entity={location.pathname === "/items" ? "items" : "products"}
        definition={
          location.pathname === "/items"
            ? definitions.items
            : definitions.products
        }
        actorId="user"
        canManagePurchases
      />
    ) : (
      <BranchWorkspace
        branch={branch}
        admin={params.has("admin")}
        canEditCatalog={false}
        onArchived={() => {}}
      />
    )}
  </QueryStateProvider>,
);
