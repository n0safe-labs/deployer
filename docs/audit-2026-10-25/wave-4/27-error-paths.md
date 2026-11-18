# 27 — Every error path

Lens: for every route and every read, what the operator sees when the read, the loader, the stream or the mutation fails; whether the page frame and the filters survive; whether the sentence is actionable; whether the failure is announced. Wave-3 settled the vocabulary (`08-states.md` §2.2, §2.4); this slice counts what the tree actually ships against it.

## 1. Scope & method

Counted in `apps/web/src` on the wave-4 worktree:

| Thing | Count | Where |
|---|---|---|
| dashboard routes (`page.tsx` under `app/dashboard`) | 51 | projects 15, admin 12, docker 6, settings 6, operations 3, nodes 2, network 2, 1 each analytics/deployments/services/root |
| routes wrapped in `page({…})` | 32 | `lib/server/loader.tsx:137` |
| …of those passing a `fallback` | 17 | the other 15 fall through to `fallback ?? null` (`:218`) |
| route `error.tsx` | 3 | `app/dashboard/error.tsx`, `projects/[projectId]`, `…/services/[serviceId]` |
| app-level boundaries | 2 | `app/error.tsx`, `app/global-error.tsx` |
| `loading.tsx` | 4 | under `app/` |
| mutation hooks (`useMutation(`) | 157 | 26 files |
| `toast.error` calls | 138 | 66 files |
| explicit `onError:` handlers | 37 | 17 files; some belong to boundaries and queries, not mutations |
| `isError` branches | 67 | 37 files |
| `role="status"` | 49 | plus 2 `aria-live`; no `PageAnnouncer` exists |
| `role="alert"` written by hand | 12 | plus every shadcn `Alert` (`vendor/packages/ui/src/components/shadcn/alert.tsx:26`) |

Error surfaces in existence: `RouteError` (route), `PageErrorState` (page-sized), `InlineError` (an `Alert`), `QueryErrorFallback` (second boundary, same size), `NoAccess`, `DataTableShell`'s error row, its **silent** error, the offline banner, `StreamReconnectBanner`, `LogsDisconnectedBanner`, sonner toasts, and the `errorReason()`/`getErrorMessage()` copy helpers. Five decks, three copy contracts, four retry labels.

## 2. Current state, element by element

Verdicts state whether the page header survives.

