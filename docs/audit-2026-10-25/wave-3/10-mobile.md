# 10 — Mobile & on-call

> The console has a push transport, a dispatcher, an approvals contract and an attention queue — but no service worker, no approval event, and no route-backed approval sheet. The pager cannot page, and the decision it pages for cannot be linked. Wave 3 builds the loop, not a smaller dashboard.

## 1. Modern direction

**The phone is the pager.** One person, awake, away from a desk, sixty seconds to decide. Three verbs: **glance** (is the platform up?), **decide** (approve, retry, rollback, stop), **acknowledge** (seen, snoozed, handed to tomorrow). A surface serving none of them is refused, not shrunk.

The visual idea is an **incident instrument**: near-black chrome, one saturated status per row, tabular numerics for time and duration, hairline dividers, no decorative motion. Readable at 2 a.m., arm's length, on a lock screen, in a tunnel.

### Touch and density model

Two independent axes: **layout by width, target by pointer**. A 1024px tablet is still a split view and still gets 44px targets; a 375px phone gets cards and a page scroll, never a 0-height table.

| Axis | Rule |
|---|---|
| Layout | base one column; `md` 768 rail→drawer + card→table; `lg` 1024 splits and authoring |
| Target | `pointer: coarse` → min 44×44 CSS px, 8px apart; fine pointers keep 24–32px |
| Type | 16px inputs (iOS zoom), 13px meta, body ≤70ch, `tabular-nums` for time |
| Density | comfortable default; `data-density="compact"` for log toolbars only |
| Motion | 120ms opacity/translate; `prefers-reduced-motion` removes it; no shimmer |
| Colour | status is the only saturated thing; dark-first, auto theme; ≥4.5:1 text |

The one new primitive: a `coarse` variant plus `--tap-min: 2.75rem` in `vendor/packages/ui/src/styles/globals.css`. Hit area grows; painted density does not. Per-page `h-8` overrides are deleted, not tuned — that is how drift started.

**The 60-second budget**: first state ≤3s on 4G, primary action ≤2 taps, pending decision ≤60s notification→result. A job that cannot meet it is refused with an escape hatch.

## 2. Page organisation

### Jobs that must work

| Job | Route | Phone projection | Guarantee |
|---|---|---|---|
| Glance | `/dashboard` | state sentence + queue cards | blocking count, owner, age, one action |
| Work the queue | `/dashboard/operations?type=` | approval/admission/alert cards | one card = one decision |
| Triage | `/deployments`, `/deployments/[id]` | journal cards → run sheet | verb, target, env, time; Retry/Rollback |
| Read an incident | `…/services/[id]/logs`, `/deployments/[id]?tab=logs` | log reader | newest on open, level filter, copy |
| Stop bleeding | `/docker/containers`, `[id]?tab=logs` | container cards + actions sheet | start/stop/restart, named confirmation |
| Check the fleet | `/nodes`, `/nodes/[id]?tab=overview` | fleet cards, failed/draining first | state + capacity sentence, no table |
| Admit a node | `/dashboard/operations?type=admission` | admission card + sheet | approve/deny with token detail |
| Secure the account | `/settings/security`, `/settings/sessions` | read + revoke | passkey and session revoke |
| Analytics read | `/analytics` | ≤12 buckets as rows | range select, text equivalent |

### Surfaces that refuse (and say so)

One `RequiresDesktop` branch, server-rendered below 1024px. The notice names the reason, gives a copyable URL and, where one exists, the exact command.

| Route | Why |
|---|---|
| service/project `configuration/**`, `environments/[id]` | authoring, dirty-guard, partial save |
| `settings/{users,roles,secrets,integrations,node}`, project settings | destructive or credential-bearing |
| `setup?step=` | six-step wizard; phone shows progress + LAN URL only |
| `/docker/images` pull/tag/push, `/docker/storage` mutations | no contract yet; absent |
| `/network/dns` record edit, lane apply | a typo is an outage |
| `/dashboard/docker/shell` (target: deleted) | no PTY; a soft keyboard over a command box |

### Card tables

One data source, two renders, family declared at the call site — never a column-count heuristic. Below `md` the list form is emitted and the table is `display:none`, so no duplicate tab stops and no hydration flip.

- **A — entity** (nodes, containers, services, users, projects): name link, status, ≤3 facts, one primary action, one `⋮`. 44px row, 13px meta.
- **B — journal** (deployments, audit, activity, approvals): verb + target + status; facts env/started/actor. Details open a sheet, never a clipped column.
- **C — inspector** (layers, CVEs, replicas): no cards; labelled focusable scroll region inside the sheet, sticky first column, edge fade.
- **E — chart** (analytics): ≤12 buckets as rows plus the `sr-only` table.

### Sheets

