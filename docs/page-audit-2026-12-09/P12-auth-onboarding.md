# P12 — Auth & onboarding page audit

Baseline: `rewrite-v3` @ `6f3cab88b`. All evidence read from `git show HEAD:<path>`; other
managers were editing the worktree concurrently, so nothing here depends on worktree state.
Read-only audit: no builds, tests or product edits were made.

Pages owned: dashboard `/signin`, `/invite/[token]`, `/device`, `/unavailable`, `/status/[slug]`,
`/(app)/upgrade`, plus the root shell/AuthGate and the whole setup app.

## Method + confidence

Four independent read-only passes (sign-in/auth core, public flows, setup server bridge, setup
wizard UI). The manager then re-read the highest-impact claims at HEAD; items marked
**[verified]** below were confirmed first-hand, not accepted from a worker. Items the evidence
cannot settle are in *Unverified*.

Two structural facts change how everything below should be read:

1. **There are two setup wizards.** The Next app (`apps/setup/src/app/page.tsx` →
   `src/components/setup/setup-app.tsx`) is the one compose serves on `:3016`. The Vite SPA
   (`apps/setup/ui`) is built into `public/setup-ui` by `package.json:19` but **nothing serves
   it at HEAD**: `apps/setup/public/` contains only `robots.txt`, and the release manifest points
   at `http://127.0.0.1:3010/setup-ui/local/` (`packages/release/src/resolver.ts:275-284`) while
   the CLI bridge on `:3010` serves only `/setup/session/*` and `/health`
   (`apps/cli/src/session/local-session-bridge.ts:117-125`). Findings about the Vite UI are
   therefore **future-path**, not today's user experience — except where the *engine behind it*
   is publicly exposed (issue 2 below).
2. **The setup claim has two authorities** and they disagree, which makes the served wizard
   unusable on a compose install. See Top issue 1.

## Per-page verdicts — dashboard

| route | verdict | sev | evidence (HEAD) | concrete change |
|---|---|---|---|---|
| `/signin` | ENHANCE | P1 | `app/signin/page.tsx:349` (Suspense with no fallback), `:213-214`, `:228-232`, `:186-196` | Render the form server-side: read `next` in a server component and pass it down, instead of `useSearchParams()` inside a fallback-less `<Suspense>` (form is missing from the prerendered HTML, defeating the stated "works before hydration" design). Branch on `result.error.status` (429/403/network) instead of mapping everything to "email and password don't match". |
| `/signin` (already signed in) | ENHANCE | P3 | `page.tsx:329-355`; `components/shell/auth-gate.tsx:103` | If `useSession()` has data, `router.replace(next)`; today a signed-in user gets a sign-in form and can mint a second session. |
| `/signin/loading.tsx` | ENHANCE | P3 | `app/signin/loading.tsx:4`; `packages/ui/.../route-loading.tsx:16` | Copy says "Loading signin"; the skeleton is the dashboard list shape. Use `variant="form"` + matching frame. |
| `/signin/error.tsx` | ENHANCE | P3 | `app/signin/error.tsx:9`; `components/states/route-error.tsx:128,206-208` | Set `area="sign-in"`; replace the "Go to the Board" link (protected → gate → `/signin` loop) with Reload / Sign in again. |
| `/signin/opengraph-image.tsx` | KEEP | P3 | `app/signin/opengraph-image.tsx:5-17` | Builds offline; no change. |
| `/invite/[token]` | ENHANCE | P1 | `app/invite/[token]/page.tsx:109-118,194-199,273-291`; `apps/api/tier/identity/src/modules/role/invitations/invitation.repository.ts:384-392`; `invitation.service.ts:345-354,378-391` | Accept is real and atomic, but it sets `emailVerified:true` on an address the acceptor never proved, never re-checks `emailTaken` (race → UNIQUE violation → generic 500), and does not branch on an existing session. Add a pre-insert `emailTaken` check returning a domain error, set `emailVerified:false` (or send a verify mail), and render "You are signed in as X — accepting creates a separate account". Enforce the password max server-side (page only has `minLength`). |
| `/device` | REBUILD | P0 | `app/device/page.tsx:63-66`; `node_modules/.bun/better-auth@1.7.30*/device-authorization/routes.mjs:499-530,602-607,692-698` | Approval can never succeed: Better Auth requires `GET /device?user_code=` first, which stamps `deviceCode.userId`; `POST /device/approve` then rejects unclaimed codes with `DEVICE_CODE_NOT_CLAIMED`. The page only POSTs. Call `GET /device` (claim + render `client_id`/`scope`) before approve/deny, and make `verification_uri` point at the **web** origin, not the auth `baseURL`. |
| `/unavailable` | ENHANCE | P1 | `app/unavailable/page.tsx:64-77`; `app/health/route.ts:23-35`; `apps/api/tier/bff/.../platform-health.controller.ts:57-61` | Recovery can loop: `/health/platform` is 200 whenever the process answers, and the probe maps `response.ok` to `api:'up'`, so the page redirects to `/` while the API is 502-ing. Probe `/health/platform/ready` (503 unless healthy) or parse `state`, and redirect back to the failing path (`?next=`). |
| `/status/[slug]` | ENHANCE | P2 | `app/status/[slug]/page.tsx:1,285-321`; `apps/api/tier/bff/.../status-page.service.ts:142-259`; `layout.tsx:14-24` | Data is real (settings + incident ledger + fleet checks, 5 s cache, 404 for unset slug), but the page is `'use client'`: unknown/unpublished slugs return HTTP 200 with a skeleton. Move the read into a server component (or add a `notFound()` gate) so crawlers/monitors get a real 404; stop fabricating `<title>`/OG text from the raw slug. |
| `/(app)/upgrade` | ENHANCE | P2 | `app/(app)/upgrade/page.tsx:141-160,320-343`; `domains/upgrade/model.ts:183-190`; `lib/nav.ts:180`; `components/shell/rail.tsx:95-102` | Correctly scoped (platform upgrade journal, not billing), but a run left in `planned` cannot be begun after reload (status carries no plan id; actions require `plan !== null`). Add "begin latest planned run" or persist the plan id. Gate the nav item by `isUpgradeOperator` — every role sees it and the "Check again" button refetches a disabled query, swallowing the 403. Stop rendering raw `sourceUrls`. |
| `/(app)/*` shell + AuthGate | ENHANCE | P2 | `app/(app)/layout.tsx:7-14`; `components/shell/auth-gate.tsx:57-63,98-103,109-133`; `components/providers.tsx:114-127` | Add an `'in'` verdict instead of the early return (the check can prove a session while `useSession()` stays null → 8 s "taking too long" → retry loop). Preserve `location.search` in `next`. Render a real 403 state; Providers only special-cases 401. Clear the QueryClient on sign-out (`rail.tsx:64-67`), not only on 401. |

