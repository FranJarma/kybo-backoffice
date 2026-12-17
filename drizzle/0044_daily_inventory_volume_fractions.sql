ALTER TABLE "daily_inventory_policies" DROP CONSTRAINT "daily_inventory_method_valid";
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD CONSTRAINT "daily_inventory_method_valid" CHECK ("method" IN ('standard','deli','weight_volume','volume_fraction') AND ("method" <> 'volume_fraction' OR "extra_pack_quantity" IS NOT NULL) AND ("grams_per_liter" IS NULL OR "grams_per_liter" > 0) AND ("tare_grams" IS NULL OR "tare_grams" >= 0) AND ("extra_pack_quantity" IS NULL OR "extra_pack_quantity" > 0));
