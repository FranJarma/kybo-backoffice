# Task 3 — private physical inventory comparisons

## Scope and status

Initial implementation: pure calculations, immutable comparison publication, private administrator queries, and historical sales/production evidence. Its initial focused verification was **50 tests passed**, scoped ESLint **exit 0**, isolated Task 3 TypeScript check **exit 0**. **Fix round 1** below resolves the two Important review findings and supersedes that checkpoint with **54 passing tests**, clean scoped lint, and clean isolated Task 3 typecheck; independent rereview is pending.

Task diff base: `e6a43313833d3b8a019e730fe4e67c0142c33c15`. Database integration began only after the parent authorized the concrete foundation at `f01b81b`; final acceptance remains subject to the parent's independent review. The scoped commit includes this report; its hash is supplied in the handoff.

Owned deliverables:

- `src/modules/inventory-counts/movement-classification.ts`
- `src/modules/inventory-counts/comparison-calculation.ts`
- `src/modules/inventory-counts/sales-evidence.ts`
- `src/modules/inventory-counts/comparison.ts`
- `src/modules/inventory-counts/review-queries.ts`
- `tests/inventory-count-comparison.test.ts`
- `tests/inventory-count-sales.integration.test.ts`
- This report.

No schema, migration, shared type, access helper, operation command, capture, UI, or shared test-helper edits belong to this task. No external databases, secrets, remote writes, generic migration commands, dependency installs, or full legacy suite runs were used. Database fixtures are disposable PGlite fixtures with the existing allowlist and safety guard; the implementation did not require weakening a schema constraint or adapting a shared fixture.

Requirements read: Task 3 brief, repository `AGENTS.md` and `DESIGN.md`, design sections 5/6/7/8/9, foundation report, existing stock/fulfillment/sale/production code, and installed Next data-security documentation. The TDD skill was applied. The explicit instruction to use focused tests and avoid the full legacy suite takes precedence over its broad-suite suggestion.

## Physical calculation and immutable evidence

The period calculation uses the effective quantity of the linked previous physical observation plus physical movement membership. The administrative book correction uses only the frozen physical book quantity. Reservations never reduce that quantity, and accounting corrections cannot hide or repeat physical shortages.

- Scope is branch/item/location. Membership uses exact bigint sequence boundaries `A < sequence <= B`; ledger sequence is selected as text before conversion to avoid the existing numeric JavaScript mapping losing precision.
- `count`, `opening`, and value-only `production_review` movements remain accounting evidence. A positive opening/count can become a physical receipt only through a valid explicit physical-interval attribution whose review event contains `physicalClassification: "receipt"`.
- The first observation creates a reference and an initial book gap without a daily loss. Missing count days preserve the actual observation interval. Zero is a real observation.
- Waste and internal use stay visible at zero period variance. Tolerances retain the underlying differences and use `max(absoluteQuantity, abs(expected) * relativePercent / 100)` with exact scaled arithmetic. Value estimates retain sign and use the existing rounding helpers.
- The cost method and as-of time come from the immutable snapshot valuation. A missing snapshot valuation stays unknown and null even if current catalog or valuation data has a cost; genuine zero cost stays known zero. The frozen session policy supplies the item tolerance and settings revision.
- Unit changes, untracked scope, missing receipts or execution evidence, pending movements, and uncertain or disputed baselines produce explicit limitations. Incomplete evidence never invents consumption.
- An earlier `receivedOn` date warns about late recording; a date equal to the baseline day does not invent an intraday physical time. Administrative attribution can cover an observation or assign a movement to a physical interval while keeping its ledger row unchanged.
- Covered-by-observation ordering uses the original physical measurement's database observation sequence. Tied timestamps and later transcription amendment sequences do not change physical measurement ordering.
- Movement evidence retains document/operation IDs, sequence, quantity, physical quantity, classification, disposition, reason, and attribution ID/version. `recordedAt` identifies ledger recording time; it is not presented as an asserted physical occurrence time.

