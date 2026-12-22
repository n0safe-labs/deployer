# Accessibility — the review bar

This is the one page to read before approving a dashboard change. It turns the
visual intent in [`apps/dashboard/DESIGN.md`](../../apps/dashboard/DESIGN.md) and
the interaction contracts in
[`docs/architecture/17-console-contracts.md`](../architecture/17-console-contracts.md)
into checks a reviewer can run. The audience is the person reviewing a PR, the
person building a screen, and the person adding a component test.

Accessibility here is not a separate project. It is the same product rule as
"state is true before it is pretty": a state has a word, a shape and a colour; a
control is reachable by keyboard; a refusal is said in words. A change that
breaks one of those is not done.

## 1. Enforced rules and the shrink-only backlog

`tooling/config-eslint-org/src/nextjs.ts` holds two lists:

| List                      | Lint level | Meaning                                                                         |
| ------------------------- | ---------- | ------------------------------------------------------------------------------- |
| `JSX_A11Y_ENFORCED`       | `error`    | Clean across workspaces that opt in (`strictA11y`). A new violation fails lint. |
| `JSX_A11Y_BACKLOG`        | `warn`     | Known violations. It may only shrink.                                           |
| `JSX_A11Y_BACKLOG_FROZEN` | —          | The exact backlog ceiling. `JSX_A11Y_BACKLOG` must equal it.                    |

The dashboard is the first `strictA11y` workspace. `nextjs.test.ts` asserts that
a rule is never in both lists, that names are unique and non-empty, and that the
runtime backlog is exactly the frozen set. The frozen set is the ratchet: a rule
cannot be added to the backlog without a human editing the ceiling, and a rule
cannot quietly leave the backlog without becoming enforced.

The lists stand at **24 enforced / 8 backlog / 8 frozen** after `no-autofocus`
was promoted: all six recorded `autoFocus` sites were replaced with the
deliberate focus handling in §2, `no-autofocus` moved into `JSX_A11Y_ENFORCED`,
and it was removed from `JSX_A11Y_BACKLOG` and `JSX_A11Y_BACKLOG_FROZEN` in the
same change. `bun scripts/check-a11y-audit.ts` (§14) holds the site count at
zero.

To promote a rule:

1. Fix every site in `apps/dashboard`.
2. Run `cd apps/dashboard && bun run lint` until it is green. Do not promote on a
   static search: a regex is not the lint baseline.
3. Move the rule from `JSX_A11Y_BACKLOG` to `JSX_A11Y_ENFORCED`, and delete it
   from `JSX_A11Y_BACKLOG_FROZEN` — one change, same commit.
4. Run `cd tooling/config-eslint-org && bun check --no-script` (the frozen-set
   test lives there).

Never move a rule because it "looks unused". The backlog is debt with an owner;
promotion is a fix, not a guess.

## 2. Focus contract

- **Visible focus everywhere.** `globals.css` gives every `:focus-visible` a 2px
  `--ring` outline with a 2px offset. Do not set `outline: none` without a
  replacement that is at least as visible. Hover and focus are instant.
- **Skip link.** The shell's first tab stop is "Skip to content", pointing at
  `#main`.
- **⌘K / Ctrl+K** opens the command palette. The search box takes focus, arrow
  keys move the selected item, Enter runs it, Escape closes.
- **`g` sequences.** `g b` Board, `g g` Groups, `g a` Access, … (see
  `components/shell/use-go-to-keys.ts`). A sequence expires after 1.2s and does
  nothing while a dialog is open. `?` opens the shortcut list.
- **Dialogs.** Cancel is first in the DOM and takes initial focus. Escape, the
  overlay and the X cancel; they never confirm. A `pending` mutation blocks
  **every** close path until it settles, so a click that cannot succeed never
  happens. A rejected `onConfirm` keeps the dialog open and reports the failure
  with `role="alert"`. Focus returns to the trigger.
