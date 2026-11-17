# 48 — Setup & onboarding redesign

## Verdict

Setup is a good provisioning engine wearing a wizard's clothes. The failure
surfaces are the best in the product (`progress-step.tsx:71-93, 369-452`), yet the
first-run programme has no shape: a duplicate wizard host, a phantom final step, a
success toast that fires *before* the ingress swap, a marketing page where the
dashboard should be, and three onboarding systems that disagree about "done". The
target is one journey, six screens, one completion surface, one checklist — and
secrets that never leave the tab.

Evidence: `11-auth-onboarding.md` (11-01…11-18), S-10, CC-06/07/14/18,
`setup.md` §3.2/§3.4/§3.5/§3.9/§3.11 #34, `journeys.md` J1/W1.

## Target design

**Job:** take an operator from `docker compose up` to a live URL they can open,
without retyping a secret, without a step that cannot finish, and without a
"success" the platform has not verified.

### Journey — 6 wizard screens, 3 console screens

| # | Surface | Screen | Ends when |
|---|---|---|---|
| 0 | terminal | preflight ticks, secrets generated, **claim URL printed** | operator opens the URL |
| 1 | `setup.<host>/?claim=…` | **Welcome & preflight** — what is installed, address (sslip.io default / own domain / tunnel), per-check result | all blocking checks pass |
| 2 | wizard | **Admin** — email, username, password + confirm | valid form |
| 3 | wizard | **Database** — managed (default) or existing URL; inline probe; install profile under "Advanced" | probe settled or skipped |
| 4 | wizard | **Cluster role** — Swarm founding policy | choice made |
| 5 | wizard | **Review & install** — every choice, "nothing has been changed yet", one button | trigger accepted |
| 6 | wizard | **Provisioning** — sticky timeline, reconnect notice, per-step duration, logs; then **verification** | API + dashboard verified |
| 7 | wizard | **Complete** — what exists, sign-in state, where next | primary button |
| 8 | console | **Command center** — checklist (3 steps) + "New project" | first project |
| 9 | console | **Quick deploy** `/dashboard/new` — repo / image / compose → detect → deploy → live URL | first `success` with a URL |

Remote join is its own 5-screen branch: Welcome → **Join token** → **Role** →
Review/Install → Complete. It skips Admin, Database and Cluster role (inherited,
`join-cluster-step.tsx:86-96`) and must not claim a dashboard it does not have
(11-16).

```
setup.<host>/?claim=…                              [light/dark]
┌────────────────────────────────────────────────────────────────┐
│ Deployer · Self-hosted                 Step 5 of 6 · Install   │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░ │
├────────────────────────────────────────────────────────────────┤
│  Review the install                                            │
│  Admin     ada@example.com             [change]                │
│  Database  Managed PostgreSQL          [change]                │
│  Cluster   Founding manager + worker   [change]                │
│  Nothing has been changed on this node yet.                    │
│  [ Back ]                                [ Install ]           │
├────────────────────────────────────────────────────────────────┤
│  Draft saved · password never stored           Start over      │
└────────────────────────────────────────────────────────────────┘
```

Mobile: the same single column (the wizard is already `max-w-2xl`); the rail
collapses to `Step n of 6 · label` + one bar; review rows stack; the checklist
becomes a card list; quick deploy is one column. No 9-column table.

### Step model (one reducer, one writer)

`WizardStep = welcome | admin | database | cluster | review | install | complete`
(plus `join-token | role`). One reducer owns `step`, `draft`, `run` and
`verification`; today two writers disagree (`setup-wizard.tsx:163-176` render,
`:210-307` handlers), the root of 11-01/02/08.

- **Skip:** remote skips 3 steps; invite is optional. Address is a default, not a
  skip — no address means no URL.
- **Resume:** a non-secret draft (mode, dbMode, DB host/db name with password
  stripped, swarm draft, address) in `sessionStorage` keyed by install id; **never**
  the admin password, DB password, claim token or join token. Reload re-prompts for
  the password. During provisioning, adopt the server run with the real
  `bootstrapStrategy`, so a remote join never renders the fabricated
  `127.0.0.1:5432/workspace` tile (11-02, `progress-step.tsx:138-153`).
- **Retry vs start over:** `retryStep()` re-fires the retained trigger payload
  (memory only); `startOver()` clears the draft, is labelled **Start over** and is
  disabled while `setupState.state === 'provisioning'` (11-01, 11-08). One
  `FailureNotice` re-runs the failed stage, replacing the two "Retry" alerts that
  call `handleReset` (`setup-wizard.tsx:428-441, 500-513`).

### "Setup complete" and where it lands

