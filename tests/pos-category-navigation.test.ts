import { describe, expect, it } from "vitest";
import { categoryCardModels } from "@/components/sales/category-presentation";
import type { SaleLookup } from "@/modules/sales/types";

describe("POS category identities", () => {
  const tea = {
    id: "4690a82f-c39d-4b89-9f0b-b386c727d8f9",
    name: "Kybo Tea",
    categoryId: "tea",
    price: "6900.00",
  };
  it("preserves the approved photo and category color through renames, reorderings and availability changes", () => {
    const other = {
      id: "d066dc77-aa59-4570-ae75-b9d585addc9b",
      name: "Blueberry",
      categoryId: "tea",
      price: "6900.00",
    };
    const [original] = categoryCardModels({
      categories: [{ id: "tea", name: "Bubble Teas" }],
      rows: [tea, other],
      total: 2,
    });
    const [renamed] = categoryCardModels({
      categories: [{ id: "tea", name: "Nuevo nombre" }],
      rows: [other, { ...tea, name: "Otro té", temporarilySoldOut: true }],
      total: 2,
    });
    expect(renamed).toEqual({ ...original, name: "Nuevo nombre" });
    expect(original.photoSrc).toBe("/images/pos-products/kybo-tea.webp");
  });
  it("keeps unclassified products discoverable without inventing an empty category", () => {
    const data: SaleLookup = {
      rows: [
        { id: "new-product", name: "Producto sin clasificar", price: "100.00" },
      ],
      total: 1,
    };
    expect(categoryCardModels(data).map((item) => item.name)).toEqual([
      "Sin categoría",
    ]);
    expect(categoryCardModels({ rows: [], total: 0 })).toEqual([]);
    expect(data.rows[0]).not.toHaveProperty("categoryId");
  });
  it("uses the persisted photo for a new category and retains it after a rename", () => {
    const data: SaleLookup = {
      categories: [{ id: "new-category", name: "Nueva categoría" }],
      rows: [
        {
          id: "new-product",
          name: "Nuevo producto",
          categoryId: "new-category",
          imageAssetId: "owner-photo",
        },
      ],
      total: 1,
    };
    const [original] = categoryCardModels(data);
    const [renamed] = categoryCardModels({
      ...data,
      categories: [{ id: "new-category", name: "Renombrada" }],
    });
    expect(renamed.color).toBe(original.color);
    expect(renamed.imageAssetId).toBe("owner-photo");
    expect(renamed.photoSrc).toBeUndefined();
  });
});

it("a saved category image wins over the representative cutout and reset restores the cutout and color", () => {
  const category = { id: "tea", name: "Tea" };
  const rows = [
    {
      categoryId: "tea",
      id: "4690a82f-c39d-4b89-9f0b-b386c727d8f9",
      name: "Representative",
    },
  ];
  const model = (imageAssetId: string | null) =>
    categoryCardModels({
      categories: [{ ...category, imageAssetId }],
      rows,
      total: 1,
    })[0];
  expect(model("custom")).toMatchObject({
    color: "#BC7D3F",
    imageAssetId: "custom",
  });
  expect(model("custom").photoSrc).toBeUndefined();
  expect(model(null).photoSrc).toBe("/images/pos-products/kybo-tea.webp");
});
it("keeps the Mirinda fallback with the Gaseosas identity after rename, even without loaded products", () => {
  const [soda, other] = categoryCardModels({
    categories: [
      { id: "a9061904-83c0-40e2-8dbb-ee79e91981bd", name: "Renamed" },
      { id: "other", name: "Gaseosas" },
    ],
    rows: [],
    total: 0,
  });
  expect(soda.photoSrc).toBe("/images/pos-products/mirinda.webp");
  expect(other.photoSrc).toBeUndefined();
});