- **No `autoFocus` prop.** `jsx-a11y/no-autofocus` is enforced and the site
  audit holds `autofocus` at zero. A dialog's Cancel/Close takes initial focus
  through `onOpenAutoFocus` with an explicit ref, never an attribute on the
  button. Non-dialog steps and controls that intentionally take focus (the
  device-code field on the ready step, the service-name step, the group search
  on popover open, a newly added map row) use a ref + `useEffect` with
  `focus({ preventScroll: true })` (or the primitive's own open-focus handler)
  so dialog traps, focus return and reduced motion are untouched.
- **Focus mode** (`⌘.`) preserves focus on exit and falls back to `main h1` if the
  focused element left the DOM.

## 3. Contrast and colour

- Body text meets **4.5:1** against its surface; large text and non-text UI
  boundaries meet 3:1. `DESIGN.md` records the palette; `globals.css` is the
  source of the variables in both themes.
- Every variable is declared in **both** `:root` and `.dark`. Dark is derived
  from the light identity, not a second palette.
- Use the semantic classes (`bg-card`, `text-muted-foreground`, `text-fault`, …)
  and the `@deployer/ui/dashboard` primitives. Do not reach for a Tailwind
  palette scale (`bg-red-500`) or a literal colour.
- A new colour pair is measured with a contrast checker. "It looks fine" is not
  a review result; orange at its lightest is intentionally a motion signal, not
  body text.
- Status is never colour alone (see below), and the theme choices in the command
  palette are labelled by text ("Dark theme"), never by a colour swatch.

## 4. Status is a word and a glyph

Every state renders through `StatusMark` / `StatusBadge` /
`DeploymentStatusMark`: a shape (filled disc, half disc, triangle, ring) **and**
a word. The word stays in the text colour, so the state reads in greyscale and
to a screen reader. Orange (`tone="motion"`) means work in flight and nothing
else.

A colour-only dot, a coloured row with no word, or a progress bar as the only
signal is a review failure. The same rule applies to charts: a series is named in
the legend and in the data table, not only by its stroke.

## 5. Motion

`globals.css` honours `prefers-reduced-motion: reduce` globally and replaces the
boot sweep with a still, visible bar. Motion is only for change (the Board's rows
settling, a route-progress bar); hover and focus are instant. No looping status
animation, no fake progress, no motion that carries information on its own. The
navigation progress bar is `aria-hidden`; the route announces itself.

## 6. Forms

Use `Field` inside a `FormSheet` and let it own the wiring:

- a visible `<label htmlFor>` (or a labelled group for radios/segments);
- `hint` and `error` connected through `aria-describedby`;
- `aria-invalid` when the error is present;
- `required` on the control, and "required" / "(optional)" in the label text;
- the error says what to do ("Enter a name"), not just "Invalid".

Placeholders are examples, never labels. Do not disable submit to hide a missing
field: say which field and why. In a `FormSheet`, Esc/overlay/X while dirty call
`onDiscard`; while pending they do nothing.

## 7. Live regions

- The shell owns **one** page-level announcer (the audit's `PageAnnouncer`). A
  page writes its result there; it does not add a second live region.
- **No `role="status"` on chrome** — not on `PageFrame`, the header, a stat strip
  or a freshness badge. A busy region uses `aria-busy` and its `loading.tsx`
  skeleton; a message (including the offline banner) goes through `InlineAlert`,
  which owns its one role, and a result is announced once.
- A dialog uses `role="alert"` **only for a failure**, and at most one alert is
  visible at a time. Success is a toast or the changed row, not a second alert.
- `InlineAlert` owns its own `role` (`danger`/`warn` announced, `info` quiet);
  do not wrap it in another live region.
- Known debt in this tree: `role="status"` still appears in route-loading, boot
  and permission-loading placeholders and a few list status paragraphs. Do not
  add another; fold an existing one into the announcer when you touch that
  screen.

## 8. Mobile and offline

- The offline banner is announced **once** (`InlineAlert tone="warn"`) and names
  the cached data's age, or says no cached response has been served. "Offline"
  alone is not enough: stale data with no timestamp is silent stale data.
- Writes offline are refused with the typed `offline_read_only` answer; the
  control is disabled or the attempt fails with that sentence. Nothing is
  queued, nothing is reported as saved, no optimistic row is left behind.
- The service worker caches only the read-only routes (`lib/offline/policy.ts`).
  A settings or access page is never served from cache: a stale permission page
  is worse than an offline page.
- The install prompt is text and a button, not an icon-only affordance. iOS has
  no `beforeinstallprompt`: say "Share → Add to Home Screen". Web push on iOS
  works only for an installed app (16.4+) and needs a user gesture; do not
  promise push on a browser tab.
- Touch targets are at least 44px, the viewport uses `viewportFit: 'cover'`, and
  phone layouts are checked at 375px wide and with the keyboard open.
- The offline page is static (no session, no query): it must render when the
  API is unreachable.

## 9. Tables and the data table

`DataTable` is the only list primitive. Its keyboard contract:

- `caption` is required and names the table ("Releases"); it is the accessible
  name, visually hidden.
- The **primary column** contains the row's main link. That link is the keyboard
  route to the record; `onRowClick` is a pointer convenience only.
- Sortable headers are buttons; the current sort is exposed with `aria-sort` on
  the `<th>`.
- The scroll region is focusable (`tabIndex=0`) and labelled with the caption, so
  a keyboard user can scroll a wide table without tabbing through every cell.
- Selection is opt-in: every row checkbox has a name ("Select api-gateway"), the
  select-all reflects `indeterminate`, and the bulk bar says how many are
  selected.
- Row actions have a named trigger ("Actions for api-gateway"), never an
  unlabelled kebab. A state that replaces the rows (`error`, `notChecked`,
  `pending`, `empty`) keeps the header and the caption.
- No table traps Tab and no cell is the only place a fact appears.

## 10. What component tests must assert

Component tests use `vitest.component.mts` (jsdom + Testing Library). They are
not a substitute for a screen-reader pass, but they must pin the contract:

- the dialog has an accessible name, and the search/input has focus and a
  placeholder;
- Escape closes and focus returns; Cancel is first and takes initial focus;
- arrow keys move selection and Enter activates the selected item;
- items and statuses render **text**, and icons are `aria-hidden`;
- theme/status choices are labelled by text, not colour;
- the rendered class names contain no raw hex, palette scale or arbitrary
  `px` class (the command palette spec does this);
- a pending dialog refuses every close path, and a failed confirm stays open
  with one alert;
- offline writes show the typed refusal, not a success.

The existing examples are
`apps/dashboard/test/components/command-palette.spec.tsx` and
`apps/dashboard/test/components/app-shell.spec.tsx`. A new interactive
primitive without a spec is incomplete.

## 11. Design tokens

No raw colour or pixel values in `apps/dashboard/src/{app,components,domains,lib}`.
That means no `#rgb`/`#rrggbb`, no `rgb()`/`hsl()`/`oklch()` literal, no Tailwind
palette class (`bg-red-500`), and no arbitrary pixel class (`p-[13px]`,
`text-[12px]`, `w-[232px]`). Use a token class or a component.

Token sources:

- `apps/dashboard/src/app/globals.css` — `:root`, `.dark`, `@theme inline`;
- `apps/dashboard/DESIGN.md` — the palette, type scale and layout;
- `@deployer/ui/dashboard` — the primitives that already encode them.

The guard is `bun scripts/check-design-tokens.ts`:

| Command                                       | Behaviour                                                                                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun scripts/check-design-tokens.ts`          | Compare with `scripts/design-token-baseline.json`; a new finding prints `file:line:match` and exits 1; equal or fewer exits 0 and prints the shrink. |
| `bun scripts/check-design-tokens.ts --report` | Print every finding, exit 0 (inventory).                                                                                                             |
| `bun scripts/check-design-tokens.ts --update` | Rewrite the baseline. Only after shrinking or deliberately accepting existing debt.                                                                  |

The baseline is a ratchet, not permission. Its allowlist is explicit and
reviewable: token sources, tests/fixtures, the build-time OG card and web
manifest (formats that cannot read CSS variables), the dev-only devtools panel,
and four `viewBox` canvases where `px` classes are SVG user units. A screen is
never allowlisted.

What the script cannot prove: contrast, a visible focus ring, a status word next
to its colour, a live region that fires once, or a dialog's focus order. Those
are this page and the PR review.

## 12. CI wiring

The design-token guards are wired in the root package and CI (the primary owns
those shared files, and they have landed):

- root `package.json`: `check:design-tokens` and `check:design-tokens:test`;
- `.github/workflows/ci.yml`, `checks.scripts`: both names;
- `scripts/vitest.config.mts` must include
  `scripts/__tests__/check-design-tokens.spec.ts`;
- dashboard lint is part of the quality ratchet; the component suite is the
  opt-in `cd apps/dashboard && bun --bun vitest run --config vitest.component.mts`.

The accessibility audit is wired the same way: root `package.json` carries
`check:a11y-audit` and `check:a11y-audit:test`, `.github/workflows/ci.yml`
`checks.scripts` lists both, and `scripts/vitest.config.mts` already includes
`scripts/__tests__/check-a11y-audit.spec.ts`.

The axe-core browser pass (`packages/e2e-dashboard/src/a11y.spec.ts`, helper
`src/fixtures/axe.ts`) runs inside the existing opt-in `dashboard-e2e` job:
`bun --cwd packages/e2e-dashboard run test:e2e` matches `**/*.spec.ts` under the
Playwright config, so no separate workflow step is required. It injects
`axe-core` from the copy already installed transitively (`axe-core@4.14.1` via
`eslint-plugin-jsx-a11y`, resolved from the Bun store when it is not a direct
dependency); adding `"axe-core": "4.14.1"` to `packages/e2e-dashboard`
`devDependencies` makes resolution direct without changing the wiring. See §14
for the coverage and limits.

`docs/feature-wave/C10-integration.md` carries the exact snippets for the
design-token guards; `docs/feature-wave/D10-integration.md` §3 carries the
accessibility audit snippets, and the I10 changes are assembled by the primary.

## 13. PR checklist

- [ ] Keyboard-only pass: skip link, ⌘K, arrows, Enter, Escape, `g` keys, no trap.
- [ ] Visible focus on every interactive element; focus returns after a dialog.
- [ ] Dialog: Cancel first, Escape/overlay cancel, pending blocks close, one alert on failure.
- [ ] No `autoFocus` prop; intentional focus uses a ref + effect or dialog `onOpenAutoFocus`.
- [ ] Status is a word **and** a glyph; the meaning survives greyscale.
- [ ] Forms: label/`htmlFor`, hint/error `aria-describedby`, `aria-invalid`, required in text.
- [ ] No new `role="status"` chrome; one announcer; dialogs alert only on failure.
- [ ] Offline: banner names the cache age, writes are refused in words, nothing is queued.
- [ ] Reduced motion respected; no looping or fake progress.
- [ ] Table: caption, primary link, `aria-sort`, named row actions, focusable scroll region.
- [ ] `bun scripts/check-design-tokens.ts` passes with no new findings.
- [ ] `bun scripts/check-a11y-audit.ts` passes with 0 findings; new route/dialog is covered by `packages/e2e-dashboard/src/a11y.spec.ts`.
- [ ] Component test added/updated for the interaction, including the text labels.
- [ ] Checked at 375px and 1440px, and at 200% zoom.

## 14. Accessibility audit gate (D10)

`bun scripts/check-a11y-audit.ts` is the site-level companion to the §1 lint
ratchet: where §1 freezes which jsx-a11y _rules_ may warn, this guard counts
the actual violating _sites_ and may only shrink. It audits built HTML when a
build/export directory is present (`--html-dir <path>`, `$A11Y_AUDIT_HTML_DIR`,
or a discoverable `.next`/`out` HTML tree) and otherwise falls back to a
heuristic scan of `apps/dashboard/src` + `apps/setup/src` TSX — the mode CI
runs, since `checks` executes before any build. The per-file / per-rule /
snippet-key backlog is `scripts/a11y-audit-backlog.json`; it is now **empty**
(`"counts": {}`, zero findings), including zero `autofocus` sites, so any new
violation of any audited rule fails the gate.

| Command                                    | Behaviour                                                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun scripts/check-a11y-audit.ts`          | Compare with the backlog; a new finding prints `file:line  rule  match` and exits 1; equal or fewer exits 0 and prints the shrink.                                                                                    |
| `bun scripts/check-a11y-audit.ts --report` | Print every finding with per-rule counts, exit 0 (inventory). `--source` forces source mode; `--html-dir` forces built-HTML mode.                                                                                     |
| `bun scripts/check-a11y-audit.ts --update` | Rewrite the backlog after a shrink. **Refuses (exit 1) to grow it**; growth needs `--accept-growth`, a deliberate human-ceiling edit reviewed line by line (the same bar as editing `JSX_A11Y_BACKLOG_FROZEN` in §1). |

Audited rules: `<html lang>`, `<main>` landmark, one `<h1>` per page, heading
order and empty headings, image `alt`, labelled native form controls, named
buttons/links, iframe titles, duplicate ids, positive `tabindex`, `autoFocus`,
and inline handlers that block Tab. Contrast tokens stay delegated to
`bun scripts/check-design-tokens.ts` (§11) — not duplicated here.

What the source fallback cannot prove: per-route landmarks or heading
outlines (branches render one at a time), labelling inside component-wrapped
controls such as `Field`/`Input` (jsx-a11y still owns those), anything client
JS injects into built HTML, and keyboard traps installed via global listeners
(the shell's modal focus trap is legitimate and out of scope). Built HTML
proves the per-page rules exactly for static markup. Promoting a rule out of
the warn backlog still follows §1 — fix every site, green lint, move the rule
and the frozen ceiling in one change; this gate then holds it at zero.

CI wiring and the exact shared-file snippets are in
`docs/feature-wave/D10-integration.md` §3 (root `check:a11y-audit` /
`check:a11y-audit:test`, the `checks.scripts` lines, and the
`scripts/vitest.config.mts` include).

### 14.1 Axe-core Playwright automation

`packages/e2e-dashboard/src/a11y.spec.ts` drives the real dashboard under
`apps/dashboard/playwright.config.ts` (same BFF stub and sign-in as the critical
flow) and runs axe-core in Chromium against:

- routes: `/signin`, `/device` (signed out), `/services`, `/releases`,
  `/approvals`;
- dialogs: the command palette opened with ⌘K / Ctrl+K, the phone navigation
  drawer at 390×844, and the approval decision sheet (via the extra pending
  approval routes in `src/fixtures/approval.ts`).

Rules are run by tag (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`)
and the assertion is **zero serious or critical violations** (`expectNoSeriousViolations`);
there is no accepted serious/critical baseline. If a real debt is ever recorded
it must be an explicit per-rule allowlist in the spec with a written reason and
may only shrink, matching §1's ratchet — never a blanket disable.

Run the suite through the existing e2e command (the a11y spec is picked up
automatically) or filter to it:

```sh
cd packages/e2e-dashboard && bun run test:e2e
cd packages/e2e-dashboard && bun run test:e2e a11y
```

The helper (`src/fixtures/axe.ts`) injects `axe-core` from the copy already in
the lockfile: `axe-core@4.14.1` is a transitive dependency of
`eslint-plugin-jsx-a11y`, so Bun's isolated linker keeps it under
`node_modules/.bun/axe-core@4.14.1/node_modules/axe-core/axe.min.js` and workspace
`import 'axe-core'` fails. The helper tries `createRequire(...).resolve('axe-core/axe.min.js')`
first and falls back to scanning `node_modules/.bun/axe-core@*/`; if neither
exists it throws with the dependency instruction. Adding
`"axe-core": "4.14.1"` to `packages/e2e-dashboard/package.json` `devDependencies`
(no `@axe-core/playwright` package is installed) makes resolution direct and
future-proofs the helper. The spec is part of the opt-in `dashboard-e2e` job,
which already runs `bun --cwd packages/e2e-dashboard run test:e2e` after
building the dashboard; no new root script, vitest include or `ci.yml` step is
needed.

What axe proves in a real browser: accessible names/roles/labels on the
rendered DOM (including portals), native form-control labelling, button/link
names, heading structure where rendered, ARIA attribute validity, duplicate ids,
positive tabindex, autofocus, and automated colour-contrast checks on the
scanned theme/state. What it does **not** prove: keyboard order and focus
traps/return, that Cancel actually receives initial focus, which element a
screen reader announces in a live region, reduced-motion behaviour, touch
target size, true colour contrast outside axe's computed checks, a focus ring
being visible, or content behind a dialog's inert layer. Those remain the
manual review and component-test obligations in §2–§10. The spec runs only in
the opt-in browser suite (not in `checks`), so a route change still needs the
source audit and manual pass; the approval stub and axe run require a built or
dev dashboard and were not run in the source-only gate.
