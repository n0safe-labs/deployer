# D09 integration — first-run excellence (guided first project, onboarding checklist, post-setup health sweep)

Branch `dwave`, worktree `/Users/mathis/.local/share/opencode/worktree/dwave`.
Nothing in D09 was committed by any worker; the primary wires the shared files
below and commits.

**Status (updated after W1/W2 landed):** W1 and W2 are now in the worktree
and verified read-only by W3 against the real files — contract
`packages/contracts/bff/modules/onboarding.ts`, BFF module
`apps/api/tier/bff/src/modules/onboarding/**`, schema sources
`packages/schema/src/global/platform/{onboarding-progress,health-sweep}.ts`,
migrations `0203`–`0205`, dashboard domain
`apps/dashboard/src/domains/onboarding/**` and the Board mount. §§2–7 below
are now exact paste-ready snippets against verified anchors in the four
shared files the primary still owns; §9 is the completed reconciliation
(pinned expectation vs landed reality, including every difference found).
The four shared files did **not** yet contain the onboarding lines when W3
re-verified (their current diffs are other bundles'), so the snippets are
still to apply — nothing below claims otherwise.

Schema package correction (applies to the whole D-wave): the schema package is
**`packages/schema`** (`@deployer/schema`), sources under
`packages/schema/src/global/...`, migrations under
`packages/schema/migrations/global/<timestamp>_<slot>_<name>/migration.sql`.
There is no `packages/nest/schema` in this tree.

## 0. What W3 changed (this workstream only)

Owned paths only: `apps/setup/src/**` (post-setup hand-off) and this file.
No `apps/api/**`, `packages/**`, `apps/dashboard/**`, barrel or root files were
edited.

| File                                                 | Change                                                                                                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/setup/src/components/setup/status-screens.tsx` | `DoneScreen` only: the existing primary CTA is extended into the guided hand-off (see §1). Additive health-sweep line. Auto-redirect untouched. |
| `apps/setup/src/lib/setup/redirect-target.ts`        | Two pure helpers: `withOnboardingGuide`, `postSetupBoardUrl`. No change to `postSetupRedirect` / `resolvePostSetupRedirect`.                    |
| `apps/setup/src/lib/setup/redirect-target.spec.ts`   | Specs for the two helpers.                                                                                                                      |
| `docs/feature-wave/D09-integration.md`               | This wiring sheet (new).                                                                                                                        |

### 1. The setup hand-off as landed

`DoneScreen` (`status-screens.tsx`) is the screen shown after setup when the
node already has a platform (`setup-app.tsx` `surface === 'done'`). It already
had exactly one primary CTA, fed by the server's own destination answer with a
host-rewrite fallback. W3 extended that one CTA instead of adding a second one:

- **Destination mechanism (no new env var, no hardcoded host).** The setup app
  has **no dashboard-URL env key**: `apps/setup/src/lib/env.ts`
  (`setupEnvSchema`) carries only `ORCHESTRATOR_URL`, `SETUP_API_URL`,
  `SETUP_CLAIM_TOKEN`, `SETUP_PORT`, `NODE_ENV`, `DEPLOYER_PREFIX`. The
  dashboard base is obtained exactly as before this change:
    1. `usePostSetupDestination()` → `setupClient.setup.getPostSetupDestination({})`
       (`apps/setup/src/lib/setup/hooks.ts`), answered server-side by
       `PostSetupDestinationService`
       (`apps/api/tier/bff/src/modules/setup/services/post-setup-destination.service.ts`),
       which returns `{ kind: 'dashboard', url }` only when the managed web app
       is enabled (dashboard origin wins over the derived `web.<host>` origin),
       else `{ kind: 'api-console', url: '<api origin>/setup/done' }`.
    2. Fallback while that answer is unavailable:
       `resolvePostSetupRedirect()` → `postSetupRedirect(window.location)`
       (`redirect-target.ts`), which rewrites a leading `setup.` hostname label
       to `web.` (keeping any deployment prefix) or stays a same-origin
       relative path, honouring a captured same-origin `?redirectTo=`.
- **Primary link.** When (and only when) the server answered
  `kind === 'dashboard'`, the existing CTA now reads
  **“Open the console — guided first project”** and points at
  `withOnboardingGuide(url)` — the dashboard base with `?onboarding=guide`
  appended (existing search/hash preserved, only the `onboarding` key set;
  relative stays relative, absolute must be http(s), anything else collapses
  to `/?onboarding=guide`).
- **Health-sweep invite.** When `kind === 'dashboard'`, a line under the
  next-steps panel reads “Then run the post-setup health sweep from the
  Board — open the Board.” The link is `postSetupBoardUrl(url)`: the same
  dashboard base reduced to its root `/` (captured path/query/hash dropped).
  The sweep itself runs from the Board UI (W2/W1); setup only links there.
- **Unchanged behaviour.** The DoneScreen auto-redirect is byte-for-byte the
  old logic: when the destination settled, no hints are pending and the kind
  is `dashboard`, `window.location.assign(url)` still fires with the **plain**
  destination URL (no `?onboarding=guide`). The button is the thing that
  carries the guide intent; the redirect target did not move. When the kind
  is `api-console`, or the destination answer has not arrived, the CTA keeps
  its old label/href and neither new link is rendered (see §8.2).

The destination route is the dashboard Board at route `/`
(`apps/dashboard/src/app/(app)/page.tsx`), where W2 has landed the mount:
`GuidedBoardPanel` in the main column and `OnboardingSidePanels` in the
right rail (imported from `@/domains/onboarding/components/board-panels`).
Verified follow-up finding: **W2 does not read `?onboarding=guide`** — no
`searchParams`/`useSearchParams` use exists in the onboarding domain or the
Board page; the guided panel renders from `onboarding.state` eligibility
(`isGuideVisible`). The parameter therefore stays purely advisory, exactly
as §8.2 records.

## 2. Schema barrel — `packages/schema/src/global/platform/index.ts` (primary)

Landed sources (verified): `onboarding-progress.ts` exports
`onboardingProgress` (`pgTable('onboarding_progress', …)`, line 61) and
`health-sweep.ts` exports `healthSweepRuns`
(`pgTable('health_sweep_runs', …)`, line 55) — exactly the pinned symbols.
**Verified anchor** (current file, lines 32–35):

```ts
export * from './seed-version'
export * from './status-page'
export * from './storage-bucket'
export * from './workload-identity'
```

Paste-ready: insert the two lines immediately after
`export * from './status-page'` (line 33):

```ts
export * from './status-page'
export * from './health-sweep'
export * from './onboarding-progress'
export * from './storage-bucket'
```

`packages/schema/src/global/index.ts` already re-exports `./platform/index`,
so no second barrel edit is needed there.

**Package `exports` entries are optional:** `packages/schema/package.json`
already carries the `"./*": { "types": "./dist/types/*.d.ts", "import": "./dist/esm/*.mjs", "require": "./dist/cjs/*.js" }`
wildcard, which resolves `@deployer/schema/global/platform/onboarding-progress`
and `@deployer/schema/global/platform/health-sweep` without explicit entries
(precedent: C09 verified the same for `feature-flag` /
`git-provider-connection`, `docs/feature-wave/C09-integration.md` §1). Add
explicit entries only if the primary prefers them, following the existing
`./global/platform/storage-bucket` shape.

## 3. Table ownership — `packages/schema/src/ownership/table-ownership.ts` (primary)

Writer verified in W1's module docblock: “The BFF owns only its two progress
tables” (`onboarding.module.ts` lines 23–33; sole Drizzle speaker is
`OnboardingStoreRepository` behind `OnboardingStorePort`). No
`SHARED_TABLES` entry was shipped — single-owner `'bff'` claims, matching the
house precedent for `global/platform/*` tables written by BFF modules
(`status_pages` etc.). **Verified anchor** (current file, lines 412–425, the
C09 `bff` block): insert immediately after `chatops_invocations: 'bff',`
(line 421), before the C09 OIDC comment (line 422):

```ts
    chatops_connections: 'bff',
    chatops_invocations: 'bff',
    // D09: onboarding guide progress and post-setup health-sweep runs. The
    // BFF onboarding module is the only writer (OnboardingStoreRepository);
    // the dashboard reads both through `onboarding.state`.
    onboarding_progress: 'bff',
    health_sweep_runs: 'bff',
    // C09: OIDC workload-identity federations. The BFF module is the writer
```

The registry comment is explicit that adding a table without claiming it
fails `table-ownership.spec.ts`, and claiming one twice also fails — these
two lines are the whole claim.

## 4. Migrations 0203–0205 — auto-discovered, no manifest entry (primary verifies)

**There is no migration manifest/journal to edit.** Evidence in
`packages/schema/src/migrations.ts`:

- `listGlobalMigrations()` (lines 121–136) reads the directory with
  `readdirSync`, keeps entries that are directories containing `migration.sql`,
  and sorts by directory name — a new directory is picked up with no registry
  edit.
- The `GLOBAL_MIGRATIONS_DIR` docblock (lines 69–73) states drizzle-orm ≥ 1.0
  reads `<out>/<timestamp>_<tag>/migration.sql` per migration and that a
  `meta/_journal.json` is **rejected outright** (“old drizzle-kit migration
  folders”).

W1's three directories have landed exactly that way (verified on disk, one
`migration.sql` each, no `meta/` directory exists under
`packages/schema/migrations/global/` — confirming there is no journal to
register in):

| Dir                                       | Content                                                                                                                                                    |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261213140000_0203_onboarding_progress` | `onboarding_progress` table (FKs to `organization`/`user` cascade; soft project/service/environment refs; status + row_version checks)                     |
| `20261213141000_0204_health_sweep_runs`   | `health_sweep_runs` table (`initiated_by` SET NULL; overall check) + org/created index                                                                     |
| `20261213142000_0205_onboarding_indexes`  | The two cross-table consistency checks (`completed_at` pinned to `completed`; `finished_at >= started_at`) + remaining indexes (incl. the GIN items index) |

Slot split differs from a naive one-table-per-slot guess only in that 0205
carries no new table — it is indexes/checks for 0203/0204. Timestamps are
strictly increasing in slot order and sort after 0170–0178/0188–0193 as
present. Nothing else to register. Do **not** generate these with
`db:global:generate` (it mints the rejected journal layout — see C09 §2).

## 5. Contracts barrel — `packages/contracts/bff/index.ts` (primary)

Landed contract (verified): `packages/contracts/bff/modules/onboarding.ts`
exports `onboardingContract = oc.router({ state, runGuidedStep, dismissGuide,
runHealthSweep })` (lines 206–246). Wire paths differ from the procedure
names — paste these into the barrel, not the paths:

| Procedure        | Wire path                        | Input shape                                                                                                                          |
| ---------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `state`          | `GET /onboarding/state`          | required zero-field **query** `z.object({})` (keeps `accessSelf`'s context an object — inbox-bell precedent, contract lines 211–215) |
| `runGuidedStep`  | `POST /onboarding/guided-steps`  | body `{ stepId }`                                                                                                                    |
| `dismissGuide`   | `POST /onboarding/dismiss-guide` | zero-field body `z.object({})`                                                                                                       |
| `runHealthSweep` | `POST /onboarding/health-sweep`  | zero-field body `z.object({})`                                                                                                       |

**Verified anchors** (current `packages/contracts/bff/index.ts`; onboarding
absent — the file's current diff is other bundles'). Four insertions, each
shown with its exact neighbouring lines:

```ts
// (a) import block — after line 37, before onCallContract (line 38):
import { notificationsContract } from './modules/notifications'
import { onboardingContract } from './modules/onboarding'
import { onCallContract } from './modules/on-call'

// (b) type BffContractShape — after line 105, before alerts (line 106):
    notifications: typeof notificationsContract
    onboarding: typeof onboardingContract
    alerts: typeof alertsContract

// (c) oc.router({...}) — after line 171, before alerts (line 172):
    notifications: notificationsContract,
    onboarding: onboardingContract,
    alerts: alertsContract,

// (d) re-exports — after line 244, before alerts (line 245):
export * from './modules/notifications'
export * from './modules/onboarding'
export * from './modules/alerts'
```

Then rebuild the barrel's types for its other consumers (package-scoped
script, exists in `packages/contracts/bff/package.json` as `build:types`):

```bash
cd packages/contracts/bff && bun run build:types
```

Note the asymmetry W2/W1 deliberately shipped: the dashboard domain and the
BFF controller both import the contract **by subpath**
(`@deployer/bff-contracts/modules/onboarding`), so neither waits on this
barrel (§7). The barrel entries above are still required for
`appContract`/`bffContract` completeness — and until (a)–(d) land,
`orpc.onboarding.*` does not exist on the dashboard's main client.

**Guard baseline (do not “fix”):** the root guards
`check:access-requirements`, `check:abort-signal`, `check:dashboard-polling`
and `check:design-tokens` are already red at the base tip from pre-existing
work (per primary baseline note) — not run as W3's gate, not D09's to fix.
For D09 itself: each of the four procedures declares exactly one access
middleware in W1's controller (`accessSelf` ×3, `accessDelegated` ×1 — §8.2),
so `check:access-requirements` is satisfied for the D09 procedures; no new
`refetchInterval`/`setInterval`, literal style values, or un-abortable
`Effect.tryPromise` appears in the D09 landed code (verified by grep over
the onboarding contract/module/domain trees: none).

## 6. BFF app-module registration — `apps/api/tier/bff/src/bff.module.ts` (primary)

Landed module (verified): `OnboardingModule` in
`apps/api/tier/bff/src/modules/onboarding/onboarding.module.ts` (line 34;
controllers `[OnboardingController]`; providers wire the four ports —
`OnboardingStorePort`, `OnboardingFactsPort`, `OnboardingGuidedPort`,
`OnboardingProbesPort` — plus `TemplateService`/`ProjectsWriteService`).
**Verified anchors** (current `bff.module.ts`; onboarding absent):

```ts
// (a) import block — after line 66 (NotificationsModule), before line 67:
import { NotificationsModule } from './modules/notifications/notifications.module'
import { OnboardingModule } from './modules/onboarding/onboarding.module'
import { OnCallModule } from './modules/on-call/on-call.module'

// (b) imports array, SCREENS section — after line 252, before line 253:
        StatusPageModule,
        OnboardingModule,
        ChatopsModule,
```

## 7. Dashboard binding — already landed, NO barrel wiring needed (W2)

This corrects W3's first draft: W2 deliberately does **not** go through the
barrel. Verified landed files in `apps/dashboard/src/domains/onboarding/`:
`client.ts`, `endpoints.ts`, `hooks.ts`, `invalidations.ts`, `model.ts`,
`model.spec.ts`, `components/{board-panels,guided-first-project,health-sweep-report,onboarding-checklist}.tsx`.

- `client.ts` imports the contract **by subpath** —
  `import { onboardingContract } from '@deployer/bff-contracts/modules/onboarding'`
  (line 7, “the CDN/notifications precedent” per its docblock) — builds its
  own `OpenAPILink` on `browserApiOrigin()` with credentials, and exports
  `onboardingClient` / `onboardingOrpc` (TanStack utils).
- `endpoints.ts` aliases that client (not `@/lib/orpc`): `onboardingEndpoints
= { state, runGuidedStep, dismissGuide, runHealthSweep }` from
  `onboardingOrpc.*` (lines 13–18) — same exported names/shapes W3 guessed,
  different source. Nothing to paste.
- `hooks.ts`: `useOnboardingState` (one deduped read, `keepPreviousData`),
  `useRunGuidedStep`, `useDismissGuide`, `useRunHealthSweep` — invalidated,
  never polled. Its imports (`@/lib/query`, `@/lib/invalidation`,
  `@/lib/use-mutation-toast`) are the dashboard's flat lib barrels — a
  **pre-existing base deliverable, not D09 wiring** (see §8.2).
- Board mount already applied in `apps/dashboard/src/app/(app)/page.tsx`:
  `GuidedBoardPanel` (main column, above the pre-existing `SetupChecklist`)
  and `OnboardingSidePanels` (right rail) imported from
  `@/domains/onboarding/components/board-panels`. No snippet needed. (The
  same page diff also mounts D06's `RecentFavouritesPanel` — not D09, not
  attributed here.)

The §5 barrel therefore matters only for `appContract` completeness and
non-onboarding consumers; the D09 screens work the moment §6 registers the
module, barrel or no barrel.

## 8. Features summary, honest degradations, and proposals not applied

### 8.1 Features (as landed by W1/W2 — verified)

- **Guided first project** — three server steps (`create_project`,
  `create_service_from_sample`, `create_environment`) driven by
  `onboarding.runGuidedStep`, persisted per (organization, user) in
  `onboarding_progress`; resumable (`lastError` recorded, failed step
  retryable), never blocking. `GuidedStep.detail` carries the **will-create
  preview while pending**, the result when completed, and the failure
  sentence when failed (contract lines 22–26, 114–118) — the state payload is
  what the dashboard shows _before_ a step runs. Eligibility
  (`eligibleForGuide`) is true only with no projects and neither completed
  nor dismissed. The setup hand-off deep-links to the Board
  (`/?onboarding=guide`, advisory — §8.2).
- **Onboarding checklist** — seven derived items (`project_exists`,
  `service_deployed`, `domain_or_ingress_reachable`, `first_release_succeeded`,
  `alert_rule_exists`, `backup_schedule_on`, `member_invited`), each
  `satisfied`/`pending`/`unknown` with `verifiable` flag and real evidence
  (kind + ref + href); dismissal via `onboarding.dismissGuide` is per-user
  server state.
- **Post-setup health sweep** — `onboarding.runHealthSweep` probes five
  areas (`api_reachable_ready`, `database_reachable_migrated`,
  `ingress_dashboard`, `first_admin_sign_in`, `background_workers_alive`)
  once, persists the whole report as one `health_sweep_runs` row, and
  returns it; `state.healthSweep` is the latest persisted run (`null` before
  the first) — never a fresh probe disguised as history. Invited from setup
  (§1) and from the Board side rail.

### 8.2 Honest degraded paths

- **`?onboarding=guide` is advisory — and unread.** Verified in the landed
  W2 code: no `searchParams`/`useSearchParams` read exists in
  `apps/dashboard/src/domains/onboarding/**` or the Board page.
  `GuidedBoardPanel` renders purely from `onboarding.state`
  (`isGuideVisible`: eligible + not completed/dismissed), so the setup
  hand-off's param changes nothing observable by itself; it is intent for a
  future reader, never state. Nothing in setup asserts guided state.
- **Guide completion ≠ deployed.** The sample step installs with
  `deploy: false` (`onboarding-guided.service.ts` line 126, via
  `TemplateService.install`): the service is created, not deployed. The
  `service_deployed` and `first_release_succeeded` checklist items therefore
  stay `pending` until the operator actually deploys/releases — by design,
  not a stuck guide.
- **Backup-schedule evidence is the singleton.** `backup_schedule_on` is
  proven by the platform backup schedule row with ref/id `'default'`
  (`onboarding-facts.repository.ts` lines 201–207, `enabled` flag), not a
  per-project schedule.
- **Created-id links are asymmetric (landed, intentional).** In
  `guided-first-project.tsx` (lines 102–123) only the **service** id links
  (route-builder `ServicesServiceId`); project and environment ids render as
  plain mono text — there is no id-only href for them, rather than a guessed
  route.
- **Access shape (verified in `onboarding.controller.ts`).** All four
  procedures sit behind `requireAuth` plus exactly one middleware:
  `runGuidedStep` uses `accessDelegated` (the downstream project/template
  services decide who may create; the BFF forwards credentials and records
  only its own progress row); `state`, `dismissGuide` and `runHealthSweep`
  use `accessSelf` keyed to the session user id + tenant organization, never
  request input. No capability gate in the dashboard hooks either — a
  downstream refusal surfaces as the mutation error text.
- **Flat dashboard lib barrels are not D09 wiring.** The onboarding hooks'
  `@/lib/query`, `@/lib/invalidation`, `@/lib/use-mutation-toast` imports
  resolve through the dashboard's pre-existing flat barrels (base
  deliverable); D09 added no lib/barrel entries.
- **No dashboard installed (API-only setup):** the server answers
  `kind: 'api-console'`. DoneScreen then shows the old “Open the API console”
  CTA to `/setup/done`, and **neither** the guided link **nor** the
  health-sweep line is rendered — linking to a `web.<host>` with no router
  would 404 (the exact failure `PostSetupDestinationService` exists to
  prevent). Manual path: enable the dashboard from the API console page, then
  open the Board `/`; the checklist appears there per eligibility.
- **Destination answer unavailable:** the CTA keeps the pre-existing fallback
  (`resolvePostSetupRedirect()` host-rewrite guess, label “Continue”) with no
  guide parameter — setup never guesses that a dashboard exists.
- **Auto-redirect path:** with no pending hints, DoneScreen auto-redirects to
  the plain dashboard URL (behaviour deliberately unchanged, §1). The
  operator lands on the Board `/` without the advisory param; the guide shows
  per eligibility there.
- **Fresh-install path (RunningScreen “Continue to the dashboard”)** is
  **not** changed by W3 (out of the done/status-screen scope): it still goes
  to the plain destination after sign-in. Optional primary snippet in §8.3.
- **Health sweep unknowns:** a sweep area that cannot be checked must surface
  as unknown/not-checked in the run record, never as a pass (house rule,
  `docs/architecture/17-console-contracts.md` §2/§6). Manual path if the
  sweep cannot answer: the platform-health surface
  (`apps/dashboard/src/app/(app)/platform-health/page.tsx`).
- **Pre-registration state:** until §6 registers `OnboardingModule`, the
  Board's subpath client has no procedures behind it — and W2 renders that
  honestly: `OnboardingSidePanels` shows skeleton rows while pending and a
  `ReadError` (“the onboarding checklist” / “the health sweep”) when the read
  fails unread, and `GuidedBoardPanel` renders nothing without state
  (`board-panels.tsx` lines 28–85). W3's setup links are harmless in that
  state. (§5's barrel is not on this critical path — §7.)

### 8.3 Proposals NOT applied (forbidden paths for W3 — primary's call)

**(a) API-side `/setup/done` page** (`apps/api/tier/bff/src/modules/setup/setup-done.page.ts`,
served by `setup-done.controller.ts` from `process.env.DASHBOARD_URL`). Today
it links the bare dashboard URL. If the primary wants the API-console fallback
page to carry the same intent, paste-ready change (escape discipline kept):

```ts
export function withOnboardingGuideParam(url: string): string {
    try {
        const parsed = new URL(url)
        parsed.searchParams.set('onboarding', 'guide')
        return parsed.toString()
    } catch {
        return url
    }
}
// in renderSetupDonePage:
const href = escapeHtml(withOnboardingGuideParam(dashboardUrl))
// and the action label:
Open the console — guided first project
```

Note this page is precisely the no-dashboard fallback, so its
`DASHBOARD_URL` link is only as good as that env value (default
`http://web.deployer.localhost` in `setup-done.page.ts`); the snippet changes
only the intent parameter, not that existing caveat.

**(b) Fresh-install ContinueButton** (`apps/setup/src/components/setup/running-screen.tsx`,
`ContinueButton`): after the successful sign-in it assigns the plain
destination. Optional, primary-only, keeping sign-in order:

```tsx
import { withOnboardingGuide } from '@/lib/setup/redirect-target'
// in ContinueButton, after signInWithEmail(identity) succeeds:
window.location.assign(isDashboard ? withOnboardingGuide(url) : url)
```

W3 did not apply either snippet: (a) is `apps/api/**`, (b) is outside the
done/status screen W3 was scoped to. No setup env var was introduced by
either the landed change or these proposals.

### 8.4 Required `packages/ui` change (D10 — not made by D09)

**None.** The landed hand-off uses only already-exported primitives as-is:
the pre-existing `Button variant="primary" size="lg" asChild` + `<a>` pattern
in `DoneScreen`, `Panel`, and token classes (`text-primary`,
`text-muted-foreground`) already used on the surrounding screens. The landed
W2 panels likewise use only existing `@deployer/ui/dashboard` primitives
(`Panel`, `Button`, `StatusMark`, `ReadError`, `SkeletonRows`). No new
primitive, prop or behaviour is required from D10's `packages/ui/**` work,
and W3 edited nothing under `packages/ui/**`. If a future hand-off variant
wanted a link-styled button primitive, that would be a D10-owned proposal —
it is not needed for §§1–7 above.

## 9. W1/W2 reconciliation — completed (verified against landed files)

All items below were re-verified read-only by W3 after W1/W2 landed. “Pinned”
= W3's first-draft expectation; “Landed” = what is on disk now.

| #   | Item                   | Pinned → Landed (differences marked)                                                                                                                                                                                                                                                                                                                      |
| --- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Contract file + router | `packages/contracts/bff/modules/onboarding.ts`, `onboardingContract`, procedures `state`/`runGuidedStep`/`dismissGuide`/`runHealthSweep` — **exact match** (lines 206–246). **Difference:** wire paths are `/onboarding/state`, `/onboarding/guided-steps`, `/onboarding/dismiss-guide`, `/onboarding/health-sweep` (§5 table), not bare procedure names. |
| 2   | Input shapes           | **Difference:** `state` takes a required zero-field query (`z.object({})` via `b.query`) so `accessSelf`'s context stays an object; `dismissGuide`/`runHealthSweep` take zero-field bodies, not no-input.                                                                                                                                                 |
| 3   | Guided step payload    | **Difference (additive):** `GuidedStep.detail` is the will-create preview while `pending`, result when `completed`, failure sentence when `failed` — not a result-only field.                                                                                                                                                                             |
| 4   | BFF module             | `OnboardingModule` at `apps/api/tier/bff/src/modules/onboarding/onboarding.module.ts` — **exact match**; ports `Onboarding{Store,Facts,Guided,Probes}Port`; services `onboarding.service` / `onboarding-guided.service` / `onboarding-probes.service`; repositories `onboarding-{store,facts}.repository`.                                                |
| 5   | Access middleware      | **Now verified per procedure:** all behind `requireAuth`; `runGuidedStep` → `accessDelegated` (downstream project/template decide); other three → `accessSelf` (session user key). One middleware each — §8.2.                                                                                                                                            |
| 6   | Schema sources         | `onboardingProgress` / `healthSweepRuns`, tables `onboarding_progress` / `health_sweep_runs` — **exact match**, incl. soft refs, JSONB steps/items, `row_version`, SET NULL `initiated_by`.                                                                                                                                                               |
| 7   | Migrations             | Slots 0203–0205 landed as `20261213140000_0203_onboarding_progress`, `…_0204_health_sweep_runs`, `…_0205_onboarding_indexes` (0205 = checks/indexes, no new table). No `meta/_journal.json` anywhere — auto-discovery finding (§4) confirmed by W1.                                                                                                       |
| 8   | Dashboard binding      | **Difference from W3's draft §7:** W2 imports the contract by subpath (`@deployer/bff-contracts/modules/onboarding`) in its own `client.ts` and aliases `onboardingOrpc.*` in `endpoints.ts` — **no barrel wiring needed** for the screens. §7 rewritten accordingly.                                                                                     |
| 9   | Board mount            | Landed in `apps/dashboard/src/app/(app)/page.tsx`: `GuidedBoardPanel` (main column) + `OnboardingSidePanels` (right rail) from `domains/onboarding/components/board-panels`. **Difference:** `?onboarding=guide` is **not read** anywhere in W2 — eligibility is `onboarding.state` only (§8.2).                                                          |
| 10  | Guide semantics        | **Landed specifics recorded in §8.2:** sample install `deploy: false` (service items stay pending until operator deploys); `backup_schedule_on` evidence is the `'default'` singleton row; only the service id links (project/environment ids are text).                                                                                                  |
| 11  | Still open (primary)   | §§2, 3, 5, 6 only: the four shared-file insertions (verified absent at re-check time; those files' current diffs are other bundles'). No residual name/path mismatch remains unresolved on the D09 side.                                                                                                                                                  |

## 10. Live-stack verification sequence (real commands only)

Scripts below are read from the packages' `package.json` files in this tree;
no command is invented. Order matters; heavy gates are the primary's.

```bash
# 0. Per-workspace gates (one workspace at a time; targeted, not root turbo)
bun check --no-script                                   # in packages/schema
bun check --no-script                                   # in packages/contracts/bff (after §5's build:types)
bun check --no-script                                   # in apps/api/tier/bff
bunx vitest run src/modules/onboarding                  # in apps/api/tier/bff (specs: onboarding.service.spec.ts, onboarding.model.spec.ts)
bunx vitest run src/domains/onboarding/model.spec.ts    # in apps/dashboard
bun check --no-script                                   # in apps/dashboard
bun check --no-script                                   # in apps/setup
bun --bun vitest run src/lib/setup/redirect-target.spec.ts  # in apps/setup (W3's spec)

# 1. Boot the dev stack (root `dev` script: dotenv + compose-run docker-compose.dev.yml all;
#    the orchestrator applies pending global migrations 0203-0205 at boot)
bun run dev                                             # repo root
bun run dev:ps                                          # confirm services up
bun run dev:logs                                        # watch boot/migration output

# 2. Setup hand-off (browser): finish/revisit setup so DoneScreen renders
#    (setup host), confirm:
#    - primary CTA = "Open the console — guided first project", href = <web origin>/?onboarding=guide
#    - health-sweep line links to <web origin>/
#    - with hints pending there is NO auto-redirect; with none, auto-redirect still
#      lands on the plain <web origin>/ (unchanged)

# 3. Guided flow + checklist (browser, Board at web origin `/`):
#    - landed with ?onboarding=guide (param unread by W2): guided panel shows
#      per onboarding.state eligibility (eligibleForGuide), each step's detail
#      previews what it will create before it runs
#    - run the steps (onboarding.runGuidedStep): sample service is created
#      with deploy:false, so service_deployed/first_release_succeeded stay
#      pending until the operator deploys; reload: progress persists
#    - dismiss the guide (onboarding.dismissGuide), reload: it stays dismissed

# 4. Health sweep (browser, Board):
#    - run the sweep (onboarding.runHealthSweep); each area shows a real verdict
#      or an honest unknown; reload and re-open state: the run persists
#      (health_sweep_runs row / latest run in onboarding.state)

# 5. Negative path: API-only/destination kind=api-console install ->
#    DoneScreen shows "Open the API console", no guided/sweep links (see §8.2)

# 6. Teardown/logs when done
bun run dev:logs
bun run dev:down
```