| Route | Error kind | Current surface | Copy | Retry | Verdict |
|---|---|---|---|---|---|
| any dashboard route | loader throw | `RouteError` via `app/dashboard/error.tsx` | "This page hit an unexpected problem while loading its data." (`RouteError.tsx:44`) | `reset()` | Frame lost (`:48-49`); one alert, no focus move; URL params kept |
| any `page({loader})` route | server read fails | nothing — entry removed, console warn (`lib/server/query.ts:35-43`) | — | automatic client fetch | Silent; a second skeleton is the only symptom, no degraded signal |
| `/` | primary read 500 | the verdict band reads `unknown` + Retry (`platform-status.tsx:124-131`); feed shows "Recent deployments could not be read." (`changed-feed.tsx:138-147`) | per-read sentences | refetch, in place | Best-behaved page: two recoverable blocks, frame and other reads intact |
| `/operations` | primary read | `PageHeader` then `PageErrorState` (`inbox-view.tsx:186-200`) | "Could not read the inbox" | refetch | Right shape; can pair with a second alert |
| `/operations` | partial: one source down | `Alert` (`inbox-view.tsx:180-186`) | names the missing sources; "an empty list is not proof that nothing is wrong" | none | Best copy in the tree; announced as alert; no retry |
| `/operations` | snooze/dismiss 409/500 | `toast.error` (`inbox-view.tsx:130-146`) | server message | re-click row | Swallowed to a 2 s toast; row is unchanged and unexplained |
| `/operations/audit` | table read 500 | `DataTableShell` error row | "Could not load audit events." | "Try again" | Inline, frame kept |
| `/operations/audit` | refetch fails, rows present | **nothing** (`DataTableShell.tsx:97`) | — | — | Stale rows read as current data |
| `/operations/delivery` | read 500 | `PageErrorState` (`delivery-view.tsx:97`) | generic | refetch | Page-sized deck under a live header |
| `/nodes` | side read (Swarm) fails | engine cells `null` → "Unavailable" (`nodes-view.tsx:106-148`) | none | `refetchCluster` unreachable | Correct `—` discipline; no sentence, no visible retry |
| `/nodes/[id]` | read 500 | `PageErrorState` (`node-detail-view.tsx:151`) | "The node registry could not be fetched…" | refetch | Frame kept |
| `/nodes/[id]` | 404 | `PageErrorState` "Node not found" (`:160`) | "No node with id … is registered" | none | Absence in the error tone, as an alert |
| `/network`, `/network/dns` | read 500 | one `PageErrorState` (`ingress-query-state.tsx:38-47`) | "Could not read the network state" | refetch | Shared by two pages; frame kept |
| `/projects` | primary read (suspense) throws | nearest boundary = `RouteError` | "This page hit an unexpected problem…" | `reset()` | Frame lost: the list page reads as a whole-page failure |
| `/projects` | partial: counts/glance | inline amber `role="status"` (`projects-view.tsx:249-263`) | "…could not be loaded, so they show “—”" | Retry (both reads) | Right sentence, third live-region owner |
| `/projects/[id]` | 403 **or** 404 | `NoAccess` (`project-detail-layout-inner.tsx:84,114`) | "You don't have access / Ask an owner." | none | Merge is correct; no role named, no request action |
| `/projects/[id]` | other 500 | destructive `Alert` + Retry (`:88-110`) | "Failed to load project" + raw message | in-place | Alert in body, frame kept |
| `/projects/[id]/services`, `…/[serviceId]`, 4 config sections | 500 | `InlineError`/`PageErrorState` per section | 38 distinct `title=` strings | refetch | Per-section is right; copy drifts |
| `…/[serviceId]/logs` | stream lost | destructive `Alert role="status"` (`logs-banners.tsx:66-88`) | "Stream disconnected — reconnecting…" + raw `error.message` in mono | "Reconnect now" | Promises backfill; raw reason visible |
| `/deployments` | side read (service names) | `InlineError` (`deployments-view.tsx:380`) | "Service names could not be loaded" | refetch | Correct |
| `/deployments` | retry/cancel/rollback 409/500 | `toast.error(…, {description: errorReason(err)})` (`:284,308,332`) | raw error message | reopen dialog | Toast-only; confirm dialog already closed |
| `/deployments/[id]` | 404 | `EmptyState` "Run not found" (`deployment-run-panel.tsx:314-323`) | explains the id mismatch | back to runs | Correct absence pattern |
| `/analytics` | each card fails | 4× `InlineError` (`card-states.tsx:48-60`) | "This card could not be loaded" | per card | Up to four simultaneous alerts |
| `/docker/*` (6) | read 500 | one `InlineError` per band; several reads have no branch | mixed | mixed | Uneven; no page contract |
| `/settings/secrets` | read 500 | `PageErrorState` before `PageHeader` (`secrets-view.tsx:121`) | "Could not list the secrets" | refetch | Header replaced |
| `/settings/secrets` | 403 | bare `Alert` before `PageHeader` (`:107-117`) | "Not for this account … needs `platform.secret:read`" | none | Names a capability, not a role; no request action; header replaced |
| `/settings/users`, `/settings/roles` | 403 (no `settings:manage`) | `PageErrorState` before `PageHeader` (`users-view.tsx:351-356`, `roles-view.tsx:113-118`) | "Not for this account" + the capability; "ask a platform administrator" | none | A denial rendered as an error page: rose, siren, alert, header lost |
| `/settings/users` | table read 500 | `DataTableShell` error prop (`users-view.tsx:560`) | "Could not load users." | "Try again" | Renders only when the table is empty |
| `/settings/roles` | catalogue read 500 | `PageErrorState` inside the body (`roles-view.tsx:142-147`) | "Could not read the role catalogue" | refetch | Correct placement |
| `/settings/account/*` | mutation 500 | `toast.error` (`security-cards.tsx` ×8) | per-action sentence | re-click | Toast-only, plus `location.reload()` at `:1068` |
| any route | 401 mid-session | redirect plugin → `/auth/signin?redirectTo=…` (`redirect-on-unauthorized-plugin.ts:75-101`) | **none** | sign in again | Destination kept, reason unstated |
| any dashboard route | 403 at the gate | `WithAuth` → `/dashboard` (`WithAuth.ts:154-159`) | none | none | Bounced with zero explanation |
| `/auth/signin` | 429 / banned / unverified | `signInErrorHint` (`app/auth/_utils/dev-only.ts:42-58`) | actionable, keyed on `code` | re-submit | Best-in-class; the only 429 path in the tree |
| unmatched URL | 404 | `app/not-found.tsx` | "This address does not exist, or it moved." | "Sign in" / "Home" | No rail, no entity context, offers sign-in to signed-in users |
| anywhere | offline | fixed amber strip (`offline-banner.tsx:29-38`) | "You are offline — showing the last data loaded." | none | Covers the header, `role="status"`, no write count |
| anywhere | timeout | none: no client timeout or abort; a slow hint exists only in `ListLoading` | — | — | Hung read = skeleton forever |
| anywhere | unknown throw in a section | `InlineError` → `errorReason()` (`WorkloadStates.tsx:29-34`) | raw `error.message` | "Retry" | Technical string in the operator's face |

