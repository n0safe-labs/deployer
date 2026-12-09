# B10 — i18n integration notes (phase 1: locale model + per-user preference backend)

Branch `rewrite-v3`. Phase 1 ships the locale model, the per-user preference table and
migration, the BFF contract and the BFF module. **No dashboard file was touched**; the
translation of the console is phase 2, after the dashboard files owned by workers A/B
stabilise. No commit or push was made.

Every shared file below was left untouched on purpose. The snippets are the exact edits
the integrator must make, in the order given.

- Migration slot owned by B10: **0148 ONLY**
  (`20261210182000_0148_user_locale_preferences`). It sorts after B09's 0143–0145 and
  after the 0146/0147 slots reserved for workers A/B.
- No B10 edit was made to: `apps/dashboard/**`, `packages/nest/schema/src/global/platform/index.ts`,
  `packages/nest/schema/src/global/index.ts`, `packages/nest/schema/src/ownership/table-ownership.ts`,
  `packages/contracts/bff/index.ts`, `packages/contracts/bff/pkg-build.config.ts`,
  `apps/api/tier/bff/src/bff.module.ts`, root `package.json` / `bun.lock` / `turbo.json`,
  `infra/**`, compose/Dockerfiles, or any B01–B09 / worker A / worker B file.
- No dependency was added. The contract module uses only `zod` and `@deployer/orpc-utils`,
  both already dependencies of `@deployer/bff-contracts`.

---

## 1. New table and ownership

| Table                     | Owner | Migration | Written by                                                          |
| ------------------------- | ----- | --------- | ------------------------------------------------------------------- |
| `user_locale_preferences` | `bff` | `0148`    | BFF locale-preference repository (upsert on `PUT /i18n/preference`) |

One row per account: `user_id` is the primary key and a cascading FK to `user(id)`;
`locale` is `text` with a CHECK `IN ('en','de')`; `updated_at` is the server write time.
The BFF owns the row because the console stores and reads the choice directly; no
service decides it.

### 1.1 Schema barrel — `packages/nest/schema/src/global/platform/index.ts`

Alphabetical, after `./github-provider`, before `./incident-postmortem`:

```ts
export * from './i18n'
```

### 1.2 Ownership claim — `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **bff** section, after `operational_reports: 'bff',`:

```ts
    // B10: per-user console locale. The BFF owns the row because the screen reads
    // and writes it directly; the contract's locale list and the DB CHECK are the
    // two guards on the stored value.
    user_locale_preferences: 'bff',
```

**Apply §1.1 and §1.2 in the same change.** The ownership spec reads the schema through
`src/global/index.ts`: a barrel line without a claim fails with an unclaimed table, and a
claim without the barrel fails as stale. Until both land, the table is imported by
subpath (`@deployer/nest-schema/global/platform/i18n`) and is intentionally not exported.

---

## 2. Contract barrel — `packages/contracts/bff/index.ts`

The BFF controller and the (phase 2) dashboard import `@deployer/bff-contracts/modules/i18n`
by subpath, so this edit is not required to compile the module. It **is** required for the
namespace to be served: `apps/api/tier/bff/src/orpc/app-contract.ts` is `bffContract`, so a
controller whose contract is not in this router is not reachable.

Import (alphabetical, after `./modules/identity-sso`):

```ts
import { i18nContract } from './modules/i18n'
```

Add to the `BffContractShape` type annotation (next to `inbox`):

```ts
i18n: typeof i18nContract
```

Add to the `oc.router({ … })` value (next to `inbox`):

```ts
    i18n: i18nContract,
```

### 2.1 Build entries — `packages/contracts/bff/pkg-build.config.ts`

`pkg-build --types` emits declaration files for the entry graph only. The BFF's Bun
checker resolves the subpath through the package's source `import` condition, so phase 1
compiles without this; a Next.js consumer in phase 2 resolves the `types` condition and
needs `dist/types/modules/i18n.d.ts`. Add to `entries`:

```ts
        'modules/i18n.ts',
```

Workers A/B need the same for `modules/flags.ts`, `modules/edge.ts` and `modules/cdn.ts`;
apply all four entries in one edit at integration time to avoid four-way conflicts.

---

## 3. BFF module registration — `apps/api/tier/bff/src/bff.module.ts`

Import (alphabetical, after `./modules/health/platform-health.module`):

```ts
import { I18nModule } from './modules/i18n/i18n.module'
```

