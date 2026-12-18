CREATE TABLE "costing_profiles" (
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "revision" integer NOT NULL CHECK ("revision" > 0),
  "settings" jsonb NOT NULL CHECK (jsonb_typeof("settings") = 'object'),
  "updated_by" text REFERENCES "user"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("branch_id", "revision")
);
