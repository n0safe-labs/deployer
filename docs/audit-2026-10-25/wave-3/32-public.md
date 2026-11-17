# 32 — Public surfaces: invite, device, appliance console, 404

Baseline: wave 2 shipped the session-router `/` (`app/page.tsx`), the `(app)`
landing is gone, invite/device are server wrappers with metadata and humanised
device scopes, and the appliance no longer renders raw hex. What remains is four
independently built frames, one leaked contract, and a 404 that still guesses who
is looking at it. No public shell was actually extracted: `PublicShell`,
`InstallStrip` and `ReachPointList` do not exist in the tree.

## 1. Modern direction — “the quiet gate”

These are the only pages a person sees when they have no console, no session, or
no working app. The direction is a **ceremony**, not a product page: one column,
one decision, one exit. Nothing here sells, and nothing here claims an action the
install cannot perform.

- **Frame.** One centred column, `max-w-[26rem]`, 24px gutters, vertically
  centred above 720px and top-aligned on phones. No card-on-card, no shadow, no
  gradient. A single hairline `border-border/60` and radius 12px define the
  surface; elevation is reserved for the appliance’s destructive confirm.
- **Type.** Brand mark is a 20px wordmark with an `aria-hidden` glyph. The `h1`
  goes from today’s `text-sm font-medium` to **24px/1.25, 600, tracking-tight**.
  Body 14px/1.55, hints 12px. Codes, hostnames, versions and tunnel ids are
  `font-mono text-xs` — never prose.
- **Colour.** Semantic tokens only: `text-status-live|pending|danger`, dot plus
  label, never colour alone. No raw hex, no `*-300` steps, no mode-coloured
  patch rows. The appliance stops being a second visual language.
- **Density.** One blank line between groups, 8px between label and input, 16px
  between sections, 24px before the footer rule. Mobile: the footer liveness
  notice stays above the fold; the identity line may wrap to two rows.
- **Motion.** 120ms/8px rise on phase change (`checking → ready → done`),
  `prefers-reduced-motion` renders the end state. The status dot pulses only
  while `supervisorState` is `converging|pending`; steady otherwise.
- **Trust.** Every sentence is either a fact the page can prove (hostname,
  version, code, scope, expiry) or an instruction to a human (“ask the
  administrator who invited you”). No mail verbs, no marketing claims.

## 2. Page organisation

Four routes, four jobs, no new page. What changes is that they share a frame.

| Route | Job | Action |
|---|---|---|
| `/invite?token=` | prove the token, name the account and role, set password, sign in | keep; mount `PublicShell` |
| `/device?user_code=` | approve one CLI/agent request as *this* account | keep; `PublicShell`, scope review stays |
| `/manage/web-app` | appliance state and lifecycle when the app may be down | keep URL; `PublicShell` |
| `/auth/*` | sign in / recover (slice 31) | keep; `PublicShell` body replaces `auth/layout.tsx` |
| 404 (`app/not-found.tsx`) | tell a stranger the address is wrong and offer the one useful exit | keep; `PublicShell`, session-aware action |

`/manage/web-app` keeps its **own frame** for one real reason: the console shell
is the thing that may be broken when you need this page. That is an escape
decision, not a design-system fork — it uses the same `PublicShell`, `PageHeader`,
`StatusBadge` and tokens as the other three. The URL cannot move; Traefik and the
API HTML fallback both bind it.

Device approval and invitation acceptance are the two halves of one protocol
(“someone or something is asking to act as you”). They read as two views of one
gate: same width, same `h1` size, same footer rule, same single exit.

## 3. Destructive actions

