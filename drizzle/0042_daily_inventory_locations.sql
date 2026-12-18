ALTER TABLE "daily_inventory_entries" ADD COLUMN "location_counts" jsonb;
--> statement-breakpoint
ALTER TABLE "daily_inventory_counts" ADD COLUMN "replenishment" jsonb;
