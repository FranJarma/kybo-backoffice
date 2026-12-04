import { and, eq, isNull } from "drizzle-orm";
import { mediaAssets } from "@/db/media-schema";
import { hasPhotoReference } from "@/modules/media/photo-reference";
import type { Tx } from "@/db/types";
import { AppError } from "@/lib/errors";
export async function bindCatalogImage(
  tx: Tx,
  actorId: string,
  entity: "products" | "categories",
  recordId: string,
  values: Record<string, unknown>,
  previous?: Record<string, unknown>,
) {
  if (
    !("imageAssetId" in values) ||
    values.imageAssetId === previous?.imageAssetId
  )
    return;
  const ownership =
    entity === "products"
      ? { claimedProductId: recordId }
      : { claimedCategoryId: recordId };
  const id = values.imageAssetId;
  if (id) {
    const [asset] = await tx
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, String(id)))
      .for("update");
    const claimed = asset?.claimedProductId || asset?.claimedCategoryId;
    const currentOwner =
      entity === "products"
        ? asset?.claimedProductId
        : asset?.claimedCategoryId;
    if (
      !asset ||
      asset.deletingAt ||
      (claimed ? currentOwner !== recordId : asset.creatorId !== actorId) ||
      (await hasPhotoReference(tx, asset.id))
    )
      throw new AppError(
        "IMAGE_UNAVAILABLE",
        "La foto ya no está disponible. Volvé a cargarla.",
        409,
      );
    await tx
      .update(mediaAssets)
      .set({ ...ownership, detachedAt: null })
      .where(eq(mediaAssets.id, asset.id));
  }
  if (previous?.imageAssetId) {
    await tx
      .update(mediaAssets)
      .set({ ...ownership, detachedAt: new Date() })
      .where(
        and(
          eq(mediaAssets.id, String(previous.imageAssetId)),
          isNull(mediaAssets.deletingAt),
        ),
      );
  }
}
