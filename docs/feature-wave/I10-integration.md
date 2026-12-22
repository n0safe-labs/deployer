# I10 integration — DX, docs & accessibility

Bundle **I10** of the I-wave (`docs/feature-wave/I00-roadmap.md`, slot range
0413–0417): command palette actions; docs portal truth refresh + in-console
contextual help; accessibility automation + autofocus backlog closure + rule
promotion; docs governance (source-linked catalogue, docs-same-change gate,
archived superseded docs); mount the remaining operator panels (H08 runtime-log
retention, H09 node-telemetry snapshot, compact `/oncall` mobile route).

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`,
base `7e403e6b8`. No manager or worker committed or pushed. Shared integration
files (root `package.json`/`bun.lock`/turbo, `.github/workflows/ci.yml`,
`infra/**`, dashboard shell/nav/routes/settings-areas, i18n catalogs and
`literal-allowlist.ts`, schema/contract/BFF barrels and ownership, app module
registrations) were **not** edited; exact snippets are in §3.

## 1. Slots, tables and migrations

Reserved I10 slots **0413–0417** (`20261216025400_0413_*` …
`20261216025800_0417_*`) are **unused**: no schema or migration changes were
needed. No migration file was created, and no shipped slot was reused or edited.

## 2. What shipped

### 2.1 Command palette actions

- `apps/dashboard/src/components/shell/command-menu.tsx` mounts a new
  `CommandActionDialog` outside the palette dialog (palette closes first; the
  action dialog owns focus) and adds a `Command actions` group plus a
  `Recent commands` empty-state group.
- `apps/dashboard/src/components/shell/command-actions/`:
  - `command-actions-model.ts` — pure registry of operator actions (deploy,
    redeploy, rollback, restart, scale, approve, connect-node, restart managed
    web), each with permission, risk tier, confirm/parameter mode, consequence,
    parameter field schema, validation (`validateActionParameters`), permission +
    palette-needle filtering (`filterCommandActions`).
  - `command-actions-copy.ts` — all user-visible action/confirm/field copy in a
    `.ts` module (no JSX literals, no catalog/allowlist edits).
  - `command-recent.ts` — bounded (8) recent-command list in browser storage via
    the existing `preferences/storage` helpers; unknown/malformed ids dropped.
  - `command-action-dialog.tsx` — confirm dialog (`Dialog` with Cancel first,
    initial focus on Cancel, Escape/overlay/X cancel, pending blocks every close
    path, failed confirm keeps the dialog open with one danger `InlineAlert`) and
    `FormSheet` parameter prompts using `Field`/`useFormState`. Calls existing
    domain mutations: `useTriggerRelease`, `useRedeployRelease`,
    `useRollbackRelease`, `useRestartService`, `useScaleApplyRelease`,
    `useApproveRelease`, `useIssueJoinToken`, `useRestartManagedWeb`. Join-token
    success reveals the token once in a dialog; failures show the typed error and
    keep the form open; recents are recorded only after the mutation resolves.
  - Permission gating uses the existing `useCan` capability hook
    (`deployment:create`, `deployment:rollback`, `service:update`,
    `approval:approve`, `cluster:join-token:reveal`, `settings:manage`); the
    server remains authoritative and refusals surface honestly.
- Tests: `command-actions.spec.ts`, updated `command-menu-model.spec.ts`,
  updated `test/components/command-palette.spec.tsx` (existing keyboard test now
  asserts the real Board → Search → Groups order).

### 2.2 Docs portal truth refresh + contextual help

- `apps/doc/content/docs/reference/status.mdx` rewritten: D–H shipped features
  are **Available** (or **Available with limits**) with honest limits, and the
  remaining **Not built yet** list names the real gaps (wait-for-CI, metric-gated
  canary, maintenance page, staged changes, admission rules/compliance/scorecards,
  firewall/bot/DDoS, static outbound/VPN, event-driven scaling/GPU/BYOC, cost per
  node, AI agents/sandboxes, archive-as-source). No `Planned`/`Designed` rows
  remain in the status page.
- Stale status callouts/tables refreshed across `apps/doc/content/docs/**`:
  `index.mdx`, getting-started (3), concepts (9), operate (9), organization (4),
  traffic (4), guides (2), reference (4). Links use existing portal paths; no
  generated API reference files were hand-edited.
- `apps/dashboard/src/lib/docs/contextual-docs.ts` — pure route→docs mapping
  (`DOCS_BY_SURFACE`, longest-prefix route rules, base-URL/path validation,
  trailing-slash static-export URLs, explicit `unmapped` / `unconfigured` /
  `ready` states; no dead links). `contextual-docs.spec.ts` covers mappings,
  URL normalization/refusals and unmapped routes.
- `apps/dashboard/src/lib/docs/docs-copy.ts` — copy module for the docs links.
- `apps/dashboard/src/components/shell/docs-help-link.tsx` — new owned component
  exporting `ShellDocsLink` (docs home icon link) and `DocsHelpLink` (contextual
  per-page link); both render nothing when the base URL is absent or the route is
  unmapped. Shared wiring snippets are in §3.2.

### 2.3 Accessibility automation, autofocus fixes and rule promotion

- Axe-core Playwright checks added under `packages/e2e-dashboard/src/`:
  - `fixtures/axe.ts` resolves `axe-core` from the existing transitive install
    (package resolution first, then the Bun isolated store path; no new npm
    dependency required), injects `axe.min.js`, runs WCAG 2.x A/AA tags and
    asserts zero serious/critical violations.
  - `a11y.spec.ts` covers `/signin`, `/device`, `/services`, `/releases`,
    `/approvals` and dialogs (command palette, phone nav drawer at 390×844,
    approval decision sheet via `fixtures/approval.ts` local routes).
  - Picked up automatically by `apps/dashboard/playwright.config.ts` (`testDir:
    packages/e2e-dashboard/src`, `testMatch: **/*.spec.ts`).
- Six recorded `autoFocus` sites fixed without stealing dialog initial focus:
  - `app/(app)/approvals/_components/approval-decision-sheet.tsx` — removed
    `autoFocus`; existing `onOpenAutoFocus` already focuses Cancel.
  - `app/(app)/approvals/_components/approval-sheet.tsx` — StatusSheet focuses
    Close via `onOpenAutoFocus` ref; `autoFocus` removed.
  - `app/device/page.tsx` — ref + effect focuses device-code input when
    `status === 'ready'` (`preventScroll`).
  - `domains/topology/components/create-service/steps/name-step.tsx` — ref +
    mount effect focus.
  - `domains/tree/components/groups-projects/group-picker.tsx` — popover
    `onOpenAutoFocus` focuses the search input.
  - `domains/tree/components/settings/value-control.tsx` — `FreshTextInput`
    wrapper focuses a fresh map row via ref + effect.
- `scripts/a11y-audit-backlog.json` updated to `"counts": {}` (0 findings).
- `tooling/config-eslint-org/src/nextjs.ts`: `no-autofocus` promoted from
  `JSX_A11Y_BACKLOG` / `JSX_A11Y_BACKLOG_FROZEN` to `JSX_A11Y_ENFORCED`
  (enforced 24, backlog 8, frozen 8); stale comment fixed.
- `docs/design/accessibility.md`: §1 counts/promotion, §2 no-`autoFocus` focus
  contract, §12 CI wiring, §13 checklist, §14 empty backlog + new §14.1 axe
  Playwright automation coverage, threshold, injected axe-core and limits.

### 2.4 Docs governance

- `scripts/gen-docs-catalogue.ts` — deterministic generator for
  `docs/feature-catalogue.md` derived from live sources: feature-wave roadmaps
  and integration records, dashboard `route.info.ts` files, contract package
  barrels and `table-ownership.ts` (imported directly; no new deps). Supports
  default write, `--write`, and read-only `--check` (exit 1 when stale).
- `scripts/check-docs-same-change.ts` — pure mapping of changed source areas
  (`dashboard-route`, `contract`, `schema-ownership`, `script`, `feature-wave`)
  to required docs globs; `--base <ref>` / `GITHUB_BASE_REF` /
  `origin/rewrite-v3`; `--files` for synthetic/test runs; skips honestly (exit 0)
  when git/base is unavailable; exits 1 naming missing docs.
- Specs: `scripts/__tests__/gen-docs-catalogue.spec.ts`,
  `scripts/__tests__/check-docs-same-change.spec.ts`; both added to
  `scripts/vitest.config.mts` include list.
- `docs/feature-catalogue.md` generated; `docs/docs-governance.md` documents both
  mechanisms, commands, limits and archive policy; `docs/README.md` links them.
- Archived superseded docs under `archive/docs/` (with `archive/docs/README.md`):
  `EFFECT-MIGRATION-PROMPT.md`, `dashboard-tree-handoff-prompt.md`,
  `domain-system-deep-audit.md`, `enhancement-overview-50.md` (zero live inbound
  links).

### 2.5 Remaining operator panels mounted

- **H08 runtime-log retention**: new route
  `apps/dashboard/src/app/(app)/settings/retention/` (`page.tsx`, `route.info.ts`,
  `loading.tsx`, `error.tsx`) renders `RuntimeLogRetentionPanel`.
  `domains/retention/` endpoint comment updated; panel copy/state polished
  (forbidden reads show a denied `InlineAlert` rather than a retryable
  `ReadError`; duplicate `KeyValueList` label avoided; status panel uses its own
  title/description). Panel already owns loading/empty/refused/archive-unavailable
  states and one-shot reads (no polling).
- **H09 node telemetry**: `domains/fleet/endpoints.ts` adds
  `nodeTelemetryInventory` / `nodeTelemetrySnapshots`;
  `hooks/node-telemetry-hooks.ts` adds one-shot `useNodeTelemetry` and
  `useNodeTelemetrySnapshots`; new `components/node-telemetry-panel.tsx` renders
  `StatusMark` fresh/stale/unknown states with reason/age, `KeyValueList` facts
  (missing values show an explicit unknown badge + reason, never zero/healthy),
  source agent, redacted fields and recent snapshots; typed 404 `Missing`, 403
  denied `InlineAlert`, generic `ReadError` retry, unknown/empty states. New
  `models/node-telemetry-copy.ts` and `nodeTelemetryTone` helper; view spec
  added. Mount snippet for the existing node page is in §3.5.
- **Compact `/oncall` mobile route**: new
  `apps/dashboard/src/app/(app)/oncall/` (`page.tsx`, `route.info.ts`,
  `loading.tsx`, `error.tsx`, `_components/compact-sections.tsx`) renders
  mobile-first cards/lists (no `DataTable`) for on-call now, active overrides,
  upcoming handoff and latest escalation attempts, with explicit Refresh and a
  link to full `SettingsOnCall`; one-shot `useOnCallOverview`, typed
  `Missing`/forbidden/`ReadError`/stale/empty states, read-only (on-call contract
  has no ack mutation). Pure `domains/on-call/models/compact-model.ts` + spec;
  copy in `domains/on-call/copy.ts`.

## 3. Shared wiring snippets (primary applies — NOT edited by I10)

### 3.1 Command palette

None. `CommandMenu` is already mounted in the shell; new copy lives in
`command-actions-copy.ts`, so no catalog/allowlist edits are required.

### 3.2 Docs/help entry + contextual links

Dashboard app-config boundary — add to `apps/dashboard/src/lib/api/site-url.ts`
(or the app config module; dashboard business code must not read `process.env`
directly):

```ts
export function docsUrl(): string | undefined {
    const raw = process.env.NEXT_PUBLIC_DOC_URL?.trim()
    return raw === undefined || raw === '' ? undefined : raw
}
```

`infra/docker/compose/common/dashboard/docker-compose.config.dev.yml` (and prod
equivalent) pass the already-validated env:

```yaml
NEXT_PUBLIC_DOC_URL: ${NEXT_PUBLIC_DOC_URL:-http://localhost:${NEXT_PUBLIC_DOC_PORT:-3020}}
```

`apps/dashboard/src/components/shell/header.tsx` — global Docs entry:

```tsx
import { docsUrl } from '@/lib/api/site-url'
import { ShellDocsLink } from './docs-help-link'

// inside ShellHeader right-side cluster, after <InboxLink />:
<ShellDocsLink baseUrl={docsUrl()} />
```

Contextual link mount (page header actions or shell), same props:

```tsx
import { docsUrl } from '@/lib/api/site-url'
import { DocsHelpLink } from '@/components/shell/docs-help-link'

<DocsHelpLink baseUrl={docsUrl()} className="hidden sm:inline-flex" />
```

Optional later: convert `domains/tree/components/overview/starting-points.tsx`'s
plain-text docs note to `<DocsHelpLink />`; its literal allowlist entries
`literal-allowlist.ts:11397` and `:11402` then become stale and must be removed
in the same change. Optional i18n keys if the copy module is later migrated:

```ts
// en.ts
'shell.docs': 'Documentation',
'shell.docsForPage': 'Documentation for this page',
'shell.docsOpen': 'Open Deployer documentation (opens in a new tab)',
'shell.docsForPageOpen': 'Open documentation for this page (opens in a new tab)',
// de.ts
'shell.docs': 'Dokumentation',
'shell.docsForPage': 'Dokumentation für diese Seite',
'shell.docsOpen': 'Deployer-Dokumentation öffnen (öffnet in einem neuen Tab)',
'shell.docsForPageOpen': 'Dokumentation für diese Seite öffnen (öffnet in einem neuen Tab)',
```

### 3.3 Accessibility automation

No root `package.json` or CI change is required: `a11y.spec.ts` runs inside the
existing opt-in `dashboard-e2e` job via `bun --cwd packages/e2e-dashboard run
test:e2e`. Optional direct dependency + script for clarity:

```json
// packages/e2e-dashboard/package.json devDependencies (then bun install)
"axe-core": "4.14.1"
// scripts
"test:a11y": "playwright test --config ../../apps/dashboard/playwright.config.ts a11y"
```

Optional dedicated CI step (inside `dashboard-e2e`, after the existing Dashboard
e2e step):

```yaml
            - name: Dashboard a11y e2e (axe)
              env:
                  DASHBOARD_E2E_COMMAND: bun run start
              run: bun --cwd packages/e2e-dashboard run test:e2e a11y
```

`scripts/vitest.config.mts` already includes `scripts/__tests__/check-a11y-audit.spec.ts`.
Existing `check:a11y-audit` / `check:a11y-audit:test` root scripts and CI lines
need no change.

### 3.4 Docs governance

Root `package.json` scripts:

```json
"docs:catalogue": "bun --bun scripts/gen-docs-catalogue.ts",
"check:docs-catalogue": "bun --bun scripts/gen-docs-catalogue.ts --check",
"check:docs-catalogue:test": "bun --bun vitest run --config scripts/vitest.config.mts scripts/__tests__/gen-docs-catalogue.spec.ts",
"check:docs-same-change": "bun --bun scripts/check-docs-same-change.ts",
"check:docs-same-change:test": "bun --bun vitest run --config scripts/vitest.config.mts scripts/__tests__/check-docs-same-change.spec.ts",
```

`.github/workflows/ci.yml` — `checks` job `with.scripts`, after
`check:a11y-audit:test`:

```yaml
                check:docs-catalogue
                check:docs-catalogue:test
                check:docs-same-change:test
```

`.github/workflows/ci.yml` — `build` job (already `fetch-depth: 0`), after the
runtime protocol/SDK docs gate step:

```yaml
            - name: Docs same-change gate
              run: bun run check:docs-same-change -- --base "${{ github.event.pull_request.base.sha || github.event.before || 'origin/rewrite-v3' }}"
              env:
                  GITHUB_BASE_REF: ${{ github.base_ref }}
```

`scripts/vitest.config.mts` already includes both new specs (applied by I10).

Optional docs-portal catalogue page (primary or docs owner; not created because
the portal content is generated from `content/docs`):

```mdx
---
title: Source-linked catalogue
description: Feature waves, dashboard routes, contract modules and table ownership derived from source.
---

The canonical generated catalogue lives in the repository at `docs/feature-catalogue.md`,
derived from feature-wave roadmaps/integration records, dashboard `route.info.ts` files,
contract barrels and `table-ownership.ts`. Regenerate with
`bun --bun scripts/gen-docs-catalogue.ts`; verify with
`bun --bun scripts/gen-docs-catalogue.ts --check`.
```

Add `"catalogue"` to `apps/doc/content/docs/reference/meta.json` `pages`.

### 3.5 Mounted panels

`apps/dashboard/src/routes/index.ts` — add imports and builders (or run the
declarative-routing generator when available):

```ts
import * as OncallRoute from '@/app/(app)/oncall/route.info'
import * as SettingsRetentionRoute from '@/app/(app)/settings/retention/route.info'
```

```ts
export const Oncall = makeRoute(
    '/oncall',
    { ...defaultInfo, ...OncallRoute.Route },
    { page: OncallRoute.page, layout: OncallRoute.layout }
)
export const SettingsRetention = makeRoute(
    '/settings/retention',
    { ...defaultInfo, ...SettingsRetentionRoute.Route },
    {
        page: SettingsRetentionRoute.page,
        layout: SettingsRetentionRoute.layout,
    }
)
```

`apps/dashboard/src/app/(app)/settings/settings-areas.ts` — import `Archive`
from `lucide-react` and `SettingsRetention` from `@/routes`, then add to
`SETTINGS_AREAS` (platform group):

```ts
    {
        href: SettingsRetention(),
        title: 'Runtime-log retention',
        description:
            'Runtime-log retention policies, bounded enforcement runs and archive sink availability.',
        icon: Archive,
        group: 'platform',
    },
```

`apps/dashboard/src/lib/nav/nav.ts` — import `PhoneCall` from `lucide-react`
and `Oncall` from `@/routes`, then add to `WORK`:

```ts
    {
        href: Oncall(),
        labelKey: 'nav.onCall',
        icon: PhoneCall,
        descriptionKey: 'nav.onCall.description',
    },
```

`apps/dashboard/src/i18n/messages/en.ts`:

```ts
    'nav.onCall': 'On-call',
    'nav.onCall.description':
        'Who is on call now, active overrides and recent escalations',
```

`apps/dashboard/src/i18n/messages/de.ts`:

```ts
    'nav.onCall': 'Bereitschaft',
    'nav.onCall.description':
        'Wer gerade Bereitschaft hat, aktive Vertretungen und letzte Eskalationen',
```

`apps/dashboard/src/app/(app)/fleet/nodes/[nodeId]/page.tsx` — mount
`NodeTelemetryPanel` (it owns its reads) beside `NodeFactsPanel`:

```ts
import { NodeTelemetryPanel } from '@/domains/fleet/components/node-telemetry-panel'
```

```tsx
            <div className="grid items-start gap-6 xl:grid-cols-2">
                {registered && data.hardware != null && data.capacity != null ? (
                    <NodeFactsPanel
                        labels={node.labels}
                        hardware={data.hardware}
                        capacity={data.capacity}
                    />
                ) : null}
                <NodeTelemetryPanel nodeId={nodeId} />
            </div>
```

## 4. Typed refusals, degraded paths, limits

- **Palette actions**: missing permission hides the action; server refusals are
  shown in the dialog's single danger alert and the dialog stays open (no fake
  success); join-token issuance returns the one-time token only from the server
  response; recent commands are browser-local UI history only, bounded and
  malformed-safe. Project-scoped actions still rely on server authorization.
- **Docs/help**: docs links render nothing when `NEXT_PUBLIC_DOC_URL` is unset
  or malformed or the route has no mapping — no dead/guessed links. Status page
  marks limits (archives not attachable, group-wide tool attachment, prefill,
  BYOC partial) rather than overclaiming.
- **A11y**: source-mode `check:a11y-audit` proves source-detectable rules only;
  axe Playwright covers browser-rendered routes/dialogs at serious/critical
  threshold and does not replace manual/screen-reader review. Playwright spec
  was not executed here (no built dashboard; builds disallowed).
- **Docs governance**: catalogue is a source index, not a product narrative;
  historical `docs/feature-status/**` and dated audits are intentionally not
  sources. Docs-same-change gate skips with exit 0 when git/base is unavailable
  and must run in a full-history job; it is not in the reusable `checks` job.
- **Mounts**: node telemetry unknown/stale never render as healthy, and missing
  facts show unknown + reason; 404/403/read-error states are explicit. On-call
  compact route is read-only (no ack mutation in on-call contract; links to
  settings/approvals). Retention archive sink unavailability refuses without
  deleting, surfaced by the panel. No polling anywhere (one-shot queries +
  explicit Refresh).

## 5. Validation actually run

Commands run from the worktree root unless noted; targeted specs only, no
`tsc`/`bun check`/root build/lint/install/repo-wide gates.

- `cd apps/dashboard && bun --bun vitest run src/components/shell/command-menu-model.spec.ts src/components/shell/command-actions/command-actions.spec.ts src/domains/retention/model.spec.ts src/domains/fleet/models/node-telemetry-model.spec.ts src/domains/fleet/models/node-telemetry-view.spec.ts src/domains/on-call/models/compact-model.spec.ts src/lib/docs/contextual-docs.spec.ts`
  → **7 files / 51 tests passed**.
- `cd apps/dashboard && bun --bun vitest run --config vitest.component.mts test/components/command-palette.spec.tsx test/components/approval-sheet.spec.tsx`
  → **2 files / 25 tests passed**.
- `cd apps/dashboard && bun --bun vitest run src/i18n/messages/coverage.spec.ts`
  → **1 file / 6 tests passed** (no new literals/allowlist drift).
- `cd tooling/config-eslint-org && bun --bun vitest run src/nextjs.test.ts`
  → **1 file / 5 tests passed**.
- `bun --bun vitest run --config scripts/vitest.config.mts scripts/__tests__/gen-docs-catalogue.spec.ts scripts/__tests__/check-docs-same-change.spec.ts scripts/__tests__/check-a11y-audit.spec.ts`
  → **3 files / 60 tests passed** on the final rerun (an earlier concurrent-load
  run hit the 5s timeout on `keeps the real source trees on the committed
  backlog`; rerun alone passed 27/27).
- `bun --bun scripts/check-a11y-audit.ts`
  → **PASS** — 0 recorded sites (source fallback).
- `bun --bun scripts/gen-docs-catalogue.ts --check` → PASS after final regen
  (initially stale because new routes/I10 record landed after generation).
- `bun --bun scripts/check-docs-same-change.ts --base origin/rewrite-v3`
  → **PASS** — 207 changed files, 4 mapped areas documented (concurrent
  workstream changes included). Synthetic violation exits 1 with required docs
  globs (worker run).
- `bun fmt <touched files>` per worker; final touched-file check in integration.

## 6. Blockers / primary follow-ups

1. Apply §3.2–§3.5 shared snippets (docs URL accessor + compose env + header
   link; root scripts + CI lines; routes/index.ts entries, settings-areas, nav +
   en/de keys; fleet node page mount). Regenerate the route registry/SDK/docs/
   literal allowlist as usual.
2. Re-run `bun --bun scripts/gen-docs-catalogue.ts` after all I-wave managers
   land so the catalogue includes their routes/contracts/integration records,
   then commit it; wire `check:docs-catalogue` and the docs-same-change step in
   CI per §3.4.
3. The axe Playwright spec was not executed (no built dashboard); run it in the
   opt-in `dashboard-e2e` job (or `cd packages/e2e-dashboard && bun run test:e2e
   a11y`) once a build exists. Optional: add direct `axe-core` devDependency and
   `test:a11y` script.
4. Run the axe Playwright spec in a quiet browser job; the source-only run here
   cannot execute it (see item 3). The full scripts guard suite was rerun green
   (3 files / 60 tests).
5. Palette action visibility uses platform `useCan` capabilities; project-scoped
   actions are still authorized by the server (and hidden if the platform
   capability set lacks the permission). If product wants project-role-aware
   palette gating, follow the release page's `releaseAuthority` pattern after
   the service/release id is entered.
6. No schema/migration/backend changes; slots 0413–0417 recorded unused.

## 7. Commit plan

None — manager and workers never commit or push; primary integrates, validates,
commits and pushes. Suggested grouping:

1. **Palette** → `apps/dashboard/src/components/shell/command-menu.tsx`,
   `components/shell/command-actions/**`,
   `test/components/command-palette.spec.tsx` →
   `feat(dashboard): add permission-checked command palette actions`.
2. **Docs truth/help** → `apps/doc/content/docs/**`,
   `apps/dashboard/src/lib/docs/**`,
   `components/shell/docs-help-link.tsx` →
   `docs(portal): refresh feature status and add contextual help`.
3. **A11y** → six autofocus site files,
   `scripts/a11y-audit-backlog.json`,
   `tooling/config-eslint-org/src/nextjs.ts`,
   `docs/design/accessibility.md`,
   `packages/e2e-dashboard/src/{a11y.spec.ts,fixtures/axe.ts,fixtures/approval.ts}`
   → `feat(a11y): automate axe checks and enforce no-autofocus`.
4. **Docs governance** → `scripts/{gen-docs-catalogue,check-docs-same-change}.ts`,
   `scripts/__tests__/*`, `scripts/vitest.config.mts`,
   `docs/{feature-catalogue,docs-governance,README}.md`,
   `archive/docs/**` →
   `docs(governance): generate source catalogue and gate docs-same-change`.
5. **Operator mounts** → `domains/{retention,fleet,on-call}/**`,
   `app/(app)/{oncall,settings/retention}/**` →
   `feat(dashboard): mount retention, node telemetry and compact on-call`.
6. **Handoff** → `docs/feature-wave/I10-integration.md` →
   `docs(feature-wave): record I10 integration handoff`.
