# 11 — Auth, setup & onboarding

Scope: `apps/web/src/app/{auth,setup,invite,device,manage}`, `(app)/page.tsx`,
`components/{auth,setup,signout}`, and the shared wizard both surfaces render
(`packages/ui/src/components/setup/**`).

## Scorecard

| Dimension | Score | One line |
|---|---|---|
| Hierarchy | 3 | Each auth card asks one thing and the wizard's step indicator is honest about position; but the post-sign-in destination is a marketing page, and the wizard header talks about nodes before it has told you what you are installing. |
| Consistency | 2 | Signin/signup are carefully built; forgot/reset/invite are hand-rolled outside `<form>`, `/auth/me` is a second account surface with its own heading, and the manage console is a different design system. |
| Density | 3 | Wizard steps are airy but single-purpose and the progress list is scannable; the landing page is a five-card marketing page inside a private console. |
| States | 2 | The provisioning/verification states are the best in the app, but retry resets, the draft is memory-only, sign-out does not move you, and token pages SSR the wrong state. |
| Access | 3 | Sign-in/sign-up wire labels, `aria-invalid`, `aria-describedby` and `role="alert"`; the setup account step, invite and reset do not, and Enter does not submit three of the forms. |
| Copy | 3 | Mostly plain and honest ("nothing here says whether the address exists"); jargon ("mesh node", "local SQLite registry"), a literal `&apos;`, and a hardcoded version chip drag it down. |

## What already works

- Sign-in is the model the rest should follow: labels, correct `autoComplete`
  (`username` / `current-password`), `aria-invalid`, `aria-describedby`,
  `role="alert"` on field errors, inline submit spinner, a network-failure catch
  that does not leave the button spinning, and a real 2FA challenge branch with
  TOTP / backup-code toggle.
- The wizard's failure surfaces are unusually good: terminal state is sticky
  (`events.find`, not `events.at(-1)`), the reconnecting notice explains the
  ingress swap instead of looking hung, the exit is gated on verification,
  "continue anyway" appears only after a visible failure, and "Retry the failed
  step" re-runs the handover instead of the whole install.
- Setup gating is deliberately layered (middleware + sign-in + sign-up) with
  `/setup` excluded so it cannot loop, and `redirect` normalises any non-`/`
  target — no open redirect from `redirectTo`.
- Forgot-password refuses to confirm whether an address exists, and says so in
  the copy rather than pretending mail was delivered.
- Device approval shows which account is acting and what scopes are requested
  before the approve button submits.