Register in the `imports` array next to `IdentitySsoModule` / `InboxModule`:

```ts
        IdentitySsoModule,
        // …
        InboxModule,
        // …
        I18nModule,
```

`I18nModule` provides `LocalePreferenceController`, `LocalePreferenceRepository` and
`LocalePreferenceService`, and names `DatabasePort`. It exports the repository and service
so a later settings module can compose them without a second instance.

---

## 4. What phase 1 ships

### 4.1 Locale model — `packages/contracts/bff/modules/i18n.ts`

- `SUPPORTED_LOCALES = ['en', 'de'] as const`, `DEFAULT_LOCALE = 'en' as const`.
- `localeSchema` (`z.enum`), `type Locale`, `isLocale(value)` runtime guard.
- `localePreferenceSchema` / `LocalePreference`:
  `{ locale: Locale | null, defaultLocale: Locale, supportedLocales: readonly Locale[], updatedAt: string | null }`.
- `setLocalePreferenceBodySchema`, `localePreferenceUpdatedSchema`.
- `negotiateLocale(acceptLanguage, available = SUPPORTED_LOCALES)`: parses q-values,
  matches exact tags then base languages, honours `q=0` and header-order ties, treats `*`
  as the default, and falls back to `DEFAULT_LOCALE` (or the first available locale when
  the default is not in the list). Dependency-free and deterministic so the dashboard can
  call it server-side unchanged.
- Procedures: `i18nGetPreferenceContract` (`GET /i18n/preference`, empty input),
  `i18nSetPreferenceContract` (`PUT /i18n/preference`, body `{ locale }`), both with
  `standardDomainErrorContracts`; router `i18nContract` (`getPreference`, `setPreference`).

### 4.2 BFF module — `apps/api/tier/bff/src/modules/i18n/`

- `controllers/locale-preference.controller.ts`: `requireAuth()` → `accessDelegated(…)` →
  service, with the caller's id from the narrowed `context.auth.user.id`. A write reads
  `input.locale` (body-only procedures flatten `input`).
- `services/locale-preference.service.ts`: read returns the stored locale or `null` plus
  `defaultLocale`/`supportedLocales`; write re-validates with `isLocale` and refuses an
  unknown value with `LocalePreferenceInvalidError` (`validation`, 400), then returns
  `{ locale, updatedAt }`.
- `repositories/locale-preference.repository.ts`: Drizzle `insert … onConflictDoUpdate`
  targeting `user_id`; reads one row by user id; `updatedAt` is the server clock.
- `i18n.errors.ts`: the one typed refusal.
- `i18n.module.ts`: `createModuleContext({ controllers, providers, exports }, DatabasePort)`.

### 4.3 Tests

- `apps/api/tier/bff/src/modules/i18n/i18n.locale.spec.ts` — exact tag, case folding,
  base-language match, q-value order and ties, `q=0`, wildcard, junk/empty/null/undefined,
  restricted `available`, `isLocale`.
- `apps/api/tier/bff/src/modules/i18n/services/locale-preference.service.spec.ts` — read
  with no row, write-then-read, second write replaces the row, unknown locale refused
  without touching the repository, per-user isolation for two ids.

The contract package has no vitest config or `test` script, so the negotiation spec lives
in the BFF module as instructed; `negotiateLocale` remains exported from the contract.

### 4.4 Migration — `20261210182000_0148_user_locale_preferences`

Idempotent `CREATE TABLE IF NOT EXISTS` with `--> statement-breakpoint` irrelevant for a
single statement but kept in the folder convention; conditional constraint style follows 0143. The FK name follows Drizzle's convention
(`user_locale_preferences_user_id_user_id_fk`). A restored volume that kept the DDL but
lost the migration journal can re-run it safely.

---

## 5. Degraded paths

1. **Only `en`/`de` catalogues are planned.** `SUPPORTED_LOCALES`, the contract enum and
   the DB CHECK name the same two values. Adding a third locale is a contract edit, a
   migration (CHECK), and its catalogue; a stored value outside the set is impossible
   through the BFF and refused by the database otherwise.
2. **Phase 1 stores the preference; it does not translate the console.** No dashboard
   file reads it yet. Until phase 2 the user-visible language stays whatever the
   dashboard ships.
3. **No automatic save from `Accept-Language`.** `negotiateLocale` is exported for the
   phase 2 server-side render; the preference row is only written by an explicit
   `PUT /i18n/preference`.
