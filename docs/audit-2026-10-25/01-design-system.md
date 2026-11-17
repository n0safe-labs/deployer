# 01 — Design system & visual language

Scope: `@n0safe-labs/ui` (resolves to `vendor/packages/ui`) — `src/styles/globals.css`, the
shadcn primitives the app actually imports, `apps/web/src/app/layout.tsx`, and the shared
dashboard primitives. Representative scan of all 470 route files for token violations.

`apps/web` has no token override of its own: `layout.tsx:2` imports the package sheet and that
is the only global CSS entry (the sole other import is xyflow's own base sheet at
`ServiceDependencyGraphPanel.tsx:16`). So every defect below is either a token defect or a
call-site defect, never a build-layer one.

## Scorecard

| Dimension | Score | One line |
|---|---|---|
| Hierarchy | 4 | `PageHeader` + `StatStrip` + section-first panels are a real hierarchy; section headings set at body size blur it. |
| Consistency | 2 | The token layer is excellent and mostly unused: 50 sub-12px sites, a second status table, three environment palettes, two card languages. |
| Density | 4 | 4px/8px rhythm throughout, 40px rows, inline figures instead of KPI cards. Dense without being cramped. |
| States | 3 | `PageStates`/`Skeletons`/`EmptyState` cover loading, error and empty (22 `PageSkeleton`, 61 `EmptyState` call sites); the compact fallback is a spinner that dies under reduced motion. |
| Access | 3 | "Never colour alone" is enforced in `StatusBadge`; `StatStrip` figures land at ~1.6:1 in dark, the reconnect banner is invisible in light, and 20 spinners stop under reduced motion. |
| Copy | 4 | Labels are plain and the shared primitives avoid filler; `EnvironmentBadge` invents "Production" for a missing environment. |

## What already works

- **One token file, no app-level token overrides.** `@n0safe-labs/ui/styles/globals.css` is the
  only global sheet; the palette is 295° oklch lavender with a warm amber/green/blue status
  family, not a stock shadcn grey. The console has a recognisable hue.
- **The `--status-*` layer is genuinely semantic**, and `Badge` variants read it rather than a
  palette step (`vendor/packages/ui/src/components/shadcn/badge.tsx:21-36`).
- **`StatusBadge` never encodes state by colour alone** — dot + icon + label
  (`apps/web/src/components/dashboard/status.tsx:289-304`), and the reduced-motion policy is
  written down (`globals.css:441-463`).
- **`StatStrip` is the right answer to the banned KPI grid** and it is actually adopted: 96
  `<StatStrip>` / 75 `<StatStripItem>` call sites, so most pages get a one-row figure strip
  instead of four cards.
- **`PageFrame` reuses the real `PageHeader`** instead of drawing header bones
  (`PageHeader.tsx:106-110`), which is why PPR pages do not double-render their title.
- **The command center's hairline `Panel` + signal rail is distinctive and fully tokenised**
  (`app/dashboard/_components/platform-status.tsx:21-44`), not a generic dashboard template.