### Sign-in methods

| method | verdict | sev | evidence | note |
|---|---|---|---|---|
| email + password | KEEP | P2 | `page.tsx:215-242` → `authClient.signIn.email` → `packages/auth/src/server/auth.ts:337-370` | Wired end-to-end; enumeration-safe copy. Error mapping is too flat (above). |
| passkey / WebAuthn | KEEP | P3 | `page.tsx:244-263,287,294`; `packages/auth/src/client/auth-client.ts:48` | Wired via generate/verify options. `autocomplete="webauthn"` is inert because conditional UI is never started — start it or drop the token. |
| TOTP | KEEP | P3 | `page.tsx:30-153,60`; `auth.ts:556` | Correct; move focus to the code input when `needsCode` flips. |
| backup code | KEEP | P3 | `page.tsx:59` | Parameter matches; normalize spaces as well as trim. |
| SSO (DB providers) | REBUILD | P1 | `page.tsx:162-203`; `apps/api/shared/src/config/auth/auth.ts:128`; `packages/auth/src/server/auth.ts:289-331` | OAuth `redirectURI`/state/cookies land on the API origin while the console is the web origin, with host-only cookies → callback returns to `api.<domain>/`. Needs `BASE_URL` = console origin through `/api`, plus `oAuthProxy`, or a dashboard callback route. `signIn.social` errors are swallowed (`:186-196`). |
| GitHub OAuth | ADD | P2 | `auth.ts:436-446` | Registered server-side, never listed in the UI (page only reads DB SSO providers). |
| magic link / OTP | ABSENT | P3 | `packages/auth/src/client/auth-client.ts:37-52` | Intentional; do not advertise. |
| master-token / dev auth | KEEP | P3 | `auth.ts:204-222,253-275,590-600`; `apps/api/tier/identity/src/e2e/security/sign-up-closed.e2e-spec.ts:25-67` | Prod-safe (`NODE_ENV` gate, plugins absent). In dev the key is also accepted from a cookie — header-only is safer. Sign-up is double-closed (flag + no authority). |
| account recovery | ABSENT | P1 | no `/reset-password` route anywhere in `apps/dashboard/src`; `auth.ts:347-369,379-393`; `apps/api/shared/src/config/auth/mail-sink.ts:77-88` | The reset email is wired server-side but every link points at a page that does not exist, and prod has no mail sink without SMTP/webhook. Ship the page + link, or remove the promise. |

