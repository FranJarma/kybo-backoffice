# Category photos, ordered data and URL state Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Deliver the approved category photo editor, alphabetical entity controls and tables, and restorable tabs/search filters throughout Kybo.

**Architecture:** A small typed query adapter uses Next.js search parameters and native History without remounting workspaces. Screens own their allowed values and existing business state. Database ordering precedes pagination; category images extend existing media ownership and cleanup.

**Tech Stack:** Next.js 16.3.6, React 19.3.0, TypeScript 6.0.3, Drizzle/PostgreSQL, Vitest, Playwright, pnpm 10.33.2, Node 24+.

**Spec:** `docs/superpowers/specs/2026-11-30-catalog-ordering-url-state-design.md`, approved by Francisco: “Vamos con los cambios”.

**Execution order:** 1, 2, 5, 4, 3, 6. Tasks 3–5 share no dependency beyond Task 1; serial reviews preserve shared-file consistency.

## Global Constraints

- Reuse `src/components/ui/search-combobox.tsx` for searchable relations and keep order entry inline.
- Preserve existing names, prices, recipes, category hierarchy, POS card colors, default photos and commercial manual card order.
- URL changes preserve unrelated keys and hashes, support reload and Back/Forward, and never submit, cancel, discard or confirm business operations.
- Query keys: `selectedTab`, `dateFrom`, `dateTo`, `dateRange=all`, `status`, `origin`, `q`, `offset`, `sort`, `direction`, existing `account`/`table`, contextual `record`/`editorTab`; secondary tab groups use distinct keys.
- Name A–Z is the default for textual options and entity tables; transactions use newest creation first; semantic numeric/work sequences retain their order.
- Photo uploads remain JPEG/PNG/WebP up to 4 MB and require save to publish. Live category images must survive media cleanup and be readable by other authorized users.
- No live production writes for tests. Existing Vercel previews share the production database.
- Do not add runtime dependencies or unilaterally restructure existing large components.

## Review Focus

- A delayed search update racing a tab change must preserve the latest tab, other filters and hash (Task 1).
- Browser history while sale detail, append mode or a pending payment exists must retain the draft and operation state (Task 2).
- Deep links into lazily mounted or permission-dependent tabs must load the actual selected panel and keep unauthorized views inaccessible (Task 3).
- Ordering a paginated set must order the complete filtered set before slicing and preserve manual order mutations (Task 4).
- Image detach, concurrent claim and cleanup must not delete or reassign a photo still used by a product or category (Task 5).

## File structure

- Shared query codecs/patching: `src/lib/query-state.ts`; React adapter: `src/components/ui/use-query-state.ts`.
- Sales range/query validation: `src/modules/sales/list-filters.ts`; integrate existing history, manager, page and list service.
- Other tab/query integrations stay beside their existing managers; shared contextual helper only if repeated behavior justifies it.
- Shared label comparison: `src/lib/name-order.ts`; sortable native select: `src/components/ui/select.tsx`; retain combobox component.
- Entity SQL order parsing/expressions beside catalog service; existing managers expose valid column sorting and manual mode.
- Category media ownership helper beside existing `src/modules/catalog/product-fields.ts`; extend existing media service/schema rather than replacing it.
- Tests reuse existing PGlite fixtures and isolated browser fixtures. Each task adds meaningful tests of actual public behavior.

### Task 1: Shared URL state adapter

**Files:** Create `src/lib/query-state.ts`, `src/components/ui/use-query-state.ts`, `tests/query-state.test.ts`, `tests/query-state-browser.test.ts`; add a focused fixture under `tests/helpers` if needed.

**Interfaces:**
- Produces `QueryCodec<T>`, `queryString(defaultValue?)`, `queryEnum(values, defaultValue)`, `queryInteger(defaultValue?, max?)`, and `patchQuery(search, updates)` for pure decoding/serialization/merge.
- Produces `useUrlQuery(): { query, updateQuery(updates, mode?) }`, where updates map query keys to strings or null and mode is `push` or `replace`.
- Produces `useQueryState<T>(key, codec, options?): [T, Dispatch<SetStateAction<T>>]` with options for history mode and reset keys; setters read the latest URL before patching.
- Consumers: Tasks 2–4. Screen defaults/permissions stay in each screen; the adapter does not cache form fields.

- [x] Write tests for preserving unknown parameters/hash, deleting owned keys, invalid enum/integer values and duplicates, no-op updates, and functional setters against current URL.
- [x] Run `pnpm exec vitest run tests/query-state.test.ts tests/query-state-browser.test.ts`; confirm missing adapter behavior fails first.
- [x] Implement the pure codecs and Next-compatible adapter, with `useSearchParams`/native History; document any narrowly justified signature refinement in the report.
- [x] Browser-test reload-equivalent initial query, Back/Forward, two independent filter controls and a delayed search racing tab changes. Use real React and the actual adapter; assertions must observe URL and rendered selection.
- [x] Run focused tests and TypeScript, then commit only task files as `feat: share typed URL query state`.

