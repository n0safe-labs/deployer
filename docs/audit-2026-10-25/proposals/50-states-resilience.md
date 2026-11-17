# 50 — States & resilience redesign

## Verdict

The console has no state system, only seven state *components* with no owner, so
every route picks one. Hence two loading vocabularies (`PageFrame`,
`components/dashboard/PageHeader.tsx:82-118` vs `PageSkeleton`, `Skeletons.tsx:24-70`),
three 404s (`app/not-found.tsx:13-19`, `components/error/NoAccess.tsx:31-37`,
`app/dashboard/nodes/[nodeId]/node-detail-view.tsx:148-159`), four error surfaces
with four copy decks (S-07, systemic 4) and an optional frame (`fallback?`,
`lib/server/loader.tsx:80`, `:218`).

The unit of design is not the page. It is the **read**. A page is a composition of
reads, and every read resolves to exactly one of four conditions: pending, ready,
empty, failed. The state system's job is to say, once, which component each
condition maps to, who renders it, and what it announces. A page that gets this
right never blanks because one read failed; a page that guesses shows a false `0`
(S-01) or a whole-page skeleton over data it already had (S-11). Design goal:
**the header never moves, one region announces, no false numbers, every state has
an exit.**

## Target design

### 1. The one state vocabulary

| State | Trigger | Component | Rendered by | Announcement |
|---|---|---|---|---|
| **Frame** | first paint of a route whose loader is streaming | `PageFrame` v2 — real `PageHeader` + reserved content of the real shape | `page({ fallback })`, required | `role="status"`, `aria-busy`, label "Loading {title}" |
| **Content skeleton** | pending read *inside* an already painted header/card | `ContentSkeleton` (`shape="table" \| "cards" \| "lines" \| "detail"`) | the view, below its header | `aria-hidden`; the frame or card owns the one live region |
| **Empty / filtered empty** | success, zero rows, or all rows filtered out | `EmptyState` (no filters) / `FilteredEmptyState` (filters active) | the view | none / `role="status"` (a direct response to a control) |
| **Denied / missing** | 403 or 404 for an entity; unmatched URL | `NotFound` (`mode="hidden"` merges 403+404; `mode="missing"` for a known-visible registry) | layout or page | none; focus lands on `h1`, document title carries the subject |
| **Route error** | render threw; loader/chunk failed | `RouteError` → `ErrorState variant="route"` | `error.tsx` only | the page's single `role="alert"` |
| **Section error / partial** | a query failed while siblings render | `InlineError` (polite) + `Unavailable` marker (`—` + hint + retry) | the view | `role="status"`, one per page (aggregated by `DegradedBanner`) |
| **Offline** | `navigator.onLine === false` or a network-class fetch failure | `OfflineBanner` (inside shell) | `dashboard/layout.tsx` | `role="status"`, dismiss-free, auto-clears on `online` |
| **Mutation result** | a mutation settled | sonner toast (success) / field or `InlineError` (failure) | the action's owner | toast; never used for reads |

Two deletions follow from the table: `PageSkeleton`'s header bones
(`Skeletons.tsx:42-46`) and standalone `PageLoadingState` (`PageStates.tsx:20`, zero
call sites per S-13). A page fallback is always a frame; a body fallback is always
a named content shape. Never header bones.

### 2. `PageFrame` v2

```ts
// components/dashboard/PageHeader.tsx
interface PageFrameProps extends PageHeaderProps {   // eyebrow,title,badge,description,actions
  shape: 'table' | 'cards' | 'detail' | 'split'      // the real first block
  rows?: number                                       // table default 6; cards default 4
  strip?: boolean                                     // stats/toolbar line
  contentClassName?: string
}
```

Changes from today (`PageHeader.tsx:82-118`): accepts `badge` and `actions`
(interactive children get `inert`/`disabled` — S-14); no fixed `h-96` — height
derives from `shape`/`rows`; `contentClassName` stays as the per-route escape.
The frame and the view render the same `PageHeader` props from the same source, so
the title block cannot shift. `fallback: ReactNode` becomes required in
`PageOptions` (`lib/server/loader.tsx:80`); `options.fallback ?? null` at `:218`
is deleted so the compiler names every unframed route (S-02).

### 3. Header ownership — one rule, three clauses

