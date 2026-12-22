# I08 integration — Operator surfaces A (H08/H09 API-only features)

Bundle **I08** of the I-wave (`docs/feature-wave/I00-roadmap.md`): mount and finish the five
operator surfaces left API-only by H08/H09, against the existing BFF contracts and dashboard
endpoints — no backend or contract changes.

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`. No manager or
worker committed or pushed. Unrelated concurrent I-wave changes in the tree were preserved.
Dashboard shell/nav/routes registry/i18n catalogs/literal allowlist were **not** edited; primary
applies the snippets in §4. No schema, migration, contract, BFF/runtime, root-config or
package-manifest edits.

## 1. Status

**Done** at the feature/bundle layer for all five surfaces:

1. **External DB connectors + read-only query console** — new `/connectors` route page mounts the
   existing `ConnectorsPanel`; read gate `useCan('registry:write')`, write gate
   `useCan('settings:manage')`; existing endpoints/hooks already call `orpc.connectors.*`; query
   history and typed read-only refusals remain rendered; stale "future orpc / not mounted"
   comments updated.
2. **Heartbeat monitors** — new `/monitoring/heartbeats` route page mounts
   `HeartbeatMonitorsPanel`; endpoints switched from the temporary deep-contract client
   (`domains/monitoring/client.ts`, deleted) to `orpc.monitors.*`; read gate
   `useCan('registry:write')`, write gate `useCan('settings:manage')`; one-time ping URL/rotate,
   evaluator state, ping history and event timeline preserved; no polling.
3. **Persisted OTLP trace explorer** — `/metrics/traces` now has a URL-backed store selector
   (`store=tempo|persisted_otlp`, default `tempo`) preserving the existing Tempo page (same file,
   existing literals untouched) and rendering `TraceExplorerPanel` for `persisted_otlp`.
   `route.info.ts` search schema gained `store`; panel now distinguishes status refusal/error and
   store unavailable from empty, gates search while unavailable, and links service names to
   `/services?q=<name>` plus attribute-driven service/deployment/request/incident links only when
   `deployer.*` attributes are present.
4. **Kubernetes/Nomad schedule executor UI** — new `ScheduleExecutorPanel` mounted from
   `ScheduleRunsPanel` (so both `/schedules` overview and the service Schedules tab show it for
   the selected schedule). Wired to all existing `orpc.scheduleExecutors.*` procedures
   (status/operations/configure/update/suspend/resume/trigger/sync/delete) with provider config,
   suspend/resume/trigger/sync/delete actions, confirm dialogs for suspend/delete, operation
   ledger, honest status mapping (only `active` healthy), typed refusals with dependency/manual
   path, fresh idempotency key per click, mapping `provider`/`rowVersion` (not schedule
   rowVersion), and targeted namespace invalidation. No platform `useCan` gate: the runtime
   enforces project roles and refusals.
5. **Registry tag/manifest mutations + tag policy UI** — new sibling `RegistryMutationsSheet`
   opened from the read-only registry browser footer and a gated registries-page row action;
   tags/manifests delete/retag/copy, protected-tag policy create/edit/delete, operation ledger;
   destructive confirmations with type-to-confirm and explicit shared-tag/referrer
   acknowledgements; role gate `useCan('registry:write')` (all mutation-namespace reads are
   operator-gated server-side); mutation trio hooks with targeted invalidation; refused/failed/
   partial outcomes never toast green; retry generates a new idempotency key. The browser sheet
   remains read-only.

**Primary follow-ups:** apply §4 nav/route-registry/i18n snippets and regenerate the declarative
route registry (generator absent in this worktree). No backend/contract/OpenAPI/SDK regeneration
is needed.

## 2. Migration slots, tables and migrations

Reserved slots **0403–0407** are **unused**: I08 adds no schema, table, ownership entry or
migration (all five surfaces read/write existing H08/H09 tables/contracts). Recorded per I00
rules:

| Slot | Expected migration timestamp/name prefix | Status |
| ---- | ---------------------------------------- | ------ |
| 0403 | `20261216024400_0403_*`                  | unused — reserved, no migration created |
| 0404 | `20261216024500_0404_*`                  | unused — reserved, no migration created |
| 0405 | `20261216024600_0405_*`                  | unused — reserved, no migration created |
| 0406 | `20261216024700_0406_*`                  | unused — reserved, no migration created |
| 0407 | `20261216024800_0407_*`                  | unused — reserved, no migration created |

No shipped slot reused; no old migration edited.

## 3. Files changed (all feature-owned)

New route files (feature-owned; nav/registry wiring is primary-owned):

- `apps/dashboard/src/app/(app)/connectors/{page.tsx,route.info.ts,loading.tsx,error.tsx}`
- `apps/dashboard/src/app/(app)/monitoring/heartbeats/{page.tsx,route.info.ts,loading.tsx,error.tsx}`

Connectors + monitoring:

- `apps/dashboard/src/domains/connectors/{copy.ts,endpoints.ts,connectors-panel.tsx}`
- `apps/dashboard/src/domains/monitoring/{copy.ts,endpoints.ts,heartbeat-monitors-panel.tsx}`
- deleted: `apps/dashboard/src/domains/monitoring/client.ts`

Traces + schedules:

- `apps/dashboard/src/app/(app)/metrics/traces/{page.tsx,route.info.ts}`
- `apps/dashboard/src/domains/traces/{copy.ts,model.ts,model.spec.ts}`
- `apps/dashboard/src/domains/traces/components/trace-explorer-panel.tsx`
- `apps/dashboard/src/domains/schedules/{copy.ts,endpoints.ts,hooks.ts,invalidations.ts}`
- `apps/dashboard/src/domains/schedules/models/{schedule-executor-model.ts,schedule-executor-model.spec.ts}`
- `apps/dashboard/src/domains/schedules/components/{schedule-executor-panel.tsx,schedule-runs-panel.tsx}`

Registries:

- `apps/dashboard/src/app/(app)/settings/registries/page.tsx`
- `apps/dashboard/src/domains/registries/{endpoints.ts,hooks.ts,invalidations.ts}`
- `apps/dashboard/src/domains/registries/models/{mutations-copy.ts,mutations-form.ts,mutations-form.spec.ts}`
- `apps/dashboard/src/domains/registries/components/{registry-mutations-sheet.tsx,registry-browser-sheet.tsx}`

Docs:

- `docs/feature-wave/I08-integration.md`

## 4. Shared-file snippets (primary applies — NOT edited by I08)

### 4.1 Route registry (`apps/dashboard/src/routes/index.ts`)

Generated by declarative-routing; never hand-edit. The generator is absent in this worktree
(`@n0safe-labs/cli-declarative-routing` and `vendor/tooling/bin-declarative-routing` are both
missing, so `apps/dashboard/scripts/run-declarative-routing.ts` currently no-ops). When the CLI
is available run `cd apps/dashboard && bun --bun scripts/run-declarative-routing.ts build`; if it
stays unavailable apply the equivalent generated additions:

```ts
import * as ConnectorsRoute from '@/app/(app)/connectors/route.info'
import * as MonitoringHeartbeatsRoute from '@/app/(app)/monitoring/heartbeats/route.info'
```

```ts
export const Connectors = makeRoute(
    '/connectors',
    {
        ...defaultInfo,
        ...ConnectorsRoute.Route,
    },
    { page: ConnectorsRoute.page, layout: ConnectorsRoute.layout }
)
export const MonitoringHeartbeats = makeRoute(
    '/monitoring/heartbeats',
    {
        ...defaultInfo,
        ...MonitoringHeartbeatsRoute.Route,
    },
    {
        page: MonitoringHeartbeatsRoute.page,
        layout: MonitoringHeartbeatsRoute.layout,
    }
)
```

`MetricsTraces` already exists; regeneration picks up its updated hand-maintained `search`
schema (`store: z.enum(['tempo', 'persisted_otlp']).optional()`). No other route changes.

### 4.2 Nav (`apps/dashboard/src/lib/nav/nav.ts`)

Add to the `@/routes` import list (lines ~44–111): `Connectors` and `MonitoringHeartbeats`.

`WORK` — after the `Databases` item (lines ~175–181), before `Storage`:

```ts
    {
        href: Connectors(),
        labelKey: 'nav.connectors',
        icon: Database,
        descriptionKey: 'nav.connectors.description',
    },
