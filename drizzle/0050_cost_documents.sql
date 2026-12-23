CREATE TABLE "cost_documents" (
  "id" uuid PRIMARY KEY,
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "actor_id" text NOT NULL REFERENCES "user"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "day" date NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('receipt','historical','expense')),
  "vendor" text NOT NULL,
  "number" text NOT NULL,
  "concept" text NOT NULL,
  "total" numeric(18,2) NOT NULL CHECK ("total" > 0),
  "shipping" numeric(18,2) NOT NULL CHECK ("shipping" >= 0 AND "shipping" < "total"),
  "lines" jsonb NOT NULL CHECK (jsonb_typeof("lines") = 'array'),
  "receipt_id" uuid UNIQUE,
  "photo_key" text,
  "photo_hash" text,
  "fingerprint" text NOT NULL,
  CONSTRAINT "cost_documents_receipt" FOREIGN KEY ("receipt_id","branch_id") REFERENCES "purchase_receipts"("id","branch_id"),
  CONSTRAINT "cost_documents_kind" CHECK (("kind"='receipt') = ("receipt_id" IS NOT NULL) AND ("kind"='expense') = (jsonb_array_length("lines")=0)),
  CONSTRAINT "cost_documents_fingerprint" UNIQUE ("branch_id","fingerprint"),
  CONSTRAINT "cost_documents_photo" UNIQUE ("branch_id","photo_hash")
);
--> statement-breakpoint
CREATE INDEX "cost_documents_date" ON "cost_documents" ("branch_id","day");
