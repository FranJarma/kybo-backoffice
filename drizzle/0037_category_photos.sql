ALTER TABLE "media_assets" ADD COLUMN "claimed_category_id" uuid;
--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_single_owner" CHECK ("claimed_product_id" IS NULL OR "claimed_category_id" IS NULL);
--> statement-breakpoint
ALTER TABLE "product_categories" ADD COLUMN "image_asset_id" uuid REFERENCES "media_assets"("id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX "category_image_unique" ON "product_categories" ("image_asset_id");