4. **No row is a real state.** The read answers `locale: null` with the default and
   `updatedAt: null`; the screen must not treat "no preference" as an error.
5. **The BFF module is dead code until §3 is applied.** It compiles, its tests pass, and
   its controller is implemented, but `appContract` does not expose `/i18n/*` until the
   root barrel composes `i18nContract`. This is intentional: `packages/contracts/bff/index.ts`
   and `bff.module.ts` are shared files.
6. **Subpath declaration emit.** `pkg-build --types` does not emit
   `dist/types/modules/i18n.d.ts` until §2.1 is applied. The BFF's Bun checker resolves the
   source, so phase 1 validation passes; a Next.js type-check in phase 2 needs the entry.

---

## 6. Validation (run by worker C, canary Bun)

All commands used `/tmp/buncanary/bin/bun`.

| Command                                                                                   | Result                                                                                                                             |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `cd packages/contracts/bff && bun --bun pkg-build --types`                                | ok, `@deployer/bff-contracts types 6 entries -> dist/types`                                                                        |
| `cd packages/contracts/bff && bun check --no-script`                                      | ✓ no type errors in 72 files                                                                                                       |
| `cd packages/nest/schema && bun --bun pkg-build --types` (prerequisite for the BFF check) | ok, `@deployer/nest-schema types 118 entries -> dist/types`                                                                        |
| `cd packages/nest/schema && bun check --no-script`                                        | ✓ no type errors in 129 files                                                                                                      |
| `cd packages/nest/schema && bun --bun vitest run src/__tests__/global-migrations.spec.ts` | 1 file / 4 tests passed                                                                                                            |
| `cd apps/api/tier/bff && bun check --no-script`                                           | ✓ no type errors in 802 files (first run caught `input.body`; fixed to `input.locale`)                                             |
| `cd apps/api/tier/bff && bun --bun vitest run src/modules/i18n`                           | 2 files / 17 tests passed                                                                                                          |
| `cd …/deployer && bun scripts/check-contract-implementations.ts`                          | `OK: 1405 procedures across 7 contract packages are implemented…` plus the pre-existing `setupContract.getPreflight` deferred line |
| `bun fmt <all new/edited .ts files>`                                                      | formatted / unchanged, exit 0                                                                                                      |
| `bun fmt <migration.sql>`                                                                 | not applicable: Prettier has no parser for `.sql`; the file follows the hand-written 0143 style                                    |
| `cd packages/contracts/bff && bun lint --no-script --type-aware`                          | exit 0; pre-existing import-order warnings in other modules, **none in `modules/i18n.ts`**                                         |
| `cd packages/nest/schema && bun lint --no-script --type-aware`                            | exit 0, 128 files; no `platform/i18n` diagnostics                                                                                  |
| `cd apps/api/tier/bff && bun lint --no-script --type-aware`                               | exit 0, 536 files; no `modules/i18n` diagnostics                                                                                   |

The BFF `bun check --no-script` reported **no errors outside the i18n module** at the time
of this run.

---

## 7. Shared-file checklist (integration order)

1. `packages/nest/schema/src/global/platform/index.ts` — add `export * from './i18n'` (§1.1).
2. `packages/nest/schema/src/ownership/table-ownership.ts` — add
   `user_locale_preferences: 'bff'` (§1.2), in the same change as 1.
3. `packages/contracts/bff/index.ts` — import, shape entry and router entry (§2).
4. `packages/contracts/bff/pkg-build.config.ts` — add `modules/i18n.ts` (§2.1), together
   with workers A/B's entries.
5. `apps/api/tier/bff/src/bff.module.ts` — import and register `I18nModule` (§3).
6. Run `bun run build:types` in `packages/nest/schema` and
   `packages/contracts/bff` after 1–5 so downstream type-checks resolve the new
   subpaths.
7. Phase 2 (dashboard): read the preference on the server, call `negotiateLocale` with
   the request's `Accept-Language`, and mount the locale provider — do not start it until
   workers A/B's dashboard files are stable.

No dashboard file was touched, no commit or push was made.

---

# Phase 2 — locale-aware SSR dashboard

Branch `rewrite-v3`. Phase 2 ships the dashboard side: the locale model re-exported from
the contract, a typed translator with `en`/`de` catalogs, locale-aware server rendering,
a real form-based switcher, and translation of the shell/nav plus the main page and
Preferences. No A/B feature page or domain was edited; no commit or push was made.

