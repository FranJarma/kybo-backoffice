import { QueryStateProvider } from "./query-state-provider";
import { Select } from "../../src/components/ui/select";
import { useState } from "react";
import { SearchCombobox } from "../../src/components/ui/search-combobox";
import { createRoot } from "react-dom/client";
import { CatalogManager } from "../../src/components/catalog-manager";
import { InventoryManager } from "../../src/components/inventory/inventory-manager";
import { definitions } from "../../src/modules/catalog/definitions";
function TestCombobox({ mode }: { mode: "local" | "remote" }) {
  const options = [
    { id: "1", name: "Óleo" },
    { id: "2", name: "Ñandú" },
    { id: "3", name: "Nube" },
  ];
  const [value, setValue] = useState("2");
  return (
    <SearchCombobox
      id={mode}
      label={mode}
      value={value}
      selectedLabel={options.find((row) => row.id === value)?.name ?? ""}
      options={options}
      onSearch={() => {}}
      onChange={setValue}
      filterMode={mode}
    />
  );
}
const root = document.createElement("main");
root.className = "p-4 sm:p-6";
document.body.append(root);
const mode = new URLSearchParams(location.search).get("mode");
const entity = mode === "products" || mode === "categories" ? mode : "items";
createRoot(root).render(
  <QueryStateProvider>
    {mode === "select" ? (
      <form>
        <Select aria-label="Directorio" name="station" defaultValue="nube">
          <optgroup label="Zonas">
            <option value="z">Zeta</option>
            <option value="a" disabled>
              Álamo
            </option>
          </optgroup>
          <>
            <option value="none">Ninguna</option>
            <option value="all">Todas</option>
            <option value="">Elegí una opción</option>
          </>
          <optgroup label="Estaciones">
            <option value="ñ">Ñandú</option>
            <option value="nube">Nube</option>
          </optgroup>
        </Select>
        <Select aria-label="Cantidad" optionOrder="preserve">
          <option>2</option>
          <option>10</option>
        </Select>
        <TestCombobox mode="local" />
        <TestCombobox mode="remote" />
      </form>
    ) : mode === "inventory" ? (
      <InventoryManager
        actorId="manager"
        timeZone="America/Argentina/Buenos_Aires"
      />
    ) : (
      <CatalogManager
        entity={entity}
        ingredientsOnly={mode === "ingredients"}
        costingBranchId={mode === "ingredients" ? "branch" : undefined}
        definition={
          mode === "ingredients"
            ? {
                ...definitions.items,
                title: "Ingredientes",
                singular: "ingrediente",
                description: "Costos de reposición de la sucursal.",
                fields: definitions.items.fields.filter(
                  (f) => f.key !== "recipeUsable",
                ),
              }
            : definitions[entity]
        }
        actorId="manager"
        canManagePurchases
      />
    )}
  </QueryStateProvider>,
);
