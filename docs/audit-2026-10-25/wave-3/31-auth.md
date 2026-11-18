# 31 — Auth: the door

Inputs: wave-1 `11-auth-onboarding.md`, wave-2 `proposals/47-auth-suite.md`, `REDESIGN.md`, current
code (`apps/web/src/app/auth/**`, `packages/auth/src/server/auth.ts`, `mail-sink.ts`). No code changes.

## 1. Modern direction — a door, not a lobby

The gate serves 1–20 known operators of one server, mostly desktop, sometimes a phone during an
incident. It has one job: **admit the right person in one gesture, and when it does not, name the
reason and the next step.** Everything else is gone.

**Verdict on today.** Wave 2 landed the structural wins: the auth `layout.tsx` owns `<main>`, `/`
routes by session, `/auth/signup` and `/auth/me` are deleted, `safeRedirectTarget` exists, hints key
off `error.code`. What remains is six variations of a card and four half-finished flows: two token
readers still SSR the empty state (`reset-password/page.tsx:26-38`, `verify/page.tsx:23-47`), the 2FA
branch is local `useState` (`signin/page.tsx:242-313`), provider errors get a dead-end page, and
sign-out does not move the operator (`signoutButton.tsx:13-17`).

**Direction — the instrument-panel door.**

```
┌───────────────────────────────────────────────┐
│ deployer · web.<host> · v0.9.3 · ● api up      │  strip, 12px mono, hairline under
├───────────────────────────────────────────────┤
│ SIGN IN                                        │  eyebrow 11px, +0.08em
│ Deployer                                       │  h1 28px/1.15, weight 560
│ [ ⌘  Continue with a passkey          last ]   │  primary, 48px
│ ─────────────────── or ──────────────────────  │  hairline + 12px label
│ Email address                                  │
│ [ you@example.com                          ]   │  44px, radius 6
│ Password                          Forgot →     │
│ [ ••••••••••                              ]    │
│ ┌ alert slot (reserved, focused on error) ──┐  │
│ │ Too many attempts. Wait a minute.  [code] │  │
│ └───────────────────────────────────────────┘  │
│ [ Sign in                              ] 48px  │
│ ☐ Stay signed in on this device                │  13px
│ ─────────────────────────────────────────────  │
│ No account? An administrator creates one.      │  12px muted
└───────────────────────────────────────────────┘
```

- **Type**: h1 28px weight 560, body 14, labels 13, host/codes 12 mono. No `text-2xl font-bold`
  (`signin/page.tsx:232`), no icon bubble (`:223-230`), no card shadow — one hairline under the strip.
  Accent appears exactly twice (primary fill, focus ring); the liveness dot is the only other colour.
- **Grid**: 380px column, top-aligned at 12vh. Never vertically centred: centring slides the whole form
  when an error appears, and a door does not move when it refuses you.
- **Motion**: 120ms cross-fade; submit swaps its label in place and draws a 2px indeterminate hairline
  on the button's bottom edge. The alert slot animates `grid-template-rows: 0fr → 1fr`, so no state
  causes a layout jump. Reduced motion: instant.
- **Mobile**: same column, 16px gutters, h1 24px, primary 48px, strip keeps host only; passkey stays
  primary — the cheapest admission on a phone.
- **Focus**: the door focuses the first *viable* control — passkey when the last-used cookie says so,
  otherwise email; the alert takes focus on failure and returns it to the offending field on retry.

**Redirect contract — one value, carried.** `returnTo` is validated once (`_utils/redirect.ts:13-24`)
and carried through *every* hop: password, passkey, challenge, magic link, expiry re-auth. Today the
2FA branch keeps it only because it never leaves the component (`signin/page.tsx:168` vs `:201`); a
route split or a refresh loses it. When the door was reached from a protected URL it says so above the
h1 ("Sign in to continue to /projects/api").

## 2. Page organisation — 5 auth routes → 4 (+ invite, device)

| Current | Target | Action | Job |
|---|---|---|---|
| `/auth/signin` | `/auth/signin` | keep; rebuild on `AuthDoor` | admit: passkey, password, magic link if mail |
| `/auth/forgot-password` | `/auth/reset` | **merge** (308) | request a reset link |
| `/auth/reset-password?token` | `/auth/reset?token` | **merge**, second view | set a new password |
| `/auth/verify?token` | `/auth/verify` | keep; shared link gate | state the outcome |
| `/auth/error` | `/auth/signin?error=` | **delete** (301) | one alert, not a page |
| 2FA branch (in-page state) | `/auth/challenge?returnTo=` | **split out** | prove the second factor |
| `/invite?token` | `/invite` | keep; adopt `AuthDoor` | accept an invitation |
| `/device?user_code` | `/device` | keep; adopt `AuthDoor` | approve a device |

