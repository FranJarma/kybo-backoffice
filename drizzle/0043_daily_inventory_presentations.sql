ALTER TABLE "daily_inventory_policies" ADD COLUMN "presentation_mode" text DEFAULT 'station' NOT NULL;
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD CONSTRAINT "daily_inventory_presentation_mode_valid" CHECK ("presentation_mode" in ('station','both','loose_station','groups_station'));
