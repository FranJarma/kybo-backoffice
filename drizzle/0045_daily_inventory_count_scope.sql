ALTER TABLE "daily_inventory_entries"
  ADD COLUMN "frequency" text NOT NULL DEFAULT 'daily',
  ADD CONSTRAINT "daily_inventory_entry_frequency" CHECK ("frequency" IN ('daily','weekly')),
  ALTER COLUMN "quantity" DROP NOT NULL,
  ADD CONSTRAINT "daily_inventory_entry_incomplete" CHECK (
    "quantity" IS NOT NULL OR (
      "location_counts" IS NOT NULL AND
      jsonb_path_exists("location_counts", '$[*] ? (@.quantity == null && @.measurement.draft.notCounted == true && @.measurement.draft.note != "")')
    )
  );
