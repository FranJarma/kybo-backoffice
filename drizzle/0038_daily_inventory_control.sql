CREATE TABLE "daily_inventory_counts" (
  "id" uuid PRIMARY KEY NOT NULL,
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "business_date" date NOT NULL,
  "actor_id" text NOT NULL REFERENCES "user"("id"),
  "submitted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "daily_inventory_branch_date" ON "daily_inventory_counts" ("branch_id", "business_date");
--> statement-breakpoint
CREATE TABLE "daily_inventory_entries" (
  "count_id" uuid NOT NULL REFERENCES "daily_inventory_counts"("id"),
  "item_id" uuid NOT NULL REFERENCES "items"("id"),
  "name" text NOT NULL,
  "base_unit" text NOT NULL,
  "quantity" numeric(18,6) NOT NULL,
  "movement_totals" jsonb NOT NULL,
  "unit_cost" numeric(18,6),
  PRIMARY KEY ("count_id", "item_id"),
  CONSTRAINT "daily_inventory_quantity_nonnegative" CHECK ("quantity" >= 0),
  CONSTRAINT "daily_inventory_unit" CHECK ("base_unit" IN ('g','ml','unit')),
  CONSTRAINT "daily_inventory_cost_nonnegative" CHECK ("unit_cost" IS NULL OR "unit_cost" >= 0)
);
