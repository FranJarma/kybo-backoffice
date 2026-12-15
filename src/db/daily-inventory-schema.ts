import { sql } from "drizzle-orm";
import {
  check,
  date,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";
import { branches } from "./branch-schema";
import { items } from "./item-schema";

export const dailyInventoryCounts = pgTable(
  "daily_inventory_counts",
  {
    id: uuid("id").primaryKey(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    businessDate: date("business_date").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("daily_inventory_branch_date").on(t.branchId, t.businessDate),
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
    quantity: numeric("quantity", { precision: 18, scale: 6 }).notNull(),
    movementTotals: jsonb("movement_totals")
      .$type<Record<string, string>>()
      .notNull(),
    unitCost: numeric("unit_cost", { precision: 18, scale: 6 }),
    tolerance: numeric("tolerance", { precision: 18, scale: 6 })
      .notNull()
      .default("0"),
  },
  (t) => [
    primaryKey({ columns: [t.countId, t.itemId] }),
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
      "daily_inventory_policy_tolerance_nonnegative",
      sql`${t.tolerance} >= 0`,
    ),
  ],
);