## Findings

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| F1 | **S1** | Colour semantics / data legibility | `apps/web/src/components/dashboard/StatStrip.tsx:112-119`; `status.tsx:43-49`; 18 `tone=` call sites (e.g. `app/dashboard/services/services-view.tsx:212`, `app/dashboard/deployments/deployments-view.tsx:299-309`) | `StatStripItem` applies `statusToneClasses[tone]` to the **value text**. Those classes are `bg-status-live\|pending\|danger\|busy\|idle` — a solid fill. The span sets no text colour, so it inherits `text-foreground`. | The figure is painted white-on-green in dark (~1.6:1 measured from the literal tokens) and near-black-on-green in light (~3:1). The number is the least readable thing in a component whose only job is the number, on every page that passes `tone` (services, deployments, cluster, mesh, projects, images). | Add a `statusTextClasses` map (`text-status-*`) beside the existing one and use it here; leave `bg-` to the dot. One line + one map. | S |
| F2 | **S2** | Colour semantics | `status.tsx:55-108` vs `status.tsx:156-201` | Two independent status→tone tables. `statusToneFrom()` (used by `StatusDot`, `StatStripItem`) and `STATUS_META` (used by `StatusBadge`) disagree: `exited` is **danger** in one (`:98`) and **neutral** in the other (`:198`); `queued`, `starting`, `restarting` are **busy/blue** in one (`:74-81`) and **warning/amber** in the other (`:174-177`). | A row can show an amber badge next to a blue dot for `queued`, and a red dot next to a grey "Exited" badge for a dead deployment. Same status, two verdicts, side by side. | Delete `statusToneFrom` and derive the tone from `STATUS_META` (add a `tone` field to `StatusMeta`), or generate `STATUS_META` from the tone map. One table, one truth. | S |
| F3 | **S2** | Dark-mode parity | `apps/web/src/components/dashboard/freshness.tsx:128-150` | `StreamReconnectBanner` is styled for dark only: `border-amber-500/40 bg-amber-500/10 text-amber-100`, with `text-amber-200/80` and `text-amber-200/70` for the detail lines. No `dark:` variant. | In the light theme the banner is pale text on a pale amber tint — effectively invisible. It is the only warning that a live stream dropped and the screen is showing stale lines, on projects, services, deployments and the events tab. | Use the existing `border-warning-border bg-warning-bg text-warning` triple (light and dark already calibrated), and `text-muted-foreground` for the "last line" detail. | S |
| F4 | **S2** | Colour semantics / copy | `apps/web/src/components/dashboard/env-badge.tsx:23-37,57` vs `app/dashboard/projects/[projectId]/services/[serviceId]/configuration/environment/environment-view.tsx:70-75` | Two environment colour maps that contradict each other. `env-badge`: prod=danger, staging=pending, **preview=primary(violet)**, dev=busy(blue). `ENV_META`: prod=red-500, staging=amber-500, **preview=sky-500**, dev=emerald-500. Also `environmentLabel('')` returns `'Production'`. | "Preview" is violet in tables and sky in the environment editor; "development" is blue in one and green in the other. An operator who learns the colours from one page is wrong on the next. Preview also borrows `--primary`, so an environment chip looks like an interactive accent. And a service with no environment is labelled **Production** — the single most dangerous mislabel in the app. | Export one `ENV_META` from `env-badge.tsx` (tone + label) and delete the local map; give `preview` its own token (or `text-mesh`) instead of `--primary`; return `'Unknown'` for empty input. | S |
| F5 | **S2** | Type scale | `vendor/packages/ui/src/styles/globals.css:286-296,408-436`; `card.tsx:15`; `button.tsx:9`; `input.tsx:11`; `badge.tsx:8`; `table.tsx:30,90` | A six-step type scale (`text-page-title/body/small/label/mono`) is declared with utilities and has **zero consumers** in `apps/web` (`rg 'text-page-title\|text-body\|…'` → 0). In practice the base size is 12px in `Card`, 13px in `Button`/`Tabs`/`Table`/`Badge`, 14px in `Input` and `PageHeader` description. | Text size changes when a line moves from a card body into a table cell or next to a form field, with no rule behind it. The documented scale can't be applied without touching a hundred call sites, so it never will be. | Bind the scale into `@theme` (`--text-body: …` already exists) and set the component bases from it: `Card` → `text-body`, `Table` → `text-body`, `Button`/`Badge` → `text-small`/`text-label`. Migrate opportunistically, not in one sweep. | M |
| F6 | **S3** | Typography identity | `app/layout.tsx:30-35` + `globals.css:165,239`; `page.tsx:27`; `panel.tsx:45` vs `PageHeader.tsx:49` | The body face is declared twice on the same custom property: next/font binds Geist to `--font-sans` while `.dark`/`:root` set `--font-sans: Inter, system-ui`. Which one renders depends on stylesheet order, not on the design system. Separately, `font-display` (Space Grotesk) is used in exactly 5 files — all section headings (`_components/panel.tsx:45`, `platform-status.tsx:198`, `MeshPulse.tsx:79`) — and **never on a page title**, which is `text-2xl font-semibold tracking-tight` (`PageHeader.tsx:49`). | Either every screen quietly renders Inter (contradicting the "Geist body / Space Grotesk display" identity in the layout comment), or pages look right and the token file is lying. And the display face appears on a command-center panel heading but not on the page above it, so the most characteristic type in the system is invisible on 60+ pages. | [runtime] Confirm computed `font-family` on `<html>`. Then remove the Inter literals and give next/font distinct names (`--font-geist-sans`/`--font-geist-display`) referenced from `@theme inline`, so the token can't be shadowed. Apply `font-display` to `PageHeader` h1. | S |
| F7 | **S3** | Type scale floor | 49 `text-[10px]`/`text-[11px]` sites + 1 `text-[8px]`, e.g. `app/dashboard/projects/_components/ServiceDependencyGraphPanel.tsx:140-235` (10 in one file), `app/dashboard/projects/[projectId]/deployments/deployments-view.tsx:491-789`, `app/dashboard/network/domains/_components/domains-table.tsx:93-135`, `app/dashboard/settings/node/_components/field.tsx:18`, `app/dashboard/docker/_components/docker-scan-stack-panel.tsx:507` (`text-[8px]`) | `text-[10px]`/`text-[11px]`/`text-[8px]` are used 50 times, including four metadata columns of tables. `globals.css:287` and `styles/README.md` say "nothing in the app should render below 12px". | The stated floor is not a floor: labels, units, timestamps and table sub-cells are set at 10px, and the scan-panel tag at 8px. On a 1440p laptop this is barely legible, and it makes the type scale claim untrustworthy. | Replace with `text-label` (12px); where the content genuinely needs a tighter cell, tighten padding, not type. Add a lint rule (see Systemic). | S |
| F8 | **S3** | Surface / elevation | `vendor/packages/ui/src/components/shadcn/card.tsx:15` vs `apps/web/src/app/dashboard/_components/panel.tsx:20-22`; `globals.css:187,259` | Two surface languages coexist: `Card` = `bg-card ring-1 ring-foreground/10 rounded-lg` (opaque, no border, 12px text); `Panel` = `border-border/70 bg-card/40 rounded-xl border` (translucent, border, no ring). Call sites add 6 more surface alphas (`bg-card/30\|40\|50\|60\|85`, `bg-background/30\|40\|70`) and `backdrop-blur-xl` 26 times. The shadow ramp is also non-monotonic: `--shadow-2xl` is a 1px shadow, smaller than `--shadow-sm` (`globals.css:187,259`). | Moving between the command center and any table page changes the card edge, fill and radius, so the app reads as two products. `shadow-2xl` on a dialog produces less elevation than `shadow-md`. | Pick one: `Card` as the only surface (`border border-border/70 bg-card/40 rounded-xl`) and delete `Panel`; or the reverse. Define three alphas max (`/40` surface, `/60` inset, solid card) and delete the rest. Fix `--shadow-2xl`. | M |
| F9 | **S3** | Radius | `rounded` 162, `rounded-lg` 144, `rounded-md` 131, `rounded-xl` 59, `rounded-sm` 23, `rounded-2xl` 7 across `apps/web/src` | `--radius: 0.75rem` produces four usable steps, and all four are in daily use with no meaning attached: `Card` = lg, `Panel` = xl, `Button`/`Input` = md, ad-hoc boxes = bare `rounded` or `sm`. | Identical boxes on adjacent pages get different corners; nothing tells a reviewer which is correct. | Write the rule (surface = xl, control = md, chip = full, inset = sm) into `styles/README.md` and normalise the top 30 call sites. | M |
| F10 | **S3** | Token violations | `impersonation-banner.tsx:61,63`; `projects/_components/workload/RedeployNeededBadge.tsx:18`; `services/[serviceId]/_components/service-detail-layout-inner.tsx:339,417`; `service-overview-view.tsx:497`; `docker-scan-stack-panel.tsx:153-167`; `database-test-card.tsx:102-118`; `docker-image-pull-progress-panel.tsx:80-120` | The `--warning/-bg/-border` and `--success/--danger` role triples exist (`globals.css:265-297`) with a **0-use** count in `apps/web`, while the warning triple is hand-rolled 7 times (`border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400`) and status is re-derived in raw palette across 15+ files (12 occurrences of `text-emerald-500`, 10 of `text-amber-300`, 8 of `text-amber-600`, 6 of `text-red-400`, …). | The one banner mounted on every dashboard page (impersonation) is off-token, so it does not follow the theme and does not match `StatusBadge`. "Healthy" is three different greens depending on the file, which is exactly the drift the status layer was built to stop. | Replace the repeated string with `border-warning-border bg-warning-bg text-warning`; route `docker-image-pull-progress-panel`'s layer tones and `database-test-card`'s connected/failed text through `statusToneClasses`/`text-status-*`. | S |
| F11 | **S3** | Motion | `globals.css:460-462` says spinners keep rotating under reduced motion; 20 call sites do the opposite, e.g. `dashboard/PageStates.tsx:49`, `status.tsx:300`, `analytics-view.tsx:173`, `deployments-view.tsx:243`, `domains-table.tsx:204` | `animate-spin motion-reduce:animate-none` removes the only signal that work is in progress for reduced-motion users. 13 more use `transition-all` (animated width/layout) where `transition-colors` was meant. | For a user with reduced motion, a refreshing table and a frozen table look identical — the exact failure the policy comment says it avoids. | Drop `motion-reduce:animate-none` from spinners (the global rule already slows them to 2s); keep it only on decorative pulse/ping. | S |
| F12 | **S3** | Dark-mode parity | `components/atomics/organisms/logs/logs-viewer.tsx:223,270`; `docker/logs/_components/logs-viewer.tsx:42`; `.../deployments/_components/deployment-logs-viewer.tsx:251,278`; `.../logs/_components/service-output-tab.tsx:424`; `terminal-viewer.tsx:426` | Log/terminal surfaces hardcode `bg-[#070b14]` (and `#050910`), with fixed `text-slate-200`/`text-green-300`/`border-slate-700`. No `--terminal-*` token exists. `docker-scan-stack-panel.tsx:91,498` adds a **second, independent** light/dark toggle for one log pane. | In light mode the console shows near-black slabs with no tokenised border or text colour; the app's theme control does not reach them. The scan panel offers a private theme switch that contradicts the header switch. | Add `--terminal-bg`/`--terminal-fg`/`--terminal-border` in both themes, consume them, and delete the per-pane `logDarkMode` toggle. | M |
| F13 | **S4** | Icons | `size-4` 322, `size-3.5` 173, `size-3` 99, plus 296 legacy `h-4 w-4` etc.; `badge.tsx:8` forces `[&>svg]:size-3!`; only 7 `strokeWidth` overrides | Three inline icon sizes with no rule for which means what, and a second sizing idiom (`h-/w-`) in a third of the app. Badge children are forcibly 12px, so an icon passed in at `size-4` silently shrinks. | Icons bounce between 12/14/16px in the same toolbar, and the same icon is a different size in a badge than in a button. | Document 12px = chip/inline, 14px = control, 16px = standalone; replace `h-/w-` with `size-`; delete the `!` override on badge svg. | M |
| F14 | **S4** | Dead design layer | `apps/web/src/assets/css/tailwind.css` (95 lines), `assets/css/tw-animate.css` (625 lines) — never imported (`rg 'assets/css'` finds only `xyflow.css`); `status.tsx:308-372` `StatusMetric` has 0 call sites; `components/ui/button.tsx` (1 import), `components/ui/spinner.tsx` (1) duplicate `@n0safe-labs/ui` primitives | 720 lines of a stale Tailwind/animate fork sit in the app, next to one-off forks of `Button` and `Spinner` that already differ from the package versions (`rounded-lg`/`text-sm`/`ring-3` vs `rounded-md`/`text-[0.8125rem]`/`ring-2`). | Anyone editing "the button" will edit the wrong file; the dead CSS invites someone to re-import it and shadow the patched `tw-animate-css`. | Delete both CSS files and the two local primitives; keep `StatusMetric` only if a page adopts it, otherwise drop it. | S |
| F15 | **S4** | Decorative colour | `apps/web/src/app/(app)/page.tsx:90-114` | The public landing page's five feature cards use five arbitrary hues (`text-emerald-500`, `text-blue-500`, `text-violet-500`, `text-amber-500`, `text-rose-500`). The hues encode nothing and three of them are outside the token set. | The first screen a new operator sees is a rainbow icon grid that matches no other surface in the product, then the app behind it is monochrome lavender. | Use `text-muted-foreground` for all five icons (the title carries the content), or one accent for the set. | S |