Copy inventory: 38 error titles in the "Could not… / Failed to… / Unable to…" family; four labels for one act ("Try again", "Retry", "Reconnect now", "Refresh the inbox"); four voices for one event ("Failed to load", "Could not load", "couldn't load", "We had trouble loading this"). All copy is English; 0 non-English strings.

## 3. Target specification

**Taxonomy — three registers, one surface each.** A failure resolves to exactly one before render; no component invents a fourth.

| Register | Meaning | Surface | Geometry | Tone | Exit |
|---|---|---|---|---|---|
| **recoverable** | part of the page works | `InlineError` without `role`, or the degraded row | the block's own hairline, text on row-1 baseline | amber | per-read Retry + "Retry all" |
| **blocked** | this block cannot be drawn | `InlineError` in the block's own rectangle; `Denied` only when the route is denied | block height, never `min-h-64` | rose | Retry (refetch), or Request access |
| **page** | the route cannot be drawn | `ErrorState variant="route"` | the body, under a surviving `PageHeader` | rose | `reset()`, never a reload |

Rules that become this slice's gates:

1. **The frame outlives every error, including the page register.** `PageHeader` and the Signal Rail render from data-independent props, *outside* the boundary; the boundary wraps the body only. So a read failure is `blocked` under a live header, and a render throw is `page` under the same header. Wave-3 §2.2's "the route error owns the page" still holds: it owns the body, not the title.
2. **One alert at a time.** `role="alert"` only on the page error and on the field that failed validation. `InlineError` stops being an `Alert` (which is `role="alert"` by default); the announcer speaks once.
3. **Preserved retry.** Retry calls `refetch()`/`reset()` on the failed key, never `window.location.reload()`. Filter, sort, page, `?node=`, `?project=`, scroll and typed input survive because they live in the URL or the form — verified per row.
4. **Denied with a way out.** A 403 on a directory, settings or admin surface names the capability, the role that grants it, and offers "Request access". Only entity routes merge 403 into `Missing`, and they never name the entity.
5. **Recoverable is not an error.** A failed side read renders `—` plus one aggregated sentence and a retry; never rose, never "Failed", never a replaced table.
6. **4xx is a verdict, 5xx/timeout a condition.** 403/404 → `Denied`/`Missing`; 409 says what changed and offers reload-and-reapply; 429 shows the wait; 5xx and timeouts say "temporary" and retry with backoff.
7. **Mutations own their failure where the operator acted.** Dialog stays open, the causing field carries the sentence, `FormSaveBar` gains one error slot; a toast is a summary, never the only copy.
8. **Auth redirects state the reason.** `/auth/signin?reason=expired` (also `revoked`, `forbidden`) renders one sentence above the form and keeps `redirectTo`.

