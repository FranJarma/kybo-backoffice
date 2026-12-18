CREATE TABLE "fudo_reports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "fingerprint" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('products', 'sales')),
  "first_day" date NOT NULL,
  "last_day" date NOT NULL CHECK ("last_day" >= "first_day"),
  "units" bigint NOT NULL CHECK ("units" > 0),
  "amount_cents" bigint NOT NULL CHECK ("amount_cents" >= 0),
  "rows" jsonb NOT NULL CHECK (jsonb_typeof("rows") = 'array'),
  "links" jsonb NOT NULL CHECK (jsonb_typeof("links") = 'array'),
  "revision" integer NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "updated_by" text NOT NULL REFERENCES "user"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "fudo_reports_branch_fingerprint" UNIQUE ("branch_id", "fingerprint")
);
