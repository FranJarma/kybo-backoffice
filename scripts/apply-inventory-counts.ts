/** Specific, fail-closed circuit for 0038. This does not enable the generic
 * migrator, repair an installation, activate settings or alter inventory. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Pool, type PoolClient } from "pg";

const target = 38;
const migration = "0038_inventory_counts";
const expectedSqlHash =
  "c410e73ef05d6f89f437d200d08504a67bbfdcf32e7afc5124ad2a59e8b0f5ee";
// Exact prior-history profile observed on the isolated preview clone on
// 2026-12-15. The five receipts differ only in reviewed newline bytes; never
// normalize source/history or accept arbitrary per-file combinations. Source
// pins bind this profile to the original Git SQL, and the complete semantic
// schema/content checks below remain mandatory for either history profile.
const legacyLineEndingReceipts = [
  {
    index: 8,
    tag: "0008_data_model_finalize",
    when: 1790556429880,
    // Git 19a4a8588daaa782236a0e05d6ac8342afd0f27d; only line24's
    // terminator after the initial DO's closing $$; is CRLF (byte1344).
    canonicalHash:
      "573445291db3036f37c5341c110d6017dd4979f319a0b8e5100a0637d041f1c7",
    recordedHash:
      "e0f6b61692584913424c1a82200e1b334a5a1c6403fba3ac7fcc385751d04ada",
  },
  {
    index: 16,
    tag: "0016_production_result_review",
    when: 1792150000000,
    // Git f9b6c4712f928d031881d8829853c044570a80fc; only the final
    // terminator after the function's closing $$; is CRLF (byte1820).
    canonicalHash:
      "9e610e927bf3135c35d3ceada2ecf93a92e8dfcc6d7052d9a869a55941e636ee",
    recordedHash:
      "bc7df0e74fa4656962abbda0555900a026802b16cdee64c7eb8fcb6d982dac8f",
  },
  {
    index: 26,
    tag: "0026_supply_alerts",
    when: 1792760000000,
    // Git 00e2823b050f85755b9b056598e866970b6c0a7a; all LF are CRLF.
    canonicalHash:
      "72ab1938c268052413107378d76d52ac0fabfcb914224034e078555ba22f7eb2",
    recordedHash:
      "1fb5208e2ed91be0596f80380e2f92e4458ecb2fc35fdf867d8cc9046d9aff2f",
  },
  {
    index: 27,
    tag: "0027_purchase_orders",
    when: 1792770000000,
    // Git dbaf53f377d5a7e72a6aed967f756115b8125622; all LF are CRLF.
    canonicalHash:
      "a9d7f1b6b24e529244e924506e8169600ea6842c38cc1bbc8e305e9c9f177f68",
    recordedHash:
      "c09c9bb21af76ba7c5255f23bcd4b01e4303bac05c6a474e24e3058c2a91462a",
  },
  {
    index: 32,
    tag: "0032_attendance_workplace_access",
    when: 1793300400000,
    // Git 883d1ba238969e22633a058f00e223f2b1c64d3d; all LF are CRLF.
    canonicalHash:
      "c695f1d45d0bea3a6406d9db2cf9d40f93f13fd4c07fbfa54f3d1c170aa2d2ae",
    recordedHash:
      "b3fe146416850a472921a6c6fe47bf4e08cc24db5c3521b2e24964af17102c51",
  },
] as const;
// Generated and reviewed against the complete prior history in disposable
// PostgreSQL. Only deterministic structure is included: no OIDs, ownership,
// physical file identifiers, planner statistics or runtime sequence counters.
const expectedPriorSchema =
  "335a096ba92808c354b614662fa83d11c09167765eb029e06aedb91cf5a13e81";
const expectedCountSchema =
  "c7c4df7fa248c3b8d9b1973fa5245aa3131cf384bd16683ddee7b24ae16813c5";
const addedPriorIndexes = [
  "count_movement_scope_identity",
  "count_movement_scope_cutoff",
  "count_reservation_scope",
];
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
class MigrationCheckError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const refuse = (code: string, message: string): never => {
  throw new MigrationCheckError(code, message);
};

async function migrationFiles() {
  const journal = JSON.parse(
    await readFile(
      new URL("../drizzle/meta/_journal.json", import.meta.url),
      "utf8",
    ),
  ) as { entries: { idx: number; when: number; tag: string }[] };
  if (
    journal.entries.length !== target + 1 ||
    journal.entries.some(
      (entry, index) =>
        entry.idx !== index ||
        !entry.tag.startsWith(`${String(index).padStart(4, "0")}_`) ||
        !/^[a-z0-9_]+$/.test(entry.tag) ||
        !Number.isSafeInteger(entry.when) ||
        (index > 0 && entry.when <= journal.entries[index - 1].when),
    ) ||
    journal.entries[target].tag !== migration
  )
    refuse(
      "MIGRATION_JOURNAL_INVALID",
      "El journal no corresponde al historial completo y a la posición exacta de 0038. No se elige otra migración ni se saltean pasos.",
    );
  const files = await Promise.all(
    journal.entries.map(async (entry) => ({
      ...entry,
      sql: await readFile(
        new URL(`../drizzle/${entry.tag}.sql`, import.meta.url),
        "utf8",
      ),
    })),
  );
  if (hash(files[target].sql) !== expectedSqlHash)
    refuse(
      "MIGRATION_SQL_CHANGED",
      "El hash de 0038 difiere del SQL revisado. Se requiere una revisión del circuito, sin editar el historial previo.",
    );
  for (const receipt of legacyLineEndingReceipts) {
    const file = files[receipt.index];
    if (
      file.tag !== receipt.tag ||
      file.when !== receipt.when ||
      hash(file.sql) !== receipt.canonicalHash
    )
      refuse(
        "MIGRATION_HISTORY_SOURCE_CHANGED",
        `La fuente canónica de ${receipt.tag} cambió. El perfil histórico requiere los archivos originales revisados, sin normalizarlos ni editar el historial.`,
      );
  }
  const tables = [
    ...files[target].sql.matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g),
  ]
    .map((match) => match[1])
    .sort();
  const indexes = [
    ...files[target].sql.matchAll(
      /CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "?(\w+)"?/g,
    ),
  ]
    .map((match) => match[1])
    .sort();
  const functions = [
    ...files[target].sql.matchAll(/CREATE OR REPLACE FUNCTION (\w+)\(/g),
  ]
    .map((match) => match[1])
    .sort();
  if (tables.length !== 14)
    refuse(
      "MIGRATION_TARGET_INVALID",
      "El alcance de 0038 no coincide con las 14 tablas revisadas.",
    );
  return { files, tables, indexes, functions };
}

/** Canonical PostgreSQL metadata. SQL deparser output is used with an explicit
 * search_path; structured attributes and function source avoid OID/version
 * noise. PG18 also lists NOT NULL in pg_constraint; valid/enforced copies are
 * represented by attnotnull already. Invalid or unenforced variants remain
 * visible as drift. Other constraints preserve conenforced, which is implicit
 * true before PG18. No other major-version structure differences are ignored.
 * Internal enforcement belongs to the constraint's declaring table: a new FK
 * also creates triggers on its old referenced table. Retain both trigger sides
 * in the owning manifest without volatile RI_ConstraintTrigger names or OIDs.
 * A server whose metadata differs is refused, never guessed compatible. */
