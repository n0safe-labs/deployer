# 47 — Auth suite redesign

## Verdict

The auth pages are seven independently hand-built cards. Sign-in is the only one
that got the full treatment (labels, `aria-invalid`, `aria-describedby`,
`role="alert"`, a 2FA branch); the other six copy fragments of it, or skip it.
None of them sits in a landmark, none has an `h1`, three cannot be submitted with
Enter, and the post-sign-in destination is a marketing page that offers a
"Sign in" button back (#11-04, A1, #11-06, #11-15).

Auth is not a set of pages. It is one gate with one layout, one error contract,
and one redirect contract. The job: get an operator into `/dashboard` in the
fewest keystrokes, and when that fails, tell them which of five things happened
and what to do next. Everything else — a second account page, a second sign-up
page, three token readers — is deleted.

## Target design

**Page set (5 routes, one layout):**

```
app/auth/layout.tsx   <main id="main-content" tabIndex={-1}> + skip link
  signin/  forgot-password/  reset-password/  verify/  error/
```
`error/` is for provider/OAuth failures only; credential failures stay inline.

`/auth/signup` and `/auth/me` are deleted (see Destructive actions). `/device` and
`/invite` adopt the same layout without moving (slice 49 keeps their content).

**Desktop wireframe**
```
┌──────────────────────────────────────────────────────────────┐
│ skip link → #main-content        (visible on focus)          │
│        <main id="main-content" tabIndex={-1}>                │
│   ┌──────────────────── max-w-sm ─────────────────────┐      │
│   │  ◆ brand mark (aria-hidden)                       │      │
│   │  h1  Sign in to Deployer                          │      │
│   │  p   Manage the projects and nodes on this server.│      │
│   │  Email address        [ you@example.com        ]  │      │
│   │  Password             [ ••••••••••          ] 👁  │      │
│   │                                Forgot password?   │      │
│   │  ┌ role="alert" (focused on submit failure) ────┐ │      │
│   │  │ Too many attempts. Try again in 60 seconds.  │ │      │
│   │  └──────────────────────────────────────────────┘ │      │
│   │  [            Sign in            ]   ← 44px, full │      │
│   │  ───────────────── or ─────────────────           │      │
│   │  [ 🔑 Sign in with a passkey        last used ]   │      │
│   │  No account? Ask an administrator for an invite.  │      │
│   └───────────────────────────────────────────────────┘      │
│   footer: "Sessions last 30 days, renewed each day of use."  │
└──────────────────────────────────────────────────────────────┘
```

**Mobile**: identical single column; card edge-to-edge with 16px gutters, `h1`
24px, no illustration, no second column. The passkey button stays — it is the
cheapest sign-in on a phone (guardrail 8: read + light actions).

**States the layout must render** (guardrail 3: every state has an exit):
`idle → submitting → 2FA challenge → error | redirect`. The 2FA branch already
exists (`signin/page.tsx:277-348`); it stays a local view inside the same card —
a transient buffer, not shareable state. Error and token states get a card with
one onward action; never a dead end (#11-15).

**Page inventory**

| Current | Target | Action |
|---|---|---|
| `/auth/signin` | `/auth/signin` | keep; extract shell, add code-based errors |
| `/auth/signup` | — | **delete** (closed server-side, `packages/auth/src/server/auth.ts:257`; page only renders in dev, `signup/page.tsx:114-144`) |
| `/auth/forgot-password` | same | keep; wrap in `<form>` |
| `/auth/reset-password` | same | keep; `<form>`, confirm field, `PasswordInput` |
| `/auth/verify` | same | keep; shared token gate |
| `/auth/error` | same | keep; merge its copy table with sign-in's |
| `/auth/me` | — | **delete**; canonical is `/dashboard/settings/account` (`app/dashboard/settings/account/page.tsx:57-60`) |
| `/device` | `/device` | keep; adopt auth layout, show client + scopes |
| `/invite` | `/invite` | keep (slice 49); adopt auth layout + token gate |

**Component inventory**

- Extract `AuthShell` (layout body) + `AuthCard` (`h1` via `CardTitle as="h1"`,
  needs the `as` prop from A16) + `AuthAlert` (`role="alert"`, focus moved) +
  `AuthField` (id, label, help, error, `aria-*`). Sign-in already proves the
  field pattern at `signin/page.tsx:359-463`; reset/forgot/invite do not.
- `PasswordInput` (`app/auth/_components/password-input.tsx`) is correct — reuse
  in reset and invite (#11-14).
- Delete `auth-error-content.tsx`'s private copy table; one
  `lib/auth/error-copy.ts` serves sign-in and `/auth/error`.
- Delete the three `readToken()` copies (`verify/page.tsx:24-27`,
  `reset-password/page.tsx:27-30`, `invite/page.tsx:43-46`) in favour of one
  `useUrlToken()` that returns `'checking' | token | 'missing'` and strips the
  token via `history.replaceState` after use (#11-15).

**Sign-in destination + `redirectTo` contract**

1. Default is `/dashboard`, never `/` (`signin/_utils/url.ts:15-21`).
2. One validator, `safeRedirectTarget(raw): string` in `lib/auth/redirect-target.ts`:
   accepts only a same-origin absolute path; rejects `//host`, `/\host`, schemes
   and control characters; falls back to `/dashboard`. Today
   `actions/redirect.ts:11` accepts anything starting with `/`, so
   `?redirectTo=//evil.example` is a live open redirect — same hole in
   `signup/page.tsx:88-91`.
3. One helper, `signInHref(returnTo?)`, used by every hand-written link. Current
   offenders: `manage/web-app/web-app-view.tsx:167` and the landing hero
   (`(app)/page.tsx:67-75`). Middleware already builds the correct query
   (`WithAuth.ts:160-166`) — reuse its shape, not its inline string.
4. A signed-in operator visiting `/` or `/auth/signin` is redirected to
   `/dashboard` (or `redirectTo`); the landing page is never a post-login target.

**Error model (code-based, ordered, actionable)**

Switch on `res.error.code`, never on the English message (#11-05,
`_utils/dev-only.ts:29-40`). Better Auth 1.7.7 emits `INVALID_EMAIL_OR_PASSWORD`,
`EMAIL_NOT_VERIFIED`, `TOO_MANY_REQUESTS`, `BANNED_USER`,
`INVALID_TWO_FACTOR_COOKIE`. Order matters: rate limit before credentials, ban
before credentials. Table (one row per code → title, consequence, action):

| Code | Copy | Action |
|---|---|---|
| `TOO_MANY_REQUESTS` | "Too many attempts. Wait a minute." | none; disable submit for 60s with a countdown |
| `BANNED_USER` | "This account is suspended." | "Contact an administrator" (no retry) |
| `EMAIL_NOT_VERIFIED` | "This address is not confirmed yet." | resend, only if a mail transport exists |
| `INVALID_TWO_FACTOR_COOKIE` | "That code expired." | return to the code field |
| `INVALID_EMAIL_OR_PASSWORD` | "That email and password do not match." | retry, focus password |
| network rejection | "The API is unreachable." | retry button; never a password hint |

Unknown codes render a generic sentence plus the raw `code` for support; the raw
server `message` never becomes the primary copy. Mail-dependent actions are
absent when no transport is configured (`auth.ts:99-102`), not disabled silently.

## Destructive actions

| Delete | Why / evidence | Risk / prerequisite |
|---|---|---|
| `app/auth/signup/**` (page, schema, route) | Sign-up is disabled in the factory (`auth.ts:257`); the page returns "Sign-up is closed" in production (`signup/page.tsx:114-144`); 437 lines of dead production UI | Dev account creation moves to the seeded admin or `/invite`. Rerun `dr:build`; remove `AuthSignup` links from sign-in (`signin/page.tsx:127-142`) |
| `app/auth/me/**` (page 885 lines, layout, `accounts-section`, hooks, tests) | A second account surface with its own heading (`me/page.tsx:251-262`), a hardcoded dead 2FA row (`:596-619`) that contradicts `SecurityPostureCard` (`:803-811`), and tabs in `useState` instead of routes (guardrail 6) | Multi-session switcher (`use-device-accounts.ts`) is the only unique capability — move it to the shell account menu first (proposal 31) or delete with it |
| `/auth/me` from the `WithAuth` matcher | Route no longer exists (`WithAuth.ts:188`) | Update `middlewares/__tests__/WithAuth.test.ts:202` |
| `/profile` and `/settings` from the matcher | No such routes exist under `app/` — dead config (`WithAuth.ts:181,183`) | None |
| `signInErrorHint` + its regex order | Superseded by the code table; it currently routes any "password" message past the rate limit (`dev-only.ts:29-40`) | Move `devConveniencesEnabled` to `lib/auth/dev-only.ts`; delete `signinErrorHint` and its test |
| `revalidateAll.action.ts` + fire-and-forget sign-out | The action awaits `signOut` then revalidates `/` only; no navigation, no cache clear (#11-07, `signoutButton.tsx:13-27`) | Replace with `signOut` → `queryClient.clear()` → `router.replace(signInHref())`. Needs the query client in scope (shell) |
| `(app)/page.tsx` marketing landing | Private console; a five-card marketing page that renders "Sign in" to signed-in users (#11-04) | Slice 49 owns the public surface decision; until it lands, `/` redirects signed-in users to `/dashboard` |
| Duplicate token readers | Three copies, each SSR-ing the wrong state (#11-15) | `useUrlToken` first, then delete |

## New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Passkey-first sign-in** | One gesture instead of a password on a phone | sign-in card, account security | exists: `usePasskey` (`auth.ts:417-426`), `PasskeySignInButton` | S | Fix RP ID/origin config so the ceremony passes on `web.<domain>` |
| 2 | **Remember this device** + stated lifetime | Answers "how long am I signed in?" and lets a shared machine opt out | sign-in card | `rememberMe` on `signIn.email`; policy at `auth.ts:336-345` | S | none |
| 3 | **Expired-session modal** | Today an in-page 401 silently redirects to sign-in and loses unsaved form input (`redirect-on-unauthorized-plugin.ts:76-108`); a modal says why and preserves the path | shell, every protected page | 401/session-null event; reuse `safeRedirectTarget` | M | Proposal 22 (dialog primitive), 50 (state system) |
| 4 | **Session list + revoke all** | Canonical home for sessions; currently two lists (`/auth/me` and `ActiveSessionsCard`) | settings/account | exists: `listSessions`, `revokeOtherSessions` | S | deletion of `/auth/me` |
| 5 | **2FA enrolment that works** | Sign-in supports the challenge; nothing can enrol (dead "Enable", #11-12) | settings/account Security | `twoFactor.enable` currently called with `password: ''`; needs TOTP URI + `verifyTotp` + backup codes | M | none |
| 6 | **Magic-link sign-in (mail-gated)** | Passwordless for operators who live in email | sign-in card, only when transport exists | new Better Auth `magicLink` plugin + `sendMagicLink`; no plugin today | L | mail transport; API change named here |
| 7 | **Device approval under the auth layout** | Already the right flow, wrong chrome: no `h1`, no `main`, no client/scope summary | `/device` | exists: `useDeviceAuthorization` (`auth.ts:432-434`) | S | token gate |

SSO/OIDC is deliberately absent: the authz design defers it to Phase 6
(`authz-authn-design.md:21`). GitHub social gets a button only when configured
(`auth.ts:319-329`).

## Implementation plan

**Phase 1 — layout and primitives.** `app/auth/layout.tsx` (`<main>`, skip link),
`AuthShell`/`AuthCard`/`AuthAlert`/`AuthField`, `CardTitle as` prop (A16), titles
per route (A2). Promote the two `it.fails` in `e2e/a11y.e2e.spec.ts:78-91` to
real assertions. Add `/device` and `/invite` to the layout.

**Phase 2 — redirect contract.** `lib/auth/redirect-target.ts` +
`signInHref`; default `/dashboard`; replace `actions/redirect.ts:11` and
`signup/page.tsx:88-91`; fix `web-app-view.tsx:167` and the landing hero.
Acceptance: `?redirectTo=//evil.example` lands on `/dashboard`; a unit test
covers `//`, `/\`, `http:`, `javascript:`, empty, and a valid path with query.

**Phase 3 — error contract.** `lib/auth/error-copy.ts` keyed by code with the
order above; `AuthAlert` receives focus on failure; delete `signInErrorHint`.
Update `signin/page.test.tsx` to drive `error.code` rather than `error.message`.

**Phase 4 — deletions.** Remove `signup/**`, `me/**`, the three matcher entries,
`revalidateAll.action.ts`; rewrite sign-out. `dr:build`; update `WithAuth.test.ts`.

**Phase 5 — token pages.** `useUrlToken` + one `TokenGate` view: "Checking the
link…" → valid/expired/missing, token stripped from the URL, "Request a new link"
always present. Wrap forgot/reset in `<form>` (#11-06); add reset confirm +
`PasswordInput` (#11-14).

**Phase 6 — capabilities.** Expired-session modal; passkey + 2FA enrolment;
remember-device toggle; session list on settings/account; `/device` summary;
magic link behind a capability flag.

**Phase 7 — resilience.** `verifyWithApi` (`WithAuth.ts:82-102`) returns
`unauthenticated` vs `unreachable`; an unreachable API renders the maintenance
state with retry instead of bouncing to sign-in. Today an API restart signs
everyone out (redirect at `:160-166`).

## Acceptance criteria

1. `/auth/signin`, `/forgot-password`, `/reset-password`, `/verify`, `/error`,
   `/device` and `/invite` each expose exactly one `<main id="main-content">`,
   one `h1`, and pass the a11y spec without `it.fails`.
2. Enter submits every auth form; every field has a programmatic label and its
   error is reachable via `aria-describedby` and announced by `role="alert"`.
3. `?redirectTo=` accepts only same-origin absolute paths; `//`, `/\`, schemes
   and empty fall back to `/dashboard`; a signed-in visit to `/` reaches it.
4. A `TOO_MANY_REQUESTS` failure shows the rate-limit message (not a password
   hint), and an unknown code shows generic copy plus the code.
5. After sign-out the operator is on `/auth/signin` and no dashboard data
   renders from query cache.
6. `/auth/me` and `/auth/signup` return 404 and no route builder or test
   references them.

## Open questions

- Is `rememberMe` allowed to lengthen the 30-day absolute session, or only to
  skip the daily refresh? The current policy is absolute (`auth.ts:336-345`).
- Does a signed-in operator ever need the landing page? If not, `/` redirects and
  the marketing surface belongs to slice 49 alone.
- Who owns the multi-session switcher once `/auth/me` is gone — shell account
  menu (31) or settings/account (44)? It must not be deleted by accident.
- Is magic link a shortcut for password reset only, or a second primary method?
- Should `/auth/error` remain a page at all, when only provider/OAuth redirects
  reach it (`lib/auth/index.ts:75`)?
