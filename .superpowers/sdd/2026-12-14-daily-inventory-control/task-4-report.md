# Task 4 — review and reconciliation

Implementation complete for independent review. Task 2 dependency commit `0525e49` and Task 3 dependency commit `724c718` were independently approved before this completion. No production changes or activation were performed.

## Integration contracts

Every command takes `(db, actor, input)` and returns the existing `executeCommand` envelope `{result, operationId, replayed}`. `actor` is the server-authorized personal account; it is never accepted in the form. All quantities submitted by forms use the existing Spanish parser (comma decimal, point thousands); DTO quantities are six-decimal canonical strings.

Common command metadata: `requestId: UUID`, `sessionId: UUID`. Every private decision uses required `expectedReviewSequence: string` (canonical nonnegative bigint text). It is the current maximum review event sequence in the subject session and its linked physical baseline sessions, checked after the complete ordered locks. It is separate from the frontier sealed in a historical comparison. A manager correction changes this frontier even though it does not change session or observation revisions.

| Export | Additional input | Result |
| --- | --- | --- |
| `recordCountReview` | `observationId`, `expectedRevision` = observation version, `expectedReviewSequence`, `status: reviewed/resolved/unresolved/disputed`, `reason`, optional `evidence` | `sessionId, observationId, eventId, status, reviewSequence` |
| `requestCountCorrection` | `entryIds: UUID[]`, `expectedRevision` = session revision, `reason` | Exactly `{sessionId, status: "requested"}`. Managers only their own declarations. |
| `amendCountTranscription` | `observationId`, `expectedRevision` = observation version, `expectedReviewSequence`, `input`, `inputUnit`, `conversionRevision`, `remainderInput` (default `""`), `note` (default `""`), `reason`, required `evidence` | `sessionId, observationId` (new amendment), `revision` (new observation version), `status: "amended"`, `reviewSequence` |
| `createRecountSession` | `entryIds: UUID[]`, optional `additionalScopes: {itemId,locationId}[]`, `expectedRevision` = session revision, `expectedReviewSequence`, `assignedTo`, `reason`; nonempty union, no repeated pairs | Neutral existing `CountSessionSummary`, with the new recount session ID |
| `assignCountSession` | Existing assignment schema/session revision/target account/reason | Existing neutral summary; re-exported from scope |
| `classifyMovementTiming` | `expectedReviewSequence` = subject/direct-baseline token; optional `endpointReviewSequences: {sessionId,expectedReviewSequence}[]` required exactly for explicit endpoints outside that set; `movements: {movementId,expectedVersion}[]`, `reason`, required `evidence`; either `assignment: "covered_by_observation"` + `coveredObservationId`, or `assignment: "physical_interval"` + `intervalStartObservationId, intervalEndObservationId`. Optional `physicalClassification: "receipt"` only for documented positive accounting opening/count in a physical interval | `sessionId, status: "classified", attributionIds, reviewSequence` |
| `reconcileCountObservation` | `observationId`, `expectedRevision` = observation version, `expectedReviewSequence`, private `reason`, `lots` and optional `excess` below | `sessionId, observationId, reconciliationId, documentId, status: "reconciled", quantity` (signed), `reviewSequence` |

`getCountReconciliationPreview(db, actor, {sessionId, observationId})` is admin-only and returns:

```ts
{
  sessionId, entryId, observationId,
  expectedRevision, // latest observation version
  reviewSequence,   // fresh private decision frontier
  observedQuantity, bookQuantity, adjustmentNeeded, baseUnit,
  status: "ready" | "stale" | "already_reconciled" | "no_adjustment" | "disputed" | "untracked",
  canReconcile: boolean,
  lots: [{lotId, revision, lotRevision, quantity, reserved,
          receivedOn, expiresOn, lotCode, blocked}]
}
```

