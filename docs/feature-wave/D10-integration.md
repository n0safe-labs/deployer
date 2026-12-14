# D10 — Reach: i18n coverage, RTL-safe layout, accessibility audit gate (integration)

Bundle D10 of the D-wave roadmap (`docs/feature-wave/D00-roadmap.md` §Bundles):
complete en/de translation coverage with a coverage gate, RTL-safe layout
primitives, and an accessibility audit gate with a shrink-only backlog. Three
workers worked in disjoint paths. **The snippets below are the shared-file
delta. The primary applies the shared files; no worker edited root
`package.json`, `.github/**`, `turbo.json`, `apps/dashboard/src/**`,
`apps/setup/src/**` or `packages/ui/**` for the W3 gate.**

- Migration slots: **D10 claims none** — 0206–0208 are unused. None of the
  three features needs persisted state (see §9). For the record only, the
  corrected schema paths are `packages/schema/src/global/...`, migrations
  under `packages/schema/migrations/global/<timestamp>_<slot>_<name>/migration.sql`,
  imports via `@deployer/schema/...`; D10 touches no schema file.
- New files (W3, already in tree): `scripts/check-a11y-audit.ts`,
  `scripts/__tests__/check-a11y-audit.spec.ts`,
  `scripts/a11y-audit-backlog.json`, this doc, and §14 of
  `docs/design/accessibility.md`.
- New gates (W3): `check:a11y-audit`, `check:a11y-audit:test` — snippets in §3.
  Nothing W3-owned was wired into shared files by the worker.

## 1. W1 — i18n coverage gate (no snippet needed)

The gate lives inside the dashboard's own vitest project — **no root
`package.json`, CI, or vitest-config snippet is required**: both specs match
the dashboard include (`src/**/*.spec.ts`), so the existing dashboard test
step runs them.

- `apps/dashboard/src/i18n/messages/coverage.spec.ts` (extended): key parity
  en = de, grown **172 → 246 keys (+74)** with real German (`du`, sentence
  case) translations; placeholder parity per key; unused-key assertion
  including dynamic prefixes.
- `apps/dashboard/src/i18n/literal-scan.ts` (+ `.spec.ts`): scans TSX for
  hardcoded user-facing literals the message catalogue should own.
- `apps/dashboard/src/i18n/messages/literal-allowlist.ts`: the exact residual
  allowlist — **10,910 entries**, each `file + literal + reason`, **no
  wildcards**. Stale, reason-less, or duplicate entries fail the spec, so the
  list can only be regenerated deliberately (see the regeneration instruction
  below).

Extraction: **55 JSX literals eliminated to zero** across six files
(`signin-form` 21, `route-error` 17, `pwa-runtime` 9, `signin/page` 4,
`password-input` 2, `metric-chart` 2) plus 18 non-JSX literals. The remainder
is an honest residual: **11,527 findings at final generation across 842 TSX
files** — the tree grew during the pass as sibling bundles D01–D07 landed
files, and unextracted copy is allowlisted per site, not hidden.

Setup app is unchanged by design: no i18n mechanism exists there, so its 176
literals are allowlisted with that reason. Zero setup files are among W1's 20
changed files (12 modified + 8 new; the new set includes the re-export shims
`i18n/{provider.tsx,locales.ts,server.ts,return-to.ts,translate.ts}` fixing
broken `@/i18n/*` imports without touching the shell — full file list in §9).

> **CRITICAL — primary instruction.** Regenerate the allowlist **after**
> D01–D09 dashboard files land (the committed list is exact only for W1's
> generation tree). Algorithm from the allowlist header:
> `scanLiterals(readLiteralScanSources())`, dedupe by `(file, literal)`,
> sort, assign a reason by path — then review the diff like a baseline.

Scanner blind spots (documented, not hidden): `.ts` model/hook copy reached
via variables, object-property values, prop defaults, metadata, and most
toast arguments.

Out-of-scope pre-existing import fixes for the primary (same refactor family;
sites verified; W1 added zero of these): `@/lib/nav` → `@/lib/nav/nav` in
`shell/{command-menu,rail,header}.tsx`, `shell/use-go-to-keys.ts` and
`domains/preferences/shortcuts.ts`; `@/components/password-input` →
`@/components/forms/password-input` in 7 remaining files (invite page, builds
registry sheet, fleet provision, registries sheet, two-factor panel,
password-sheet, person-actions); `@/lib/{app-link,logger,api-url,invalidation}`
families in the type graph.

