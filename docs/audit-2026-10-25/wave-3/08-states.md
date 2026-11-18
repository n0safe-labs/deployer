# 08 — States & feedback

## 1. Modern direction

**A state is not a screen; it is the same rectangle telling the truth.** One block
has one geometry; inside it the console says which register applies: **quiet**
(pending, refetching, stale — keep reading), **blocked** (failed, denied, missing),
**recoverable** (degraded, offline, stream interrupted — works partly).

The rework is a change of *form*. Today every state is a centred stack — tinted icon
disc, `text-lg` heading, muted sentence, button — one template for three unrelated
jobs, i.e. a page used inside a 400 px card. Instead:

- A state is **typeset inline** on the page's text column, under the same hairline
  as a table header: `text-sm font-medium` title, muted `text-sm` reason, one
  link-style action.
- **No dashed empty card, no icon disc, no second heading level.** A block reserves
  its height and puts the sentence where the first row would be; only the route
  error centres, because it owns the page.
- **Colour is a signal**: amber degraded/offline, rose failed, neutral absent —
  absence is not an error and never wears rose.
- **Motion is a state change**: 120 ms opacity + 2 px rise, nothing under
  `prefers-reduced-motion`, pulse on first paint only; a refetch dims rows instead
  of replacing what the operator is reading.
- **Density is the contract**: block padding equals cell padding, so a state's text
  sits on the baseline the first row will occupy. 13 px, because the data is 13 px.

Starting point: `fallback` is still optional (`lib/server/loader.tsx:80,218`; 22 of
51 dashboard pages pass one), `PageSkeleton` survives in 10 files, 48
`role="status"` occurrences sit in `components/` and `app/`, and the offline bar is
a fixed `bg-amber-500` strip over the header (`utils/providers/offline-banner.tsx:13-38`).

## 2. Page organisation

### 2.1 Four layers, one owner each

| Layer | Owner | Replaces |
|---|---|---|
| **Frame** — real header + reserved first block | the route's `fallback`, required | blank main area, header bones |
| **Region** — one block's pending/empty/failed body | the view that reads it | `h-96`, `ListLoading`, per-card ad-hoc states |
| **Shell row** — offline, stream interrupted, write queue | `app/dashboard/layout.tsx` | fixed amber banner, per-page reconnect banners |
| **Page state** — route error, denied/missing | `error.tsx`, layout body | four error decks, three 404s |

```
shell header · breadcrumbs · live status
PageHeader  eyebrow / Title [badge]          [actions]   ← page or layout, never both
────────────────────────────────────────────────────────
○ Offline · 2 writes queued              [Retry now]    ← shell row, in flow, 32px
! 2 of 5 reads unavailable               [Retry all]    ← degraded row, 36px
[ block: rows at 40px rhythm · state text on row-1 baseline ]
```

No new routes. `/dev/components` already exists and becomes the **state contract
page**: every state, every breakpoint, snapshot-tested, production-gated.

### 2.2 The vocabulary

| State | Trigger | Surface | Exit | Announces |
|---|---|---|---|---|
| Frame | route loader streaming | `page({ fallback })` | resolves | only if > 400 ms |
| Content skeleton / refetch | region pending, or background refetch | `ContentSkeleton shape rows` / dimmed rows | resolves | no — `aria-hidden` |
| Empty / filtered | success, zero rows, or all filtered | `EmptyState` / `variant="filtered"` | action / Clear filters | filtered only, answer to a control |
| Degraded / partial | a side read failed | `DataValue` → `—` + hint + `DegradedRow` | per-read retry | yes — once, aggregated |
| Section error | the block's only read failed | `InlineError` (no `role`) | Retry (refetch) | via the page announcer |
| Route error | render/loader/chunk threw | `ErrorState variant="route"` | Try again + dashboard | `alert`, focus to `h1` |
| Denied | 403 on a known surface | `Denied capability role` | Request access | no |
| Missing | 404 or hidden 403 | `Missing subject` | back link | no |
| Connectivity | offline, or SSE lost | shell row (+ Resume) | auto on `online` / cursor | yes — once |

