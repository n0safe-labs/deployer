# B10 — product expansion: integration notes

Branch `rewrite-v3`. Three features shipped together because the last one (i18n) touches
the dashboard shell that the other two add screens to:

1. **Feature flags** — persisted typed flags, four scopes, deterministic evaluation with an
   explicit caller fallback, an append-only audit trail and a settings editor.
2. **Edge functions + CDN** — definitions with a real deploy/rollback path and typed
   outcomes, CDN cache policy and purge against the one existing ingress.
3. **i18n** — locale model, per-user preference, typed `en`/`de` catalogs, locale-aware
   SSR and a translated shell/nav plus the Board and Preferences pages.

Nothing here was applied to the shared files listed below. The snippets are the exact
edits the integrator must make, in the order given. Every worker-owned file is in the
tree, type-checks, has tests, and (for the dashboard) passes a production Next build.

- Migration slots owned by B10: **0146, 0147, 0148 ONLY**
    - `20261210180000_0146_feature_flags`
    - `20261210181000_0147_edge_functions_cdn`
    - `20261210182000_0148_user_locale_preferences`
      They sort strictly after B09's `20261210172000_0145_...`; the ordering is checked by
      `packages/nest/schema/src/__tests__/global-migrations.spec.ts`.
- No B10 edit was made to: `packages/nest/schema/src/global/{platform,runtime}/index.ts`,
  `packages/nest/schema/src/global/index.ts`,
  `packages/nest/schema/src/ownership/table-ownership.ts`,
  `packages/contracts/runtime/index.ts`, `packages/contracts/bff/index.ts`,
  `packages/contracts/bff/pkg-build.config.ts`,
  `apps/api/tier/runtime/src/app.module.ts`, `apps/api/tier/bff/src/bff.module.ts`,
  root `package.json` / `bun.lock` / `turbo.json`, `infra/**`, compose/Dockerfiles.
- No dependency was added. The provider adapters use the global `fetch`; the translator is
  a string function; the locale list lives in the existing contract package.
- The dashboard shell/nav files **were** edited by the i18n feature (see §4). That is the
  feature, not a handoff: B10 is the last bundle, and the nav had to gain the two new
  entries while its labels became message keys. The exact entries are listed in §4 for
  review.

---

## 1. New tables and ownership

| Table                       | Owner     | Migration | Written by                                           |
| --------------------------- | --------- | --------- | ---------------------------------------------------- |
| `feature_flags`             | `bff`     | `0146`    | BFF feature-flag service (create/update/delete)      |
| `feature_flag_events`       | `bff`     | `0146`    | every feature-flag write (append-only audit)         |
| `edge_functions`            | `runtime` | `0147`    | runtime edge-function management procedures          |
| `edge_function_versions`    | `runtime` | `0147`    | runtime edge-function repository (snapshot per edit) |
| `edge_function_deployments` | `runtime` | `0147`    | runtime edge-function deploy/rollback path           |
| `cdn_configurations`        | `runtime` | `0147`    | runtime CDN management procedures                    |
| `cdn_purges`                | `runtime` | `0147`    | runtime CDN purge path                               |
| `user_locale_preferences`   | `bff`     | `0148`    | BFF locale-preference repository (upsert per user)   |

- `feature_flag_events.flag_id` is **not** a foreign key on purpose: `ON DELETE CASCADE`
  would erase the `deleted` event (and the whole history) in the same transaction. The id
  is a historical lookup key, indexed with `created_at DESC`, so `events(flagId)` still
  answers after a flag is deleted. See §5.1.
- `edge_functions.env_refs` is `{ key, secretRef }[]` — references only, never a value.
- `cdn_configurations.host` names a host the **one** ingress already publishes. B10
  creates no route, record or ingress object. The runtime's CDN module reads
  `ingress_lane_publications` (fleet-owned) read-only through the existing
  `selectLiveIngressDocuments`; it never writes it.
- `user_locale_preferences.user_id` is the Better Auth user id (primary key, cascading FK
  to `user(id)`); `locale` is text with a CHECK `IN ('en','de')`.

### 1.1 Schema barrels

`packages/nest/schema/src/global/platform/index.ts` (alphabetical):

```ts
export * from './feature-flag'
export * from './i18n'
```

`packages/nest/schema/src/global/runtime/index.ts` (after `./runbook`):

```ts
export * from './edge-function'
export * from './cdn'
```

