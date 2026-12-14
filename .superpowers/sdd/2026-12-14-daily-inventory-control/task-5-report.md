# Task 5 — private HTTP API and controlled inventory adjustments

Implementation verified. The Task 4 independent dependency-review gate remains pending with the controller. Task 7 explicitly released `operations/command.ts` after commit `f357535dea928d6a8f83f844efb3aa97518d98c2`; its cash-open ordering is preserved. No production database, activation, stock correction, deployment, dependency update, generic migrator, remote write or external message was used.

## Delivered behavior

The actual Next route handlers now expose all approved capture and administrative actions. They resolve the authenticated operational actor/branch, repeat the current count access guard before dispatch, reject unsupported/duplicate query parameters, use path identifiers from awaited Next route context, and reject any body attempting to supply those identifiers. The strict existing domain schemas reject other unknown or forged fields. No caller-supplied actor, branch, snapshot quantity, expected quantity, cutoff or timestamp is trusted.

The adapter reuses `requestInput`, `privateJson` and `errorResponse`. All responses, including errors, are `Cache-Control: private, no-store` with `nosniff`; routes are dynamic Node handlers. Mutations require the configured Origin and JSON content type. Capture bodies are bounded at20,000 bytes; settings, review/recount/timing, reconciliation and correction bodies at128KiB. Domain array bounds remain unchanged; no100-row restriction was introduced. A real130-item configuration exceeding20KB succeeds through the settings route.

Capture query/command results stay in the existing neutral domain DTOs. In particular, `recount_required` is returned in the **same command envelope with HTTP409 after the domain transaction commits**. A real changed-stock test verifies stored attempted text, null current snapshot, the neutral persisted operation result and identical replay. The HTTP layer does not throw an exception that would undo invalidation. Manager correction returns exactly `{result:{sessionId,status:"requested"},operationId,replayed}`.

Administrative GETs and commands repeat personal administrator authorization independently of page/menu visibility. The real-domain HTTP matrix covers administrator, personal manager, staff, a persisted enabled store account even when presented as personal, and anonymous access. Cross-branch IDs/filters, guessed private URLs and stale administrative identities cannot receive private results.

## Definitive HTTP contracts

The early published [transport contract](task-5-http-contract.md) was supplied to Task6 and remains authoritative alongside source types. Base: `/api/inventory/daily-controls`. GET returns its DTO directly; commands return `{result,operationId,replayed}`. Mutation `requestId` is a UUID. Omit route IDs from bodies even if they match the path.

| Method / relative route | Input | Result / authority |
| --- | --- | --- |
| GET `/` | No query | Existing `CountCaptureIndex`: timeZone, schedule, settingsRevision, current, pendingRecounts, history. Personal manager/admin. |
| POST `/` | `{requestId,expectedSettingsRevision}` | `ensureOpeningSession` envelope. |
| GET `/[id]` | No query | Authorized `CountCaptureDTO`. |
| PATCH `/[id]` | `action:"declaration"` + declaration fields; `"revalidate"` + validation fields; `"refresh_scope"` + manifest refresh fields | Corresponding neutral domain envelope. |
| POST `/[id]/entries/[entryId]` | `action:"start"|"save"` + corresponding Task2 fields, excluding sessionId/entryId | Start token/revisions or neutral saved/recount result. |
| POST `/[id]/submit` | `{requestId,expectedRevision,expectedManifestRevision}` | Neutral submitted/recount result. |
| POST `/[id]/corrections` | `{requestId,entryIds,expectedRevision,reason}` | Own-declaration correction acknowledgement. |
| GET `/reviews` | Optional single dateFrom/dateTo/itemId/branchId; branch must equal current authorized branch | `CountReviewListDTO`, admin only. |
| GET `/[id]/review` | No query | Existing private `CountReviewDetailsDTO`, admin only. |
| POST `/[id]/review` | `action:"record"|"assign"|"amend"|"recount"|"timing"` + corresponding Task4 schema without sessionId | Private command envelope, admin only. |
| GET `/[id]/reconcile` | Required single observationId UUID | Current `CountReconciliationPreview`, admin only. |
| POST `/[id]/reconcile` | `reconcileCountObservation` fields without sessionId | Private reconciliation envelope, admin only. |
| GET / PATCH `/settings` | GET has no query; PATCH existing strict countSettingsSchema | Settings DTO / command envelope result `{branchId,revision,mode}`, admin only. Refresh GET for full policy. |
| GET `/overrides` | No query | Task7 `CountOpeningStatusDTO`, including pending/overdue even without a session, admin only. |
| POST `/overrides` | `{requestId,expectedSettingsRevision,openingDate,validUntil,reason}` | Task7 bounded override envelope, admin only. |
| GET `/capabilities` | No query | Only `{canAdjustCount:boolean,canAdjustOpening:boolean}`, personal manager/admin. |
| GET `/options` | No query | Minimal complete private choices and historical names, admin only. |