```

`ADMIN` — after the `PlatformHealth` item (lines ~300–305), before `Backups`:

```ts
    {
        href: MonitoringHeartbeats(),
        labelKey: 'nav.heartbeats',
        icon: Activity,
        descriptionKey: 'nav.heartbeats.description',
    },
```

`Database` and `Activity` icons are already imported in `nav.ts`. Rail, command menu and `g`
shortcuts derive from `WORK`/`ADMIN`; no shell edits are required. No new shortcut `key` (avoids
duplicate keys).

### 4.3 i18n catalogs (`en.ts` + `de.ts`, must land with §4.2)

`apps/dashboard/src/i18n/messages/en.ts` (work nav near `nav.databases`, admin nav near
`nav.platformHealth`):

```ts
    'nav.connectors': 'Connectors',
    'nav.connectors.description':
        'External PostgreSQL, MySQL and SQLite databases with a read-only query console',
    'nav.heartbeats': 'Heartbeats',
    'nav.heartbeats.description':
        'Dead-man switches for cron jobs, sidecars and backups',
```

`apps/dashboard/src/i18n/messages/de.ts` (same placement):

```ts
    'nav.connectors': 'Konnektoren',
    'nav.connectors.description':
        'Externe PostgreSQL-, MySQL- und SQLite-Datenbanken mit schreibgeschützter Abfragekonsole',
    'nav.heartbeats': 'Heartbeats',
    'nav.heartbeats.description':
        'Dead-Man-Schalter für Cron-Jobs, Sidecars und Backups',
