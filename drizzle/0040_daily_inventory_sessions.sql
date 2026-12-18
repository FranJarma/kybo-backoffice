ALTER TABLE "daily_inventory_counts" ADD COLUMN "phase" text NOT NULL DEFAULT 'opening';
--> statement-breakpoint
ALTER TABLE "daily_inventory_counts" ADD CONSTRAINT "daily_inventory_phase_valid" CHECK ("phase" IN ('opening','closing'));
--> statement-breakpoint
CREATE UNIQUE INDEX "daily_inventory_branch_date_phase" ON "daily_inventory_counts" ("branch_id", "business_date", "phase");
--> statement-breakpoint
DROP INDEX "daily_inventory_branch_date";
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD COLUMN "method" text NOT NULL DEFAULT 'standard';
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD COLUMN "grams_per_liter" numeric(18,6);
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD COLUMN "tare_grams" numeric(18,6);
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD COLUMN "extra_pack_quantity" numeric(18,6);
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD CONSTRAINT "daily_inventory_method_valid" CHECK ("method" IN ('standard','deli','weight_volume') AND ("grams_per_liter" IS NULL OR "grams_per_liter" > 0) AND ("tare_grams" IS NULL OR "tare_grams" >= 0) AND ("extra_pack_quantity" IS NULL OR "extra_pack_quantity" > 0));
--> statement-breakpoint
ALTER TABLE "daily_inventory_entries" ADD COLUMN "measurement" jsonb;
