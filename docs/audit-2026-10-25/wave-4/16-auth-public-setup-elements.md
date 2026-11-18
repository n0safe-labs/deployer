# 16 — Auth, public, setup, 404: every screen and failure branch

Baseline: the tree in this worktree (`apps/web/src/app/{auth,invite,device,manage}`, `apps/web/src/app/setup`,
`apps/setup/src/views`, `packages/ui/src/components/setup`). No code changes. Settled by wave 3: `31-auth.md` §2
(4 auth routes), `32-public.md` §2 (one `PublicShell`), `30-setup.md` §2.2 (six steps, one writer), `33-first-run.md`
§2 (commissioning sheet). This slice does not reopen those; it records what each control does today and what breaks.

## 1. Scope & method

| Surface | Files | Routes/screens |
|---|---|---|
| Auth | 6 `route.info.ts`, 5 pages, 1 shared + 4 metadata layouts | 5 declared: `signin`, `forgot-password`, `reset-password`, `verify`, `error` |
| Public | `invite`, `device`, `manage/web-app`, `not-found` | 4 |
| Setup | `apps/web/src/app/setup/**`, `apps/setup/src/views/**`, 8 step components | 2 hosts, 7 distinct wizard views, 2 welcome/preflight heads |
| Link contracts | `*.route.info.ts`, `WithAuth.ts:92-97`, `signin/_utils/url.ts` | 2 query spellings, 0 `returnTo` |

Method: opened every page, counted fields/controls/states per screen, read both draft stores, both preflight lists,
both completion writers. Every claim below has a `file:line`. Terminal-state copies are quoted verbatim.

## 2. Current state, element by element

### 2.1 Auth + public screens

| Screen | Element | State | Copy | Exit | Verdict |
|---|---|---|---|---|---|
| `/auth/signin` | email | idle / touched-error / submitting | `you@example.com`; schema messages | submit | keep |
| | password + `Forgot password?` | idle / touched-error | hint link sits **above** the password label (`page.tsx:377-381`) | `/auth/forgot-password` | reorder |
| | 2FA code + backup toggle | idle / verifying / error | "Enter the 6-digit code…", "Checking…" | redirect only | **split out** |
| | submit | canSubmit false → "Signing in…" | "Sign in with email" | `redirectTo` | ok |
| | passkey | idle / busy / error | "Sign in with a passkey" | `redirectTo` | ok, not primary |
| | error alert | code → hint or raw server message | two tables (see D5) | — | merge |
| | `?error=` | **never read** | — | — | defect (D5) |
| | footer | static | "Accounts are created by an administrator…" | — | ok |
| `/auth/forgot-password` | email | idle / sending / sent | "we will send a link", "a link is on its way" (`page.tsx:64,78-81`) | back to sign-in | copy false (D11) |
| `/auth/reset-password` | token | SSR-empty → "This link is incomplete" | `readToken` in initializer (`:26-29,38`) | — | defect (D1) |
| | new password | idle / too-short / saving | "At least eight characters." no confirm | sign-in link on success | add confirm |
| `/auth/verify` | checking | initial | "Checking the link…" | — | ok |
| | verified | alert | "Address verified" | sign-in | ok |
| | invalid / no token | alert | states the mail transport honestly (`:122-126`) | sign-in | keep copy |
| `/auth/error` | code lookup | 3 codes + fallback | Configuration / AccessDenied / Verification (`auth-error-content.tsx:15-37`) | back to sign-in | **delete route** |
| `/invite` | token | initializer → server paints "This invitation cannot be used" | `readToken` (`invite-view.tsx:42-45,57,60-64`) | — | defect (D1,D2) |
| | email + role | ready | "Email: / Role:" | — | keep |
| | name, password | ready / busy | "At least eight characters." no confirm | auto sign-in | no form (D3) |
| | invalid | alert | "Ask the administrator who invited you…" | none | ok |
| | done | alert | "Account ready" | **no link** | dead end |
| `/device` | identity | pending skeleton / signed-out alert / acting-as chip | "Sign in first, then reopen…" | — | keep |
| | code | idle / error | `ABCD-1234`, Enter handler (`:261-263`) | — | no form (D3) |
| | review | pending review / already processed | scope words, client id, "Full access to your account." | — | keep |
| | Review/Approve + Deny | busy | "Review request" → "Approve device" | — | deny reachable ✓ |
| | approved / denied | terminal alert | "You can close this page…" | **no link** | add exit |
| `/manage/web-app` | session | skeleton / admins-only / console | "Administrators only" | dashboard or signin | keep |
| | state rows | loading / unreachable + Retry / live | reconciler, health, "External mode" | — | keep |
| | reach points | live | `state.webHostname`, `customOrigin`, `tunnel.hostname` (`web-app-view.tsx:336-352`) | — | public leak (D6) |
| | origin + tunnel | idle / busy / 2-click confirm | "Click again to confirm" | — | keep |
| `not-found` | whole page | static | "Page not found", "Sign in" + "Home" (`not-found.tsx:20-30`) | signin / `/` | defects (D7,D8) |