## Per-page verdicts — setup

| route / step | verdict | sev | evidence (HEAD) | concrete change |
|---|---|---|---|---|
| `/` (wizard shell) | ENHANCE | P0 | `apps/setup/src/app/page.tsx:10`; `components/setup/setup-app.tsx:88-91`; `lib/setup/hooks.ts:47-53` | The page is right; its two data sources are not (claim mismatch + `/setup/state` collision, Top issues 1–2). Until both are fixed a compose install cannot finish. |
| `preflight` (step 0) | ENHANCE | P0 | `apps/api/tier/orchestrator/.../wizard.controller.ts:175-189`; `setup-preflight.ts:150-262` | First screen 403s because `getPreflight` calls `assertClaim` with the wrong authority. Checks are docker/ports/wireguard/memory/disk/already-installed — no Redis or ingress check although the wizard provisions both. |
| `start` | KEEP | P2 | `lib/setup/machine.ts:69-74` | Mode choice only; no API. Make `?claim` adoption non-blocking. |
| `server` (local) | KEEP | P2 | `machine.ts:31-32`; `components/setup/steps.tsx` ServerStep | Client-only draft until trigger — acceptable. `advertiseAddr` accepts anything; add hostname/IP parsing and a public-URL field. |
| `database` (local) | ENHANCE | P1 | `steps.tsx` DatabaseStep; `lib/setup/hooks.ts:111-120` | Probe is real (`POST /setup/probe/database`) but blocked by the claim bug; it belongs in the orchestrator, not the API. Password is a plain visible input; only a `postgresql://` prefix is validated. |
| `account` (local) | ENHANCE | P2 | `machine.ts:102-107`; `steps.tsx` AccountStep | Local validation only (min 8, generate/copy) — fine. State the password is not stored anywhere. |
| `join` (remote) | ENHANCE | P1 | `machine.ts:73,198-205`; `steps.tsx` JoinStep | Remote always sends `managedWeb:'managed'` because the dashboard switch exists only on `server`, so a joining node schedules a second dashboard. Add the control to `join` or default remote to api-only. Token is length-checked only. |
| `review` | ENHANCE | P2 | `steps.tsx:652-692`; `components/setup/wizard.tsx:144-150` | Remote review omits the dashboard action it will actually send. "Safely reload" is false before the trigger (draft is only written when the mutation starts, `hooks.ts:126-131`). |
| `run` (trigger + stream) | ENHANCE | P0 | `wizard.controller.ts:275-317,330-340`; `lib/setup/use-setup-stream.ts:31,147-159` | Trigger 403s (Top issue 1). Stream is anonymous and replays whole frames with no `Last-Event-ID`; sanitize log lines and send the event id. Clear `startedHere` on terminal completion or a reload sticks on "Starting". |
| `done` (post-setup) | ENHANCE | P1 | `components/setup/status-screens.tsx:120-210`; `wizard.controller.ts:453-485` | Auto-redirect without an explicit CTA; hints/destination are anonymous reads. Require the claim for hints/dismiss and server-decide the destination. Bare `/setup/done` is not a route in this app. |
| `/setup`, `/setup/*` proxy | KEEP | P1 | `apps/setup/src/app/setup/[[...path]]/route.ts:22-38`; `lib/server/claim.ts:49-54`; `lib/server/forward.ts:69-75` | Keep the pipe; allowlist the procedure names, reject bare `/setup`, normalize the path and assert it still starts with `/setup/`, strip the claim cookie upstream, add a server timeout. Add `/setup/session/*` and `/setup/handover/*` to `CLAIMED_PATHS` (Top issue 2). |
| `/api/auth/*` proxy | ENHANCE | P2 | `apps/setup/src/app/api/auth/[...path]/route.ts:22-33` | Forwards the claim cookie upstream and does not enforce `Origin`. Strip `deployer_setup_claim`, require same-origin `Origin`/`Sec-Fetch-Site`, confirm the setup host is in Better Auth `trustedOrigins`, rate-limit sign-in. |
| `apps/setup/ui` (Vite SPA) | REMOVE **or** wire | P1 | `apps/setup/package.json:19`; `apps/setup/public/` (robots only); `packages/release/src/resolver.ts:275-284`; `apps/cli/src/session/local-session-bridge.ts:117-125` | Duplicate wizard with no host route and a dead packaged entry URL. Either serve it (bridge or Next static route) and delete the Next wizard, or delete the Vite tree. Do not ship both. |