Four routes, one shell, one form contract. `/auth/reset` is one job in two states (no token → request;
token → set); two routes for it was the duplication. `/auth/error` exists only for provider redirects
(`lib/auth/index.ts:77`), and an alert on the door finishes that job. Only the challenge deserves a
shareable URL — which is why it becomes one.

**The challenge route.** Better Auth already sets a short-lived two-factor cookie (`auth.ts:451`), so
the page is only a view over server-held state. As a route it survives refresh, back and a phone that
locked mid-flow; today a refresh returns to the password form with a half-authenticated cookie.
Failure stays in place; success redirects to `returnTo`.

**Recovery, honestly.** Without `MAIL_WEBHOOK_URL`
(`apps/api/shared/src/config/auth/mail-sink.ts:16-50`) there is no self-service reset and the UI must
not pretend otherwise: the door's last line is "Locked out? An administrator can issue a temporary
password." The admin side exists (`domains/admin/endpoints.ts:177-183` sets a password and ends
sessions); capability 6 makes it one-time and forced. 2FA recovery codes are shown at enrolment
(`security-cards.tsx:1004-1052`), linked from the door *before* a lockout, never after.

## 3. Destructive actions

| Delete | Why / evidence | Replaced by |
|---|---|---|
| `app/auth/error/**` | A whole route for a redirect failure; its copy table duplicates the sign-in hints (`auth-error-content.tsx:15-31` vs `_utils/dev-only.ts:22-59`) | `?error=CODE` on the door, one copy module, 301 |
| `app/auth/forgot-password/**` | Same job, different view; its `redirectTo` already targets reset (`page.tsx:41`) | `/auth/reset` request view |
| Inline 2FA branch (`signin/page.tsx:242-313`) | Local state for a flow Better Auth already models with a cookie; refresh loses it | `/auth/challenge` |
| `signInErrorHint` in `_utils/dev-only.ts` | Not dev-only, and now a second copy table | one `lib/auth/copy.ts` |
| `readToken()` in `reset-password`, `verify`, `invite` | Three copies, each SSR-ing the empty state | `useLinkToken()` |
| `components/signout/revalidateAll.action.ts` | Revalidates `/` only, fire-and-forget, no navigation, no cache clear | `await signOut` → `queryClient.clear()` → `router.replace()` |

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Passkey is the primary control** — conditional UI on the email field plus the button | One gesture instead of a password; no dead button for accounts without one | door | exists (`auth.ts:430-447`); `autoFill: false` (`passkey-button.tsx:71`) disables the best part | S | — |
| 2 | **Remember this device**, lifetime stated | Answers "how long am I signed in?"; a shared machine can opt out | door | `rememberMe` on `signIn.email`; policy `auth.ts:351-367` (30d, renewed daily) | S | — |
| 3 | **Re-auth sheet on expiry** — keep route and draft, ask only for the factor | Today a 401 silently redirects (`redirect-on-unauthorized-plugin.ts:75-108`) and an API restart signs everyone out (`WithAuth.ts:82-102`) | shell, all protected pages | session-null event; `last_identity` hint; reuse `returnTo` | M | 04, 08 |
| 4 | **Trusted device for 2FA** (skip TOTP here, 30d) | The second factor should not tax a machine you own every session | challenge | `verifyTotp({ trustDevice: true })` | S | — |
| 5 | **Magic link, only when mail exists** | Passwordless for operators who live in email; absent, not broken, without transport | door | new `magicLink` plugin + `sendMagicLink`; add `'magic-link'` to `MailKind` (`mail/index.ts:8`) | L | `MAIL_WEBHOOK_URL`; API change named here |
| 6 | **Admin temporary password** — one-time reveal, forced change, sessions ended | The only recovery path without mail, made explicit end to end | users page + a door set-password view | `admin.setPassword` exists and revokes; needs `mustChangePassword` and sign-in routing | M | identity contract |
| 7 | **Sessions page linked from the door** — this device, last seen, sign out everywhere | "Am I signed in somewhere unexpected?" in one click | `/settings/sessions` (28) | exists: `ActiveSessionsCard` (`security-cards.tsx:329-492`) | S | 28 |
| 8 | **Last sign-in line** — time, address, "not you? sign out everywhere" | Turns a silent admin compromise into something the owner can see | door footer | auth audit sink exists (`auth.ts:460-470`) | S/M | audit read |