One completion surface, rendered at step `complete` and by `/setup/done`
(`setup-done.controller.ts:37-111`): endpoint, admin email, cluster role, dashboard
yes/no, a verification row ("verified from this browser / not verified"), and two
actions — "Open the command center" and "Copy invite link". `markSetupComplete()`
moves to *after* verification and sign-in; today it runs on the `completed` event
(`setup-wizard.tsx:180-189`) and before sign-in (`progress-step.tsx:495-499`).
`getPostSignInTarget()` defaults to `/dashboard`; `/` redirects there when a
session exists (11-04, `auth/signin/_utils/url.ts:15-21`, `(app)/page.tsx:67-75`).

### Page inventory

| Current | Target | Action |
|---|---|---|
| `apps/setup` `/setup` (wizard) | canonical wizard | **keep** |
| `apps/web/src/app/setup/page.tsx` + wizard mount (`:38-45`) and `loading.tsx:3-8` | `/setup` redirect; the setup app's shell is the only fallback | **split/delete** (S-10) |
| `/setup/done` (`setup-done.tsx`) | same completion component | **merge** |
| `(app)/page.tsx` marketing landing | redirect to `/dashboard` when signed in | **move** (slice 49 keeps public copy) |
| dashboard `OnboardingChecklist` | the only checklist, below the band | **keep, fix** |
| `PostSetupHints` toasts + `app/layout.tsx:154` | — | **delete** |
| `/dashboard/new` | quick deploy | **new** |
| `/invite`, `/device` | unchanged routes, fixed forms | **keep** |

### Component inventory

Reuse: `StepIndicator`, `ProgressTasks`, `ConnectionStatus`, `PasswordInput`,
`StatusBadge`, `Panel`, `EmptyState`, `PageFrame`. Extract: `WizardFrame` (header +
rail + card + footer), `SetupFailure`, `SecretField` (reveal + confirm + never
persist), `PreflightList`, `ReviewRow`.
Delete: the two `Alert` retry blocks, the mesh `<details>` in onboarding
(`setup-wizard.tsx:384-394` — node mesh state is a Nodes surface), the three label
arrays (`:96-98`), `ErrorScreen.tsx`.

## Destructive actions

