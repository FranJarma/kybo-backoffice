import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";
import { branches, locations } from "./branch-schema";
import { items } from "./item-schema";
import { inventoryLots } from "./inventory-schema";
import { lotLocationBalances, stockOperations } from "./stock-schema";
import { stockAdjustments, stockDocuments } from "./inventory-document-schema";
import { stockMovements } from "./stock-movement-schema";
import type {
  CountCaptureStatus,
  CountComparisonCoverage,
  CountComparisonStatus,
  CountConversion,
  CountManifestRow,
  CountMode,
  CountMovementDisposition,
  CountReviewEventKind,
  CountSchedulePolicy,
  CountScopeIssue,
  CountSessionKind,
  CountSettings,
  CountStockSnapshot,
} from "@/modules/inventory-counts/types";

const at = (name: string) => timestamp(name, { withTimezone: true });
const qty = (name: string) => numeric(name, { precision: 18, scale: 6 });
const value = (name: string) => numeric(name, { precision: 24, scale: 6 });
const actor = (name: string) =>
  text(name).references(() => user.id, { onDelete: "restrict" });

export const inventoryCountBranchSettings = pgTable(
  "inventory_count_branch_settings",
  {
    branchId: uuid("branch_id")
      .primaryKey()
      .references(() => branches.id, { onDelete: "restrict" }),
    mode: text("mode").$type<CountMode>().notNull().default("disabled"),
    timeZone: text("time_zone").notNull(),
    effectiveFrom: date("effective_from"),
    effectiveThrough: date("effective_through"),
    openingWeekdays: integer("opening_weekdays").array().notNull().default([]),
    openingTime: text("opening_time"),
    deadlineTime: text("deadline_time"),
    dayBoundary: text("day_boundary"),
    policyVersion: integer("policy_version").notNull().default(1),
    itemTolerances: jsonb("item_tolerances")
      .$type<CountSettings["itemTolerances"]>()
      .notNull()
      .default([]),
    revision: integer("revision").notNull().default(1),
    updatedBy: actor("updated_by").notNull(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "count_settings_mode",
      sql`${t.mode} in ('disabled','monitor','required')`,
    ),
    check(
      "count_settings_revision",
      sql`${t.revision}>0 and ${t.policyVersion}>0`,
    ),
    check(
      "count_settings_dates",
      sql`${t.effectiveThrough} is null or (${t.effectiveFrom} is not null and ${t.effectiveThrough}>=${t.effectiveFrom})`,
    ),
    check(
      "count_settings_weekdays",
      sql`${t.openingWeekdays} <@ ARRAY[1,2,3,4,5,6,7]`,
    ),
    check(
      "count_settings_times",
      sql`(${t.openingTime} is null or ${t.openingTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and (${t.deadlineTime} is null or ${t.deadlineTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and (${t.dayBoundary} is null or ${t.dayBoundary} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')`,
    ),
    check(
      "count_settings_activation",
      sql`${t.mode}='disabled' or (${t.effectiveFrom} is not null and cardinality(${t.openingWeekdays})>0 and ${t.openingTime} is not null and ${t.deadlineTime} is not null and ${t.dayBoundary} is not null)`,
    ),
  ],
);
export const inventoryCountSettingsVersions = pgTable(
  "inventory_count_settings_versions",
  {
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    revision: integer("revision").notNull(),
    policy: jsonb("policy").$type<CountSettings>().notNull(),
    createdBy: actor("created_by").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.branchId, t.revision] }),
    check("count_settings_version_positive", sql`${t.revision}>0`),
  ],
);
/** A complete, append-only scope configuration for each settings revision. */
export const inventoryCountScope = pgTable(
  "inventory_count_scope",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    branchId: uuid("branch_id").notNull(),
    settingsRevision: integer("settings_revision").notNull(),
    kind: text("kind").$type<"location" | "exclusion">().notNull(),
    itemId: uuid("item_id").references(() => items.id, {
      onDelete: "restrict",
    }),
    locationId: uuid("location_id"),
    reason: text("reason"),
    createdBy: actor("created_by").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "count_scope_settings_fk",
      columns: [t.branchId, t.settingsRevision],
      foreignColumns: [
        inventoryCountSettingsVersions.branchId,
        inventoryCountSettingsVersions.revision,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_scope_location_fk",
      columns: [t.locationId, t.branchId],
      foreignColumns: [locations.id, locations.branchId],
    }).onDelete("restrict"),
    check(
      "count_scope_kind",
      sql`(${t.kind}='location' and ${t.itemId} is null and ${t.locationId} is not null) or (${t.kind}='exclusion' and ${t.itemId} is not null and ${t.reason} is not null and length(trim(${t.reason}))>0)`,
    ),
    uniqueIndex("count_scope_location_unique")
      .on(t.branchId, t.settingsRevision, t.locationId)
      .where(sql`${t.kind}='location'`),
    uniqueIndex("count_scope_item_unique")
      .on(t.branchId, t.settingsRevision, t.itemId)
      .where(sql`${t.kind}='exclusion' and ${t.locationId} is null`),
    uniqueIndex("count_scope_pair_unique")
      .on(t.branchId, t.settingsRevision, t.itemId, t.locationId)
      .where(sql`${t.kind}='exclusion' and ${t.locationId} is not null`),
  ],
);

