import { eq } from "drizzle-orm";
import { productCategories, products } from "@/db/business-schema";
import type { Tx } from "@/db/types";

// Call after locking the media row so a competing claim or cleanup has settled.
export async function hasPhotoReference(tx: Tx, assetId: string) {
  for (const table of [products, productCategories] as const) {
    const [used] = await tx
      .select({ id: table.id })
      .from(table)
      .where(eq(table.imageAssetId, assetId))
      .limit(1);
    if (used) return true;
  }
  return false;
}
