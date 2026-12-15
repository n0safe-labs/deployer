# F08 integration — alert evaluator coverage, match history, route digest flusher

Bundle: **F08** (feature 1 alert evaluator coverage + real signal adapters + dry-run;
feature 2 persisted match/test-run history + evaluator health; feature 3 notification
route digest background flusher with claim leases and idempotent ledger).

Worktree: `/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`, HEAD includes
F00 roadmap. No worker or manager committed or pushed. Other managers' files were not touched.

Migration slots claimed: **0260, 0261**; **0262 unused**.

- `20261216002100_0260_alert_signals_history` — alert signal kinds, condition-state subject
  key, evaluator not-checked state, `alert_rule_matches`, `alert_rule_test_runs`, legacy
  signal-rule condition backfill.
- `20261216002200_0261_route_digest_flusher` — digest claim lease columns/index and
  `notification_route_digest_worker_state` heartbeat singleton.

## What is real

### 1. Alert evaluator coverage + real signal adapters + dry-run

- **Schema** `packages/schema/src/global/platform/alert-evaluator.ts` (+ migration 0260):
    - `AlertConditionKind` now `metric | health | slo | budget | engine`; ALTERs the old
      `alert_rule_conditions_kind_check` from three kinds to five.
    - `alert_rule_condition_states` gains `subject_key` (backfilled from service rules to
      `service:<rule.service_id>`, fallback `rule:<ruleId>`), unique key becomes
      `(rule_id, condition_id, subject_key)`, plus `(rule_id, subject_key)` index.
    - `alert_evaluator_state` persists structured `last_not_checked`,
      `last_platform_not_checked`, `last_platform_denied` (jsonb defaults `[]`).
    - New `alert_rule_matches` (rule snapshot fields, scope/severity/source/condition,
      subject/resource key, title/message/since/fired/evaluated_at; rule FK set null on
      delete) with unique `(rule_id, subject_key, since, fired)` and evaluated/rule/source
      indexes. Repository retention: 14 days / 10,000 rows, pruned on write using the
      evaluated clock (never wall `Date.now()`).
    - New `alert_rule_test_runs` (saved/draft mode, actor, input/result jsonb, notChecked,
      evaluated_at; rule FK set null). Repository retention: 30 days / 1,000 rows, pruned on
      write using `evaluatedAt`.
    - Backfills existing non-event, comparator+threshold, non-`platform.alert.*` legacy rules
      with no condition rows into one condition row, so pre-existing single-condition signal
      rules become adapter-evaluated; event and `platform.alert.*` rules stay on the legacy
      event/platform pass.
- **Shared evaluator** `apps/api/shared/src/core/modules/notifications/alert-rules/alert-rules.ts`
  (spec 24 tests):
    - `MetricConditionKind` includes `budget` and `engine`.
    - `MetricConditionNotChecked { source, reason }` typed on each condition evaluation and
      aggregated on the rule evaluation. `missing` (source readable, no fresh reading) and
      `notChecked` (source unavailable/denied/unsupported) are distinct. Both block firing;
      `notChecked` tells the evaluator to retain the prior duration clock and skip recovery.
    - `metricConditionProblems` rejects unknown signal kinds.
- **Signal adapters** `apps/api/tier/bff/src/modules/alerts/services/alert-rule-signals.ts`:
    - **Subject resolution** `resolveAlertRuleSubjects`: service scope → `service:<id>`;
      project scope → each project service for metric/health/service SLO/budget plus
      `project:<projectId>` for deployment SLO/budget; platform scope → all services/projects
      for those conditions plus `platform` for platform metric series (`service_id IS NULL`),
      engine and fallback. Unsupported kind/scope combinations produce typed `notChecked`,
      never fabricated readings. Service scope keeps the historical resource key
      `metric-rule:<ruleId>`; multi-subject scopes use `metric-rule:<ruleId>:<subjectKey>`.
    - **metric**: real `metric_samples` reads (service latest per metric; platform series where
      `service_id IS NULL`).
    - **health**: real latest fresh `health_checks` probe, filtered by `environment_id` when
      the rule names an environment (null keeps latest across environments). Keys
      `health.healthy`, `health.unhealthy` (1/0) and `health.responseTimeMs`; `unknown`/
      `starting`/missing/stale is missing, never healthy.
    - **slo/budget**: real `PlatformOperationalSummary.slo` objectives from
      `PlatformMetricsService.snapshot` (`slo.<objectiveKind>.<field>`,
      `budget.<objectiveKind>.<field>`; optional `errorBudget.` prefix). Honors snapshot
      `notChecked`/`denied` source `slo`; objective `state = unknown` or null field is
      missing, never zero.
    - **engine**: platform snapshot `fleet.engine` counts and node-down alerts
      (`engine.nodes.active|down|managers|workers`, `engine.alerts.node-down`), platform
      subject only; honors `notChecked`/`denied` source `engine`. Engine on a non-platform
      subject is typed `notChecked`.
    - **Read failures** are isolated per adapter/service: a failed metric/health read or
      snapshot failure becomes typed `notChecked` facts on the heartbeat and/or dry-run, not
      a failed tick or fake clear. Multi-condition evaluation at all three scopes uses these
      adapters instead of `latestMetricValues` for every condition.
    - **No false recovery**: recovery skips subjects whose enabled conditions have any
      `missing` or `notChecked`; unreadable conditions retain prior condition-state rows;
      no dispatch on missing/notChecked. Tracked metric-rule incident prefix
      `metric-rule:<ruleId>[:subject]` recovered per resource key only after a delivered
      recovery message.
