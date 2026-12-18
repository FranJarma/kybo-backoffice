import {
  pgTable,
  uuid,
  integer,
  text,
  jsonb,
  timestamp,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches } from "./branch-schema";
import { user } from "./auth-schema";
import type { CostSettings } from "@/modules/pricing/shipments";

export const costingProfiles = pgTable(
  "costing_profiles",
  {
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    revision: integer("revision").notNull(),
    settings: jsonb("settings").$type<CostSettings>().notNull(),
    updatedBy: text("updated_by").references(() => user.id),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.branchId, t.revision] }),
    check("costing_profiles_revision_check", sql`${t.revision}>0`),
    check(
      "costing_profiles_settings_check",
      sql`jsonb_typeof(${t.settings})='object'`,
    ),
  ],
);
