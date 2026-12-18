CREATE TABLE "daily_inventory_policies" (
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "item_id" uuid NOT NULL REFERENCES "items"("id"),
  "frequency" text NOT NULL DEFAULT 'daily',
  "tolerance" numeric(18,6) NOT NULL DEFAULT 0,
  PRIMARY KEY ("branch_id", "item_id"),
  CONSTRAINT "daily_inventory_frequency_valid" CHECK ("frequency" IN ('daily','weekly','excluded')),
  CONSTRAINT "daily_inventory_policy_tolerance_nonnegative" CHECK ("tolerance" >= 0)
);
--> statement-breakpoint
ALTER TABLE "daily_inventory_entries"
  ADD COLUMN "tolerance" numeric(18,6) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "daily_inventory_tolerance_nonnegative" CHECK ("tolerance" >= 0);