- **Evaluator** `apps/api/tier/bff/src/modules/alerts/services/alert-evaluation.service.ts`
    - repository:
    * Evaluates all scopes for AND rules; persists condition states keyed by subject; disabled
      condition rules clear states without auto-resolving open incidents (no false recovery).
    * Legacy single-condition signal rules (comparator+threshold, non-`platform.alert.*`) are
      persisted as one condition row at create/update and backfilled by migration 0260, so
      they use the same real adapters. Event and `platform.alert.*` rules stay on the
      platform/derived pass.
    * Persists match history rows for definitely-held matches (fired true and duration-pending
      false), deduped by the unique key, and records structured not-checked facts on tick
      finish. Persisted evaluator state drives status after restart/peer replica.
    * `preview()` / `AlertRulesService.dryRun` evaluates a saved rule (`ruleId`) or draft
      (`rule`) against the same real adapters and current state **read-only**: no condition
      state reconcile, no dispatch, no incident resolution, no match-history insert; only one
      `alert_rule_test_runs` row is persisted. Saved rules read persisted duration state
      read-only; drafts start clocks at `now`.
- **Alert rule service** `alert-rules.service.ts`:
    - Removed the service-only multi-condition scope refusal; all scopes may carry AND
      conditions.
    - Create/update normalizes legacy signal rules into one condition row and mirrors the
      first enabled condition into flat summary columns when an AND list is supplied;
      preserves condition-row state when an unchanged legacy condition is re-saved.
    - Dry-run/refusal: event rules and comparator/threshold-incomplete legacy presence rules
      fail typed `AlertRuleInvalidError` (never fake evaluation). Saved rule/conditions
      validation uses shared `metricConditionProblems`.
    - `history` returns persisted matches (limit/ruleId/source filters), parsed dry-run test
      runs, and evaluator status.
    - Explicit platform audit on create/update/delete remains; dry-run persists only test-run
      history.
- **Contract** `packages/contracts/bff/modules/alerts/alerts.ts`:
    - New schemas/types: `alertRuleSignalKindSchema`/`AlertRuleSignalKind`,
      `alertEvaluatorNotCheckedSchema`/`AlertEvaluatorNotChecked`,
      `alertRuleDryRunInputSchema`, `alertRuleDryRunConditionSchema`,
      `alertRuleDryRunSubjectSchema`, `alertRuleDryRunEvaluationSchema`,
      `alertRuleDryRunResultSchema`, `alertRuleMatchHistorySchema`,
      `alertRuleTestRunSchema`, `alertRuleHistoryQuerySchema`, `alertRuleHistorySchema`.
    - `alertRuleConditionEntrySchema.kind` / `alertRuleConditionInputSchema.kind` accept all
      five signal kinds.
    - `alertEvaluatorStatusSchema` adds required structured `notChecked` alongside existing
      `platformNotChecked`/`platformDenied` and health fields.
    - New procedures: `alertRuleDryRunContract` (`POST /alerts/rules/dry-run`, body
      `{ ruleId? | rule? }` exactly one) and `alertRuleHistoryContract`
      (`GET /alerts/rules/history`, query `{ limit?, ruleId?, source? }`); router keys
      `dryRunRule`, `ruleHistory`. Both declare standard `.errors(...)`.
- **Controller** `AlertRulesController.dryRunRule` / `ruleHistory`: `requireAuth()` →
  `requirePlatformRole(['superAdmin','admin','operator'])` → one
  `accessRequired(AlertRulesSettings.can('read'))` each. Existing write procedures keep
  admin/manage roles.

### 2. Alert rule match history + evaluator health

- Persisted `alert_rule_matches` and `alert_rule_test_runs` (see above); history endpoint
  returns match rows + dry-run runs + evaluator health from evaluator state.