`packages/nest/schema/src/index.ts` and `global/index.ts` need no edit: they re-export the
sub-barrels.

### 1.2 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **runtime** section, directly after the B09 `runbook_events: 'runtime',` line:

```ts
    // B10: edge-function definitions, their append-only version snapshots and the
    // deploy/rollback ledger. The runtime is the process that calls the provider.
    edge_functions: 'runtime',
    edge_function_versions: 'runtime',
    edge_function_deployments: 'runtime',
    // B10: CDN cache policy and the purge ledger for hosts the one ingress
    // already publishes. The runtime is the only writer of both tables; the
    // ingress publication ledger stays fleet-owned and is READ only.
    cdn_configurations: 'runtime',
    cdn_purges: 'runtime',
```

Add to the **bff** section, directly after `access_review_event: 'bff',`:

```ts
    // B10: persisted feature flags and their append-only audit trail. The BFF is
    // the editor: the rows are platform configuration, not a project/runtime fact.
    feature_flags: 'bff',
    feature_flag_events: 'bff',
    // B10: per-user console locale. The BFF owns the row because the screen reads
    // and writes it directly; the contract's locale list and the DB CHECK are the
    // two guards on the stored value.
    user_locale_preferences: 'bff',
```

**Apply each ownership block in the same change as its barrel line.** The ownership spec
reads the schema through `src/global/index.ts`: a barrel line without a claim fails with
unclaimed tables, and a claim without the barrel fails as stale. Until both land, the
tables are imported by subpath and are intentionally not claimed.

---

## 2. Contract barrels and build entries

### 2.1 `packages/contracts/runtime/index.ts`

Add to the `export *` block:

```ts
export * from './modules/edge'
export * from './modules/cdn'
```

Add imports:

```ts
import { cdnContract } from './modules/cdn'
import { edgeFunctionContract } from './modules/edge'
```

Add to the `runtimeContract` type annotation (after `secretRotation`):

```ts
edgeFunctions: typeof edgeFunctionContract
cdn: typeof cdnContract
```

Add to the `oc.router({ … })` object (after `secretRotation: secretRotationContract,`):

```ts
    edgeFunctions: edgeFunctionContract,
    cdn: cdnContract,
```

### 2.2 `packages/contracts/bff/index.ts`

Add imports:

```ts
import { cdnContract } from './modules/cdn'
import { edgeContract } from './modules/edge'
import { flagsContract } from './modules/flags'
import { i18nContract } from './modules/i18n'
```

Add to the `BffContractShape` type annotation:

```ts
flags: typeof flagsContract
edge: typeof edgeContract
cdn: typeof cdnContract
i18n: typeof i18nContract
```

Add to the `oc.router({ … })` value:

```ts
    flags: flagsContract,
    edge: edgeContract,
    cdn: cdnContract,
    i18n: i18nContract,
```

Add to the `export *` block:

```ts
export * from './modules/flags'
export * from './modules/edge'
export * from './modules/cdn'
export * from './modules/i18n'
```

The BFF modules already import their contracts by subpath
(`@deployer/bff-contracts/modules/…`), so they serve before and after this edit. The
barrel is what makes the app-wide `orpc.flags` / `orpc.edge` / `orpc.cdn` / `orpc.i18n`
namespaces exist.

### 2.3 `packages/contracts/bff/pkg-build.config.ts`

`pkg-build --types` emits declarations for the entry graph only. Today's type-checks
resolve the source `import` condition, but a strict `types`-condition consumer needs the
declarations. Add to `entries`:

```ts
        'modules/flags.ts',
        'modules/edge.ts',
        'modules/cdn.ts',
        'modules/i18n.ts',
```

---

## 3. App module registration

### 3.1 `apps/api/tier/bff/src/bff.module.ts`

Imports:

```ts
import { CdnModule } from './modules/cdn/cdn.module'
import { EdgeModule } from './modules/edge/edge.module'
import { FlagsModule } from './modules/flags/flags.module'
import { I18nModule } from './modules/i18n/i18n.module'
```

In the `imports` array:

```ts
        FlagsModule,
        FleetModule,
        // …
        IdentitySsoModule,
        // …
        InboxModule,
        // …
        I18nModule,
        // …
        LogDrainsModule,
        // B10: `/edge` — edge functions and CDN policy. Both forward to the
        // runtime, which re-checks the platform role and project access.
        EdgeModule,
        CdnModule,
```

