# Task 8 foundation report — readiness and specific migration

## Status and recovery boundary

**Foundation implemented and verified; ready for independent review.** Task 8 as a whole remains incomplete: the final branch review, integrated twelve-criterion acceptance, build/browser checks, authorized deployment, first supervised physical count and real monitor pilot are separate remaining work. No production database was queried or changed by this task, no branch was activated and no real pilot is claimed.

This recovery continued the original implementer's uncommitted files after a runtime reset. The original work reported successful native PostgreSQL 16.2/18.7 and PGlite 18.3 migration rehearsals, plus readiness/branch/scope checks. Its complete initial RED logs and final report were not persisted. Those reported runs are provenance, not invented fresh evidence. The concrete commands and outputs below were executed and observed during recovery.

The local source at recovery began at `cfddcd7f94c057bbc92651fcfc72a440e4e35397`. During this task, Task 2 committed `0525e49` with the approved correction to the new, undeployed 0038 session guard. Task 8 owns only its eight implementation/test/doc paths and this report; no Task 2/Task 4 paths are staged here. The final commit hash is supplied in the handoff.

## Implemented behavior

### Private read-only readiness

`getInventoryCountReadiness(db, actor)` is a server-only administrative service. It resolves current authority with the existing branch/context guard inside `REPEATABLE READ READ ONLY`, then requires a personal global administrator. The new optional `requireOperationalContext(..., {lockBranch:false})` suppresses the branch row lock only for this consistent read-only snapshot. All existing callers keep the default lock-and-refresh behavior. Authorization SQL is not duplicated.

The report includes all applicable catalogue pages, configured and physically occupied locations, stock tracking, presentation factors/revisions, products and combo options, recipe/modifier components, prepared outputs, persisted historical sale composition, fulfillment/reservation/cancellation/production pending states, unknown catalogue and historical valuation cost, available personal roles and initial-baseline coverage. It neither truncates at 100 rows nor treats a current recipe's existence as proof of historical or physical coverage.

`blocker` diagnostics distinguish an unsafe sequence/cutoff protocol from `warning` configuration/evidence gaps and `manual_review` checks requiring physical or operational verification. `structurallySafe:true` never certifies a pilot: the report still has provisional status and explicitly retains physical recipe, presentation, prepared-flow, late-movement and external-writer reviews.

The service does not create settings, sessions, observations, tokens, comparisons, reconciliations or stock operations. It does not call the private comparison reader/builder, whose lazy publication would be a write. Stock and count-table content comparisons verify this boundary.

`scripts/inventory-count-readiness.ts` accepts only explicit `--branch` and `--admin` parameters, requires an explicit `DATABASE_URL`, never loads an env file or selects a fallback, and revalidates the specified personal account. It is an operator CLI, not an HTTP identity interface. Its actual invocation includes `--conditions=react-server --import tsx` to honor the server-only boundary. Failure output is sanitized; a rejected manager receives empty stdout and no report fields.

Enabled settings (`monitor` or `required`) now consult the independent `readCountCutoffProtocol` and reject unsafe configuration with `COUNT_CUTOFF_UNSAFE`. Disabling remains possible. This import avoids the snapshot/settings cycle. Catalogue gaps stay visible warnings rather than silently blocking the approved pilot or mutating stock.

### Fixed 0038 migration circuit

`scripts/apply-inventory-counts.ts` supports only the reviewed 0038 file at its exact journal position. It verifies the complete prior journal/hash/timestamp history, the reconciled earlier data-model transition, absence of partial target objects, and canonical structure of prior and new tables. It cannot choose an arbitrary target, skip earlier migrations, repair partial installations or create an invented live migration history.

Without `--apply`, the transaction is explicitly read-only. Applying uses one READ COMMITTED transaction, the existing migration advisory lock, a history-table lock, sorted SHARE locks over existing public tables, ten-second lock timeout, sixty-second statement/idle timeouts, fixed search path/timezone/date representation and row-security fail-closed reads. The script fingerprints all complete old rows through sorted, bounded cursor batches and verifies pre/post content, structure and prior sequence state. A DDL effect that changes a value while preserving row count is detected and rolled back.