- `alertEvaluatorStatus.notChecked` exposes structured unavailable source facts per rule,
  condition and subject; persisted `last_platform_not_checked`/`last_platform_denied` keep
  platform snapshot incompleteness across restarts.
- Dashboard alerts UI (pending worker C2 final report; summarized below when landed).

### 3. Notification route digest background flusher

- **Schema** `packages/schema/src/global/platform/notification-route.ts` (+ migration 0261):
    - `notification_route_digests` adds `claim_owner`, `claim_expires_at` and index
      `notification_route_digests_status_due_claim_idx (status, due_at, claim_expires_at)`.
    - New singleton `notification_route_digest_worker_state` (`id='default'`,
      `last_started_at`, `last_finished_at`, `last_success_at`, `last_error`, `claimed`,
      `flushed`, `failed`, `not_configured`, `suppressed`, `lease_owner`, `lease_expires_at`,
      `updated_at`); migration seeds `default` row conflict-safely.
- **Repository** `notification-route.repository.ts`:
    - `claimDueDigests` runs in a transaction with `SELECT ... FOR UPDATE SKIP LOCKED` over
      retryable (`pending|failed|not_configured`), due, unclaimed-or-expired rows (optional
      route filter, bounded limit); atomically sets claim owner/expiry TTL and returns rows
      with route name. Expired claims are reclaimable after a crash.
    - `releaseDigestClaim(id, owner)` only clears this owner's claim; status mark helpers
      clear claims and guard owner writes. `listRecentDigests` (latest 100 all statuses),
      `countDigests` (full-table retryable/due counts), `readDigestWorkerState`, and
      `startDigestWorkerTick` / `finishDigestWorkerTick` heartbeat methods.
- **Shared delivery** `notification-route-digest-delivery.ts`:
    - `processClaimedDigest` is shared by manual `NotificationRoutesService.flush` and the
      background flusher: route missing → `failed`; route disabled → `suppressed`; otherwise
      readiness-gated channel delivery through the same dispatcher and deterministic
      `deliveryEventId` ledger key (retry skips already-delivered channels), typed
      `flushed/failed/not_configured` outcome; claim released in all paths (success, typed
      failure, storage failure, defect) with TTL fallback.
- **Flusher** `notification-route-digest-flusher.service.ts`:
    - `NotificationRouteDigestFlusher` (Context.Service + `ServiceLifecycleShape`, options
      interval default 60s, now, owner `<hostname>:<pid>`, batch size, claim TTL default 3m).
      `run()` repeats `flushDue` on `Schedule.spaced`; no `setInterval`/polling.
    - Each tick starts the persisted heartbeat lease, claims due rows, processes each,
      increments counts for typed statuses, releases claims via `Effect.ensuring`, and
      finishes the heartbeat. Storage/claim/process errors are logged and persisted as
      `lastError`; a failed tick keeps previous successful counts and never advances
      `lastSuccessAt`; per-digest failures remain typed digest statuses. Never fakes success.
    - Wired in `NotificationsModule` via `useFactory: () => new NotificationRouteDigestFlusher.live()`
        - `serviceLifecycle(NotificationRouteDigestFlusher)` and exported. Outbox route consumer
          untouched.
- **Manual flush** `NotificationRoutesService.flush`:
    - Now claims due rows with owner `manual:<actorId>:<uuid>` (5m TTL) and uses
      `processClaimedDigest`; background + manual cannot send the same row concurrently;
      deterministic ledger key preserved; explicit audit `notification.digest.flushed`
      preserved.
- **Contract** `packages/contracts/bff/modules/notifications/notifications.ts`:
    - `notificationRouteDigestSchema` adds nullable `claimOwner`, `claimExpiresAt`.
    - New `notificationRouteDigestFlushCountsSchema`
      `{ claimed, flushed, failed, notConfigured, suppressed }` and
      `notificationRouteDigestFlusherStatusSchema`
      `{ running, leaseOwner, leaseExpiresAt, intervalSeconds, lastStartedAt,
lastFinishedAt, lastSuccessAt, lastError, dueCount, pendingCount, counts, generatedAt }`.
    - `notificationRouteDigestsViewSchema` adds `recentDigests` (latest 100 all statuses) and
      `flusher` alongside existing `digests`/`pendingCount`/`dueCount`/`generatedAt`.
    - No new procedure; existing `POST /notifications/digests/flush` output unchanged.
