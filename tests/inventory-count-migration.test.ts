import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Pool, type PoolClient } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../src/db/schema";
import {
  prepareEmptyTestDatabase,
  requireMigrationTestPermission,
} from "./helpers/data-model-fixture";
import { runInventoryCountMigration } from "../scripts/apply-inventory-counts";
import { saveCountSettings } from "../src/modules/inventory-counts/settings";
import { ensureOpeningSession } from "../src/modules/inventory-counts/scope";
import { getCountCapture } from "../src/modules/inventory-counts/capture-queries";
import {
  startCountMeasurement,
  saveCountDraft,
  saveCountDeclaration,
  submitCountSession,
} from "../src/modules/inventory-counts/commands";

vi.mock("server-only", () => ({}));

const exec = promisify(execFile);
async function migrationFixture(client: PoolClient) {
  requireMigrationTestPermission();
  const fixture = await prepareEmptyTestDatabase(client);
  const journal: { idx: number; tag: string; when: number }[] = JSON.parse(
    await readFile("drizzle/meta/_journal.json", "utf8"),
  ).entries;
  // Fixture-only journal in a database already checked empty. Every preceding
  // file is actually executed, including legacy 0011; never repair real history.
  for (const entry of journal.filter((e) => e.idx > 8 && e.idx < 38))
    for (const statement of (
      await readFile(`drizzle/${entry.tag}.sql`, "utf8")
    ).split("--> statement-breakpoint"))
      if (statement.trim()) await client.query(statement);
  await client.query("create schema drizzle");
  await client.query(
    "create table drizzle.__drizzle_migrations(id serial primary key,hash text not null,created_at bigint)",
  );
  for (const entry of journal.filter((e) => e.idx < 38)) {
    const hash = createHash("sha256")
      .update(await readFile(`drizzle/${entry.tag}.sql`, "utf8"))
      .digest("hex");
    await client.query(
      "insert into drizzle.__drizzle_migrations(hash,created_at) values($1,$2)",
      [hash, entry.when],
    );
  }
  return { fixture, journal };
}
describe.skipIf(!process.env.KYBO_TEST_DATABASE_URL)(
  "specific 0038 migration on disposable PostgreSQL",
  () => {
    let pool: Pool, client: PoolClient;
    let fixture: Awaited<ReturnType<typeof prepareEmptyTestDatabase>>;
    let journal: { idx: number; tag: string; when: number }[];
    beforeAll(async () => {
      requireMigrationTestPermission();
      const connectionString = process.env.KYBO_TEST_DATABASE_URL!;
      if (
        !/^\/kybo_test_[a-z0-9_]+$/i.test(new URL(connectionString).pathname) ||
        connectionString === process.env.DATABASE_URL
      )
        throw new Error(
          "Se requiere una base descartable exclusiva; DATABASE_URL no se utiliza.",
        );
      pool = new Pool({ connectionString, max: 2 });
      client = await pool.connect();
      ({ fixture, journal } = await migrationFixture(client));
    }, 60000);
    afterAll(async () => {
      client?.release();
      await pool?.end();
    });

    const rows = async (table: string) =>
      (
        await client.query(
          `select to_jsonb(t)::text as row from ${table} t order by to_jsonb(t)::text`,
        )
      ).rows;
    const cli = async (apply = false) => {
      const result = await exec(
        process.execPath,
        [
          "--import",
          "tsx",
          "scripts/apply-inventory-counts.ts",
          ...(apply ? ["--apply"] : []),
        ],
        {
          env: {
            ...process.env,
            DATABASE_URL: process.env.KYBO_TEST_DATABASE_URL!,
          },
        },
      );
      return JSON.parse(result.stdout);
    };
    const withDisabledForeignKeyTrigger = async (
      scope: { owner: string; constraint: string; relation: string },
      run: () => Promise<void>,
    ) => {
      const read = () =>
        client.query<{
          name: string;
          enabled: string;
          validated: boolean;
          enforced: boolean;
        }>(
          `select t.tgname as name,t.tgenabled as enabled,k.convalidated as validated,
            coalesce((to_jsonb(k)->>'conenforced')::boolean,true) as enforced
           from pg_trigger t join pg_constraint k on k.oid=t.tgconstraint
           join pg_class owner on owner.oid=k.conrelid join pg_namespace owner_ns on owner_ns.oid=owner.relnamespace
           join pg_class host on host.oid=t.tgrelid join pg_namespace host_ns on host_ns.oid=host.relnamespace
           join pg_proc p on p.oid=t.tgfoid
           where t.tgisinternal and k.contype='f' and owner_ns.nspname='public' and host_ns.nspname='public'
             and owner.relname=$1 and k.conname=$2 and host.relname=$3
           order by p.proname,t.tgtype limit 1`,
          [scope.owner, scope.constraint, scope.relation],
        );
      const original = (await read()).rows[0];
      expect(original).toMatchObject({
        enabled: "O",
        validated: true,
        enforced: true,
      });
      const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
      const trigger = `public.${quote(scope.relation)} disable trigger ${quote(original.name)}`;
      await client.query(`alter table ${trigger}`);
      try {
        // PostgreSQL still advertises an enforced, validated constraint. The
        // independently disabled trigger is the integrity gap under review.
        expect((await read()).rows[0]).toMatchObject({
          enabled: "D",
          validated: true,
          enforced: true,
        });
        await run();
      } finally {
        await client.query(
          `alter table public.${quote(scope.relation)} enable trigger ${quote(original.name)}`,
        );
        expect((await read()).rows[0].enabled).toBe("O");
      }
    };

    it("preflights without schema, data, sequence or history writes", async () => {
      const before = await rows("drizzle.__drizzle_migrations"),
        items = await rows("items"),
        baseline = await rows("stock_transition_baselines");
      const sequence = (
        await client.query(
          "select last_value,is_called from stock_movements_sequence_seq",
        )
      ).rows;
      const report = await cli();
      expect(report).toMatchObject({
        mode: "preflight",
        migration: "0038_inventory_counts",
        pending: true,
        historyVerified: true,
        contentPreserved: true,
      });
      expect(
        (
          await client.query(
            "select to_regclass('inventory_count_sessions') as name",
          )
        ).rows[0].name,
      ).toBeNull();
      expect(await rows("drizzle.__drizzle_migrations")).toEqual(before);
      expect(await rows("items")).toEqual(items);
      expect(await rows("stock_transition_baselines")).toEqual(baseline);
      expect(
        (
          await client.query(
            "select last_value,is_called from stock_movements_sequence_seq",
          )
        ).rows,
      ).toEqual(sequence);
    });

    it("rejects changed hashes and a skipped preceding migration", async () => {
      const original = (
        await client.query(
          "select * from drizzle.__drizzle_migrations where created_at=$1",
          [journal[4].when],
        )
      ).rows[0];
      await client.query(
        "update drizzle.__drizzle_migrations set hash='changed' where created_at=$1",
        [journal[4].when],
      );
      await expect(
        runInventoryCountMigration(client, { apply: true }),
      ).rejects.toThrow(/historial|hash/i);
      await client.query(
        "update drizzle.__drizzle_migrations set hash=$1 where created_at=$2",
        [original.hash, original.created_at],
      );
      const last = (
        await client.query(
          "delete from drizzle.__drizzle_migrations where created_at=$1 returning *",
          [journal[37].when],
        )
      ).rows[0];
      await expect(
        runInventoryCountMigration(client, { apply: true }),
      ).rejects.toThrow(/historial/i);
      await client.query(
        "insert into drizzle.__drizzle_migrations(id,hash,created_at) values($1,$2,$3)",
        [last.id, last.hash, last.created_at],
      );
      expect(
        (
          await client.query(
            "select to_regclass('inventory_count_sessions') as name",
          )
        ).rows[0].name,
      ).toBeNull();
    });

    it.each([
      { mode: "preflight", apply: false },
      { mode: "apply", apply: true },
    ])(
      "rejects disabled internal FK enforcement on a preceding table ($mode)",
      async ({ apply }) => {
        const history = await rows("drizzle.__drizzle_migrations");
        await withDisabledForeignKeyTrigger(
          {
            owner: "branch_memberships",
            constraint: "branch_memberships_user_id_user_id_fk",
            relation: "branch_memberships",
          },
          async () => {
            await expect(cli(apply)).rejects.toMatchObject({
              code: 1,
              stdout: "",
              stderr: expect.stringContaining(
                '"error":"MIGRATION_PRIOR_SCHEMA_DRIFT"',
              ),
            });
          },
        );
        expect(await rows("drizzle.__drizzle_migrations")).toEqual(history);
        await expect(cli()).resolves.toMatchObject({ schemaVerified: true });
      },
    );

    it("rejects partial preexisting target objects instead of silently repairing them", async () => {
      await client.query(
        "create table inventory_count_branch_settings(branch_id uuid)",
      );
      try {
        await expect(
          runInventoryCountMigration(client, { apply: true }),
        ).rejects.toThrow(/sin historial|parcial|deriva/i);
      } finally {
        await client.query("drop table inventory_count_branch_settings");
      }
    });

    it("rejects drift of a preceding table before executing the migration", async () => {
      await client.query("alter table items add column unreviewed_change text");
      try {
        await expect(
          runInventoryCountMigration(client, { apply: true }),
        ).rejects.toThrow(/esquema previo|deriva/i);
      } finally {
        await client.query("alter table items drop column unreviewed_change");
      }
      expect(
        (
          await client.query(
            "select to_regclass('inventory_count_sessions') as name",
          )
        ).rows[0].name,
      ).toBeNull();
    });

    it("rolls back a same-row-count data change caused during DDL", async () => {
      const before = await rows("items");
      // This hostile fixture changes a name, not a count. The migrator's content
      // verification must catch it even though the 0038 file has no stock DML.
      await client.query(`create function test_count_ddl_side_effect() returns event_trigger language plpgsql as $$
      begin if exists(select 1 from pg_event_trigger_ddl_commands() where object_identity='public.inventory_count_sessions') then
        update items set name='Unexpected DDL side effect'; end if; end $$`);
      await client.query(
        "create event trigger test_count_ddl_side_effect on ddl_command_end when tag in ('CREATE TABLE') execute function test_count_ddl_side_effect()",
      );
      try {
        await expect(
          runInventoryCountMigration(client, { apply: true }),
        ).rejects.toThrow(/contenido/i);
      } finally {
        await client.query("drop event trigger test_count_ddl_side_effect");
        await client.query("drop function test_count_ddl_side_effect()");
      }
      expect(await rows("items")).toEqual(before);
      expect(
        (
          await client.query(
            "select to_regclass('inventory_count_sessions') as name",
          )
        ).rows[0].name,
      ).toBeNull();
    });

    it("applies only 0038 atomically, preserves actual content, and repeats safely", async () => {
      const before = await rows("lot_location_balances"),
        items = await rows("items"),
        baseline = await rows("stock_transition_baselines");
      const sequence = (
        await client.query(
          "select last_value,is_called from stock_movements_sequence_seq",
        )
      ).rows;
      const report = await cli(true);
      expect(report).toMatchObject({
        mode: "apply",
        migration: "0038_inventory_counts",
        pending: false,
        applied: true,
        historyVerified: true,
        contentPreserved: true,
      });
      expect(await rows("lot_location_balances")).toEqual(before);
      expect(await rows("items")).toEqual(items);
      expect(await rows("stock_transition_baselines")).toEqual(baseline);
      expect(
        (
          await client.query(
            "select last_value,is_called from stock_movements_sequence_seq",
          )
        ).rows,
      ).toEqual(sequence);
      expect(
        (
          await client.query(
            "select count(*)::int as n from inventory_count_branch_settings",
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await client.query(
            "select count(*)::int as n from drizzle.__drizzle_migrations",
          )
        ).rows[0].n,
      ).toBe(39);
      const history = await rows("drizzle.__drizzle_migrations");
      expect(await cli(true)).toMatchObject({ applied: false, pending: false });
      expect(await rows("drizzle.__drizzle_migrations")).toEqual(history);
    });

    it("detects applied column, index and immutability trigger drift", async () => {
      await client.query(
        "alter table inventory_count_entries add column unsafe_hint text",
      );
      try {
        await expect(runInventoryCountMigration(client)).rejects.toThrow(
          /esquema|deriva/i,
        );
      } finally {
        await client.query(
          "alter table inventory_count_entries drop column unsafe_hint",
        );
      }
      await client.query(
        "alter table inventory_count_sessions disable trigger count_session_guard",
      );
      try {
        await expect(runInventoryCountMigration(client)).rejects.toThrow(
          /esquema|deriva/i,
        );
      } finally {
        await client.query(
          "alter table inventory_count_sessions enable trigger count_session_guard",
        );
      }
      await client.query("drop index count_movement_scope_cutoff");
      try {
        await expect(runInventoryCountMigration(client)).rejects.toThrow(
          /esquema|deriva/i,
        );
      } finally {
        await client.query(
          "create index count_movement_scope_cutoff on stock_movements(branch_id,item_id,location_id,sequence)",
        );
      }
      await expect(runInventoryCountMigration(client)).resolves.toMatchObject({
        pending: false,
        applied: false,
      });
    });

    it.each(
      [
        {
          owner: "inventory_count_comparisons",
          constraint: "count_comparison_scope_fk",
          relation: "inventory_count_entries",
        },
        {
          owner: "inventory_count_entries",
          constraint: "inventory_count_entries_item_id_items_id_fk",
          relation: "items",
        },
      ].flatMap((scope) =>
        [
          { mode: "preflight", apply: false },
          { mode: "repeated apply", apply: true },
        ].map((mode) => ({ ...scope, ...mode })),
      ),
    )(
      "rejects disabled internal FK enforcement for $constraint on $relation ($mode)",
      async ({ apply, ...scope }) => {
        // The case also runs alone against the initial 0037 fixture. New FKs
        // install referenced-side triggers on both new and preceding tables.
        await cli(true);
        const history = await rows("drizzle.__drizzle_migrations"),
          stock = await rows("lot_location_balances");
        await withDisabledForeignKeyTrigger(scope, async () => {
          await expect(cli(apply)).rejects.toMatchObject({
            code: 1,
            stdout: "",
            stderr: expect.stringContaining('"error":"MIGRATION_SCHEMA_DRIFT"'),
          });
        });
        expect(await rows("drizzle.__drizzle_migrations")).toEqual(history);
        expect(await rows("lot_location_balances")).toEqual(stock);
        await expect(cli()).resolves.toMatchObject({
          schemaVerified: true,
          pending: false,
        });
      },
    );

    it("runs the CLI read-only and rejects arbitrary target flags without printing credentials", async () => {
      const env = {
        ...process.env,
        DATABASE_URL: process.env.KYBO_TEST_DATABASE_URL!,
      };
      const history = await rows("drizzle.__drizzle_migrations");
      const result = await exec(
        process.execPath,
        ["--import", "tsx", "scripts/apply-inventory-counts.ts"],
        { env },
      );
      expect(JSON.parse(result.stdout)).toMatchObject({
        mode: "preflight",
        pending: false,
      });
      expect(await rows("drizzle.__drizzle_migrations")).toEqual(history);
      const rejected = await exec(
        process.execPath,
        [
          "--import",
          "tsx",
          "scripts/apply-inventory-counts.ts",
          "--target=0039",
        ],
        { env },
      ).catch(
        (error: { code: number; stdout: string; stderr: string }) => error,
      );
      expect(rejected).toMatchObject({ code: 1 });
      expect(rejected.stderr).not.toContain(
        process.env.KYBO_TEST_DATABASE_URL!,
      );
      expect(rejected.stderr).toMatch(/argumento/i);
      expect(
        (
          await client.query(
            "select quantity::text from lot_location_balances where lot_id=$1",
            [fixture.lotId],
          )
        ).rows[0].quantity,
      ).toBe("12.000000");
    });

    it("runs the private readiness CLI with the actual server-only boundary and live authorization", async () => {
      for (const role of ["admin", "manager"])
        await client.query(
          `insert into "user"(id,name,email) values($1,$1,$2)`,
          [`readiness-cli-${role}`, `${role}@readiness-cli.test.local`],
        );
      await client.query(
        "insert into operational_users(user_id,role) values('readiness-cli-admin','admin'),('readiness-cli-manager','manager')",
      );
      await client.query(
        "insert into branch_memberships(branch_id,user_id,role) values($1,'readiness-cli-manager','manager')",
        [fixture.mapping.initialBranch.id],
      );
      const env = {
        ...process.env,
        DATABASE_URL: process.env.KYBO_TEST_DATABASE_URL!,
      };
      const args = [
        "--conditions=react-server",
        "--import",
        "tsx",
        "scripts/inventory-count-readiness.ts",
        "--branch",
        fixture.mapping.initialBranch.id,
        "--admin",
      ];
      const before = await rows("items"),
        stock = await rows("lot_location_balances"),
        history = await rows("drizzle.__drizzle_migrations");
      const result = await exec(
        process.execPath,
        [...args, "readiness-cli-admin"],
        { env },
      );
      expect(JSON.parse(result.stdout)).toMatchObject({
        mode: "disabled",
        status: "provisional",
        structurallySafe: true,
        sales: { totalLines: 0 },
        roles: { personalAdministrators: 1, personalBranchManagers: 1 },
      });
      const rejected = await exec(
        process.execPath,
        [...args, "readiness-cli-manager"],
        { env },
      ).catch(
        (error: { code: number; stdout: string; stderr: string }) => error,
      );
      expect(rejected).toMatchObject({ code: 1, stdout: "" });
      expect(JSON.parse(rejected.stderr)).toMatchObject({ error: "FORBIDDEN" });
      expect(rejected.stderr).not.toMatch(
        /catalog|diagnostics|expectedQuantity|unitCost|postgres(?:ql)?:\/\//,
      );
      expect(await rows("items")).toEqual(before);
      expect(await rows("lot_location_balances")).toEqual(stock);
      expect(await rows("drizzle.__drizzle_migrations")).toEqual(history);
      expect(
        (
          await client.query(
            "select count(*)::int as n from inventory_count_comparisons",
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await client.query(
            "select count(*)::int as n from inventory_count_branch_settings",
          )
        ).rows[0].n,
      ).toBe(0);
    });

    it("preserves an enabled policy and a real submitted count when the migration is repeated", async () => {
      // Also runnable alone against the shared fixture, which starts at0037.
      await cli(true);
      const actorId = "migration-repeat-admin";
      await client.query(
        `insert into "user"(id,name,email) values($1,'Administrador ficticio',$2)`,
        [actorId, `${actorId}@test.invalid`],
      );
      await client.query(
        "insert into operational_users(user_id,role) values($1,'admin')",
        [actorId],
      );
      const db = drizzle({ client: pool, schema });
      const actor = {
        id: actorId,
        role: "admin" as const,
        branchId: fixture.mapping.initialBranch.id,
      };
      await saveCountSettings(db, actor, {
        requestId: randomUUID(),
        expectedSettingsRevision: 0,
        mode: "monitor",
        timeZone: "UTC",
        effectiveFrom: "2026-01-01",
        openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
        openingTime: "08:00",
        deadlineTime: "10:00",
        dayBoundary: "04:00",
        locationIds: [fixture.mapping.initialLocation.id],
        reason: "Política ficticia para verificar la repetición",
      });
      const opened = await ensureOpeningSession(db, actor, {
        requestId: randomUUID(),
        expectedSettingsRevision: 1,
      });
      let capture = await getCountCapture(db, actor, opened.result.sessionId);
      for (const original of capture.entries) {
        const entry = capture.entries.find(
          (row) => row.entryId === original.entryId,
        )!;
        const started = await startCountMeasurement(db, actor, {
          requestId: randomUUID(),
          sessionId: capture.sessionId,
          entryId: entry.entryId,
          expectedRevision: entry.revision,
          expectedSessionRevision: capture.revision,
        });
        const saved = await saveCountDraft(db, actor, {
          requestId: randomUUID(),
          sessionId: capture.sessionId,
          entryId: entry.entryId,
          expectedRevision: started.result.revision,
          expectedSessionRevision: started.result.sessionRevision,
          stockToken: started.result.stockToken,
          input: entry.itemId === fixture.itemId ? "12" : "0",
          inputUnit: entry.baseUnit,
          conversionRevision: 1,
          note: "Medición ficticia para verificar preservación",
        });
        expect(saved.result.status).toBe("saved");
        capture = saved.result.capture;
      }
      capture = (
        await saveCountDeclaration(db, actor, {
          requestId: randomUUID(),
          sessionId: capture.sessionId,
          expectedRevision: capture.revision,
          pendingMovements: false,
          pendingMovementsNote: "",
        })
      ).result;
      await expect(
        submitCountSession(db, actor, {
          requestId: randomUUID(),
          sessionId: capture.sessionId,
          expectedRevision: capture.revision,
          expectedManifestRevision: capture.manifestRevision,
        }),
      ).resolves.toMatchObject({
        result: { status: "submitted", coverage: { complete: true } },
      });
      const tables = [
        "inventory_count_branch_settings",
        "inventory_count_settings_versions",
        "inventory_count_sessions",
        "inventory_count_manifests",
        "inventory_count_entries",
        "inventory_count_snapshots",
        "inventory_count_observations",
        "inventory_count_review_events",
        "stock_operations",
        "stock_movements",
        "lot_location_balances",
      ];
      const before: Record<string, unknown[]> = {};
      // This is one dedicated client, so retain its serial query contract.
      for (const table of tables) before[table] = await rows(table);
      expect(before.inventory_count_observations).toHaveLength(
        capture.entries.length,
      );
      expect(await cli(true)).toMatchObject({
        applied: false,
        pending: false,
        contentPreserved: true,
        installationCreatesEnabledSettings: false,
      });
      for (const table of tables)
        expect(await rows(table)).toEqual(before[table]);
      expect(
        (await client.query("select mode from inventory_count_branch_settings"))
          .rows,
      ).toEqual([{ mode: "monitor" }]);
    });
  },
);

it("accepts PostgreSQL 18 NOT NULL metadata while retaining the same semantic schema and row content", async () => {
  requireMigrationTestPermission();
  const database = new PGlite();
  // Adapter only for the real engine's query/exec protocol. No query responses
  // are mocked; all history, DDL, cursors and content checks run in PostgreSQL.
  const client = {
    query: async (text: string, values?: unknown[]) =>
      values?.length
        ? database.query(text, values)
        : ((await database.exec(text)).at(-1) ?? { rows: [] }),
  } as unknown as PoolClient;
  try {
    const { fixture } = await migrationFixture(client);
    const before = (
      await database.query("select * from stock_transition_baselines")
    ).rows;
    const pending = await runInventoryCountMigration(client);
    expect(pending).toMatchObject({
      serverVersion: "180003",
      pending: true,
      contentPreserved: true,
    });
    await expect(
      runInventoryCountMigration(client, { apply: true }),
    ).resolves.toMatchObject({
      pending: false,
      applied: true,
      schemaVerified: true,
    });
    await expect(runInventoryCountMigration(client)).resolves.toMatchObject({
      pending: false,
      applied: false,
    });
    expect(
      (await database.query("select * from stock_transition_baselines")).rows,
    ).toEqual(before);
    expect(
      (
        await database.query<{ quantity: string }>(
          "select quantity::text from lot_location_balances where lot_id=$1",
          [fixture.lotId],
        )
      ).rows[0].quantity,
    ).toBe("12.000000");
  } finally {
    await database.close();
  }
}, 60000);