async function schemaFingerprint(
  client: PoolClient,
  tables: string[],
  extraIndexes: string[] = [],
  functionNames: string[] = [],
  excludedIndexes: string[] = [],
) {
  const result = await client.query<{ shape: unknown }>(
    `
    with relations as (select c.* from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[])),
    relevant_functions as (
      select distinct p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and (p.proname=any($3::text[]) or exists(select 1 from pg_trigger t join relations r on r.oid=t.tgrelid where not t.tgisinternal and t.tgfoid=p.oid))
    ), internal_triggers as (
      select jsonb_build_array(
        owner_ns.nspname,owner.relname,k.conname,k.contype,
        host_ns.nspname,host.relname,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,
        referenced_ns.nspname,referenced.relname,index_ns.nspname,supporting_index.relname,
        function_ns.nspname,p.proname,pg_get_function_identity_arguments(p.oid),p.prorettype::regtype::text,
        t.tgnargs,encode(t.tgargs,'hex'),
        array(select a.attname::text from unnest(t.tgattr::smallint[]) with ordinality as col(number,position)
          left join pg_attribute a on a.attrelid=t.tgrelid and a.attnum=col.number order by col.position),
        pg_get_expr(t.tgqual,t.tgrelid),t.tgoldtable,t.tgnewtable,t.tgparentid<>0
      ) as definition
      from pg_trigger t left join pg_constraint k on k.oid=t.tgconstraint
      left join pg_class owner on owner.oid=k.conrelid left join pg_namespace owner_ns on owner_ns.oid=owner.relnamespace
      join pg_class host on host.oid=t.tgrelid join pg_namespace host_ns on host_ns.oid=host.relnamespace
      left join pg_class referenced on referenced.oid=t.tgconstrrelid left join pg_namespace referenced_ns on referenced_ns.oid=referenced.relnamespace
      left join pg_class supporting_index on supporting_index.oid=t.tgconstrindid left join pg_namespace index_ns on index_ns.oid=supporting_index.relnamespace
      join pg_proc p on p.oid=t.tgfoid join pg_namespace function_ns on function_ns.oid=p.pronamespace
      where t.tgisinternal and (k.conrelid in (select oid from relations)
        or (t.tgconstraint=0 and t.tgrelid in (select oid from relations)))
    )
    select jsonb_build_object(
      'tables',coalesce((select jsonb_agg(jsonb_build_array(c.relname,c.relkind,c.relpersistence,c.relrowsecurity,c.relforcerowsecurity,c.relreplident) order by c.relname) from relations c),'[]'),
      'columns',coalesce((select jsonb_agg(jsonb_build_array(c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),coll.collname) order by c.relname,a.attnum)
        from relations c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum left join pg_collation coll on coll.oid=a.attcollation),'[]'),
      'constraints',coalesce((select jsonb_agg(jsonb_build_array(c.relname,k.conname,k.contype,k.convalidated,k.condeferrable,k.condeferred,coalesce((to_jsonb(k)->>'conenforced')::boolean,true),pg_get_constraintdef(k.oid,false)) order by c.relname,k.conname)
        from relations c join pg_constraint k on k.conrelid=c.oid
        where k.contype<>'n' or not k.convalidated or not coalesce((to_jsonb(k)->>'conenforced')::boolean,true)),'[]'),
      'indexes',coalesce((select jsonb_agg(jsonb_build_array(t.relname,c.relname,i.indisvalid,i.indisready,i.indisunique,pg_get_indexdef(c.oid,0,false)) order by t.relname,c.relname)
        from pg_index i join pg_class c on c.oid=i.indexrelid join pg_class t on t.oid=i.indrelid join pg_namespace n on n.oid=t.relnamespace
        where n.nspname='public' and (t.relname=any($1::text[]) or c.relname=any($2::text[])) and not c.relname=any($4::text[])),'[]'),
      'triggers',coalesce((select jsonb_agg(jsonb_build_array(c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,false)) order by c.relname,t.tgname)
        from relations c join pg_trigger t on t.tgrelid=c.oid where not t.tgisinternal),'[]'),
      'internalConstraintTriggers',coalesce((select jsonb_agg(definition order by definition::text collate "C") from internal_triggers),'[]'),
      'policies',coalesce((select jsonb_agg(jsonb_build_array(c.relname,p.polname,p.polcmd,p.polpermissive,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by c.relname,p.polname)
        from relations c join pg_policy p on p.polrelid=c.oid),'[]'),
      'functions',coalesce((select jsonb_agg(jsonb_build_array(p.proname,pg_get_function_identity_arguments(p.oid),p.prorettype::regtype::text,l.lanname,p.prosrc,p.provolatile,p.proisstrict,p.prosecdef,p.proleakproof,p.proparallel,p.proconfig) order by p.proname,pg_get_function_identity_arguments(p.oid))
        from relevant_functions f join pg_proc p on p.oid=f.oid join pg_language l on l.oid=p.prolang),'[]'),
      'sequences',coalesce((select jsonb_agg(jsonb_build_array(c.relname,q.relname,s.seqstart::text,s.seqincrement::text,s.seqmin::text,s.seqmax::text,s.seqcache::text,s.seqcycle) order by c.relname,q.relname)
        from relations c join pg_depend d on d.refobjid=c.oid and d.deptype in ('a','i') join pg_class q on q.oid=d.objid and q.relkind='S' join pg_sequence s on s.seqrelid=q.oid),'[]')
    ) as shape
  `,
    [tables, extraIndexes, functionNames, excludedIndexes],
  );
  return hash(JSON.stringify(result.rows[0].shape));
}