Reconciliation lot input is explicit: `lots: [{lotId, revision, lotRevision, countedQuantity, origin?}]`. Include every current lot with quantity/reservations; a positive correction to an existing identified lot requires `origin`. A new excess lot uses `excess: {quantity, receivedOn, expiresOn: string|null, lotCode: string|null, origin, unitCost?}`. Missing unit cost remains unknown. The declared total must equal the observed quantity exactly. Never infer a shortage distribution.

Mixed positive/negative lot corrections are rejected with `COUNT_LOT_DISTRIBUTION`, including when their net equals the discrepancy. This deliberately preserves the existing SQL same-direction reconciliation invariant. The UI must ask the administrator to review lot identification before retrying; never silently cancel opposing quantities. Equality uses `recordCountReview`; reconciliation returns `COUNT_NO_ADJUSTMENT` and creates no document or movement.

`getCountReview(db, actor, sessionId)` adds the following private fields to the existing detail DTO:

```ts
{
  revision: number, // session revision
  reviewSequence: string, // session-only frontier
  scopeChangeNote: string | null,
  recountOptions: {
    additionalScopes: [{ itemId, locationId, itemCode, itemName,
      locationName, baseUnit, conversions }]
  },
  comparisons: [{ ...existingComparison,
    observationRevision: number, // latest physical/transcription observation version
    reviewSequence: string // subject plus linked-baseline session frontier
  }],
  history: [...immutableHistoricalDTOs]
}
```

For a selected-entry recount use the bigint maximum of detail `reviewSequence` and every selected comparison's `reviewSequence`. For only new added scopes use the detail-level session frontier. The added-scope selector contains catalog/conversion identities and names, never expected stock. Added pairs must be applicable to the authorized branch's current scope, unique and absent from the source session. Existing rows retain `originalEntryId`; added pairs use `null`. Creating a complement with only added pairs does not dispute unrelated source entries.

`reconcileCountEntry(tx, adminCtx, operationId, input)` is the transactional domain entry point; `input` has the same fields as `reconcileCountObservation` except `requestId`. It requires the caller's READ COMMITTED transaction and returns the command result directly. The public wrapper owns the transaction/idempotency envelope. Existing inventory `adjustAt` and `postMovement` APIs remain unchanged; the new service invokes `postMovement` once with all validated legs and does not open a nested top-level adjustment.

Relevant domain conflicts for the UI: `COUNT_REVIEW_CHANGED` (new information since the screen opened), `COUNT_OBSERVATION_CHANGED` (amendment superseded the selected version), `COUNT_RECONCILIATION_STALE` (new physical observation, changed movements/reservations/scope or expired measurement), `COUNT_ALREADY_RECONCILED`, `COUNT_RESERVED_STOCK`, `COUNT_LOT_DISTRIBUTION`, `COUNT_NO_ADJUSTMENT`, `COUNT_OBSERVATION_DISPUTED`, `COUNT_STOCK_UNTRACKED`, `COUNT_TIMING_CHANGED`, and `COUNT_SCOPE_CHANGED`. Every private endpoint authenticates the current personal administrator; manager correction returns only the neutral result listed above.

## Implemented behavior and review notes

### Review, correction and evidence

- `review-commands.ts` implements explicit review state, own-declaration correction requests, evidence-backed transcription amendments, assignable complementary physical recounts and versioned movement timing attribution. Review does not adjust stock; reconciliation does not resolve an investigation.
- Amendments preserve the original `snapshotId`, physical `cutoffSequence`, `measuredAt`, `measuredBy`, `manifestRevision` and physical previous observation. The new recorded author, input/conversion evidence, supersedes lineage and version are appended. The original observation and every published comparison remain unchanged.
- Reviewed, resolved and unresolved physical measurements can be trusted as baselines; a targeted dispute/correction/recount request makes that measurement provisional until an explicit later review. A new physical recount retains the original incident and follows the normal Task 2 start/save/declaration/submit services.
- All administrative UI decisions bind `expectedReviewSequence` after the locks, independently of observation/session revisions. A stale review or reconciliation cannot silently override a manager correction submitted after the screen opened.
- Manager corrections append private events and a neutral operation result only. `listCountReviews` does not publish: it excludes stale current/baseline lineages from conclusive, comparable and monetary aggregates and counts them pending. `getCountReview`, under actual admin authorization, publishes a new comparison when the relevant correction is newer than its sealed frontier. No forged administrator context or background job was added.
- Timing classification requires actual scoped movement IDs, current attribution versions, evidence and physical original endpoints. Intervals must be consecutive and ordered. A positive accounting opening/count remains accounting unless the event explicitly records `physicalClassification: "receipt"` and physical-interval attribution with evidence. No physical timestamp is invented from a date-only receipt, and no ledger movement is rewritten.