### 2.2 Setup screens

| Screen | Fields / controls | States | Copy | Exit | Verdict |
|---|---|---|---|---|---|
| welcome (2 copies) | preflight rows, draft banner (setup host only), re-check | checking / error / not-ready / ready | "Before you start", "Fix the blocking rows above" | wizard | duplicate (D9) |
| 1 mode | 2 cards + Continue | none selected / selected | "How do you want to start?" | local → cluster, remote → token | delete (wave 3) |
| role / join | policy cards or join-token textarea | idle / empty | "Run the cluster on Swarm?", "Join an existing fleet" | database | ok as Role |
| database | managed card, existing radio, connection string, probe, **dashboard choice** | idle / checking / reachable / unreachable / continue-anyway | fixed tiles `/var/lib/mesh/pgdata`, `127.0.0.1:5432`, "PostgreSQL 16" (`:182-197`) | account | **no address step**; tiles lie (D12) |
| account | username, email, password, strength, show/hide | untouched / error / weak | "Create the admin account", "At least 8 characters" | install | no confirm (D13) |
| install | per-stage timeline, reconnect, server+browser verification | running / verifying / failed / continue-anyway | "Everything answers — you can continue." | Continue / Finish | completion written early (D10) |
| report | endpoint, admin, cluster, dashboard, configuredAt, verification | checking / verified / failed | "Setup report", "could not check" | Open / Open unverified | keep |
| rail | `Step n of total` + segments | — | total flips 5→6 after mode (`labels`, `setup-wizard.tsx:98-100,584-608`) | — | defect (D14) |

### 2.3 State coverage actually implemented

| State | signin | reset | verify | invite | device | 404 | setup |
|---|---|---|---|---|---|---|---|
| idle | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ |
| loading | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ |
| invalid/expired | ✓ code | ✓ toast only | ✓ | ✓ | ✓ | — | ✓ |
| offline/network | ✓ (`NETWORK`) | ✗ | ✗ | ✗ | ✗ | — | ✓ |
| terminal + onward action | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ | ✓ |

## 3. Target specification

**Four auth routes, one frame.** `signin` (passkey primary, password, `?error=CODE`), `challenge?returnTo=`,
`reset?token=` (two views), `verify?token=`; `forgot-password` and `error` deleted (301). Every route renders through
`PublicShell`: brand strip, one `h1`, slot, footer rule, 380 px column at 12vh. `invite` and `device` mount the same
shell; `manage/web-app` keeps its URL and shell but reads only `{enabled, healthy, supervisorState, external}` publicly.

Per-element decision: signin — keep email/password, move `Forgot` under the password, replace inline 2FA with the route,
fold both copy tables into `lib/auth/copy.ts`, read `?error=`. Reset — one route, token gate, confirm field, no delivery
claim. Verify — keep outcome copy, add the missing `returnTo`. Invite — `<form onSubmit>`, confirm field, terminal exit
("Sign in"), no invalid flash. Device — wrap in `<form>`, state expiry, terminal link to sessions. 404 — session-aware
primary action, no `Home`, one identity line, title metadata.

