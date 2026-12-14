import { automaticCategoryAppearance } from "@/modules/catalog/category-appearance";
import type { SaleLookup } from "@/modules/sales/types";

export type CategoryCardModel = {
  id: string;
  name: string;
  color: string;
  photoSrc?: string;
  imageAssetId: string | null;
};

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
    const automatic = automaticCategoryAppearance(category.id, rows);
    return {
      ...category,
      color: automatic.color,
      photoSrc: category.imageAssetId ? undefined : automatic.photoSrc,
      imageAssetId: category.imageAssetId ?? automatic.imageAssetId,
    };
  });
}
