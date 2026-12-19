import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { config } from "dotenv";

// Reviewed historical receipts: the old SQL has exactly the same text with
// specific newline differences. Accept the entire observed vector, not arbitrary
// replacements or mixtures; never rewrite the earlier migration journal.
const legacyReceipts: Record<number, [string, string]> = {
  8: [
    "573445291db3036f37c5341c110d6017dd4979f319a0b8e5100a0637d041f1c7",
    "e0f6b61692584913424c1a82200e1b334a5a1c6403fba3ac7fcc385751d04ada",
  ],
  16: [
    "9e610e927bf3135c35d3ceada2ecf93a92e8dfcc6d7052d9a869a55941e636ee",
    "bc7df0e74fa4656962abbda0555900a026802b16cdee64c7eb8fcb6d982dac8f",
  ],
  26: [
    "72ab1938c268052413107378d76d52ac0fabfcb914224034e078555ba22f7eb2",
    "1fb5208e2ed91be0596f80380e2f92e4458ecb2fc35fdf867d8cc9046d9aff2f",
  ],
  27: [
    "a9d7f1b6b24e529244e924506e8169600ea6842c38cc1bbc8e305e9c9f177f68",
    "c09c9bb21af76ba7c5255f23bcd4b01e4303bac05c6a474e24e3058c2a91462a",
  ],
  32: [
    "c695f1d45d0bea3a6406d9db2cf9d40f93f13fd4c07fbfa54f3d1c170aa2d2ae",
    "b3fe146416850a472921a6c6fe47bf4e08cc24db5c3521b2e24964af17102c51",
  ],
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function dailyInventoryMigration(
  target: 38 | 39 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48 | 49 = 38,
) {
  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as { entries: { idx: number; tag: string; when: number }[] };
  const files = journal.entries.slice(0, target + 1).map((entry, index) => {
    if (entry.idx !== index) throw new Error("Unexpected migration order");
    const sql = readFileSync(`drizzle/${entry.tag}.sql`, "utf8");
    const digest = hash(sql);
    if (legacyReceipts[index] && legacyReceipts[index][0] !== digest)
      throw new Error(`Changed canonical migration ${index}`);
    return { ...entry, sql, digest };
  });
  if (
    files.length !== target + 1 ||
    files[38].tag !== "0038_daily_inventory_control" ||
    (target >= 39 && files[39].tag !== "0039_daily_inventory_policies") ||
    (target >= 40 && files[40].tag !== "0040_daily_inventory_sessions") ||
    (target >= 41 && files[41].tag !== "0041_daily_inventory_deviations") ||
    (target >= 42 && files[42].tag !== "0042_daily_inventory_locations") ||
    (target >= 43 && files[43].tag !== "0043_daily_inventory_presentations") ||
    (target >= 44 &&
      files[44].tag !== "0044_daily_inventory_volume_fractions") ||
    (target >= 45 && files[45].tag !== "0045_daily_inventory_count_scope") ||
    (target >= 46 && files[46].tag !== "0046_initial_inventory_and_push") ||
    (target >= 47 && files[47].tag !== "0047_costing_profiles") ||
    (target >= 48 && files[48].tag !== "0048_fudo_reports") ||
    (target === 49 && files[49].tag !== "0049_daily_inventory_station")
  )
    throw new Error("Unexpected migration target");
  const profile = (legacy: boolean) =>
    JSON.stringify(
      files
        .slice(0, target)
        .map((file) => [
          String(file.when),
          legacy && legacyReceipts[file.idx]
            ? legacyReceipts[file.idx][1]
            : file.digest,
        ]),
    );
  const preflight = `DO $migration$ DECLARE history jsonb; BEGIN
    SELECT jsonb_agg(jsonb_build_array(created_at::text, hash) ORDER BY created_at, id) INTO history FROM drizzle.__drizzle_migrations;
    IF history IS DISTINCT FROM '${profile(false)}'::jsonb AND history IS DISTINCT FROM '${profile(true)}'::jsonb THEN RAISE EXCEPTION 'Unexpected migration history; require reviewed database at ${target - 1}'; END IF;
    IF (SELECT status FROM data_model_state WHERE id=1) IS DISTINCT FROM 'ready' THEN RAISE EXCEPTION 'Inventory transition not ready'; END IF;
    ${
      target === 49
        ? "IF to_regclass('public.fudo_reports') IS NULL OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_policies' AND column_name='station_only') THEN RAISE EXCEPTION 'Unexpected inventory station schema'; END IF;"
        : target === 48
          ? "IF to_regclass('public.costing_profiles') IS NULL OR to_regclass('public.fudo_reports') IS NOT NULL THEN RAISE EXCEPTION 'Unexpected reporting schema'; END IF;"
          : target === 47
            ? "IF to_regclass('public.daily_inventory_initializations') IS NULL OR to_regclass('public.costing_profiles') IS NOT NULL THEN RAISE EXCEPTION 'Unexpected costing schema'; END IF;"
            : target === 46
              ? "IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_entries' AND column_name='frequency') OR to_regclass('public.daily_inventory_initializations') IS NOT NULL OR to_regclass('public.inventory_push_devices') IS NOT NULL OR to_regclass('public.inventory_push_deliveries') IS NOT NULL THEN RAISE EXCEPTION 'Unexpected initial stock schema'; END IF;"
              : target === 38
                ? "IF to_regclass('public.daily_inventory_counts') IS NOT NULL OR to_regclass('public.daily_inventory_entries') IS NOT NULL OR to_regclass('public.daily_inventory_branch_date') IS NOT NULL THEN RAISE EXCEPTION 'Daily inventory objects already exist'; END IF;"
                : target === 39
                  ? "IF to_regclass('public.daily_inventory_counts') IS NULL OR to_regclass('public.daily_inventory_entries') IS NULL OR to_regclass('public.daily_inventory_policies') IS NOT NULL OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_entries' AND column_name='tolerance') THEN RAISE EXCEPTION 'Unexpected daily inventory schema'; END IF;"
                  : target === 40
                    ? "IF to_regclass('public.daily_inventory_policies') IS NULL OR to_regclass('public.daily_inventory_branch_date') IS NULL OR to_regclass('public.daily_inventory_branch_date_phase') IS NOT NULL OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_counts' AND column_name='phase') THEN RAISE EXCEPTION 'Unexpected daily inventory session schema'; END IF;"
                    : target === 41
                      ? "IF to_regclass('public.daily_inventory_branch_date_phase') IS NULL OR to_regclass('public.daily_inventory_alert_reads') IS NOT NULL OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND ((table_name='daily_inventory_counts' AND column_name IN ('result','critical_items')) OR (table_name IN ('daily_inventory_entries','daily_inventory_policies') AND column_name='thresholds'))) THEN RAISE EXCEPTION 'Unexpected daily inventory deviation schema'; END IF;"
                      : target === 42
                        ? "IF to_regclass('public.daily_inventory_alert_reads') IS NULL OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND ((table_name='daily_inventory_entries' AND column_name='location_counts') OR (table_name='daily_inventory_counts' AND column_name='replenishment'))) THEN RAISE EXCEPTION 'Unexpected daily inventory location schema'; END IF;"
                        : target === 43
                          ? "IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_entries' AND column_name='location_counts') OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_policies' AND column_name='presentation_mode') THEN RAISE EXCEPTION 'Unexpected daily inventory presentation schema'; END IF;"
                          : target === 44
                            ? "IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_policies' AND column_name='presentation_mode') OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.daily_inventory_policies'::regclass AND conname='daily_inventory_method_valid' AND pg_get_constraintdef(oid) NOT LIKE '%volume_fraction%') THEN RAISE EXCEPTION 'Unexpected daily inventory fraction schema'; END IF;"
                            : "IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.daily_inventory_policies'::regclass AND conname='daily_inventory_method_valid' AND pg_get_constraintdef(oid) LIKE '%volume_fraction%') OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='daily_inventory_entries' AND column_name='frequency') THEN RAISE EXCEPTION 'Unexpected inventory count scope'; END IF;"
    }

  END $migration$`;
  const statements = [
    "SET LOCAL lock_timeout='10s'",
    "LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE",
    preflight,
    ...files[target].sql
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter(Boolean),
    `INSERT INTO drizzle.__drizzle_migrations(hash, created_at) VALUES ('${files[target].digest}', ${files[target].when})`,
  ];
  return { preflight, statements, digest: files[target].digest };
}
async function main() {
  config({ quiet: true });
  if (!process.env.DATABASE_URL)
    throw new Error("DATABASE_URL no está configurada.");
  if (process.argv.slice(2).some((arg) => arg !== "--apply"))
    throw new Error("Opción inválida; usar --apply únicamente.");
  const apply = process.argv.includes("--apply");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 15000,
  });
  try {
    const client = await pool.connect();
    try {
      await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
      if (apply)
        await client.query(
          "LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE",
        );
      const result = await client.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations",
      );
      const next = Number(result.rows[0].count);
      if (
        next !== 38 &&
        next !== 39 &&
        next !== 40 &&
        next !== 41 &&
        next !== 42 &&
        next !== 43 &&
        next !== 44 &&
        next !== 45 &&
        next !== 46 &&
        next !== 47 &&
        next !== 48 &&
        next !== 49
      )
        throw new Error("Se requiere el historial revisado en 0037 a 0048.");
      const targets = (
        [38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49] as const
      ).filter((target) => target >= next);
      for (const target of targets) {
        const migration = dailyInventoryMigration(target);
        if (!apply) {
          await client.query(migration.preflight);
          break;
        }
        for (const statement of migration.statements)
          await client.query(statement);
      }
      await client.query("COMMIT");
      console.log(
        apply
          ? "Migraciones pendientes del control instaladas."
          : "Control de inventario preparado; no se realizaron escrituras.",
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(
      error instanceof Error ? error.message : "Error de migración",
    );
    process.exitCode = 1;
  });
}