`CountOptionsDTO` is exported from `options.ts`:

```ts
{
  branchId: string;
  items: {id:string;code:string;name:string;baseUnit:string;archived:boolean}[];
  locations: {id:string;name:string;archived:boolean}[];
  assignees: {id:string;name:string}[];
  actors: {id:string;name:string}[];
}
```

Item choices include the entire active catalog and archived items with branch stock presence; locations include active branch locations and archived locations retaining stock. There is no quantity/cost in this DTO. Eligible assignees are current personal branch managers plus the requesting administrator self. Each candidate is checked through existing `requireOperationalContext` (including invitations, temporary-password and store-account rules), without duplicating account-authorization SQL. Assignment itself still obtains the complete ordered identity locks and rechecks authorization. Historical actors are separately selected from count sessions, rows, observations and review/assignment events in this branch; an inactive author retains their display name but cannot become an eligible assignee. Names never include emails, passwords or user-administration DTOs. Task4 review DTO/domain semantics were not modified.

## Legacy adjustment authorization and lock ordering

The narrow cycle-free `legacy-adjustments.ts` helper uses Task7's `lockOpeningAuthority`, `countPolicyAvailable`, `lockCountSettings` and `readCountSettings`. Current personal managers cannot execute or replay legacy `adjust` kind `count`/`opening` in monitor/required mode. Administrators retain those operations. Receipts, waste, blocking, production and internal use retain their existing circuits. Entirely absent count extension preserves old operational behavior; a partial installation produces neutral `COUNT_UNAVAILABLE`503 instead of silently disabling enforcement.

The command runner recognizes only those two adjustment kinds. Its final order is:

1. Retain current account/membership authority before the first operational branch context.
2. Perform an early current-policy authorization read **without retaining policy's advisory lock**.
3. Claim or wait for the idempotency key.
4. For **both** a new claim and a replay, acquire the branch policy lock and reauthorize before returning persisted results or invoking the stock callback.
5. Existing document/stock work runs afterward; the policy lock remains held until commit.

The initial implementation retained policy before the key claim. Self-review identified a possible inversion with a settings command that claims its key before taking policy in its callback. A deterministic native PostgreSQL test then reproduced the exact `40P01` deadlock. The controller approved the narrow correction above, matching Task7's existing key→policy→cash ordering. The corrected native test returns `IDEMPOTENCY_CONFLICT` without mutating stock. Native tests also enable policy while a command waits for a key; whether the other key owner commits or rolls back (making the waiting command a new claimant), the final guard returns403 before any replay/callback. Real role/account locks prevent a role revocation overtaking an admitted request; after that revocation commits, subsequent replay is forbidden even when the caller still claims an old administrator role.

`InventoryManager` requests only the two capability booleans. Its free count/manual-opening buttons and action entry mirror them, defaulting closed while unavailable; waste and block buttons remain available under their existing controls. Its independent stock request still succeeds if the capability endpoint is unavailable. Server enforcement is authoritative. The approved existing operational stock visibility remains unchanged; this feature does not promise that managers cannot infer stock from existing inventory/movement views.

## Verification evidence

### Meaningful RED / GREEN

