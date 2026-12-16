# G08 integration — Audit, compliance & retention

Bundle **G08** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): legal-hold governance;
auth-audit server filters/export/saved views; audit correlation + enrichment; retention policy
unification; access-governance completion.

Worktree `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`, HEAD `c34e7c23c`
(changes uncommitted). No manager or worker committed or pushed. Shared integration files listed in
section 4 were not edited by workers, with the noted exception that G07-owned
`packages/contracts/bff/modules/saved-views.ts` contains additive G08 registration (`accessAudit`).
Other bundles' files were not reverted.

## Slots and tables claimed

- **0303** `packages/schema/migrations/global/20261216010400_0303_audit_legal_hold_governance/migration.sql`
  — `audit_legal_holds` adds nullable `organization_id` (FK `organization(id)` ON DELETE CASCADE),
  `requested_by`, `approved_by`/`approved_at`, `rejected_by`/`rejected_at`, `rejection_reason`,
  `status text NOT NULL DEFAULT 'active'`; backfills `released` where `released_at` set,
  `approved_by/at` from `created_by/created_at` for active/released, `requested_by` from
  `created_by` then NOT NULL; checks `audit_legal_holds_status_check`
  (`pending|active|rejected|released`) and four-branch `audit_legal_holds_governance_check`; index
  `audit_legal_holds_org_scope_status_idx (organization_id, scope, status)`.
- **0304** `packages/schema/migrations/global/20261216010500_0304_auth_audit_filter_indexes/migration.sql`
  — `auth_audit_events_result_created_idx` on
  `(COALESCE(detail ->> 'result', 'success'), created_at DESC)` and
  `auth_audit_events_action_created_idx (action, created_at DESC)`.
- **0305** `packages/schema/migrations/global/20261216010600_0305_audit_correlation_enrichment/migration.sql`
  — nullable `correlation_id`, `request_id`, `traceparent` on `platform_audit_events` and
  `auth_audit_events`; partial indexes `<table>_<column>_idx` on each column `WHERE column IS NOT NULL`.
- **0306** `packages/schema/migrations/global/20261216010700_0306_retention_dry_run_trigger/migration.sql`
  — replaces `retention_enforcement_runs_trigger_check` with
  `CHECK (trigger IN ('scheduled', 'manual', 'dry_run'))`.
- **0307** `packages/schema/migrations/global/20261216010800_0307_access_governance_completion/migration.sql`
  — widens `authz_grant_conditions_kind_check` to
  `owner|environment|time|ip|cidr|ip-range|weekday`; creates `access_review_reminder`
  (`id`, `campaign_id` FK cascade, `requested_by`, `status`, `dependency`, `reason`, `created_at`)
  with status/reason/refused-dependency checks and index `access_review_reminder_campaign_created_idx`.
- Drizzle mirrors all columns/checks/indexes in `packages/schema/src/global/platform/{retention,platform-audit}.ts`,
  `packages/schema/src/global/identity/{audit,access-review,authz-grant-conditions}.ts`.
- Ownership registry entry still needed in `packages/schema/src/ownership/table-ownership.ts` near
  `access_review_event: 'bff'` (line ~443): `access_review_reminder: 'bff',`.
- Global barrels already export: `packages/schema/src/global/identity/index.ts` star-exports
  `access-review`; `packages/schema/src/global/platform/index.ts` exports `retention` and
  `platform-audit`; `global/identity/authz.ts` re-exports `authz-grant-conditions`. Identity service
  barrel `packages/schema/src/service/identity/index.ts` has no access-review tables today and needs
  no edit (`access_review_reminder` is owned by `bff`).
- Migrations are already in tree; `src/global-migrations.spec.ts` and
  `src/global/platform/g08-migrations.spec.ts` pass.

## What is real

### 1. Legal hold governance (F1)

- Contract `platformAuditLegalHoldSchema` adds `organizationId`, `requestedBy`, `approvedBy/At`,
  `rejectedBy/At`, `rejectionReason`, `status`, derived `active` (status active && unreleased).
  Create body adds optional `organizationId`; `holdCreate` always persists `status:'pending'`.