| Delete | Why / evidence | Replaced by |
|---|---|---|
| Duplicate `<main>` wrappers in `invite-view.tsx:141-145`, `device-view.tsx:316-320`, `web-app-view.tsx:77-96` | Three copies of the same landmark and gutter; the shell exists so A1 is fixed once | `PublicShell` |
| `AdministratorsOnly` private `<h1>` (`web-app-view.tsx:147-172`) | Second shell/heading inside a page; duplicates the fallback header | `PublicShell` + `PageHeader` |
| `PatchRow` mode colouring (`web-app-view.tsx:115-144`) | Keeps the patch-panel metaphor and a second status vocabulary | `ReachPointList` (row: dot, mono address, copy, open) |
| 404 `Home.Link` and unconditional “Sign in” (`not-found.tsx:20-30`) | `Home` is gone; a signed-in operator is told to sign in, a stranger is routed through auth to `/dashboard` | session-aware primary action |
| Public `indicators` in `health.check` (`packages/contracts/health/modules/health/check.ts:36-42`) | Anonymous callers receive indicator names, `message`, `reason`, `detail` | `{status, service, version, timestamp}` |
| Public reach points in `managedWebStateOutputSchema` (`platform.contract.ts:81-97`) | `webHostname`, `customOrigin`, `tunnel` answer to anyone who guesses the URL | public state keeps `{enabled, healthy, supervisorState, external}`; admin-only `access` read |
| Hardcoded `v1.0.0` (`packages/ui/src/components/setup/setup-wizard.tsx:378`) and `next.config.ts` with no version export | A wrong version is a support hazard on a self-hosted appliance; two sources disagree | one build-derived version source |
| “from the emailed link” comment (`auth/reset-password/page.tsx:32`) | There is no mail transport (`AUTH-015`); the comment teaches the wrong product | copy owned by the trust table (slice 31) |
| Offline page, service worker, `/~offline` | Already absent; keep it that way — no public route may cache authenticated HTML | nothing |

No second invite dialog, no third device list, no “resend invitation” button, no
public status page. Those jobs belong to slices 45, 44 and the API.

## 4. New features & actions

| # | Capability | User value | Surface | Data / API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **One public frame** | Every gate looks like the same install; one landmark and one `h1` per route, fixed once | `PublicShell` (brand, main, `h1` slot, footer slot) | none | S | slice 31 layout |
| 2 | **Install identity strip** | A locked-out operator can state “host X, web 1.4.2, api 2.4.0” and the support thread starts solved | sign-in footer | add `version` to `healthCheckOutput`; `NEXT_PUBLIC_VERSION` + `NEXT_PUBLIC_BUILD_SHA` from `next.config.ts` | S | contract + build var |
| 3 | **Liveness with an honest failure** | “The API is degraded” instead of “wrong password”; no indicator names leak | sign-in footer, anonymous | `health.check` polled every 30s while visible; degraded/unknown renders the notice, API down renders “status unavailable” | S | #2 contracts |
| 4 | **Invitation ceremony that survives** | Token stripped after read, “checking” never flashes the invalid state, email and role shown before the password, confirm + reveal, Enter submits | `/invite` | none new (`invite.check` / `invite.validate` exist) | S | `useUrlToken` (31) |
| 5 | **Device approval with a scope contract** | “Can trigger deploys · expires in 9 min · client 8f2a…” and, after approval, a link to revoke it | `/device` → Settings → Sessions | device GET already returns `client_id`, `client_name`, `scope`, `status`; add `expires_in` | S/M | slice 44 sessions UI |
| 6 | **Anonymous-safe appliance** | Stops publishing the tunnel hostname to anyone who guesses the URL | `/manage/web-app` | split public `state` from admin `access` (reach points); UI shows reach points only to admins meanwhile | S | platform contract |
| 7 | **One session-aware 404** | A stranger gets “Sign in”; a signed-in operator gets “Command center”; neither is sent to a page they cannot see | `app/not-found.tsx` | `getSessionFromCookie()` in the server component | S | #1 |
| 8 | **Trust copy table** | No public surface can say “sent”, “emailed” or “check your inbox” while no transport exists | `lib/public/copy.ts` + invite/device/appliance/disclaimer text | none (static strings, one owner) | S | none |

Owned elsewhere, do not duplicate: invitation creation and the copyable link
(slice 45), session/device revocation (44), auth error copy (31), setup version
and wizard footer (30). This slice owns only the recipient side and the console’s
public frame.

## 5. Implementation plan

1. **Shell first (PR 1).** Add `apps/web/src/components/public/PublicShell.tsx`
   (skip link, `<main id="main-content" tabIndex={-1}>`, `PageHeader` slot,
   footer slot, `max-w-[26rem]`). Mount it from `app/auth/layout.tsx`, then from
   `/invite`, `/device`, `/manage/web-app` (replacing `ConsoleShell`), and from
   `app/not-found.tsx`. Delete the three local `<main>` wrappers and
   `AdministratorsOnly`’s heading. Done when each route renders exactly one
   `<main>` and one `h1`.
