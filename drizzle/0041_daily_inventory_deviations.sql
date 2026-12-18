ALTER TABLE "daily_inventory_counts" ADD COLUMN "result" jsonb;
--> statement-breakpoint
ALTER TABLE "daily_inventory_counts" ADD COLUMN "critical_items" jsonb;
--> statement-breakpoint
ALTER TABLE "daily_inventory_entries" ADD COLUMN "thresholds" jsonb;
--> statement-breakpoint
ALTER TABLE "daily_inventory_policies" ADD COLUMN "thresholds" jsonb;
--> statement-breakpoint
CREATE TABLE "daily_inventory_alert_reads" (
  "count_id" uuid NOT NULL REFERENCES "daily_inventory_counts"("id"),
  "user_id" text NOT NULL REFERENCES "user"("id"),
  "read_at" timestamptz NOT NULL,
  PRIMARY KEY ("count_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "daily_inventory_critical_alerts" ON "daily_inventory_counts" ("branch_id", "submitted_at" DESC)
WHERE "critical_items" IS NOT NULL;