### Ordered locks and current reconciliation

- Multi-person assignment/recount authorization first locks the complete actor/target account set in database order. New private actions and the Task 7 `inventory-count-override` action run through the existing before-replay guard. Override is an admin action without a session requirement.
- `review-context.ts` centralizes branch-policy serialization, discovery of selected physical lineages and affected comparisons, all session locks ordered by ID, then all entry locks ordered by ID. Builders run only after the complete set is held. Reconciliation takes the complete selected stock scope afterwards and does not acquire new count/document locks later.
- The private detail and list use the branch policy lock. This keeps their multi-statement refresh frontier consistent with correction/capture writers; the list remains publication-free.
- Reconciliation uses a fresh statement after the stock lock wait and compares full physical snapshot membership: ledger cutoff, lot/global/local revisions and blocking state, aggregate balances, full reservation allocation membership/counters and physical-day expiry. A more recent physical observation makes the old one ineligible even if no movement occurred. Changes in a different location's valuation are not mistaken for a local physical version.
- Explicit lot quantities/revisions are checked before document writes. Reserved quantities cannot be consumed to fit a count. Positive existing-lot deltas require origin evidence; new excess requires identified lot dates/origin and optional explicit cost. Unknown incoming/outgoing value stays null. Arithmetic uses the existing exact decimal helpers.
- A private reconciliation links the observation, command, count document and signed lot/value legs. The SQL uniqueness constraint plus serialized lineage check prevents both concurrent duplicate adjustments and a second adjustment of an amended copy of the same physical measurement.
- Every posting is in the same command transaction. A real second-lot trigger failure rolls back the first lot, movements, documents, private event and reconciliation together. Both public adjustment and movement reasons are the constant `Conciliación de inventario autorizada.`; investigation text remains in private records.

### Frozen coverage and added items

- Draft complementary sessions preserve an explicitly selected subset; capture validation no longer expands it to the complete branch catalog. Refresh uses the current configuration for those selected pairs only, with new tokens after changes.
- Newly applicable item/location pairs can be selected explicitly after submission. The real capture flow proves they receive fresh cuts and observations without copying an old count.
- Submitted opening coverage/history is unchanged by later catalog, scope or tolerance edits. `scopeChangeNote` reports the later change privately; changes to physical-day identity get a specific note requiring a current recount for reconciliation.
- Existing whole-opening behavior and `assignCountSession` were preserved. No schema or migration was changed in this task.

## Owned files

- New `src/modules/inventory-counts/review-context.ts`, `review-commands.ts`, `reconciliation.ts`.
- Updated `src/modules/inventory-counts/access.ts`, `scope.ts`, and the handed-off `review-queries.ts`. The Task 3 optional `interval.recordedMovementIds` validator field is preserved.
- New `tests/helpers/inventory-count-review.ts`, `tests/inventory-count-review.integration.test.ts`, `tests/inventory-count-reconciliation.integration.test.ts`.
- This report. The ignored local `tsconfig.task-4.json` is a reproducible focused check configuration, not an application change.

## Verification journal