- **Dashboard notifications** (`apps/dashboard/src/app/(app)/settings/integrations/notifications/_components/`):
    - `model.ts` adds `digestCopy`, honest flusher freshness (`lastSuccessAt` sole proof,
      2×interval stale, error/never_ran/never_succeeded distinct, lease separate), backlog/
      counts/claim words, `digestRows` merging retryable + recent rows, `digestFlushOutcome`.
    - `panels/digests-panel.tsx` adds Background flusher health header (freshness, lease,
      interval, last success/run/started, last error, backlog, last-successful-tick counts,
      explanatory note), shows recent terminal + queued rows with attempts/lastError/claim/
      channels/due, keeps explicit "Flush due"/"Flush this rule", manual Refresh, no polling;
      manual-only copy replaced.
    - `hooks.ts` uses `digestFlushOutcome` (failed/needs-setup still failure, not success).
    - `model.spec.ts` adds freshness/copy/claim/merge/flush tests (notifications dashboard
      2 files, 21 tests passed).

### Dashboard alerts UI

Files: new `apps/dashboard/src/domains/alerts/{copy.ts,model.ts,model.spec.ts}` and
settings page components `not-checked-groups.tsx`, `rules/rule-dry-run-result.tsx`,
`rules/rule-history-panel.tsx`; modified `alert-control-hooks.ts`,
`alert-control-panel.tsx`, `rules/rule-panel.tsx`, `rules/rule-sheet.tsx`.

- **Rule editor**: Event/Signal modes; signal rules use a full AND condition-row editor
  with per-row signal kind (`metric|health|slo|budget|engine`), signal key + documented
  key hints/key options, comparator, threshold, duration, enabled checkbox, add/remove
  (max 8). Works at platform/project/service scope (no service-only restriction).
  Initializes from stored `conditions` (including disabled rows) or a legacy single
  condition; submits the FULL `conditions` array plus a legacy `condition` summary so the
  server never evaluates a subset. Typed server errors rendered.
- **Dry-run/test preview**: draft `{ rule: payload }` from the editor and saved
  `{ ruleId }` from the rule panel call `alertOrpc.dryRunRule`; result shows
  wouldFire/firing/held, per-subject and per-condition held/firing/missing/lastValue/
  conditionSince, typed `notChecked` grouped source/reason, missing as no-data, disabled
  rule as wouldFire=false; event/presence-only typed refusals displayed. Success
  invalidates the history query; the server persists the test run.
- **History**: `useAlertRuleHistory` (rule/source filters, limit default 50) + manual
  Refresh only, no polling. Persisted match-history table (time, rule, scope, severity,
  source, condition, subject, fired/pending mark, message) and persisted dry-run test-run
  disclosures (mode/actor/verdict/notChecked count + full result view). Reading history
  never evaluates.
- **Evaluator health header** from persisted evaluator state: lease `running`/not and
  freshness (`lastSuccessAt` only proof; 2× interval stale; never-ran, never-succeeded,
  error, healthy distinct) with last run/success/started, interval, evaluated/active
  counts, `lastError`; structured `notChecked` grouped by source/reason and legacy
  `platformNotChecked`/`platformDenied`. Stale/never/error renders idle/fault, never a
  green healthy dot. Stale comments claiming the page evaluates were corrected.
- All user-facing copy lives in `apps/dashboard/src/domains/alerts/copy.ts` and is rendered
  via variables; touched `.tsx` scan has **0 new literal findings/0 unlisted**. The old
  alerts `.tsx` entries are now orphaned (see shared snippet §3).
- **Contract input fix**: the history procedure is `standard.zod(...).list()` (query-only
  `GET /alerts/rules/history`), not `.read()`; `.read()` seeded a fake required
  `params.id` on a path with no id. The controller reads `input.query`; dashboard hook
  sends `{ query }` only. Dry-run remains `POST /alerts/rules/dry-run`.

## Tables, slots and ownership

No schema barrel export was needed because the new tables live in already-exported
`alert-evaluator.ts` and `notification-route.ts`. No contract barrel edit needed because the
new schemas/procedures live in already-exported `alerts.ts` / `notifications.ts`. No
`bff.module.ts` edit needed: `AlertsModule` and `NotificationsModule` are already imported.

New tables needing ownership entries (primary only; not edited here):

- `alert_rule_matches` → `'bff'`
- `alert_rule_test_runs` → `'bff'`
- `notification_route_digest_worker_state` → `'bff'`

Shared health tables read by the alerts adapter: `health_checks` already lists `bff` as a
reader in `SHARED_TABLES`. New BFF `listSignalTargets` reads `services` and `projects`
directly; optional ownership-accuracy snippet adds `'bff'` as a reader to those shared
entries (see below).

## Shared-file snippets (primary only; NOT edited by F08)

### 1. `packages/schema/src/ownership/table-ownership.ts`

Add near the existing `bff` alerting block (around `alert_rule_condition_states`):