### Task 2: Sales history date range and URL navigation

**Files:** Create `src/modules/sales/list-filters.ts`, `tests/sales-list-filters.test.ts`, `tests/sales-history-query.test.ts`; modify `src/components/sales/history.tsx`, `src/components/sales/sales-manager.tsx`, `src/app/(selling)/sales/page.tsx`, `src/modules/sales/service.ts`, and relevant sales API/tests.

**Interfaces:**
- Consumes Task 1's query adapter.
- Produces a validated sales-list filter contract for `dateFrom`, `dateTo`, `status`, `origin`, `q`, `offset`, with legacy `date` compatibility and explicit all-date mode.
- `SaleHistory` derives its filters/pagination from the URL; SalesManager's selected workspace and account context react to direct links and history navigation.

- [x] Test inclusive date ranges using real sales list queries with rows before, at and after both endpoints; test legacy `date`, invalid calendar dates, reversed range and ambiguous old/new fields.
- [x] Run focused tests and observe the expected single-date limitation before implementation.
- [x] Implement range validation and predicates over `businessDate`, retaining creation-descending default order and branch visibility. Default dates come from the branch timezone; all-date mode remains explicit.
- [x] Replace the single date field with From/To controls. Keep local incomplete input validation without silently widening results. Restore status/origin/search/offset and reset offset atomically on changes.
- [x] Integrate selectedTab `new`/`history` and existing account/table, replacing whole-URL resets. Preserve saved drafts, next customer behavior, detail return, pending-operation locks and catalogue cache.
- [x] Extend real component browser tests for direct history links, filter edits, reload, Back/Forward and detail open/close with an existing cart. Check range controls at mobile/tablet widths.
- [x] Run focused sales/POS regression tests and TypeScript; commit as `feat(sales): restore history filters and date ranges from URL`.

### Task 3: Apply URL navigation to all existing tabs and their query filters

**Files:** Modify tab owners `src/components/attendance/manager.tsx`, `branches/workspace.tsx`, `cash/manager.tsx`, `daily-operations/manager.tsx`, `finance/expenses-manager.tsx`, `inventory/purchases-workspace.tsx`, `inventory/transfers-manager.tsx`, `inventory/inventory-manager.tsx`, `production/production-manager.tsx`, `catalog-manager.tsx`, `recipes/recipes-manager.tsx`, `recipes/modifier-editor.tsx`, `staff-work/personal.tsx`, `preparation/board.tsx`; modify their existing child filter owners and page initial-query props when needed. Create `tests/workspace-query-navigation.test.ts` and a browser integration test/fixtures for representative deferred and contextual tabs.

**Interfaces:**
- Consumes Task 1's adapter; does not change its contract without notifying the controller.
- Produces URL-driven navigation/filter state in each listed screen, preserving existing IDs and API filters. Primary key is selectedTab; nested contexts use editorTab/workTab/stage.
- Contextual editors use record UUID or record=new; a URL never creates or saves an entity.

- [x] Build a coverage table from every listed component's actual tab IDs, query filters and permission checks. Test direct-selected deferred panels, forbidden/unknown tabs and contextual record links before edits.
- [x] Run focused tests and capture missing restoration behavior.
- [x] Migrate primary tabs and their existing query filters atomically; initialize visited sets from decoded selection and handle history-driven changes. Retain shared operation state and all guards.
- [x] Migrate inventory detail and product/item/recipe editor tabs with authorized existing-record lookup, record=new semantics, correct close cleanup, and without a query change discarding edited fields. Persist separate paginations with distinct keys where required.
- [x] Cover custom navigation in PersonalWork and preparation board (including mobile stage). Respect fixed-view embeddings with controls hidden and preserve existing sale/recipe/order deep links.
- [x] Browser-test at least a lazy primary tab, a role-dependent tab, a contextual existing editor and the board's nested selection with reload and Back/Forward. Scan role=tab, Tabs usages and custom aria-pressed navigation again to confirm coverage.
- [x] Run focused tests, TypeScript and targeted lint; commit as `feat: restore workspace tabs and filters from URL`.

### Task 4: Consistent option and entity table ordering

**Files:** Create `src/lib/name-order.ts`, `src/components/ui/select.tsx`, catalog list-order helper and `tests/name-order.test.ts`, `tests/catalog-list-order.test.ts`; modify `src/components/ui/combobox-options.ts`, `search-combobox.tsx`, `src/components/catalog-manager.tsx`, `src/modules/catalog/service.ts`, API list argument parsing, relevant recipe/modifier/directory list services, and every native select owner found in the approved inventory. Extend existing catalog integration/browser tests.