1. **Delete the second wizard host.** `apps/web/src/app/setup/page.tsx:38-45` mounts
   `SetupWizard` with an adapter lacking `retryHandover` and mesh
   (`domains/setup/api.ts:25-43`), contradicting `apps/setup/.../setup.tsx:20-27`
   (`setup.md` #34). Risk: `WithSetup.ts:62-89` redirects to a relative `/setup`; the
   redirector needs an absolute `setupDestinationUrl`, and dev single-origin
   installs keep an override.
2. **Delete the 16 px spinner page** (`setup/loading.tsx:3-8`, S-10) and the
   duplicate failure alerts (`setup-wizard.tsx:428-441, 500-513`) plus
   `ErrorScreen.tsx` (11-18). One `SetupFailure` owns copy, retry and escape.
3. **Delete `PostSetupHints`** and its root-layout mount (11-17,
   `post-setup-hints.tsx:184-189`, `app/layout.tsx:154`). Root layout must not own
   onboarding; the four toasts route to generic pages.
4. **Delete the hint API.** `setup.listPostSetupHints` / `dismissPostSetupHint`
   (`app.contract.ts:286-300`, `setup.controller.ts:316-364`,
   `domains/setup/endpoints.ts:20-21`) is a stub no UI calls, writing
   `node_config.postSetupFlags` never read back (`setup.md` §3.11 #28-29). **API
   deletion**; until it lands the procedures return `410`.
5. **Delete the false success.** The `completed`→toast+flag
   (`setup-wizard.tsx:180-189`) fires before `promote_ingress`
   (`progress-tasks.tsx:331-352`) and before sign-in.
6. **Delete `'complete'` ambiguity** (11-09): the step becomes real, so the rail
   fills its last segment and "Done" is reachable.
7. **Copy deletions:** `v1.0.0` (`:354-356`), "Mesh node" (`:340-346`), the
   unconditional SQLite footer (`:518-522`), `&apos;` (`progress-step.tsx:578`) —
   11-13/11-16. All UI-only except (1) and (4); `DELETE-LIST.md` groups them.

## New features & actions

| # | Capability | Value | Surface / API need | Effort |
|---|---|---|---|---|
| F1 | **Resume after restart** — draft + run adoption + password re-prompt | a reload, back gesture or crash never loses an install | wizard; `sessionStorage`; `installId` on `SetupStateSnapshot` | M |
| F2 | **Preflight** — Docker ≥ 24, ports 80/443/2377/7946/4789/51820, WireGuard, RAM/disk, DNS, already-installed | failures before the destructive step, with the exact fix | installer + welcome screen; extend `shared/src/server/preflight/checks.ts` (DB/Redis only today) | S–M |
| F3 | **Claim token** — printed by the installer, required by `trigger` and probes; `/setup/*` 409 after done | proves ownership of the box; closes setup.md §3.2/§3.5 | `setup` app + BFF; header or first-load cookie | M |
| F4 | **Import compose** — paste/upload `docker-compose.yml` → service preview → project + services | the existing fleet's first deploy is one paste | quick deploy; parser exists (`compose-parser.ts:1-25`), builder exists (`docker-compose-builder.strategy.ts`) | M |
| F5 | **Sample project** — one-click template | an empty install can demonstrate a deploy in seconds | quick deploy; template contract exists (`contracts/bff/modules/template/*`), no web UI | S–M |
| F6 | **Guided first deploy** — repo/image → detect runner → project + service + env → deploy → **Open** live URL | dashboard → live URL in ≤ 2:00 | `/dashboard/new`; needs env seeding + live URL (journeys W1.11/12) | L |
| F7 | **Invite team during setup** — optional, from Complete | the second operator exists before the first deploy | wizard/Complete; copyable invite link, no mail guarantee | S–M |
| F8 | **Setup report** — what was checked, when, re-run | the honest counterweight to a success toast | Complete; reuse `usePlatformVerification` | S |

F6 cannot ship before environments are seeded on `createProject` and the trigger
honours the service's builder (`journeys.md` steps 12-18). Until then
`/dashboard/new` is absent (not disabled) and the checklist's deploy step links to
the manual wizard with the missing reason stated.

## Implementation plan

**P0 — truth and secrets.** Move `markSetupComplete` behind verification + sign-in;
remove the `completed` toast; split `retryStep`/`startOver`; disable "Start over"
while provisioning; fix 11-02 tiles; add confirm and
`aria-invalid`/`aria-describedby`/`role=alert` to `local-account-step.tsx:166-262`;
replace `&apos;`. Acceptance: killing the network at review then retrying keeps
every field; a failed sign-in shows no hint queue; a remote reload shows no DB tile.

**P1 — one wizard host and the step model.** Add `WizardFrame`, the reducer and the
7-step order; delete the web wizard mount and `loading.tsx`; make `/setup` redirect;
merge completion with `setup-done`. Acceptance: one URL serves a usable wizard; the
rail reads `Step n of 6`; "Done" renders.

**P2 — preflight, claim, review/complete.** Welcome/preflight screen, `?claim=`
validation, review screen, report row. API: claim header on `triggerInitialize` and
probes, 409 after `setup_done`. Acceptance: a claim-less trigger is rejected with a
stated reason; a blocked port names the fixing command.

**P3 — post-setup.** Delete `PostSetupHints` + mount + hint procedures; fix
`OnboardingChecklist` (`isError` ≠ not done CC-07; below the band CC-06; lane step →
Ingress CC-14; 44 px dismiss + install-keyed flag + "Show setup" CC-18). Acceptance:
a 500 on the GitHub list reads "couldn't check — retry".

**P4 — first deploy.** `/dashboard/new` (F4/F5/F6), optional invite (F7), after
W1.11/W1.12. Acceptance: a public Dockerfile repo reaches a live URL from the
checklist in ≤ 2:00, with the URL in the deployment row.

## Acceptance criteria

1. On a clean host, the claim URL reaches a signed-in command center; every rail
   segment fills.
2. A reload during provisioning resumes the same run, shows no fabricated
   infrastructure, and never re-asks for a secret already held in memory.
3. A transient failure at review keeps mode, database URL (password redacted),
   address and cluster choice; only "Start over" is destructive.
4. No success claim appears before API + dashboard verification; a "Continue
   anyway" completion is labelled unverified and offers re-check.
5. `/setup` on the web host renders no wizard; a bookmarked setup host after
   completion renders the one completion component.
6. One checklist, one surface; a failed read is never rendered as an incomplete
   step.

## Open questions

- Is the claim token the long-term entry, or does the CLI (`deployer start`) own
  first-run (setup.md:10)? If `apps/setup` is deleted, does the six-screen wizard
  move into the web app and does this host boundary invert?
- Should the install profile (dashboard vs API-only) stay on the Database screen
  (`local-database-step.tsx:302-333`) or move to Review as a two-chip choice?
- Does `/device` belong in first-run at all? It requires an existing session
  (`device/page.tsx:307-324`), so it cannot bootstrap; confirm the CLI uses the
  claim token instead (slice 47/49 boundary).
- Is the checklist per install or per operator (CC-18/11-17)? Per browser hides a
  fresh install from the second operator; per install needs a server field.
