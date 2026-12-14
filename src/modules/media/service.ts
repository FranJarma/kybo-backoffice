import { randomUUID } from "node:crypto";
import { and, eq, isNull, isNotNull, lt, or } from "drizzle-orm";
import { mediaAssets } from "@/db/media-schema";
import { hasPhotoReference } from "./photo-reference";
import { productCategories, products } from "@/db/business-schema";
import type { AppDb } from "@/db/client";
import type { Actor } from "@/lib/access";
import { requireCatalogManagement } from "@/modules/branches/context";
import { AppError } from "@/lib/errors";
import { normalizePhoto } from "./image";
import type { PhotoStorage } from "./storage";
import { productPhotoCache, type PhotoCache } from "./photo-cache";
import type { PhotoVariant } from "./photo-variants";
import { readSizedPhoto } from "./read-sized-photo";
export async function uploadPhoto(
  db: AppDb,
  actor: Actor,
  raw: Buffer,
  storage: PhotoStorage,
) {
  await requireCatalogManagement(db, actor);
  const image = await normalizePhoto(raw),
    id = randomUUID(),
    key = `products/${id}.webp`;
  await storage.put(key, image.data);
  try {
    await db.insert(mediaAssets).values({
      id,
      provider: "vercel-blob",
      storageKey: key,
      creatorId: actor.id,
      contentType: "image/webp",
      width: image.width,
      height: image.height,
      bytes: image.data.length,
    });
  } catch (e) {
    try {
      await storage.delete(key);
    } catch {
      /* UUID key remains discoverable in provider inventory; never claim success. */
    }
    throw e;
  }
  return { id };
}
export async function readPhoto(
  db: AppDb,
  actor: Actor,
  id: string,
  storage: PhotoStorage,
  variant: PhotoVariant = "original",
  cache: PhotoCache = productPhotoCache,
) {
  const [asset] = await db
    .select({ storageKey: mediaAssets.storageKey })
    .from(mediaAssets)
    .leftJoin(products, eq(products.imageAssetId, mediaAssets.id))
    .leftJoin(
      productCategories,
      eq(productCategories.imageAssetId, mediaAssets.id),
    )
    .where(
      and(
        eq(mediaAssets.id, id),
        isNull(mediaAssets.deletingAt),
        or(
          eq(mediaAssets.creatorId, actor.id),
          isNotNull(products.id),
          isNotNull(productCategories.id),
        ),
      ),
    )
    .limit(1);
  if (!asset) throw new AppError("NOT_FOUND", "Foto no disponible.", 404);
  // The cache holds bytes, never permission decisions or authenticated responses.
  const data = await readSizedPhoto(storage, asset.storageKey, variant, cache);
  return data
    ? new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(data));
          controller.close();
        },
      })
    : null;
}
export async function cleanPhotos(
  db: AppDb,
  storage: PhotoStorage,
  apply = false,
  now = new Date(),
) {
  const cutoff = new Date(now.getTime() - 7 * 86400000);
  const candidates = await db
    .select()
    .from(mediaAssets)
    .where(
      or(
        and(
          isNull(mediaAssets.claimedProductId),
          isNull(mediaAssets.claimedCategoryId),
          lt(mediaAssets.createdAt, cutoff),
        ),
        lt(mediaAssets.detachedAt, cutoff),
      ),
    );
  const report = [];
  for (const candidate of candidates) {
    const eligible = await db.transaction(async (tx) => {
      const [asset] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, candidate.id))
        .for("update");
      if (
        !asset ||
        ((asset.claimedProductId || asset.claimedCategoryId) &&
          (!asset.detachedAt || asset.detachedAt >= cutoff))
      )
        return false;
      if (await hasPhotoReference(tx, asset.id)) return false;
      if (apply)
        await tx
          .update(mediaAssets)
          .set({ deletingAt: now })
          .where(eq(mediaAssets.id, asset.id));
      return true;
    });
    if (!eligible) continue;
    report.push({ id: candidate.id, action: apply ? "delete" : "candidate" });
    if (apply) {
      await storage.delete(candidate.storageKey);
      await db.delete(mediaAssets).where(eq(mediaAssets.id, candidate.id));
    }
  }
  return report;
}