- RED 15:32:50: `DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-review.integration.test.ts` — missing new `review-commands` module, exit 1.
- Initial implemented review run 15:38:02: 2/5 passed; two failures were current-vs-history DTO matcher shape errors (fixed in tests), one was the expected pending correction-invalidity query implementation.
- RED 15:42:05: same environment, `node node_modules/vitest/vitest.mjs run tests/inventory-count-reconciliation.integration.test.ts` — missing new `reconciliation` module, exit 1.
- GREEN 15:48:14: same reconciliation command — 7/7 passed, 1 file, 8.60s, exit 0.
- Added-scope RED 15:50:45 first exposed missing required booleans in the test fixture's catalog inserts. After correcting only the fixture, RED 15:50:58 (`... vitest.mjs run tests/inventory-count-review.integration.test.ts -t 'catalogue item|duplicate, foreign'`) failed for the intended missing `scopeChangeNote` and unsupported `additionalScopes`/empty selection, 2 failed/5 skipped, exit 1.
- GREEN 15:52:20: both Task 4 integration files — 14/14 passed, 14.96s, exit 0. This includes the private manager-correction refresh and actual added-item capture.
- Extended guards 15:55:36: both files — 18 passed/2 native-only skipped, 17.99s, exit 0. This adds explicit accounting-receipt reclassification, attribution optimistic version, pending book gap, same-day newer physical count and reservation-release ABA.
- Initial focused TypeScript check found the optional historical `valuation` type in the incoming-cost helper. The implementation now explicitly preserves unknown value when that historical field is absent. No unrelated type fixes were made.
- Initial and final scoped ESLint passed with exit 0 and no diagnostics.