## Findings

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| 11-01 | S1 | Setup / error recovery | `packages/ui/src/components/setup/setup-wizard.tsx:309-316`, `:500-513`, `:428-441` | The only recovery control on a failed initialize is an alert button labelled **Retry** that calls `handleReset`, which wipes `WizardState` back to `initialState` and returns to step 1 (`mode`). | A transient API/network error (likely during first boot) discards the admin username, email, **password**, the existing-DB URL with its password, and the swarm choice. The operator believes the same input was resubmitted; the install instead restarts with fields they must retype, and an admin password they no longer know whether they set. | Split the two actions: `retryStep()` re-fires `triggerInit.mutate` with the retained payload; `startOver()` keeps today's reset and is labelled "Start over". Never label the destructive one "Retry". | S |
| 11-02 | S2 | Setup / recovery | `packages/ui/src/components/setup/setup-wizard.tsx:163-176`; `packages/ui/src/components/setup/steps/progress-step.tsx:111-153` | Reload mid-provision sets `step: 'local-progress'` for **both** strategies. `ProgressStep` then receives `{mode:'local', username:'', email:'', dbMode:'managed'}` for a remote join. | Reloading a remote join shows a blank **Admin** tile and a fabricated **Managed PostgreSQL · 127.0.0.1:5432/workspace** — a database that does not exist on this node. At the moment the operator is most anxious, the screen reports infrastructure that is not there. | Add a `remote-progress` recovery branch that passes the remote context (no admin/db tiles), or make the tiles conditional on evidence from the server (`recovery && mode === 'remote'` ⇒ no tiles). | S |
| 11-03 | S2 | Setup / persistence | `packages/ui/src/components/setup/setup-wizard.tsx:133` | Entire draft lives in `useState`; nothing is persisted, and there is no beforeunload warning. | Any reload, accidental back gesture or browser crash before `triggerInit` returns the operator to step 1 with an empty form — including the DB URL they pasted from a secret manager. There is no "resume where you were" to discover. | Persist the non-secret draft (mode, dbMode, dbUrl without password, managedWeb, swarm draft) to `sessionStorage` keyed by install id; deliberately exclude the password and re-prompt for it. | M |
| 11-04 | S2 | Redirect targets | `apps/web/src/app/auth/signin/_utils/url.ts:15-21`; `apps/web/src/app/auth/signup/page.tsx:88-91`; `apps/web/src/app/(app)/page.tsx:67-75`; `apps/web/src/app/manage/web-app/web-app-view.tsx:166-170` | With no `redirectTo`, sign-in and sign-up land on `/` — the public landing page, whose hero always renders a **Sign in** button regardless of session. Hand-written sign-in links (`/manage/web-app`, landing) carry no return path. | Signing in successfully dumps the operator back on marketing and offers them "Sign in" again; they must know `/dashboard` exists. The manage console's "Sign in" loses the console URL, so the admin arrives at the dashboard instead. | Default `getPostSignInTarget()` to `/dashboard`; make the landing hero session-aware (`Dashboard` when a session exists); add one `signInHref(returnTo)` helper and use it for every hand-written link. | S |
| 11-05 | S2 | Auth errors | `apps/web/src/app/auth/signin/page.tsx:193-195`, `:465-479`; `apps/web/src/app/auth/_utils/dev-only.ts:29-40` | Auth failures are mapped by regexing the English `error.message`, not `error.code`. `signInErrorHint` tests `invalid\|incorrect\|credentials\|password` before rate limits, so any message containing "password" never reaches the rate-limit hint. | Unverified email, banned account and provider failures show a raw server string with no next step; a rate-limited operator is told to check their password. Any change to the server copy silently disables the hints. | Switch on `res.error.code` (`INVALID_EMAIL_OR_PASSWORD`, `TOO_MANY_REQUESTS`, `EMAIL_NOT_VERIFIED`, banned) and keep copy in a table; order rate limit above credentials. | S |
| 11-06 | S2 | Forms / keyboard | `apps/web/src/app/auth/forgot-password/page.tsx:96-102`; `apps/web/src/app/auth/reset-password/page.tsx:120-127`; `apps/web/src/app/invite/page.tsx:234-244` | The submit `Button` sits outside any `<form>` and calls `onClick`; unlike sign-in/sign-up, Enter in the last field does nothing. | Keyboard users cannot submit the password-reset or invitation form with Enter, and password managers' "submit" heuristic does not fire. Three of the seven auth pages behave differently from the other four. | Wrap each in `<form onSubmit>` and make the button `type="submit"`. | S |
| 11-07 | S2 | Sign-out | `apps/web/src/components/signout/signoutButton.tsx:13-27`; `apps/web/src/components/signout/revalidateAll.action.ts:5-8` | The action awaits `signOut` then fire-and-forgets `revalidateAllAction`, which only revalidates `/`. No navigation and no query-cache clear. **[runtime]** | After signing out the operator stays on the dashboard page they were on; React Query still serves the cached data, and every action then fails. On a shared machine this reads as "sign-out did not work". | `await signOut`; `queryClient.clear()`; `router.replace('/auth/signin')` (or a server action that redirects). Drop `revalidatePath('/')`. | S |
| 11-08 | S2 | Setup / controls | `packages/ui/src/components/setup/setup-wizard.tsx:309-316`, `:163-176`, `:523-529` | "Start over" is present in the footer on every step, including while provisioning, but during provisioning the render-time recovery block immediately re-adopts the server run and returns to the progress screen. | The control visibly does nothing at the only time an operator would reach for it; clicking it repeatedly is the natural response, and there is no message saying the run belongs to the server. | Disable it while `setupState.state === 'provisioning'` with a tooltip ("a run is in progress on this node"), or make it abort the run explicitly. | S |
| 11-09 | S2 | Wizard progress | `packages/ui/src/components/setup/setup-wizard.tsx:34-43`, `:535-560`; `packages/ui/src/components/setup/step-indicator.tsx:16-40` | `'complete'` is in `WizardStep` and in both label arrays but is never set; the flow stops at `local-progress` / `remote-progress` (index 4 of 6 or 5). The indicator therefore reads "Step 5 of 6" with the last segment eternally unfilled, and "Done" never appears. | The success screen claims success while its own progress bar says one step remains, so operators wait for a step that will not come. | On `completedEvent`, either set `step:'complete'` (and render the success/Continue view under it) or drop `'complete'` from the union and the label arrays. | S |
| 11-10 | S2 | Manage console / contrast | `apps/web/src/app/manage/web-app/web-app-view.tsx:72-93`, `:125-130`, `:332-339`, `:599`, `:612` | Status colours are raw hex (`#22c55e`, `#f59e0b`, `#ef4444`, `#64748b`) and dark-tuned palette steps (`text-emerald-300`, `text-red-300`, `text-amber-300`, `text-sky-300`, `bg-emerald-500/10`). | In the light theme those text colours sit at roughly 1.5–2:1 on the card background: "healthy", the lifecycle state and the ingress link are effectively unreadable. The LED colours also bypass the status vocabulary used everywhere else. | Use `StatusBadge`/`StatusDot` and the `status-*` tokens, or give each tone a light/dark pair (`dark:text-emerald-300`). Remove the hex literals from the `Led` map. | S |
| 11-11 | S2 | Setup / admin account | `packages/ui/src/components/setup/steps/local-account-step.tsx:35-39`, `:166-262` | The founding admin password has no confirmation field and no reveal-on-blur summary; the step's field errors are plain `<p>` with no `aria-invalid`, no `aria-describedby`, no `role="alert"`. | A typo in the one password that creates the platform owner locks the first admin out of a fresh install with no recovery (no mail transport, no reset flow reachable yet). Screen-reader users also get no association between error text and field. | Add `confirmPassword` with a Zod `.refine` (as `signup/schema.ts` already does) and wire the errors the way `signin/page.tsx:379-460` does. | S |
| 11-12 | S2 | Account surface | `apps/web/src/app/auth/me/page.tsx:596-619` vs `:803-811`; `:251-262` | The Profile tab hardcodes "Two-Factor Authentication — Not configured" with a permanently disabled **Enable** button, while the Security tab renders `SecurityPostureCard` from `session.user.twoFactorEnabled`, and sign-in already supports the challenge. The page also uses its own `text-3xl font-bold` + icon heading instead of `PageHeader`. | A user with 2FA enabled is told it is not configured and offered a dead control; two account surfaces disagree about the same fact. The page does not look like the rest of the console. | Delete the hardcoded 2FA row and route "Enable" to the Security tab; switch the header to `PageHeader`. | S |
| 11-13 | S3 | Copy | `packages/ui/src/components/setup/steps/progress-step.tsx:578` | `getDescription` returns a JS string containing `what&apos;s`, an HTML entity that is only decoded in JSX text. | The progress screen renders "Click any step to see what&apos;s happening behind the scenes." on the screen the operator stares at longest. | Use a plain apostrophe (or a typographic `’`). | S |
| 11-14 | S3 | Password fields | `apps/web/src/app/invite/page.tsx:211-233`; `apps/web/src/app/auth/reset-password/page.tsx:97-115`; `packages/ui/src/components/setup/swarm-participation-form.tsx:352-360` | Invite, reset-password and the join-token field use raw `<Input type="password">` with no reveal control, while sign-in/sign-up use `PasswordInput`; invite and reset also lack a confirm field. | The two flows where a mistyped password is unrecoverable (invitation acceptance, password reset) are the two where you cannot see what you typed. | Use `PasswordInput` in all three; add confirm to reset (invite already sets the password once, add it there too). | S |
| 11-15 | S3 | Token pages | `apps/web/src/app/auth/verify/page.tsx:24-27`, `:44-48`; `apps/web/src/app/auth/reset-password/page.tsx:27-30`, `:77-85`; `apps/web/src/app/invite/page.tsx:43-46`, `:159-167` | Each page re-implements `readToken()` behind `typeof window` inside a `useState` initializer, so SSR renders the *no-token* state and hydration swaps in the real one **[runtime]**; the verify page's comment claims the opposite. Dead-end states ("This link is incomplete", "cannot be used") offer no link onward, and the token stays in the URL/history after use. | A visible flash of "This link is incomplete / cannot be used" on every valid link; a hydration mismatch in dev; a user who is told to "request a new one" has no link to do it. | One `<TokenGate extract>` that reads the token after mount and renders a neutral "Checking the link…" until then, strips it with `history.replaceState`, and always renders a "Request a new link" action. | M |
| 11-16 | S3 | Wizard copy / trust | `packages/ui/src/components/setup/setup-wizard.tsx:340-346`, `:354-356`, `:518-522`; `steps/progress-step.tsx:499-508` | Hardcoded `v1.0.0`; eyebrow reads "Mesh node"; footer asserts "Node identity persists to the local SQLite registry on this machine" on every step, including a remote join where it is false; the remote flow's "Continue to dashboard" calls `window.location.assign` with no credentials. | A wrong version string is a support hazard on a self-hosted appliance, and the footer describes internals instead of what the operator must do. The remote flow's exit button promises a dashboard it will not reach. | Read the version from the build (`NEXT_PUBLIC_VERSION` / `package.json`), drop the SQLite line or make it conditional on the local branch, and label the remote exit "Go to sign in". | S |
| 11-17 | S3 | Post-setup hints | `apps/web/src/components/setup/post-setup-hints.tsx:184-189`, `:43`, `:72`, `:101`, `:130`; mounted at `apps/web/src/app/layout.tsx:154` | `localStorage.getItem`/`removeItem` in the effect are unguarded (the module's own `readDismissed` catches, this does not), and the effect lives in the **root** layout. All four hints route to generic pages (three to the projects list, one to settings/account) rather than the setting they name. | In a storage-restricted browser the throw reaches the root error boundary and takes down whichever page happened to load first. The hints name four setup tasks but none of the "Configure" buttons lands on the control being described. | Wrap the two calls in try/catch like `readDismissed`; point scanning/notifications/domain hints at the specific settings routes. | S |
| 11-18 | S3 | Setup failure screen | `apps/web/src/app/setup/_component/ErrorScreen.tsx:12-37`; `apps/web/src/app/setup/page.tsx:40-45` | `ErrorScreen` imports the app-local `@/components/ui/button` instead of the shared button, has no pending state on **Retry** (`router.refresh()` is fire-and-forget), and the page offers no way out — no sign-in link, no docs, no setup-status detail. | When the API is unreachable at `/setup` the only screen the operator sees is a dead end with a button that gives no feedback, on the one route the middleware sends them to. | Use the shared `Button`, add `isPending`/disabled while refreshing, and add "Sign in" alongside the retry. | S |

## Systemic issues

1. **No form primitive for auth pages.** Four of seven auth surfaces hand-roll
   their fields and submit (`forgot-password/page.tsx:96`, `reset-password/page.tsx:120`,
   `invite/page.tsx:234`, plus the device review buttons) with no `<form>`, no
   shared error component, and no Enter handling. Sign-in/sign-up then duplicate
   the correct pattern (`aria-invalid` + `aria-describedby` + `role="alert"`) four
   times. One `<AuthForm>` (or just copying the sign-in field into a `FormField`)
   removes both the accessibility gap and the divergence.
2. **The `redirectTo` contract is only honoured when the middleware supplies
   it.** `WithAuth.ts:160-166` correctly appends `redirectTo`; every hand-written
   entry point drops it (`web-app-view.tsx:167`, landing `(app)/page.tsx:69`,
   `signup` fallback `'/'`), and the default is `/`. Result: #11-04. One
   `signInHref(returnTo)` helper used by every link fixes the class.
3. **The wizard is a step machine with two writers and no persistence.**
   Render-time recovery (`setup-wizard.tsx:163-176`) and the event handlers both
   assign `state.step`, so reset, retry and re-adoption disagree (#11-01, #11-02,
   #11-08). A single reducer with explicit `RETRY_STEP` / `START_OVER` /
   `ADOPT_SERVER_RUN` transitions plus a `sessionStorage` draft (no password)
   would collapse all three findings.
4. **Onboarding surfaces are outside the token system.** Raw palette steps and
   hex colours appear in `web-app-view.tsx:72-93,125-130,332-339`,
   `local-account-step.tsx:235-237`, `progress-step.tsx:162,255-259`,
   `swarm-participation-form.tsx:439,487`, and the landing feature icons
   (`(app)/page.tsx:90-114`). Several of them are dark-only and fail in light
   mode (#11-10). The shared `status-*` vocabulary already exists.
5. **Token-in-URL pages are three copies of the same unsafe pattern.**
   `verify`, `reset-password` and `invite` each read the query string in a
   `useState` initializer behind `typeof window` (#11-15), each rendering a
   different wrong state on the server. One helper, one loading state, one
   onward link.

## Quick wins

- Default `getPostSignInTarget()` to `/dashboard` and make the landing hero
  session-aware — the single highest-impact line in this slice.
- Wrap forgot/reset/invite buttons in `<form>` (three files, six lines) so Enter
  submits.
- `progress-step.tsx:578`: `&apos;` → `'`.
- Replace the progress alert's "Retry" with explicit **Retry** (`triggerInit` with
  the retained payload) and **Start over**.
- `signoutButton.tsx`: await the revalidate, clear the query cache, redirect to
  `/auth/signin`.

## Open questions

- Is the post-setup hint queue intended per **browser** or per **install**? The
  flag is `localStorage` and consumed by the first page that loads in that
  browser, so on a second operator's browser the hints never appear.
- Should a joining (remote) node end at the dashboard, the sign-in page, or the
  API console? No credentials exist in the browser after a join, but the button
  says "Continue to dashboard".
- Is `/auth/me` still a supported surface, or is `dashboard/settings/account`
  canonical? They overlap in name, sessions and security, with different
  capabilities.
- Should a signed-in operator ever see the landing page, or should `/` redirect
  to `/dashboard`?
- There is no "remember me" or stated session lifetime anywhere in the sign-in
  UI. Is that deliberate for a private console (short server session) or an
  omission?