`CountComparisonEvidence` and its persisted subtype extend the foundation JSON coverage contract structurally, as approved by the parent. The evidence includes classification policy version 1, historical cost/tolerance references, subject and baseline details, classified movements, source documents, sales, and an explicit `evidenceReadAt`. Mutable financial or production states and tracking flags are explanatory facts observed at that evidence read; they are not represented as a reconstructed point-in-time operational snapshot.

## Baselines, amendments, disputes, and versions

The builder follows the entry's submitted `previousObservationId`, then resolves amendments of that same physical measurement. It never substitutes a newer unrelated count. Both original and effective observation IDs are retained in the explanation. Earlier comparison rows remain unchanged after an amendment or administrative attribution.

Review-event precedence uses the database bigint sequence, not transaction-start `createdAt` or UUID ordering. `review_recorded` statuses `reviewed`, `resolved`, and `unresolved` all mean the measurement has been reviewed; `unresolved` leaves investigation open. `disputed`, `correction_requested`, and `recount_created` invalidate the targeted measurement's trust until a later explicit review. Session-wide requests apply only to their listed `data.entryIds`, not unrelated observations with null aliases.

The persisted comparison records the evidence-time review state. Detail queries additionally expose current investigation state, separately from historical evidence. Reads do not silently rebuild existing versions following later reviews, amendments, or attributions; Task 4 explicitly publishes the required dependent versions.

## Publication and authorization ordering

`buildCountComparison(tx, adminCtx, observationId)` runs inside the caller's transaction:

1. Revalidate fresh administrator membership and branch context.
2. Lock the count session, then the count entry; re-resolve the effective observation after lock acquisition.
3. Read the linked effective baseline, immutable stock snapshot, full session policy, ordered review events, latest valid timing attributions, and scoped ledger evidence.
4. Calculate physical and book differences separately and freeze the complete explanation. Historical sales diagnostics can inspect companion rows of the same fulfillment operation; those rows do not change the item's membership or physical total.
5. Insert a comparison with `publishedAt: null` and the exact final movement count.
6. Insert all normalized movement membership rows in batches of 200, including disposition and attribution references.
7. Set `publishedAt` only after membership insertion succeeds, then project the DTO. The caller's single transaction commits all of these facts atomically.

No stock, reservation, or lot mutation occurs during building or reading comparisons. Operational source documents are not locked by this reader.

`getCountReview` authorizes before accessing private evidence, scopes every session to the fresh actor branch, and locks the session to serialize lazy first publication. It builds only missing effective-observation comparisons; repeated reads keep the same version. It validates stored JSON through an explicit Zod adapter and verifies normalized membership against the stored comparison identity, scope, interval, movement count, IDs, sequence, dispositions, and attributions. Unsupported evidence policies fail closed. Manager, staff, shared access, cross-branch access, and demoted administrator paths are covered.

## Sales and production behavior

The pure sales verifier and database evidence reader never import or recompute a current recipe. Persisted sale components already capture modifiers and combo choices; real fulfillment events and movement documents determine physical execution.

- Recipe lines consume on preparation (`complete`); delivery does not consume again. A single operation containing preparation and its nonconsuming delivery is handled correctly.
- Direct-stock lines consume on dispatch (`deliver`). Partial executions use the existing `completionPortion` calculation only to explain coherence with stored components; these diagnostics do not manufacture movement totals.
- Combo parents are explanatory, while their physical children are handled once.
- A prepared item consumes its own stock during service; prior raw inputs remain in the recorded production movements rather than being exploded a second time.
- Frozen reservation allocation counters explain pending quantities without subtracting reservations from physical book stock.
- Financial cancellation/refund state is informational. A physical return requires an actual return movement/document. Before-dispatch cancellation, after-dispatch refund, and real physical return remain separate cases.
- Missing legacy composition or fulfillment, untracked components, and unresolved cancellation create limitations instead of fake consumption.