### Final focused PGlite verification

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-review.integration.test.ts tests/inventory-count-reconciliation.integration.test.ts tests/inventory-count-scope.integration.test.ts tests/inventory-count-capture.integration.test.ts tests/inventory-count-sales.integration.test.ts tests/stock-tracking.integration.test.ts
```

Observed output: **6 files passed; 75 tests passed, 2 PostgreSQL-only tests skipped (77 total); exit 0; start 15:58:08; duration 52.32s.** Task 4 contributes 8 review cases and 11 PGlite reconciliation cases. The final added case proves an unknown-cost shortage keeps null value and an amended observation cannot be reconciled twice.

### PostgreSQL 18 concurrency verification

```sh
KYBO_TEST_POSTGRES_BIN=/workspace/scratch/3717224aabd6/inventory-test-runtime/pg18-runtime/node_modules/@embedded-postgres/linux-x64/native/bin python .superpowers/sdd/2026-12-14-daily-inventory-control/run_with_postgres.py node node_modules/vitest/vitest.mjs run tests/inventory-count-reconciliation.integration.test.ts -t PostgreSQL
```

Observed output: **1 file passed; 2 PostgreSQL cases passed, 10 unrelated cases skipped; exit 0; start 15:55:45; duration 5.57s.** At that point the later unknown-cost/amendment case had not yet been added. Both server and clients ran in one isolated supervisor invocation against a temporary, initially empty `kybo_test_` database. The supervisor shut down PostgreSQL afterwards.

The first case waits until `pg_stat_activity` proves the reconciliation backend is blocked behind a real stock writer. After the writer commits, reconciliation reads the new physical state, returns `COUNT_RECONCILIATION_STALE` and writes no adjustment. The second submits two distinct request IDs concurrently and verifies one success, one `COUNT_ALREADY_RECONCILED`, quantity adjusted once and exactly one reconciliation.

### TypeScript, lint and formatting

```sh
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false --project .superpowers/sdd/2026-12-14-daily-inventory-control/tsconfig.task-4.json
node node_modules/eslint/bin/eslint.js src/modules/inventory-counts/access.ts src/modules/inventory-counts/scope.ts src/modules/inventory-counts/review-context.ts src/modules/inventory-counts/review-commands.ts src/modules/inventory-counts/review-queries.ts src/modules/inventory-counts/reconciliation.ts tests/helpers/inventory-count-review.ts tests/inventory-count-review.integration.test.ts tests/inventory-count-reconciliation.integration.test.ts
```

Both commands completed with **exit 0 and no diagnostics** after the final code/test changes. Prettier was run only on these owned TypeScript paths. The focused TypeScript config extends the root config with incremental disabled and includes those nine paths plus `next-env.d.ts`; transitive imports are checked normally.

## Self-review and remaining limitations

- Checked authorization before replay, stale review frontier, ordered locks, effective/original observation identities, selected-row dispute targeting, immutable historical comparisons, explicit lot allocation and reservation safety, null valuation, same-transaction rollback and no private reason in public stock documents.
- No schema edits, generic migrator execution, stock activation, production access, unrelated file staging, dependency update or deployment.
- Mixed positive/negative lot corrections remain an explicit bounded rejection approved by the coordinator; the UI must surface the actionable distribution error and preserve the entered quantities. Net equality is review only.
- Dedicated browser/API/UI integration belongs to Tasks 5/6. This task exposes the service contracts and current eligibility; it does not claim the full feature or production rollout is complete.
- Independent Task 4 review and the coordinator's integration gate remain pending; implementation is ready for them.

## Fix round 1 — I1 timing frontier mismatch

### Finding and change

The independent review of `cfacd42158f825fe045115790aeda8b33a036b3d` found I1: in the physical chain X → A → B, the timing command expanded A's own baseline X into its optimistic frontier, while a refreshed B detail correctly published only the B/A frontier. A later review of X therefore caused an unrecoverable `COUNT_REVIEW_CHANGED` for a valid B/A decision. The reproduced defect was accepted after checking the helper, command and actual published DTO.

The fix preserves the published API and the guard. `readCountReviewSequence` now accepts optional explicit additional session IDs. `classifyMovementTiming` passes only its selected subject observations for direct-baseline expansion and adds the validated physical endpoints' session IDs separately. Consequently its event-session set is exactly:

- The selected subject session.
- Its direct physical-baseline session.
- The sessions of the explicitly chosen physical endpoints.

No endpoint ancestor is added implicitly. Full affected-session lock discovery remains unchanged and broader where necessary for safe comparison rebuilding; locks do not define the UI decision frontier. No query, route, DTO, schema, reconciliation implementation or UI code changed in this fix.

### Timing integration contract at I1 completion

This section records the independently approved I1 change. The later **Final integration check — independently read frontiers** below supersedes its advanced maximum-composition instruction and removes the optional helper parameter; the ordinary B/A contract and exact session scope remain unchanged.

For usual B/A interval attribution or coverage by A, continue passing B's current comparison `reviewSequence`. A later review of X alone is irrelevant to that decision; a new event in A or B still makes the earlier token stale.

Previously valid older explicit endpoints remain supported. Compose their action token from the bigint maximum of the subject comparison's `reviewSequence` and each additional endpoint session detail's **top-level `reviewSequence`**, read with the existing authorized `getCountReview`. That top-level field covers only its session. Do not substitute the endpoint comparison's `reviewSequence`, which would reintroduce an unrelated ancestor. Serialize the maximum to its canonical string. Each movement still supplies its independent `expectedVersion`.

The coordinator approved this exact scope and existing-GET composition; Task 6 was notified that its usual B/A contract is unchanged. The same contract was appended to the shared `integration-contracts.md` working document.

### RED/GREEN evidence

The new tests use real capture/review/correction/attribution services and obtain all decision tokens from public private-detail DTOs, never from the fixture SQL frontier helper.

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-review.integration.test.ts -t 'timing frontier'
```

- **RED before the production fix:** start **16:35:24**, duration **8.50s**, **exit 1**, **2 failed / 1 passed / 8 skipped**. Both usual `physical_interval` and `covered_by_observation` decisions failed at `assertCountReviewSequence` with `COUNT_REVIEW_CHANGED` after the older X review, using the freshly fetched B token. The advanced older-endpoint scope case passed and established that real subject/explicit-endpoint changes still need the composed token.
- **GREEN after the fix:** start **16:36:13**, duration **9.14s**, **exit 0**, **3 passed / 8 skipped**. Both usual forms now accept that exact fresh public token. The cases also reject stale tokens after a direct-baseline or subject correction, accept a refreshed token, and verify the ledger is unchanged. The advanced case composes subject/older-endpoint tokens through public GETs, rejects changes to each selected scope, then accepts the refreshed composition with exactly one attribution.