1. **A layout owns the header iff it renders a shared shell across ≥2 sibling
   routes.** Project detail, service detail, `/dashboard/docker/*`,
   `/dashboard/settings/*`, `/dashboard/network/*`. The page never repeats it.
2. **Otherwise the page owns it**, as `PageFrame`'s first child when pending and
   the view's first child when ready — same props.
3. **Header data must be prefetched above the frame that renders it.** The
   project/service shells read via a client `useProject` above the page's
   `HydrationBoundary`, so the header cannot be real at prerender
   (`project-detail-layout-inner.tsx:48-53,84-86`, S-04). Fix: prefetch the
   header query in the layout, or hoist one boundary above layout+page.

Corollary: a layout header may not depend on `usePathname()` without a static
fallback (`docker/layout.tsx:24`, S-06); pass the active tab as `children`.

### 4. Error taxonomy, copy and announcement

Read failures drop from four surfaces to three, each with one copy formula:

| Surface | Role | Copy shape | Recovery |
|---|---|---|---|
| Route (`RouteError`) | `alert` | `{Section} couldn't load` → reason → `Nothing was changed.` (read path only) → `Error id: {digest}` + Copy | `Try again` (in-place) + `Back to dashboard` |
| Section (`InlineError`) | `status`, polite | `{Section} is unavailable.` → reason → digest when present | `Retry` (refetch that query only) |
| Inline marker (`Unavailable`) | none | `—`, `title` = reason, 12px `unavailable · Retry` | refetch that query |
| Mutation | toast + field | action past-tense failure → cause | retry the mutation, or fix the field |

Scope names the **failing section**, not the entity (`Deployments couldn't load`,
not "This project couldn't load" — `app/dashboard/projects/[projectId]/error.tsx:16`,
S-15). Never blame the operator; never render `undefined` (`RouteError.tsx:42-44`
already routes through typed errors); permission copy branches on the viewer
(`projects-view.tsx:293-308`, S-17). Announcement invariants:

- At most **one** `role="alert"` per page, only on a route error.
- `role="status"` is opt-in per *page*, never a default on a primitive. Remove it
  from `Freshness` (`freshness.tsx:88`), make the `StatStrip` placeholder
  `aria-hidden` (`StatStrip.tsx:105-107`), and drop it from every skeleton
  (`Skeletons.tsx:37,85,130`) — S-05.
- Focus: route error moves focus to its `h1` or Retry; `NotFound` moves focus to
  its `h1`; an inline error never steals focus.

### 5. Partial failure without blanking

Every secondary read is rendered through one primitive, never through `?? 0`:

```tsx
<DataValue query={allocations} empty="No allocations">{(d) => `${d.items.length}`}</DataValue>
```

