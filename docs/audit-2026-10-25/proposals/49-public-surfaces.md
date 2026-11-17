# 49 — Public surfaces redesign

## Verdict

A private console has no audience for a landing page. Today the one page served without a session is a five-card
marketing site (`app/(app)/page.tsx:78-117`) with a rainbow icon grid (F15), a session-blind "Sign in" button
(`:67-71`, #11-04), and a nav bar whose every item nests a `<button>` inside an `<a>` (A11). It exists only because
the group layout needs a child — and it is the *only* child (`app/(app)/layout.tsx:21-28`), so the public shell, its
provider and `MainNavigation` exist to render it.

Everything else public is a good flow in the wrong frame: `/invite` and `/device` are centred cards with no `<main>`
and no `h1` (A1), `/invite` reads its token inside a `useState` initializer so the server paints the failure state
(#11-15), `/device` reads `user_code` the same way and flashes an empty field (`device/page.tsx:63-66`), and neither
submits with Enter (#11-06). The appliance console is a *fourth* visual language — raw hex LEDs, `*-300` text, a
patch-panel metaphor (`manage/web-app/web-app-view.tsx:69-148,262-267,333-339`) — behind an anonymous state read
that publishes the tunnel hostname (`platform-managed-web.controller.ts:29-41`). `/~offline` is unreachable: no
service worker is ever registered (`src/app/sw.ts` is compiled by nothing; `next.config.ts` has no Serwist plugin),
so it is 42 lines of dead UI whose only control reloads (S-12).

The job: **tell the operator which install this is, whether it is healthy, which build it runs, and let exactly one
person in.** No second job, no product pitch, no public status site.

## Target design

### The rule

`/` is a router, not a page. It has no UI: signed in → `/dashboard`, signed out →
`/auth/signin`. Everything a stranger needs (install identity, liveness, the
consequence of a degraded API) lives in the sign-in card's footer, where a locked
out operator already is. This deletes a whole surface instead of redesigning it,
and removes the class of bug in #11-04 permanently.

Four public surfaces remain, each with one job:

| Route | Job | Session |
|---|---|---|
| `/auth/*` | sign in / recover (proposal 47) | anonymous |
| `/invite?token=` | prove the token, set name + password, sign in | anonymous, token |
| `/device?user_code=` | approve a CLI/agent request as *this* account | required |
| `/manage/web-app` | appliance ops when the app itself may be down | state public, actions admin |

No public navigation. No docs link, no "Home", no sign-up. A security ceremony
should not offer an exit.

### Wireframes

`/auth/signin` (47's card, plus the 49-owned footer):

```
┌──────────────────────────────────────────────┐
│  ◆ Deployer                                  │
│  h1  Sign in to Deployer                     │
│  [ email ] [ password 👁 ]                   │
│  [              Sign in              ]       │
│  No account? Ask an administrator.           │
│  ──────────────────────────────────────────  │
│  deploy.internal.example · 7f3c2a1           │
│  api 2.4.0 · web 1.4.2                       │
│  ● Healthy · checked 12 s ago        (status)│
│  ! Platform reports a problem. Sign-in may   │
│    fail until it clears.             (status)│
└──────────────────────────────────────────────┘
```

The footer is 12px `text-muted-foreground` (7.40:1 light / 9.15:1 dark, 13 table), not a card, and sits below 47's
session-lifetime line. Mobile: the identity line wraps to two rows; the notice stays above the fold. When
`status !== 'up'` the dot and label change together (never colour alone, F2), and the notice is the only
`role="status"` on the page.

`/device` (content owned here; chrome by 47):

```
┌ Approve device access ───────────────────────┐
│  acting as  Ada Lovelace · ada@example.com   │
│  Device code [ ABCD-1234 ]  Shown on device. │
│  ┌ after Review ───────────────────────────┐ │
│  │ Deployer CLI (client 8f2a…)             │ │
│  │ Will be able to: read projects,         │ │
│  │ trigger deploys                         │ │
│  └─────────────────────────────────────────┘ │
│  [ Review request ]  [ Deny ]                │
│  → after review: [ Approve device ]          │
└──────────────────────────────────────────────┘
```

`/manage/web-app`:

```
┌ Deployer · Web appliance ─────────────────────────────────┐
│ Managed Web App                         [● Enabled]       │
│ One URL. Traefik serves this page while the app runs, and │
│ the API's own console when it stops.                      │
│ ┌ Reach points ─────────────────────────────────────────┐ │
│ │ ● PLATFORM  web.example.com                [Copy] [↗] │ │
│ │ ● CUSTOM    ops.example.com                [Copy] [↗] │ │
│ │ ● TUNNEL    ab12.trycloudflare.com         [Copy] [↗] │ │
│ └───────────────────────────────────────────────────────┘ │
│ Reconciler converged ●   Health healthy ●   Mode managed  │
│ [Disable] [Force restart]                                 │
└───────────────────────────────────────────────────────────┘
```

Same tokens, same `StatusBadge`, same `PageHeader`, one column. It keeps its own shell (not the dashboard rail) for one
real reason: the dashboard shell is the thing that may be broken when you need this page. That is a shell decision,
not a design-system fork — the appliance stops being a second visual language.

### Page inventory

| Current | Target | Action |
|---|---|---|
| `app/(app)/page.tsx` | `app/page.tsx` (redirect only) | **delete the page**; replace with a server redirect |
| `app/(app)/layout.tsx` | — | **delete** (only child was the landing page) |
| `components/navigation/MainNavigation.tsx` | — | **delete** (only consumer was `(app)`; A11 disappears with it) |
| `utils/providers/SessionHydrationProvider.tsx` | — | **delete** (only wrapped `MainNavigation`) |
| `/invite` | `/invite` | keep route; mount the public layout; `TokenGate`; recipient-side copy |
| `/device` | `/device` | keep; public layout; form + client/scope content |
| `/manage/web-app` | `/manage/web-app` | keep URL (Traefik + API fallback reference it); restyle |
| `(internal)/~offline/**` | — | **delete** (also proposed by 50, `:158`) |
| `app/sw.ts` | — | **delete** unless push ships first (see below) |
| `app/not-found.tsx` | same | keep; public shell, correct links, `metadata.title` |

### Component inventory

- **Extract** `PublicShell` — wordmark, `<main id="main-content" tabIndex={-1}>`, one `h1` slot, optional footer. This
  is 47's `app/auth/layout.tsx` body; mount it from `/invite`, `/device` and the 404 as well, so A1 is fixed once.
- **Extract** `InstallStrip` — client component; `health.check` every 30 s while visible; renders hostname (from
  `location.host`), web version/build from the build, API version from the payload, and the liveness dot.
- **Extract** `ReachPointList` — replaces `PatchRow`; `StatusDot` + mono address + `CopyButton` + external link.
- **Reuse** `StatusBadge`/`StatusDot` (`components/dashboard/status.tsx:238-305`), `CopyButton` (05 N-16),
  `PageHeader`, `Alert`.
- **Delete** `FeatureCard`, `Led`, `PatchRow` mode colours, `NavSkeleton`, and `AdministratorsOnly`'s private
  `<main>`/heading (it becomes shell + copy).

## Destructive actions

| Delete | Why / evidence | Risk / prerequisite |
|---|---|---|
| `app/(app)/**` (page 133, layout 56, route.info) + `MainNavigation` (151) + `SessionHydrationProvider` | Marketing on a private console (#11-04, F15); nav nests buttons in links (A11); the group exists only for this page | `/` must redirect before deletion; `not-found.tsx:28` references `Home`; run `dr:build`. 47 already plans the redirect (`proposals/47:145`) |
| `/~offline` page + layout + route.info | Unreachable (no worker registered), reload-only, never listens for `online` (S-12, `12:29`) | 50 ships `OfflineBanner` + cached reads first; no page replaces it |
| `app/sw.ts` + `service-worker.test.ts` + `serwist`/`@serwist/turbopack` deps | The worker is built by nothing (no plugin in `next.config.ts`, no route handler); it has no `push`/`notificationclick` listener (`sw.ts:8-15`), so even if registered it cannot show a notification. `PushNotificationSettings` awaits `navigator.serviceWorker.ready` (`.tsx:97`) and therefore never resolves | **Cross-slice:** 44 must remove/disable the push setting in the same release (guardrail 2). If push is funded, invert this row: wire the worker with a real `push` listener and cache only build assets |
| `Led` hex map + `PatchRow` mode classes + `text-emerald-300`/`text-red-300`/`text-amber-300` | Light-theme contrast ~1.5–2:1 and a second status vocabulary (#11-10, F10, A14) | Replace with `StatusDot`/`StatusBadge` first; no visual regression test exists, so check both themes by hand |
| `AdministratorsOnly` private `<main>`/`<h1>` (`web-app-view.tsx:151-173`) | A second shell inside a page; duplicates landmarks (`PageFrame` fallback already renders a header, `page.tsx:30-38`) | Compose `PublicShell` + one `Alert`; keep the honest "no controls" copy |
| Landing copy | Mostly true today (previews exist: `previews-view.tsx:123-128`); the defect is the genre, not the wording. "Every push can build and ship" presumes webhooks | Do not port any claim without a test behind it — that is how marketing returns |
| Unconditional "Back to dashboard" on 404 (`not-found.tsx:21-26`) | Sends a signed-out stranger through auth to a page they cannot see (S-09) | Primary action becomes `Sign in`; the router handles the rest |

## New features & actions

| # | Capability | User value | Surface | Data / API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Session-router root** | `/` never shows marketing or a stale "Sign in"; one URL always reaches the right place | `app/page.tsx` | server cookie session (`getSessionFromCookie`, used at `manage/web-app/page.tsx:26`) | S | 47's `redirectTo` helper |
| 2 | **Install identity strip** | An operator can say "build 1.4.2, api 2.4.0, host X" without opening the shell — the support conversation starts solved | sign-in footer | **API:** add `version` to `healthCheckOutput` (`check.ts:36-42`); **build:** `NEXT_PUBLIC_VERSION` + `NEXT_PUBLIC_BUILD_SHA` from `next.config.ts` (replaces hardcoded `v1.0.0`, #11-16) | S | contract + build var |
| 3 | **Public liveness + incident notice** | A locked-out operator learns "the API is degraded" instead of "wrong password"; no indicator names leak | sign-in footer (anonymous) | **API:** `health.check` public output shrinks to `{status, service, version, timestamp}`; `indicators` moves behind `requirePlatformRole(HEALTH_OPERATOR_ROLES)` (`health.controller.ts:46-47,74-83`). Until it lands: show only `status`, ignore the array | M | contract change |
| 4 | **Device approval that says what it grants** | "Will be able to trigger deploys" instead of a raw `scope` chip; the code is normalised (`abcd 1234` → `ABCD-1234`) and the review survives a reload | `/device` | **API (nice):** `client_name` + scope descriptions from the device GET; until then humanise the known scope strings locally and show the client id | S/M | 47's shell/TokenGate |
| 5 | **Appliance reach points as a table** | Copy a reach URL, open it, and see one status per point without reading a patch panel | `/manage/web-app` | none for admins — rendering only; the data it needs is the admin-only read in #6 | S | #6 |
| 6 | **Anonymous-safe appliance state** | Stop publishing the tunnel hostname to anyone who guesses the URL | `/manage/web-app` | public `getManagedWebState` returns `{enabled, healthy, supervisorState, external}`; a new admin-only `getManagedWebAccess` returns the reach points (`platform-managed-web.controller.ts:29-41`) | S | contract change; UI shows reach points only to admins meanwhile |

Owned elsewhere, **do not duplicate**: the copyable invitation link and pending list belong to 45
(`proposals/45:135,174`); device/session revocation belongs to 44 (`proposals/44:173`). 49 owns the recipient side of
`/invite` and the approval side of `/device`; it must not grow a second invite dialog or a third device list. There is
no mail transport (AUTH-015), so the link *is* the delivery mechanism: no public or admin surface may say "sent",
"emailed" or "check your inbox" until one exists (F-10).

Rejected: **offline read-only mode.** The console is server-rendered, every route
is session-gated, and caching rendered pages on a shared machine is a data leak;
50 already defines offline as an in-shell banner plus an allow-listed query cache
(`proposals/50:169,201`). No public offline page, no second offline story.

## Implementation plan

**Phase 1 — delete the landing (1 PR).** Delete `app/(app)/**`, `MainNavigation`, `SessionHydrationProvider`, the `Home`
route; then add `app/page.tsx` (redirect to `/dashboard` when the cookie has a session, else `/auth/signin`, never a
chain through middleware). Point `not-found.tsx:28` at `AuthSignin`; add `metadata.title = 'Not found'` (A2). Mount
`PublicShell` in `/invite` and `/device` with 47. Done when `/` has no UI and the a11y spec finds one `<main>` and one
`h1` on every public route.

**Phase 2 — identity and liveness.** `InstallStrip` + build variables; narrow `health.check`; render the notice on
sign-in only. Done when an anonymous response contains no indicator name, hostname or version beyond the declared
fields, and the strip degrades to "status unavailable" when the API is down.

**Phase 3 — the two ceremonies.** `/device`: `<form>`, code normalisation, `aria-describedby` on the hint, review
panel with client + scopes, outcome with one exit (S-09). `/invite`: 47's `TokenGate`; show email/role before the
password; `PasswordInput` + confirm (#11-14); no "request a new link" button when no resend endpoint exists — copy
says "Ask the administrator who invited you" (guardrail 2).

**Phase 4 — appliance console.** `PublicShell`/`PageHeader` + `StatusBadge`; `ReachPointList`; external mode explains
itself beside the disabled controls, not in one 12px line (`web-app-view.tsx:598-603`); `PageFrame` fallback and
loaded header share the same props. Delete `Led`/`PatchRow` colours.

## Acceptance criteria

1. `/` renders no markup: signed in it reaches `/dashboard`, signed out it reaches `/auth/signin`, and no URL
   redirects to a marketing page (#11-04).
2. `/invite?token=…` server HTML says "Checking the link…", never "cannot be used"; the token is stripped from the
   address bar after it is read; the invalid state names the administrator, not a non-existent resend button
   (#11-15, guardrail 2).
3. `/device` submits with Enter, normalises `abcd 1234`, shows the acting account before approval, and lists what
   will be granted in words; Deny is available before review (#11-06, A8).
4. An anonymous `health.check` carries no indicator names or `detail` records, and an anonymous `getManagedWebState`
   returns no hostname, origin or tunnel id.
5. `/manage/web-app` renders in light and dark with no raw hex or `*-300` text; its PPR fallback header equals the
   loaded header (guardrail 5, #11-10).
6. `/~offline` and `sw.js` are not served; no public route caches an authenticated response; the push setting is
   absent until a worker exists.

## Open questions

- May an anonymous visitor see the install's version/build sha? Convenient for support, cheap fingerprinting for
  everyone else. Default here: hostname yes (the browser already has it), versions yes, indicator detail no.
  If the console is internet-exposed, move versions behind sign-in.
- Is `version` one fact or three? Web build, API build and product version can drift on a self-hosted appliance.
  The strip labels them separately; a single product version would need a release manifest the repo does not have.
- Should `/manage/web-app` keep the name "Web Appliance" or adopt the product's "managed web app"? The URL cannot
  move: Traefik and the API HTML fallback both bind it. Rename the title only, or accept the jargon (#11-16).
- Is `/device` reachable from the product at all (a link in account security), or only from the CLI's printed URL?
  Today it is only the latter, which means a denied request has no way to be re-opened from the console.
- Who owns the push setting once `sw.ts` is deleted — 44 removes it, or 49 keeps a dark "not available on this
  install" row? Guardrail 2 prefers absent.
