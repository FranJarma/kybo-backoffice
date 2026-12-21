import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  jsonb,
  index,
  foreignKey,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { stockOperations } from "./stock-schema";
import { user } from "./auth-schema";
import { branches } from "./branch-schema";
import { items } from "./item-schema";
import type {
  CountMeasurement,
  CountThresholds,
  CountResult,
  CountCriticalItem,
  CountLocationEntry,
  CountReplenishment,
} from "@/modules/daily-inventory/types";

export const dailyInventoryCounts = pgTable(
  "daily_inventory_counts",
  {
    id: uuid("id").primaryKey(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    businessDate: date("business_date").notNull(),
    phase: text("phase", { enum: ["opening", "closing"] })
      .notNull()
      .default("opening"),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
    result: jsonb("result").$type<CountResult>(),
    criticalItems: jsonb("critical_items").$type<CountCriticalItem[]>(),
    replenishment: jsonb("replenishment").$type<CountReplenishment[]>(),
  },
  (t) => [
    index("daily_inventory_critical_alerts")
      .on(t.branchId, t.submittedAt.desc())
      .where(sql`${t.criticalItems} is not null`),
    uniqueIndex("daily_inventory_branch_date_phase").on(
      t.branchId,
      t.businessDate,
      t.phase,
    ),
    check(
      "daily_inventory_phase_valid",
      sql`${t.phase} in ('opening','closing')`,
    ),
  ],
);

export const dailyInventoryEntries = pgTable(
  "daily_inventory_entries",
  {
    countId: uuid("count_id")
      .notNull()
      .references(() => dailyInventoryCounts.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id),
    name: text("name").notNull(),
    baseUnit: text("base_unit").notNull(),
    quantity: numeric("quantity", { precision: 18, scale: 6 }),
    frequency: text("frequency", { enum: ["daily", "weekly"] })
      .notNull()
      .default("daily"),
    movementTotals: jsonb("movement_totals")
      .$type<Record<string, string>>()
      .notNull(),
    measurement: jsonb("measurement").$type<CountMeasurement>(),
    locationCounts: jsonb("location_counts").$type<CountLocationEntry[]>(),
    unitCost: numeric("unit_cost", { precision: 18, scale: 6 }),
    thresholds: jsonb("thresholds").$type<CountThresholds>(),
    tolerance: numeric("tolerance", { precision: 18, scale: 6 })
      .notNull()
      .default("0"),
  },
  (t) => [
    primaryKey({ columns: [t.countId, t.itemId] }),
    check(
      "daily_inventory_entry_frequency",
      sql`${t.frequency} in ('daily','weekly')`,
    ),
    check(
      "daily_inventory_entry_incomplete",
      sql`${t.quantity} is not null or (${t.locationCounts} is not null and jsonb_path_exists(${t.locationCounts}, '$[*] ? (@.quantity == null && @.measurement.draft.notCounted == true && @.measurement.draft.note != "")'))`,
    ),
    check("daily_inventory_quantity_nonnegative", sql`${t.quantity} >= 0`),
    check("daily_inventory_tolerance_nonnegative", sql`${t.tolerance} >= 0`),
    check("daily_inventory_unit", sql`${t.baseUnit} in ('g','ml','unit')`),
    check(
      "daily_inventory_cost_nonnegative",
      sql`${t.unitCost} is null or ${t.unitCost} >= 0`,
    ),
  ],
);

export const dailyInventoryPolicies = pgTable(
  "daily_inventory_policies",
  {
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id),
    frequency: text("frequency").notNull().default("daily"),
    stationOnly: boolean("station_only").notNull().default(false),
    method: text("method", {
      enum: ["standard", "deli", "weight_volume", "volume_fraction"],
    })
      .notNull()
      .default("standard"),
    gramsPerLiter: numeric("grams_per_liter", { precision: 18, scale: 6 }),
    tareGrams: numeric("tare_grams", { precision: 18, scale: 6 }),
    presentationMode: text("presentation_mode", {
      enum: ["station", "both", "loose_station", "groups_station"],
    })
      .notNull()
      .default("station"),
    extraPackQuantity: numeric("extra_pack_quantity", {
      precision: 18,
      scale: 6,
    }),
    thresholds: jsonb("thresholds").$type<CountThresholds>(),
    tolerance: numeric("tolerance", { precision: 18, scale: 6 })
      .notNull()
      .default("0"),
  },
  (t) => [
    primaryKey({ columns: [t.branchId, t.itemId] }),
    check(
      "daily_inventory_frequency_valid",
      sql`${t.frequency} in ('daily','weekly','excluded')`,
    ),
    check(
      "daily_inventory_presentation_mode_valid",
      sql`${t.presentationMode} in ('station','both','loose_station','groups_station')`,
    ),
    check(
      "daily_inventory_method_valid",
      sql`${t.method} in ('standard','deli','weight_volume','volume_fraction') and (${t.method} <> 'volume_fraction' or ${t.extraPackQuantity} is not null) and (${t.gramsPerLiter} is null or ${t.gramsPerLiter} > 0) and (${t.tareGrams} is null or ${t.tareGrams} >= 0) and (${t.extraPackQuantity} is null or ${t.extraPackQuantity} > 0)`,
    ),
    check(
      "daily_inventory_policy_tolerance_nonnegative",
      sql`${t.tolerance} >= 0`,
    ),
  ],
);

export const dailyInventoryAlertReads = pgTable(
  "daily_inventory_alert_reads",
  {
    countId: uuid("count_id")
      .notNull()
      .references(() => dailyInventoryCounts.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    readAt: timestamp("read_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.countId, t.userId] })],
);

export const inventoryInitializations = pgTable(
  "daily_inventory_initializations",
  {
    branchId: uuid("branch_id")
      .primaryKey()
      .references(() => branches.id),
    countId: uuid("count_id")
      .notNull()
      .unique()
      .references(() => dailyInventoryCounts.id),
    operationId: uuid("operation_id").notNull().unique(),
    approvedAt: timestamp("approved_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.operationId, t.branchId],
      foreignColumns: [stockOperations.id, stockOperations.branchId],
    }),
  ],
);

export const inventoryPushDevices = pgTable("inventory_push_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const inventoryPushDeliveries = pgTable(
  "inventory_push_deliveries",
  {
    countId: uuid("count_id")
      .notNull()
      .references(() => dailyInventoryCounts.id),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => inventoryPushDevices.id, { onDelete: "cascade" }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.countId, t.deviceId] }),
    index("inventory_push_pending")
      .on(t.nextAttemptAt)
      .where(sql`${t.sentAt} is null and ${t.attempts}<4`),
  ],
);