Anatomy of the page error, in order: `PageHeader` (eyebrow, h1, one sentence) → hairline → sentence (`text-sm`) → `Try again` → `Back to dashboard` → `Error id … Copy`. No icon disc, no second heading level, no `min-h-[60vh]`.

## 4. Defect ledger

1. **Page-sized error replaces the page frame.** Four routes return `PageErrorState` before their `PageHeader`, so the page loses its own title and reads as a dead end: `services-view.tsx:116`, `secrets-view.tsx:121`, `users-view.tsx:351`, `roles-view.tsx:113`; the secrets 403 does the same with a bare `Alert` (`:107`), and `/projects` loses it by throwing a suspense read to `RouteError`. At `min-h-64` centred inside `min-h-[60vh]` (`PageStates.tsx:72`) that is the "page used inside a card" wave-3 §1 banned. The operator sees an empty page with a siren and no idea which page failed.
2. **A failed refetch is silent when rows exist.** `DataTableShell` renders its error only when `isEmpty` (`DataTableShell.tsx:97`). After the first success a 500 leaves the previous rows on screen, unmarked: every table in the console can quietly lie, and an operator redeploys against a stale list.
3. **Copy exposes codes and internals.** `InlineError` prints `error.message` for any `Error` (`WorkloadStates.tsx:29-34,85`) — "Failed to fetch", "Unexpected token '<'", React internals. `QueryErrorFallback` puts `CODE: message` in the body (`:61-63`), duplicating the digest. `LogsDisconnectedBanner` puts the raw reason in mono (`logs-banners.tsx:75-77`). Conversely `/analytics` fabricates an `Error` so it has something to print (`card-states.tsx:50-58`).
4. **Retry is four labels and three mechanisms.** `refetch()` (most), `reset()` (route), `window.location.reload()` (`security-cards.tsx:1068`, `step-up-card.tsx:52`, `impersonation-banner.tsx:42,54`, `global-error.tsx:137`). The reload paths discard scroll, filters and any in-progress edit, so recovery costs context.
5. **Alerts above the header, several at once.** The offline banner is `fixed inset-x-0 top-0 z-50` (`offline-banner.tsx:29-33`) and covers header, breadcrumbs and scope bar. `Alert` is `role="alert"` by default (`vendor/…/alert.tsx:26`), so `/analytics` can render four alerts (`card-states.tsx:48`), `/deployments` two (`:380` + `deployment-run-panel.tsx:198`), and the inbox a partial banner plus a page error. Wave-3 §2.4(5) allows exactly one.
6. **401 and 403 redirect without a reason.** The plugin sends `redirectTo` and nothing else (`redirect-on-unauthorized-plugin.ts:88-99`); sign-in declares only `redirectTo`/`callbackUrl` (`app/auth/signin/route.info.ts:8-11`), so an expired session looks like a first visit. The gate's `forbidden` branch redirects to `/dashboard` silently (`WithAuth.ts:154-159`): the click appears to do nothing.
7. **Mutation errors swallowed to a toast.** 138 `toast.error` calls against 37 `onError:` handlers tree-wide; confirm dialogs report failure 400 px away, for 2 s (`deployments-view.tsx:284-336`, `approval-review-dialog.tsx:69-71`, `secrets-view.tsx:158`, `security-cards.tsx` ×8). `FormSaveBar` has no error slot (`form-save-bar.tsx:1-60`), so a failed save leaves "3 unsaved changes" and a toast that scrolls away.
8. **Absence rendered as an error.** `node-detail-view.tsx:160` shows "Node not found" through `PageErrorState` (siren, rose, `role="alert"`), while the equivalent run case uses `EmptyState` (`deployment-run-panel.tsx:314`). Wave-3 §2.2: absence is not an error.
9. **Partial is mostly absent.** Only `/operations`, `/projects` and `/deployments` degrade a side read. `/nodes` substitutes `—` with no sentence and no reachable retry (`nodes-view.tsx:106-148`). No `DataValue`/`DegradedRow` primitive exists (0 files), so the other side reads have no vocabulary.
10. **No timeout, and announcements sprawl.** No client abort or timeout (`lib/orpc/index.ts`), so a hung read is an eternal skeleton; `useSlowLoading` is wired in one component. 49 `role="status"` plus a `Freshness` that re-announces every tick (`freshness.tsx:81`) means a screen reader hears "Updated 3 s ago" continuously.
11. **One language, three voices.** All English, but `NoAccess` says "Ask an owner." beside a button reading "Back to dashboard"; the page error claims "Your data is safe" (`RouteError.tsx:68`), unverifiable for a failed mutation or stream; three routes say "Not for this account" where the entity routes say "don't have access"; the 404 offers "Sign in" to an already signed-in operator (`app/not-found.tsx:31-40`).