`FlagsModule` and `I18nModule` own their controllers/repositories/services and name
`DatabasePort` as their extra effect context. `EdgeModule` and `CdnModule` are forwarding
screens over `ServiceClientRegistry`.

### 3.2 `apps/api/tier/runtime/src/app.module.ts`

Imports:

```ts
import { CdnModule } from './modules/cdn/cdn.module'
import { EdgeModule } from './modules/edge/edge.module'
```

In the `imports` array (after `AutomationModule`):

```ts
        AutomationModule,
        // B10: edge functions (definition + deploy ledger) and CDN policy/purge.
        // Both read project access through `ProjectCoreModule`; neither builds
        // ingress or adds a queue.
        EdgeModule,
        CdnModule,
```

---

## 4. Dashboard navigation (applied by the i18n pass)

`apps/dashboard/src/lib/nav.ts` now stores message keys, not English strings:
`NavItem.labelKey`, `NavItem.descriptionKey`, `DeepLink.groupKey`. The rail and the
command palette resolve them with `useT()`. Two entries were added:

```ts
// WORK, after Deployments
{
    href: '/edge',
    labelKey: 'nav.edge', // Edge / Edge
    icon: Globe,
    descriptionKey: 'nav.edge.description',
    // "Edge functions, deploys and CDN cache policy"
}

// DEEP_LINKS, Settings group
{
    groupKey: 'deep.group.settings',
    href: '/settings/flags',
    labelKey: 'deep.flags', // Feature flags / Feature-Flags
    icon: Flag,
    keywords: ['flags', 'rollout', 'kill switch', 'experiment', 'toggle'],
}
```

`apps/dashboard/src/app/(app)/settings/settings-areas.ts` gained the Settings index card
(English, like the rest of that file):

```ts
{
    href: '/settings/flags',
    title: 'Feature flags',
    description:
        'Persisted typed flags with platform, project, environment and service scopes, rollout and an audit trail.',
    icon: Flag,
    group: 'platform',
}
```

`apps/dashboard/src/domains/preferences/shortcuts.ts` was a forced consumer of the old
`NavItem.label`: the `g` shortcut text now reads `en[item.labelKey]`, so the shortcuts
dialog stays English (documented in §7.4).

---

## 5. Feature 1 — feature flags

### 5.1 What shipped

- `feature_flags`: stable key, name/description, `kind`
  (`boolean|string|number|json`), JSON value, enabled kill switch, scope
  (`platform|project|environment|service`) plus `scope_ref`, one typed target id per scope,
  priority, rollout percentage, optimistic `row_version`. A unique index is
  `(organization_id, key, scope_kind, scope_ref)`, so an override is a second row with the
  same key at a narrower scope.
- `feature_flag_events`: append-only audit with action
  (`created|updated|deleted|enabled|disabled|value_changed|rollout_changed|scope_changed`),
  actor, before/after snapshots and note. No FK on `flag_id` (see §1).
- `evaluateFeatureFlag(candidates, context, fallback, requestedKey?)` in
  `@deployer/nest-schema/global/platform/feature-flag`: pure and deterministic.
  Precedence is service > environment > project > platform, then priority desc,
  `updatedAt` desc, id asc. A disabled winning row is a kill switch and never falls
  through. Unknown key/scope, kind mismatch, a partial rollout without a subject and an
  out-of-bucket subject all return the caller's fallback with the matching `reason`.
  The optional fourth `requestedKey` is the only additive deviation, so an empty candidate
  set can still name the key it did not find.
- BFF `flags` contract/module: `list`, `get`, `create`, `update`, `delete`, `evaluate`,
  `events`; all platform-admin-only. `delete` carries `rowVersion` in the query string
  (DELETE bodies are stripped by some proxies).
- Dashboard `/settings/flags`: DataTable, kind-specific value editor, scope picker from
  `useTree()` (no second project API), rollout/priority/description, stale-rowVersion
  surfaced as "changed elsewhere", delete confirm, audit panel and an evaluate preview
  with an explicit fallback. UI strings are English (the i18n pass translated the shell,
  not the feature screens).

### 5.2 Honest paths

1. Unknown key or no matching scope → the explicit fallback, `source: 'fallback'`,
   `reason: 'unknown'`; `flagId`/`scopeKind` null.
2. Disabled winning row → the fallback, `reason: 'disabled'`; a lower scope never resumes
   serving.
3. Stored kind ≠ fallback kind → the fallback, `reason: 'kind_mismatch'`; no coercion. A
   `json` flag only accepts an object or array.