```ts
    alert_rule_matches: 'bff',
    alert_rule_test_runs: 'bff',
```

Add near `notification_route_digests: 'bff'`:

```ts
    notification_route_digest_worker_state: 'bff',
```

Optional accuracy fix: add `'bff'` to the readers of `services` and `projects` in
`SHARED_TABLES` (alert subject resolution reads both directly; migration 0121 still owns
writes).

### 2. `apps/api/tier/bff/src/modules/platform-audit/platform-audit.mapper.ts`

Dry-run is a read-like POST that persists only test-run history; prevent fallback
`alerts.mutation` audit noise by ignoring it:

```ts
// add to the IGNORED patterns list
/^\/alerts\/rules\/dry-run$/,
```

Manual route digest flush already writes explicit `notification.digest.flushed`; prevent
the interceptor duplicate fallback by adding to `isExplicitlyRecorded`:

```ts
if (upper === 'POST' && normalized === '/notifications/digests/flush')
    return true
```

(GET `/alerts/rules/history` is auto-ignored by the existing GET rule. Existing alert/
route mutation duplicate-audit behavior is pre-existing; not changed by F08.)

### 3. `apps/dashboard/src/i18n/messages/literal-allowlist.ts` (stale entries to prune)

F08 moved all user-facing copy in these four touched `.tsx` files into `.ts` copy/model
modules. The existing allowlist entries for these files are now orphaned (current
`coverage.spec.ts` output lists 12 + 9 + 49 + 7 = **77 stale entries**; line ranges as of
this tree: 4957-4968, 5009-5066, 5708-5714). Delete every `LITERAL_ALLOWLIST` entry whose
`file` is one of:

```text
apps/dashboard/src/app/(app)/settings/alerts/_components/alert-control-panel.tsx
apps/dashboard/src/app/(app)/settings/alerts/_components/rules/rule-panel.tsx
apps/dashboard/src/app/(app)/settings/alerts/_components/rules/rule-sheet.tsx
apps/dashboard/src/app/(app)/settings/integrations/notifications/_components/panels/digests-panel.tsx
```

No new allowlist entries or en/de catalog keys are needed. Example of the exact old digest
entries to remove (all 7):

```text
{ file: ".../panels/digests-panel.tsx", literal: "A routing rule with a digest window holds its matching events here until the window ends.", ... },
{ file: ".../panels/digests-panel.tsx", literal: "Digests", ... },
{ file: ".../panels/digests-panel.tsx", literal: "Events a rule held for a digest window. Flushing sends the waiting batch through the same channels and delivery ledger as an alert; a channel with no credentials is reported, never called.", ... },
{ file: ".../panels/digests-panel.tsx", literal: "Flush due", ... },
{ file: ".../panels/digests-panel.tsx", literal: "No digest waiting", ... },
{ file: ".../panels/digests-panel.tsx", literal: "Queued route digests", ... },
{ file: ".../panels/digests-panel.tsx", literal: "the queued digests", ... },
```

Run `cd apps/dashboard && bun x vitest run src/i18n/messages/coverage.spec.ts` after
pruning; only pre-existing findings from other bundles may remain (F07 log-drain lines and
other unrelated files are outside F08).

### 4. OpenAPI snapshot

`apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` is shared and not edited. After all
F-wave bundles merge regenerate:

```sh
bun scripts/generate-openapi.ts
```

New procedures/schemas (`alertRuleDryRunContract`, `alertRuleHistoryContract`, extended
evaluator/digest schemas) will fail `openapi.spec.ts` until regenerated.

### 5. Shared exports (optional)

BFF imports `alert-rules.ts` additions through the existing direct subpath
`@deployer/shared/core/modules/notifications/alert-rules/alert-rules`; no shared barrel edit
is required. If other packages should import them from the barrel, add to
`apps/api/shared/src/core/modules/notifications/index.ts` export list:

```ts
    MetricConditionKind,
    MetricConditionNotChecked,
    MetricConditionEvaluation,
    MetricRuleEvaluation,
```

### 6. Workspace type dist

BFF `bun check --no-script --no-follow-imports` shows only stale `@deployer/schema` dist
errors for the new tables/types/columns (`AlertConditionKind` old union, missing
`alertRuleMatches` / `alertRuleTestRuns` / `notificationRouteDigestWorkerState` and new
columns). Rebuild workspace type dist in the primary's integration pass; targeted vitest
resolves source and passes.

## Degraded paths accepted

- **Background observability credential absent**: platform snapshot source legs (`slo`,
  `engine`, etc.) are `notChecked`/`denied` when `OBSERVABILITY_BACKGROUND_API_KEY` is not
  provisioned; SLO/budget/engine rules surface typed `notChecked` and never fire or
  recover falsely. Metric/health rules are DB-backed and still evaluate. Provision the key
  or use dry-run/read from a request credential context to see those sources.