- Endpoints: `holdCreate` POST `/audit/holds`; `holdApprove` POST `/audit/holds/{id}/approve` body
  `{reason?}`; `holdReject` POST `/audit/holds/{id}/reject` body `{reason}`; existing `holdRelease`
  POST `/audit/holds/{id}/release`; list query `{organizationId?, scope?, active?}`.
- Dual control: requester cannot approve/reject own hold → `PlatformAuditLegalHoldForbiddenError`
  (403); service rejects non-pending decisions and non-active releases with existing
  `PlatformAuditLegalHoldInvalidError` / `PlatformAuditLegalHoldNotFoundError` /
  `PlatformAuditLegalHoldReleasedError` (409).
- Scope visibility: writes require platform `superAdmin|admin`; `superAdmin` any org; `admin` only
  platform-wide or orgs in `actor.organizationIds` (controller loads memberships from identity
  organization list, fail-closed `[]`). List: platform-wide holds visible; org holds visible to
  `superAdmin` or members of that org, others hidden. Request audit rows
  `legal-hold.requested|approved|rejected|released`.
- Prune matchers only honor `status='active' && released_at IS NULL` (platform repository SQL and
  identity `AUTH_AUDIT_HOLD` fixed); pure matcher `legalHoldIsActive`/`holdCoversEvent` aligned.
- Dashboard `audit/_components/retention-section.tsx`: org column, status + decision summary,
  approve/reject sheets (reject reason required), release sheet, create-hold organization id input
  and pending note; model helpers in `domains/platform-audit/model.ts`.

### 2. Auth audit server filters, export & saved views (F2)

- Identity contract `auditFiltersSchema` adds `group` (`sign-in|created|changed|removed|other`),
  `resource` (`people|roles|invitations|keys|sessions|other`), `outcome` (`success|refused`),
  `from`/`to` ISO datetimes (inverted window rejected), `correlationId`, `requestId`, `traceparent`
  (bounded 200); row gains nullable correlation fields. List/export share filters and parity.
- Identity repository pure `actionGroupOf`/`resourceOf` + SQL predicates; outcome
  `COALESCE(detail->>'result','success')`; export CSV only (server-side, row cap + `truncated`).
- BFF `accessAuditFiltersSchema` widened with same filters and coercion/validation;
  `access-audit.service.ts` forwards all non-empty filters to identity list/export;
  `access.mapper.ts` `toAuditEntry` carries `correlationId`/`requestId`/`traceparent`.
- Saved-view contract registers screen `accessAudit` with allowed keys
  `['action','actorId','targetId','group','resource','outcome','range','from','to']` (screen id is
  camelCase `accessAudit`; G07-owned saved-views file modified additively).
- Dashboard `app/(app)/access/audit/page.tsx` now uses server filters and server CSV export
  (single Export button calls `exporter.mutate(serverFilters)`); `SavedViewControls
screen="accessAudit"` replaces the old localStorage saved-filter UI. Local pure helpers
  `auditServerFilters` and `auditCorrelationFields` in `domains/access-extras/model.ts`; old
  localStorage saved-filter/export helpers removed from that model. Detail sheet renders correlation
  fields via `auditCorrelationFields`; copy in `domains/access-extras/audit-copy.ts`.

### 3. Audit correlation & enrichment (F3)

- Schema columns/indexes per 0305; `platform_audit_events` correlation columns are stored on insert
  but excluded from the hashed canonical event (`hashPlatformAuditEvent` input unchanged).
- Identity `AuditService.record` reads `x-correlation-id` (falls back to `x-request-id`),
  `x-request-id`, and `traceparent` (valid W3C lowercase hex regex else null; max 200 chars); every
  `AuditService.record` call propagates. Repository/appends store fields on `auth_audit_events`.
- BFF platform audit: `platform-audit.correlation.ts` exports `normalizeAuditCorrelationValue`
  (bounded `AUDIT_CORRELATION_MAX=200`) and `normalizeAuditTraceparent` (W3C regex, max 400);
  interceptor `extractAuditCorrelationHeaders` feeds `recordQuietly`/append on every mutating route
  it records. Explicitly recorded paths include hold approve/reject (`isExplicitlyRecorded` regex
  `/audit/holds/[^/]+/(approve|reject|release)`).