## Systemic issues

**1. Tokens are written as prose, not wired into the theme.** The package declares a type
scale, table heights, semantic role triples and a control border, and only the `--status-*`
family is actually consumed. `--text-*` (0 app uses), `--success-bg`/`--warning-bg`/… (0 uses),
`--table-row-height`/`--table-head-height` (0 refs; `table.tsx:90,103` hardcodes `h-9`/`h-10`),
`--control-border` (UI package only). The fix is one change in `globals.css`: expose each as a
Tailwind theme key (`--text-body`, `--spacing-row`, `--color-success-*` are already there for
some) or delete it. Tokens nobody can type are documentation, and documentation loses to
`text-[10px]` every time.

**2. The design system is tested on tokens, not on usage.** `__tests__/styles/contrast.test.ts`
proves the palette passes 4.5:1; nothing checks what call sites do with it. That is why
`StatStrip` can paint a 1.6:1 figure while every token test stays green. One lint rule in
`tooling/eslint` banning `(text|bg|border|ring)-(red|amber|emerald|sky|…)-\d{2,3}` and
`text-\[\d+px\]` inside `apps/web/src` (allow-list: log viewers) makes F7, F10 and F15
non-recurring. This is the one shared fix that beats ten local ones.

**3. Colour semantics have four owners, not one.** `status.tsx` (two tables), `env-badge.tsx`
(env tones), `environment-view.tsx` (`ENV_META`), and ad-hoc per-feature maps
(`docker-image-pull-progress-panel.tsx:79-95` layer states, `StepDomains.tsx:44-46` providers,
`platform-status.tsx:21-44` verdicts — that last one is the correct pattern). One exported
`semantic-colour.ts` with `status`, `environment`, `severity`, `provider` maps would collapse
F2/F4/F10 to a single import each.

