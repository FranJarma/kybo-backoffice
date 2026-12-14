# Task 5 — HTTP contract for Task 6

Base path: `/api/inventory/daily-controls`. Every response is `private, no-store` JSON. Every mutation requires the configured same-site Origin and JSON content type. The actor and branch come from the authenticated operational context. Route identifiers must be omitted from bodies, even when they match; unknown properties and repeated/unknown query parameters are rejected.

Command responses retain `{result, operationId, replayed}`. GET responses are the DTO directly. All domain request bodies below are the existing source schema with `sessionId` (and path `entryId`) omitted. Include a UUID `requestId` for every command. A transport retry after an unknown outcome keeps its exact key and payload. A new physical/action intent uses a new key.

| Method/path | Body or query | Result / access |
| --- | --- | --- |
| GET `/` | No query | `CountCaptureIndex`: timeZone, schedule, settingsRevision, current, pendingRecounts, history. Personal manager/admin. |
| POST `/` | `{requestId,expectedSettingsRevision}` | `ensureOpeningSession` envelope. Personal manager/admin. |
| GET `/[id]` | No query | `CountCaptureDTO`, authorized assigned/own declaration. |
| PATCH `/[id]` | `action: declaration` + saveCountDeclaration fields; `action: revalidate` + validateCountSession fields; `action: refresh_scope` + refreshCountScope fields | Existing neutral command envelope. |
| POST `/[id]/entries/[entryId]` | `action: start` or `action: save` + matching capture schema fields | Start returns stockToken/revisions; save returns neutral capture outcome. |
| POST `/[id]/submit` | `{requestId,expectedRevision,expectedManifestRevision}` | Neutral submission envelope. |
| POST `/[id]/corrections` | `{requestId,entryIds,expectedRevision,reason}` | Neutral `{result:{sessionId,status:requested},operationId,replayed}`. Manager may only request their own declarations. |
| GET `/reviews` | Optional `dateFrom`, `dateTo`, `itemId`, `branchId` (must equal authorized branch) | `CountReviewListDTO`, admin only. |
| GET `/[id]/review` | No query | `CountReviewDetailsDTO`, admin only. |
| POST `/[id]/review` | `action: record`, `assign`, `amend`, `recount`, or `timing` plus the corresponding Task4 service fields | Private command envelope, admin only. |
| GET `/[id]/reconcile` | Required single `observationId` UUID | `CountReconciliationPreview`, admin only. |
| POST `/[id]/reconcile` | `reconcileCountObservation` fields excluding sessionId | Private reconciliation envelope, admin only. |
| GET `/settings` | No query | `CountSettings`, admin only. |
| PATCH `/settings` | Existing `countSettingsSchema` body | Command envelope whose result is `{branchId,revision,mode}`, admin only. Refresh GET for the complete current policy. |
| GET `/overrides` | No query | `CountOpeningStatusDTO` including current pending/overdue state without a session, admin only. |
| POST `/overrides` | `{requestId,expectedSettingsRevision,openingDate,validUntil,reason}` | Task7 override command envelope, admin only. |
| GET `/capabilities` | No query | `{canAdjustCount:boolean,canAdjustOpening:boolean}` for existing inventory controls; no settings/analysis fields. |
| GET `/options` | No query | Admin-only `CountOptionsDTO`: `{branchId,items:[{id,code,name,baseUnit,archived}],locations:[{id,name,archived}],assignees:[{id,name}],actors:[{id,name}]}`. Complete active catalog plus archived branch stock identities, active/relevant branch locations; eligible personal managers and admin self are separate from historical authors (including inactive accounts). No account internals. |

`action` values above are literal strings. Domain field shapes are defined by the installed commands/scope/review/reconciliation/validation exports and Task2/4 reports. Revisions are distinct: entry `expectedRevision` + session `expectedSessionRevision` for row commands; session `expectedRevision` for declaration/submit/assignment/recount; observation `expectedRevision` for review/amend/reconcile. Required private `expectedReviewSequence` comes from the fresh private detail/preview, never a guessed zero.

`recount_required` is a successfully committed invalidation. Its **same envelope** is returned with HTTP409. Read `result.capture`, preserve unrelated text, and request a new explicit measurement; never treat409 as rolled-back state. Other errors are `{error,code}` using the domain status. Missing schema/provider failures use a neutral503, never raw SQL.

Limits: capture mutations20,000 bytes; settings/review/reconciliation/corrections128KiB. This byte bound permits hundreds of legitimate item scopes without introducing a100-row cap. The domain's existing array bounds still apply. GETs accept only the documented filters.

Current phase: implemented and verified; see task-5-report.md for exact PGlite/native PostgreSQL evidence and remaining independent review/integration gates.
