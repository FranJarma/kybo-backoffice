-- Additive foundation only. No stock values or transition baselines are changed.
-- New branches remain disabled until an administrator saves a complete policy.
-- Repeatable inside an explicit migration transaction.
CREATE UNIQUE INDEX IF NOT EXISTS count_movement_scope_identity ON stock_movements(id,branch_id,item_id,location_id);
CREATE INDEX IF NOT EXISTS count_movement_scope_cutoff ON stock_movements(branch_id,item_id,location_id,sequence);
CREATE INDEX IF NOT EXISTS count_reservation_scope ON reservation_allocations(branch_id,item_id,location_id,id);

CREATE TABLE IF NOT EXISTS "inventory_count_branch_settings" (
	"branch_id" uuid PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'disabled' NOT NULL,
	"time_zone" text NOT NULL,
	"effective_from" date,
	"effective_through" date,
	"opening_weekdays" integer[] DEFAULT '{}' NOT NULL,
	"opening_time" text,
	"deadline_time" text,
	"day_boundary" text,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"item_tolerances" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "count_settings_mode" CHECK ("inventory_count_branch_settings"."mode" in ('disabled','monitor','required')),
	CONSTRAINT "count_settings_revision" CHECK ("inventory_count_branch_settings"."revision">0 and "inventory_count_branch_settings"."policy_version">0),
	CONSTRAINT "count_settings_dates" CHECK ("inventory_count_branch_settings"."effective_through" is null or ("inventory_count_branch_settings"."effective_from" is not null and "inventory_count_branch_settings"."effective_through">="inventory_count_branch_settings"."effective_from")),
	CONSTRAINT "count_settings_weekdays" CHECK ("inventory_count_branch_settings"."opening_weekdays" <@ ARRAY[1,2,3,4,5,6,7]),
	CONSTRAINT "count_settings_times" CHECK (("inventory_count_branch_settings"."opening_time" is null or "inventory_count_branch_settings"."opening_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and ("inventory_count_branch_settings"."deadline_time" is null or "inventory_count_branch_settings"."deadline_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and ("inventory_count_branch_settings"."day_boundary" is null or "inventory_count_branch_settings"."day_boundary" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')),
	CONSTRAINT "count_settings_activation" CHECK ("inventory_count_branch_settings"."mode"='disabled' or ("inventory_count_branch_settings"."effective_from" is not null and cardinality("inventory_count_branch_settings"."opening_weekdays")>0 and "inventory_count_branch_settings"."opening_time" is not null and "inventory_count_branch_settings"."deadline_time" is not null and "inventory_count_branch_settings"."day_boundary" is not null))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_comparison_movements" (
	"comparison_id" uuid NOT NULL,
	"movement_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"sequence" bigint NOT NULL,
	"disposition" text NOT NULL,
	"attribution_id" uuid,
	CONSTRAINT "inventory_count_comparison_movements_comparison_id_movement_id_pk" PRIMARY KEY("comparison_id","movement_id"),
	CONSTRAINT "count_member_disposition" CHECK ("inventory_count_comparison_movements"."disposition" in ('physical','accounting','covered_by_observation','physical_interval','excluded') and ("inventory_count_comparison_movements"."disposition" not in ('covered_by_observation','physical_interval') or "inventory_count_comparison_movements"."attribution_id" is not null))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_comparisons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	"baseline_observation_id" uuid,
	"version" integer NOT NULL,
	"cutoff_start" bigint,
	"cutoff_end" bigint NOT NULL,
	"movement_count" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"expected_quantity" numeric(18, 6),
	"observed_quantity" numeric(18, 6) NOT NULL,
	"book_quantity" numeric(18, 6),
	"period_variance" numeric(18, 6),
	"book_variance" numeric(18, 6),
	"unit_cost" numeric(24, 6),
	"tolerance" numeric(18, 6),
	"coverage" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "count_comparison_version_positive" CHECK ("inventory_count_comparisons"."version">0 and "inventory_count_comparisons"."movement_count">=0),
	CONSTRAINT "count_comparison_cutoffs" CHECK ("inventory_count_comparisons"."cutoff_end">=0 and ("inventory_count_comparisons"."cutoff_start" is null or ("inventory_count_comparisons"."cutoff_start">=0 and "inventory_count_comparisons"."cutoff_start"<="inventory_count_comparisons"."cutoff_end")) and (("inventory_count_comparisons"."baseline_observation_id" is null)=("inventory_count_comparisons"."cutoff_start" is null))),
	CONSTRAINT "count_comparison_status" CHECK ("inventory_count_comparisons"."status" in ('initial','provisional','conclusive','not_comparable')),
	CONSTRAINT "count_comparison_values" CHECK ("inventory_count_comparisons"."observed_quantity">=0 and ("inventory_count_comparisons"."book_quantity" is null or "inventory_count_comparisons"."book_quantity">=0) and ("inventory_count_comparisons"."unit_cost" is null or "inventory_count_comparisons"."unit_cost">=0) and ("inventory_count_comparisons"."tolerance" is null or "inventory_count_comparisons"."tolerance">=0))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"original_entry_id" uuid,
	"item_code" text NOT NULL,
	"item_name" text NOT NULL,
	"item_class" text NOT NULL,
	"item_revision" integer NOT NULL,
	"location_name" text NOT NULL,
	"location_revision" integer NOT NULL,
	"base_unit" text NOT NULL,
	"stock_tracked" boolean DEFAULT true NOT NULL,
	"conversions" jsonb NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"exclusion_reason" text,
	"configuration_issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"manifest_revision" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"draft_quantity" numeric(18, 6),
	"draft_input" text,
	"draft_unit" text,
	"draft_conversion" jsonb,
	"draft_remainder" text,
	"note" text DEFAULT '' NOT NULL,
	"measured_by" text,
	"measured_at" timestamp with time zone,
	"current_snapshot_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "count_entry_base_unit" CHECK ("inventory_count_entries"."base_unit" in ('g','ml','unit')),
	CONSTRAINT "count_entry_quantity" CHECK ("inventory_count_entries"."draft_quantity" is null or "inventory_count_entries"."draft_quantity">=0),
	CONSTRAINT "count_entry_revision" CHECK ("inventory_count_entries"."revision">0 and "inventory_count_entries"."item_revision">0 and "inventory_count_entries"."location_revision">0),
	CONSTRAINT "count_entry_exclusion" CHECK ("inventory_count_entries"."required" or ("inventory_count_entries"."exclusion_reason" is not null and length(trim("inventory_count_entries"."exclusion_reason"))>0))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_manifests" (
	"session_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"settings_revision" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"rows" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_count_manifests_session_id_revision_pk" PRIMARY KEY("session_id","revision"),
	CONSTRAINT "count_manifest_revision" CHECK ("inventory_count_manifests"."revision">0 and jsonb_typeof("inventory_count_manifests"."rows")='array')
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_movement_attributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"movement_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"supersedes_id" uuid,
	"assignment" text NOT NULL,
	"covered_observation_id" uuid,
	"interval_start_observation_id" uuid,
	"interval_end_observation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "count_timing_assignment" CHECK ("inventory_count_movement_attributions"."version">0 and (("inventory_count_movement_attributions"."assignment"='covered_by_observation' and "inventory_count_movement_attributions"."covered_observation_id" is not null and "inventory_count_movement_attributions"."interval_start_observation_id" is null and "inventory_count_movement_attributions"."interval_end_observation_id" is null) or ("inventory_count_movement_attributions"."assignment"='physical_interval' and "inventory_count_movement_attributions"."covered_observation_id" is null and "inventory_count_movement_attributions"."interval_start_observation_id" is not null and "inventory_count_movement_attributions"."interval_end_observation_id" is not null and "inventory_count_movement_attributions"."interval_start_observation_id"<>"inventory_count_movement_attributions"."interval_end_observation_id")))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_observations" (
	"sequence" bigserial NOT NULL CONSTRAINT "inventory_count_observations_sequence_unique" UNIQUE,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"manifest_revision" integer NOT NULL,
	"kind" text DEFAULT 'measurement' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"original_observation_id" uuid,
	"supersedes_observation_id" uuid,
	"previous_observation_id" uuid,
	"quantity" numeric(18, 6) NOT NULL,
	"input_text" text NOT NULL,
	"input_unit" text NOT NULL,
	"conversion" jsonb NOT NULL,
	"remainder_input" text DEFAULT '' NOT NULL,
	"measured_by" text NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cutoff_sequence" bigint NOT NULL,
	"reason" text,
	"evidence" text,
	"note" text DEFAULT '' NOT NULL,
	CONSTRAINT "count_observation_quantity" CHECK ("inventory_count_observations"."quantity">=0 and "inventory_count_observations"."cutoff_sequence">=0),
	CONSTRAINT "count_observation_kind" CHECK (("inventory_count_observations"."kind"='measurement' and "inventory_count_observations"."version"=1 and "inventory_count_observations"."original_observation_id" is null and "inventory_count_observations"."supersedes_observation_id" is null) or ("inventory_count_observations"."kind"='transcription_amendment' and "inventory_count_observations"."version">1 and "inventory_count_observations"."original_observation_id" is not null and "inventory_count_observations"."supersedes_observation_id" is not null and "inventory_count_observations"."original_observation_id"<>"inventory_count_observations"."id" and "inventory_count_observations"."supersedes_observation_id"<>"inventory_count_observations"."id" and "inventory_count_observations"."reason" is not null and "inventory_count_observations"."evidence" is not null and length(trim("inventory_count_observations"."reason"))>0 and length(trim("inventory_count_observations"."evidence"))>0))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_reconciliation_lots" (
	"reconciliation_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"value" numeric(24, 6),
	CONSTRAINT "inventory_count_reconciliation_lots_reconciliation_id_lot_id_pk" PRIMARY KEY("reconciliation_id","lot_id"),
	CONSTRAINT "count_reconciliation_lot_quantity" CHECK ("inventory_count_reconciliation_lots"."quantity"<>0 and ("inventory_count_reconciliation_lots"."value" is null or "inventory_count_reconciliation_lots"."quantity"*"inventory_count_reconciliation_lots"."value">=0))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"adjustment_id" uuid NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"actor_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "count_reconciliation_quantity" CHECK ("inventory_count_reconciliations"."quantity"<>0 and length(trim("inventory_count_reconciliations"."reason"))>0)
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_review_events" (
	"sequence" bigserial NOT NULL CONSTRAINT "inventory_count_review_events_sequence_unique" UNIQUE,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"session_id" uuid,
	"entry_id" uuid,
	"observation_id" uuid,
	"related_session_id" uuid,
	"settings_revision" integer,
	"session_revision" integer,
	"operation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"actor_id" text NOT NULL,
	"reason" text NOT NULL,
	"evidence" text,
	"assignment_from" text,
	"assignment_to" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "count_review_event_kind" CHECK ("inventory_count_review_events"."kind" in ('settings_saved','session_created','session_assigned','scope_revised','session_submitted','session_cancelled','correction_requested','transcription_amended','recount_created','movement_timing_classified','review_recorded','opening_override','reconciled')),
	CONSTRAINT "count_review_event_reason" CHECK (length(trim("inventory_count_review_events"."reason"))>0 and ("inventory_count_review_events"."entry_id" is null or "inventory_count_review_events"."session_id" is not null) and ("inventory_count_review_events"."observation_id" is null or "inventory_count_review_events"."entry_id" is not null)),
	CONSTRAINT "count_review_assignment" CHECK ("inventory_count_review_events"."kind"<>'session_assigned' or ("inventory_count_review_events"."session_id" is not null and "inventory_count_review_events"."assignment_from" is not null and "inventory_count_review_events"."assignment_to" is not null and "inventory_count_review_events"."session_revision" is not null))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_scope" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"settings_revision" integer NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid,
	"location_id" uuid,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "count_scope_kind" CHECK (("inventory_count_scope"."kind"='location' and "inventory_count_scope"."item_id" is null and "inventory_count_scope"."location_id" is not null) or ("inventory_count_scope"."kind"='exclusion' and "inventory_count_scope"."item_id" is not null and "inventory_count_scope"."reason" is not null and length(trim("inventory_count_scope"."reason"))>0))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"opening_date" date NOT NULL,
	"kind" text DEFAULT 'opening' NOT NULL,
	"opening_session_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"settings_revision" integer NOT NULL,
	"policy_snapshot" jsonb NOT NULL,
	"manifest_revision" integer DEFAULT 1 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"assigned_to" text NOT NULL,
	"created_by" text NOT NULL,
	"pending_movements" boolean,
	"pending_movements_note" text DEFAULT '' NOT NULL,
	"submitted_by" text,
	"submitted_at" timestamp with time zone,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"cancellation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "count_session_kind" CHECK (("inventory_count_sessions"."kind"='opening' and "inventory_count_sessions"."opening_session_id" is null) or ("inventory_count_sessions"."kind"='recount' and "inventory_count_sessions"."opening_session_id" is not null and "inventory_count_sessions"."opening_session_id"<>"inventory_count_sessions"."id")),
	CONSTRAINT "count_session_status" CHECK ("inventory_count_sessions"."status" in ('draft','submitted','cancelled')),
	CONSTRAINT "count_session_revision" CHECK ("inventory_count_sessions"."revision">0 and "inventory_count_sessions"."manifest_revision">0),
	CONSTRAINT "count_session_submission" CHECK (("inventory_count_sessions"."status"='submitted')=("inventory_count_sessions"."submitted_at" is not null and "inventory_count_sessions"."submitted_by" is not null) and ("inventory_count_sessions"."status"<>'submitted' or ("inventory_count_sessions"."pending_movements" is not null and (not "inventory_count_sessions"."pending_movements" or length(trim("inventory_count_sessions"."pending_movements_note"))>0)))),
	CONSTRAINT "count_session_cancellation" CHECK (("inventory_count_sessions"."status"='cancelled')=("inventory_count_sessions"."cancelled_at" is not null and "inventory_count_sessions"."cancelled_by" is not null and "inventory_count_sessions"."cancellation_reason" is not null and length(trim("inventory_count_sessions"."cancellation_reason"))>0))
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_settings_versions" (
	"branch_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"policy" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_count_settings_versions_branch_id_revision_pk" PRIMARY KEY("branch_id","revision"),
	CONSTRAINT "count_settings_version_positive" CHECK ("inventory_count_settings_versions"."revision">0)
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_count_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"token" text NOT NULL,
	"entry_revision" integer NOT NULL,
	"manifest_revision" integer NOT NULL,
	"actor_id" text NOT NULL,
	"cutoff_sequence" bigint NOT NULL,
	"scope_fingerprint" text NOT NULL,
	"stock_snapshot" jsonb NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "count_snapshot_revision" CHECK ("inventory_count_snapshots"."entry_revision">0 and "inventory_count_snapshots"."cutoff_sequence">=0),
	CONSTRAINT "count_snapshot_expiry" CHECK ("inventory_count_snapshots"."expires_at" is null or "inventory_count_snapshots"."expires_at">"inventory_count_snapshots"."captured_at")
);

--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_comparison_version" ON "inventory_count_comparisons" USING btree ("entry_id","version");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_comparison_scope_identity" ON "inventory_count_comparisons" USING btree ("id","branch_id","item_id","location_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_entry_pair" ON "inventory_count_entries" USING btree ("session_id","item_id","location_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_entry_branch_identity" ON "inventory_count_entries" USING btree ("id","session_id","branch_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_entry_scope_identity" ON "inventory_count_entries" USING btree ("id","branch_id","item_id","location_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_manifest_branch_identity" ON "inventory_count_manifests" USING btree ("session_id","revision","branch_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_timing_movement_version" ON "inventory_count_movement_attributions" USING btree ("movement_id","version");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_timing_scope_identity" ON "inventory_count_movement_attributions" USING btree ("id","movement_id","branch_id","item_id","location_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_observation_version" ON "inventory_count_observations" USING btree ("entry_id","version");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_observation_measurement" ON "inventory_count_observations" USING btree ("entry_id") WHERE "inventory_count_observations"."kind"='measurement';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_observation_entry_identity" ON "inventory_count_observations" USING btree ("id","entry_id","session_id","branch_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_observation_scope_identity" ON "inventory_count_observations" USING btree ("id","branch_id","item_id","location_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "count_observation_baseline" ON "inventory_count_observations" USING btree ("branch_id","item_id","location_id","sequence");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_reconciliation_observation" ON "inventory_count_reconciliations" USING btree ("observation_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_reconciliation_operation_entry" ON "inventory_count_reconciliations" USING btree ("operation_id","entry_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_reconciliation_document_entry" ON "inventory_count_reconciliations" USING btree ("document_id","entry_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_reconciliation_scope_identity" ON "inventory_count_reconciliations" USING btree ("id","branch_id","item_id","location_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_review_event_branch" ON "inventory_count_review_events" USING btree ("id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "count_review_event_session" ON "inventory_count_review_events" USING btree ("branch_id","session_id","sequence");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_scope_location_unique" ON "inventory_count_scope" USING btree ("branch_id","settings_revision","location_id") WHERE "inventory_count_scope"."kind"='location';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_scope_item_unique" ON "inventory_count_scope" USING btree ("branch_id","settings_revision","item_id") WHERE "inventory_count_scope"."kind"='exclusion' and "inventory_count_scope"."location_id" is null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_scope_pair_unique" ON "inventory_count_scope" USING btree ("branch_id","settings_revision","item_id","location_id") WHERE "inventory_count_scope"."kind"='exclusion' and "inventory_count_scope"."location_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_session_branch_identity" ON "inventory_count_sessions" USING btree ("id","branch_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_canonical_opening" ON "inventory_count_sessions" USING btree ("branch_id","opening_date") WHERE "inventory_count_sessions"."kind"='opening';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "count_session_queue" ON "inventory_count_sessions" USING btree ("branch_id","status","opening_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "count_session_assignee" ON "inventory_count_sessions" USING btree ("branch_id","assigned_to","status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_snapshot_token" ON "inventory_count_snapshots" USING btree ("token");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "count_snapshot_entry_identity" ON "inventory_count_snapshots" USING btree ("id","entry_id","session_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "count_snapshot_entry_recent" ON "inventory_count_snapshots" USING btree ("entry_id","captured_at");
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_branch_settings'::regclass AND conname='inventory_count_branch_settings_branch_id_branches_id_fk') THEN
  ALTER TABLE "inventory_count_branch_settings" ADD CONSTRAINT "inventory_count_branch_settings_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_branch_settings'::regclass AND conname='inventory_count_branch_settings_updated_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_branch_settings" ADD CONSTRAINT "inventory_count_branch_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_comparison_movements'::regclass AND conname='count_member_comparison_fk') THEN
  ALTER TABLE "inventory_count_comparison_movements" ADD CONSTRAINT "count_member_comparison_fk" FOREIGN KEY ("comparison_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_comparisons"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_comparison_movements'::regclass AND conname='count_member_movement_fk') THEN
  ALTER TABLE "inventory_count_comparison_movements" ADD CONSTRAINT "count_member_movement_fk" FOREIGN KEY ("movement_id","branch_id","item_id","location_id") REFERENCES "public"."stock_movements"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_comparison_movements'::regclass AND conname='count_member_attribution_fk') THEN
  ALTER TABLE "inventory_count_comparison_movements" ADD CONSTRAINT "count_member_attribution_fk" FOREIGN KEY ("attribution_id","movement_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_movement_attributions"("id","movement_id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_comparisons'::regclass AND conname='inventory_count_comparisons_created_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_comparisons" ADD CONSTRAINT "inventory_count_comparisons_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_comparisons'::regclass AND conname='count_comparison_observation_fk') THEN
  ALTER TABLE "inventory_count_comparisons" ADD CONSTRAINT "count_comparison_observation_fk" FOREIGN KEY ("observation_id","entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_observations"("id","entry_id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_comparisons'::regclass AND conname='count_comparison_scope_fk') THEN
  ALTER TABLE "inventory_count_comparisons" ADD CONSTRAINT "count_comparison_scope_fk" FOREIGN KEY ("entry_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_entries"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_comparisons'::regclass AND conname='count_comparison_baseline_fk') THEN
  ALTER TABLE "inventory_count_comparisons" ADD CONSTRAINT "count_comparison_baseline_fk" FOREIGN KEY ("baseline_observation_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_observations"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_entries'::regclass AND conname='inventory_count_entries_item_id_items_id_fk') THEN
  ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "inventory_count_entries_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_entries'::regclass AND conname='inventory_count_entries_measured_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "inventory_count_entries_measured_by_user_id_fk" FOREIGN KEY ("measured_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_entries'::regclass AND conname='inventory_count_entries_current_snapshot_id_inventory_count_snapshots_id_fk') THEN
  ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "inventory_count_entries_current_snapshot_id_inventory_count_snapshots_id_fk" FOREIGN KEY ("current_snapshot_id") REFERENCES "public"."inventory_count_snapshots"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_entries'::regclass AND conname='count_entry_manifest_fk') THEN
  ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "count_entry_manifest_fk" FOREIGN KEY ("session_id","manifest_revision","branch_id") REFERENCES "public"."inventory_count_manifests"("session_id","revision","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_entries'::regclass AND conname='count_entry_location_fk') THEN
  ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "count_entry_location_fk" FOREIGN KEY ("location_id","branch_id") REFERENCES "public"."locations"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_entries'::regclass AND conname='count_entry_original_fk') THEN
  ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "count_entry_original_fk" FOREIGN KEY ("original_entry_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_entries"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_manifests'::regclass AND conname='inventory_count_manifests_created_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_manifests" ADD CONSTRAINT "inventory_count_manifests_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_manifests'::regclass AND conname='count_manifest_session_fk') THEN
  ALTER TABLE "inventory_count_manifests" ADD CONSTRAINT "count_manifest_session_fk" FOREIGN KEY ("session_id","branch_id") REFERENCES "public"."inventory_count_sessions"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_manifests'::regclass AND conname='count_manifest_settings_fk') THEN
  ALTER TABLE "inventory_count_manifests" ADD CONSTRAINT "count_manifest_settings_fk" FOREIGN KEY ("branch_id","settings_revision") REFERENCES "public"."inventory_count_settings_versions"("branch_id","revision") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_movement_attributions'::regclass AND conname='count_timing_event_fk') THEN
  ALTER TABLE "inventory_count_movement_attributions" ADD CONSTRAINT "count_timing_event_fk" FOREIGN KEY ("event_id","branch_id") REFERENCES "public"."inventory_count_review_events"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_movement_attributions'::regclass AND conname='count_timing_movement_fk') THEN
  ALTER TABLE "inventory_count_movement_attributions" ADD CONSTRAINT "count_timing_movement_fk" FOREIGN KEY ("movement_id","branch_id","item_id","location_id") REFERENCES "public"."stock_movements"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_movement_attributions'::regclass AND conname='count_timing_supersedes_fk') THEN
  ALTER TABLE "inventory_count_movement_attributions" ADD CONSTRAINT "count_timing_supersedes_fk" FOREIGN KEY ("supersedes_id","movement_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_movement_attributions"("id","movement_id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_movement_attributions'::regclass AND conname='count_timing_covered_fk') THEN
  ALTER TABLE "inventory_count_movement_attributions" ADD CONSTRAINT "count_timing_covered_fk" FOREIGN KEY ("covered_observation_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_observations"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_movement_attributions'::regclass AND conname='count_timing_start_fk') THEN
  ALTER TABLE "inventory_count_movement_attributions" ADD CONSTRAINT "count_timing_start_fk" FOREIGN KEY ("interval_start_observation_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_observations"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_movement_attributions'::regclass AND conname='count_timing_end_fk') THEN
  ALTER TABLE "inventory_count_movement_attributions" ADD CONSTRAINT "count_timing_end_fk" FOREIGN KEY ("interval_end_observation_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_observations"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_observations'::regclass AND conname='inventory_count_observations_measured_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_observations" ADD CONSTRAINT "inventory_count_observations_measured_by_user_id_fk" FOREIGN KEY ("measured_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_observations'::regclass AND conname='inventory_count_observations_recorded_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_observations" ADD CONSTRAINT "inventory_count_observations_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_observations'::regclass AND conname='count_observation_snapshot_fk') THEN
  ALTER TABLE "inventory_count_observations" ADD CONSTRAINT "count_observation_snapshot_fk" FOREIGN KEY ("snapshot_id","entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_snapshots"("id","entry_id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_observations'::regclass AND conname='count_observation_scope_fk') THEN
  ALTER TABLE "inventory_count_observations" ADD CONSTRAINT "count_observation_scope_fk" FOREIGN KEY ("entry_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_entries"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_observations'::regclass AND conname='count_observation_original_fk') THEN
  ALTER TABLE "inventory_count_observations" ADD CONSTRAINT "count_observation_original_fk" FOREIGN KEY ("original_observation_id","entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_observations"("id","entry_id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_observations'::regclass AND conname='count_observation_supersedes_fk') THEN
  ALTER TABLE "inventory_count_observations" ADD CONSTRAINT "count_observation_supersedes_fk" FOREIGN KEY ("supersedes_observation_id","entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_observations"("id","entry_id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_observations'::regclass AND conname='count_observation_previous_fk') THEN
  ALTER TABLE "inventory_count_observations" ADD CONSTRAINT "count_observation_previous_fk" FOREIGN KEY ("previous_observation_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_observations"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliation_lots'::regclass AND conname='count_reconciliation_lot_header_fk') THEN
  ALTER TABLE "inventory_count_reconciliation_lots" ADD CONSTRAINT "count_reconciliation_lot_header_fk" FOREIGN KEY ("reconciliation_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_reconciliations"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliation_lots'::regclass AND conname='count_reconciliation_lot_item_fk') THEN
  ALTER TABLE "inventory_count_reconciliation_lots" ADD CONSTRAINT "count_reconciliation_lot_item_fk" FOREIGN KEY ("lot_id","item_id") REFERENCES "public"."inventory_lots"("id","item_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliation_lots'::regclass AND conname='count_reconciliation_lot_location_fk') THEN
  ALTER TABLE "inventory_count_reconciliation_lots" ADD CONSTRAINT "count_reconciliation_lot_location_fk" FOREIGN KEY ("lot_id","location_id","branch_id") REFERENCES "public"."lot_location_balances"("lot_id","location_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliations'::regclass AND conname='inventory_count_reconciliations_actor_id_user_id_fk') THEN
  ALTER TABLE "inventory_count_reconciliations" ADD CONSTRAINT "inventory_count_reconciliations_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliations'::regclass AND conname='count_reconciliation_observation_fk') THEN
  ALTER TABLE "inventory_count_reconciliations" ADD CONSTRAINT "count_reconciliation_observation_fk" FOREIGN KEY ("observation_id","entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_observations"("id","entry_id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliations'::regclass AND conname='count_reconciliation_scope_fk') THEN
  ALTER TABLE "inventory_count_reconciliations" ADD CONSTRAINT "count_reconciliation_scope_fk" FOREIGN KEY ("entry_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_entries"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliations'::regclass AND conname='count_reconciliation_operation_fk') THEN
  ALTER TABLE "inventory_count_reconciliations" ADD CONSTRAINT "count_reconciliation_operation_fk" FOREIGN KEY ("operation_id","branch_id") REFERENCES "public"."stock_operations"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliations'::regclass AND conname='count_reconciliation_document_fk') THEN
  ALTER TABLE "inventory_count_reconciliations" ADD CONSTRAINT "count_reconciliation_document_fk" FOREIGN KEY ("document_id","branch_id") REFERENCES "public"."stock_documents"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_reconciliations'::regclass AND conname='count_reconciliation_adjustment_fk') THEN
  ALTER TABLE "inventory_count_reconciliations" ADD CONSTRAINT "count_reconciliation_adjustment_fk" FOREIGN KEY ("adjustment_id","branch_id") REFERENCES "public"."stock_adjustments"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='inventory_count_review_events_branch_id_branches_id_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "inventory_count_review_events_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='inventory_count_review_events_actor_id_user_id_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "inventory_count_review_events_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='inventory_count_review_events_assignment_from_user_id_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "inventory_count_review_events_assignment_from_user_id_fk" FOREIGN KEY ("assignment_from") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='inventory_count_review_events_assignment_to_user_id_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "inventory_count_review_events_assignment_to_user_id_fk" FOREIGN KEY ("assignment_to") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='count_review_session_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "count_review_session_fk" FOREIGN KEY ("session_id","branch_id") REFERENCES "public"."inventory_count_sessions"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='count_review_entry_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "count_review_entry_fk" FOREIGN KEY ("entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_entries"("id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='count_review_observation_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "count_review_observation_fk" FOREIGN KEY ("observation_id","entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_observations"("id","entry_id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='count_review_related_session_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "count_review_related_session_fk" FOREIGN KEY ("related_session_id","branch_id") REFERENCES "public"."inventory_count_sessions"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='count_review_settings_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "count_review_settings_fk" FOREIGN KEY ("branch_id","settings_revision") REFERENCES "public"."inventory_count_settings_versions"("branch_id","revision") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_review_events'::regclass AND conname='count_review_operation_fk') THEN
  ALTER TABLE "inventory_count_review_events" ADD CONSTRAINT "count_review_operation_fk" FOREIGN KEY ("operation_id","branch_id") REFERENCES "public"."stock_operations"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_scope'::regclass AND conname='inventory_count_scope_item_id_items_id_fk') THEN
  ALTER TABLE "inventory_count_scope" ADD CONSTRAINT "inventory_count_scope_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_scope'::regclass AND conname='inventory_count_scope_created_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_scope" ADD CONSTRAINT "inventory_count_scope_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_scope'::regclass AND conname='count_scope_settings_fk') THEN
  ALTER TABLE "inventory_count_scope" ADD CONSTRAINT "count_scope_settings_fk" FOREIGN KEY ("branch_id","settings_revision") REFERENCES "public"."inventory_count_settings_versions"("branch_id","revision") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_scope'::regclass AND conname='count_scope_location_fk') THEN
  ALTER TABLE "inventory_count_scope" ADD CONSTRAINT "count_scope_location_fk" FOREIGN KEY ("location_id","branch_id") REFERENCES "public"."locations"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_sessions'::regclass AND conname='inventory_count_sessions_branch_id_branches_id_fk') THEN
  ALTER TABLE "inventory_count_sessions" ADD CONSTRAINT "inventory_count_sessions_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_sessions'::regclass AND conname='inventory_count_sessions_assigned_to_user_id_fk') THEN
  ALTER TABLE "inventory_count_sessions" ADD CONSTRAINT "inventory_count_sessions_assigned_to_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_sessions'::regclass AND conname='inventory_count_sessions_created_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_sessions" ADD CONSTRAINT "inventory_count_sessions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_sessions'::regclass AND conname='inventory_count_sessions_submitted_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_sessions" ADD CONSTRAINT "inventory_count_sessions_submitted_by_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_sessions'::regclass AND conname='inventory_count_sessions_cancelled_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_sessions" ADD CONSTRAINT "inventory_count_sessions_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_sessions'::regclass AND conname='count_session_opening_fk') THEN
  ALTER TABLE "inventory_count_sessions" ADD CONSTRAINT "count_session_opening_fk" FOREIGN KEY ("opening_session_id","branch_id") REFERENCES "public"."inventory_count_sessions"("id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_sessions'::regclass AND conname='count_session_settings_fk') THEN
  ALTER TABLE "inventory_count_sessions" ADD CONSTRAINT "count_session_settings_fk" FOREIGN KEY ("branch_id","settings_revision") REFERENCES "public"."inventory_count_settings_versions"("branch_id","revision") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_settings_versions'::regclass AND conname='inventory_count_settings_versions_branch_id_branches_id_fk') THEN
  ALTER TABLE "inventory_count_settings_versions" ADD CONSTRAINT "inventory_count_settings_versions_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_settings_versions'::regclass AND conname='inventory_count_settings_versions_created_by_user_id_fk') THEN
  ALTER TABLE "inventory_count_settings_versions" ADD CONSTRAINT "inventory_count_settings_versions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_snapshots'::regclass AND conname='inventory_count_snapshots_actor_id_user_id_fk') THEN
  ALTER TABLE "inventory_count_snapshots" ADD CONSTRAINT "inventory_count_snapshots_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_snapshots'::regclass AND conname='count_snapshot_entry_fk') THEN
  ALTER TABLE "inventory_count_snapshots" ADD CONSTRAINT "count_snapshot_entry_fk" FOREIGN KEY ("entry_id","session_id","branch_id") REFERENCES "public"."inventory_count_entries"("id","session_id","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_snapshots'::regclass AND conname='count_snapshot_scope_fk') THEN
  ALTER TABLE "inventory_count_snapshots" ADD CONSTRAINT "count_snapshot_scope_fk" FOREIGN KEY ("entry_id","branch_id","item_id","location_id") REFERENCES "public"."inventory_count_entries"("id","branch_id","item_id","location_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory_count_snapshots'::regclass AND conname='count_snapshot_manifest_fk') THEN
  ALTER TABLE "inventory_count_snapshots" ADD CONSTRAINT "count_snapshot_manifest_fk" FOREIGN KEY ("session_id","manifest_revision","branch_id") REFERENCES "public"."inventory_count_manifests"("session_id","revision","branch_id") ON DELETE restrict ON UPDATE no action;
 END IF;
END $$;

--> statement-breakpoint
-- The ledger's append-only pattern also protects evidence from direct SQL.
CREATE OR REPLACE FUNCTION kybo_count_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Immutable inventory count evidence: append a new event';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kybo_count_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_kind text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Inventory count sessions must be cancelled, not deleted'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.status<>'draft' THEN RAISE EXCEPTION 'Immutable submitted or cancelled inventory count session'; END IF;
  IF ROW(NEW.id,NEW.branch_id,NEW.opening_date,NEW.kind,NEW.opening_session_id,NEW.created_by,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.branch_id,OLD.opening_date,OLD.kind,OLD.opening_session_id,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Inventory count session identity is immutable';
  END IF;
  IF NEW.manifest_revision<OLD.manifest_revision OR NEW.revision<OLD.revision OR NEW.settings_revision<OLD.settings_revision THEN
   RAISE EXCEPTION 'Inventory count revisions cannot go backwards';
  END IF;
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to AND NOT EXISTS (
   SELECT 1 FROM inventory_count_review_events e WHERE e.session_id=OLD.id AND e.branch_id=OLD.branch_id
    AND e.kind='session_assigned' AND e.session_revision=NEW.revision
    AND e.assignment_from=OLD.assigned_to AND e.assignment_to=NEW.assigned_to
  ) THEN RAISE EXCEPTION 'Inventory count handoff needs an explicit assignment event'; END IF;
 END IF;
 IF NEW.kind='recount' THEN
  SELECT kind INTO parent_kind FROM inventory_count_sessions WHERE id=NEW.opening_session_id AND branch_id=NEW.branch_id;
  IF parent_kind IS DISTINCT FROM 'opening' THEN RAISE EXCEPTION 'A recount must refer to its canonical opening'; END IF;
 END IF;
 IF NEW.status='submitted' THEN
  IF NOT EXISTS (SELECT 1 FROM inventory_count_manifests m WHERE m.session_id=NEW.id AND m.branch_id=NEW.branch_id AND m.revision=NEW.manifest_revision) THEN
   RAISE EXCEPTION 'The submitted manifest is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM inventory_count_entries e WHERE e.session_id=NEW.id AND e.branch_id=NEW.branch_id AND e.manifest_revision=NEW.manifest_revision) OR EXISTS (
   SELECT 1 FROM inventory_count_entries e WHERE e.session_id=NEW.id AND e.required AND NOT EXISTS (
    SELECT 1 FROM inventory_count_observations o WHERE o.entry_id=e.id AND o.kind='measurement' AND o.manifest_revision=NEW.manifest_revision
   )
  ) THEN RAISE EXCEPTION 'Every required inventory count row needs an observation'; END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kybo_count_draft_child_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status text; snapshot_entry uuid;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Inventory count rows cannot be removed; retain an explicit exception'; END IF;
 SELECT status INTO parent_status FROM inventory_count_sessions WHERE id=NEW.session_id AND branch_id=NEW.branch_id FOR UPDATE;
 IF parent_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'The inventory count manifest is frozen'; END IF;
 IF TG_TABLE_NAME='inventory_count_entries' THEN
  IF TG_OP='UPDATE' THEN
   IF ROW(NEW.id,NEW.session_id,NEW.branch_id,NEW.item_id,NEW.location_id,NEW.original_entry_id)
      IS DISTINCT FROM ROW(OLD.id,OLD.session_id,OLD.branch_id,OLD.item_id,OLD.location_id,OLD.original_entry_id) THEN
    RAISE EXCEPTION 'Inventory count row identity is immutable';
   END IF;
   IF OLD.draft_quantity IS NOT NULL AND ROW(NEW.draft_quantity,NEW.draft_input,NEW.draft_unit,NEW.draft_conversion,NEW.measured_by)
      IS DISTINCT FROM ROW(OLD.draft_quantity,OLD.draft_input,OLD.draft_unit,OLD.draft_conversion,OLD.measured_by)
      AND (NEW.current_snapshot_id IS NULL OR NEW.current_snapshot_id IS NOT DISTINCT FROM OLD.current_snapshot_id) THEN
    RAISE EXCEPTION 'Changing a measurement requires a new snapshot and token';
   END IF;
  END IF;
  IF NEW.current_snapshot_id IS NOT NULL THEN
   SELECT entry_id INTO snapshot_entry FROM inventory_count_snapshots WHERE id=NEW.current_snapshot_id AND branch_id=NEW.branch_id AND session_id=NEW.session_id;
   IF snapshot_entry IS DISTINCT FROM NEW.id THEN RAISE EXCEPTION 'The measurement token belongs to another row'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kybo_count_observation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s inventory_count_sessions; snap inventory_count_snapshots; original inventory_count_observations; previous inventory_count_observations;
BEGIN
 SELECT * INTO s FROM inventory_count_sessions WHERE id=NEW.session_id AND branch_id=NEW.branch_id FOR UPDATE;
 SELECT * INTO snap FROM inventory_count_snapshots WHERE id=NEW.snapshot_id;
 IF snap.id IS NULL OR ROW(snap.entry_id,snap.session_id,snap.branch_id,snap.item_id,snap.location_id)
    IS DISTINCT FROM ROW(NEW.entry_id,NEW.session_id,NEW.branch_id,NEW.item_id,NEW.location_id) THEN
  RAISE EXCEPTION 'Observation snapshot scope mismatch';
 END IF;
 IF NEW.cutoff_sequence IS DISTINCT FROM snap.cutoff_sequence OR NEW.measured_by IS DISTINCT FROM snap.actor_id THEN
  RAISE EXCEPTION 'Observation must retain its physical cutoff and measuring author';
 END IF;
 IF NEW.kind='measurement' THEN
  IF s.status IS DISTINCT FROM 'draft' OR NEW.manifest_revision<>s.manifest_revision THEN
   RAISE EXCEPTION 'A physical observation requires the current draft manifest';
  END IF;
 ELSE
  SELECT * INTO original FROM inventory_count_observations WHERE id=NEW.original_observation_id;
  SELECT * INTO previous FROM inventory_count_observations WHERE id=NEW.supersedes_observation_id;
  IF s.status IS DISTINCT FROM 'submitted' OR original.kind IS DISTINCT FROM 'measurement'
     OR ROW(NEW.snapshot_id,NEW.cutoff_sequence,NEW.measured_by,NEW.measured_at,NEW.manifest_revision,NEW.previous_observation_id)
        IS DISTINCT FROM ROW(original.snapshot_id,original.cutoff_sequence,original.measured_by,original.measured_at,original.manifest_revision,original.previous_observation_id)
     OR NEW.version<>previous.version+1
     OR (previous.id<>original.id AND previous.original_observation_id IS DISTINCT FROM original.id)
     OR previous.version<>(SELECT max(version) FROM inventory_count_observations WHERE entry_id=NEW.entry_id) THEN
   RAISE EXCEPTION 'Transcription amendments preserve the original physical observation and append to its version chain';
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kybo_count_comparison_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE observation inventory_count_observations; baseline inventory_count_observations; parent_status text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Inventory count comparisons cannot be deleted'; END IF;
 IF TG_OP='UPDATE' AND OLD.published_at IS NOT NULL THEN RAISE EXCEPTION 'Published inventory count comparisons are immutable'; END IF;
 SELECT status INTO parent_status FROM inventory_count_sessions WHERE id=NEW.session_id AND branch_id=NEW.branch_id;
 IF parent_status IS DISTINCT FROM 'submitted' THEN RAISE EXCEPTION 'Comparison requires a submitted observation'; END IF;
 IF NEW.published_at IS NOT NULL THEN
  SELECT * INTO observation FROM inventory_count_observations WHERE id=NEW.observation_id;
  IF NEW.cutoff_end IS DISTINCT FROM observation.cutoff_sequence OR NEW.observed_quantity IS DISTINCT FROM observation.quantity THEN
   RAISE EXCEPTION 'Comparison must preserve the selected observation and cutoff';
  END IF;
  IF NEW.baseline_observation_id IS NOT NULL THEN
   SELECT * INTO baseline FROM inventory_count_observations WHERE id=NEW.baseline_observation_id;
   IF NEW.cutoff_start IS DISTINCT FROM baseline.cutoff_sequence THEN RAISE EXCEPTION 'Comparison baseline cutoff mismatch'; END IF;
  END IF;
  IF NEW.movement_count<>(SELECT count(*) FROM inventory_count_comparison_movements WHERE comparison_id=NEW.id) THEN
   RAISE EXCEPTION 'Publish the exact movement membership before the comparison';
  END IF;
  IF EXISTS (SELECT 1 FROM inventory_count_comparison_movements m WHERE m.comparison_id=NEW.id AND m.disposition='physical'
    AND NOT (m.sequence>coalesce(NEW.cutoff_start,0) AND m.sequence<=NEW.cutoff_end)) THEN
   RAISE EXCEPTION 'Physical comparison movements must be within the scoped cutoffs';
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kybo_count_member_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE comparison_id_value uuid; comparison_published timestamptz; actual_sequence bigint;
BEGIN
 comparison_id_value:=CASE WHEN TG_OP='DELETE' THEN OLD.comparison_id ELSE NEW.comparison_id END;
 SELECT published_at INTO comparison_published FROM inventory_count_comparisons WHERE id=comparison_id_value FOR UPDATE;
 IF comparison_published IS NOT NULL THEN RAISE EXCEPTION 'Published comparison membership is immutable'; END IF;
 IF TG_OP='UPDATE' AND NEW.comparison_id IS DISTINCT FROM OLD.comparison_id THEN RAISE EXCEPTION 'Comparison membership cannot move between versions'; END IF;
 IF TG_OP<>'DELETE' THEN
  SELECT sequence INTO actual_sequence FROM stock_movements WHERE id=NEW.movement_id;
  IF actual_sequence IS DISTINCT FROM NEW.sequence THEN RAISE EXCEPTION 'Movement sequence mismatch'; END IF;
  RETURN NEW;
 END IF;
 RETURN OLD;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kybo_count_timing_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_kind text; previous_version integer;
BEGIN
 SELECT kind INTO event_kind FROM inventory_count_review_events WHERE id=NEW.event_id AND branch_id=NEW.branch_id;
 IF event_kind IS DISTINCT FROM 'movement_timing_classified' THEN RAISE EXCEPTION 'Movement timing requires an explicit review decision'; END IF;
 IF NEW.supersedes_id IS NULL THEN
  IF NEW.version<>1 THEN RAISE EXCEPTION 'Initial movement timing version must be one'; END IF;
 ELSE
  SELECT version INTO previous_version FROM inventory_count_movement_attributions WHERE id=NEW.supersedes_id;
  IF NEW.version IS DISTINCT FROM previous_version+1 THEN RAISE EXCEPTION 'Movement timing must append a new version'; END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kybo_count_reconciliation_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reconciliation inventory_count_reconciliations; target uuid; total numeric; valid_document boolean;
BEGIN
 IF TG_TABLE_NAME='inventory_count_reconciliations' THEN target:=NEW.id; ELSE target:=NEW.reconciliation_id; END IF;
 SELECT * INTO reconciliation FROM inventory_count_reconciliations WHERE id=target;
 SELECT coalesce(sum(quantity),0) INTO total FROM inventory_count_reconciliation_lots WHERE reconciliation_id=target;
 IF total<>reconciliation.quantity OR EXISTS (
  SELECT 1 FROM inventory_count_reconciliation_lots WHERE reconciliation_id=target AND quantity*reconciliation.quantity<=0
 ) THEN RAISE EXCEPTION 'Reconciliation lot allocation must equal its signed adjustment'; END IF;
 SELECT d.kind='adjustment' AND d.adjustment_id=reconciliation.adjustment_id AND a.kind='count'
 INTO valid_document FROM stock_documents d JOIN stock_adjustments a ON a.id=d.adjustment_id AND a.branch_id=d.branch_id
 WHERE d.id=reconciliation.document_id AND d.branch_id=reconciliation.branch_id;
 IF valid_document IS DISTINCT FROM true THEN RAISE EXCEPTION 'Reconciliation requires its count adjustment document'; END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
DO $$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY[
  'inventory_count_settings_versions','inventory_count_scope','inventory_count_manifests',
  'inventory_count_snapshots','inventory_count_observations','inventory_count_review_events',
  'inventory_count_movement_attributions','inventory_count_reconciliations','inventory_count_reconciliation_lots'
 ] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS count_evidence_immutable ON %I',table_name);
  EXECUTE format('CREATE TRIGGER count_evidence_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION kybo_count_immutable()',table_name);
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY[
  'inventory_count_sessions','inventory_count_entries','inventory_count_settings_versions','inventory_count_scope',
  'inventory_count_manifests','inventory_count_snapshots','inventory_count_observations','inventory_count_review_events',
  'inventory_count_movement_attributions','inventory_count_comparisons','inventory_count_comparison_movements',
  'inventory_count_reconciliations','inventory_count_reconciliation_lots'
 ] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS count_no_truncate ON %I',table_name);
  EXECUTE format('CREATE TRIGGER count_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION kybo_count_immutable()',table_name);
 END LOOP;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS count_session_guard ON inventory_count_sessions;
CREATE TRIGGER count_session_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_count_sessions FOR EACH ROW EXECUTE FUNCTION kybo_count_session_guard();
DROP TRIGGER IF EXISTS count_entry_guard ON inventory_count_entries;
CREATE TRIGGER count_entry_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_count_entries FOR EACH ROW EXECUTE FUNCTION kybo_count_draft_child_guard();
DROP TRIGGER IF EXISTS count_manifest_insert_guard ON inventory_count_manifests;
CREATE TRIGGER count_manifest_insert_guard BEFORE INSERT ON inventory_count_manifests FOR EACH ROW EXECUTE FUNCTION kybo_count_draft_child_guard();
DROP TRIGGER IF EXISTS count_snapshot_insert_guard ON inventory_count_snapshots;
CREATE TRIGGER count_snapshot_insert_guard BEFORE INSERT ON inventory_count_snapshots FOR EACH ROW EXECUTE FUNCTION kybo_count_draft_child_guard();
DROP TRIGGER IF EXISTS count_observation_insert_guard ON inventory_count_observations;
CREATE TRIGGER count_observation_insert_guard BEFORE INSERT ON inventory_count_observations FOR EACH ROW EXECUTE FUNCTION kybo_count_observation_guard();
DROP TRIGGER IF EXISTS count_comparison_guard ON inventory_count_comparisons;
CREATE TRIGGER count_comparison_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_count_comparisons FOR EACH ROW EXECUTE FUNCTION kybo_count_comparison_guard();
DROP TRIGGER IF EXISTS count_member_guard ON inventory_count_comparison_movements;
CREATE TRIGGER count_member_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_count_comparison_movements FOR EACH ROW EXECUTE FUNCTION kybo_count_member_guard();
DROP TRIGGER IF EXISTS count_timing_insert_guard ON inventory_count_movement_attributions;
CREATE TRIGGER count_timing_insert_guard BEFORE INSERT ON inventory_count_movement_attributions FOR EACH ROW EXECUTE FUNCTION kybo_count_timing_guard();
DROP TRIGGER IF EXISTS count_reconciliation_total ON inventory_count_reconciliations;
CREATE CONSTRAINT TRIGGER count_reconciliation_total AFTER INSERT ON inventory_count_reconciliations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION kybo_count_reconciliation_total();
DROP TRIGGER IF EXISTS count_reconciliation_lot_total ON inventory_count_reconciliation_lots;
CREATE CONSTRAINT TRIGGER count_reconciliation_lot_total AFTER INSERT ON inventory_count_reconciliation_lots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION kybo_count_reconciliation_total();
