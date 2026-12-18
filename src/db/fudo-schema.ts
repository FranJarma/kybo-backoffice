import {
  pgTable,
  uuid,
  integer,
  text,
  bigint,
  date,
  jsonb,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { branches } from "./branch-schema";
import { user } from "./auth-schema";
import type { Report, Mapping } from "@/modules/fudo/report";

export const fudoReports = pgTable(
  "fudo_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    fingerprint: text("fingerprint").notNull(),
    kind: text("kind").$type<Report["kind"]>().notNull(),
    from: date("first_day").notNull(),
    to: date("last_day").notNull(),
    units: bigint("units", { mode: "number" }).notNull(),
    amount: bigint("amount_cents", { mode: "number" }).notNull(),
    rows: jsonb("rows").$type<Report["rows"]>().notNull(),
    links: jsonb("links").$type<Mapping>().notNull(),
    revision: integer("revision").notNull().default(1),
    updatedBy: text("updated_by")
      .notNull()
      .references(() => user.id),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("fudo_reports_branch_fingerprint").on(t.branchId, t.fingerprint),
  ],
);