## Remove / merge

- **Delete or wire `apps/setup/ui`.** It duplicates the Next wizard, is imported by nothing, and
  its manifest entry URL is not served. Shipping both guarantees drift (they already disagree:
  `cli-prompt` secrets, cancel semantics, destination fallback).
- **Legacy invitation subsystem.** `packages/auth/src/server/plugins/invite.ts:129-250` mounts
  `/api/auth/invite/*` with its own `platformInvite` table and creates users immediately; the
  console uses `access.invitations`. Delete it (or mark deprecated) so there is one invitation
  truth.
- **`/unavailable` in `sitemap.ts:20`.** Do not advertise the outage page to crawlers; keep it in
  `robots.ts` only for the redirect case.
- **Duplicate `loading.tsx` files** under `invite/[token]`, `device`, `status/[slug]`: they render
  a route-level skeleton that never covers the client fetch, while the page renders its own.
  Keep one pattern.
- **Dead route promises**: `device/capabilities` (Agent Auth default, `agentAuth.ts:87,125`) does
  not exist; `pages` in `lib/auth/index.ts:79-85` points at `/auth/signin` which does not exist;
  `signInWithEmail` (`:67-76`) is an unused second sign-in path.
- **Merge** the two upgrade status panels ("Current run" + "Ordered steps") before adding
  anything; their empty/unknown states already carry the whole contract.

## Top 10 issues

1. **P0 — setup claim has two authorities; compose setups are dead.** **[verified]**
   `scripts/install.sh:271-272` writes a random `SETUP_CLAIM_TOKEN`; the setup app reads it
   (`apps/setup/src/lib/server/claim-runtime.ts:32-47`) and, after the `?claim=` exchange,
   forwards it as `x-setup-claim` (`forward.ts:82-95`). The orchestrator instead verifies
   `deriveSetupClaimToken(AUTH_SECRET)` — HMAC-SHA256 over `deployer/setup-claim/v1`, first 32 hex
   (`apps/api/shared/src/core/modules/setup/setup-claim.ts:43-51`) — in
   `wizard.controller.ts:330-340`. Result: `GET /setup/preflight` and `POST /setup/trigger` return
   **403** ("Open the setup URL printed by the installer…") on every compose install, dev and
   prod, because both pass a non-empty `AUTH_SECRET` (`docker-compose.prod.yml:322`,
   `docker-compose.dev.yml:54-55`) and the setup container's token is random
   (`common/setup/docker-compose.config.prod.yml:45`). `GHOST`: the repo already records this as
   C6 in `docs/architecture/cli-online/05-hosted-setup-ui.md:177`.
   *Smallest safe fix:* one authority. Either (a) have the orchestrator read
   `SETUP_CLAIM_TOKEN` when set and fall back to the HMAC (2 lines in `assertClaim` + pass the env
   to the orchestrator in the three compose files), or (b) compute the HMAC in `install.sh` and
   always rewrite the value (one file, but blind to `docker compose up` without the installer).
   (a) is the smallest change that covers dev and prod; add a test asserting the value the setup
   app forwards is accepted.
2. **P0 — `/setup/session/*` and `/setup/handover/retry` are unclaimed mutations.** **[verified]**
   `CLAIMED_PATHS` lists only trigger, probe, mesh and hints/dismiss
   (`apps/setup/src/lib/server/claim.ts:49-54`), while the catch-all forwards every path
   (`app/setup/[[...path]]/route.ts:22-38`). `SetupSessionController` has no guard
   (`.../setup-engine/controllers/setup-session.controller.ts:45,75,85,95`) and the contract
   prefixes it `/setup/session` (`packages/contracts/setup/modules/session/index.ts:48`); so
   `POST /setup/session/{update,apply,retry,cancel}` is an anonymous write surface on the setup
   host. `POST /setup/handover/retry` (`wizard.controller.ts:520-560`,
   `app.contract.ts:376`) re-runs a failed handover with no claim check.
   *Smallest safe fix:* add `/^\/setup\/session(?:\/|$)/` and `/^\/setup\/handover(?:\/|$)/` to
   `CLAIMED_PATHS`, and add `assertClaim` to the session controller as defence in depth (the
   orchestrator port is reachable inside the platform network).