export const inventoryCountSessions = pgTable(
  "inventory_count_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    openingDate: date("opening_date").notNull(),
    kind: text("kind").$type<CountSessionKind>().notNull().default("opening"),
    openingSessionId: uuid("opening_session_id"),
    status: text("status")
      .$type<CountCaptureStatus>()
      .notNull()
      .default("draft"),
    settingsRevision: integer("settings_revision").notNull(),
    policySnapshot: jsonb("policy_snapshot").$type<CountSettings>().notNull(),
    manifestRevision: integer("manifest_revision").notNull().default(1),
    revision: integer("revision").notNull().default(1),
    assignedTo: actor("assigned_to").notNull(),
    createdBy: actor("created_by").notNull(),
    pendingMovements: boolean("pending_movements"),
    pendingMovementsNote: text("pending_movements_note").notNull().default(""),
    submittedBy: actor("submitted_by"),
    submittedAt: at("submitted_at"),
    cancelledBy: actor("cancelled_by"),
    cancelledAt: at("cancelled_at"),
    cancellationReason: text("cancellation_reason"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("count_session_branch_identity").on(t.id, t.branchId),
    uniqueIndex("count_canonical_opening")
      .on(t.branchId, t.openingDate)
      .where(sql`${t.kind}='opening'`),
    index("count_session_queue").on(t.branchId, t.status, t.openingDate),
    index("count_session_assignee").on(t.branchId, t.assignedTo, t.status),
    foreignKey({
      name: "count_session_opening_fk",
      columns: [t.openingSessionId, t.branchId],
      foreignColumns: [t.id, t.branchId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_session_settings_fk",
      columns: [t.branchId, t.settingsRevision],
      foreignColumns: [
        inventoryCountSettingsVersions.branchId,
        inventoryCountSettingsVersions.revision,
      ],
    }).onDelete("restrict"),
    check(
      "count_session_kind",
      sql`(${t.kind}='opening' and ${t.openingSessionId} is null) or (${t.kind}='recount' and ${t.openingSessionId} is not null and ${t.openingSessionId}<>${t.id})`,
    ),
    check(
      "count_session_status",
      sql`${t.status} in ('draft','submitted','cancelled')`,
    ),
    check(
      "count_session_revision",
      sql`${t.revision}>0 and ${t.manifestRevision}>0`,
    ),
    check(
      "count_session_submission",
      sql`(${t.status}='submitted')=(${t.submittedAt} is not null and ${t.submittedBy} is not null) and (${t.status}<>'submitted' or (${t.pendingMovements} is not null and (not ${t.pendingMovements} or length(trim(${t.pendingMovementsNote}))>0)))`,
    ),
    check(
      "count_session_cancellation",
      sql`(${t.status}='cancelled')=(${t.cancelledAt} is not null and ${t.cancelledBy} is not null and ${t.cancellationReason} is not null and length(trim(${t.cancellationReason}))>0)`,
    ),
  ],
);
export const inventoryCountManifests = pgTable(
  "inventory_count_manifests",
  {
    sessionId: uuid("session_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    revision: integer("revision").notNull(),
    settingsRevision: integer("settings_revision").notNull(),
    fingerprint: text("fingerprint").notNull(),
    rows: jsonb("rows").$type<CountManifestRow[]>().notNull(),
    createdBy: actor("created_by").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.revision] }),
    uniqueIndex("count_manifest_branch_identity").on(
      t.sessionId,
      t.revision,
      t.branchId,
    ),
    foreignKey({
      name: "count_manifest_session_fk",
      columns: [t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountSessions.id,
        inventoryCountSessions.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_manifest_settings_fk",
      columns: [t.branchId, t.settingsRevision],
      foreignColumns: [
        inventoryCountSettingsVersions.branchId,
        inventoryCountSettingsVersions.revision,
      ],
    }).onDelete("restrict"),
    check(
      "count_manifest_revision",
      sql`${t.revision}>0 and jsonb_typeof(${t.rows})='array'`,
    ),
  ],
);
export const inventoryCountEntries = pgTable(
  "inventory_count_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "restrict" }),
    locationId: uuid("location_id").notNull(),
    originalEntryId: uuid("original_entry_id"),
    itemCode: text("item_code").notNull(),
    itemName: text("item_name").notNull(),
    itemClass: text("item_class").notNull(),
    itemRevision: integer("item_revision").notNull(),
    locationName: text("location_name").notNull(),
    locationRevision: integer("location_revision").notNull(),
    baseUnit: text("base_unit").$type<"g" | "ml" | "unit">().notNull(),
    stockTracked: boolean("stock_tracked").notNull().default(true),
    conversions: jsonb("conversions").$type<CountConversion[]>().notNull(),
    required: boolean("required").notNull().default(true),
    exclusionReason: text("exclusion_reason"),
    configurationIssues: jsonb("configuration_issues")
      .$type<CountScopeIssue[]>()
      .notNull()
      .default([]),
    manifestRevision: integer("manifest_revision").notNull(),
    revision: integer("revision").notNull().default(1),
    draftQuantity: qty("draft_quantity"),
    draftInput: text("draft_input"),
    draftUnit: text("draft_unit"),
    draftConversion: jsonb("draft_conversion").$type<CountConversion>(),
    draftRemainder: text("draft_remainder"),
    note: text("note").notNull().default(""),
    measuredBy: actor("measured_by"),
    measuredAt: at("measured_at"),
    currentSnapshotId: uuid("current_snapshot_id").references(
      (): AnyPgColumn => inventoryCountSnapshots.id,
      { onDelete: "restrict" },
    ),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("count_entry_pair").on(t.sessionId, t.itemId, t.locationId),
    uniqueIndex("count_entry_branch_identity").on(
      t.id,
      t.sessionId,
      t.branchId,
    ),
    uniqueIndex("count_entry_scope_identity").on(
      t.id,
      t.branchId,
      t.itemId,
      t.locationId,
    ),
    foreignKey({
      name: "count_entry_manifest_fk",
      columns: [t.sessionId, t.manifestRevision, t.branchId],
      foreignColumns: [
        inventoryCountManifests.sessionId,
        inventoryCountManifests.revision,
        inventoryCountManifests.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_entry_location_fk",
      columns: [t.locationId, t.branchId],
      foreignColumns: [locations.id, locations.branchId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_entry_original_fk",
      columns: [t.originalEntryId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [t.id, t.branchId, t.itemId, t.locationId],
    }).onDelete("restrict"),
    check("count_entry_base_unit", sql`${t.baseUnit} in ('g','ml','unit')`),
    check(
      "count_entry_quantity",
      sql`${t.draftQuantity} is null or ${t.draftQuantity}>=0`,
    ),
    check(
      "count_entry_revision",
      sql`${t.revision}>0 and ${t.itemRevision}>0 and ${t.locationRevision}>0`,
    ),
    check(
      "count_entry_exclusion",
      sql`${t.required} or (${t.exclusionReason} is not null and length(trim(${t.exclusionReason}))>0)`,
    ),
  ],
);
/** Draft measurement snapshots are separate from immutable submitted observations. */
export const inventoryCountSnapshots = pgTable(
  "inventory_count_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entryId: uuid("entry_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    token: text("token").notNull(),
    entryRevision: integer("entry_revision").notNull(),
    manifestRevision: integer("manifest_revision").notNull(),
    actorId: actor("actor_id").notNull(),
    cutoffSequence: bigint("cutoff_sequence", { mode: "bigint" }).notNull(),
    scopeFingerprint: text("scope_fingerprint").notNull(),
    stockSnapshot: jsonb("stock_snapshot")
      .$type<CountStockSnapshot>()
      .notNull(),
    capturedAt: at("captured_at").notNull().defaultNow(),
    expiresAt: at("expires_at"),
  },
  (t) => [
    uniqueIndex("count_snapshot_token").on(t.token),
    uniqueIndex("count_snapshot_entry_identity").on(
      t.id,
      t.entryId,
      t.sessionId,
      t.branchId,
    ),
    index("count_snapshot_entry_recent").on(t.entryId, t.capturedAt),
    foreignKey({
      name: "count_snapshot_entry_fk",
      columns: [t.entryId, t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountEntries.id,
        inventoryCountEntries.sessionId,
        inventoryCountEntries.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_snapshot_scope_fk",
      columns: [t.entryId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountEntries.id,
        inventoryCountEntries.branchId,
        inventoryCountEntries.itemId,
        inventoryCountEntries.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_snapshot_manifest_fk",
      columns: [t.sessionId, t.manifestRevision, t.branchId],
      foreignColumns: [
        inventoryCountManifests.sessionId,
        inventoryCountManifests.revision,
        inventoryCountManifests.branchId,
      ],
    }).onDelete("restrict"),
    check(
      "count_snapshot_revision",
      sql`${t.entryRevision}>0 and ${t.cutoffSequence}>=0`,
    ),
    check(
      "count_snapshot_expiry",
      sql`${t.expiresAt} is null or ${t.expiresAt}>${t.capturedAt}`,
    ),
  ],
);
export const inventoryCountObservations = pgTable(
  "inventory_count_observations",
  {
    sequence: bigserial("sequence", { mode: "bigint" }).notNull().unique(),
    id: uuid("id").defaultRandom().primaryKey(),
    entryId: uuid("entry_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    snapshotId: uuid("snapshot_id").notNull(),
    manifestRevision: integer("manifest_revision").notNull(),
    kind: text("kind")
      .$type<"measurement" | "transcription_amendment">()
      .notNull()
      .default("measurement"),
    version: integer("version").notNull().default(1),
    originalObservationId: uuid("original_observation_id"),
    supersedesObservationId: uuid("supersedes_observation_id"),
    previousObservationId: uuid("previous_observation_id"),
    quantity: qty("quantity").notNull(),
    inputText: text("input_text").notNull(),
    inputUnit: text("input_unit").notNull(),
    conversion: jsonb("conversion").$type<CountConversion>().notNull(),
    remainderInput: text("remainder_input").notNull().default(""),
    measuredBy: actor("measured_by").notNull(),
    measuredAt: at("measured_at").notNull(),
    recordedBy: actor("recorded_by").notNull(),
    recordedAt: at("recorded_at").notNull().defaultNow(),
    cutoffSequence: bigint("cutoff_sequence", { mode: "bigint" }).notNull(),
    reason: text("reason"),
    evidence: text("evidence"),
    note: text("note").notNull().default(""),
  },
  (t) => [
    uniqueIndex("count_observation_version").on(t.entryId, t.version),
    uniqueIndex("count_observation_measurement")
      .on(t.entryId)
      .where(sql`${t.kind}='measurement'`),
    uniqueIndex("count_observation_entry_identity").on(
      t.id,
      t.entryId,
      t.sessionId,
      t.branchId,
    ),
    uniqueIndex("count_observation_scope_identity").on(
      t.id,
      t.branchId,
      t.itemId,
      t.locationId,
    ),
    index("count_observation_baseline").on(
      t.branchId,
      t.itemId,
      t.locationId,
      t.sequence,
    ),
    foreignKey({
      name: "count_observation_snapshot_fk",
      columns: [t.snapshotId, t.entryId, t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountSnapshots.id,
        inventoryCountSnapshots.entryId,
        inventoryCountSnapshots.sessionId,
        inventoryCountSnapshots.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_observation_scope_fk",
      columns: [t.entryId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountEntries.id,
        inventoryCountEntries.branchId,
        inventoryCountEntries.itemId,
        inventoryCountEntries.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_observation_original_fk",
      columns: [t.originalObservationId, t.entryId, t.sessionId, t.branchId],
      foreignColumns: [t.id, t.entryId, t.sessionId, t.branchId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_observation_supersedes_fk",
      columns: [t.supersedesObservationId, t.entryId, t.sessionId, t.branchId],
      foreignColumns: [t.id, t.entryId, t.sessionId, t.branchId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_observation_previous_fk",
      columns: [t.previousObservationId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [t.id, t.branchId, t.itemId, t.locationId],
    }).onDelete("restrict"),
    check(
      "count_observation_quantity",
      sql`${t.quantity}>=0 and ${t.cutoffSequence}>=0`,
    ),
    check(
      "count_observation_kind",
      sql`(${t.kind}='measurement' and ${t.version}=1 and ${t.originalObservationId} is null and ${t.supersedesObservationId} is null) or (${t.kind}='transcription_amendment' and ${t.version}>1 and ${t.originalObservationId} is not null and ${t.supersedesObservationId} is not null and ${t.originalObservationId}<>${t.id} and ${t.supersedesObservationId}<>${t.id} and ${t.reason} is not null and ${t.evidence} is not null and length(trim(${t.reason}))>0 and length(trim(${t.evidence}))>0)`,
    ),
  ],
);
export const inventoryCountReviewEvents = pgTable(
  "inventory_count_review_events",
  {
    sequence: bigserial("sequence", { mode: "bigint" }).notNull().unique(),
    id: uuid("id").defaultRandom().primaryKey(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    sessionId: uuid("session_id"),
    entryId: uuid("entry_id"),
    observationId: uuid("observation_id"),
    relatedSessionId: uuid("related_session_id"),
    settingsRevision: integer("settings_revision"),
    sessionRevision: integer("session_revision"),
    operationId: uuid("operation_id").notNull(),
    kind: text("kind").$type<CountReviewEventKind>().notNull(),
    actorId: actor("actor_id").notNull(),
    reason: text("reason").notNull(),
    evidence: text("evidence"),
    assignmentFrom: actor("assignment_from"),
    assignmentTo: actor("assignment_to"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("count_review_event_branch").on(t.id, t.branchId),
    index("count_review_event_session").on(t.branchId, t.sessionId, t.sequence),
    foreignKey({
      name: "count_review_session_fk",
      columns: [t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountSessions.id,
        inventoryCountSessions.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_review_entry_fk",
      columns: [t.entryId, t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountEntries.id,
        inventoryCountEntries.sessionId,
        inventoryCountEntries.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_review_observation_fk",
      columns: [t.observationId, t.entryId, t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountObservations.id,
        inventoryCountObservations.entryId,
        inventoryCountObservations.sessionId,
        inventoryCountObservations.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_review_related_session_fk",
      columns: [t.relatedSessionId, t.branchId],
      foreignColumns: [
        inventoryCountSessions.id,
        inventoryCountSessions.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_review_settings_fk",
      columns: [t.branchId, t.settingsRevision],
      foreignColumns: [
        inventoryCountSettingsVersions.branchId,
        inventoryCountSettingsVersions.revision,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_review_operation_fk",
      columns: [t.operationId, t.branchId],
      foreignColumns: [stockOperations.id, stockOperations.branchId],
    }).onDelete("restrict"),
    check(
      "count_review_event_kind",
      sql`${t.kind} in ('settings_saved','session_created','session_assigned','scope_revised','session_submitted','session_cancelled','correction_requested','transcription_amended','recount_created','movement_timing_classified','review_recorded','opening_override','reconciled')`,
    ),
    check(
      "count_review_event_reason",
      sql`length(trim(${t.reason}))>0 and (${t.entryId} is null or ${t.sessionId} is not null) and (${t.observationId} is null or ${t.entryId} is not null)`,
    ),
    check(
      "count_review_assignment",
      sql`${t.kind}<>'session_assigned' or (${t.sessionId} is not null and ${t.assignmentFrom} is not null and ${t.assignmentTo} is not null and ${t.sessionRevision} is not null)`,
    ),
  ],
);

/** Normalized movement IDs preserve each temporal decision without changing the ledger. */
export const inventoryCountMovementAttributions = pgTable(
  "inventory_count_movement_attributions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").notNull(),
    movementId: uuid("movement_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    version: integer("version").notNull(),
    supersedesId: uuid("supersedes_id"),
    assignment: text("assignment")
      .$type<"covered_by_observation" | "physical_interval">()
      .notNull(),
    coveredObservationId: uuid("covered_observation_id"),
    intervalStartObservationId: uuid("interval_start_observation_id"),
    intervalEndObservationId: uuid("interval_end_observation_id"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("count_timing_movement_version").on(t.movementId, t.version),
    uniqueIndex("count_timing_scope_identity").on(
      t.id,
      t.movementId,
      t.branchId,
      t.itemId,
      t.locationId,
    ),
    foreignKey({
      name: "count_timing_event_fk",
      columns: [t.eventId, t.branchId],
      foreignColumns: [
        inventoryCountReviewEvents.id,
        inventoryCountReviewEvents.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_timing_movement_fk",
      columns: [t.movementId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        stockMovements.id,
        stockMovements.branchId,
        stockMovements.itemId,
        stockMovements.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_timing_supersedes_fk",
      columns: [
        t.supersedesId,
        t.movementId,
        t.branchId,
        t.itemId,
        t.locationId,
      ],
      foreignColumns: [t.id, t.movementId, t.branchId, t.itemId, t.locationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_timing_covered_fk",
      columns: [t.coveredObservationId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountObservations.id,
        inventoryCountObservations.branchId,
        inventoryCountObservations.itemId,
        inventoryCountObservations.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_timing_start_fk",
      columns: [
        t.intervalStartObservationId,
        t.branchId,
        t.itemId,
        t.locationId,
      ],
      foreignColumns: [
        inventoryCountObservations.id,
        inventoryCountObservations.branchId,
        inventoryCountObservations.itemId,
        inventoryCountObservations.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_timing_end_fk",
      columns: [t.intervalEndObservationId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountObservations.id,
        inventoryCountObservations.branchId,
        inventoryCountObservations.itemId,
        inventoryCountObservations.locationId,
      ],
    }).onDelete("restrict"),
    check(
      "count_timing_assignment",
      sql`${t.version}>0 and ((${t.assignment}='covered_by_observation' and ${t.coveredObservationId} is not null and ${t.intervalStartObservationId} is null and ${t.intervalEndObservationId} is null) or (${t.assignment}='physical_interval' and ${t.coveredObservationId} is null and ${t.intervalStartObservationId} is not null and ${t.intervalEndObservationId} is not null and ${t.intervalStartObservationId}<>${t.intervalEndObservationId}))`,
    ),
  ],
);
export const inventoryCountComparisons = pgTable(
  "inventory_count_comparisons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    branchId: uuid("branch_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    observationId: uuid("observation_id").notNull(),
    baselineObservationId: uuid("baseline_observation_id"),
    version: integer("version").notNull(),
    cutoffStart: bigint("cutoff_start", { mode: "bigint" }),
    cutoffEnd: bigint("cutoff_end", { mode: "bigint" }).notNull(),
    movementCount: integer("movement_count").notNull().default(0),
    status: text("status").$type<CountComparisonStatus>().notNull(),
    expectedQuantity: qty("expected_quantity"),
    observedQuantity: qty("observed_quantity").notNull(),
    bookQuantity: qty("book_quantity"),
    periodVariance: qty("period_variance"),
    bookVariance: qty("book_variance"),
    unitCost: value("unit_cost"),
    tolerance: qty("tolerance"),
    coverage: jsonb("coverage").$type<CountComparisonCoverage>().notNull(),
    createdBy: actor("created_by").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    publishedAt: at("published_at"),
  },
  (t) => [
    uniqueIndex("count_comparison_version").on(t.entryId, t.version),
    uniqueIndex("count_comparison_scope_identity").on(
      t.id,
      t.branchId,
      t.itemId,
      t.locationId,
    ),
    foreignKey({
      name: "count_comparison_observation_fk",
      columns: [t.observationId, t.entryId, t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountObservations.id,
        inventoryCountObservations.entryId,
        inventoryCountObservations.sessionId,
        inventoryCountObservations.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_comparison_scope_fk",
      columns: [t.entryId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountEntries.id,
        inventoryCountEntries.branchId,
        inventoryCountEntries.itemId,
        inventoryCountEntries.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_comparison_baseline_fk",
      columns: [t.baselineObservationId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountObservations.id,
        inventoryCountObservations.branchId,
        inventoryCountObservations.itemId,
        inventoryCountObservations.locationId,
      ],
    }).onDelete("restrict"),
    check(
      "count_comparison_version_positive",
      sql`${t.version}>0 and ${t.movementCount}>=0`,
    ),
    check(
      "count_comparison_cutoffs",
      sql`${t.cutoffEnd}>=0 and (${t.cutoffStart} is null or (${t.cutoffStart}>=0 and ${t.cutoffStart}<=${t.cutoffEnd})) and ((${t.baselineObservationId} is null)=(${t.cutoffStart} is null))`,
    ),
    check(
      "count_comparison_status",
      sql`${t.status} in ('initial','provisional','conclusive','not_comparable')`,
    ),
    check(
      "count_comparison_values",
      sql`${t.observedQuantity}>=0 and (${t.bookQuantity} is null or ${t.bookQuantity}>=0) and (${t.unitCost} is null or ${t.unitCost}>=0) and (${t.tolerance} is null or ${t.tolerance}>=0)`,
    ),
  ],
);
export const inventoryCountComparisonMovements = pgTable(
  "inventory_count_comparison_movements",
  {
    comparisonId: uuid("comparison_id").notNull(),
    movementId: uuid("movement_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    sequence: bigint("sequence", { mode: "bigint" }).notNull(),
    disposition: text("disposition")
      .$type<CountMovementDisposition>()
      .notNull(),
    attributionId: uuid("attribution_id"),
  },
  (t) => [
    primaryKey({ columns: [t.comparisonId, t.movementId] }),
    foreignKey({
      name: "count_member_comparison_fk",
      columns: [t.comparisonId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountComparisons.id,
        inventoryCountComparisons.branchId,
        inventoryCountComparisons.itemId,
        inventoryCountComparisons.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_member_movement_fk",
      columns: [t.movementId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        stockMovements.id,
        stockMovements.branchId,
        stockMovements.itemId,
        stockMovements.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_member_attribution_fk",
      columns: [
        t.attributionId,
        t.movementId,
        t.branchId,
        t.itemId,
        t.locationId,
      ],
      foreignColumns: [
        inventoryCountMovementAttributions.id,
        inventoryCountMovementAttributions.movementId,
        inventoryCountMovementAttributions.branchId,
        inventoryCountMovementAttributions.itemId,
        inventoryCountMovementAttributions.locationId,
      ],
    }).onDelete("restrict"),
    check(
      "count_member_disposition",
      sql`${t.disposition} in ('physical','accounting','covered_by_observation','physical_interval','excluded') and (${t.disposition} not in ('covered_by_observation','physical_interval') or ${t.attributionId} is not null)`,
    ),
  ],
);
export const inventoryCountReconciliations = pgTable(
  "inventory_count_reconciliations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    branchId: uuid("branch_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    observationId: uuid("observation_id").notNull(),
    operationId: uuid("operation_id").notNull(),
    documentId: uuid("document_id").notNull(),
    adjustmentId: uuid("adjustment_id").notNull(),
    quantity: qty("quantity").notNull(),
    actorId: actor("actor_id").notNull(),
    reason: text("reason").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("count_reconciliation_observation").on(t.observationId),
    uniqueIndex("count_reconciliation_operation_entry").on(
      t.operationId,
      t.entryId,
    ),
    uniqueIndex("count_reconciliation_document_entry").on(
      t.documentId,
      t.entryId,
    ),
    uniqueIndex("count_reconciliation_scope_identity").on(
      t.id,
      t.branchId,
      t.itemId,
      t.locationId,
    ),
    foreignKey({
      name: "count_reconciliation_observation_fk",
      columns: [t.observationId, t.entryId, t.sessionId, t.branchId],
      foreignColumns: [
        inventoryCountObservations.id,
        inventoryCountObservations.entryId,
        inventoryCountObservations.sessionId,
        inventoryCountObservations.branchId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_reconciliation_scope_fk",
      columns: [t.entryId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountEntries.id,
        inventoryCountEntries.branchId,
        inventoryCountEntries.itemId,
        inventoryCountEntries.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_reconciliation_operation_fk",
      columns: [t.operationId, t.branchId],
      foreignColumns: [stockOperations.id, stockOperations.branchId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_reconciliation_document_fk",
      columns: [t.documentId, t.branchId],
      foreignColumns: [stockDocuments.id, stockDocuments.branchId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_reconciliation_adjustment_fk",
      columns: [t.adjustmentId, t.branchId],
      foreignColumns: [stockAdjustments.id, stockAdjustments.branchId],
    }).onDelete("restrict"),
    check(
      "count_reconciliation_quantity",
      sql`${t.quantity}<>0 and length(trim(${t.reason}))>0`,
    ),
  ],
);
export const inventoryCountReconciliationLots = pgTable(
  "inventory_count_reconciliation_lots",
  {
    reconciliationId: uuid("reconciliation_id").notNull(),
    lotId: uuid("lot_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    quantity: qty("quantity").notNull(),
    value: value("value"),
  },
  (t) => [
    primaryKey({ columns: [t.reconciliationId, t.lotId] }),
    foreignKey({
      name: "count_reconciliation_lot_header_fk",
      columns: [t.reconciliationId, t.branchId, t.itemId, t.locationId],
      foreignColumns: [
        inventoryCountReconciliations.id,
        inventoryCountReconciliations.branchId,
        inventoryCountReconciliations.itemId,
        inventoryCountReconciliations.locationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_reconciliation_lot_item_fk",
      columns: [t.lotId, t.itemId],
      foreignColumns: [inventoryLots.id, inventoryLots.itemId],
    }).onDelete("restrict"),
    foreignKey({
      name: "count_reconciliation_lot_location_fk",
      columns: [t.lotId, t.locationId, t.branchId],
      foreignColumns: [
        lotLocationBalances.lotId,
        lotLocationBalances.locationId,
        lotLocationBalances.branchId,
      ],
    }).onDelete("restrict"),
    check(
      "count_reconciliation_lot_quantity",
      sql`${t.quantity}<>0 and (${t.value} is null or ${t.quantity}*${t.value}>=0)`,
    ),
  ],
);