async function tableNames(client: PoolClient): Promise<string[]> {
  return (
    await client.query<{ name: string }>(
      "select c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by c.relname",
    )
  ).rows.map((row) => row.name);
}

/** Hash every complete row on the server; only digests leave PostgreSQL. A
 * sorted cursor keeps bounded client memory, preserves duplicates and catches
 * changes that a count(*) check misses. RLS is disabled-or-error for this read. */
async function contentFingerprint(client: PoolClient, tables: string[]) {
  const digest = createHash("sha256");
  let totalRows = 0n;
  for (const table of tables) {
    digest.update(`${table}\n`);
    await client.query(
      `declare count_migration_content no scroll cursor for select digest from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') as digest from public.${quote(table)} t) hashed order by digest collate "C"`,
    );
    try {
      for (;;) {
        const batch = await client.query<{ digest: string }>(
          "fetch forward 1000 from count_migration_content",
        );
        for (const row of batch.rows) {
          digest.update(`${row.digest}\n`);
          totalRows++;
        }
        if (batch.rows.length < 1000) break;
      }
    } finally {
      await client.query("close count_migration_content");
    }
  }
  return {
    digest: digest.digest("hex"),
    tables: tables.length,
    rows: totalRows.toString(),
  };
}

async function sequenceState(client: PoolClient, excludedTables: string[]) {
  const names = (
    await client.query<{ name: string }>(
      `
    select q.relname as name from pg_sequence s join pg_class q on q.oid=s.seqrelid join pg_namespace n on n.oid=q.relnamespace
    where n.nspname='public' and not exists(select 1 from pg_depend d join pg_class t on t.oid=d.refobjid where d.objid=q.oid and d.deptype in ('a','i') and t.relname=any($1::text[])) order by q.relname
  `,
      [excludedTables],
    )
  ).rows;
  const states = [];
  for (const { name } of names) {
    const state = (
      await client.query<{ last_value: string; is_called: boolean }>(
        `select last_value::text,is_called from public.${quote(name)}`,
      )
    ).rows[0];
    states.push({ name, ...state });
  }
  return JSON.stringify(states);
}