- Platform contract filter adds `correlationId`/`requestId`/`traceparent` (max 200/200/400) and
  event fields; repository applies equality filters; service validates/normalizes on append; export
  CSV includes the three columns.
- Dashboard platform audit page toolbar has correlation/request/trace inputs; URL params
  `correlation`, `request`, `trace` added to existing `/audit` `route.info.ts`; detail sheet shows
  plain id fields (no trace cross-link URL).
- G07-owned saved-view `audit` allowlist keys do **not** include correlation/request/trace, so
  applying a saved view clears those three fields (`onApply` sets `''`). Optional follow-up: add keys
  to `audit` allowlist.
- Producer note: no runtime deployment workflow/event producer edits were made. Identity
  `AuditService.record` and BFF `PlatformAuditInterceptor` already propagate headers; if primary
  wants request-event producers (`apps/api/tier/runtime/src/modules/deployment/**`) to carry
  correlation, that is a follow-up. Existing request-event `request_id` is unchanged.

### 4. Retention policy unification (F4)

- Runtime requests: repository `readRetentionPolicy()` reads
  `retention_policies.request_events`; `resolveRequestRetention` defaults to 7d/20k, disabled parks
  all deletes (including row cap), invalid days or non-null `retentionHours` is `usable:false` so no
  deletion, non-positive `maxRows` falls back to `REQUEST_EVENT_MAX_ROWS`. Collector resolves policy
  each prune (read failure logs warning and skips prune); read service reports persisted days
  best-effort, documenting that disabled/invalid cannot be expressed by the runtime requests source
  contract (reports default values; pruning still honors the policy).
- Docker: `DockerRuntimeActivitiesStore.retentionPolicy()` reads
  `retention_policies.docker_activity` first (disabled parks; invalid/unusable fails with no delete),
  falls back to legacy `docker_event_log_policies` id then 7-day default; scheduler logs `source` and
  skips disabled/unusable policies.
- BFF `BFF_RETENTION_SCOPES`/`bffRetentionScopeSchema` cover all 8 scopes: `platform_audit`,
  `auth_audit`, `runtime_logs`, `metric_samples`, `metric_rollups`, `docker_activity`,
  `request_events`, `log_drain_deliveries`.
- `auth_audit` delegates to identity `audit.retentionEnforce` (new identity contract POST
  `/audit/retention/enforce` input `{dryRun?: boolean}` output `{run}`), gated `requireAuth` +
  `Audit.can('export')`; identity writes only the enforcement ledger row (no audit-trail row).
  Identity scheduler supports triggers `scheduled|manual|dry_run`, dry run counts
  eligible/blockedByHold with no delete/checkpoint and returns persisted ledger row. BFF disabled
  auth policy is local no-op success; invalid local policy records failed ledger row; identity call
  failure records degraded row with `notChecked:['auth_audit:auth_audit_events']`.
- `runtime_logs`: disabled policy local no-op; otherwise persisted degraded run with typed refusal
  `notChecked:['runtime_logs:runtime_logs']`, null counts and error
  `runtime_logs_owner_unavailable: ...` (no fake deletion counts; G02 runtime observability retention
  owner is not exposed).
- Dry run: `retentionEnforce` accepts `{scope?, dryRun?: boolean}` and `retentionEnforceAll` accepts
  `{dryRun?: boolean}`; ledger trigger `dry_run`, prunable scopes count via `countScopeBefore` and
  delete zero rows; contract `retentionEnforcementRunSchema.trigger` includes `dry_run`.
- Dashboard retention section: Dry run button, outcomes show trigger badge/eligible and `—` for
  null counts/notChecked, runtime_logs degraded copy, policy editor lists all 8 scopes.

### 5. Access governance completion (F5)