Initial installation requires all fourteen new tables to remain empty, so settings stay disabled by default. A repeated valid application does not execute the SQL again, clear history or change an already-enabled policy. The recovery added a specific regression that creates a real submitted count through settings/opening/start/save/declaration/submit services, repeats the actual CLI and compares settings versions, manifests, entries, snapshots, immutable observations/events, operations, movements and physical balances byte-for-byte at their JSON representation.

Canonical structure includes relation attributes, columns/types/defaults, constraint validity/deferral/enforcement, indexes, trigger definitions and enabled flags, policies, trigger/function source and sequence configuration. Runtime OIDs, ownership, file identifiers, statistics and sequence counters do not contaminate schema fingerprints; previous sequence counters are checked separately for preservation. The only 16/18 normalization removes valid/enforced duplicate NOT NULL constraint rows already represented by `attnotnull`; invalid/unenforced variants remain drift and `conenforced` is explicit where available.

PostgreSQL 16 and 18 have actual native rehearsal evidence; 17 is only a candidate that must still match the exact semantic manifest and has no claimed native rehearsal. The target metadata reported by the controller is PostgreSQL 18. No compatibility check was performed by connecting to its real tables.

## Deliberate 0038 pin update after Task 2 review

Task 2's reviewed all-excluded-session fix also changed the new 0038 `kybo_count_session_guard`: a genuinely empty current manifest is rejected, while a nonempty manifest of explicit exclusions can submit. The separate completeness check for required observations is unchanged. This SQL was not deployed, and the controller explicitly authorized updating its fixed migration pins after that correction. No previous migration SQL, journal entry or installed history was normalized or repaired.

A temporary diagnostic read the canonical metadata SQL directly from the migration implementation and executed it unchanged on an empty native 18 fixture after the complete real migration history, including 0011. The observed values were:

| Pin | Observed value |
| --- | --- |
| New 0038 SHA-256 | `c410e73ef05d6f89f437d200d08504a67bbfdcf32e7afc5124ad2a59e8b0f5ee` |
| Target semantic schema | `a833b9ebabd07936ea2fb164daaba324b3ebdd51427f4b64eb6af991af6372b4` |
| Unchanged prior semantic schema | `9f5919283165a8d65cbece6451a5fcc08de7ec8d14d372b69f9a952739ecedb4` |

The following complete native 16 and 18 CLI runs both accepted those pins. The temporary probe is an ignored local verification artifact, not a production export or script option. Hashes remain byte-exact; the operational guide explains the verified LF checkout requirement instead of suggesting history repair.

## Fresh verification commands and observed results

All databases were synthetic, disposable and initially empty. The native supervisor starts the database and its clients in a single process namespace, clears `DATABASE_URL`, injects only the guarded `KYBO_TEST_DATABASE_URL`, and stops/deletes its own cluster afterward. The native fixture checks the `kybo_test_` database prefix and never falls back to a real database. Its synthetic journal is fixture-only and every prior SQL file actually executes, including 0011.