4. Partial rollout without a subject → the fallback, `reason: 'rollout_excluded'`; no
   shared bucket. A 100% rollout serves without a subject.
5. Rollout bucket miss → the fallback, `reason: 'rollout_excluded'`.
6. Deleting a project/environment/service cascades the flags scoped to it; their events
   remain readable by historical flag id.
7. A stale `rowVersion` is a 409 whose message says the flag changed elsewhere; the row is
   unchanged. A duplicate key at one scope is a 409; the same key at another scope is
   allowed.
8. The screen is admin-only: a non-admin sees the denial state, not an empty list.
9. The BFF `evaluate` procedure is an **admin preview**, not a runtime service endpoint.
   A runtime consumer imports the pure evaluator and reads its own tenant-scoped
   candidates.

---

## 6. Feature 2 — edge functions and CDN

### 6.1 What shipped

- `edge_functions` (project-scoped; optional service): name, slug, runtime
  (`javascript|wasm|container`), route, domain, source kind (`inline|artifact_ref`),
  source, `env_refs` (references only), version, deployed version/time, row version.
- `edge_function_versions`: append-only snapshot per content edit. A rename bumps only
  `row_version`; a change to runtime/route/domain/source/env bumps `version` and writes a
  snapshot. Deploy sends the current version's snapshot; rollback re-sends a previously
  deployed snapshot.
- `edge_function_deployments`: one row per attempt with a mandatory outcome
  (`deployed|refused|failed`) and reason (`not_configured|provider_unreachable|
provider_rejected|invalid_response|invalid_target`). `deployed_version`/`deployed_at`
  advance **only** on `deployed`; a refusal or failure leaves the previous version live.
- `cdn_configurations`: host, provider (`none|http`), default TTL, cache rules
  (`pattern`, `ttlSeconds`, `cacheable`, `varyHeaders`), enabled, row version.
- `cdn_purges`: one row per attempt (`purged|refused|failed` + reason + targets).
- Runtime modules check project access with `ProjectAccessService` (the runbook pattern);
  the BFF forwards the caller through `ServiceClientRegistry`, and the runtime re-checks.
- Dashboard `/edge`: two sections. Functions — list, create/edit sheet, deploy/rollback
  with a typed-result alert, version list, deployment ledger. CDN — list, cache-rule
  editor, purge dialog and ledger. A `refused` outcome renders "not sent" with an idle
  tone; a `failed` outcome renders "failed"; `provider: 'none'` renders "Declarative", and
  missing credentials render "No credentials". No green "active" mark is ever shown
  without a real provider.

### 6.2 Provider contract (environment, not code)

Both are optional. Absent credentials are a **typed refusal**, never an exception:

| Variable                  | Used by                    | Missing behaviour                         |
| ------------------------- | -------------------------- | ----------------------------------------- |
| `EDGE_FUNCTIONS_ENDPOINT` | `EdgeFunctionProviderPort` | `refused/not_configured`, no fetch, 1 row |
| `EDGE_FUNCTIONS_TOKEN`    | `EdgeFunctionProviderPort` | same                                      |
| `CDN_PURGE_ENDPOINT`      | `CdnPurgeProviderPort`     | `refused/not_configured`, no fetch, 1 row |
| `CDN_PURGE_TOKEN`         | `CdnPurgeProviderPort`     | same                                      |

- Edge deploy POST body:
  `{ function: { id, name, slug, organizationId, projectId, serviceId, runtime, route, domain, sourceKind, source, envRefs }, version, action, target: { route, domain, runtime } }`
  with `Authorization: Bearer <token>`. Success requires HTTP 2xx **and** JSON
  `{ ok: true }`; 2xx without it is `failed/invalid_response`; non-2xx is
  `failed/provider_rejected` (status in `detail`); a throw/timeout is
  `failed/provider_unreachable`. One attempt per call, no retries.
- CDN purge POST body: `{ host, kind, targets }` with the same bearer header. Success is
  a 2xx; non-2xx is `failed/provider_rejected`; a throw/timeout is
  `failed/provider_unreachable`.

### 6.3 Honest paths