## 5. New features & actions

Wave-3 owns the degraded row, preserved retry, toast budget, write queue, denied-with-a-way-out and stream resume. These are the gaps it did not name.

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | **Stale-but-true marker** — a failed refetch over existing rows grows one amber line: "Last loaded 12:04 · refresh failed [Retry]" | kills the silent stale table everywhere at once | `DataTableShell` | none; it already receives `error` | S |
| 2 | **409 reconciliation sheet** — "This changed while you were editing", the differing fields, Reload / Reapply | a conflict stops reading as a generic 500 | configuration, variables, roles, DNS | current revision in the response (compare-and-set) | M |
| 3 | **429 cooldown** — one sentence plus a visible countdown; the action disabled until it elapses | auth does this; every other POST answers 429 as unknown | all mutations, via the link interceptor | respect `Retry-After` | S |
| 4 | **Auth reason handoff** — `reason=expired`, `revoked`, `forbidden` on `/auth/signin`, one sentence, `redirectTo` intact | a bounced operator learns why instead of re-typing a password into what looks like a fresh login | sign-in route, `WithAuth`, the 401 plugin | none | S |
| 5 | **Forced-failure drill per route** — `/dev/components` mounts any route's error with a chosen status (401/403/404/409/429/500/timeout) and asserts frame survival, one alert, filter retention | turns this table into a CI contract rather than a screenshot | dev gallery | fixtures only | M |

## 6. Acceptance criteria

1. For all 51 dashboard routes, a failing primary read — suspense or plain — leaves that route's `PageHeader` and the Signal Rail in place and puts the error in the body. Fails today on `/projects` (suspense throw) and the four routes that return an error deck before their header.
2. A route-level throw yields exactly one `role="alert"`, focus inside it on the `h1`, one copyable digest, and Try again refetching in place with `window.location` unchanged.
3. With `?status=failed&sort=age&page=3` applied, failing the refetch and pressing Retry leaves filters, page number and scroll intact.
4. A table with rows whose refetch fails shows one amber "refresh failed" line and keeps the rows; no table shows stale rows as current.
5. A mid-session 401 lands on sign-in with a reason sentence and returns to the exact URL including query string; a gate-level 403 lands on a page naming the missing capability and offering Request access.
6. A failed "Save changes" renders the sentence inside `FormSaveBar` and keeps the section open with the typed values.
7. A 404 renders `Missing` (neutral, no alert, no siren) on every entity route; a 403 on `/settings/*` renders `Denied` naming the role; neither confirms an object exists.
8. No error surface renders a stack frame, a non-domain `error.message`, or a typed code in the body; the digest is the only correlator and it is copyable.
9. Offline renders one in-flow row inside the page flow (never over the header), announcing once; `role="status"` goes from 49 to 1.

## Cross-slice notes

- **wave-4 25/26** own the states this slice triggers; the `min-h-[60vh]` error decks share their geometry debt with the empty decks.
- **28** owns capability and role naming — defect 6 is its data. **32** owns toast/bell surfaces; §3(7) constrains its dedupe design.
- **16** owns auth screens; feature 4 attaches to sign-in, and `/auth/error` is already deleted by settled `REWORK` §2.2.
- **36** owns focus order: `RouteError` never moves focus, which `PageErrorState` already does (`autoFocusRetry`).