**Interfaces:**
- Consumes Task 1's query adapter for `sort` and `direction` and existing filter/pagination state.
- Produces `compareNames(a, b): number`, `sortByName<T>(rows, getName?, getId?): T[]` without mutating input and consistent Spanish alphabetical label ordering.
- Produces a native Select wrapper with default alphabetical text options, pinned placeholder/All/None, opt-out for numeric and semantic sequences, and unchanged native form/ref/disabled behavior.
- Catalog list service accepts whitelisted sort and direction; existing positional API callers keep compatible defaults. Explicit `sort=manual` preserves sortOrder for categories/products.

- [x] Test accents/case/ñ, stable ties, non-mutating options, pinned sentinels, and complete-set sorting with more than one API page. Test invalid sort keys and direction cannot reach SQL identifiers.
- [x] Run focused tests and capture incorrect default/manual-first ordering.
- [x] Implement shared comparators and label sorting for native selects plus SearchCombobox, including remote results and optgroups. Migrate every native select owner and explicitly mark semantic/numeric exceptions.
- [x] Implement name-ascending service defaults before pagination with stable ID ties. Keep POS lookup's manual commercial order, but ensure autocomplete/reference requests explicitly use name order.
- [x] Add clickable sortable headers (`aria-sort`) and equivalent mobile ordering to master lists. Persist sort/direction in URL and reset paging; only show reordering handles and enable drag/drop in manual mode.
- [x] Audit other master/transaction lists: masters by name, histories by creation descending, existing operational priorities/expiry/sequence preserved. Add focused behavior checks where defaults change.
- [x] Run affected combobox/catalog/inventory/recipes tests, browser sorting check, TypeScript and lint; commit as `feat: order entity options and tables consistently`.

### Task 5: Administrable category photos and Gaseosas image

**Files:** Modify `src/db/business-schema.ts`, `src/db/media-schema.ts`, add the next sequential SQL migration and journal metadata, `src/modules/catalog/validation.ts`, category media binding helper, `src/modules/catalog/service.ts`, `src/modules/media/service.ts`, `src/components/catalog-manager.tsx`, `src/components/products/photo.tsx`, `src/modules/sales/types.ts`, `product-lookup.ts`, `src/components/sales/category-presentation.ts`; add category/media tests and a genuine existing Kybo gaseosa asset if absent from git.

**Interfaces:**
- Catalog categories accept optional `imageAssetId`; absent retains automatic appearance. Sales lookup category metadata carries it and custom category photos override static representative sources.
- Media ownership distinguishes product/category, verifies uploader/current owner and deleting state, and cleanup checks all live references under lock.
- Category editor reuses PhotoEditor with category labels and automatic fallback preview. Cancel does not publish a draft upload.

- [x] Extend real database tests for category image create/replace/reset, optimistic revisions, creator/owner authorization, reuse conflicts, reads by a second authorized actor, cleanup and concurrent binding.
- [x] Run focused tests and capture current missing category-image support.
- [x] Add the additive migration, validation and transactional binding. Keep existing product bindings compatible and protect both owner kinds in readPhoto/cleanPhotos.
- [x] Extend lookup metadata and photo precedence; reuse PhotoEditor and show effective category thumbnails. Existing cards retain default photos/colors unless overridden.
- [x] Locate a genuine existing gaseosa image from Kybo's catalog/materials, add/reuse it as the Gaseosas automatic fallback tied to stable identity. No food combo substitute and no generated replacement unless requested.
- [x] Test customized image wins, reset restores automatic photo, save/cancel semantics and Gaseosas fallback. Validate migration in isolated PGlite/Postgres fixtures only.
- [x] Run affected media/catalog/POS tests, TypeScript and lint; commit as `feat: manage category photos and show soda imagery`.

### Task 6: Integration verification and reviewable delivery

**Files:** Update this plan's checkboxes, approved spec status and a concise evidence note `docs/verification-catalog-url-state.md`; fix only demonstrated integration defects in task files.

**Interfaces:** Consumes Tasks 1–5 and produces a tested branch/draft PR update, without merging production.

- [x] Run the whole Vitest suite once after integration, capture failures by name and distinguish environment/pre-existing issues from regressions. Run typecheck, targeted lint, Prettier check and production build using dummy isolated environment settings.
- [x] Perform one bounded mobile/tablet visual check of sales range, category photo editor and mobile sort. No live business mutations.
- [ ] Obtain fresh whole-branch review against approved spec, plan, ledger and complete diff. Fix Critical/Important findings with regression tests and rerun affected checks.
- [ ] Record scope, exact validation and any remaining limitation, commit scoped changes, and publish the exact branch through the existing draft PR or a successor if PR22 was merged meanwhile. Inspect preview deployment status and return its URL when ready.