Sales context from recorded members, frozen reservations, and a conservative legacy timestamp window helps discover missing-document evidence. That context window never changes sequence-defined physical membership. Source-document IDs are real persisted identifiers; no invented navigation paths are exposed.

## Exported contracts

Pure exports:

- `movement-classification.ts`: `COUNT_CLASSIFICATION_POLICY_VERSION`, `classifyCountMovement`, `latestCountAttributions`, `sameCountScope`, and explicit scope/boundary/ledger/attribution/classified-evidence types.
- `comparison-calculation.ts`: `calculateCountComparison(input: CountComparisonInput): CountComparisonCalculation`, `CountComparisonEvidence`, physical-observation, cost, and tolerance types.
- `sales-evidence.ts`: `inspectCountSaleEvidence(lines, movements): CountSalesInspection`, `CountSaleEvidence`, `CountInspectedSale`, and `CountSaleExecution`.

Server exports:

```ts
buildCountComparison(tx, adminCtx, observationId): Promise<CountReviewComparisonDTO>
getCountReview(db: AppDb, actor: Actor, sessionId: string): Promise<CountReviewDetailsDTO>
listCountReviews(db: AppDb, actor: Actor, raw = {}): Promise<CountReviewListDTO>
readCountComparisonEvidence(value: unknown): PersistedCountComparisonEvidence
```

`comparison.ts` also exports `projectCountComparison`, `countInvestigationState`, `CountInvestigationState`, `CountObservationReference`, `CountDocumentEvidence`, and `PersistedCountComparisonEvidence`. Client consumers must use type-only imports of DTO types from these server-only modules.

The canonical comparison fields are `expectedFromPreviousObservation`, `bookPhysicalAtCutoff`, `observedQuantity`, `periodDifference`, `bookAdjustmentNeeded`, `coverage`, `limitations`, `movementIds`, and `comparisonVersion`. Administrator-only legacy aliases remain available as `expectedQuantity`, `bookQuantity`, `periodVariance`, `bookVariance`, and `version`.

`CountReviewComparisonDTO` adds comparison/entry/observation/baseline IDs, item/location names and IDs, base unit, measuredAt/measuredBy, baseline reference, historical review state, unitCost, tolerance, createdAt/publishedAt, and immutable detailed coverage. Waste, internal use, estimated values, and the full historical cost/tolerance reference remain accessible through the calculation/evidence contract.

`CountReviewDetailsDTO` returns `{ sessionId, branchId, openingDate, status, comparisons, history, reviewEvents }`. `comparisons` contains each entry's latest published comparison plus current `investigationState`; `history` retains all published comparison versions. Review events expose explicit administrator investigation history. No count token or raw stock snapshot is serialized.

`CountReviewListDTO` returns `{ branchId, rows, total }`. Filters are `{ branchId?, dateFrom?, dateTo?, itemId? }`; an explicitly supplied branch must match the fresh actor's authorized branch. There is no silent 100-row truncation. List reads do not publish comparisons.

List rows include session/branch/date/kind/status/assignee/submittedAt, required/observed/pending-comparison counts, comparable/conclusive/provisional/shortage/surplus counts, known/unknown valued counts, and `estimatedShortageValue`. That value is a known-valued subtotal; it is null when shortages exist but none has known cost. The unknown-valued count accompanies partial known subtotals, and genuine zero cost remains known.

## RED → GREEN evidence

Commands use the installed runtime directly, with `DATABASE_URL=` and `KYBO_TEST_DATABASE_URL=` blank. No `pnpm` install or broad legacy suite was run.

