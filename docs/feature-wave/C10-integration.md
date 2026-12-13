# C10 — AI-assisted ops, PWA/offline, accessibility (integration)

Bundle C10 of the C-wave roadmap: an advisory AI assistant with a persisted
suggestion/usage ledger and a kill switch, a PWA shell for offline reads and
phone approvals, and the accessibility/design-token gates. Three workers worked
in disjoint paths. **The snippets below were the shared-file delta. The primary
has since applied most of them (grep-verified on the `rewrite-v3` tree — see
§13); only the stragglers listed in §13 remain. Nothing here was committed by
this bundle.**

- Migration slots: **0176, 0177, 0178** only. The DDL is the AI backend worker's
  and is already in the shared tree; do not regenerate or hand-edit it.
- New schema tables: `ai_suggestions`, `ai_usage_events`, `ai_runtime_control`
  (all writer/owner: **bff**).
- New review bar: `docs/design/accessibility.md` (focus, contrast, live regions,
  tables, offline, tokens, PR checklist).
- This bundle edited no root `package.json`, `bun.lock`, `turbo.json`,
  `.github/**` or dashboard source; those shared files were applied by the
  primary from the snippets below. Primary-applied and grep-verified: §2 schema
  barrel, §3 table ownership, §4 contracts barrel (all four places), §5
  `AiModule` registration and the `ReleasesService` export, §6 `PwaRuntime`
  mount, nav entries and en/de i18n keys, §8 root `check:design-tokens` scripts,
  the `ci.yml` script lines and the `scripts/vitest.config.mts` include, and
  §9 `.env.example` AI block. The schema package lives at `packages/schema`
  (`@deployer/schema`).

> The `(app)` routes `/assistant` and `/approvals`, the PWA runtime and the
> offline library are worker-owned files, not shared-file edits. This doc wires
> them into the shell/nav/CI and nothing else.

## 1. Migrations

The three directories are already present. Slot times are `13:00/13:10/13:20`;
directory names sort after C08's `0170–0172` and C09's `0173–0175` because the
slot digits are compared after the shared timestamp (`0170 < 0176`).

| Slot | Directory                                | Table / job                                                               |
| ---- | ---------------------------------------- | ------------------------------------------------------------------------- |
| 0176 | `20261213130000_0176_ai_suggestions`     | `ai_suggestions`: one row per request, including refusals; evidence JSONB |
| 0177 | `20261213131000_0177_ai_usage_events`    | `ai_usage_events`: one row per attempt, null tokens/cost when unknown     |
| 0178 | `20261213132000_0178_ai_runtime_control` | `ai_runtime_control`: singleton `global` row; missing row means enabled   |

The BFF is the only writer. The provider key lives only in the BFF process; no
domain service receives it. `ai_runtime_control` is the day-to-day switch and
`AI_DISABLED=true` is the deployment-level hard stop — the row can never
re-enable what the environment disabled.

Do not edit the migration SQL to match this doc. The schema files
(`packages/schema/src/global/platform/ai-*.ts`) are the source of truth;
the migration directories are generated from them.

## 2. Schema platform barrel

`packages/schema/src/global/platform/index.ts` — add these three lines at
the top of the existing `export *` list (alphabetical, before `compliance`):

```ts
export * from './ai-runtime-control'
export * from './ai-suggestion'
export * from './ai-usage'
```

`ai-usage.ts` exports the `ai_usage_events` table; the file name and table name
deliberately differ.

Build the schema package before any consumer type-check (its `exports` point at
`dist/`):

```bash
cd packages/schema && bun run build
```

## 3. Table ownership

`packages/schema/src/ownership/table-ownership.ts`, in the existing
`bff:` block (next to `feature_flags` / `upgrade_runs`):

```ts
    // C10: advisory AI suggestions, their usage ledger and the singleton kill
    // switch. The BFF is the only writer: the provider call lives there, so no
    // domain service holds an API key.
    ai_suggestions: 'bff',
    ai_usage_events: 'bff',
    ai_runtime_control: 'bff',
```

This has landed: all three tables are claimed by `bff` above. The `bff`
owner comment still says "read-only composition"; the BFF already owns several
platform ledgers, so the sentence is stale but the ownership values are correct.

## 4. Contracts barrel

`packages/contracts/bff/modules/ai.ts` exists and exports `aiContract`. Wire it
through `packages/contracts/bff/index.ts` in four places:

```ts
// (a) imports — after `access`
import { aiContract } from './modules/ai'

// (b) BffContractShape — after `access`
    ai: typeof aiContract

// (c) the runtime router — after `access`
    ai: aiContract,

// (d) the module re-exports — near `access`
export * from './modules/ai'
```

`BffContractShape` must be updated too: the named shape is what keeps declaration
emit under TypeScript's serialization limit (TS7056). No app-contract copy needs
an edit — `apps/api/tier/bff/src/orpc/app-contract.ts` re-exports `bffContract`.

## 5. BFF module registration

`apps/api/tier/bff/src/bff.module.ts`:

```ts
// (a) import, next to the other screen modules
import { AiModule } from './modules/ai/ai.module'

// (b) in the `── SCREENS ──` list, after `AccessModule`
        AiModule,
```

`apps/api/tier/bff/src/modules/ai/ai.module.ts` is worker-owned; if its final
class/file name differs, the import path and the list entry must match it. The
BFF is the only process that holds `AI_API_KEY`.

`apps/api/tier/bff/src/modules/releases/releases.module.ts` — the AI module
composes release facts through `ReleasesService`. Add the export after
`providers`:

```ts
        // C10: the AI module reads release facts through this service. The
        // module still owns the reads; the assistant never queries a table.
        exports: [ReleasesService],
```

### Access declarations

No new permission and no shared authz registration is needed. The controller
(`apps/api/tier/bff/src/modules/ai/controllers/ai.controller.ts`, worker-owned)
already declares:

- `ai.status`, `ai.suggest`, `ai.suggestions`, `ai.suggestion`, `ai.usage`:
  `requireAuth()` + `accessDelegated(...)`. Each row is actor-scoped, and the
  platform read models that supply evidence apply the caller's own visibility.
- `ai.control`: the same; a screen must be able to explain why the assistant is
  unavailable.
- `ai.controlSet`: `requireAuth()` + the controller's
  `requirePlatformRole(['superAdmin', 'admin'])` (`AI_ADMIN_ROLES`), then
  `accessDelegated`. It is a platform-administrator action; do not invent an
  `ai:manage` permission or add a dashboard role comparison.
- Never add `/assistant` or `/approvals` to a public middleware list.

The only shared delta is the module import/list entry above; no
`packages/auth/src/authz/definition.ts` edit is required.

## 6. Dashboard wiring

### 6.1 Mount the PWA runtime once

`apps/dashboard/src/components/providers.tsx` is the root client provider tree.
Mount it once, after `children` and before the toaster:

```tsx
import { PwaRuntime } from '@/components/pwa/pwa-runtime'

// …
                <HotkeysProvider>
                    {children}
                    <PwaRuntime />
                    <Toaster position="bottom-right" />
```

It registers `/sw.js` in production only, announces the offline/cached state and
offers the install/update prompts. Do not mount it in `(app)/layout.tsx`: the
sign-in and offline pages must not import the authenticated shell, and one mount
covers every route.

### 6.2 Nav entries

`apps/dashboard/src/lib/nav.ts` — the icon import is one statement; add two
names (the list is roughly alphabetical):

```ts
// after Building2
    ClipboardCheck,
// after SlidersHorizontal
    Sparkles,
```

Add both entries at the end of `WORK`, before the closing `]`:

```ts
    {
        href: '/approvals',
        labelKey: 'nav.approvals',
        icon: ClipboardCheck,
        key: 'v',
        descriptionKey: 'nav.approvals.description',
    },
    {
        href: '/assistant',
        labelKey: 'nav.assistant',
        icon: Sparkles,
        key: 'j',
        descriptionKey: 'nav.assistant.description',
    },
```

Both keys are free (`g v`, `g j`); `useGoToKeys` reads `WORK`, so no second edit
is needed. The command palette reads the same list.