Validation (W1): dashboard i18n vitest **6 files / 36 tests pass** (baseline:
3 suites failed to load); signin component spec **2/2**; `fmt` clean; scoped
`bun check` clean for i18n + extracted files except the pre-existing
transitive errors listed above.

## 2. W2 — RTL-safe layout primitives + `DirProvider` (one UNAPPLIED snippet)

37 files, all under `packages/ui/src/**` (35 modified + new
`dashboard/layout/dir-provider.tsx` and `dir-provider.spec.tsx`). Physical
utilities were converted to logical properties across
sheet/dialog/select/search-input/switch/breadcrumbs/pagination/data-table
(`insetInlineStart`)/code-block/log-viewer and the setup wizard. Symmetric
centred placement (`left-1/2`) was kept and commented; Radix `side='left'|'right'`
was kept as-is (it is Radix's API, the primitives map it).

Sheet/FormSheet gained `side?: 'start' | 'end' | 'left' | 'right'` (default
`'end'`); `normalizeSheetSide()` aliases `left → start`, `right → end`, and
`SHEET_SIDE_CLASS` is exported. **No dashboard migration is required** —
callers pass no `side` today.

`DirProvider` / `dirForLocale` are exported from `@deployer/ui/dashboard`:
`ar/he/fa/ur → rtl`, everything else `ltr`. The provider sets
`document.documentElement.dir` in an effect and restores it on unmount; there
is no wrapper element. Note **no RTL locale ships yet** — the catalogue is
en/de only (`packages/contracts/bff/modules/i18n.ts`).

> **REQUIRED primary snippet — UNAPPLIED** (primary-owned file
> `apps/dashboard/src/app/layout.tsx`, currently hardcoding `dir="ltr"` at
> lines 68–71). Import `{ DirProvider, dirForLocale }` from
> `@deployer/ui/dashboard`, then:

```tsx
// before
<html lang={locale} dir="ltr" suppressHydrationWarning /* … */>
    <body /* … */>
        <Providers>
            <LocaleProvider locale={locale}>{children}</LocaleProvider>
        </Providers>
    </body>
</html>

// after
<html lang={locale} dir={dirForLocale(locale)} suppressHydrationWarning /* … */>
    <body /* … */>
        <Providers>
            <LocaleProvider locale={locale}>
                <DirProvider locale={locale}>{children}</DirProvider>
            </LocaleProvider>
        </Providers>
    </body>
</html>
```

Degraded paths: 106 dashboard `.tsx` files still use physical utilities, and
21 files use `ChevronLeft/Right`/`ArrowLeft/Right` icons without
`rtl:rotate-180` (representative grep-verified paths:
`apps/dashboard/src/domains/tree/components/path-crumbs.tsx`,
`…/tree/components/move-sheet.tsx`, `…/tree/components/tree-browser.tsx`,
`apps/dashboard/src/domains/infra/components/infra-tree.tsx`,
`apps/dashboard/src/app/(app)/settings/alerts/page.tsx`). The primitives
mirror; app chrome does not yet.

Validation (W2): `cd packages/ui && bun check --no-script` green (**129
files**; includes the `wizard-footer.tsx` fix — a bare `{/* */}` block inside
a ternary removed, comment preserved as a valid JSX child at line 155,
`rtl:rotate-180` on `ArrowLeft`/`NextIcon` except the Rocket `icon='start'`);
dir-provider spec **14 tests** + broader suite **50 tests** pass; `fmt` clean.

## 3. W3 — Accessibility audit gate (exact snippets for the primary)

`scripts/check-a11y-audit.ts` mirrors `scripts/check-design-tokens.ts`: a
dependency-free scanner, a counted per-file/rule/snippet-key backlog
(`scripts/a11y-audit-backlog.json`), and three modes — default compare
(new site → `file:line  rule  match`, exit 1; fewer → exit 0 with a shrink
notice), `--report` (inventory, exit 0), and `--update` (rewrite the backlog,
**refusing growth** unless `--accept-growth` is passed as a deliberate
human-ceiling edit, mirroring `JSX_A11Y_BACKLOG_FROZEN`).

Modes: built HTML when a directory of `.html` files is supplied
(`--html-dir <path>`, `$A11Y_AUDIT_HTML_DIR`, or the first of
`apps/dashboard/.next/server/app`, `apps/dashboard/.next/exported`,
`apps/dashboard/out` that contains HTML); otherwise a source fallback over
`apps/dashboard/src` + `apps/setup/src` `.tsx` (`--source` forces it). The CI
`checks` job runs before any build and has no `.next`, so CI exercises the
source fallback; built HTML is the local/manual proof. `--html-dir` with no
HTML files is a hard failure, never a silent fallback.

### 3.1 Root `package.json`

In the `scripts` block, after `check:design-tokens:test`:

```json
        "check:a11y-audit": "bun --bun scripts/check-a11y-audit.ts",
        "check:a11y-audit:test": "bun --bun vitest run --config scripts/vitest.config.mts scripts/__tests__/check-a11y-audit.spec.ts",
```

### 3.2 `.github/workflows/ci.yml`

In `checks:` → `scripts:`, after `check:design-tokens:test`:

```yaml
check:a11y-audit
check:a11y-audit:test
```

### 3.3 `scripts/vitest.config.mts`

Add the spec to the root guard project's `include` list (without this,
`check:a11y-audit:test` finds no file):