`Denied` and `Missing` differ by product: directory, settings and admin surfaces
have nothing to hide, so they name the **role** that grants the capability and offer
one way to ask; only entity routes merge 403/404 as `Missing`.

### 2.3 Size parity

The frame does not guess: route and view import the same `contentShape`, so reserve
and ready come from one literal:

| Shape | Reserve | Budget on swap |
|---|---|---|
| `table rows=n` | thead 36 + n×40 px | ±40 (one row) |
| `cards` | 3 × 132 px header+body | ±12 |
| `detail` | 2 × (28 + 96) px | ±16 |
| `lines n` | n × 24 px | ±24 |

`rows` is the page's real page size, never a default 6; the first block's top edge
lands within 8 px of the loaded one; a state never adds a second border, so
pending/empty/failed share the block's hairline.

### 2.4 The one live region

`<PageAnnouncer>` mounts once in the shell: the page's only `role="status"`
(`aria-atomic`, `polite`), accepting **transitions, not values**.

1. `frame → ready` announces only if the frame lasted > 400 ms ("Services loaded").
2. `ready → partial` announces once, aggregated ("2 of 5 reads unavailable").
3. `→ offline`, `stream → interrupted`, `→ denied` announce once, never repeat;
   `document.title` gains a `● ` prefix while degraded or offline, for background tabs.
4. Ticking values never enter it: `Freshness` is `aria-hidden` + `title`, skeletons
   are `aria-hidden`, pending regions carry `aria-busy` and no changing label.
5. One `role="alert"` per page, on the route error, after focus moves into it; toasts
   own sonner's region and a failed mutation also renders at its field.
6. Nothing else sets `role="status"`; an eslint allowlist naming this one file enforces it.

## 3. Destructive actions

| Delete | Evidence | Why | Prerequisite |
|---|---|---|---|
| `PageSkeleton` (header bones) | `Skeletons.tsx:20-75`, 10 importers | paints a second header under the real one; the frame is the only page fallback | move those views to `PageFrame` + `ContentSkeleton` |
| `PageErrorState` | `PageStates.tsx:41-137` | third error copy deck, no caller passes `details` | `ErrorState` route/section variants |
| `QueryErrorBoundary` mount | `app/dashboard/layout.tsx:100-108`, `QueryErrorFallback.tsx` | second boundary above every `error.tsx`, different copy | every dashboard route keeps `error.tsx` |
| `NoAccess` as `role="alert"` | `NoAccess.tsx:18-40` | absence announced as an alarm; one voice for 403/404 | `Missing` + `Denied` split |
| `FilteredEmptyState` file | `EmptyState.tsx:75-110` | a state variant promoted to a primitive | `EmptyState variant="filtered"` |
| `ListLoading` | `WorkloadStates.tsx:31-60` | duplicates skeleton + slow hint + its own live region | `ContentSkeleton` + one `SlowHint` |
| `role="status"` on state primitives | `PageHeader.tsx:111`, `StatStrip.tsx:107`, `freshness.tsx:81`, `offline-banner.tsx:31` | announcer sprawl; freshness re-announces every 5 s | `PageAnnouncer` in the shell |
| `OfflineBanner` as implemented | `offline-banner.tsx:13-38` | fixed bar covers the header, bypasses tokens, no exit | shell row + write queue |