2. **Copy (PR 1, same change).** Add `lib/public/copy.ts` exporting the invite,
   device, appliance and 404 strings, including the prohibited-claims note. Point
   all four surfaces at it; remove the reset-password “emailed link” comment.
   Done when `rg -i "sent|emailed|inbox"` under `app/invite`, `app/device`,
   `app/manage` returns no delivery claim.
3. **Invitations (PR 2).** Replace the `useState(readToken)`/effect pair with the
   shared `useUrlToken` + `TokenGate`; strip the token with
   `history.replaceState`; add `<form onSubmit>`, `PasswordInput`, a confirm
   field and `aria-describedby` on the hint. Invalid state names the inviting
   administrator and offers no resend control. Done when Enter submits and a
   reload on a valid link never paints “cannot be used”.
4. **Devices (PR 2, same change).** Wrap the code field and actions in
   `<form>`; keep review-before-approve; render expiry and client id; after
   approve or deny render one exit (“Review devices” → Settings → Sessions when
   the route exists, otherwise “Back to dashboard”). Done when Deny is reachable
   before review and a processed code never offers Approve.
5. **Status and version (PR 3).** Narrow `healthCheckOutput` and gate the
   indicator list behind the health operator role; add `version`; expose
   `NEXT_PUBLIC_VERSION`/`NEXT_PUBLIC_BUILD_SHA` from `next.config.ts` and use
   the same source in the setup footer. Build `InstallStrip` (hostname from
   `location.host`, versions from build + payload, dot + label, 30s poll,
   “status unavailable” on failure) and mount it in the sign-in footer only.
6. **Appliance (PR 4).** Split `managedWebStateOutputSchema`; add the admin
   `access` read; replace `PatchRow` with `ReachPointList` (copy + open per row);
   use `PageHeader`/`PageFrame` with identical props for the fallback; explain
   external mode beside the disabled controls. Done when an anonymous response
   contains no hostname, origin or tunnel id, and the fallback header equals the
   loaded header.
7. **404 (PR 4, same change).** Add `metadata.title = 'Not found'`; choose the
   primary action from the cookie session; add the install identity line; remove
   `Home`. Done when signed-out 404 → `/auth/signin` and signed-in 404 →
   `/dashboard`.

## 6. Acceptance criteria

1. `/invite`, `/device`, `/manage/web-app`, every `/auth/*` route and the 404 each
   expose exactly one `<main id="main-content">` and one `h1`; the a11y spec has
   no `it.fails` covering them.
2. Invite: server HTML shows “Checking the link…”, never the invalid card; the
   token is removed from the address bar after it is read; the invalid state
   names the inviting administrator and offers no resend action.
3. Device: Enter submits the code, `abcd 1234` normalises to `ABCD-1234`, the
   acting account, client and scope sentence appear before Approve, the requested
   expiry is stated, and Deny works before review.
4. An anonymous `health.check` response contains no indicator name, `message`,
   `reason` or `detail`; an anonymous `getManagedWebState` contains no hostname,
   origin or tunnel id.
5. The sign-in footer states hostname, web version and API version from a single
   build source; when the API fails it renders “status unavailable”, never a
   healthy dot, and never an indicator name.
6. `/manage/web-app` renders with semantic tokens only (no `#hex`, no `*-300`,
   no `emerald|amber|red|sky`) in both themes; its PPR fallback header and the
   loaded header share props and height.
7. No public surface claims an email was sent, and no public route caches an
   authenticated response.

## Cross-slice notes

- 31 owns `AuthShell`/`TokenGate`/error copy. This slice consumes them; it does
  not grow a second token reader.
- 30 owns the version source and wizard footer. #2 depends on that landing first.
- 44 owns Sessions. #5’s post-approval link stays “Back to dashboard” until that
  route exists; do not ship a dead link.
- 50 owns `PageFrame` semantics. The appliance fallback must not reintroduce
  `role="status"` on a static header.
- Open: may an anonymous visitor see the build sha (support value vs
  fingerprinting)? Default here is hostname and versions yes, indicator detail
  no; move versions behind sign-in if the install is internet-exposed.