- **Unsupported kind/scope pairs**: engine only has a platform subject; service SLO/budget
  objectives only service subjects; project deployment objectives only project subjects;
  cross-subject AND mixes in one rule yield typed `notChecked` for mismatched conditions
  rather than fabricated values. Multi-subject rules evaluate per subject with distinct
  resource keys.
- **Presence-only signal rules**: legacy comparator-null rules remain allowed for
  platform-derived `platform.alert.*` alerts and stay on the legacy platform pass; dry-run
  refuses comparator-null/legacy presence-only signal rules with typed
  `AlertRuleInvalidError` (no fake evaluation). Comparator+threshold single-condition signal
  rules are auto-persisted/backfilled as one condition row and adapter-evaluated.
- **Environment scoping**: health probes honor `alert_rules.environment_id`; `metric_samples`
  has no environment column, and SLO/engine snapshot signals are platform-scoped. Missing
  fresh health probe is missing (not healthy).
- **Disabled condition rules**: condition duration states are cleared, but open
  metric-rule incidents are not auto-resolved (disabling a rule is not evidence the signal
  cleared). Re-enable or resolve/acknowledge in the incident ledger.
- **History retention**: `alert_rule_matches` bounded to 14 days / 10,000 rows;
  `alert_rule_test_runs` to 30 days / 1,000 rows; pruning uses evaluation/test clock and
  runs on write. Deleted rules keep snapshot columns and null `rule_id`.
- **Route digest retries**: failed/not_configured digests remain retryable on later ticks
  and manual flushes; deterministic `deliveryEventId` plus the delivery ledger guarantees
  an already-delivered channel is skipped on retry. There is no exponential backoff/attempt
  cap on route digests (unlike the personal digest worker); operators can disable the route
  (next tick suppresses) or fix channel credentials. A crashed worker's per-row claim
  expires by TTL (3m default); heartbeat lease is a health/status signal, not a mutex —
  `FOR UPDATE SKIP LOCKED` row claims serialize replicas.
- **Background digest audit**: background ticks write the heartbeat/counts and digest row
  statuses; explicit `notification.digest.flushed` audit is recorded for manual flushes
  only (no per-tick audit noise). Delete route disables digest handling via status.
- **`platform.alert.*` legacy rules** remain evaluated against derived platform alerts in
  `platformPass`; they are not moved to real signal adapters. Structured `notChecked` list
  covers condition-rule sources; platform-derived source incompleteness stays in
  `platformNotChecked`/`platformDenied`.

## Commands actually run

All from `/Users/mathis/.local/share/opencode/worktree/fwave` unless shown.