**4. The surface and radius vocabulary was never decided.** `Card` and `Panel` are both "the
box", `--radius` yields four steps that all get used, `backdrop-blur-xl` appears 26 times with
no rule about when glass is appropriate. This is not fixable call-site by call-site: it needs
one decision (opaque card vs translucent panel) written into `styles/README.md`, then a
codemod-style pass (F8, F9).

## Quick wins

1. `StatStrip.tsx:112-119` — `statusToneClasses[tone]` → a new `statusTextClasses[tone]`. The
   highest-severity defect in this slice, one line.
2. `freshness.tsx:128-150` — swap the six `amber-*` classes for `border-warning-border
   bg-warning-bg text-warning` (detail lines `text-muted-foreground`). Restores the banner in
   light mode.
3. `environment-view.tsx:70-75` — delete `ENV_META`, import the one from `env-badge.tsx`; make
   `environmentLabel('')` return `'Unknown'`.
4. `status.tsx` — add `tone` to `StatusMeta` and delete `statusToneFrom`. Removes the
   amber-badge/blue-dot contradiction everywhere at once.
5. `git rm apps/web/src/assets/css/{tailwind,tw-animate}.css apps/web/src/components/ui/{button,spinner}.tsx`
   plus the unused `StatusMetric` — 720 dead CSS lines and two drifting forks.

## Open questions

- Is dark mode the primary theme (the dark palette is tuned harder: 0.068 background, own
  shadow ramp)? If so, light-mode parity issues (F3, F12) should be triaged below dark-only
  bugs, and the light theme could be documented as second-class.
- Should log/terminal panes follow the app theme at all, or is "terminal is always dark" the
  intended identity? If the latter, F12 becomes "add the missing tokens" not "make it light",
  and the per-pane `logDarkMode` switch is still redundant.
- The 12px floor is documented but the product's own scan panel uses 8px tags and four tables
  use 10px metadata. Is the floor a rule or a preference? If a rule, F7 is a defect; if not,
  the comment in `globals.css:287` should go.
- Should environment category and status share the same hues at all? `production` currently
  uses `status-danger`, so "Production" and "Failed" are the same red. That is defensible
  (hot lane) but it means an environment chip and a failure badge are distinguishable only by
  shape.