3. **P0 — `/setup/state` is registered twice with different shapes.** **[verified structurally]**
   `SetupHealthController` (`@Controller('setup')`, `@Get('state')`,
   `.../setup-health/setup-health.controller.ts:27,73`) answers
   `{phase,detail,failedPhase,apiUp,apiReady,updatedAt}`. `WizardController` also implements
   `setupAppContract.getState` at `/setup/state` (`wizard.controller.ts:154-158`,
   `app.contract.ts:167-172`). `SetupHealthModule` is registered first
   (`app.module.ts:85` before `:88`), so Express resolves the phase handler, and the setup app
   then computes `configured = state.data.state === 'completed' || !state.data.needsSetup`
   (`setup-app.tsx:88-91`) — both undefined → `configured = true` on a **fresh** node, i.e. the
   wizard renders "already configured" and setup can never start.
   *Proof needed:* supertest `GET /setup/state` and assert
   `setupStateSnapshotSchema.safeParse(body).success` (wizard) vs `body.phase` (health).
   *Smallest safe fix:* rename the health read to `@Get('phase')` (one line) and update its
   docblock; nothing consumes `/setup/phase` and `/setup/health` already carries the phase.
4. **P0 — device approval is impossible and the printed URL is on the wrong host.** **[verified]**
   `device/page.tsx:63-66` only POSTs; Better Auth stamps `deviceCode.userId` in `GET /device`
   (`routes.mjs:499-530`) and rejects unclaimed codes in approve/deny (`:602-607`). Separately,
   `verification_uri` resolves the relative `/device` against the auth `baseURL`
   (`:692-698`), so `deployer login` prints `api.<domain>/device` while the page lives on
   `web.<domain>`.
   *Fix:* call `GET /device?user_code=` before the decision (render client/scope from it), set
   `verificationUri` to `APP_URL + '/device'`.
5. **P0 — the served setup wizard and the shipped setup UI are different products.**
   **[verified]** See Method §1. Delete or wire `apps/setup/ui`; until then every `cli-prompt`,
   cancel, and destination finding there is inert, and every fix lands twice.
6. **P1 — sign-in has no account recovery and SSO cannot complete.** No reset page exists, while
   `sendResetPassword` links to one on the API host (`auth.ts:347-369`); OAuth callbacks land on
   the API origin with host-only cookies (`packages/auth/src/server/auth.ts:289-331`), and the
   page swallows `signIn.social` errors (`page.tsx:186-196`).
7. **P1 — invite acceptance trusts link possession as email ownership.** `emailVerified:true` is
   written for an address never proved (`invitation.repository.ts:388`), a duplicate email
   surfaces as a generic 500 (`:384-392`), there is no signed-in-account branch
   (`invitation.service.ts:345-354`), and the public `preview`/`accept` have no rate limit while
   accept runs scrypt — an unauthenticated CPU DoS. `/invite` is also not linked from the
   dashboard (only `robots.ts`/`sitemap.ts` mention it).
8. **P1 — `/unavailable` cannot detect the outage that sent the user there.** `/health/platform`
   is 200 whenever the process answers and the probe treats that as up
   (`unavailable/page.tsx:64-77`, `health/route.ts:23-35`), so the page immediately redirects back
   into the failure.
