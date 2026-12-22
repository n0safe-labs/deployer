# I09 integration — Operator surfaces B (reliability, streaming, scale)

Bundle **I09** of the I-wave (`docs/feature-wave/I00-roadmap.md`): multi-region
failover execution + game-day drills UI; ACME HTTP-01 order management UI;
cross-service log explorer live tail; offline action outbox / in-flight mutation
ledger; scale/perf pass (server-paged lists + table virtualization).

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`.
No manager or worker committed or pushed. No shared integration file was edited:
i18n catalogs, literal allowlist, shared nav/shell/routes, schema/contract/BFF
barrels, ownership table, app module registrations, root config, `infra/**` and
OpenAPI snapshot are untouched. Snippets for the primary are in §3 and §4.

## 1. Slots, tables and migrations claimed

Reserved slots **0408–0412** are **unused**: no schema change, table, migration
or ownership change was needed. Existing H09 tables/contracts are consumed as
shipped; the log live tail reuses the existing runtime `logs` stream endpoint
(`GET /logs/stream` in `packages/contracts/runtime/modules/logs.ts`) and only
adds the BFF procedure.

| Slot      | Migration        | Change                                             |
| --------- | ---------------- | -------------------------------------------------- |
| 0408–0412 | — (none created) | No schema/migration needed; slots reserved unused. |

## 2. What is real

### 2.1 Multi-region failover execution + game-day drills UI

- New `/dr` screen mounted from `apps/dashboard/src/app/(app)/dr/**` with domain
  `apps/dashboard/src/domains/dr/**` (`endpoints.ts`, `hooks.ts`,
  `invalidations.ts`, `copy.ts`, `models/{error,form,screen}-model.ts`).
- Uses the existing H09 BFF contract `orpc.failoverExecution.*` and existing
  pure model `domains/dr/failover-execution-model.ts` (untouched): execution
  list/create/start/resume/rollback, drill list/create/run, detail sheets with
  preflight, ordered steps, compensation state, checkpoint, stale warnings,
  simulation labels and refusal guidance.
- Mutations use the domain trio (`wrapWithInvalidations` + `enhanced.<op>.mutationOptions`).
  Success toasts use `successWhen` so `partial`, `failed`, `rolled_back`,
  `rollback_failed`, `refused`, `blocked` never report clean success.
- Typed `FAILOVER_REFUSED` (424) and `FAILOVER_CONFLICT` (409) errors map to
  inline guidance preserving exact code/dependency/reason/manual path and
  existing execution/drill ids. Capability gate `useCan('cluster:operate')`;
  reads remain available read-only. No polling/timers; explicit refresh +
  namespace invalidation.
- Specs: `domains/dr/failover-execution-model.spec.ts` plus
  `domains/dr/models/{error,form,screen}-model.spec.ts` (34 tests).

### 2.2 ACME HTTP-01 order management UI

- Extended `apps/dashboard/src/domains/certificates/**` with all 7
  `orpc.acmeHttp01.*` endpoint aliases, hooks, invalidations and pure helpers
  `models/acme-http01-orders.ts` (+ spec). Mounted `AcmeHttp01Section` under
  `apps/dashboard/src/app/(app)/network/certificates/_components/acme/**` in the
  existing certificates page.
- Features: list/filter orders; start form matching `acmeHttp01StartInputSchema`
  (`idempotencyKey` generated per attempt, domains/hostname/owner/contact/directory);
  resume/retry/cancel (with optional reason) gated by `useCan('edge:manage')`;
  detail sheet with checkpoint, expiry/backoff, active challenge state/token
  path/expiry when reported, typed refusal code/dependency/manual path,
  certificate metadata summary without PEM/private key, attempts ledger.
- Refusal hints reuse existing `models/acme-http01.ts` (wildcard DNS-01,
  challenge handler unavailable, CA rate limits, expiry/timeouts, validation).
  Capability gates `edge:read`/`edge:manage`; no polling/timers.
- Specs: `models/acme-http01.spec.ts`, `model.spec.ts`,
  `models/acme-http01-orders.spec.ts` (26 tests).

### 2.3 Cross-service log explorer live tail

- Runtime already exposed `logsContract.stream` (`GET /logs/stream`, observable
  `{type:'line',line}|{type:'end',emitted,reason}`, exclusive keyset cursor
  `after`/`afterId`, `follow`); runtime code unchanged.
- BFF: `packages/contracts/bff/modules/logs/logs.ts` adds
  `logsStreamQuerySchema` (runtime stream filters + BFF `projectId`/optional
  `serviceIds`) and `bffLogsStreamContract` mounted as `logs.stream`.
  `apps/api/tier/bff/src/modules/logs/**` adds controller `stream` with
  `requireAuth()` + `accessDelegated(...)`, and `LogsService.stream` resolving
  caller-visible services through the project tier exactly like `explore`
  (visible intersection; hidden ids dropped; hidden-only request fails typed
  `FORBIDDEN`; empty visible emits `end`; runtime delegated with caller
  credentials and `withEventMeta` line ids). No cross-tenant enumeration.
- Dashboard: `domains/logs/models/live-tail.ts` (+ spec) pure ring buffer
  (bounded 5,000), dedupe by line id, cursor advance, follow/pause, reconnect
  backoff/status; `domains/logs/hooks.ts` `useLogTail` opens one observable
  subscription (no polling), resumes from last emitted `occurredAt`/`id`,
  `follow:false` catch-up on pause, reconnect banner state; `copy.ts` holds
  visible copy. `/logs` page merges live lines after the loaded paged
  scrollback, preserving older pages and the 5,000-line cap; new
  `_components/live-tail-controls.tsx` renders follow/pause, status, reconnect.
- Specs: `apps/api/tier/bff/src/modules/logs/services/logs.service.spec.ts`
  (16 tests including stream visibility/hidden/cross-tenant/empty cases) and
  dashboard `domains/logs/model.spec.ts` + `models/live-tail.spec.ts` (24 tests).

### 2.4 Offline action outbox / in-flight mutation ledger

- New `apps/dashboard/src/lib/offline/outbox.ts` (+ spec): versioned bounded
  ledger (50 items, 3 attempts, backoff, per-kind TTL), closed allowlist
  `comment.create`, `approval.decide`, `incident.ack`; deterministic
  idempotency key per kind+payload; typed refusals `offline_online_only` for
  deploy/rollback/delete, `offline_action_not_queueable` for unknown kinds,
  `offline_action_invalid`, `outbox_full`; expiry, conflict, retry/failed/
  succeeded states; localStorage parse/save/quota handled honestly.
- New `lib/offline/outbox-store.ts` serialized replay; `domains/offline/**`
  pure model + copy + hooks + status panel + replay handlers with fresh-read
  revalidation before replay (`commentTargetConflict`, `approvalTargetConflict`,
  `incidentTargetConflict`) and honest conflict/expiry outcomes.
- Safe actions wired: `domains/comments/hooks.ts` (`useCreateComment`),
  `domains/inbox/hooks.ts` (`useApproveRequest`, `useDenyRequest`,
  `useAcknowledgeIncident`) call `sendOrQueueMutation`; offline they throw
  typed `OfflineQueuedError` so success toasts/invalidations/sheet close never
  run, and the item appears in the outbox status panel. Release/deployment
  approvals remain online-only.
- Honest limit: current BFF contracts for comments/approval-decide/incident-ack
  accept no `Idempotency-Key`; engine stores/forwards the key to handlers but
  does not invent server support. Duplicate safety today is fresh-read
  revalidation + only recording success after the mutation resolves.
- Specs: `lib/offline/outbox.spec.ts`, `domains/offline/model.spec.ts`,
  `domains/offline/network/queue.spec.ts`; existing `policy.spec.ts` and
  `cache.spec.ts` stay green.

### 2.5 Scale/perf pass

- Templates marketplace: pure query/page helpers in
  `domains/templates/catalogue/query.ts` (+ spec); `/templates` self-corrects
  out-of-range URL page from server `totalPages` instead of a false empty state
  and clamps Previous/Next.
- Tree groups: pure bounded window helper
  `domains/tree/components/tree-window/window.ts` (+ spec); `tree-browser.tsx`
  virtualizes flat trees above 100 rows, keeps `role="tree"` /
  `aria-level/posinset/setsize`, row links/actions, and scrolls focused rows
  into view.
- Releases queue dead letters: removed fixed `DEAD_LETTER_LIMIT=100`; URL
  `limit` (1–100) + `Pagination` rows-per-page with server total.
- Access review campaigns: `useAccessReviews` migrated to contract cursor
  `useInfiniteQuery` (`beforeId`/`nextBeforeId`) with dedupe helper
  (`domains/access/models/review-campaign-paging.ts` + spec); `/access/review`
  shows Load older/all-loaded/older-page error states.
- Un-paged access arrays (invitations, API keys, roles/assignments/capability
  matrix) use bounded-mount window + honest Show more footer
  (`domains/access/models/list-window.ts`, `components/list-window-footer.tsx`,
  specs); no fake server totals.
- Existing server-paged screens verified unchanged: access users, releases
  ledger, access audit (cursor), services, activity, etc.
- Perf budgets file untouched; no new dependency/import added. Full bundle/vital
  measurement not run in this workstream (no root build allowed); server-paged
  tables stay ≤100 rows/page and tree DOM is bounded.

## 3. Shared-file integration snippets (NOT applied — primary-owned)

### 3.1 Dashboard `/dr` route registry, nav and i18n keys

Regenerate the route builder after adding the new route directory:

```bash
cd apps/dashboard && bun --bun scripts/run-declarative-routing.ts build
```

`src/lib/nav/nav.ts`: add `Dr` to the `@/routes` import list and `ShieldAlert`
to the `lucide-react` import list, then add to `ADMIN` (key `y` is currently
unused):

```ts
{
    href: Dr(),
    labelKey: 'nav.dr',
    icon: ShieldAlert,
    key: 'y',
    descriptionKey: 'nav.dr.description',
},
```

`apps/dashboard/src/i18n/messages/en.ts` and `de.ts` (en+de parity):

```ts
'nav.dr': 'Disaster recovery',
'nav.dr.description': 'Multi-region failover execution and game-day drills',
```

No other i18n catalog keys are referenced by new code: DR/ACME/logs-tail/offline
copy lives in plain `.ts` copy modules (`domains/dr/copy.ts`,
`domains/certificates/copy.ts`, `domains/logs/copy.ts`,
`domains/offline/copy.ts`, `domains/access/models/*-copy.ts`) and renders as
expressions, so the literal-scan allowlist needs **no** additions (verified by
the coverage literal-scan test).

### 3.2 Offline outbox status panel mount

`apps/dashboard/src/components/providers/providers.tsx`, beside `<PwaRuntime />`:

```tsx
import { OutboxStatusPanel } from '@/domains/offline/components/outbox-status-panel'

// inside <HotkeysProvider>:
;<OutboxStatusPanel
    hideWhenEmpty
    className="pointer-events-auto fixed inset-x-3 bottom-24 z-40 mx-auto max-w-md"
/>
```

Mounting activates online replay and bounded retry/expiry timers. Optional copy
follow-up (shared files, not edited): `/offline` page and PWA banner still
describe the console as purely read-only; update their wording if safe offline
actions should be advertised there.

### 3.3 BFF OpenAPI snapshot and streaming-operation guard

The new BFF procedure `logs.stream` (`GET /logs/stream`, observable output)
requires regenerating the snapshot (primary-owned):

```bash
bun scripts/generate-openapi.ts
```

Expected diff: `apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` gains
`/logs/stream`; operation count `1255 → 1256`.

`apps/api/tier/bff/src/orpc/openapi/openapi.spec.ts` `STREAMING_OPERATION_IDS`
add:

```ts
'logs.stream',
```

`logs.service.spec.ts` (worker run) passed 16/16. The snapshot spec currently
fails only because the snapshot is not regenerated; `http-surface.spec.ts`
failed in the worker run on an unrelated concurrent untracked
`packages/contracts/runtime/modules/backup-destinations.ts` schema error, not on
logs.

### 3.4 Barrels and registrations

None required. `packages/contracts/bff/index.ts` already imports and star-exports
`./modules/logs/logs`, so `orpc.logs.stream` appears once the module contract is
built. `LogsModule` already registers `LogsController`/`LogsService`. Runtime
and schema barrels/registrations/ownership are unchanged. No CLI changes.

## 4. Blocked backend contract paging snippets (primary/other workstreams)

These dashboard lists remain fixed-window because their BFF contracts expose no
server paging/totals; dashboard does not fake totals. Suggested contract/BFF
changes if these lists must page server-side:

1. **Access invitations** (`packages/contracts/bff/modules/access/access.ts`):
   add query `{ q?, status, sort, direction, limit 1..100 default 20, offset >= 0 }`
   to `accessInvitationsListContract` and `{ total, limit, offset }` to
   `accessInvitationsSchema`; BFF filters/sorts/slices/counts; then
   `useInvitations(filters)` + `/access/invitations` use server filters/order and
   `Pagination total={data.total}` (drop client `sortInvitations`).
2. **Access API keys** (`accessKeysListContract`): add `{ limit, offset }` query
   and `{ items, total, limit, offset, ... }` output; wire `useApiKeys` + `/access/keys`
   URL paging/footer.
3. **Access decision log** (`accessDecisionLogContract`): only `limit` max 200;
   add `beforeId` query and `nextBeforeId`/`hasMore` (or total) output.
4. **Access roles/assignments** (`accessRolesListContract`,
   `accessRolesAssignmentsContract`): unpaged arrays; add `limit/offset/total`
   for large sets. Review contract already supports cursor (`beforeId`/`nextBeforeId`)
   and is now used with infinite paging.
5. **Template catalogue lookup** (`templateCatalogueSchema`): query accepts
   `limit/offset` (max 250) but output has no `total`; add `total` for pickers.
   Template registry sources/events/rollouts list results are unpaged arrays; add
   `limit/offset/total` (or `beforeId`) and honest “showing X of N”.
6. **Release sets** (`releaseSetListSchema`): input already has `limit/offset`;
   add `total` to output/BFF and pass `total={data.total}` to `/releases/sets`
   `Pagination` (currently count-only). Release queue snapshot intentionally
   bounded `limit` only; previews/approvals lists need query paging/total.
7. **Tree bounded lookups**: `useProjectGroups` pins `projects.list { limit: 100,
offset: 0 }` though the contract pages with `total`; add batch/all-pages
   loading or server search for pickers (`use-access-data`, `use-schema-context`,
   templates project choice, key scope projects) and `groupAccess` lists if
   grants can exceed a page.

## 5. Typed refusals, degraded paths, honest limits

- **Failover UI**: 424 `FAILOVER_REFUSED` / 409 `FAILOVER_CONFLICT` rendered
  with exact code/dependency/reason/manual path; partial/rollback-failed/stale/
  simulation labelled honestly; live switch remains honestly refused by the
  fleet service until real DNS-switch/replication ports exist; no fake success.
- **ACME UI**: standard typed refusals (424 dependency errors, 409 conflict,
  403/404) surface code/dependency/detail/manual path; wildcard DNS-01 and
  challenge-handler hints from existing model; private key/PEM never shown;
  challenge token/expiry rendered only from allowlisted `runMetadata` keys and
  otherwise says “Not reported” (BFF order schema does not expose them today).
- **Logs tail**: hidden-only service request fails typed `FORBIDDEN`; hidden ids
  mixed with visible are excluded before runtime call; empty visible services
  emit `end` (0) without runtime call; stream failure shows reconnect banner and
  resumes from last cursor, never fabricates lines; paused tail ends caught-up;
  ring buffer bounded to 5,000 lines and scrollback pages preserved.
- **Offline outbox**: only allowlisted safe actions queue; deploy/rollback/delete
  and unknown kinds refuse with typed `offline_online_only` /
  `offline_action_not_queueable`; queued actions never resolve as mutation
  success; replay revalidates fresh state and marks `conflict`/`expired` rather
  than sending stale mutations; storage failure is reported and in-memory only.
  Backend idempotency-key support absent for the three wired actions (documented
  limitation above).
- **Scale**: lists without server paging keep bounded client mount and honest
  “shown vs loaded” labels; server totals only where the contract provides them;
  no polling timers introduced.

## 6. Validation actually run

All targeted only; no `tsc`/`bun x tsc`, no root build, no `bun install`, no
whole-workspace/root gates. Commits/pushes not performed.

- `cd apps/dashboard && bun --bun vitest run src/domains/dr/failover-execution-model.spec.ts src/domains/dr/models/error-model.spec.ts src/domains/dr/models/form-model.spec.ts src/domains/dr/models/screen-model.spec.ts src/domains/certificates/models/acme-http01.spec.ts src/domains/certificates/models/acme-http01-orders.spec.ts src/domains/certificates/model.spec.ts src/domains/logs/model.spec.ts src/domains/logs/models/live-tail.spec.ts src/lib/offline/policy.spec.ts src/lib/offline/cache.spec.ts src/lib/offline/outbox.spec.ts src/domains/offline/model.spec.ts src/domains/offline/network/queue.spec.ts src/domains/access/models/list-window.spec.ts src/domains/access/models/review-campaign-paging.spec.ts src/domains/tree/components/tree-window/window.spec.ts src/domains/templates/catalogue/query.spec.ts`
  → **18 files / 140 tests passed**.
- `cd apps/api/tier/bff && bun --bun vitest run src/modules/logs/services/logs.service.spec.ts`
  → **1 file / 16 tests passed**.
- `cd apps/dashboard && bun --bun vitest run src/i18n/messages/coverage.spec.ts --testNamePattern="renders no unlisted literal copy"`
  → **1 passed, 5 skipped** (literal scan clean).
- `bun fmt <touched files>` on all worker-changed files → formatted/unchanged;
  `git diff --check` on all owned paths → clean (exit 0).
- Worker-run intermediate runs: DR 4 files/34 tests; ACME 3 files/26 tests;
  logs dashboard 2 files/24 tests; BFF logs 16 tests; offline 5 files/40 tests;
  paging 4 files/16 tests; openapi snapshot spec fails only on expected new
  `/logs/stream` snapshot (operation count 1255 vs 1256) pending primary regen.

## 7. Commit plan (primary owns commits)

- `feat(dashboard): add failover execution and game-day drill operator screen`
  → `apps/dashboard/src/domains/dr/**`, `apps/dashboard/src/app/(app)/dr/**`.
- `feat(certificates): add ACME HTTP-01 order management UI`
  → `apps/dashboard/src/domains/certificates/**`,
  `apps/dashboard/src/app/(app)/network/certificates/**`.
- `feat(logs): add BFF and dashboard cross-service live tail`
  → `packages/contracts/bff/modules/logs/logs.ts`,
  `apps/api/tier/bff/src/modules/logs/**`,
  `apps/dashboard/src/domains/logs/**`, `apps/dashboard/src/app/(app)/logs/**`.
- `feat(dashboard): queue safe offline actions with revalidation ledger`
  → `apps/dashboard/src/lib/offline/**`, `apps/dashboard/src/domains/offline/**`,
  `apps/dashboard/src/domains/comments/hooks.ts`,
  `apps/dashboard/src/domains/inbox/hooks.ts`.
- `perf(dashboard): page lists, window large trees and bound array mounts`
  → `apps/dashboard/src/domains/{access,access-extras,templates,tree}/**`,
  `apps/dashboard/src/app/(app)/{access,templates,releases/queue}/**`.
- `docs(i-wave): record I09 operator surfaces integration`
  → `docs/feature-wave/I09-integration.md`.