| Condition                                 | What happens                                                                                                                             |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| No edge credentials                       | Deploy/rollback persist one `refused/not_configured` row; `deployed_version` untouched; UI says "not sent". No fetch.                    |
| 2xx without `{ ok: true }`                | `failed/invalid_response`; nothing marked deployed.                                                                                      |
| Non-2xx                                   | `failed/provider_rejected` with `statusCode`; nothing marked deployed.                                                                   |
| Unreachable/timeout                       | `failed/provider_unreachable`; nothing marked deployed. One attempt, no retry.                                                           |
| No CDN credentials / `provider = 'none'`  | Purge persists `refused/not_configured`; UI says "not sent". The configuration is declarative, never "active".                           |
| Host not in the live ingress publications | Stored with `hostPublished: false`; purge refuses `invalid_target`; UI warns "Host not published".                                       |
| Ingress ledger unreadable                 | `publishedHostsKnown: false`; purges refuse `invalid_target` instead of guessing; UI warns "Publication unknown".                        |
| BFF barrel not yet applied                | The `/edge` clients bind the module contract by subpath, so the page works; the app-wide `orpc.edge`/`orpc.cdn` namespaces do not exist. |

---

## 7. Feature 3 — i18n

### 7.1 Model and storage

- `packages/contracts/bff/modules/i18n.ts` owns the single list:
  `SUPPORTED_LOCALES = ['en', 'de']`, `DEFAULT_LOCALE = 'en'`, `localeSchema`,
  `isLocale`, `negotiateLocale(acceptLanguage, available)` (q-values, exact tag then base
  language, `q=0` excluded, `*` = default, deterministic ties) and the two procedures
  `GET/PUT /i18n/preference`.
- `user_locale_preferences` (0148) stores one row per account. The BFF read returns
  `locale: null` plus `defaultLocale`/`supportedLocales` when nothing is stored; the write
  re-validates and refuses an unknown locale with a typed 400.
- The dashboard cookie `deployer.locale` is a render cache, not the source of truth: the
  BFF row is. A valid cookie wins for SSR; otherwise `Accept-Language` is negotiated; the
  default is `en`.

### 7.2 Locale-aware SSR

- `apps/dashboard/src/app/layout.tsx` is async: `getRequestLocale()` awaits `cookies()`
  and `headers()`, sets `<html lang={locale} dir="ltr">`, and mounts `LocaleProvider`
  inside the existing `Providers`.
- This opts every app route into dynamic rendering (the production build lists them as
  `ƒ`). That is the intended cost: a cached page cannot know who is asking or which
  language they chose.
- `apps/dashboard/src/app/api/locale/route.ts` is a plain form POST. It validates the
  locale, forwards the caller's cookie to `PUT ${API_URL}/i18n/preference` with a 3 s
  timeout, sets `deployer.locale` **only after a 2xx**, and 303-redirects to a same-origin
  path (`/` otherwise). A refusal is a plain 502 with no cookie, so the console never
  claims a preference the BFF did not store. The return path rejects `//`, backslashes,
  and any value that resolves off-origin (open-redirect guard, tested).
- The switcher is a real `<form>` (select + visible Apply; auto-submit on change). It is
  compact in the shell header from `sm` up and labelled in Settings → Preferences.

### 7.3 Catalogs and translator

- `apps/dashboard/src/i18n/messages/en.ts`: 159 flat keys, `as const`, `MessageKey`.
- `apps/dashboard/src/i18n/messages/de.ts`: `Record<MessageKey, string>`, so a missing
  German key is a compile error. Specs compare key sets and `{placeholder}` sets.
- `translate.ts`: `{name}` interpolation only; a missing param leaves the placeholder
  visible. `createTranslator(locale)` falls back to English defensively and renders an
  unknown key as the key.
- Locale names are catalog strings (`English/German`, `Englisch/Deutsch`), not
  `Intl.DisplayNames`, so server and client renders are deterministic.

### 7.4 Translated / deliberately not

**Translated:** rail, header (search, inbox label/count, open/close nav), drawer, skip
link, command palette headings and theme items, every `WORK`/`ADMIN`/`INBOX` label and
description and every `DEEP_LINKS` label/description/group, the Board page (header,
actions, panel titles/meta, empty states, needs-you sentence, status words,
updated/not-updating prefixes), Preferences (all copy, table headers, Language), and the
locale switcher.

**Not translated (degraded, explicit):** the Settings index (`settings-areas.ts` stays
English except the new flags card); the flags/edge/cdn feature pages and domains; the
shortcut dialog/table rows; organization switcher/node chip/theme toggle; nav keywords;
data (service names, contract statuses, `humanizeStamps`, dates and numbers);
`ReadError what=` nouns and server error sentences; metadata/brand; the public
`/signin` and `/status` pages. Server error strings are stable by design: only UI labels
are translated, never machine-translated at runtime.

