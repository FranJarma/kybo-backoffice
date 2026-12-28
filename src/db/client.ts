import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { sql } from "drizzle-orm";

export type AppDb = ReturnType<typeof drizzlePg<typeof schema>>;

type DatabaseState = {
  connection?: Promise<AppDb>;
  close?: () => Promise<void>;
};
const globalDb = globalThis as typeof globalThis & {
  __kyboDatabase?: DatabaseState;
};
const state = (globalDb.__kyboDatabase ??= {});

export async function getDb(): Promise<AppDb> {
  if (!state.connection)
    state.connection = connect()
      .then(async (db) => {
        try {
          const result = await db.execute(
            sql`select status from data_model_state where id=1
            and current_setting('neon.branch_id',true)='br-morning-union-b6cu976r'
            and exists (select 1 from stock_operations where request_id='a4b713e2-207c-4fe5-812b-c75986f91341')
            and to_regclass('public.kybo_trial_media') is not null`,
          );
          if (result.rows[0]?.status !== "ready")
            throw new Error("Transition not ready");
          return db;
        } catch {
          await state.close?.();
          throw new Error(
            "El modelo de inventario requiere una transición conciliada antes de habilitar la aplicación.",
          );
        }
      })
      .catch((error: unknown) => {
        state.connection = undefined;
        throw error;
      });
  return state.connection;
}

async function connect(): Promise<AppDb> {
  // Deliberately restricted to the disposable inventory preview. Never fall
  // back to the Vercel project's shared connection or its production sessions.
  if (
    process.env.VERCEL_ENV !== "preview" ||
    process.env.VERCEL_GIT_COMMIT_REF !== "stock-pruebas" ||
    !process.env.DATABASE_URL ||
    !new URL(process.env.DATABASE_URL).hostname.startsWith("ep-tiny-band-b6e1n2ww-pooler.") ||
    process.env.BETTER_AUTH_URL !== "https://kybo-backoffice-git-stock-pruebas-franjarmaprojects.vercel.app"
  ) {
    throw new Error("La copia de prueba requiere una conexión independiente.");
  }
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    state.close = () => pool.end();
    return drizzlePg({ client: pool, schema });
  }

  if (process.env.NODE_ENV !== "production" && process.env.KYBO_LOCAL_DB) {
    const client = new PGlite(process.env.KYBO_LOCAL_DB);
    await client.waitReady;
    state.close = () => client.close();
    // Both drivers use Drizzle's PostgreSQL query builders; PGlite is only used locally.
    return drizzlePglite({ client, schema }) as unknown as AppDb;
  }

  throw new Error(
    "DATABASE_URL is required (or explicitly configure KYBO_LOCAL_DB outside production).",
  );
}

export async function closeDb(): Promise<void> {
  if (state.connection) await state.connection;
  await state.close?.();
  state.connection = undefined;
  state.close = undefined;
}