Kept: `TableSkeleton`, `LineSkeleton`, `EmptyState`, `StatStrip`,
`StreamReconnectBanner` (becomes the shell row), `useSlowLoading`; `PageErrorState`
and `RouteError` converge into `ErrorState`. Gallery mock states in
`(dev)/dev/components/.../gallery.tsx:305-335` go: render the real primitives.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Degraded row** — "2 of 5 reads unavailable · Retry all" | no silent `0` / "unknown"; one sentence says the page is partly blind | any page with side reads | none — `DataValue` reports into a page context | M | `DataValue` |
| 2 | **Preserved retry** — refetch the failed query only, keep filters, scroll and typed input | recovery stops costing context | `InlineError`, route error, stream | none; replace `window.location.reload()` with `reset()`/`refetch()` | S | `ErrorState` |
| 3 | **Toast budget** — one toast per mutation group, 2 s dedupe, never toast-only failures | stops the double notification and the vanishing error | sonner, action owners | none | S | action registry |
| 4 | **Undo window** — reversible deletes commit after 8 s with `Undo` in the toast | destructive actions become safe without a modal | env var, domain detach, secret revoke | API: soft-delete flag + idempotent restore, or client-side delayed commit | M | #3 |
| 5 | **Write queue while offline** — "2 writes queued · Retry now", replays on `online` | a tunnel stops meaning "your click vanished" | shell row | `networkMode: 'offlineFirst'`, idempotency key per mutation; no new dependency | M | shell row |
| 6 | **Denied with a way out** — names the capability and the role that grants it, one "Request access" | a wall becomes a request instead of a dead end | `Denied`, admin/settings guards | approvals endpoint; until it lands the action is a mailto/`Request via owner`, not fake | S | `Denied` |
| 7 | **Stream resume from cursor** — "Interrupted · last line 12:04:11 [Resume]", keeps scroll | a dropped SSE stops discarding the pane | log/event panes | `Last-Event-ID` on reconnect | M | stream hook |
| 8 | **State contract test** — snapshot every state at 360/768/1280 in `/dev/components` | a new `role="status"` or a drifting frame fails CI | dev gallery | fixtures only | S | vocabulary 2.2 |

## 5. Implementation plan

- **P1 contract** — `PageAnnouncer` in the shell; required `fallback` in
  `PageOptions` (`lib/server/loader.tsx:80`, delete `?? null` at `:218`); shared
  `contentShape` feeding `rows`/`shape` to `PageFrame`/`ContentSkeleton`; no
  `role="status"` on frame, `StatStrip`, `Freshness`, filtered empty. Done when
  `tsc` names every unframed route and a ticking freshness is silent.
- **P2 parity** — `PageSkeleton` gone from its 10 importers, header bones and file
  deleted; `ListLoading` → `ContentSkeleton` + `SlowHint`; route `loading.tsx`
  re-exports. Done when no route renders header bones and the swap is in budget.
- **P3 blocked** — `ErrorState` (route/section, digest + copy); `QueryErrorBoundary`
  out of the dashboard layout; `InlineError` no longer an `Alert`; `Missing`/`Denied`
  split; section scope from tab boundaries. Done when a forced failure yields one
  `alert`, one digest, and Try again does not reload.
- **P4 recoverable + proof** — `DataValue` + `Unavailable` + `DegradedRow`; convert
  `nodes-view.tsx:128,107-111` and peers so a failed read renders `—`, never `0`;
  `OfflineBanner` → in-flow shell row; write queue, toast budget, undo;
  `/dev/components` renders only real primitives with a three-width snapshot and the
  eslint allowlist permits `role="status"` in one file. Done when disconnect shows
  one row within 1 s, queues a write visibly, and a skeleton `role="status"` fails lint.

## 6. Acceptance criteria

1. Every `page()` route has a fallback whose header props match its loaded view and
   whose first block lands within 8 px of the ready block at the same width.
2. One failed secondary read renders `—` + reason + retry plus exactly one degraded
   row; never `0`, "unknown" or a blank.
3. Forcing a route error produces one `role="alert"` with a digest and copy action;
   Try again refetches in place, no document reload.
4. With freshness ticking and a skeleton pending the live region receives zero
   updates; no `role="status"` exists outside the announcer's file.
5. A missing project, a forbidden admin surface and an unmatched URL render one
   absence component differing only in `mode` and subject; none is an alert; the
   denied case names the granting role and offers Request access.
6. Offline shows one in-flow shell row within 1 s, rows stay readable and marked
   cached, a write queues with a visible count, and the row clears on `online`.
7. Undo restores a deleted env var within 8 s; after 8 s the delete is final and the
   action says so.

## Cross-slice notes

- **01** owns the three state tones as tokens; this slice consumes `--status-*` and
  must not ship `amber-500`. **03** owns the 120 ms swap and reduced-motion rule.
- **09** owns the announcer's ARIA shape; the allowlist lint is its enforcement half.
- **10** collapses shell rows to 28 px and keeps the state sentence single-line.