### 7.5 Honest paths

1. Only `en`/`de` catalogues exist. Adding a locale is a contract enum entry, a migration
   (DB CHECK), and one catalog file.
2. The preference row is only written by an explicit switch. `Accept-Language` is never
   auto-saved.
3. A new browser shows the negotiated/default locale until the user switches (the cookie
   is per browser; the account row is applied on the next switch). The switcher is the
   only writer.
4. With the BFF endpoint unwired (before §2/§3), the switch returns 502 and sets no
   cookie. That is deliberate: no local-only fake preference.
5. Dates, numbers and plural rules are not localized; the translator is a string function,
   not an ICU engine.
6. The two catalogs are both in the client bundle (159 keys each). Fine at this size; a
   third locale should revisit code-splitting.

---

## 8. Dependencies

None. No `package.json`, `bun.lock` or `turbo.json` change is required. The edge/CDN
adapters use the global `fetch`; the locale list and negotiation live in the existing
`@deployer/bff-contracts`; the dashboard translator is dependency-free.

---

## 9. Validation (canary Bun, targeted only)

Combined run after all three features landed:

| Command                                                                                                                            | Result                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `cd packages/nest/schema && bun check --no-script`                                                                                 | ✓ 131 files                                                             |
| `cd packages/nest/schema && bun --bun vitest run src/global/platform/feature-flag.spec.ts src/__tests__/global-migrations.spec.ts` | ✓ 2 files / 17 tests                                                    |
| `cd packages/contracts/runtime && bun check --no-script`                                                                           | ✓ 118 files                                                             |
| `cd packages/contracts/bff && bun check --no-script`                                                                               | ✓ 73 files                                                              |
| `cd apps/api/tier/runtime && bun check --no-script`                                                                                | ✓ 1,118 files                                                           |
| `cd apps/api/tier/runtime && bun --bun vitest run src/modules/edge src/modules/cdn`                                                | ✓ 6 files / 53 tests                                                    |
| `cd apps/api/tier/bff && bun check --no-script`                                                                                    | ✓ 824 files                                                             |
| `cd apps/api/tier/bff && bun --bun vitest run src/modules/{flags,edge,cdn,i18n}`                                                   | ✓ 5 files / 34 tests                                                    |
| `cd apps/dashboard && bun check --no-script`                                                                                       | ✓ 1,318 files                                                           |
| `cd apps/dashboard && bun --bun vitest run src/i18n src/lib/nav.spec.ts src/domains/{flags,edge,cdn}`                              | ✓ 9 files / 84 tests                                                    |
| `cd apps/dashboard && bun --bun vitest run`                                                                                        | ✓ 1,915 tests (whole app)                                               |
| `cd apps/dashboard && API_URL=http://127.0.0.1:3007 bun --bun next build`                                                          | ✓ Next 16.5.1, 101/101 pages, `/api/locale`, `/edge`, `/settings/flags` |
| `bun scripts/check-contract-implementations.ts`                                                                                    | ✓ OK: 1,405 procedures, every `@Implement`/delegation resolves          |
| `bun scripts/check-package-subpath-imports.ts`                                                                                     | ✓ 6,888 imports, every subpath exported                                 |
| `bun scripts/check-module-claims.ts` / `check-global-modules.ts`                                                                   | ✓ both OK                                                               |
| `bun scripts/check-service-surface-parity.ts`                                                                                      | ✓ 2 composition roots → `@deployer/bff-contracts.appContract`           |
| `bun fmt <every touched file>`                                                                                                     | ✓ every touched file formatted; `.sql` has no Prettier parser           |

The build is the SSR gate: the root layout reads request cookies, so all app routes are
dynamic by design. `apps/dashboard/src/app/api/locale/route.ts` and the two feature
routes are present in the route manifest.

---

## 10. Integration order

1. Schema barrels (§1.1) **and** ownership claims (§1.2) in the same change.
2. Contract barrels (§2.1, §2.2) and build entries (§2.3).
3. App modules: runtime (§3.2) then BFF (§3.1).
4. Run the gates in §9 again (especially the ownership spec and
   `check-contract-implementations`).
5. The dashboard needs no further edit: the shell/nav entries are already applied, and the
   feature pages use subpath clients that keep working after the barrel lands.