| Command                                                                                                                                                                                                               | Result                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker A: `cd apps/api/tier/bff && bun x vitest run src/modules/alerts src/orpc/http-surface.spec.ts`                                                                                                                 | `Test Files 7 passed (7), Tests 54 passed (54)`                                                                                                                                                                                             |
| Worker A: `cd apps/api/shared && bun x vitest run src/core/modules/notifications/alert-rules/alert-rules.spec.ts`                                                                                                     | `1 file, 24 tests passed`                                                                                                                                                                                                                   |
| Worker A: `cd packages/schema && bun x vitest run src/global-migrations.spec.ts`                                                                                                                                      | `1 file, 4 tests passed`                                                                                                                                                                                                                    |
| Worker A: `cd packages/contracts/bff && bun check --no-script modules/alerts/alerts.ts`                                                                                                                               | `✓ No type errors in 1 file`                                                                                                                                                                                                                |
| Worker A: `cd packages/schema && bun check --no-script src/global/platform/alert-evaluator.ts`                                                                                                                        | `✓ No type errors in 12 files`                                                                                                                                                                                                              |
| Worker A: `cd apps/api/shared && bun check --no-script src/core/modules/notifications/alert-rules/alert-rules.ts src/core/modules/notifications/alert-rules/alert-rules.spec.ts`                                      | `✓ No type errors in 6 files`                                                                                                                                                                                                               |
| Worker A follow-up: `cd apps/api/tier/bff && bun x vitest run src/modules/alerts`                                                                                                                                     | `6 files, 58 tests passed`                                                                                                                                                                                                                  |
| Worker A follow-up: `cd packages/schema && bun x vitest run src/global-migrations.spec.ts`                                                                                                                            | `1 file, 4 tests passed`                                                                                                                                                                                                                    |
| Worker A follow-up: `bun x prettier --check` on 6 touched TS files                                                                                                                                                    | passed                                                                                                                                                                                                                                      |
| Worker B: `cd apps/api/tier/bff && bun x vitest run src/modules/notifications`                                                                                                                                        | `5 files, 48 tests passed`                                                                                                                                                                                                                  |
| Worker B: `cd packages/contracts/bff && bun check --no-script modules/notifications/notifications.ts`                                                                                                                 | `✓ No type errors in 1 file`                                                                                                                                                                                                                |
| Worker B: `cd packages/schema && bun check --no-script src/global/platform/notification-route.ts`                                                                                                                     | `✓ No type errors in 12 files`                                                                                                                                                                                                              |
| Worker B: `bun x prettier --write` 11 touched TS files                                                                                                                                                                | formatted                                                                                                                                                                                                                                   |
| Worker C1: `cd apps/dashboard && bun x vitest run src/domains/notifications 'src/app/(app)/settings/integrations/notifications'`                                                                                      | `2 files, 21 tests passed`                                                                                                                                                                                                                  |
| Worker C1: `bun check --no-script --no-follow-imports` 4 touched files                                                                                                                                                | `✓ No type errors in 4 files`                                                                                                                                                                                                               |
| Worker C1: `scanLiterals` on `digests-panel.tsx`; `cd apps/dashboard && bun x vitest run src/i18n/literal-scan.spec.ts`                                                                                               | `[]`; `1 file, 8 tests passed`                                                                                                                                                                                                              |
| Worker C1: `cd apps/dashboard && bun x vitest run src/i18n/messages/coverage.spec.ts`                                                                                                                                 | 4 passed, 2 failed: unrelated pre-existing findings outside touched files + 7 stale allowlist entries for `digests-panel.tsx` listed above (zero new findings in touched tsx)                                                               |
| Manager: `cd apps/api/tier/bff && bun x vitest run src/modules/alerts src/modules/notifications src/orpc/http-surface.spec.ts`                                                                                        | `11 passed / 1 failed (12 files)`; `106 tests passed`; only failure is unchanged `src/modules/databases/controllers/databases.controller.ts` `@Implement` `Cannot convert undefined or null to object` (unrelated F09/unowned pre-existing) |
| Manager: `cd apps/api/shared && bun x vitest run src/core/modules/notifications/alert-rules src/core/modules/notifications/dispatcher src/core/modules/notifications/digest`                                          | `3 files passed, 65 tests passed`                                                                                                                                                                                                           |
| Manager: `cd packages/schema && bun x vitest run src/global-migrations.spec.ts src/ownership/table-ownership.spec.ts`                                                                                                 | `global-migrations` 4 passed; `table-ownership.spec.ts` fails to resolve `@deployer/contracts-common` (pre-existing unbuilt workspace package; ownership snippet pending)                                                                   |
| Manager: `cd packages/contracts/bff && bun check --no-script modules/alerts/alerts.ts modules/notifications/notifications.ts`                                                                                         | `✓ No type errors in 2 files`                                                                                                                                                                                                               |
| Manager: `cd packages/schema && bun check --no-script src/global/platform/alert-evaluator.ts src/global/platform/notification-route.ts`                                                                               | `✓ No type errors in 13 files`                                                                                                                                                                                                              |
| Manager: `cd apps/api/shared && bun check --no-script src/core/modules/notifications/alert-rules/alert-rules.ts`                                                                                                      | `✓ No type errors in 5 files`                                                                                                                                                                                                               |
| Manager: `bun --bun scripts/check-access-requirements.ts`                                                                                                                                                             | `OK: every served procedure declares exactly one access middleware (47 legacy procedure(s) in 4 controller(s) excepted).`                                                                                                                   |
| Manager: `bun --bun scripts/check-contract-errors.ts`                                                                                                                                                                 | `OK: all 1848 contract procedures declare .errors()`                                                                                                                                                                                        |
| Manager: `bun --bun scripts/check-package-subpath-imports.ts`                                                                                                                                                         | `ok — every subpath is exported by its package`                                                                                                                                                                                             |
| Worker C2: `cd apps/dashboard && bun x vitest run src/domains/alerts 'src/app/(app)/settings/alerts' src/domains/notifications src/i18n/literal-scan.spec.ts`                                                         | `4 files, 35 tests passed`                                                                                                                                                                                                                  |
| Worker C2: `cd apps/dashboard && bun check --no-script --no-follow-imports` 10 touched files                                                                                                                          | `✓ No type errors in 10 files`                                                                                                                                                                                                              |
| Worker C2: `scanLiterals` over touched `.tsx`                                                                                                                                                                         | `0 findings / 0 unlisted`                                                                                                                                                                                                                   |
| Contract follow-up: `cd packages/contracts/bff && bun check --no-script modules/alerts/alerts.ts modules/alerts/alerts.spec.ts`                                                                                       | `✓ No type errors in 2 files`                                                                                                                                                                                                               |
| Contract follow-up: `cd packages/contracts/bff && bun x vitest run modules/alerts/alerts.spec.ts`                                                                                                                     | `1 file, 4 tests passed`                                                                                                                                                                                                                    |
| Contract/dashboard history fix: `cd apps/api/tier/bff && bun x vitest run src/modules/alerts`                                                                                                                         | `6 files, 59 tests passed`; dashboard hook query-only check `✓ No type errors in 1 file`                                                                                                                                                    |
| Manager final: `cd apps/api/tier/bff && bun x vitest run src/modules/alerts src/modules/notifications`                                                                                                                | `Test Files 11 passed (11), Tests 106 passed (106)`                                                                                                                                                                                         |
| Manager final: `cd apps/dashboard && bun x vitest run src/domains/alerts 'src/app/(app)/settings/alerts' src/domains/notifications 'src/app/(app)/settings/integrations/notifications' src/i18n/literal-scan.spec.ts` | `5 files passed, 49 tests passed`                                                                                                                                                                                                           |
| Manager final: `cd packages/contracts/bff && bun x vitest run modules/alerts/alerts.spec.ts` + `cd packages/schema && bun x vitest run src/global-migrations.spec.ts`                                                 | `4 tests passed` + `4 tests passed`                                                                                                                                                                                                         |
| Manager final: `cd apps/dashboard && bun check --no-script --no-follow-imports` 35 touched/owned files                                                                                                                | `✓ No type errors in 35 files`                                                                                                                                                                                                              |
| Manager final: `cd apps/api/tier/bff && bun check --no-script --no-follow-imports` alerts+notifications non-spec files                                                                                                | `Found 40 errors in 12 files`; all reviewed as stale workspace dist (`@deployer/env` missing, old schema tables/types/columns, old `AlertConditionKind`); no source-logic errors                                                            |
| Manager final: `bun --bun scripts/check-dashboard-polling.ts`                                                                                                                                                         | `PASS: no new dashboard polling`                                                                                                                                                                                                            |
| Manager final: `bun --bun scripts/check-design-tokens.ts`                                                                                                                                                             | `PASS: no new design-token findings`                                                                                                                                                                                                        |
| Manager final: `bun --bun scripts/check-a11y-audit.ts`                                                                                                                                                                | `PASS: no new accessibility-audit findings`                                                                                                                                                                                                 |
| Manager final: `bun --bun scripts/check-contract-implementations.ts`                                                                                                                                                  | fails only on unowned F09 `apps/api/tier/bff/src/modules/databases/controllers/databases.controller.ts` procedures missing from `bffContract.databases` (`backupScheduleUpdate`, …); no F08 contract failures                               |
| Manager final: `bun x prettier --check` 38 F08 TS/TSX paths + `docs/feature-wave/F08-integration.md`                                                                                                                  | `All matched files use Prettier code style!`                                                                                                                                                                                                |

