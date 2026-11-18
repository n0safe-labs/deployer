# 30 — Setup & onboarding: the modern first run

Baseline: wave-2 ships a preflight
(`apps/api/shared/src/core/modules/setup/setup-preflight.ts`), a claim token
(`apps/web/src/domains/setup/claim.ts`), a non-secret draft
(`apps/web/src/domains/setup/draft.ts`) and a completion report
(`SetupComplete.tsx`). The engine is real; the shape is not: two wizard hosts, no
review, a `complete` step never set, no first deploy.

## 1. Modern direction

First run is the console's receipt for one irreversible act: evidence, never
congratulations.

- **One entry, one proof.** The installer prints a single `?claim=…` URL. That
  URL is the only door; the tab keeps the claim in `sessionStorage` and the
  address bar is cleaned on first load. No claim, no mutation.
- **Editorial data type, hairline rows.** `max-w-2xl`, `label · value · change`
  rows separated by 1px `border-border/60`, one card, no nested panels. Title in
  the display face at `text-2xl`; evidence (ports, hostnames, versions,
  durations) in `font-mono text-xs`; the rail is one line of type plus one 4px
  bar, not a numbered diagram.
- **Restrained colour, calm motion.** Three tones only: `failed` (destructive),
  `ok` (status-live), `skipped`/`waiting` (muted); a skipped check is never green
  and a row without evidence says "could not check". 200ms step changes, 500ms
  rail fill, no spinner above 16px, no auto-advance; the install timeline is the
  only continuous animation and it stops at the terminal event.
- **Mobile is read + one decision.** Same single column; the rail collapses to
  `Step n of 6 · label`; review rows stack; Install stays because it is one
  button. Configuration beyond the wizard is desktop-only. The operator on a
  fresh VPS can always tell what has been written, what a click does, and how to
  get back here.

## 2. Page organisation

### 2.1 The journey

Claim and preflight happen before the wizard: the installer prints
`setup.<host>/?claim=…`, the page adopts it, runs preflight, and mounts no wizard
while a required check fails. Step 6 is then the only destructive screen.

| Stage | Surface | Job | Ends when |
|---|---|---|---|
| 1 | wizard 1 | **Address** — sslip.io default, own domain, or tunnel | address chosen |
| 2 | wizard 2 | **Admin** — email, username, password + confirm | valid form |
| 3 | wizard 3 | **Database** — managed (default) or existing URL, inline probe | probe settled or skipped |
| 4 | wizard 4 | **Role** — found this cluster or join one (token inline) | choice made |
| 5 | wizard 5 | **Review** — all answers, "nothing has been changed yet", one Install | trigger accepted |
| 6 | wizard 6 | **Install** — sticky timeline → verification → **Complete** | verified, or explicitly unverified |
| 7 | console | **First-run band** — three checklist steps + "New service" | first project |
| 8 | `/dashboard/new` | **Guided deploy** — repo / image / compose → detect → deploy → **Open** | first live URL |

### 2.2 Step model — one reducer, six steps, one writer

`WizardStep = address | admin | database | role | review | install`. `install` has
three states (`running`, `verifying`, `complete`); `complete` is the run's
terminal state and the component `/setup` renders afterwards.

| Current | Target | Action |
|---|---|---|
| Mode, remote token, join-cluster, cluster (`mode-step.tsx`, `remote-token-step.tsx`, `join-cluster-step.tsx`, `cluster-step.tsx`) | step 4 Role | **merge** — one screen for found/join, token inline |
| — | steps 1 Address, 5 Review | **new** — no URL means no console; review is the destructive confirmation |
| Database + Account (`local-database-step.tsx`, `local-account-step.tsx`) | steps 3 and 2 | **rewrite** — profile becomes a Review row; confirm password, field errors |
| Progress (`progress-step.tsx`) | step 6 Install | **keep** — timeline, reconnect, verification |