### Focused regression and static checks

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-review.integration.test.ts tests/inventory-count-comparison.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false --project .superpowers/sdd/2026-12-14-daily-inventory-control/tsconfig.task-4.json
node node_modules/eslint/bin/eslint.js src/modules/inventory-counts/review-context.ts src/modules/inventory-counts/review-commands.ts tests/inventory-count-review.integration.test.ts
```

- Regression run: start **16:37:10**, duration **14.24s**, **2 files / 45 tests passed**, **exit 0**. This includes all 11 real review integration cases and 34 comparison/timing calculation cases.
- Focused TypeScript and ESLint: **exit 0, no diagnostics**. Prettier was applied only to the two changed source modules and the changed review test file.
- No native database run or broad suite repeat was necessary: lock acquisition, posting and reconciliation were unchanged. All executed database tests used new in-memory PGlite with both database URL variables explicitly empty and the disposable migration permission.

### Self-review and handoff

Checked that optional session IDs default to an empty list for existing helper callers; explicit endpoints are validated in the same authorized branch/item/location before their sessions are added; the complete lock order, immutable lineage, genuine stale guard and per-movement attribution versions are retained. Reviewed the focused diff and preserved all unrelated Task 5/7/UI and root privacy-test work. I1 is addressed and ready for the coordinator's independent scoped re-review; no full-feature acceptance or production rollout is claimed.

## Final integration check — independently read frontiers

I1's scoped re-review was approved. Its outside-scope note identified a separate, pre-existing integration risk in combining maxima obtained from sequential private GETs. The coordinator requested one focused public-DTO regression before any production change. This check does not reopen or relabel I1.

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-review.integration.test.ts -t 'unseen subject correction masked'
```

**Confirmed RED:** start **16:48:56**, duration **6.62s**, **exit 1**, **1 failed / 11 skipped**. The token was constructed exclusively from the actual public detail DTOs. A direct event read documented the intervening correction and did not contribute to the submitted token. Observed diagnostic:

```json
{
  "subjectSequence": "9",
  "subjectCorrectionSequence": "11",
  "endpointSequence": "12",
  "combined": "12",
  "outcome": "accepted"
}
```

Thus X's later event masked an unseen B correction: the client and server maxima agreed despite the stale subject view. Production was unchanged at this diagnostic/report stage. The proposed bounded correction keeps the ordinary B/A `expectedReviewSequence` and validates additional endpoint session tokens independently, using the existing session-only detail tokens; the exact proposed field and scope were sent to the coordinator before implementation.

### Approved implementation and current timing contract

After receiving the reproduction, the coordinator approved independent endpoint tokens as the smallest correction. This is a separate final integration hardening, not an I1 regression or a broader audit.

For every timing decision, `expectedReviewSequence` must equal the selected subject comparison's current `reviewSequence`, covering its session and its direct physical-baseline session. Each explicitly selected endpoint session outside that pair must instead supply its own existing private detail's **top-level, session-only `reviewSequence`**:

```ts
{
  // Existing ordinary timing fields, unchanged:
  requestId, sessionId, assignment,
  expectedReviewSequence: subjectDetail.comparisons[index].reviewSequence,
  movements: [{ movementId, expectedVersion }],
  reason, evidence,
  // Existing coveredObservationId or intervalStart/EndObservationId fields.

  // Omit this field when all endpoints belong to subject/direct baseline.
  endpointReviewSequences: [
    { sessionId: additionalEndpointDetail.sessionId,
      expectedReviewSequence: additionalEndpointDetail.reviewSequence }
  ]
}
```

