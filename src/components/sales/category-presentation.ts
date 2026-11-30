import { productAppearance } from "./pos-presentation";
import type { SaleLookup } from "@/modules/sales/types";

export type CategoryCardModel = {
  id: string;
  name: string;
  color: string;
  photoSrc?: string;
  imageAssetId: string | null;
};

// Bind category visuals to existing product identities, so renaming a category
// does not change its color or replace the owner's approved product photos.
const representatives = [
  ["4690a82f-c39d-4b89-9f0b-b386c727d8f9", "#BC7D3F"],
  ["d47f268b-2d57-4642-a9ff-5695aa0c2ce7", "#BEA3C4"],
  ["36145bed-d3f4-4ddc-9289-1097992cd692", "#BEA3C4"],
  ["a7af601e-e6cd-4ec9-9a2e-383c9ba68dc9", "#E6C397"],
  ["31d93726-3ff4-4ac5-a14e-405e3a27f9f7", "#E6C397"],
  ["30a9fd90-2f51-41b1-839c-8760f54b20a6", "#F5C84B"],
  ["1685d383-5581-459f-a5c4-2777331c243e", "#DC9CAA"],
  ["35f4099a-a0d5-4f0d-afa5-ab5dfff9b1c9", "#DC9CAA"],
  ["3efc7be3-52af-402e-9990-350d0f1599f4", "#C89E81"],
  ["f002ff81-014c-4390-a8d4-77c183884cc6", "#C89E81"],
  ["e9aa38cd-f3a5-4389-83c8-d70edc22fb34", "#A1CCC6"],
  ["31059181-4ddb-427e-b568-328588b388c0", "#A1CCC6"],
  ["9776c111-accd-4776-9169-032d8b8edca7", "#A1CCC6"],
] as const;

const fallbackColors = [
  "#BC7D3F",
  "#BEA3C4",
  "#E6C397",
  "#F5C84B",
  "#DC9CAA",
  "#C89E81",
  "#A1CCC6",
];

function fallbackColor(id: string) {
  let hash = 0;
  for (const character of id)
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return fallbackColors[hash % fallbackColors.length];
}

export function categoryCardModels(data: SaleLookup): CategoryCardModel[] {
  const groups = new Map<string, SaleLookup["rows"]>();
  for (const row of data.rows) {
    const id = row.categoryId || "none";
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  const categories = [...(data.categories ?? [])];
  if (groups.has("none"))
    categories.push({ id: "none", name: "Sin categoría" });
  return categories.map((category) => {
    const rows = groups.get(category.id) ?? [];
    const representative = representatives.find(([id]) =>
      rows.some((row) => row.id === id),
    );
    const product = representative
      ? rows.find((row) => row.id === representative[0])
      : [...rows]
          .sort((a, b) => a.id.localeCompare(b.id))
          .find(
            (row) => productAppearance(row.id).photoSrc || row.imageAssetId,
          );
    return {
      ...category,
      color:
        category.id === "none"
          ? "#C5D4DC"
          : (representative?.[1] ?? fallbackColor(category.id)),
      photoSrc: product ? productAppearance(product.id).photoSrc : undefined,
      imageAssetId: product?.imageAssetId ?? null,
    };
  });
}