One overlay level. Every detail is a route (`?approval=`, `?deployment=`, `?container=`), so a notification, a shared link and the back button land in the same place. Base `h-dvh` below `md`, `calc(100dvh-4rem)` above, `viewport-fit=cover` and `interactiveWidget: 'resizes-content'`; no `vh`. Header `sticky top-0`, body `min-h-0 flex-1 overflow-y-auto overscroll-contain`, footer `sticky bottom-0` with `pb-[max(1rem,env(safe-area-inset-bottom))]`. Close is always 44px; back closes the sheet before leaving the page. File preview is a step (`?file=`), never a second dialog.

### Logs

The phone log is a **reader**, not a console. Wrap on, newest at the bottom, follow on by default, level filter over `line.status` at the top, one `Pause` pill when follow is off, tap a line to select and copy. Toolbar ≤2 rows at 375px: replica + view. Download becomes "share link"; font stepping and stream badges leave the phone. Desktop keeps the full `LogConsole`; the phone is a mode of the same organism.

### Approvals

The card shows the exact action being authorised — permission, scope, `actionHash` digest, requester, reason, expiry, "1 of 2" — because that is what the approver consents to. Approve is primary; deny is not lesser and is never in a menu. Both name the object, then require a passkey step-up. No passkey means "set up on this phone", not a bypass.

### Quick actions

Per-card, thumb-reachable: `⋮` opens one sheet of `ActionDef` rows from the shared registry (`CONTAINER_ACTIONS`, `DEPLOYMENT_ACTIONS`, `NODE_ACTIONS`). Start/stop/restart/logs/details live there, never in the page header. Confirmation level comes from the action, not the sheet.

### The on-call flow, notification → decision

1. **Buzz.** Push for `deployment.failed`, `service.down`, `node.down`, plus the missing `approval.requested` and `approval.expiring`. One notification per incident per resource — the dispatcher already dedupes by incident key.
2. **Lock screen.** Title = subject + state; body = one consequence ("api · prod failed 3m ago"). No counts, no digest.
3. **Tap.** `notificationclick` opens `PushNotification.url` verbatim; the SW focuses an existing client and navigates, never a second tab.
4. **Cold start.** Session cookie; an expired session goes to passkey sign-in and returns to the same URL. The deep link survives authentication.
5. **Subject sheet.** Header (subject · env · status · time), one state sentence, one primary action, then evidence. Not a table.
6. **Evidence.** Last ~40 lines at Error, one tap to expand; "copy diagnostics" puts route + digest on the clipboard for the incident channel.
7. **Decide.** Approve/deny, passkey prompt, await the server. Optimism is banned: a decision that did not commit must look like one.
8. **Result.** Row leaves the queue, audit line appears, next item one tap away. The notification closes by tag so the shade keeps no solved incident.
9. **Hand off.** Snooze 15m/1h/tomorrow (`attention` snooze exists, keyed by fingerprint so a recurrence reopens). No "assign to me": there is no assignment API, and a fake owner is worse than none.

Honest gaps: no service worker is registered, so `PushNotificationSettings` throws "Service worker not registered" (`apps/web/src/components/push-notifications/PushNotificationSettings.tsx:139`); approvals are absent from `NOTIFIABLE_EVENT_TYPES` (`apps/api/shared/src/core/modules/notifications/types.ts`); the approval sheet is `useState`, not `?approval=` (`apps/web/src/app/dashboard/operations/inbox-view.tsx:344`). All three must land before the flow exists.

### PWA and offline reads

The manifest is still template junk (`"Next.js NestJS Turborepo Template"`, `start_url: "/"`). Fix it: Deployer, `/dashboard`, standalone, token colours, shortcuts Inbox / Deployments / Nodes.

One service worker, no Workbox: `push` renders, `notificationclick` routes, navigations fall back to `/offline`. The app — not the SW — owns the read snapshot: last attention queue, last failed deployments, last opened log tail, per-user key, 24h TTL, purged on sign-out and any 401. Airplane mode shows it behind an "As of 14:32 · Retry" band. No mutation queue, ever: an approve or rollback offline fails inline with its reason; replaying a decision hours later is an outage with a receipt.

## 3. Destructive actions

Remove from the phone projection; desktop keeps what earns its keep.

| Desktop-only pattern | Why it fails on a phone | Replacement |
|---|---|---|
| `overflow-x-auto` as the read strategy | clipped columns are invisible and unfocusable | card family A/B |
| 4–6 header buttons | unreachable one-handed, unlabelled at 375px | one primary + `⋮` sheet |
| hover-revealed row actions | touch has no hover | always-visible `⋮` |
| master-detail at `md` | 640–767 is neither phone nor desktop | splits at `lg` only |
| `85vh`/`vh` overlays | keyboard and chrome clip the footer | `dvh` + sticky footer |
| nested dialogs | back closes the wrong layer | one route-backed sheet |
| `⌘K` / `g d` hints | no keyboard, wasted pixels | 44px search icon → palette |
| multi-select + bulk bar | long-press is undiscoverable | per-card actions |
| 8–12 tab strips | active tab off-screen | 4 tabs max, scrolled into view |
| inline edit + sticky save bar | authoring was refused | read-only + desktop escape |
| terminal input | soft keyboard covers the prompt | refusal + `docker exec` |
| unlabelled icon controls | glyphs are not a language | label or `aria-label` |
| custom pull-to-refresh | fights inner scrollers | browser reload + Retry |
| >30-bucket charts | 1.6px bars are a smear | ≤12 rows + text equivalent |

