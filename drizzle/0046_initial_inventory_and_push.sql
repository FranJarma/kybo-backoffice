CREATE TABLE "daily_inventory_initializations" (
  "branch_id" uuid PRIMARY KEY REFERENCES "branches"("id"),
  "count_id" uuid NOT NULL UNIQUE REFERENCES "daily_inventory_counts"("id"),
  "operation_id" uuid NOT NULL UNIQUE,
  "approved_at" timestamp with time zone NOT NULL DEFAULT now(),
  FOREIGN KEY ("operation_id","branch_id") REFERENCES "stock_operations"("id","branch_id")
);
--> statement-breakpoint
CREATE TABLE "inventory_push_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "endpoint" text NOT NULL UNIQUE,
  "p256dh" text NOT NULL,
  "auth" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "inventory_push_deliveries" (
  "count_id" uuid NOT NULL REFERENCES "daily_inventory_counts"("id"),
  "device_id" uuid NOT NULL REFERENCES "inventory_push_devices"("id") ON DELETE CASCADE,
  "attempts" integer NOT NULL DEFAULT 0,
  "next_attempt_at" timestamp with time zone NOT NULL DEFAULT now(),
  "sent_at" timestamp with time zone,
  PRIMARY KEY ("count_id","device_id")
);
--> statement-breakpoint
CREATE INDEX "inventory_push_pending" ON "inventory_push_deliveries" ("next_attempt_at") WHERE sent_at IS NULL AND attempts < 4;
