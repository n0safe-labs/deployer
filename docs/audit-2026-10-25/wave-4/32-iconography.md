# 32 — Iconography and status marks

Settled upstream: `wave-3/REWORK.md` §1.1 (tokens, `currentColor`, a state is never a hue you
must remember), `wave-3/01-visual-identity.md` §Iconography (Lucide only, 12/14/16, stroke 1.5)
and `wave-3/09-accessibility.md`. This slice does not reopen those; it measures the tree
against them.

## 1. Scope & method

Counted from `apps/web/src` + `packages/ui/src` (excluding `.next`, `apps/doc`, vendored
`node_modules`): every `lucide-react` import site, every icon element, every mark bearing
state. Counts are from two AST-lite scans (regex over `<Glyph … />` bodies cross-referenced
with each file's lucide import list) plus `rg` for the mark families.

| Measured | Count |
|---|---|
| `.tsx` files importing `lucide-react` | 248 |
| icon elements / distinct glyphs | 748 / 147 |
| `aria-hidden` / `aria-label` / neither | 113 / 3 / **632 (85%)** |
| explicit size values in use | 10, 12, 14, 16, 20, 24, 28, 32 px |
| no size class (render at lucide's 24 px default) | 25 |
| glyphs rendered at more than one size | **73 of 147** |
| `Button` / with an icon · `TabsTrigger` / with an icon | 510 / 235 · 26 / 2 |
| rail groups / rows / distinct glyphs | 6 / 22 / 17 |

## 2. Current state, element by element

### 2.1 Three owners of icon size

| Size px | Count | Who set it | Typical place |
|---|---|---|---|
| 10 | 6 | caller `size-2.5` | graph chips, step pickers |
| 12 | 92 | caller `size-3`, `Badge`'s `[&>svg]:size-3!` | status badges, chips |
| 14 | 199 | caller `size-3.5`, `Button` default/`icon-sm` | buttons, StatStrip |
| 16 | 382 | caller `size-4`, `Button lg`/`icon` | most buttons, rail |
| 20 | 30 | caller `size-5` | auth/invite/device hero marks |
| 24 | 3 + 25 unstyled | caller `size-6`; lucide default | PageStates, unstyled menus |
| 28 | 3 | caller `size-7` | 404, route error, no-access |
| 32 | 8 | caller `size-8` | setup/GitHub callback spinners |

Inside `Button` alone: 16 px ×148, 14 px ×105, 12 px ×20, unstyled ×11. `button.tsx:26-34`
already assigns a size per variant via `[&_svg:not([class*='size-'])]`, `badge.tsx:8` forces
`[&>svg]:size-3!`, and 600-odd call sites add their own class on top: three owners, eight steps.

### 2.2 Rail

`navigation.ts:135-284` defines 6 groups and 22 admin-visible rows (30 `title:` entries with
the 8 Integrations sub-items) drawn from 17 glyphs; 8 glyphs fill 19 of the 28 slots.

| Glyph | Meanings in the rail |
|---|---|
| `Network` | Nodes · Network group · Network row · DNS — 4 |
| `Activity` | Observability group · Analytics · Events — 3 |
| `Rocket` | Workloads group · Deployments · (also brand, §2.5) |
| `LayoutDashboard` | Platform group · Command center |
| `ScrollText` | Logs · Audit log |
| `Users` | Users & access · Roles |
| `Boxes` | Node engine group · Docker |
| `Settings` | Settings group · Settings |

Group glyphs render at `size-3.5` with `aria-hidden` (`DashboardSidebar.tsx:276`), row glyphs
inherit `SidebarMenuButton`'s size, the brand at `size-4` (`:193`). Wave-3 settled 14 rows;
this slice only records that 14 rows need 14 unambiguous glyphs.

### 2.3 Status marks and dot families

| Family | Where | Size | Encodes | Word present? |
|---|---|---|---|---|
| `StatusBadge` (dot+icon+word) | 46 call sites | dot 8, icon 12 | 40 status strings → 6 glyphs, 5 tones (`status.tsx:239`) | yes |
| `StatusDot` alone | 10 call sites | 8 | tone only (`status.tsx:193`) | 6 of 10 |
| `EnvironmentBadge` dot | 13 | 6 | production=danger red, staging=pending, preview=primary, development=busy (`env-badge.tsx:24,32`) | yes |
| `Freshness` dot | 9 | 6 | fresh/stale/idle (`freshness.tsx:58-62`) | yes |
| Mesh evidence dot | `MeshPulse.tsx:304` | 8 (+10 ring) | live/stale/dead via `text-*` | no |
| Graph node dot | `ServiceDependencyGraphPanel.tsx:223` | 8 | service status | no |
| Env legend dot | `:409` via `graph-env.ts:19-24` | 8 | hex/hsl per env | yes |

Override of an existing family, same glyph, new meaning: attention queue severity
(`attention-queue.tsx:93-99` — danger = blocking, pending = waiting, no word), SSE liveness
(`service-events-tab.tsx:279`), mesh link path (`network-copy.tsx` maps "relayed" onto
`status="pending"`, a deployment word).

### 2.4 Icon inventory

| Icon | Meaning | Size | Label / aria | Colour-only | Dup | Verdict |
|---|---|---|---|---|---|---|
| `Rocket` | brand · Workloads group · Deployments · "busy" status | 16 / 14 / 12 / 20 / 24 | hidden in rail; spins in badge | no | 4 meanings | keep for Deployments only |
| `Home` | brand in `MainNavigation.tsx:47` · "Home" link at `:60` | 16 | link text | no | 2 | delete as brand |
| `CircleCheck` | live/online/active/healthy | 12 | word in badge | no | yes — see D4 | one glyph, one question |
| `CircleX` / `TriangleAlert` / `Pause` / `CircleHelp` | failed / warning / idle / unknown | 12 | word | no | no | keep |
| `Loader2` | pending/in-flight | 12/14/16/32 (50 uses) | none needed | no | 4 sizes | one size (16) + `Spinner` |
| `ChevronRight` / `ChevronDown` / `ChevronLeft` / `ChevronsUpDown` / `ChevronUp` | disclose / sort | 12–16 | sidebar has `sr-only` text (`:77`); sort header has none | no | 2 families | keep, add spoken state |
| `ArrowUp` / `ArrowDown` | sort ascending/descending | 16 | **none**, no `aria-sort` (`column-header.tsx:59-63`) | no | state is glyph-only | D13 |
| `MoreHorizontal` | row menu | 24 unstyled | `aria-label` on trigger | no | no | ramp to 16 |
| `Play` / `Square` / `RotateCcw` / `Trash2` | row actions | 24 unstyled (`container-row-actions.tsx:95-120`) | text beside | no | no | ramp to 16 |
| `Plus` / `RefreshCw` / `Check` / `Copy` / `Download` | action | 12/14/16 | text beside 90% | no | 3 sizes each | 16 only |
| `Globe` / `Network` (tabs) | DNS records / tunnels | 16 | text beside | no | 2 of 26 tabs | delete |
| `Compass` / `ShieldX` / `Siren` / `AlertCircle` | empty/error hero | 20/24/28/32 | `aria-hidden` | no | 4 sizes | one 20 step |
| `Leader` ring | node is a manager | 10 | none (`MeshPulse.tsx:112`) | gold = role | no | keep, add word |
| Hand-drawn `CircleAlert` | global error | 28, stroke 2 | none (`global-error.tsx:99-112`) | no | 2nd icon set | replace/copy lucide geometry |
| Chart series swatch | dataset identity | 8 | legend name | **yes** (`--chart-1..5`) | chart palette | slice 23 owns |
| Favicon | brand | 16 | n/a | no | only true brand asset | keep |

### 2.5 Brand, marks and decoration

Two marks, zero logos: `Rocket` in a primary square (`DashboardSidebar.tsx:192-193`) and
`HomeIcon` in a primary square (`MainNavigation.tsx:45-48`). Both sit inside a labelled link,
so the mark needs no `aria-label` — but the product has no mark of its own, and one of the two
is a status glyph (`Rocket` = "deploying"). `not-found.tsx:10-11` adds `Compass` at 28 px as
the third, unlabelled brand-adjacent mark.

632 of 748 icons carry neither `aria-hidden` nor a name. Consequence is bounded — a bare
`<svg>` rarely gets announced — but it is undeclared rather than verified, and the 25 unnamed
icons in menus sit at 24 px, larger than their 13 px label. `StatusBadge` states one fact
three ways (dot + glyph + word); dot and glyph are pure redundancy there.

## 3. Target specification

1. **One set.** lucide at 1.5 stroke, `currentColor`, no hand-drawn glyph anywhere except the
   favicon. `global-error.tsx` inlines lucide's own `circle-alert` path data at stroke 1.5.
2. **One ramp: 16 and 20.** 16 in flow (controls, rail rows, table cells), 20 standalone/hero/
   empty-state; 12 only inside `Badge`, where the glyph is redundant with the adjacent word.
   This narrows `01`'s 12/14/16: 2 px is not a hierarchy, and 199 icons at 14 beside 382 at 16
   in the same control type is drift. Stroke 1.5 at 16, 1.75 at 20.
3. **Size is owned once.** Callers never pass a size to a glyph; `Button`, `Badge`, `Rail`,
   `Status`, `EmptyState` set it. Delete `badge.tsx:8`'s `[&>svg]:size-3!` (in
   `wave-3/DELETE.md`) and apply the same rule to `button.tsx`: variant decides, callsite does not.
4. **Semantic glyphs only for status.** Six glyphs, one per tone, owned by `Status`
   (wave-3 primitive 5). No glyph is reused for navigation, brand or decoration. Concretely:
   `CircleCheck` never means "this node exists", only "this question's answer is good";
   `Rocket` returns to Deployments, the brand gets its own mark.
5. **A state is never only a glyph or only a hue.** Every mark that reports state carries its
   word within the same reading unit: `StatusBadge` keeps the word, `StatusDot`-alone is
   banned outside a row that already spells the state, sort state is `aria-sort` plus text,
   severity is a word in the queue row.
6. **Non-status marks change shape, not just hue.** Environment, freshness and mesh use a
   ring/half-fill/square so that "red" is never asked to mean both Production and Failed.
   One dot vocabulary per meaning family; a page may not redefine a family locally.
7. **Decorative icons are `aria-hidden`.** 100% of icons that sit beside a word, or inside a
   labelled control, declare it. Only three icons may be named: the ones that are the sole
   content of a control.
8. **One brand lockup.** A mark component plus wordmark, used by the rail header, sign-in and
   404; the mark is the only place a glyph is allowed to be decorative *and* first.
9. **Anatomy.** Rail row: `[16 glyph] label [chevron]`. Status cell: `[8 dot] [12 glyph] word`
   or plain `word` — never `[dot]` alone. Empty state: `[20 glyph in a 40 circle] title →
   sentence → one action`.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | Two icon sets | `global-error.tsx:99-112` (28 px, stroke 2, hand-drawn) vs lucide's 1.5 | The crash screen's icon is visibly heavier than every other icon |
| D2 | Eight icon sizes | §2.1; 73/147 glyphs multi-size; `Rocket` at 5 | Buttons in one toolbar differ; a 24 px `Trash2` next to a 16 px `Plus` |
| D3 | 632 icons undeclared | scan §1 | AT receives unnamed graphics; the 3 named ones prove the intent exists |
| D4 | One glyph, two questions | `nodes-table.tsx:148,151` — `PresenceBadge` "Online" and `EngineBadge` "Active" both render `CircleCheck` in adjacent columns | The glyph stops meaning anything; readers stop looking at it |
| D5 | Status by colour only | `attention-queue.tsx:93-99`; `HeaderLiveStatus.tsx:80-81` (`sr-only sm:not-sr-only` hides the word under 640 px); `MeshPulse.tsx:304`; `ServiceDependencyGraphPanel.tsx:223`; `service-events-tab.tsx:279` | Blocking vs waiting is indistinguishable in greyscale and on a phone |
| D6 | Same hue, three meanings | `env-badge.tsx:24,32` production=danger; `status.tsx` failed=danger; `graph-env.ts:20` production=green | A red dot means *Production* in one chip and *Failed* in the next |
| D7 | No brand mark | `DashboardSidebar.tsx:192-193` (status `Rocket`), `MainNavigation.tsx:47` (a Home glyph), `not-found.tsx:11` (Compass) | The product is identified by three different glyphs, one of which means "deploying" |
| D8 | Icon-only control with `title` only | `docker-modal-quick-actions.tsx:25-33,41-49` | Name depends on a tooltip; keyboard/AT users get an unnamed button |
| D9 | A spinner that is a rocket | `status.tsx:9,101,268-271` — `Rocket` + `animate-spin` for the busy tone | "Building" reads as a rotating rocket; with reduced motion it is a static rocket |
| D10 | Rail glyph collision | §2.2 — `Network` for 4 destinations | Two rail rows are visually identical; the word is the only difference |
| D11 | Tab icons in 2 of 26 tabs | `cloudflare-account-view.tsx:104-110` | One tab set looks like a different component than the other 24 |
| D12 | Empty/error marks at 20/24/28/32 | `EmptyState.tsx:50-51` (16-in-36), `PageStates.tsx:75` (24), `not-found.tsx:11` (28), `github/callback/page.tsx:112` (32) | Error screens read as belonging to four products |
| D13 | Sort state is glyph-only | `column-header.tsx:55,59-63` — no `aria-sort`, focus ring removed | A screen reader cannot tell the table is sorted; a sighted keyboard user loses the cursor |
| D14 | Row actions at 24 px unstyled | `container-row-actions.tsx:85-120` | Menu glyphs are 1.7× the label beside them |
| D15 | Caller/`Button`/`Badge` all size icons | `button.tsx:26-34`, `badge.tsx:8`, §2.1 | Any size codemod is silently overruled by the primitive |

## 5. New features & actions

Not in `wave-3/FEATURES.md` (which proposes `Status` and the identity lint):

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | `Icon` registry — semantic name → glyph + default ramp step + label policy; rail, tabs, status, empty states import by name | `packages/ui/src/lib/icons.ts` | none | S |
| 2 | Glyph-uniqueness gate — CI fails when one glyph serves two meanings, or when a rail/tab set repeats a glyph | `tooling/eslint` + a table test over `navigation.ts` | none | S |
| 3 | Mark registry — `Mark` primitive for non-status dots with a shape variant (filled / ring / square), replacing the 7 ad-hoc dot families | `packages/ui` + `graph-env.ts`, `freshness.tsx`, `env-badge.tsx` | `data-mark` attribute | S |
| 4 | Accessible-name gate — any control whose only child is an icon must have an `aria-label`; `title` does not count | lint rule over JSX | none | S |
| 5 | Brand lockup — one mark + wordmark component, replacing the three ad-hoc marks | shell, auth, 404 | logo asset | S |

## 6. Acceptance criteria + cross-slice notes

- `rg -o 'size-(2\.5|3|3\.5|5|6|7|8)' apps/web/src --glob '*.tsx'` returns 0 matches on icon
  elements outside `Badge`; icon sizes are only 16 and 20 (12 inside `Badge`).
- `rg 'strokeWidth="2"' apps/web/src` returns 0; `global-error.tsx` ships lucide's own path
  data at 1.5.
- Every icon element that is not the sole content of a control has `aria-hidden`; the count
  of icons with neither name nor `aria-hidden` is 0 (from 632).
- Each of the 14 rail rows has its own glyph; no glyph appears twice in `navigation.ts`.
- No state mark is colour-only: blocking/waiting, live/not-live, mesh path and node presence
  each render a word within the row.
- Sorting exposes `aria-sort`; the sorted column's direction is in the accessible name.
- A screenshot of `/dashboard/nodes` shows `Presence` and `Engine` as distinguishable glyphs.

Cross-slice: **01** owns the stroke/`currentColor` ruling and the 12 px type floor — this
slice narrows its three-step icon ramp to 16/20, `Badge` excepted. **31** owns the words for
the 40 status strings; this slice owns the glyph per tone, so the same six must appear in
both. **09** owns `aria-sort`, the focus ring and the 24 px floor; D13 is its defect, listed
here because it is an icon. **25** owns empty-state copy — only the glyph and size are fixed
here. **23** owns the chart palette; the legend swatch is recorded here as the last
colour-only series key.