> **Applied deviation (do not revert).** As actually applied in the tree, both
> entries sit at the end of `ADMIN` (not `WORK`): approvals uses key `p` (not
> the snippet's `v` — `g v` is already taken in `WORK`), assistant uses key
> `j`. The primary must not "fix" this back to the snippet's `WORK`/`v` form.

### 6.3 i18n keys

`apps/dashboard/src/i18n/messages/en.ts`, in the "Navigation: daily work" block:

```ts
    'nav.approvals': 'Approvals',
    'nav.approvals.description': 'Requests waiting for a second pair of eyes',
    'nav.assistant': 'Assistant',
    'nav.assistant.description':
        'Ask about the platform and stage suggestions',
```

`apps/dashboard/src/i18n/messages/de.ts`, same block:

```ts
    'nav.approvals': 'Freigaben',
    'nav.approvals.description':
        'Anfragen, die auf eine zweite Person warten',
    'nav.assistant': 'Assistent',
    'nav.assistant.description':
        'Frag die Plattform und bereite Vorschläge vor',
```

`de.ts` is typed as `Record<MessageKey, string>`, so a missing German key is a
compile error.

### 6.4 Manifest link and metadata

`apps/dashboard/src/app/manifest.ts` already exists and Next serves it at
`/manifest.webmanifest`, injecting the `<link rel="manifest">` automatically.
Do **not** add a second link to `layout.tsx` metadata. The manifest's
`background_color` / `theme_color` are literal because the format cannot read
CSS variables; the design-token guard allowlists that file. Icons live under
`public/icons/` (`/icons/icon-192x192.png`, the maskable pair and
`apple-touch-icon.png`) and the shortcuts point at `/approvals` and `/assistant`.

If the app is ever moved behind a path prefix, `start_url`, `scope` and the icon
URLs must move with it; this bundle assumes origin root.

## 7. Middleware (C09 owns the file)

**Primary resolution (2026-12-13): no-op — no gate edit needed.** There is no
`middleware.ts`/`proxy.ts` in the dashboard; authentication is the `AuthGate`
in `app/(app)/layout.tsx`. All four C10 public paths already live outside
`(app)`: `/offline` (`app/offline`), `/manifest.webmanifest` (`app/manifest.ts`),
`/sw.js` and `/icons/*` (`public/`). `/assistant` and `/approvals` stay inside
`(app)` and authenticated. The snippet below is kept for the record only.

`apps/dashboard/src/middleware.ts` is C09's. **Do not replace its matcher or its
`/status` allowlist.** Add the four public C10 paths to the existing public set
and keep the auth branch for everything else:

```ts
// C09's file. Merge these four entries into the existing public-path list;
// every `(app)` route stays authenticated.
const C10_PUBLIC_PATHS = [
    '/manifest.webmanifest',
    '/sw.js',
    '/offline',
    '/icons',
] as const

function isC10PublicPath(pathname: string): boolean {
    return C10_PUBLIC_PATHS.some(
        (path) => pathname === path || pathname.startsWith(`${path}/`)
    )
}
```

Call it from the same predicate that already lets `/status` through; if C09
exposes one `isPublicPath`, append these four paths there rather than calling a
second function.

- `/offline` must render without a session: it is the worker's fallback page.
- `/icons/…` covers the manifest and apple-touch icons. `/manifest.webmanifest`
  and `/sw.js` are exact-file entries; do not turn them into prefixes.
- Keep C09's `/status` entry. The public status page is C09's contract, not a
  C10 path.
- **Do not add `/assistant` or `/approvals`.** They are authenticated `(app)`
  routes; the offline worker's read-only cache list is a service-worker concern,
  not an auth bypass.
- If C09's matcher excludes paths containing a dot (`.*\..*`), `/sw.js` and
  `/manifest.webmanifest` never reach the middleware and are already served
  publicly; `/offline` and `/icons` still need the matcher to include them. Keep
  the matcher and the list consistent.

## 8. CI and root scripts

The root package and CI are not edited by this bundle. Apply these exactly.

`package.json`, in the `scripts` block after `check:dashboard-polling:test`:

```json
        "check:design-tokens": "bun --bun scripts/check-design-tokens.ts",
        "check:design-tokens:test": "bun --bun vitest run --config scripts/vitest.config.mts scripts/__tests__/check-design-tokens.spec.ts",
```

`.github/workflows/ci.yml`, `checks:` → `scripts:` — add two lines after
`check:dashboard-polling:test`:

```yaml
check:design-tokens
check:design-tokens:test
```

`scripts/vitest.config.mts` — the root guard project currently includes only the
polling spec. Add the new spec, or `check:design-tokens:test` finds no file:

```ts
        test: {
            environment: 'node',
            globals: false,
            include: [
                'scripts/check-dashboard-polling.spec.ts',
                'scripts/__tests__/check-design-tokens.spec.ts',
            ],
        },
```

The dashboard component suite is **opt-in**, separate from the shared
`bun-ci.yml` scripts. Run it as its own step/job, not as a root script:

```yaml
- name: Dashboard component tests
  run: cd apps/dashboard && bun --bun vitest run --config vitest.component.mts
```

That is the exact command the dashboard's `test:component` script runs; it needs
the workspace install, so keep it after `setup-bun` in a job that has one.

## 9. `.env.example`

Add below the development flags, keeping the server-only values commented by
default:

```bash
# ── AI assistant (C10) ──────────────────────────────────────────────────────
# Server-only. An absent provider/model (or a missing hosted key) is a typed
# AI_NOT_CONFIGURED refusal, not a 500; the manual screens still work.
# openai | anthropic | local
# AI_PROVIDER=
# AI_MODEL=
# AI_BASE_URL=                    # local only; openai/anthropic have defaults
# AI_API_KEY=
# AI_TIMEOUT_MS=20000             # 1000…120000
# AI_MAX_OUTPUT_TOKENS=800        # 1…4096
# AI_INPUT_PRICE_PER_1M_USD=
# AI_OUTPUT_PRICE_PER_1M_USD=
# Deployment-level hard stop. The runtime-control row can turn the assistant
# off too, but it can never turn it back on while this is true.
# AI_DISABLED=false
```

The names are the ones `apps/api/tier/bff/src/modules/ai/ai.config.ts` reads:
`AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL`, `AI_API_KEY`, `AI_TIMEOUT_MS`,
`AI_MAX_OUTPUT_TOKENS`, `AI_INPUT_PRICE_PER_1M_USD`,
`AI_OUTPUT_PRICE_PER_1M_USD`, `AI_DISABLED`. A key that is not in that resolver
is dead configuration; keep the two in lockstep.

## 10. Manual verification

Run with the dev stack and a production dashboard build (the service worker is
production-only by design):

1. **Install prompt.** Chromium desktop/Android offers "Install Deployer"; the
   manifest and `/icons/*` resolve, and the installed window opens at `/`.
   iOS: Share → Add to Home Screen (no `beforeinstallprompt`).
2. **Offline cached read.** Visit the Board, go offline, reload: the page renders
   from cache and the banner names the cached-at time. A route outside
   `OFFLINE_READ_ONLY_ROUTES` (Settings) shows `/offline`, never a stale
   permission page.
3. **Offline approval refusal.** Approvals still lists the cached queue; opening
   a decision shows the typed `offline_read_only` answer, the buttons are
   disabled, nothing is queued and no success toast appears.
4. **Assistant with no key.** `/assistant` says `AI_NOT_CONFIGURED` (424), names
   the manual path, and `ai.status` lists the missing setting without echoing a
   value.
5. **Kill switch.** Toggle the row from the settings surface: `ai.status` says
   disabled, names the actor and reason, and `ai.suggest` refuses with
   `AI_DISABLED` before any provider call. Then set `AI_DISABLED=true` and
   restart: the row cannot override it.
6. **Screen reader / focus pass.** ⌘K opens the palette with the search box
   focused; arrows move, Enter runs, Escape closes and focus returns. A dialog's
   Cancel is first and focused; Esc/overlay cancel; a pending mutation refuses to
   close. The offline banner is announced once, not on every render. Every status
   reads as a word plus a glyph in greyscale.
7. **Provider failure.** Point `AI_BASE_URL` at a dead local server: the attempt
   is `failed`/`AI_PROVIDER_FAILED`, the ledger has the row, and no answer text is
   invented.

## 11. Degraded paths

- **No provider key / no provider.** The assistant is unavailable by design:
  `AI_NOT_CONFIGURED`, manual screens unchanged. Nothing else in the console
  depends on it.
- **Provider down or times out.** `AI_PROVIDER_FAILED` (502), a failed ledger row,
  and the retry/manual path. The operator's release/deployment data is unaffected.
- **Provider refuses content.** `refused` with `provider_refusal`; no suggestion
  text, no retry loop.
- **Offline reads are stale by construction.** The worker serves pages for at
  most 7 days and API reads for 24 hours, with the timestamp in the banner. After
  the bound it refuses rather than presenting old data as current.
- **iOS install/push.** No install prompt API; push only for an installed app on
  16.4+ and only after a user gesture. Cache storage may be evicted; treat the
  offline shell as a convenience, not a durable store.
- **Kill switch.** `AI_DISABLED=true` wins over the row; the row wins over a
  configured provider. Both are hard stops.

## 12. Rollback

- Remove the two nav entries/i18n keys, the `<PwaRuntime />` mount, the C10
  middleware paths and the `AiModule` import/list entry; the routes can stay
  unreachable until the next deploy.
- Unregister the worker in the field by bumping `SW_VERSION` in
  `apps/dashboard/public/sw.js`; activation deletes older `deployer-*` caches. Do
  not ship a worker that keeps serving a removed cache name.
- Set `AI_DISABLED=true` for an immediate, no-deploy stop. The row is the
  console-level stop; neither deletes suggestion/usage rows.
- The three tables are additive. Dropping them is a data-destroying migration:
  take a platform backup first and follow the normal migration rollback, not an
  edit to 0176–0178.
- Removing the schema barrel/ownership/contract lines without removing the
  files leaves unused exports (lint/knip), so roll back the whole set.

## 13. Validation

Results on the `rewrite-v3` working tree, recorded verbatim from the
manager-sequenced workers that executed each gate. Failures outside C10
ownership are reported as-is; nothing beyond these results is claimed.

1. `bun scripts/check-design-tokens.ts` → PASS, no new findings, 23 recorded
   sites, exit 0.
2. `bun run check:design-tokens:test` → 1 file, 17/17 tests passed.
3. `cd tooling/config-eslint-org && bun check --no-script` → no type errors in
   11 files; and `bun --bun vitest run src/nextjs.test.ts` → 1 file, 5/5
   passed. Ratchet: `JSX_A11Y_ENFORCED` 23 at `error` / `JSX_A11Y_BACKLOG` 9 at
   `warn` / `JSX_A11Y_BACKLOG_FROZEN` 9 as the ceiling, in
   `tooling/config-eslint-org/src/nextjs.ts`; dashboard opts in with
   `strictA11y: true`. Shrink-only.
4. BFF AI targeted vitest (ai.config / evidence / model / pricing / prompt /
   provider / redaction / imports / service): 9 files, 80/80 passed. AI type
   errors fixed: `ai.errors.ts` 1, `ai.controller.ts` 9, `ai.service.ts` 11
   (reported 13), `ai.service.spec.ts` 1 (reported 2) → 0 in `modules/ai`, no
   hiding casts.
5. `cd apps/api/tier/bff && bun check --no-script` → exit 1 overall, 0 errors
   in `modules/ai`; remaining 3 pre-existing outside-owned in schedules
   (`controllers/schedules.controller.ts:130` TS2345;
   `services/schedules.service.ts:194,220` TS2353).
6. BFF full `cd apps/api/tier/bff && bun --bun vitest run` → exit 1, 678.06s,
   Test Files 3 failed | 161 passed (164), Tests 6 failed | 1423 passed
   (1429); ZERO AI-module failures. Outside failures:
   `orpc/http-surface.spec.ts` (1: 13 undeclared chatops/workload-identities
   routes), `status-page.subscriptions.spec.ts` (2: `Effect.catchAll` not a
   function :938; `this.requireRoot` undefined :854),
   `platform-metrics.service.spec.ts` (3 composer assertions).
7. Dashboard type gate `cd apps/dashboard && bun check --no-script` → run2
   exit 1, 42 errors / 11 files, ALL outside owned after fixes (run1 35/9
   incl. 4 owned in `domains/ai/hooks.ts:65,73` + `assistant/page.tsx:118,179`,
   fixed with flat inputs + `params: { id: '' }`; run2 owned 0). Outside
   groups: inbox/postmortem-document 16, previews page, chatops
   connection-sheet + hooks 8, status-page panels + hooks 8 + 2, status
   subscribe/token-action tone, schedules hooks, storage hooks.
8. Dashboard full unit `cd apps/dashboard && bun --bun vitest run` → exit 0,
   162 files / 2050 tests passed, 36.89s.
9. Dashboard component suite
   `cd apps/dashboard && bun --bun vitest run --config vitest.component.mts` →
   exit 1, 3 failed | 3 passed files (6), 4 failed | 16 passed tests (20),
   26.33s. Failures: approval-sheet pixel-class (`leading-[26px]` from
   `packages/ui` `overlay/dialog.tsx:57` `OverlayHeader` — outside ownership,
   test not weakened); `command-palette.spec` x2 (duplicate Preview
   deployments text; `aria-activedescendant` keyboard);
   `services-release-flow.spec` x1 (`all.unread.length` undefined at
   `services/page.tsx:874`).
10. Snippets: §2, §3, §4, §5, §6, §9 APPLIED (grep-verified lines already in
    this doc); remaining stragglers ONLY: §7 middleware four public paths (no
    `middleware.ts`/`proxy.ts` exists in tree — C09-owned, snippet remains in
    §7; `/assistant` + `/approvals` stay authenticated) and the §8 opt-in
    dashboard component CI step in `ci.yml`.
