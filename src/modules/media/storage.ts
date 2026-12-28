import { get } from "@vercel/blob";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";

export interface PhotoStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<ReadableStream<Uint8Array> | null>;
  delete(key: string): Promise<void>;
}

// Trial uploads live and expire with the isolated database. Only existing
// product photos may be read from the original store. No shared writes.
export function photoStorage(): PhotoStorage {
  return {
    async put(key, data) {
      const db = await getDb();
      await db.execute(
        sql`insert into kybo_trial_media(object_key, data) values (${key}, ${data})`,
      );
    },
    async get(key) {
      const db = await getDb();
      const result = await db.execute(
        sql`select data from kybo_trial_media where object_key=${key}`,
      );
      const bytes = result.rows[0]?.data;
      if (Buffer.isBuffer(bytes)) return new Blob([Uint8Array.from(bytes)]).stream();
      if (!key.startsWith("products/")) return null;
      const blob = await get(key, { access: "private" });
      return blob?.statusCode === 200 ? blob.stream : null;
    },
    async delete(key) {
      const db = await getDb();
      await db.execute(sql`delete from kybo_trial_media where object_key=${key}`);
    },
  };
}