## Blockers / primary actions

1. Apply snippets §1–§3 (table ownership entries, audit mapper ignore/explicit paths,
   dashboard literal allowlist pruning) and §4 (regenerate OpenAPI snapshot).
2. Rebuild workspace type dist in the primary build step so BFF `bun check` resolves new
   schema exports/columns and dashboard `orpc` types resolve new alerts procedures.
3. Prune the 77 orphaned allowlist entries for the four F08-moved `.tsx` files (exact
   file-scoped instruction in snippet §3), then re-run dashboard coverage spec.
4. Reconcile unrelated pre-existing failures: `http-surface.spec.ts` databases controller
   `@Implement` failure, `table-ownership.spec.ts` unbuilt `@deployer/contracts-common`,
   `check-contract-implementations` unowned F09 databases procedures, dashboard coverage
   spec unrelated pre-existing literal findings (F07 log drains etc.).
5. Running migration 0260 against a scratch DB was not performed here (no DB run in this
   workstream); migration SQL is idempotent conditional DDL and `global-migrations.spec.ts`
   passed.

## Commit plan

None. No commits or pushes were made by any worker or manager; the primary integrates and
commits. Suggested grouping: (a) schema migration 0260 + alert evaluator schema + shared
alert-rules evaluator + specs; (b) BFF alerts signal adapters/repository/service/controller

- contract + tests; (c) schema migration 0261 + notification route digest repository/
  flusher/delivery/service/module + contract + tests; (d) dashboard alerts + notifications
  domains/pages/model specs; (e) shared snippets (ownership, audit mapper, allowlist, OpenAPI
  snapshot).