- Identity grant conditions widened to 7 kinds in schema/contracts/evaluator:
  `roleGrantConditionKindSchema` includes `cidr|ip-range|weekday`; exact params
  `cidr:{cidr}` canonical IPv4/IPv6 network with zero host bits,
  `ip-range:{from,to}` same-family inclusive IPv4/IPv6, `weekday:{days:number[]}` non-empty unique
  integers 0..6 UTC (0=Sunday). Fail-closed outcomes: missing request fact `missing-request-fact`;
  invalid `facts.ip` or out-of-range `condition-not-met`; malformed params/unknown kind
  `unknown-condition`. Summaries added (`cidr …`, `ip-range from–to`, `weekday Sun, Mon`). BFF
  access contract condition enums widened; BFF `access-roles.service.ts`/`access.mapper.ts` types
  widened; dashboard `template-model.ts` `grantConditionParams` sends
  `cidr`/`{from,to}`/`{days}`, and `assignment-editor.tsx`/`access-preview-panel.tsx` add inputs with
  `condition-copy.ts`. `permission-resolver.service.ts` remains fail-closed (comment only: skips all
  conditioned grants).
- Revoke rank matrix in `RoleService.unassign`: platform/node/global grants require strict platform
  role rank (`assertPlatformRevokeRank`); project grants use `projects.ownerId`/collaborator ladder
  owner 3, maintainer 2, deployer 1, member 0 (viewer normalized 0) via `projectRankContext`;
  environment resolves project via `ProjectAccessService.environmentProjectId`; service via
  `services.project_id`; group uses full `groupRankChain` (cap 64, missing/cycle/depth fail closed),
  strict group rank, implicit owner from chain `ownerId`/project owner, role-subject grants matched
  `[actor.role]`; external `project_collaborator`/`group_grant` inspected with `findExternalGrant`
  before delete. Platform `superAdmin` is the only cross-scope override; platform `admin` gets no
  bypass and still needs rank. Reuses typed `RoleForbidden` from `role.errors.ts`. BFF access-review
  surfaces identity refusal as item `applyError`/partial completion while campaign stays active.
- Deep/complete group snapshot: `traverseGroupSubtree` in `access-review.rules.ts` BFS with no depth
  cap, seen guard for cycles/duplicates, cross-project child skipped, cap
  `MAX_PROJECT_GROUP_SNAPSHOT_GROUPS = 10_000` returns `truncated:true`; repository throws explicit
  truncation error instead of silently truncating; grant query chunked (`GROUP_SNAPSHOT_BATCH=1_000`).
- Reviewer capabilities: directory `canReview`/`reviewBlockedReason` computed from live member role
  via `reviewerCapabilityOf` (owner/admin capable; reason
  `Reviewers need an organization owner or admin role.`); `decide`/`complete`/`retry`/`cancel`/
  `remind` require campaign reviewer + live capability (`AccessReviewReviewerCapabilityError`,
  forbidden); `create` still accepts any known member.
- Reminders: new contracts `accessReviewContract.reminders` GET `/access/review/{id}/reminders`
  output `{items}` and `accessReviewContract.remind` POST `/access/review/{id}/remind` body
  `{message?}` output reminder; table `access_review_reminder`. BFF has no mail transport:
  `remind` requires active campaign + reviewer/capability, persists `status:'refused'`,
  `dependency:'mail_transport_missing'`, reason with manual path, then fails typed
  `AccessReviewReminderUnavailableError` (`dependency_missing` 424, fields
  `dependency`/`reason`/`reminderId`, `publicMessage` = reason). Never records `sent`; list returns
  oldest first; event table kinds unchanged.
- Dashboard review page: non-capable reviewer checkboxes disabled with reason; warning list for
  non-capable reviewers already on campaign; Send reminder button; persistent reminder attempts list
  showing refused status/dependency/reason; reminder hooks invalidate on error so refusal appears;
  model helpers `canAssignReviewer`, `reviewerBlockedReason`, `blockedReviewersOf`,
  `reminderStatusLabel`, `reminderDependencyNote`, `reminderRefusalReason`; copy in `review-copy.ts`.
- BFF access-roles/mapper additive shared-file edits confirmed: `access-roles.service.ts`,
  `access.mapper.ts`, `packages/contracts/bff/modules/access/access.ts`, plus identity
  `role.service.ts` `AssignInput`/`SimulateChange` widened. Other modified access files
  (`access.controller.ts`, `access-credentials.service.ts`, `access-directory.service.ts`) carry
  G06 changes, not G08.

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. Schema ownership registry

In `packages/schema/src/ownership/table-ownership.ts` near `access_review_event: 'bff'` (~line 443):

```ts
    access_review_reminder: 'bff',
```