The endpoint array contains at most two strict objects, with unique UUID session IDs and canonical nonnegative bigint strings (the existing maximum length of 30). It must cover the exact additional-endpoint session set: missing, extra, duplicate, foreign and stale entries are rejected before any event or attribution write. It has no default, so ordinary B/A requests and their canonical replay payloads retain their existing shape. An explicitly empty array is permitted only when that additional set is empty. `expectedVersion` still independently guards each movement attribution.

The service validates the subject token and each additional session token separately under the existing complete sorted session/entry locks. It never combines values from different GETs, never includes endpoint ancestors implicitly and never replaces the submitted tokens with fresh server tokens. The obsolete `additionalSessionIds` parameter was removed from `readCountReviewSequence`, with an explicit warning against future maximum composition across separate reads. Existing authorization before command replay is unchanged.

Task 6 confirmed its UI permits only the current subject/direct baseline and therefore needs no payload change. No UI, HTTP adapter source, API route, response DTO, app runner, schema, migration or database runtime was changed. The shared `integration-contracts.md` working document now explicitly supersedes the old maximum-composition instruction; it remains outside this scoped commit as in the earlier handoff.

### GREEN and focused regression evidence

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-review.integration.test.ts -t 'unseen subject correction masked|older-endpoint timing frontier|public timing frontier'
```

**GREEN:** start **16:53:49**, duration **8.47s**, **exit 0**, **4 passed / 8 skipped**. Public-DTO regressions now reject the unsafe legacy maximum and the stale subject token paired with a fresh X token, verify no attribution was written, then accept a refreshed B token with the same unchanged X token. The older-endpoint test independently rejects a changed X token, checks missing/duplicate/redundant/foreign entries, and verifies one eventual attribution with an unchanged stock ledger. The ordinary B/A tests continue to pass after a later unrelated X review and still reject real B/A changes.

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-review.integration.test.ts tests/inventory-count-comparison.test.ts tests/inventory-count.http.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false --project .superpowers/sdd/2026-12-14-daily-inventory-control/tsconfig.task-4.json
node node_modules/eslint/bin/eslint.js src/modules/inventory-counts/review-context.ts src/modules/inventory-counts/review-commands.ts tests/inventory-count-review.integration.test.ts
node node_modules/prettier/bin/prettier.cjs --write src/modules/inventory-counts/review-context.ts src/modules/inventory-counts/review-commands.ts tests/inventory-count-review.integration.test.ts
```

- One final regression run: start **16:55:39**, duration **24.00s**, **3 files / 66 tests passed**, **exit 0**. This includes the existing ordinary timing HTTP handler, before-replay authorization/HTTP coverage and comparison/timing calculation cases.
- Focused TypeScript and ESLint: **exit 0, no diagnostics**. Their collection was repeated only after the earlier result output was truncated; the regression suite was not repeated.
- Prettier completed with **exit 0** on the three owned TypeScript paths before final verification. Unrelated pre-existing fixture chain formatting was preserved to keep the diff scoped.
- `git diff --check -- src/modules/inventory-counts/review-context.ts src/modules/inventory-counts/review-commands.ts tests/inventory-count-review.integration.test.ts .superpowers/sdd/2026-12-14-daily-inventory-control/task-4-report.md` completed with **exit 0, no whitespace errors**.
- All database commands used fresh in-memory PGlite with both URL variables explicitly blank and disposable migration permission. No native database or broad suite was rerun.

### Self-review and scoped handoff

Reviewed exact endpoint-set equality, schema strictness/uniqueness, absent optional-field preservation, independent subject and endpoint freshness, original physical endpoint validation, unchanged movement versions and before-replay authorization. The source change is confined to `review-commands.ts` and `review-context.ts`; tests and this report complete the four owned paths. Concurrent UI/E2E, root privacy and other task work was preserved. This integration hardening is ready for its separate scoped review; it does not claim whole-branch acceptance or production rollout.