Absent by decision: SSO/OIDC/SCIM (deferred by `authz-authn-design.md`), GitHub unless both env vars
are set (`auth.ts:340-349`), self-service sign-up, and recovery codes *after* a lockout.

## 5. Implementation plan

**Phase 1 — shell.** `app/auth/_components/{auth-door,auth-field,auth-alert,auth-strip}.tsx`; `AuthDoor`
= strip + eyebrow + h1 + slot grid, adopted by signin, reset, verify, challenge, invite, device (each
currently owns a `<main>` and heading). `app/auth/layout.tsx` stays the single landmark.

**Phase 2 — route cut.** `app/auth/reset/page.tsx` (request/set views), `app/auth/challenge/page.tsx`;
delete `forgot-password/**`, `error/**`; `pages.error` → `/auth/signin` (`lib/auth/index.ts:77`);
`redirects()` for both removed paths; `route.info.ts` gains `token`/`returnTo`; run `dr:build`.

**Phase 3 — return path.** `lib/auth/return-to.ts` (validate + serialise) used by `WithAuth.ts:160-166`,
`redirect-on-unauthorized-plugin.ts:86-107`, the challenge route and the passkey button, plus the unit
test missing beside `redirect.ts` (`//`, `/\`, `http:`, `javascript:`, empty, path+query). `WithAuth`
returns `unreachable` separately from `unauthenticated`, so an API restart offers retry, not the door.

**Phase 4 — copy.** `lib/auth/copy.ts`: one table keyed by code (rate limit → banned → unverified → 2FA
→ credentials → network), each `{ title, consequence, action }`; unknown code renders generic copy, the
code and a copyable support line `host · code · timestamp`. Delete both old tables; focus the alert.

**Phase 5 — links.** `useLinkToken()` → `checking | token | missing`; strip the token with
`history.replaceState` after first read; every terminal state gets one onward action ("Request a new
link" only with a transport, otherwise "Ask an administrator"). Keep `verify/page.tsx:122-126`'s copy.

**Phase 6 — capabilities.** Passkey conditional UI; remember-device checkbox; challenge route with
trust-device; re-auth sheet; magic link behind a capability flag; temporary-password set view; last
sign-in line; sign-out rewritten (`await signOut` → `queryClient.clear()` → `router.replace()`).

## 6. Acceptance criteria

1. Each of `/auth/signin`, `/auth/challenge`, `/auth/reset`, `/auth/verify`, `/invite`, `/device`
   renders exactly one `<main id="main-content">` and one `h1`, and each is covered by
   `e2e/a11y.e2e.spec.ts` (today only `/auth/signin` is).
2. Enter submits every form; the invite form (`invite-view.tsx:247-257`) and every password field use
   the shared field + `PasswordInput`, with a confirm where a typo is unrecoverable.
3. No route flashes a terminal state before hydration: a valid token shows "Checking the link…" first,
   never "This link is incomplete"; the token is absent from the URL after first read.
4. `redirectTo`/`returnTo` accept only same-origin absolute paths; `//`, `/\`, `http:`, `javascript:`
   and empty land on `/dashboard`, and the value survives password, passkey, challenge and re-auth.
5. An expired session shows the re-auth sheet on the current URL; after re-auth the operator is on that
   URL with the draft intact; cancelling lands on the door with `returnTo`.
6. `TOO_MANY_REQUESTS` shows rate-limit copy, not a password hint; an unknown code shows generic copy,
   the code and a support line; no copy table exists twice.
7. `/auth/error` and `/auth/forgot-password` 404 or 301 to their targets; no builder, test or link
   references them.
8. After sign-out the operator is on `/auth/signin` and no dashboard data renders from query cache.
9. Passkey is offered first, uses conditional UI, and an account without one sees no failing control.
10. Magic link is absent when `MAIL_WEBHOOK_URL` is unset; when set, it uses the reset-mail relay.
11. With `mustChangePassword`, a temporary-password sign-in reaches the set-password view before any
    console route and the old session is ended.

## Cross-slice notes

- **28 Settings**: the capacity trap is `/settings/account` — one page with 12 stacked cards
  (`account/page.tsx:44-111`). Sessions, passkeys, 2FA and keys want `/settings/sessions` and
  `/settings/security`; this slice only links to them.
- **08 States / 04 Components / 30 Setup / 49 Public**: the re-auth sheet is a shell state needing the
  dialog primitive and the session-null vocabulary; `/invite` and `/device` take `AuthDoor` but keep
  their jobs, and the strip's install identity is the data slice 49 renders.
- **32 Public surfaces / 45 Users**: `/manage/web-app` must build its sign-in link with `returnTo`;
  capability 6 is two-sided and its admin half belongs to the users page.
