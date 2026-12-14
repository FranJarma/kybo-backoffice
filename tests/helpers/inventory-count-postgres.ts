import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../../src/db/schema";
import {
  prepareEmptyTestDatabase,
  requireMigrationTestPermission,
} from "./data-model-fixture";

/** A dedicated, initially empty PostgreSQL database. Never touches DATABASE_URL. */
export async function createInventoryCountPostgresContext() {
  requireMigrationTestPermission();
  const connectionString = process.env.KYBO_TEST_DATABASE_URL;
  if (!connectionString)
    throw new Error("Falta KYBO_TEST_DATABASE_URL; no se usa DATABASE_URL.");
  const url = new URL(connectionString);
  if (
    !/^\/kybo_test_[a-z0-9_]+$/i.test(url.pathname) ||
    connectionString === process.env.DATABASE_URL
  )
    throw new Error(
      "Se requiere una base vacía exclusiva con prefijo kybo_test_.",
    );
  const pool = new Pool({ connectionString, max: 8 });
  const client = await pool.connect();
  try {
    const fixture = await prepareEmptyTestDatabase(client);
    // The transition fixture intentionally stops at 0008. These are the same
    // additive application migrations used by the current PGlite fixture.
    const journal = JSON.parse(
      await readFile("drizzle/meta/_journal.json", "utf8"),
    ) as { entries: { idx: number; tag: string }[] };
    for (const entry of journal.entries.filter((e) => e.idx > 8)) {
      // 0011 is an unapplied legacy sourcing migration, as in the shared fixture.
      if (entry.tag.startsWith("0011_")) continue;
      for (const statement of (
        await readFile(`drizzle/${entry.tag}.sql`, "utf8")
      ).split("--> statement-breakpoint"))
        if (statement.trim()) await client.query(statement);
    }
    client.release();
    return {
      ...fixture,
      pool,
      db: drizzle({ client: pool, schema }),
      secondDb: drizzle({ client: pool, schema }),
      close: () => pool.end(),
    };
  } catch (error) {
    client.release();
    await pool.end();
    throw error;
  }
}