```ts
        test: {
            environment: 'node',
            globals: false,
            include: [
                'scripts/check-dashboard-polling.spec.ts',
                'scripts/__tests__/check-design-tokens.spec.ts',
                'scripts/__tests__/check-a11y-audit.spec.ts',
            ],
        },
```

### 3.4 Dashboard package

No snippet. The gate lives in the root scripts project (like
`check:design-tokens`); there is no per-app script to add to
`apps/dashboard/package.json`.

## 4. Observed baseline (tree state at generation)

The backlog was generated from this branch's tree as observed — **not** from
an assumed-green tree, and no source violation was "fixed" to reach zero.
Running the script first (`--report`) gave, in source mode:

| Rule                  | Count |
| --------------------- | ----- |
| `autofocus`           | 6     |
| every other rule (§5) | 0     |
| **Total**             | **6** |

`scripts/a11y-audit-backlog.json` is exactly that set: six files, one
`autoFocus` site each — the same debt `tooling/config-eslint-org/src/nextjs.ts`
already tracks as the warn-only `no-autofocus` backlog rule (the approvals
sheets, the device page, the create-service name step, the group picker, and
the tree value control). Default mode is therefore green on the current tree
and fails on any seventh site.

Neighbour guards (out of D10 scope; their baselines were **not** touched, and
D10 added zero findings to any of them) — **baseline discrepancy, record both
states**: the primary states `check:design-tokens` FAILS at base (4 findings)
plus the other three root guards red pre-existing
(`check:access-requirements` 47 missing, `check:abort-signal` 50 sites,
`check:dashboard-polling` 1 stale entry). All three D10 workers instead
observed `check:design-tokens` **PASS (20 recorded sites)** at validation
time — the tree moved under the concurrent bundles. **Primary: re-run all
four neighbours at cherry-pick time** and trust that run, not either record.

No new polls, literal style values, or un-abortable promises were added; the
script is synchronous file IO only.

## 5. Enforced rule set

Exact = provable from the scanned artefact. Heuristic = static-source
pattern with the false-negative surface named. Delegated = owned by another
gate, referenced not duplicated.

