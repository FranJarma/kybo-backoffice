ALTER TABLE IF EXISTS "cost_documents" ADD COLUMN "vat" jsonb;
--> statement-breakpoint
ALTER TABLE IF EXISTS "fudo_reports" ADD COLUMN "payments" jsonb;
--> statement-breakpoint
CREATE TABLE "fudo_terminal_settings" (
  "branch_id" uuid PRIMARY KEY REFERENCES "branches"("id"),
  "settings" jsonb NOT NULL CHECK (jsonb_typeof("settings")='object'),
  "revision" integer NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "updated_by" text REFERENCES "user"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