1. Initial pure test run: **21 failed** against a temporary empty calculation implementation.
2. First implementation: **26 passed**, including five existing fulfillment quantity tests.
3. Seven new sales evidence cases: **7 failed, 21 passed**; implementation brought the focused total to **33 passed**.
4. Missing receipt date, undefined attribution endpoints accidentally matching undefined aliases, and combined preparation/delivery-operation regressions: **3 failed, 28 passed**; fixes brought the focused total to **36 passed**.
5. After the foundation gate, eight disposable DB integration cases all failed for missing comparison functionality; fixture initialization itself succeeded. Database implementation brought the focused total to **44 passed**.
6. Five additional DB cases covered amendment history, scoped disputes/event ordering, legacy missing data, private lazy publication/evidence validation, and list aggregation. Two initially failed (null observation aliases incorrectly matching a session-wide dispute, and absent list implementation); the other three passed the existing implementation. Fixes brought the total to **49 passed**.
7. The last pure regression used tied physical timestamps, a later amendment sequence, and an earlier covered observation. It initially failed; retaining the original measurement's database sequence fixed it. Final total: **50 passed**.

The 13 DB cases verify: `100 + 20 - 40 - 2` followed by physical 73; accounting reconciliation followed by a fresh interval; late receipt attribution with immutable earlier version; private/cross-branch/demoted access; missing historical cost; real production and prepared-item sales with partial execution and modifiers; cancellation/refund/physical return distinctions; combo children and true zero cost; amendment without baseline substitution; scoped disputes ordered by DB sequence; missing legacy evidence; authorized lazy publication and policy rejection; and filtered list coverage/value aggregation.