| Rule                                                                 | Built HTML                                                        | Source TSX                                                                                                                                                                                                                          | Notes                                                                                                                                                                      |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `html-lang-missing`                                                  | exact                                                             | heuristic (static `<html>` tags)                                                                                                                                                                                                    | maps `html-has-lang` / `lang` (enforced)                                                                                                                                   |
| `main-landmark-missing`                                              | exact, per page (no `<main>` / `role="main"`)                     | set-level only: flags once if **no** source renders `<main>`                                                                                                                                                                        | per-route proof needs built HTML                                                                                                                                           |
| `missing-h1`                                                         | exact, per page                                                   | — (component fragments cannot prove it)                                                                                                                                                                                             |                                                                                                                                                                            |
| `multiple-h1`                                                        | exact, per page                                                   | — (conditional branches render one at a time)                                                                                                                                                                                       |                                                                                                                                                                            |
| `heading-level-skipped`                                              | exact, per page                                                   | heuristic, per-file order                                                                                                                                                                                                           | snippet-key is `h1->h3` style                                                                                                                                              |
| `heading-empty`                                                      | exact                                                             | heuristic (expression `{LABEL[group]}` counts as content)                                                                                                                                                                           | maps `heading-has-content` (enforced)                                                                                                                                      |
| `img-missing-alt`                                                    | exact                                                             | heuristic: native `<img>` + Next `<Image>` without `alt`                                                                                                                                                                            | `alt=""` (decorative) passes; maps `alt-text` (enforced)                                                                                                                   |
| `form-control-missing-name`                                          | exact for native controls                                         | heuristic, **native elements only**: `aria-label`/`aria-labelledby`, `label htmlFor`↔`id` (static or expression), wrapping `<label>`, hidden/submit-with-value exempt; placeholder never counts; spread props skipped as unprovable | component-wrapped controls (`<Input>`, `Field`) are out of scope — jsx-a11y `label-has-associated-control` remains the warn backlog there                                  |
| `button-missing-name`                                                | exact for native `<button>`                                       | heuristic: text, non-icon expression, or `aria-label`; `asChild` parent `aria-label` counts in source                                                                                                                               | component `<Button>` not scanned                                                                                                                                           |
| `anchor-missing-name`                                                | exact for native `<a href>`                                       | heuristic, same naming logic as buttons                                                                                                                                                                                             | maps `anchor-has-content` (enforced)                                                                                                                                       |
| `iframe-missing-title`                                               | exact                                                             | heuristic (static scan)                                                                                                                                                                                                             | maps `iframe-has-title` (enforced)                                                                                                                                         |
| `duplicate-id`                                                       | exact, per page                                                   | heuristic: duplicate static `id="…"` per file                                                                                                                                                                                       | dynamic ids ignored in source                                                                                                                                              |
| `positive-tabindex`                                                  | exact (`tabindex="2"`)                                            | heuristic: literal-positive only (`tabIndex={2}`); expressions like `{active ? 0 : -1}` ignored                                                                                                                                     | maps `tabindex-no-positive` (enforced)                                                                                                                                     |
| `autofocus`                                                          | exact (`autofocus` attr)                                          | heuristic: `autoFocus` prop on any tag (`autoFocusRetry` does not match)                                                                                                                                                            | maps `no-autofocus` (warn backlog today — the 6 recorded sites)                                                                                                            |
| `keyboard-tab-blocked`                                               | heuristic: inline `onkeydown` mentioning `Tab` + `preventDefault` | heuristic: inline JSX `onKeyDown`/`onKeyUp` only                                                                                                                                                                                    | Escape-blocking is legitimate dialog behaviour (`accessibility.md` §2) and is never flagged; global listeners (the shell's `focus-trap.tsx`) are deliberately out of scope |
| contrast tokens (`hex`, `color-function`, `palette`, `arbitrary-px`) | —                                                                 | **delegated** to `scripts/check-design-tokens.ts`                                                                                                                                                                                   | not duplicated; `--report` prints the delegation note                                                                                                                      |

Current tree, source mode: all six findings are `autofocus`; every other
rule is at zero, so any new site of any rule fails default mode.

## 6. Review bar (when to run, how to shrink, when to grow)

Run `bun scripts/check-a11y-audit.ts` whenever a change touches dashboard or
setup screens — layouts, headings, forms, icons/buttons/links, `tabIndex`,
focus handling — and in CI via `check:a11y-audit` (§3.2) on every PR. Run the
spec (`bun run check:a11y-audit:test` once §3.1 lands) when changing the
scanner or the backlog format.

Shrink protocol (mirrors the promotion rule in `accessibility.md` §1 — fix
first, record second, same change):

1. Fix the site (e.g. remove the `autoFocus`, name the control).
2. Run `bun scripts/check-a11y-audit.ts` — it exits 0 and prints the shrink,
   naming the stale backlog entry.
3. Run `bun scripts/check-a11y-audit.ts --update` (plain, no flags) and commit
   the fix **with** the rewritten backlog. `--update` refuses to write if the
   result would contain any site the old backlog did not.

Promotion: when a rule reaches zero in the backlog **and** its jsx-a11y
counterpart passes lint clean in the opted-in workspace, promote it in
`tooling/config-eslint-org/src/nextjs.ts` exactly as §1 prescribes (move
`JSX_A11Y_BACKLOG` → `JSX_A11Y_ENFORCED`, delete from `JSX_A11Y_BACKLOG_FROZEN`,
same commit, frozen-set test green). This gate then keeps it at zero per-site.
Never promote on a static search alone — §1's warning about `no-autofocus`
applies verbatim.

Growth protocol: `--update` exits 1 listing every new site. Fixing is the
expected path. Recording new debt requires `--accept-growth` as a deliberate
human-ceiling edit — reviewed line by line, justified in the PR, exactly like
editing `JSX_A11Y_BACKLOG_FROZEN`. It is never a mechanical re-baseline.

Snippet-keys are exact normalised opening-tag snippets (or rule keys such as
`autoFocus`, `h1->h3`, a duplicated id value). Line moves are not drift;
changing a backlogged snippet is (it reads as one shrink + one new site).

## 7. Degraded paths — what the script cannot prove

- **No build, no per-route proof.** Source mode cannot prove any given route
  renders one `<main>`, one `<h1>`, or the heading outline a user meets;
  conditional branches make per-file counts meaningless. Built-HTML mode
  (`--html-dir` after a dashboard build/export) proves those per page.
- **Component-wrapped controls.** `<Input>`, `<Select>`, `Field`, `<Button>`
  internals are opaque to a DOM-free scanner; their labelling stays with
  jsx-a11y lint (`label-has-associated-control`, `interactive-supports-focus`
  backlog rules) and component tests. Spread props (`{...props}`) are skipped
  rather than guessed.
- **Client-injected DOM.** Built HTML is static markup; anything JS mounts
  later (portals, toasts, streamed boundaries) is invisible to both modes.
- **Keyboard traps via listeners.** Only inline JSX/`onkeydown` Tab-blocking
  is flagged. A trap installed with `addEventListener` — including the
  legitimate modal `focus-trap.tsx` — is out of scope by design.
- **Contrast, focus visibility, live-region firing, dialog focus order** are
  not provable here (contrast tokens are delegated to
  `scripts/check-design-tokens.ts`); they remain the `accessibility.md` PR
  review (§13) and the component suite.

## 8. Validation (W3 commands → results)

Recorded on the dwave worktree at the branch base plus concurrent bundles;
neighbour results are as-observed at run time (see §4).

1. `bun scripts/check-a11y-audit.ts --report` → source fallback mode,
   **6 findings / 6 files, `autofocus: 6`, all other rules 0**, exit 0.
2. `bun scripts/check-a11y-audit.ts --update --accept-growth` (once, initial
   ceiling) → `WROTE scripts/a11y-audit-backlog.json: 6 finding(s) in 6
file(s)`, exit 0. Plain `--update` thereafter refuses growth (proven in 4).
3. `bun scripts/check-a11y-audit.ts` → `PASS: no new accessibility-audit
findings — 6 recorded site(s).`, exit 0.
4. Temporary violating fixture page (outside the tree, in the approved temp
   dir; `<html>` without `lang` + `<img>` without `alt`):
   `bun scripts/check-a11y-audit.ts --html-dir <fixture>` → exit 1, both
   findings printed `file:line  rule  match`;
   `… --html-dir <fixture> --update` (against a copy of the backlog) →
   **refused**, exit 1, backlog untouched. The tree itself was never dirtied;
   in-spec fixtures cover the same paths deterministically.
5. `bun --bun vitest run --config scripts/vitest.config.mts
scripts/__tests__/check-a11y-audit.spec.ts` → before the §3.3 include
   lands this exits 1 with "No test files found" (include lists only the
   polling + design-token specs — expected until the primary applies §3.3).
   Validated instead with a temporary identical config including only the new
   spec (deleted after): **1 file, 27/27 tests passed**. With §3.3 applied,
   `bun run check:a11y-audit:test` is the same command.
6. `bun check --no-script scripts/check-a11y-audit.ts
scripts/__tests__/check-a11y-audit.spec.ts` → **no type errors** (3 files
   incl. the imported design-token script). One narrowing error found by this
   gate during development was fixed; final run clean.
7. `bun fmt scripts/check-a11y-audit.ts
scripts/__tests__/check-a11y-audit.spec.ts
scripts/a11y-audit-backlog.json` → formatted, clean on re-run.
8. Neighbour: `bun run check:design-tokens` → observed PASS, 20 recorded
   sites, exit 0 at validation time (manager-reported base-tip state: red,
   4 new findings — see §4; untouched by W3 either way).
9. Not run (per instructions): root `build:types`, root turbo, full
   workspace gates. No `.next` build exists in this worktree, so built-HTML
   mode was proven against fixtures, not a production build.
10. Integration-finalisation re-check (read-only, no `--update` run):
    `bun scripts/check-a11y-audit.ts --report` → still **6 findings,
    `autofocus: 6`**, exit 0; `bun scripts/check-a11y-audit.ts` → `PASS: no
new accessibility-audit findings — 6 recorded site(s).`, exit 0. **No
    drift** from the committed backlog despite sibling-bundle movement —
    nothing for the primary to regenerate or reconcile for this gate.

## 9. Ownership, migrations, and commit plan

| Area               | Migration slots | Tables / schema | Changed paths                      |
| ------------------ | --------------- | --------------- | ---------------------------------- |
| W1 i18n gate       | none            | none            | 20 dashboard files (below)         |
| W2 RTL primitives  | none            | none            | 37 files, all `packages/ui/src/**` |
| W3 a11y audit gate | none            | none            | 5 files (below)                    |

D10 claims **no migration slots** (0206–0208 unused — no persisted locale
state was needed), makes **no table-ownership changes**, and touches **no
schema files** (corrected location noted for the record:
`packages/schema/src/global/...`, migrations under
`packages/schema/migrations/global/...`).

Suggested commit groups (primary cherry-picks; workers never commit):

1. **i18n** — `feat(i18n): en/de parity gate with exact literal allowlist`
    - Modified (12): `apps/dashboard/src/app/signin/_components/signin-form.tsx`,
      `apps/dashboard/src/app/signin/page.tsx`,
      `apps/dashboard/src/components/charts/metric-chart.tsx`,
      `apps/dashboard/src/components/forms/password-input.tsx`,
      `apps/dashboard/src/components/pwa/pwa-runtime.tsx`,
      `apps/dashboard/src/components/states/route-error.tsx`,
      `apps/dashboard/src/i18n/core/translate.ts`,
      `apps/dashboard/src/i18n/core/translate.spec.ts`,
      `apps/dashboard/src/i18n/messages/coverage.spec.ts`,
      `apps/dashboard/src/i18n/messages/de.ts`,
      `apps/dashboard/src/i18n/messages/en.ts`,
      `apps/dashboard/src/i18n/messages/messages.spec.ts`.
    - New (8): `apps/dashboard/src/i18n/literal-scan.ts`,
      `apps/dashboard/src/i18n/literal-scan.spec.ts`,
      `apps/dashboard/src/i18n/messages/literal-allowlist.ts`, and the
      re-export shims `apps/dashboard/src/i18n/{provider.tsx,locales.ts,server.ts,return-to.ts,translate.ts}`.
    - Primary follow-ups in the same landing: regenerate the allowlist after
      D01–D09 (§1) and the out-of-scope import fixes listed there.
2. **RTL ui** — `feat(ui): logical layout properties and DirProvider for RTL`
    - 37 files under `packages/ui/src/**` (35 modified + new
      `packages/ui/src/dashboard/layout/dir-provider.tsx` and
      `dir-provider.spec.tsx`), per the W2 report. Primary then applies the
      single UNAPPLIED `layout.tsx` snippet in §2.
3. **a11y audit** — `feat(scripts): accessibility audit gate with shrink-only backlog`
    - `scripts/check-a11y-audit.ts`, `scripts/__tests__/check-a11y-audit.spec.ts`,
      `scripts/a11y-audit-backlog.json`, `docs/design/accessibility.md` (§14
      only), `docs/feature-wave/D10-integration.md` (this doc). Primary applies
      the §3 wiring snippets (root `package.json`, `ci.yml`,
      `scripts/vitest.config.mts`) in this commit or its integration commit.