No other schema barrel/service-barrel edit required: global barrels already export new tables and
identity service barrel intentionally excludes BFF-owned access-review tables.

### 2. OpenAPI snapshot / SDK / API reference regeneration

Regenerate BFF + identity OpenAPI snapshots, SDK (`packages/sdk/src/generated/*`), protocol
`openapi.json`/API docs after integration. New/changed surface:

- BFF: `audit.holdApprove` POST `/audit/holds/{id}/approve`, `audit.holdReject` POST
  `/audit/holds/{id}/reject`, `audit.retentionEnforce` input `dryRun`, `audit.retentionEnforceAll`
  input `dryRun`, legal-hold fields/status/organizationId, `audit` correlation filters/fields,
  `access.review.reminders` GET `/access/review/{id}/reminders`, `access.review.remind` POST
  `/access/review/{id}/remind`, access-audit filters/correlation fields, access review reviewer
  `canReview`/`reviewBlockedReason`, condition kinds `cidr|ip-range|weekday`, saved-view screen
  `accessAudit` + allowed keys.
- Identity: audit list/export filters (`group`/`resource`/`outcome`/`from`/`to`/correlation fields)
  and row correlation fields; new `audit.retentionEnforce` POST `/audit/retention/enforce` input
  `{dryRun?}` output `{run}`; role contract condition kinds widened.

### 3. Dashboard route registry

Existing `/audit` `route.info.ts` search schema gained `correlation`, `request`, `trace`; regenerate
route registry if its generator tracks search schemas (no new routes/pages added by G08).

### 4. Dashboard literal allowlist (11 stale entries)

`apps/dashboard/src/i18n/messages/literal-allowlist.ts` still lists stale literals for
`apps/dashboard/src/app/(app)/access/audit/page.tsx`. Delete these 11 entries (primary or an allowed
owner; G08 added no unlisted literals in edited TSX, using `.ts` copy modules):

- `"). Load older events to search further back."`
- `"Applies to loaded rows."`
- `"Delete the saved filter ${entry.name}"`
- `"JSON, the ${String(exportRows.length)} events shown"`
- `"Kind, resource, outcome and date filter the events loaded so far ("`
- `"Name for the current filters"`
- `"Nothing in the loaded events matches. Load older events, or widen the filters."`
- `"Nothing saved yet. Set the filters, name them and save: they stay in this browser."`
- `"Save current filters"`
- `"Saved filters"`
- `"Set at least one filter to save it."`

Current `coverage.spec.ts` fails only on other bundles' unlisted literals plus these stale entries.

### 5. Integration notes / optional follow-ups

- G08 saved-view screen is `accessAudit` (not `access_audit`) in G07-owned
  `packages/contracts/bff/modules/saved-views.ts`, modified additively; primary should keep that
  additive diff when regenerating.
- Optional: add `correlation`/`request`/`trace` to saved-view screen `audit` allowlist so applying an
  audit view preserves them (currently deliberately cleared).
- Optional: BFF `runtime_logs` owner port when G02 exposes retention enforce; until then persists
  degraded `runtime_logs_owner_unavailable` row.
- Org-scoped legal holds are governance/visibility boundary only: event matcher stays
  selector-based and audit event tables have no `organization_id`; platform audit org-hold creation
  uses identity organization list memberships for admin scope.
- External check notes: identity `authz-declarations.spec.ts` passed; identity
  `route-guards.spec.ts` failure is pre-existing unguarded runtime-app controller (other bundle);
  `check-contract-errors.ts` OK (2004 procedures); `check-access-requirements.ts` OK (47 legacy
  exceptions); `check-service-surface-parity.ts` OK; `check-contract-implementations.ts` has
  pre-existing unrelated `service-observability` failure.

## Degraded paths and typed refusals

- **Reminders**: BFF has no mail transport → `remind` persists refused
  (`mail_transport_missing`, manual path) then fails `AccessReviewReminderUnavailableError`
  (`dependency_missing` 424); never `sent`.
- **`runtime_logs` retention**: persisted degraded ledger row with `notChecked:['runtime_logs:runtime_logs']`,
  null counts, error `runtime_logs_owner_unavailable: ...`; no fake zero.