### Final commands and results

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-sales.integration.test.ts tests/inventory-count-comparison.test.ts tests/fulfillment-quantities.unit.test.ts
```

**PASS: 3 files, 50 tests (32 pure Task 3 + 13 DB Task 3 + 5 existing fulfillment tests), 9.04 seconds, exit 0.** No implementation edits followed this run; only this report was finalized.

```sh
node node_modules/eslint/bin/eslint.js src/modules/inventory-counts/movement-classification.ts src/modules/inventory-counts/comparison-calculation.ts src/modules/inventory-counts/sales-evidence.ts src/modules/inventory-counts/comparison.ts src/modules/inventory-counts/review-queries.ts tests/inventory-count-comparison.test.ts tests/inventory-count-sales.integration.test.ts
```

**PASS: no diagnostics, exit 0.** Owned source/test files were formatted with the installed Prettier.

```sh
node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false --project /tmp/kybo-count-task3-tsconfig.json
```

**PASS: no diagnostics, exit 0.** This temporary config extends the repository config and includes the five owned modules, both owned tests, and the existing fulfillment quantity unit test; it disables incremental output and is not committed.

The global TypeScript command passed earlier in the work. Its last run returned exit 2 only for concurrently edited files outside Task 3: the assignment-concurrency test's `PoolClient`/`Pool` cast and then-incomplete Task 2 capture imports/types. There were no Task 3 diagnostics. These shared-worktree findings were reported to the parent immediately; they were not repaired through unauthorized edits or hidden by weakening checks.

`git diff --check`: **exit 0** before staging the scoped deliverables.

## Task 4 integration obligations and remaining limits

- Authorize the administrator before operation-command replay lookup. The builder's fresh check protects execution but cannot protect a replay returned before its callback is invoked.
- After a baseline transcription amendment, trust/review change, or timing attribution, explicitly build all affected comparison versions in the caller's transaction. Published historical comparisons are never silently reinterpreted on read.
- Timing commands must create a scope-valid attribution tied to a review event with nonempty reason/evidence. Reclassifying a positive manual correction as a receipt additionally requires `physicalClassification: "receipt"` in that event.
- A broad immutable pending-movement declaration is not erased merely by classifying one known receipt. In the exact late-receipt example, the revised physical difference is zero but its broader pending declaration still makes coverage provisional; investigation state can be resolved separately. No hidden mutation clears that evidence.
- Reconciliation command authorization/replay, stock-scope locking, balance and lot distribution, rollback, and reconciliation link publication remain Task 4. Task 3 verifies the physical mathematics with real count-correction ledger rows and never performs reconciliation itself.
- The DB fixture proves deterministic calculations, persistence, guards, and privacy at the module boundary. Real PostgreSQL concurrency, capture protocols, route/RSC transport leakage, and operational UI activation belong to their dedicated tasks and are not claimed by this PGlite suite.

No unresolved Task 3 implementation defect is known. Independent scoped review remains the final acceptance gate.

## Fix round 1 of 5 — interval sales coverage

Reviewed head: `31c254f066d5802c3a4b05de44b02334f1fe8581`. Read the complete `task-3-review.md` and this report. The parent agreed with both Important findings, with no plan conflict. The receiving-code-review skill was applied, and the existing focused TDD workflow continued. The following replaces the initial implementation's sales-discovery/relevance behavior; the physical calculation, authorization guards, and publication order remain intact.

### I1 — missing movement must not hide documented execution

**Confirmed RED:** a direct sale was created before A and recovered through frozen reservation membership. A declared 10 with consumed counter zero. A deliberately incomplete historical dispatch retained a delivery event for 2 and settled counters consumed 2, without a stock movement. B declared 8. The original reader exposed zero events because it queried execution operations exclusively from subject movements.

**Fix:** the builder reads the immutable snapshot for the linked physical baseline as well as the current snapshot. Candidate reservation membership is the union of those snapshots. Execution events are discovered by the candidate sale lines independently of subject-movement existence. Both snapshots' allocated/consumed/released counters are retained in evidence; they qualify coverage and never supply physical quantity.

The reader distinguishes operations supported by this comparison's subject movements from known subject consumption in other intervals. When frozen consumption increases beyond recorded subject consumption, otherwise unanchored consuming events are retained as ambiguous context. Their IDs are explicit in `interval.ambiguousExecutionIds`; the result includes `sale_execution_timing_uncertain`. The coherence verifier detects `sale_consumption_mismatch`, and the independent frozen-counter check detects `sale_reservation_consumption_mismatch`. If the counters changed but no consuming event exists, `fulfillment_event_missing` still makes the comparison provisional. Known missing baseline allocation history yields `sale_reservation_history_incomplete` rather than being silently treated as complete.

**Verified result:** the real DB event is exposed; baseline consumed 0 and current consumed 2 are preserved; no movement is manufactured; physical net remains `0.000000`, expected physical remains `10.000000`, observed remains `8.000000`, and period difference remains `-2.000000`. Status is provisional and coverage incomplete. Reading the published comparison returns exactly the persisted evidence, including the new interval metadata.

### I2 — settled history must not contaminate a new physical interval

**Confirmed RED using real services:** a configurable recipe with a tracked input and untracked water was sold, prepared, delivered, and fully settled before reviewed A. A and B both declared 9, and both froze identical settled allocation counters. The original implementation returned provisional coverage solely because the old water companion was untracked.

**Fix:** immutable snapshot membership and current-period relevance are separate. The pure verifier applies current limitations only to lines with subject interval movements, changed frozen counters, pending execution, unresolved cancellation, or conservatively discovered ambiguous legacy context. An unchanged fully settled baseline/current allocation is excluded, even when sale creation time also happens to match the contextual discovery window. Combo parents remain only when a relevant child needs that explanation. Sale creation time never selects or adds physical movement membership.

**Verified result:** the new interval has no sales lines or movements, physical net `0.000000`, difference `0.000000`, conclusive status, complete coverage, and no limitations. The prior comparison's ID, complete stored coverage, original untracked-component limitation, and review event history remain unchanged. A pure regression separately proves that a known unresolved cancellation still qualifies even when the physical allocation is already settled.

### Contract and implementation boundaries

Only three owned modules, the two owned test files, and this report changed. No schema, capture snapshot producer, shared type/access code, command runner, UI, migration, dependency, or shared test helper was changed. Both new DB scenarios use the existing in-memory disposable fixture. The incomplete historical dispatch is seeded through valid rows and constraints; no trigger, guard, migration, or fixture was weakened.

New exported types in `sales-evidence.ts` are `CountSaleReservationEvidence` and `CountSaleIntervalEvidence`. `CountSaleEvidence.interval` is optional for compatibility with already published classification-policy version 1 evidence. New comparisons include:

```ts
interval: {
  reservationsAtBaseline: CountSaleReservationEvidence[] | null;
  movementIds: string[];       // this item's/location's exact comparison members
  legacyContext: boolean;     // discovery hint, never physical membership
  ambiguousExecutionIds: string[];
}
```

The typed Zod adapter explicitly validates this optional object and retains it in administrator DTOs. Existing builder/query function signatures are unchanged. New warning keys are `sale_execution_timing_uncertain`, `sale_reservation_consumption_mismatch`, and `sale_reservation_history_incomplete`; the existing `fulfillment_event_missing` and `sale_consumption_mismatch` are reused.

The database has no frozen fulfillment-event frontier in the count snapshot. Consequently an unanchored event is not asserted to have physically occurred between A and B; it is retained as uncertain evidence when frozen counter changes or legacy context justify investigation. Physical movement totals remain sequence/attribution-based. No architectural or permission decision remains outstanding for these two findings.

### Round 1 commands and observed outputs

1. **DB RED**, before production edits:

   ```sh
   DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-sales.integration.test.ts -t 'recovers pre-baseline execution|keeps unchanged settled sales'
   ```

   Output: **1 file failed; 2 failed, 13 skipped; 6.56s; exit 1**. I1 failed because `events: []` did not include the inserted delivery event. I2 failed because `status: provisional`, `complete: false`, and `untracked_sale_component` replaced expected conclusive/complete/empty limitations. Both fixtures initialized and reached their intended behavioral assertions.

2. **Pure RED**, before changing the verifier:

   ```sh
   DATABASE_URL= KYBO_TEST_DATABASE_URL= node node_modules/vitest/vitest.mjs run tests/inventory-count-comparison.test.ts -t 'qualifies changed frozen consumption|excludes unchanged settled history'
   ```

   Output: **1 file failed; 2 failed, 32 skipped; 355ms; exit 1**. The counter-only case had no warnings; unchanged settled history still emitted the untracked-component warning.

3. **Pure GREEN**, after adding interval relevance and counter qualification:

   ```sh
   DATABASE_URL= KYBO_TEST_DATABASE_URL= node node_modules/vitest/vitest.mjs run tests/inventory-count-comparison.test.ts
   ```

   Output: **1 file passed; 34 passed; 282ms; exit 0**.

4. **DB GREEN**, after the reader and adapter fixes: repeated the exact command in step 1.

   Output: **1 file passed; 2 passed, 13 skipped; 6.67s; exit 0**.

5. **Whole focused Task 3 regression**:

   ```sh
   DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-sales.integration.test.ts tests/inventory-count-comparison.test.ts tests/fulfillment-quantities.unit.test.ts
   ```

   First output: **3 files passed; 54 passed; 9.81s; exit 0**. After strengthening I1 assertions for timing metadata, counter warnings, and persisted-query round-trip, the same command again returned **3 files passed; 54 passed; 9.73s; exit 0**. This is the final test run: **34 pure Task 3 + 15 disposable DB Task 3 + 5 existing fulfillment tests**.

6. **Scoped lint**:

   ```sh
   node node_modules/eslint/bin/eslint.js src/modules/inventory-counts/movement-classification.ts src/modules/inventory-counts/comparison-calculation.ts src/modules/inventory-counts/sales-evidence.ts src/modules/inventory-counts/comparison.ts src/modules/inventory-counts/review-queries.ts tests/inventory-count-comparison.test.ts tests/inventory-count-sales.integration.test.ts
   ```

   Output: **no diagnostics; exit 0**.

7. **Isolated Task 3 typecheck**:

   ```sh
   node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false --project /tmp/kybo-count-task3-tsconfig.json
   ```

   Output: **no diagnostics; exit 0**. The config and scope are the same as the initial report. No global or package-wide suite/typecheck was run in this fix round.

8. **Formatting and whitespace**:

   ```sh
   node node_modules/prettier/bin/prettier.cjs --write src/modules/inventory-counts/comparison.ts src/modules/inventory-counts/sales-evidence.ts src/modules/inventory-counts/review-queries.ts tests/inventory-count-comparison.test.ts tests/inventory-count-sales.integration.test.ts
   git diff --check
   ```

   Prettier reported the five requested owned files and **exit 0**. After the final test-assertion addition, formatting that test alone reported **unchanged; exit 0**. The whitespace check returned **no output; exit 0**.

### Self-review and handoff

Read the complete owned code/test diff after formatting. Confirmed that physical calculation inputs are unchanged; companion rows are explanation-only; baseline counters come from the exact linked immutable snapshot; settled-history filtering does not erase published comparisons; and the optional typed interval extension preserves the historical read contract. Existing partial preparation, direct dispatch, combo/modifier, cancellation/return, private access, amendment, attribution, and publication tests all remain green.

I1 and I2 are addressed and ready for the parent's scoped rereview. Existing Task 4 authorization/replay and explicit-version-rebuild obligations remain as documented above. The fix commit SHA is supplied in the handoff; only the six paths listed in this round are committed.

## Fix round 2 of 5 — recording frontier versus attributed physical timing

Reviewed head: `cfddcd7f94c057bbc92651fcfc72a440e4e35397`. The runtime reset removed the original implementer and reviewer before the latter wrote its final round-1 document. `inventory_task_3_recovery` read the persisted task brief, initial and round-1 reports, original review, recovered reviewer messages, integration contracts, repository directives, pertinent installed Next data-security/DAL guidance, and the receiving-code-review/TDD guidance. The parent accepted the recovered Important finding; no new architectural decision was necessary.

### Confirmed finding and fix

Round 1 correctly discovered missing execution evidence and excluded unchanged settled history, but used the complete subject comparison member set when comparing frozen reservation counters. Explicit physical timing attribution can include a movement recorded before A or after B, while those counters describe only changes between the recording frontiers. The same conflation also affected the reader's missing-consumption discovery.

The fix adds optional `CountSaleIntervalEvidence.recordedMovementIds`. New comparisons populate it with subject-scope ledger rows satisfying the exact bigint recording interval `A < sequence <= B`, independently of administrative physical timing. Existing `movementIds` retain comparison membership, including attributed or timing-excluded rows. The counter verifier uses the recording set; the reader independently uses the same exact frontier to determine whether frozen consumption increased beyond recorded consumption. No snapshot, physical arithmetic, movement classification, document, permission, database schema, or ledger writer changed.

The private evidence adapter explicitly preserves the optional field. Published version-1 evidence without it remains readable. The pure verifier's compatibility path retains the former member-set behavior when callers provide older evidence; persisted historical comparisons are read, not silently recalculated. Public builder/query signatures are unchanged. `review-queries.ts` changes only one optional Zod field and is ready for Task 4's separate query integration after this commit.

### Behavioral regressions

Three real-service database cases cover the distinction:

1. **Early-recorded dispatch:** receipt10, real dispatch2 recorded before A, reviewed A physically10, B physically8. An audited attribution assigns that dispatch to A→B. Frozen consumed counters are2 at both cuts. The revised comparison is conclusive with physical net−2, expected8, observed8, period difference0 and book adjustment0; its recording member set is empty. The earlier comparison and original ledger row remain identical.
2. **Late-recorded dispatch:** reviewed A physically8 while the recorded allocation is still unconsumed; real dispatch2 then records before B8. An audited `covered_by_observation` attribution establishes that A already included the physical dispatch. Counters change0→2, the recording set retains the dispatch, and physical net is0. The revised comparison stays conclusive with no artificial mismatch. This compatibility case was already green before the fix and protects the opposite direction.
3. **An old attributed dispatch cannot hide a genuinely missing new movement:** a real partial dispatch2 records before A10. Historical incomplete evidence then increments consumed counters2→4 and retains a second delivery event for2 without a ledger row. B declares6, and the earlier dispatch is physically attributed to A→B. Before the fix, its quantity masked the missing recording and falsely produced conclusive coverage. After the fix, physical net remains exactly−2 and difference−2, but the second event is recovered with explicit ambiguous timing and both consumption-mismatch limitations. No missing physical quantity is manufactured.

These cases use the existing submitted-observation fixture and real sales/fulfillment/receipt services. The incomplete historical execution is represented by schema-valid retained rows, as in the original I1 regression; it does not claim that today's atomic writer produces partial history. No guard, constraint, trigger or shared fixture was weakened.

### Commands and observed output

1. **RED**, before any production edits:

   ```sh
   node node_modules/prettier/bin/prettier.cjs --write tests/inventory-count-sales.integration.test.ts
   DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-sales.integration.test.ts -t 'dispatch counter coherence|attributed old dispatch'
   ```

   At15:39:02 UTC: **2 failed,1 passed,15 skipped; exit1;6.81s**. The early-recorded case returned provisional/incomplete with `sale_reservation_consumption_mismatch` instead of conclusive/complete/empty limitations. The missing-new-movement case returned conclusive/complete instead of provisional/incomplete. Both reached their intended assertions; the mirrored late-recorded case passed.

2. **Focused GREEN**, after the three-module fix and explicit persisted recording-set assertions:

   ```sh
   node node_modules/prettier/bin/prettier.cjs --write src/modules/inventory-counts/comparison.ts src/modules/inventory-counts/sales-evidence.ts src/modules/inventory-counts/review-queries.ts tests/inventory-count-sales.integration.test.ts
   DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-sales.integration.test.ts -t 'dispatch counter coherence|attributed old dispatch'
   ```

   At15:39:48 UTC: **3 passed,15 skipped; exit0;6.70s**. The two attributed cases additionally round-trip the new evidence through `getCountReview`, retain their earlier immutable comparison rows, and verify the ledger rows are unchanged.

3. **Final whole Task3 focused regression**, run once after GREEN:

   ```sh
   DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_ALLOW_TEST_MIGRATIONS=disposable-only node node_modules/vitest/vitest.mjs run tests/inventory-count-sales.integration.test.ts tests/inventory-count-comparison.test.ts tests/fulfillment-quantities.unit.test.ts
   ```

   At15:40:30 UTC: **3 files passed,57 tests passed; exit0;9.78s** —34 pure Task3,18 disposable DB Task3,5 existing fulfillment cases. This retains both original I1/I2 regressions and all existing physical arithmetic, attribution, historical composition, partial execution, privacy, lineage and publication checks. No production or test edits followed this run.

4. **Scoped lint and isolated typecheck:**

   ```sh
   node node_modules/eslint/bin/eslint.js src/modules/inventory-counts/comparison.ts src/modules/inventory-counts/sales-evidence.ts src/modules/inventory-counts/review-queries.ts tests/inventory-count-sales.integration.test.ts
   node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false --project /tmp/kybo-count-task3-tsconfig.json
   ```

   Both completed with **no diagnostics**, grouped command **exit0**. The temporary TypeScript scope is the same as the earlier Task3 report. No global or unrelated package-wide suite was run.

5. **Whitespace and self-review:**

   ```sh
   git diff --check -- src/modules/inventory-counts/comparison.ts src/modules/inventory-counts/sales-evidence.ts src/modules/inventory-counts/review-queries.ts tests/inventory-count-sales.integration.test.ts
   ```

   **No output; exit0.** Read the complete source and test diff after formatting. The change has four code/test paths: three existing modules plus the DB integration test. The pure test file, schema, migration, access, capture and Task4/Task8 work remain untouched. Only this report was appended after verification.

### Handoff

The new Important regression is addressed, including the opposite timing direction and preservation of missing-consumption detection. No known Task3 correctness concern remains in this fix; independent scoped rereview is the final gate. The commit SHA is supplied in the handoff. Task4 may then take `review-queries.ts`; the optional evidence field and public service signatures are final for this round.