Also delete: `[&>button]:hidden` and the 18rem rail fix, the four second `overflow-x-auto` wrappers, `whitespace-nowrap` on `TableCell`, the nine `hidden sm:*` information masks, and the template manifest content.

## 4. New features & actions

| # | Capability | Value | Surface | Data/API | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | `CardTable` projection (A/B) | every must-work list usable at 375px | UI + list pages | none | M | family descriptors |
| 2 | `RequiresDesktop` wall | refusal instead of a broken editor | shell + refused routes | none | S | `lg` breakpoint |
| 3 | Quick actions sheet | lifecycle control in one thumb | container/service/deployment cards | existing mutations | S | `ActionDef` |
| 4 | Mobile log reader | read an incident without pinching | logs + run detail | `line.status` exists | S | one `LogConsole` |
| 5 | On-call approval sheet | the decision the pager exists for | `/dashboard/operations?approval=` | decide + passkey exist | M | route-backed sheet, passkey RP |
| 6 | Real push loop | a notification actually reaches the phone | SW + dispatcher | `approval.*` events | M/L | SW registration |
| 7 | Installable PWA + read snapshot | status and last log in a tunnel | shell + app cache | none | M | SW, per-user key |
| 8 | Defer / next-item cursor | triage a queue without re-reading it | inbox cards | `attention` snooze exists | S | inbox v2 |

Not proposed: offline approvals, remote terminal, push inline reply, escalation policies (no scheduler), mobile configuration authoring.

## 5. Implementation plan

**P0 — contract and refusal.** `coarse` variant + `--tap-min` in `vendor/packages/ui/src/styles/globals.css`; hit areas in `button.tsx`, `checkbox.tsx`, `select.tsx`, `tabs.tsx`, `dropdown-menu.tsx`; `RequiresDesktop` for the route table; delete the `sm:*` masks. Exit: 375×667 every target ≥44px; refused routes mount no input.

**P1 — shell and sheets.** `apps/web/src/app/layout.tsx` viewport + real manifest; `dialog.tsx` sheet only; header below `sm` (back, breadcrumb, bell, search); rail close. Exit: no `vh`; one overlay level; back closes.

**P2 — lists and logs.** `table.tsx` region/fade/nowrap; `CardTable` + family descriptors; migrate A and B; one `LogConsole` mode with level filter and copy. Exit: no page-level horizontal scroll at 375px; log toolbar ≤2 rows.

**P3 — the pager.** `apps/web/public/sw.js` (push + notificationclick + offline); register at `/`; add `approval.requested` / `approval.expiring` to `apps/api/shared/src/core/modules/notifications/types.ts` and emit from the approval service; route-back the approval sheet as `?approval=`; passkey step-up on decide. Exit: cold start → decision ≤3 taps, stamped result visible.

**P4 — offline and hand-off.** Per-user snapshot module (24h TTL, purge on sign-out/401), stale band, install shortcuts, snooze + next-item cursor. Exit: airplane mode shows last data with "As of"; offline decide fails inline.

## 6. Acceptance criteria

1. At 375×667 every must-work route shows name, state, environment, time and one action; the page never scrolls horizontally.
2. On any coarse pointer, including a 1024px tablet, every interactive element is ≥44×44 CSS px and no action requires hover or a long press.
3. Every sheet is route-backed: a shared `?approval=`/`?deployment=` link restores it, back closes it, and no route opens two overlays.
4. Below 1024px the refused routes mount no editor, terminal or credential input and show a reason plus a copyable escape.
5. Logs open at the newest line; the level filter is ≤1 tap; toolbar ≤2 rows at 375px; tapping a line copies it.
6. Push: Chrome Android installs the PWA, receives one notification for one incident, and tapping it opens the exact subject; a solved incident closes it.
7. Approval: cold start from notification to stamped decision ≤60s and ≤3 taps; the decision requires a passkey on that device; offline it fails inline and queues nothing.
8. Airplane mode renders the last snapshot behind an "As of" band; no control appears to succeed until the network answers.
9. At 320px and at 375×340 (landscape, keyboard open) sheet footers and the log input stay visible.

## Cross-slice notes

- **08 states**: the offline band and stale timestamp are one shared state, not a mobile-only banner.
- **20 logs**: phoneness is a mode of the single `LogConsole`; do not fork it.
- **27 operations**: the inbox is the on-call home; the approval sheet belongs to that slice, this one fixes only its route and step-up.
- **05/11 navigation**: no bottom nav. The header bell is the one-tap path to the queue; a bottom bar would duplicate the rail and palette.
- **40 fleet at scale**: the phone needs failed/draining filters, not fleet paging.
- **09 accessibility**: 44px targets and visible focus are the same layer; build them once in the UI package.