**Six setup screens, one host, one writer.** `address · admin · database · role · review · install`, `install` terminal
states `running|verifying|complete` and `complete` is the report, not a rail step. Delete the mode step, the mesh
`<details>`, the phantom `complete`, the duplicate welcome/preflight/draft, `ErrorScreen`, and both `markSetupComplete`
calls before verification.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | Token read in a `useState` initializer | `reset-password/page.tsx:26-38`, `verify/page.tsx:23-42`, `invite-view.tsx:42-60`, `device-view.tsx:88-99` | Server HTML says "This link is incomplete"/"cannot be used" before hydration; a valid link flashes a terminal failure and hydration warns |
| D2 | No `<form>` on invite | `invite-view.tsx:193-258` (Button `onClick`) | Enter does nothing; password managers do not offer generation/save |
| D3 | Device submits via `onKeyDown`, not a form | `device-view.tsx:261-263` | Enter works only in the code input; no native validation/autofill semantics |
| D4 | Sign-out does not navigate | `signoutButton.tsx:13-17`, `revalidateAll.action.ts:36-39` | Operator stays on a page whose session is gone; cached dashboard data can still render |
| D5 | `AuthError` copy table duplicates the hint table, and `?error=` is unread | `auth-error-content.tsx:15-37` vs `_utils/dev-only.ts:22-59`; `signin/_utils/url.ts` | Same failure is worded differently depending on which page caught it; provider redirects still land on a dead-end route |
| D6 | Public state + health reveal internal detail | `web-app-view.tsx:336-352`, `platform.contract.ts:81-97`, `/api/server/health/route.ts:35-41`, `health/check.ts:36-42` | Anyone who guesses the URL gets hostnames, origin, tunnel id, indicator messages and reasons |
| D7 | 404 tells a signed-in operator to sign in | `not-found.tsx:22-27` | A session holder is sent through auth to `/dashboard`; the primary control is wrong for half the audience |
| D8 | 404 has no `<main>`/`tabIndex` and no title metadata | `not-found.tsx:8-31`; root layout adds no landmark | Skip link and screen-reader landmark absent on the one page reached by a typo |
| D9 | Setup duplicates drafts and preflight | `apps/web/src/domains/setup/draft.ts` vs `apps/setup/src/views/lib/draft.ts#1-135`; two `PreflightList`; two `SetupWelcome`; two `claim.ts` | Two writers of one `sessionStorage` key; a fix in one host is absent in the other |
| D10 | Completion is written before verification, twice | `setup-wizard.tsx:194-201`, `progress-step.tsx:495-498`; consumer `setup-storage.ts:30-38` | localStorage says "complete" while the ingress may still be swapping; hints appear over a half-written node |
| D11 | Delivery claims with no mail transport | `forgot-password/page.tsx:64,78-81`, `reset-password/page.tsx:32,71-72` | Operator waits for a mail this install cannot send |
| D12 | Fabricated managed-DB facts and no address step | `local-database-step.tsx:182-197`, `setup-wizard.tsx:36-45` | Server never sent those tiles; first live URL is a localhost host unreachable from another machine |
| D13 | Admin password has no confirm and errors are not associated | `local-account-step.tsx:35-39,119-124` | A typo is unrecoverable and the error paragraph is not referenced by `aria-describedby` |
| D14 | Rail total changes mid-wizard and a phantom `Done` never arrives | `setup-wizard.tsx:98-100,584-608`; `'complete'` only in the union/order | Progress reads 1/5, then 1/6; the last segment is never reached |
| D15 | Draft promises resume but is never read back into fields | `hooks.ts:137-141` comment vs `setup-wizard.tsx:71-96` `initialState` | A reload loses every answer the draft claims to keep |
| D16 | `v1.0.0` and "Mesh node" hardcoded | `setup-wizard.tsx:364,378` | Support asks for a version that is always wrong; the eyebrow misnames a non-mesh install |

## 5. New features & actions (not in wave 3)

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| N1 | **Backup code auto-detected** — paste a backup code, no toggle; the verifier infers type by shape | One control instead of a mode switch the user must find after failing | challenge | `verifyBackupCode` already exists | S |
| N2 | **Copy support line** on every terminal auth/public state — `host · route · code · build · timestamp` as one button | The support thread starts solved; extends 31 §4.4 and 32 #2 with the un-named copy affordance | `PublicShell` footer | build constants + error code | S |
| N3 | **Setup step deep link** — `?step=database` plus "resume at the step you left" | A support call can point at the exact screen; a failed install reopens where it broke | both setup hosts | wizard reducer reads the param | S/M |
| N4 | **404 nearest-route suggestion** from the ⌘K catalogue | Turns a typo into the page they meant instead of a sign-in detour | 404 | `useShellCatalogue` | S |

## 6. Acceptance criteria + cross-slice notes

1. Each of `/auth/{signin,challenge,reset,verify}`, `/invite`, `/device`, `/manage/web-app` and the 404 renders exactly
   one `<main id="main-content">` and one `h1`; the 404 also has a title and a skip target.
2. A valid reset/invite/device link never paints a terminal failure before hydration, and the token leaves the address
   bar after first read.
3. Enter submits **every** public form; invite and local admin both require a matching confirm field.
4. `?returnTo=` survives password, passkey, challenge, invite and re-auth; `//`, `/\`, `http:` and `javascript:` land on
   `/dashboard`; `?returnTo=` and `redirectTo` are one contract, not two.
5. A signed-in 404 offers `/dashboard`; a signed-out 404 offers `/auth/signin`; neither offers `Home`.
6. No public surface claims delivery while `MAIL_WEBHOOK_URL` is unset; `/auth/forgot-password` and `/auth/error` 301.
7. Sign-out lands on `/auth/signin` with no dashboard HTML and no cached query data; the session cookie is gone.
8. Anonymous `health.check` and `getManagedWebState` contain no indicator names/messages and no hostname/origin/tunnel.
9. Setup renders six screens with one total that does not change; the report is the only `complete`; `markSetupComplete`
   is called once, after both verifications pass.
10. A reload mid-provision adopts the same run, restores every non-secret choice and re-asks only the password.
11. A skipped required preflight row blocks the wizard (`setup-preflight.ts:333-337` is currently `ready` on skip).
12. `v1.0.0` and "Mesh node" appear nowhere in the tree.

Cross-slice: 31 owns the door/copy/challenge; 32 owns the frame and the 404 session read; 30/33 own the wizard
internals and order — this slice only fixes element behaviour inside them. `PostSetupHints` mounts in the root layout
(`app/layout.tsx:16,152`), so D10 leaks onto public pages too; its deletion belongs to 30 §3.5. The setup report's
session-aware "Open" must be the same primitive as 50's `PageFrame`, not a fifth shell.