## 8. Files created

- `apps/dashboard/src/i18n/locales.ts` — `LOCALE_COOKIE`, contract re-exports,
  `resolveLocale({ cookie, acceptLanguage })`.
- `apps/dashboard/src/i18n/messages/en.ts` — 159 flat keys, `MessageKey`.
- `apps/dashboard/src/i18n/messages/de.ts` — `Record<MessageKey, string>`, 159 keys.
- `apps/dashboard/src/i18n/translate.ts` — `formatMessage`, `createTranslator`.
- `apps/dashboard/src/i18n/provider.tsx` — `LocaleProvider`, `useLocale`, `useT`.
- `apps/dashboard/src/i18n/server.ts` — `getRequestLocale()`.
- `apps/dashboard/src/i18n/components/locale-switcher.tsx` — form-based switcher.
- `apps/dashboard/src/app/api/locale/route.ts` — POST → BFF → cookie → 303.
- `apps/dashboard/src/i18n/{locales,messages,translate,coverage}.spec.ts`.

## 9. Files edited

- `apps/dashboard/src/app/layout.tsx` — async root layout, `<html lang={locale} dir="ltr">`,
  `LocaleProvider` inside the existing `<Providers>`.
- `apps/dashboard/src/lib/nav.ts` — `labelKey`/`descriptionKey`/`groupKey`; added `/edge`
  and `/settings/flags`.
- `apps/dashboard/src/components/shell/{rail,header,command-menu,nav-drawer,app-shell}.tsx`.
- `apps/dashboard/src/app/(app)/page.tsx` — board copy only; data logic untouched.
- `apps/dashboard/src/app/(app)/settings/preferences/page.tsx` — translated + Language panel.
- `apps/dashboard/src/app/(app)/settings/settings-areas.ts` — A's flags entry (English).
- `apps/dashboard/src/domains/preferences/shortcuts.ts` — **forced consumer update**: the
  nav label type changed, so the `g` shortcut text reads `en[item.labelKey]`. The shortcut
  dialog/table rows remain English on purpose.

## 10. Locale model and SSR

- `LOCALE_COOKIE = 'deployer.locale'`, `path: '/'`, `sameSite: 'lax'`, `httpOnly: true`,
  one year. The cookie is a render cache; the BFF row is the preference.
- `resolveLocale`: valid cookie wins, otherwise `negotiateLocale(accept-language)`, which
  falls back to `DEFAULT_LOCALE`. The list is imported from
  `@deployer/bff-contracts/modules/i18n`; nothing is duplicated.
- `getRequestLocale()` awaits `cookies()` and `headers()` in the root layout. This opts
  every route into dynamic rendering (the Next build lists all app routes as `ƒ`), which is
  what makes `<html lang>` and the first paint correct for the request.
- The switcher is a real `<form action="/api/locale" method="post">` with `returnTo` from
  `usePathname()`. The select auto-submits (`requestSubmit`) and a visible Apply button
  keeps it working without JavaScript. The route forwards the caller's cookie to
  `PUT ${API_URL}/i18n/preference`, sets the cookie only after a 2xx, and 303-redirects to
  a same-origin path (`/` otherwise). A refusal is a plain 502 with no cookie, so the
  console never claims a preference the BFF did not store.
- **Redirect hardening (security fix):** `i18n/return-to.ts` is the only redirect-target
  parser; `//`, `\`, normalisation to `//` and every off-origin result return `/`
  (`/\evil.com` → `/`, never `http://evil.com/`).
- The compact switcher sits in the shell header from `sm` up; the labelled one is in
  Settings → Preferences.

## 11. Catalog

- 159 message keys in each catalog (`en`, `de`). `de.ts` is
  `Record<MessageKey, string>`, so a missing German key is a compile error; a spec also
  compares key sets and `{placeholder}` sets.
- `formatMessage` replaces `{name}`; a missing param leaves the placeholder visible.
  `createTranslator` falls back to English defensively and renders an unknown key as the
  key.
- Locale names are catalog strings (`English/German`, `Englisch/Deutsch`), not
  `Intl.DisplayNames`, so server and client renders are deterministic.

## 12. Applied nav/settings entries

From B's notes (§5.1), translated:

```ts
{
    href: '/edge',
    labelKey: 'nav.edge',            // Edge / Edge
    icon: Globe,
    descriptionKey: 'nav.edge.description',
    // "Edge functions, deploys and CDN cache policy"
}
```

From A's notes (§4), translated in `DEEP_LINKS` and English in `settings-areas.ts`:

```ts
// lib/nav.ts
{
    groupKey: 'deep.group.settings',
    href: '/settings/flags',
    labelKey: 'deep.flags',          // Feature flags / Feature-Flags
    icon: Flag,
    keywords: ['flags', 'rollout', 'kill switch', 'experiment', 'toggle'],
}

// settings-areas.ts
{
    href: '/settings/flags',
    title: 'Feature flags',
    description:
        'Persisted typed flags with platform, project, environment and service scopes, rollout and an audit trail.',
    icon: Flag,
    group: 'platform',
}
```

## 13. Translated surfaces

- Shell: rail (sections, Sign out, Main, home aria-label), header (Search, search aria,
  inbox label and count sentence, open/close navigation), nav drawer (Navigation, Close),
  app shell (Skip to content), command palette headings and theme items.
- Navigation: every `WORK`/`ADMIN`/`INBOX` label + description and every `DEEP_LINKS`
  label, description and group (coverage spec enforces both catalogs).
- Board page: title, actions, panel titles/meta labels, all empty states, the "needs you"
  summary sentence/status words, Updated/Not updating prefixes.
- Preferences: title, description, Language, Appearance, shortcut intro, table headers and
  "then", footer.
- Locale switcher: label, Apply, English/German option names.

## 14. Deliberately NOT translated

- `apps/dashboard/src/app/(app)/settings/settings-areas.ts` — the Settings index stays
  English (only the new flags area was added, as A's notes specify). The flags/edge pages
  and their domains stay English (workers A/B).
- Server/data strings: contract statuses, service/group names, `humanizeStamps`, `Time`,
  dates and numbers, and the `ReadError what=` nouns ("deployments", "what needs you").
  Server error sentences keep their exact text.
- UI-kit error states and the shortcut dialog/table rows and group titles
  (`domains/preferences`), organization switcher, console-node chip, theme toggle, command
  keywords (search aliases), metadata title/description, and the public `/signin`,
  `/status` pages.
- The English root metadata and the `Deployer` brand name.

## 15. Validation (canary Bun)

| Command                                                                   | Result                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd apps/dashboard && bun check --no-script`                              | ✓ no type errors in 1,316 files                                                                                                                                                                                               |
| `cd apps/dashboard && bun --bun vitest run src/i18n src/lib/nav.spec.ts`  | 5 files / 24 tests passed                                                                                                                                                                                                     |
| `cd apps/dashboard && API_URL=http://127.0.0.1:3007 bun --bun next build` | exit 0; Next.js 16.5.1 (Turbopack), compiled in 7.2s, TypeScript 14.7s, 101/101 pages, `/api/locale` and the `/edge` + `/settings/flags` routes registered; every app route `ƒ` because the root layout reads request cookies |
| `bun fmt <23 files>`                                                      | 9 formatted, 14 unchanged                                                                                                                                                                                                     |
| `cd …/deployer && bun scripts/check-service-surface-parity.ts`            | `service surface parity OK (2 composition roots -> @deployer/bff-contracts.appContract)`                                                                                                                                      |
| Extra: `cd apps/dashboard && bun lint --no-script --type-aware`           | exit 1 from **pre-existing** errors in other workstreams (`inbox/_components/postmortem-document.tsx`, `domains/fleet/kubernetes-model.ts`, …); **zero diagnostics in phase-2 files**                                         |

## 16. Integration dependency / blockers

- The save path calls `PUT ${API_URL}/i18n/preference`. That procedure is only reachable
  after the phase-1 shared edits (§2 contract barrel + §3 `I18nModule` registration) are
  applied. Until then a save returns 502 and sets no cookie — the designed refusal, not a
  silent local-only preference.
- `packages/contracts/bff/pkg-build.config.ts` still does not list `modules/i18n.ts`.
  The Next build resolves the subpath through the package's source `import` condition, so
  phase 2 builds; a strict `types`-condition consumer wants the entry from §2.1.
- No other blocker. All routes being dynamic is a deliberate consequence of per-request
  locale rendering, not a regression.

No A/B files, no shared backend files, no commits and no pushes.