Draft/resume: written before the trigger fires, no secret (address, admin
name/email, DB host + database, role, profile); the banner states its age and
contents, and a reload re-prompts for the password and join token. While the
server provisions, the wizard adopts the run from `setupState.bootstrapStrategy`;
a remote join never renders the fabricated
"Managed PostgreSQL · 127.0.0.1:5432/workspace" tiles.

Completion: one report (endpoint, admin email, cluster role, dashboard yes/no,
verified-from-this-browser row, `configuredAt`) with **Open the command center**
and **Copy invite link**. `markSetupComplete()` runs after verification, never on
the stream's `completed` event.

### 2.3 First-run band and guided deploy

The checklist moves from above the platform band (`dashboard-view.tsx:186`) to
directly below it: it is a to-do list, not platform state. Three steps, all
derived from queries the page already makes: connect a source, create a project,
deploy a service. The domain step goes; a public lane is a Network decision.
Dismissal becomes per install, not per browser: `ONBOARDING_DISMISSED_KEY` is
`localStorage`, which hides a fresh install from the second operator. Move it to
a server field and keep a 44px **Show setup** control in the page header.

`/dashboard/new` is the guided path: paste a repo URL, an image, or a
`docker-compose.yml`; detect the runner; create project + service + default
environments; deploy; end on **Open** with the live URL. Until environments seed
on create and the trigger honours the builder (`journeys.md` W1.11/W1.12), the
route is **absent** and the deploy step names the missing reason.

### 2.4 Failure and re-entry states

| State | What the screen says | The way out |
|---|---|---|
| no / wrong claim | "This host needs the setup link the installer printed." No mutation attempted. | print the reissue command (`deployer setup-url`), or open the printed URL |
| the host cannot be checked | one row naming the failure (API unreachable, or a required check failing), never a card with a spinner button | Re-check with a pending state, fix named, + Sign in |
| transient trigger failure | the failed stage named; fields retained | **Retry** re-fires the retained payload; **Start over** is the only destructive one, disabled while `provisioning` |
| reload / crash mid-provision | "A run is in progress on this node"; re-adopted stream, real strategy, no invented tiles | wait, or Retry after a terminal error |
| ingress swap tears the stream | "Reconnecting — the ingress is being replaced"; steps preserved | automatic; dead socket retries, live one heartbeats every 3s |
| verification failed | server row and browser row, each failed; success not claimed | Re-check, or **Open unverified** (labelled) |
| already configured / second operator | the completion report, not the wizard; the admin email is absent with the reason stated | Open console · Copy invite link · re-check; sign in (the band is per install) |

## 3. Destructive actions

1. **Delete the second wizard host.** `apps/web/src/app/setup/page.tsx` mounts
   `SetupWelcome` → `SetupWizard` while the setup app does the same. Web `/setup`
   redirects to `setupDestinationUrl` while `needsSetup`, then renders only
   `SetupComplete`. Risk: `WithSetup.ts` builds a relative destination today.
2. **Delete the Mode step and both remote sub-steps** in favour of one Role step:
   two fewer screens and the "reload shows a local run for a remote join" bug.
3. **Delete `ErrorScreen.tsx`** (dead-end, fire-and-forget `router.refresh()`) and
   the mesh `<details>` in the wizard; the failure row and Nodes replace them.
4. **Delete the phantom `complete` step**; it becomes Install's terminal state so
   rail and success agree.
5. **Delete `PostSetupHints`**, its root-layout mount (`app/layout.tsx:154`) and
   the hint procedures that write flags nothing reads.
6. **Delete the copy lies:** hardcoded `v1.0.0`, "Mesh node" eyebrow, the
   unconditional SQLite footer, and the install-profile choice on the Database screen.

## 4. New features & actions