### Readiness and existing branch authorization

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-readiness.test.ts tests/branches.unit.test.ts
```

**15:29:12 UTC, exit 0: 2 files, 16 tests passed, 6.47s.** This is 12 readiness cases plus 4 existing branch cases. Checks include unchanged stock/count content; 271 catalogue rows; untracked/excluded/archived scopes; physical stock without a valuation row; current-role denial; revoked/disabled/shared/pending-activation/expired-password access; actual read-only context and unchanged default FOR SHARE behavior; unsafe sequence activation rejection with disabling allowed; current recipe versus missing historical evidence; out-of-scope consumption; pending physical fulfillment and production.

### Exact migration and readiness CLI — PostgreSQL 18.7

```sh
KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-migration.test.ts
```

**15:32:13 UTC, exit 0: 1 file, 11 tests passed, 13.72s.** Ten cases ran against native 18.7 and one executed the same migration function against real PGlite/PostgreSQL 18.3. The real CLI cases exercise default read-only preflight, changed/skipped history, partial target objects, prior/installed schema drift, same-row-count content rollback, atomic application, repeat, rejected target flags, actual server-only readiness invocation and manager denial, and repeated migration preserving a submitted count and enabled policy.

### Same new manifest — PostgreSQL 16.2

```sh
python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-migration.test.ts
```

**15:32:12 UTC, exit 0: 1 file, 11 tests passed, 13.62s.** Native16.2 plus the same real PGlite 18.3 case accepted the new SQL/semantic pins and preserved content.

The two complete runs exposed a node-postgres deprecation warning in the newly added test: it queued parallel reads on one dedicated client. This was a test orchestration issue, not a failing assertion. The fixture now reads those tables sequentially and makes that case independently runnable by ensuring 0038 through its real CLI first. No production code changed for this warning.

The exact affected case was then verified independently on both runtimes:

```sh
KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-migration.test.ts -t 'preserves an enabled policy'
python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-migration.test.ts -t 'preserves an enabled policy'
```

**15:33:11 UTC: native 18 exit 0, 1 passed/10 skipped, 4.57s; native 16 exit 0, 1 passed/10 skipped, 5.07s. No warnings.** The unchanged ten cases were not rerun merely to confirm a serial test-read adjustment.

### Typecheck, lint and formatting

```sh
node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false --project /tmp/kybo-count-task8-tsconfig.json
```

**Exit0, no diagnostics**, including the final submitted-evidence test adjustment. The temporary config extends the repo config and includes the seven owned TypeScript source/test files; it does not weaken strictness or mutate the repository configuration. A whole-branch typecheck/build remains the controller's later integration gate.

```sh
node node_modules/eslint/bin/eslint.js src/modules/branches/context.ts src/modules/inventory-counts/settings.ts src/modules/inventory-counts/readiness.ts scripts/inventory-count-readiness.ts scripts/apply-inventory-counts.ts tests/inventory-count-readiness.test.ts tests/inventory-count-migration.test.ts
```

**Exit0, 0 errors.** The three preexisting settings warnings are unchanged: unused `isNull`, `_locations`, `_exclusions`. The final two changed files were checked again independently with `eslint` and no diagnostics; no unrelated cleanup was added to this task.

```sh
node node_modules/prettier/bin/prettier.cjs --check src/modules/branches/context.ts src/modules/inventory-counts/settings.ts src/modules/inventory-counts/readiness.ts scripts/inventory-count-readiness.ts scripts/apply-inventory-counts.ts tests/inventory-count-readiness.test.ts tests/inventory-count-migration.test.ts docs/operations/daily-inventory-control.md
```

**Exit0: All matched files use Prettier code style.** Scoped whitespace checks also passed.

## TDD provenance

The original implementer reported a PostgreSQL 18 RED caused by `MIGRATION_SERVER_VERSION`, followed by native 16/PGlite 18 semantic comparison, the narrow NOT NULL normalization and native 18 CLI GREEN. The complete initial RED command/output was not recoverable as a report file after the reset, so this recovery does not claim to have freshly observed that cycle or reconstruct missing logs. Current test assertions and all fresh results above were read and executed directly. The added preservation case validates an existing explicit migration requirement and passed against the recovered implementation; no artificial production-code regression was introduced to manufacture RED evidence.

## Owned files and self-review

- `src/modules/branches/context.ts`: optional read-only branch-lock suppression, default behavior unchanged.
- `src/modules/inventory-counts/settings.ts`: enabled-mode cutoff-protocol activation guard.
- `src/modules/inventory-counts/readiness.ts`: private read-only report and exact exported DTO.
- `scripts/inventory-count-readiness.ts`: strict private diagnostic CLI.
- `scripts/apply-inventory-counts.ts`: fixed, fail-closed 0038 verification/application circuit.
- `tests/inventory-count-readiness.test.ts`: focused report/access/read-only/activation regressions.
- `tests/inventory-count-migration.test.ts`: actual native CLI, semantic/content drift and PGlite compatibility cases.
- `docs/operations/daily-inventory-control.md`: concrete preparation, installation, writer audit and supervised rollout guide, with the acceptance matrix explicitly pending.

Read every owned implementation/test file and the final edits. Confirmed no generic migrator reactivation; no prior SQL/history edits; no hidden env fallback; no raw credential/database error printing; no report-driven inventory mutation; no duplicate authorization SQL; no current recipe substituted for historical sale components; and no claims that metadata proves external-writer discipline. The only self-review gap found was repeat verification with already-populated count tables; the new real-service/CLI case closes it. Its client-query deprecation was also removed and the affected case verified on both runtimes.

Remaining boundaries are explicit: independent foundation review; actual HTTP/RSC/browser privacy; Tasks 4–7 integration and twelve acceptance criteria; final deployed-commit writer audit; authorized migration/deployment; actual owner configuration; initial supervised physical baseline; and monitor intervals before required mode. None is marked complete by this foundation report.

## Fix round 1 — I1: internal foreign-key enforcement omitted

The independent review of foundation commit `88502b4` found one Important issue: the fingerprint excluded every `pg_trigger` row with `tgisinternal=true`. A disabled internal FK trigger could therefore coexist with `convalidated=true` and `conenforced=true`, yet both preflight and repeated application returned `schemaVerified:true`. The same omission affected the preceding-schema fingerprint. The finding was reproduced before the production fix and is addressed here; independent re-review is still required.

Only `scripts/apply-inventory-counts.ts`, `tests/inventory-count-migration.test.ts`, the relevant operational-guide paragraph and this appended report changed in this round. No settings, readiness, branch/context, Task 4/Task 7, dependency, migration SQL, journal or shared fixture file was changed. The reviewed 0038 source hash remains exactly `c410e73ef05d6f89f437d200d08504a67bbfdcf32e7afc5124ad2a59e8b0f5ee`.

### Corrected fingerprint and ownership boundary

The canonical shape now includes internal enforcement triggers. Its stable attributes cover the declaring constraint/table, trigger host/reference relations and supporting index, trigger function identity/signature, event/type bitmap, enabled state, independent deferral flags, arguments, column names, condition, transition-table names and whether the trigger is a partition clone. Generated `RI_ConstraintTrigger_*` names and runtime OIDs do not enter the shape. Entries are sorted by their complete canonical JSON under `C` collation, preserving duplicate entries rather than deduplicating enforcement.

A constraint's declaring table determines the manifest to which its internal triggers belong. This includes both referencing and referenced sides even when the referenced-side trigger resides on an older table. Thus installing a new FK does not produce a false change to the prior schema, and disabling a new FK's trigger on `items` is correctly reported as target-schema drift. Internal triggers without a linked constraint are included under their host table. Existing user-trigger checks, strict schema matching and the narrow PostgreSQL 16/18 NOT NULL normalization remain unchanged.

The metadata choice was checked against the primary PostgreSQL 18 catalog documentation for [pg_trigger](https://www.postgresql.org/docs/18/catalog-pg-trigger.html) and [pg_constraint](https://www.postgresql.org/docs/18/catalog-pg-constraint.html). This is catalog verification, not proof of external-writer discipline or runtime permissions.

### Fresh semantic pins from actual native catalogs

The ignored local probe reads and executes the exact canonical metadata SQL from the implementation. It applies the complete actual preceding SQL history to an initially empty disposable database, captures the prior manifest, executes the unchanged 0038 SQL, and captures both manifests afterward. It rejects any difference between the prior-before and prior-after values. No synthetic production history or exported bypass was introduced.

```sh
KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node --import tsx .superpowers/sdd/2026-12-14-daily-inventory-control/task8-fingerprint-probe.ts
python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node --import tsx .superpowers/sdd/2026-12-14-daily-inventory-control/task8-fingerprint-probe.ts
```

**Both commands exited 0.** Native server versions `180007` and `160002` returned identical values:

| Pin | Fresh native 18.7 and 16.2 value |
| --- | --- |
| Unchanged 0038 SQL SHA-256 | `c410e73ef05d6f89f437d200d08504a67bbfdcf32e7afc5124ad2a59e8b0f5ee` |
| Prior semantic schema, before and after 0038 | `335a096ba92808c354b614662fa83d11c09167765eb029e06aedb91cf5a13e81` |
| Target semantic schema | `c7c4df7fa248c3b8d9b1973fa5245aa3131cf384bd16683ddee7b24ae16813c5` |

Only the two semantic manifest pins changed. Their change reflects the newly included enforcement metadata; it does not normalize a different schema or alter any historical SQL hash.

### Observed RED and GREEN regression

Six focused cases run the actual migration CLI. Each disables one internal FK trigger while verifying the constraint still advertises validation/enforcement, expects the relevant drift error with empty stdout, restores the trigger in `finally`, and confirms the valid preflight succeeds again. The preceding FK is `branch_memberships_user_id_user_id_fk`; the installed-target cases cover the reviewer's `count_comparison_scope_fk` trigger on `inventory_count_entries` and the new count-entry item FK's referenced-side trigger on the older `items` table. Both preflight and applying/repeated-applying modes are covered.

The same command was observed before and after the production change:

```sh
KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-migration.test.ts -t 'disabled internal FK'
```

**RED — 16:00:39 UTC, exit 1: 1 file failed; 6 tests failed, 11 skipped; 6.10s.** Each case failed because the CLI resolved with `schemaVerified:true` instead of rejecting. There were no fixture/import/query errors. In the preceding apply case, the unsafe fixture was even accepted for installation, demonstrating the gate failure on an isolated disposable database.

**GREEN — 16:04:23 UTC, exit 0: 1 file passed; 6 tests passed, 11 skipped; 8.77s.** The preceding-schema cases now return `MIGRATION_PRIOR_SCHEMA_DRIFT`; the target cases, including the trigger hosted on `items`, return `MIGRATION_SCHEMA_DRIFT`. History remains unchanged after rejection, and target cases also retain identical physical balances. The SQL is not rerun or repaired to hide drift.

### Complete relevant rehearsal after the fix

```sh
KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-migration.test.ts
python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-migration.test.ts
```

**Native 18.7 — 16:05:03 UTC, exit 0: 1 file, 17 tests passed, 24.95s.**

**Native 16.2 — 16:05:02 UTC, exit 0: 1 file, 17 tests passed, 24.47s.**

Each run contains sixteen native cases and the real PGlite/PostgreSQL 18.3 migration case. All prior history, partial-object, content-rollback, atomicity, repeat, sequence, CLI, private readiness CLI and submitted-evidence/policy preservation cases still pass. No test was skipped in these complete runs and no warning appeared. Separate readiness/branch suites were not repeated because this correction does not change those services.

### Static validation and self-review

```sh
node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false --project /tmp/kybo-count-task8-fix1-tsconfig.json
node node_modules/eslint/bin/eslint.js scripts/apply-inventory-counts.ts tests/inventory-count-migration.test.ts
node node_modules/prettier/bin/prettier.cjs --check scripts/apply-inventory-counts.ts tests/inventory-count-migration.test.ts docs/operations/daily-inventory-control.md
git diff --check -- scripts/apply-inventory-counts.ts tests/inventory-count-migration.test.ts docs/operations/daily-inventory-control.md
sha256sum drizzle/0038_inventory_counts.sql
```

All commands exited **0**: no TypeScript diagnostics, no lint errors or warnings, all matched files formatted, no whitespace errors, and the unchanged SQL hash shown above. The temporary TypeScript config extends the existing repository configuration without weakening strictness and includes only the two changed TypeScript files and their normal dependencies. This scoped check does not claim whole-branch acceptance.

Self-review covered the entire scoped diff, canonical ordering, stable identifiers, enabled/deferral state, prior/target ownership partition and its exact error codes, restoration in fixture cleanup, the fresh cross-version pins and the unchanged source hash. The full real-CLI tests retain the enabled policy and existing submitted observations; no read-only mode, unknown-cost behavior, history checks or migration permissions changed. This round resolves I1 at implementation level and is ready for independent re-review. Whole-branch acceptance and the authorized real pilot remain pending.