- **`auth_audit` retention**: disabled policy local no-op; invalid local policy failed ledger row;
  identity call failure degraded row `notChecked:['auth_audit:auth_audit_events']`.
- **Runtime requests retention**: malformed stored policy (`invalid days` or non-null
  `retentionHours`) is unusable and deletes nothing; disabled parks all deletes; read contract cannot
  express disabled/invalid (reports default window, prune still honors). Policy read failure logs and
  skips prune. Requests read contract limitation documented.
- **Docker activity retention**: unified policy disabled parks, invalid/unusable fails with no delete;
  falls back legacy `docker_event_log_policies`, then 7-day default.
- **Legal holds**: self-approval/self-rejection and cross-org/non-admin refusal
  `PlatformAuditLegalHoldForbiddenError`; invalid state/reason/subject
  `PlatformAuditLegalHoldInvalidError`; missing `PlatformAuditLegalHoldNotFoundError`; double release
  `PlatformAuditLegalHoldReleasedError`.
- **Access review reviewer capability**: non-capable live member refused with
  `AccessReviewReviewerCapabilityError` (forbidden) on decide/complete/retry/cancel/remind;
  non-reviewer `AccessReviewNotReviewerError`; create still validates only known members.
- **Role revoke rank**: `RoleForbidden` (reused) for rank ceiling, missing/unresolved scope,
  cyclic/missing/depth-exceeded group chain, and external grant rank; `superAdmin` only cross-scope
  override.
- **Permission resolver**: conditioned grants are skipped fail-closed (`SEC-069`; all 7 kinds).
- **Access-review apply**: identity refusal becomes item `applyError` + `partial` outcome; campaign
  stays active.

## Validation actually run

Targeted specs only (workers/manager; no `tsc`/build/lint/root-wide suite):

- `packages/schema`: `src/global-migrations.spec.ts` + `src/global/platform/g08-migrations.spec.ts`
  → **2 files / 17 tests passed**.
- `apps/api/tier/identity`: audit specs **3 files / 29 tests**; role specs **6 files / 119 tests**
  (combined **9 files / 148 tests**) passed.
- `apps/api/tier/bff`: platform-audit **13 files / 189 tests**; access-review + access-audit
  **4 files / 101 tests** passed.
- `packages/contracts/bff/modules/access/access.spec.ts`: **6 tests passed**; identity
  `packages/contracts/identity/modules/audit/index.spec.ts`: **3 tests passed**.
- Runtime requests/docker specs: **5 files / 59 tests passed**.
- Dashboard model specs: **4 files / 65 tests passed**.
- Gate scripts: `check-contract-errors` OK (2004); `check-access-requirements` OK (47 legacy);
  `service-surface-parity` OK; identity `authz-declarations.spec.ts` passed. Identity
  `route-guards.spec.ts` failure is pre-existing unguarded runtime-app controller (other bundle);
  `check-contract-implementations` failure is pre-existing unrelated `service-observability`.
- Formatting: `bun x prettier --write` on touched G08 files only (SQL migrations excluded).
- Coverage caveat: dashboard `coverage.spec.ts` currently fails only on other bundles' unlisted
  literals plus the 11 stale allowlist entries listed above.

## Blockers / primary follow-ups

1. Add `access_review_reminder: 'bff'` to `packages/schema/src/ownership/table-ownership.ts`;
   rebuild schema package declarations.
2. Delete the 11 stale literal-allowlist entries for `access/audit/page.tsx`; rerun coverage.
3. Regenerate BFF + identity OpenAPI snapshots, SDK types/client, API reference manifest/docs; check
   route registry after `/audit` search-schema change.
4. Optional: saved-view `audit` allowlist gain `correlation`/`request`/`trace`; `runtime_logs` owner
   port when G02 exposes retention enforce; request-event producers carrying correlation if desired.
5. Pre-existing unrelated failures to ignore/coordinate: identity `route-guards.spec.ts` (other
   bundle's runtime-app controller), `check-contract-implementations.ts` (`service-observability`).
6. Behavior change note: platform `admin` access-review project/group revokes now require rank
   (only `superAdmin` overrides cross-scope); admins without project/group rank see `RoleForbidden`
   surfaced as `applyError`/partial.

## Commit plan

None — workers and manager never commit or push; primary integrates, validates and commits.