| # | Capability | Value | Surface / API need | Effort | Depends on |
|---|---|---|---|---|---|
| F1 | **Address step** — sslip.io default, own domain, or tunnel; derives web/API origins and cookie domain | the first URL is correct and HTTPS exists on day one | wizard step 1; ingress/ACME | L | W1.7 |
| F2 | **Review + one Install** — every answer, "nothing changed yet", one destructive button | confirm facts, not a mode you no longer remember | wizard step 5 | S–M | — |
| F3 | **Resume + run adoption** — draft age/contents, discard, password re-prompt, adopt a server run | a reload or crash never costs an install | wizard; `sessionStorage`; `installId` | M | — |
| F4 | **Claim reissue / doctor** — `/setup` says how to get a new claim; `deployer setup-url` prints it | a lost tab is not a lost host | setup app + installer/CLI | S | W1.2 |
| F5 | **Verified completion report** — endpoint, role, dashboard, server + browser rows, invite link, re-check | the only place success is claimed, and it is evidence | `SetupComplete` + `usePlatformVerification` | S | — |
| F6 | **First-run band** — three derived steps, per-install flag, 44px dismiss, **Show setup** | onboarding survives a second operator and a dismissal | dashboard; one server field | S–M | — |
| F7 | **Guided first deploy** — repo / image / compose → detect → project + service + env → deploy → **Open** | dashboard to live URL under two minutes | `/dashboard/new`; env seeding + live URL | L | W1.11, W1.12 |
| F8 | **Setup status for re-entry** — configured at, which stages ran, re-run checks | a bookmarked `/setup` answers instead of redirecting | BFF `setup` module; `node-config` | S–M | — |

F7 stays absent until its dependencies land; the other seven ship independently.

## 5. Implementation plan

**P0 — one host, one success.** Redirect web `/setup` during `needsSetup`
(absolute destination); delete `ErrorScreen`; move `markSetupComplete` behind
verification, keeping the stream's `completed` as progress. Files:
`app/setup/page.tsx`, `middlewares/WithSetup.ts`, `setup-wizard.tsx`. Check: one
route serves a usable wizard; a bookmark after setup renders the report.

**P1 — six steps.** Add Review now and Address with W1.7, merge Mode/token/join
into Role, move the install profile to Review, set the terminal `complete`. Files:
`setup-wizard.tsx` + `steps/*`. Check: rail reads `Step n of 6`, "Done" renders,
no secret leaves the trigger payload.

**P2 — failure and re-entry.** Implement §2.4 as copy and controls: claim refusal
with reissue command, preflight re-check, Retry vs Start over, adoption without
fabricated tiles, verification failure with an unverified exit. Check: every row
has a reachable control.

**P3 — first-run band.** Move the checklist below the band, cut to three steps,
add the per-install flag, 44px dismiss and **Show setup**; delete
`PostSetupHints`, its mount and the hint procedures. Check: a failed GitHub read
renders "couldn't check", not an incomplete step.

**P4 — guided deploy.** Ship `/dashboard/new` after W1.11/W1.12: source picker,
detection, create project + service + environments, deploy, live URL with
**Open**. Check: a public Dockerfile repo reaches a live URL in ≤ 2:00.

## 6. Acceptance criteria

1. On a clean host the printed claim URL reaches a signed-in command center; the
   web host never renders a wizard; all six rail segments fill.
2. A reload during provisioning adopts the same run, invents no infrastructure and re-asks no held secret.
3. A transient failure at Review keeps every non-secret field; Retry re-fires the
   retained payload; Start over is the only destructive control, disabled while
   provisioning.
4. A missing or incorrect claim performs no setup mutation and names the exact
   command that prints a valid link.
5. Success is claimed only after the server ingress check and this browser's
   probe pass; an unverified exit is labelled and offers a re-check.
6. The first-run band ticks from real resources, is dismissed per install, is re-openable from the
   header, and ends on a live URL with **Open**.

Cross-slice: deploy-journey detail belongs to slice 33; the failure-row primitive should match slices 08/50.