`DataValue` maps pending → `—`, failed → `Unavailable` (with the query's refetch),
ready-empty → caller's `empty`. Views aggregate failures into one `DegradedBanner`
(`2 of 5 reads unavailable · Retry`), so S-01's false zeroes and unknown engine
state disappear. The pattern proven in `analytics/_components/card-states.tsx:14-72`
and `projects-view.tsx:260-291` becomes the default.

### 6. Wireframe (desktop; mobile = same stack, actions collapse under the title)

```
┌ shell: rail │ header (breadcrumbs · scope · live status) ┐
│ PageHeader   eyebrow / Title [badge]        [actions]    │  ← layout or page, never both
│ (optional)   toolbar / stats strip                       │
├──────────────────────────────────────────────────────────┤
│ DegradedBanner: 2 reads unavailable          [Retry all] │  ← only when partial
│ ┌ table/cards ─────────────────────────────────────────┐ │
│ │ ready rows …                                          │ │
│ └───────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘

pending → same block geometry, Frame or ContentSkeleton · empty → same block,
EmptyState · failed → same block, InlineError + rows dimmed (not cleared) ·
denied → NotFound replaces the page body, layout header stays · offline →
40px OfflineBanner above the header, cached rows stay read-only
```

### 7. Page / component inventory

- Keep: `PageHeader`, `TableSkeleton`, `LineSkeleton`, `EmptyState`, `FilteredEmptyState`, `StatStrip`, `StreamReconnectBanner`, `RouteError`.
- Routes: keep every route; delete `(internal)/~offline`; add `/_states` (non-production only).
- Extract: `PageFrame` v2; `ContentSkeleton`; `ErrorState`; `NotFound` (merges
  `NoAccess` + root 404 + node 404); `Unavailable` + `DataValue`;
  `DegradedBanner`; `OfflineBanner`; `useSlowLoading`. Delete: see below.

## Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| `PageSkeleton` header bones (rename to `ContentSkeleton`) | `Skeletons.tsx:24-70`, S-03; 35 files import it | It paints a second/fake header under a real one; the frame is the only page fallback | Update 35 imports; mechanical |
| `PageLoadingState` + hand-rolled slow hints (`ListLoading`, services slow line) | `PageStates.tsx:20`, `WorkloadStates.tsx:52-64`, S-13 | Two slow vocabularies; zero callers for the "owner" | Keep `useSlowLoading`; move the 5 s hint into frame/`ContentSkeleton` |
| `AppLoadingScreen`, `AppLoadingMinimal`, `AppLoadingElegant`, `AppLoadingCard`, `AppLoadingSpinner`, `DashboardLoadingSkeleton`, `DashboardLoadingSpinner`, `DashboardLoadingBranded`, `DashboardSidebarSkeleton` | `components/loading/index.ts:9-14`, `components/dashboard/index.ts:5-8`, `DashboardSidebarSkeleton.tsx:38`, S-13 | Nine pre-PPR loaders, zero call sites (verified); one import away from returning | `rg` once more before deleting; none are dynamically imported |
| `QueryErrorFallback` + `QueryErrorBoundary` mount | `QueryErrorFallback.tsx:59-141`, `dashboard/layout.tsx:88-96`, S-07 | Second boundary, no role, different copy, unreachable in practice | Every dashboard route keeps `error.tsx`; admin `FeatureErrorBoundary` repoints to `ErrorState` |
| `PageErrorState` as a separate surface | `PageStates.tsx:96-150`, S-16 | Third error copy deck; no caller passes `details` | Callers (3) move to `InlineError`/`ErrorState` |
| `NoAccess` + root 404 markup + node inline 404 | `NoAccess.tsx:31-37`, `not-found.tsx:13-19`, `node-detail-view.tsx:148-159`, S-09 | Three voices for one absence; node 404 is an alarm | Keep the 403/404 merge as `mode="hidden"`; no existence probing |
| `(internal)/~offline/page.tsx` + `~offline/layout.tsx` + route info | `~offline/page.tsx:30-38`, S-12 | Unreachable static page (no service worker), reload-only, never listens for `online` | Ship `OfflineBanner` first; `global-error.tsx` remains the no-shell fallback |
| `setup/loading.tsx` bare spinner | `setup/loading.tsx:3-8`, S-10 | First-run screen is a 16px spinner on white | Needs setup shell fallback in the same PR |
| Duplicate `loading.tsx` bodies | `projects/[projectId]/loading.tsx:8-21`, `services/[serviceId]/loading.tsx:9-22`, S-08 | Byte-identical copies drift | Replace with `export { X as default }` |
| `role="status"` on primitives | `freshness.tsx:88`, `StatStrip.tsx:105`, `Skeletons.tsx:37,85,130`, `PageStates.tsx:44` | Announcer sprawl; freshness re-announces every 5 s | Add eslint rule before deleting so it cannot regress |

## New features & actions

| # | Feature | User value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Retry that preserves state** — refetch/reset in place, no `window.location.reload()` | Keeps typed input, filters and scroll | `InlineError`, `RouteError`, diagnostics stream | none; replace `diagnostics-view.tsx:133-141` reload with a `streamKey` bump | S | `ErrorState` |
| 2 | **Degraded-mode banner** | One sentence says the page is partially blind, instead of a silent `0` | any page with side reads | none; `DataValue` reports into a page-level context | M | `DataValue` |
| 3 | **Offline read cache + auto-resume** | Last-seen dashboard survives a tunnel; clears itself on `online` | shell + `createQueryClient` (`utils/providers/query-client.ts:52`) | allow-list of read keys; `sessionStorage` snapshot of last success, `networkMode: 'offlineFirst'`; **no new dependency** | M | `OfflineBanner` |
| 4 | **State gallery** | Designers/reviewers see every state at every breakpoint; regressions caught in CI | `/_states` gated to non-production + one snapshot test | fixtures only | S | vocabulary 1–8 |
| 5 | **Error budget view** | "Which page is failing for operators, and how often" | Settings → Maintenance | **API change**: `POST /observability/client-errors` (digest, route, code, at) + `GET …?range=`; until it lands the panel is absent, not fake | L | beacon in `error.tsx` |
| 6 | **Copy diagnostics everywhere** | One click gives support digest + route + query key | route/section error | `error.digest`, typed error code, failing query key in `details` (S-16) | S | `ErrorState` |
| 7 | **State-ownership lint** | Prevents the vocabulary from re-forking | repo tooling | eslint rule: no `role="status"` in `components/dashboard/{*State*,*Skeleton*}`; TS: `fallback` required | S | Phase 1 |

Guardrail 2: #5 ships dark until the beacon endpoint exists. Guardrail 3: every
state has an exit (retry, reset, reconnect). Guardrail 1: copy lives in one component.

## Implementation plan

**Phase 1 — frame mandatory (1 PR).** `fallback: ReactNode` in `PageOptions`;
delete `?? null`; add `badge`/`actions`/`shape` to `PageFrame`; frame the 26
loader-only routes. Done when `tsc` names every unframed route and
`/dashboard/projects/[id]/deployments` shows its title under the slowest read.

**Phase 2 — one loading vocabulary.** `PageSkeleton` → `ContentSkeleton` (`shape`
prop, no header bones) across 35 usages; slow hints → `useSlowLoading`; delete the
nine dead loader exports and `PageLoadingState`; re-export the duplicate skeletons;
give `/dashboard/docker` and `/setup` real header fallbacks. Done when no route
renders header bones and first run shows the setup shell.

**Phase 3 — errors.** `ErrorState` (route/section, digest + copy); `InlineError`
is the only section surface and is polite; delete `QueryErrorBoundary` from
`dashboard/layout.tsx`; repoint `FeatureErrorBoundary`; pass section scope from
tab boundaries; retry by refetch. Done when a forced error yields one
`role="alert"` and a correlator.

**Phase 4 — absence and partials.** `NotFound` with `mode`; delete `NoAccess`,
root 404 markup, node inline alarm; add `DataValue`/`Unavailable`/`DegradedBanner`;
convert `nodes-view.tsx:128,107-111` and peers; delete `~offline`, add
`OfflineBanner` + cache. Done when a failed allocations read renders `—`, never `0`.

**Phase 5 — proof.** `/_states` gallery snapshot test; eslint rule; error-budget
beacon behind a flag (absent until the endpoint lands). Done when the gallery
covers all eight states at 360/768/1280 and a new `role="status"` primitive fails
lint.

## Acceptance criteria

1. Every route built with `page()` has a required fallback rendering the same
   `PageHeader` props as its loaded view; no loader path yields a blank main area
   (S-02, S-14).
2. One failed secondary read renders `—` + hint + retry and a single
   `DegradedBanner`; never `0`, "unknown", or a blank (S-01).
3. Forcing an error produces exactly one `role="alert"`, one copy formula, one
   digest with copy action; Retry does not reload the document (S-07, S-12, S-16).
4. `Freshness` ticking causes zero live-region re-announcements; `StatStrip`
   placeholders are `aria-hidden` (S-05).
5. Missing/forbidden project, missing node and unmatched URL all render one
   `NotFound`, differing only in `mode` and subject; no 404 is an error alarm (S-09).
6. Disconnecting shows one `OfflineBanner` within 1 s, keeps cached rows, and
   clears on `online` without a reload (S-12).

## Open questions

- Should `RouteError` keep `min-h-[60vh]` when the layout header is mounted, or
  size to the failed body so the tab bar does not jump?
- Does the project/service shell belong above or below the page's
  `HydrationBoundary`? Clause 3 picks "above"; that is a layout change, not a
  component change (S-04).
- `DegradedBanner`: "Retry all" or one retry per read? Aggregate is fewer
  controls; per-read is more honest about which read failed.
- Offline cache: `sessionStorage` (gone on tab close) or `localStorage` (survives,
  stale-secret risk)? Either way exclude tokens, secrets, terminal output. Sample
  the beacon before its API exists?