9. **P2 — open redirect in `next` and in the post-setup fallback.** `page.tsx:21-24` accepts
   `/\evil.com` (only `//` is rejected); `apps/setup/ui/src/lib/redirect-target.ts:26-33` has the
   same hole and is the more dangerous copy because it is a full-page navigation after setup.
   Reject any value whose first two chars are `/\`, `\\` or `/%5c`, and resolve against a fixed
   origin before use.
10. **P2 — upgrade journal is unrecoverable after reload and visible to every role.** A `planned`
    run exposes no plan id (`upgrade.controller.ts:32-102`), so `upgradeActions` cannot begin it
    (`domains/upgrade/model.ts:183-190`); the rail item is ungated (`nav.ts:180`) and the "Check
    again" button silently swallows the 403 (`page.tsx:147-152`).

## Backend / contract gaps

- **No auth-capabilities endpoint.** The sign-in page cannot know which methods are enabled,
  whether reset mail has a sink, whether a provider is actually loaded (GitHub), or whether the
  node still needs setup. Every one of those is currently guessed client-side.
- **`setup/state` has two contract shapes under one path** (see issue 3); the setup app consumes
  `state`/`needsSetup` (`state.schema.ts:50-61`) while health serves `phase`.
- **Setup session contract has no auth wrapper.** `setupSessionContract`
  (`packages/contracts/setup/modules/session/index.ts:48-176`) is a complete mutation surface with
  no claim/CSRF contract at the transport level.
- **Status page has no HTTP caching contract**; only a process-local 5 s cache
  (`status-page.service.ts:35-46`), so multi-replica consistency is undefined and
  `generatedAt` can be epoch when everything is empty.
- **Health has no readiness contract for the console.** `/health/platform` cannot express "up but
  not serving"; `/health/platform/ready` exists and is unused by `/unavailable`.
- **Upgrade status carries no plan id** (`upgrade.mappers.ts`), so `planned` is unrecoverable.
- **Invitations have no resend/reissue and no email-match proof**; the copy implies organization
  selection that the single-tenant backend does not implement.
- **Setup step contract has no Redis or ingress check** although the wizard provisions both
  (`setup-preflight.ts:150-262`).
- **`destination.url` is always null** in the new setup snapshot
  (`setup-snapshot.service.ts:238-250`), while the schema advertises an absolute URL; the Vite UI
  silently guesses `/` or `web.*` (`status-screens.tsx:301`) and mis-handles `kind:'api-console'`.
- **`cli-prompt` secret injection is a documented TODO** (`apps/setup/ui/README.md:243-249`) with
  no implementation in the bridge; validate passes and apply fails
  (`setup-run.service.ts:265-271,561-568,942-950`).
- **Cancel is offered but always refused during `applying`** (`setup-run.service.ts:741-750`);
  the UI shows the control anyway.
- **Install URL contract is broken for the local release**: manifest
  `:3010/setup-ui/local/` vs bridge serving only `/setup/session/*`
  (`packages/release/src/resolver.ts:278`, `apps/cli/src/session/local-session-bridge.ts:117-125`).

## Dead / fake / hardcoded

- No mocked setup tasks and no fake progress: tasks come from snapshot/events
  (`apps/setup/ui/src/lib/tasks.ts:60-111`); the DB probe and preflight are real calls.
- `public/setup-runtime.json:1-11` hardcodes `127.0.0.1:3010` and is copied into `dist/`; `dist/`
  is untracked, so this is a local build artifact, not source of truth.
- `apps/setup/ui` components/screens that cannot be reached (RunningScreen success/cancelled,
  pairing resume, `PreflightSummary`, `isPipelineComplete`) — dead until the SPA is wired.
- `apps/dashboard/src/lib/auth/index.ts:30-44,67-85` — session-aware client built then its
  `useSession` discarded; `signUp`/`getSession`/`signInWithEmail`/`pages` unused or dead targets.
- `apps/dashboard/next.config.ts:118-125` — `/api` rewrite duplicated by the route handler and
  therefore dead.
- `packages/auth/src/server/auth.ts:479` — rate rule targets `/forget-password`, which is not a
  1.7.x endpoint (the default 3/60 s still applies), so the rule is dead.
- `auth.ts:561-563` — `useLastLoginMethod` registered "so the sign-in page can hint"; the page
  never reads it.

## Unverified

- **Which handler wins `GET /setup/state` at runtime.** Static order says health; no test proves
  it. The supertest in issue 3 must be added before deciding the fix.
- Whether `AUTH_SECRET` is ever empty in a real deployment (which would make claim enforcement
  `not-configured` and hide issue 1 entirely).
- Whether production Traefik routes `/device` on the API host to the web app (would soften the
  `verification_uri` bug but not the missing `GET /device` claim).
- Whether `useSession().user.role` is hydrated on first paint for admins (flash of "Platform
  administration only" on `/upgrade`).
- Real behaviour of invite accept against a pre-existing email (500 inferred from the UNIQUE
  constraint; no test covers it).
- Whether `router.replace('/\\evil.com')` on Next 16.5.1 throws instead of navigating (the guard
  is still wrong regardless).
- Better Auth version drift: `bun.lock` pins 1.7.30, installed `node_modules` is 1.7.7; endpoint
  names/rate defaults were checked against 1.7.7 only.
- `@orpc/nest` duplicate-route behaviour is inferred from `Implement` →
  `toNestRouteDecorator` (`dist/index.mjs:79-110`) and module order; not exercised.
- No build, test, or runtime execution was performed (read-only mandate).