```

Adding nav entries and catalog keys must happen together (catalog parity + no-unused-key +
nav-coverage checks in `messages/coverage.spec.ts`).

### 4.4 Literal allowlist / contracts / backend

- **No literal-allowlist edits expected.** All new TSX uses domain `copy.ts` modules; the
  coverage spec's "renders no unlisted literal copy" check passed for this change set. Existing
  literals in `metrics/traces/page.tsx`, `schedule-runs-panel.tsx`,
  `registry-browser-sheet.tsx` and `settings/registries/page.tsx` were preserved verbatim (the
  Tempo body stayed in the same file).
- **No contract/BFF/runtime/schema/ownership/root-module changes.** Base already composes
  `orpc.connectors`, `orpc.monitors`, `orpc.traces`, `orpc.scheduleExecutors` and
  `orpc.registryMutations` from `packages/contracts/bff/index.ts`; BFF modules are registered.
- **No root `package.json`/lockfile/turbo/infra edits.**

## 5. Typed refusals, degraded paths and honest limits

- **Connectors**: read/history/query/test gated server-side to operator/admin/superAdmin and
  create/update/delete to admin/superAdmin; UI gates reads on `registry:write` and writes on
  `settings:manage` (access overview unresolved ⇒ server authority). Typed
  `query_not_read_only`, `query_empty`, `query_too_long`, `query_invalid`,
  `connector_driver_unavailable` (424), `database_connector_query_failed`/
  `database_connector_test_failed` (502) render as refusals; refused/failed attempts appear in
  persisted query history; passwords are write-only and never returned.
- **Heartbeat monitors**: one-time ping URL is shown only from create/rotate responses and kept
  in local state; list/get/history/timeline never carry a token. Evaluator lease state is
  read-only and refreshed explicitly (no polling). Notification transport remains the H08
  explicitly-unconfigured adapter (`not_called` honest) — the UI shows persisted state/events,
  never claims a page was delivered. Write actions gated on `settings:manage`; server enforces
  operator/admin read and admin write roles.
- **Traces**: distinct states for store unavailable, status read refusal (403/`analytics:read`)
  and status read error; search is disabled and no empty result is shown while the store is
  unavailable or status failed. `TraceExplorerPanel` keeps one-shot reads. Service links are
  name-based `/services?q=<serviceName>` because trace responses carry service names, not IDs;
  deployment/service/request/incident links appear only when span/resource attributes carry
  `deployer.service_id`, `deployer.deployment_id`, `deployer.request_id`/`http.request_id` or
  `deployer.incident_id`. **Honest limitation:** guaranteed deployment/service-ID links need a
  backend contract/repository change (expose stored claim IDs on trace schemas) — not done here;
  absent attributes show an honest "no linked attributes" line.
- **Schedule executors**: configure/update/suspend/resume/trigger/sync/delete wired to existing
  BFF endpoints. Only `active` is treated healthy; `provisioned`/`unknown`/`failed` are never
  shown active. Missing provider credentials surface typed `dependency_missing` refusals with
  dependency name and manual path; upstream errors and interval/placement/ownership refusals are
  rendered from the persisted operation/mapping refusal fields. Each click sends a fresh
  `crypto.randomUUID()` idempotency key; configure omits empty optional config fields; update/
  actions/delete use the executor mapping's `provider` and `rowVersion`; delete sends query
  params. No platform capability gate: runtime enforces project roles
  (`owner`/`maintainer`/`deployer` write, `member` read) and refusals are shown.
- **Registry mutations**: sibling management sheet is gated on `useCan('registry:write')` (fleet
  requires operator+ for all 13 mutation procedures, including reads; viewers get a read-only
  refusal and no queries are issued). Delete tag/manifest/policy require destructive
  `ConfirmDialog`s with type-to-confirm; shared-tag and referrer acknowledgements are explicit
  checkboxes defaulting to false (never sent silently). Retag/copy/policy forms validate bounds
  locally and send fresh idempotency keys; refused/failed/partial operation results are shown
  with refusal code/title/detail/dependency/manual path/retry-after and a retry action that
  generates a new key; `useMutationToast` `successWhen` prevents green success toasts for
  non-succeeded operations. Mutations invalidate `orpc.registryMutations.key()` (and
  `orpc.registries.key()` for content mutations) — never the whole cache. Policy writes are
  row-level audit only (H09 limit) and the UI does not claim ledger entries for them.

## 6. Validation actually run

All commands run from the worktree with `PATH="$HOME/.bun/bin:$PATH"`; no `tsc`/`bun x tsc`,
root build, `bun install`, lint or whole-workspace gates.

- `cd apps/dashboard && bun --bun vitest run src/domains/connectors/model.spec.ts src/domains/monitoring/model.spec.ts src/domains/traces/model.spec.ts src/domains/schedules/models/schedule-executor-model.spec.ts src/domains/schedules/schedule-form.spec.ts src/domains/registries/models/mutations-model.spec.ts src/domains/registries/models/mutations-form.spec.ts`
  → **7 files / 71 tests passed**.
- Combined run including i18n: same 7 specs + `src/i18n/messages/messages.spec.ts` +
  `src/i18n/messages/coverage.spec.ts` → **8 files passed / 80 tests passed**; `coverage.spec.ts`
  had one failure in `keeps the literal allowlist exact` for pre-existing unrelated stale entries
  in `apps/dashboard/src/app/(app)/templates/page.tsx` (`"Page"`, `"of"`, `"templates"`) from a
  concurrent workstream (that file was not touched by I08). The I08-relevant
  `renders no unlisted literal copy` check passed.
- `bun fmt --check <all I08-touched TS/TSX files>` → **all matched files formatted** (`bun fmt`
  run only on touched files; 2 route.info files reformatted, 35 unchanged).
- Worker-level targeted runs before manager merge: connectors/monitoring model specs **2 files /
  16 tests passed**; traces/schedules specs **3 files / 36 tests passed**; registries mutations
  specs **2 files / 19 tests passed**.
- Not run (per I00 resource rules): `tsc`/type-check/lint/`bun check`, BFF OpenAPI/SDK/docs
  regeneration (no contract changes), root-wide format/lint. Route registry generator is absent
  in this worktree, so `routes/index.ts` regeneration is a primary follow-up (§4.1).

## 7. Blockers / primary follow-ups

1. Apply §4.1–§4.3: regenerate/add `Connectors` and `MonitoringHeartbeats` route builders, add
   nav items and en/de catalog keys together. Until then the new route pages render by URL, but
   typed nav links/builder imports are absent.
2. No I08 backend/contract blocker. Guaranteed trace→deployment/service-ID links remain a
   documented backend limitation (needs trace response claim IDs); current UI links by service
   name search and present `deployer.*` attributes honestly.
3. Concurrent worktree noise to preserve: unrelated I-wave changes (including
   `apps/dashboard/src/app/(app)/templates/page.tsx` stale literal-allowlist entries reported by
   `coverage.spec.ts`, and other managers' files) are not part of I08.
4. Optional future hardening: schedule executor panel displays operations from the status read
   (bounded 20); the separate `operations` endpoint/hook is wired for a future longer ledger view.

## 8. Commit plan (primary owns commits/pushes)

Suggested grouping:

1. **Connectors + heartbeat monitors** →
   `apps/dashboard/src/app/(app)/connectors/**`,
   `apps/dashboard/src/app/(app)/monitoring/heartbeats/**`,
   `apps/dashboard/src/domains/connectors/**`, `apps/dashboard/src/domains/monitoring/**`
   (including deleting `client.ts`) → `feat(dashboard): mount connectors and heartbeat monitor operator surfaces`.
2. **Traces + schedule executors** →
   `apps/dashboard/src/app/(app)/metrics/traces/**`,
   `apps/dashboard/src/domains/traces/**`, `apps/dashboard/src/domains/schedules/**` →
   `feat(dashboard): add persisted OTLP trace explorer and schedule executor console`.
3. **Registry mutations** → `apps/dashboard/src/app/(app)/settings/registries/page.tsx`,
   `apps/dashboard/src/domains/registries/**` →
   `feat(dashboard): add registry tag/manifest mutations and policy management`.
4. **Shared wiring (primary)** → `apps/dashboard/src/routes/index.ts`,
   `apps/dashboard/src/lib/nav/nav.ts`, `apps/dashboard/src/i18n/messages/{en,de}.ts` →
   `feat(dashboard): wire I08 routes, nav and catalog keys`.
5. **Docs** → `docs/feature-wave/I08-integration.md` →
   `docs(feature-wave): record I08 operator surfaces integration handoff`.
