import { eq } from "drizzle-orm";
import { productCategories } from "@/db/business-schema";
import type { Tx } from "@/modules/inventory/service";
import { AppError } from "@/lib/errors";
export function productFields(values: Record<string, unknown>) {
  const {
    setup: _setup,
    priceCounter: _a,
    pricePedidosYa: _b,
    priceUberEats: _c,
    ...fields
  } = values;
  void _a;
  void _setup;
  void _b;
  void _c;
  return fields as { name: string };
}
export async function checkProductCategory(
  tx: Tx,
  values: Record<string, unknown>,
  previous?: Record<string, unknown>,
) {
  if (!values.categoryId) return;
  const [category] = await tx
    .select()
    .from(productCategories)
    .where(eq(productCategories.id, String(values.categoryId)))
    .for("share");
  if (
    !category ||
    (category.archivedAt && previous?.categoryId !== category.id)
  )
    throw new AppError(
      "CATEGORY_UNAVAILABLE",
      "Elegí una categoría activa o Sin categoría.",
      409,
    );
}