export async function runInventoryCountMigration(
  client: PoolClient,
  options: { apply?: boolean } = {},
) {
  const apply = options.apply === true;
  const manifest = await migrationFiles();
  let inTransaction = false;
  try {
    await client.query(
      apply
        ? "begin isolation level read committed"
        : "begin isolation level repeatable read read only",
    );
    inTransaction = true;
    await client.query("set local lock_timeout='10s'");
    await client.query("set local statement_timeout='60s'");
    await client.query("set local idle_in_transaction_session_timeout='60s'");
    await client.query("set local search_path=public,pg_catalog");
    await client.query("set local timezone='UTC'");
    await client.query("set local datestyle='ISO, YMD'");
    await client.query("set local row_security=off");
    const serverVersion = (
      await client.query<{ version: string }>(
        "select current_setting('server_version_num') as version",
      )
    ).rows[0].version;
    if (![16, 17, 18].includes(Math.floor(Number(serverVersion) / 10000)))
      refuse(
        "MIGRATION_SERVER_VERSION",
        `PostgreSQL ${serverVersion} no está cubierto por el manifiesto ensayado de este circuito. Requiere verificar compatibilidad en una base descartable.`,
      );
    if (apply) await client.query("select pg_advisory_xact_lock(7269260)");
    const installedHistory = (
      await client.query(
        "select to_regclass('drizzle.__drizzle_migrations') is not null as available",
      )
    ).rows[0].available;
    if (!installedHistory)
      refuse(
        "MIGRATION_HISTORY_MISSING",
        "Falta el historial de migraciones. Este circuito no lo crea ni lo reconstruye.",
      );
    if (apply)
      await client.query(
        "lock table drizzle.__drizzle_migrations in share row exclusive mode",
      );
    const history = (
      await client.query<{ hash: string; created_at: string }>(
        "select hash,created_at from drizzle.__drizzle_migrations order by created_at,id",
      )
    ).rows;
    if (![target, target + 1].includes(history.length))
      refuse(
        "MIGRATION_HISTORY_INVALID",
        "El historial debe terminar exactamente en 0037 o en la 0038 ya verificada; no se omiten migraciones previas.",
      );
    const canonicalHashes = manifest.files.map((file) => hash(file.sql));
    const legacyHashes = [...canonicalHashes];
    for (const receipt of legacyLineEndingReceipts)
      legacyHashes[receipt.index] = receipt.recordedHash;
    const matchesHistory = (hashes: readonly string[]) =>
      history.every(
        (entry, index) =>
          entry.hash === hashes[index] &&
          String(entry.created_at) === String(manifest.files[index].when),
      );
    const historyProfile = matchesHistory(canonicalHashes)
      ? "canonical"
      : matchesHistory(legacyHashes)
        ? "legacy-line-endings-2026-12-15"
        : null;
    if (!historyProfile)
      refuse(
        "MIGRATION_HISTORY_HASH",
        "El historial/hash no coincide con un perfil completo revisado. Investigá la instalación sin combinar perfiles, editar los SQL ni reescribir su historial.",
      );
    const pending = history.length === target;
    if (
      (await client.query("select status from data_model_state where id=1"))
        .rows[0]?.status !== "ready"
    )
      refuse(
        "MIGRATION_TRANSITION_PENDING",
        "La transición anterior de inventario no está conciliada; 0038 no puede resolverla.",
      );
    if (pending) {
      const conflicting = await client.query<{ name: string }>(
        `
        select c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[])
        union all select p.proname as name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any($2::text[])
      `,
        [
          [
            ...manifest.tables,
            ...manifest.indexes,
            "inventory_count_observations_sequence_seq",
            "inventory_count_review_events_sequence_seq",
          ],
          manifest.functions,
        ],
      );
      if (conflicting.rows.length)
        refuse(
          "MIGRATION_PARTIAL_SCHEMA",
          "Hay objetos de 0038 sin historial: instalación parcial o deriva. Revisalos antes de aplicar; no se reparan silenciosamente.",
        );
    }
    const allTables = await tableNames(client);
    const priorTables = allTables.filter(
      (name) => !manifest.tables.includes(name),
    );
    // Bound the wait; ordinary business writers must be paused for installation.
    // Stable table order and one lock statement protect all old row content.
    if (apply && allTables.length)
      await client.query(
        `lock table ${allTables.map((name) => `public.${quote(name)}`).join(",")} in share mode`,
      );
    const priorSchema = await schemaFingerprint(
      client,
      priorTables,
      [],
      [],
      addedPriorIndexes,
    );
    if (priorSchema !== expectedPriorSchema)
      refuse(
        "MIGRATION_PRIOR_SCHEMA_DRIFT",
        `El esquema previo difiere del manifiesto ensayado (PostgreSQL ${serverVersion}, huella ${priorSchema}). Revisá la deriva o compatibilidad sin aplicar cambios.`,
      );
    if (!pending) {
      const installed = await schemaFingerprint(
        client,
        manifest.tables,
        addedPriorIndexes,
        manifest.functions,
      );
      if (installed !== expectedCountSchema)
        refuse(
          "MIGRATION_SCHEMA_DRIFT",
          `El esquema registrado de 0038 tiene deriva (PostgreSQL ${serverVersion}, huella ${installed}). No se reescriben tablas ni protecciones.`,
        );
    }
    const before = await contentFingerprint(client, allTables);
    const sequencesBefore = await sequenceState(client, manifest.tables);
    if (apply && pending) {
      for (const statement of manifest.files[target].sql.split(
        "--> statement-breakpoint",
      ))
        if (statement.trim()) await client.query(statement);
      const afterSchema = await schemaFingerprint(
        client,
        priorTables,
        [],
        [],
        addedPriorIndexes,
      );
      if (afterSchema !== priorSchema)
        refuse(
          "MIGRATION_PRIOR_SCHEMA_CHANGED",
          "La migración cambió el esquema previo fuera de sus tres índices aditivos. Se revierte la transacción.",
        );
      const installed = await schemaFingerprint(
        client,
        manifest.tables,
        addedPriorIndexes,
        manifest.functions,
      );
      if (installed !== expectedCountSchema)
        refuse(
          "MIGRATION_SCHEMA_DRIFT",
          `El esquema creado no coincide con 0038 (PostgreSQL ${serverVersion}, huella ${installed}). Se revierte la transacción.`,
        );
      for (const table of manifest.tables)
        if (
          (
            await client.query(
              `select exists(select 1 from public.${quote(table)}) as populated`,
            )
          ).rows[0].populated
        )
          refuse(
            "MIGRATION_UNEXPECTED_DATA",
            "La instalación creó datos de control o configuración. Debe quedar vacía y deshabilitada; se revierte la transacción.",
          );
      await client.query(
        "insert into drizzle.__drizzle_migrations(hash,created_at) values($1,$2)",
        [expectedSqlHash, manifest.files[target].when],
      );
    }
    const after = await contentFingerprint(client, allTables);
    if (after.digest !== before.digest || after.rows !== before.rows)
      refuse(
        "MIGRATION_CONTENT_CHANGED",
        "Cambió el contenido previo, aunque la cantidad de filas sea igual. Se revierte la transacción sin aceptar la migración.",
      );
    if ((await sequenceState(client, manifest.tables)) !== sequencesBefore)
      refuse(
        "MIGRATION_SEQUENCE_CHANGED",
        "Cambió una secuencia previa durante la migración. Revisá los escritores concurrentes; el circuito no la reinicia.",
      );
    await client.query("commit");
    inTransaction = false;
    return {
      mode: apply ? "apply" : "preflight",
      migration,
      pending: pending && !apply,
      applied: pending && apply,
      serverVersion,
      historyVerified: true,
      historyProfile,
      schemaVerified: true,
      contentPreserved: true,
      preservedTables: after.tables,
      preservedRows: after.rows,
      contentFingerprint: after.digest,
      priorSchemaFingerprint: priorSchema,
      targetSchemaFingerprint: pending && !apply ? null : expectedCountSchema,
      installationCreatesEnabledSettings: false,
    };
  } catch (error) {
    if (inTransaction) await client.query("rollback").catch(() => {});
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  let pool: Pool | undefined;
  let client: PoolClient | undefined;
  try {
    if (args.length === 1 && args[0] === "--help") {
      console.log(
        "Uso: node --import tsx scripts/apply-inventory-counts.ts [--apply]. Sin --apply: sólo lectura. DATABASE_URL debe ser explícita; no se cargan archivos .env.",
      );
      return;
    }
    if (args.some((arg) => arg !== "--apply") || args.length > 1)
      refuse(
        "MIGRATION_ARGUMENT",
        "Argumento no admitido. El único cambio autorizado por este circuito es --apply para 0038.",
      );
    if (!process.env.DATABASE_URL)
      refuse(
        "MIGRATION_DATABASE_REQUIRED",
        "Falta DATABASE_URL explícita. No se carga .env ni se usa otra base como respaldo.",
      );
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 15000,
      max: 1,
    });
    client = await pool.connect();
    console.log(
      JSON.stringify(
        await runInventoryCountMigration(client, {
          apply: args.includes("--apply"),
        }),
      ),
    );
  } catch (error) {
    // PostgreSQL/URL errors can include credentials, query values or row data.
    // Only this circuit's own reviewed messages may be printed.
    console.error(
      JSON.stringify(
        error instanceof MigrationCheckError
          ? { error: error.code, message: error.message }
          : {
              error: "MIGRATION_FAILED",
              message:
                "No se completó la verificación o migración. Revisá conexión, permisos, locks y compatibilidad en el entorno autorizado; no se muestran credenciales ni datos.",
            },
      ),
    );
    process.exitCode = 1;
  } finally {
    client?.release();
    await pool?.end();
  }
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await main();