- **16:07:56 RED:** `DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-access.integration.test.ts` —4/4 failed, exit1. Real manager count/opening adjustments unexpectedly resolved under enabled policy; replay resolved after activation; a stale admin claim resolved for a live manager. These were business assertion failures, not fixture/import failures.
- HTTP test first attempt **16:10:45** had a missing closing brace in the new test helper; corrected that test syntax before implementation. **16:10:51 RED:** same environment plus `... run tests/inventory-count.http.test.ts` failed because the new route module was absent. No domain behavior was mocked.
- **16:13:14 GREEN:** original4 access regressions passed, exit0,6.39s. **16:14:06 GREEN:** initial actual-handler HTTP suite16/16, exit0,9.47s. **16:16:50 GREEN:** full positive-action HTTP coverage20/20, exit0,9.51s.
- **16:18:27 GREEN:** extended PGlite access8 passed/2 then-native-only skipped, exit0,8.24s. **16:18:37 GREEN:** initial native key-wait2/2, exit0,5.36s; this earlier native suite was expanded during self-review rather than treated as sufficient.
- **16:21:42 native RED:** `KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-access.integration.test.ts -t 'conflicting settings key'` —1 failed/10 skipped, exit1,7.88s. Expected `IDEMPOTENCY_CONFLICT`; actual Drizzle error's native cause was `40P01` with operation-key/policy advisory lock cycle.
- **16:23:02 native RED:** same native runner with `-t 'policy across'` —2 failed/10 skipped, exit1,16.87s. Existing pre-key policy retention prevented policy committing during the key wait for both commit/rollback paths.
- **16:23:39 final native GREEN:** command below —4 passed/8 unrelated PGlite cases skipped, exit0,7.14s.

```sh
KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-access.integration.test.ts -t PostgreSQL
```

All native server/client processes ran together in one supervisor invocation, against an initially empty disposable `kybo_test_` database. Tests observe actual backend `pg_stat_activity` lock waits, use explicit barriers, and always release/close clients. No in-memory timer race substitutes for PostgreSQL concurrency.

### Final focused regression

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count.http.test.ts tests/inventory-count-access.integration.test.ts tests/inventory-count-capture.integration.test.ts tests/inventory-count-sales.integration.test.ts tests/inventory-http.test.ts tests/stock-tracking.integration.test.ts tests/inventory-count-opening.integration.test.ts
```

**Observed final output:**7 files passed;99 tests passed,4 native-only cases skipped (103 total); exit0; start16:24:08; duration58.80s. This run includes the final key→policy hook and a persisted actual store-account fixture. An earlier focused run at16:19:35 also passed99/99 with the then2 native skips, before the lock-order improvement.

HTTP tests use actual Request/NextResponse handlers and real disposable DB/domain services. Only the authenticated session/DB provider boundary and local `server-only` import are substituted. They cover all approved actions, strict forged input/query handling, origin/JSON/size limits, cross-branch URLs, current role revocation, neutral correction/recount and persisted replay, >100 choices/settings, historical inactive names, missing schema503 and continued ordinary stock reading. They do not claim to prove signed-cookie browser login or RSC serialization; Task6/controller owns that real Next/browser gate.

### Types, lint and format

```sh
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false --project .superpowers/sdd/2026-12-14-daily-inventory-control/tsconfig.task-5.json
node node_modules/eslint/bin/eslint.js src/modules/inventory-counts/http.ts src/modules/inventory-counts/legacy-adjustments.ts src/modules/inventory-counts/options.ts src/app/api/inventory/daily-controls src/modules/operations/command.ts src/components/inventory/inventory-manager.tsx tests/inventory-count.http.test.ts tests/inventory-count-access.integration.test.ts
```

Both completed with exit0 and no diagnostics after the final behavioral changes. The focused config extends root tsconfig, disables incremental, includes these owned paths plus next-env.d.ts, and checks their normal transitive imports. A whole shared-tree TypeScript check earlier in the task also passed; no claim is made that unrelated code stayed unchanged afterward. Final owned-file Prettier check reported `All matched files use Prettier code style!`, exit0; owned diff check was clean. The final test-only formatting correction does not alter behavior.

The controller requested focused regression gates; no unrelated whole-application test suite or production build was run by this task, and no success claim is made for them. No dependency/install command was used.

## Owned deliverables and remaining gates

- Added `inventory-counts/http.ts`, `legacy-adjustments.ts`, `options.ts` and all twelve route files beneath `/api/inventory/daily-controls`.
- Modified only the released controlled-adjustment hooks in `operations/command.ts` and capability visibility in `components/inventory/inventory-manager.tsx`.
- Added `tests/inventory-count.http.test.ts` and `tests/inventory-count-access.integration.test.ts`.
- Published this report and the early HTTP contract. The local focused tsconfig is a reproducible verification helper, not an application change.
- No schema, migration, domain comparison/reconciliation semantics, free adjustment business logic, dependencies or unrelated source was changed.
- Task4 dependency review, Task5 independent review and final Task6 browser/build integration remain with the controller. The feature remains unactivated; none of these passing tests substitutes for the separately approved production pilot.
