# 33 — First-run journey: `compose up` → first live URL

## Verdict

First-run is five products stitched together: an installer ending in an
SSH-tunnel paragraph, a wizard with no review and no address, three completion
surfaces, a checklist computed from unrelated pages, and a first deploy that
finishes on a table which never shows the URL. No screen owns "the first live URL".

The target is a **commissioning sheet**: six screens after the terminal, one
decision each, one review, one verified hand-off, then one "deploy something"
path ending in **Open**. Failure is a named stage, a reason and one next action.

## What the walk found

| Class | Evidence |
|---|---|
| **Drop-off — entry** | `install.sh` prints a multi-paragraph tunnel recipe after `compose ps`; the claim URL contains a token easy to lose (`scripts/install.sh:360-376`). If setup is reached directly (dev `compose up`), no claim is printed and none is required when `AUTH_SECRET` is absent (`setup-claim.service.ts:12-48`). |
| **Drop-off — address** | There is no address decision anywhere in first-run. Every host is `<svc>.[prefix.]deployer.localhost` and HTTP only (`hostname.service.ts:5-18`); a remote operator cannot open the first live URL without an SSH tunnel per host. |
| **Drop-off — no review** | The account screen's Continue calls `triggerInitialize` directly (`setup-wizard.tsx:275-303`). The last form is the destructive button: no summary, no "nothing has been written yet". |
| **Drop-off — database** | The probe is advisory and can continue on "unreachable" (`local-database-step.tsx:128-137`), but it refuses private/loopback DBs, while the managed panel advertises fixed facts (`/var/lib/mesh/pgdata`, PostgreSQL 16) the server never sent (`:182-197`). A wrong DB therefore fails minutes later inside provisioning. |
| **Drop-off — first deploy** | Create project → open project → eight-step service wizard → deploy → land on `/dashboard/deployments`, where the URL renders only from `domainUrl` (`deployments-table.tsx:174-183`). The lane URL already exists in the service overview (`service-overview-view.tsx:242-263`) but is not reused here. `createProject` seeds no environments (`project.service.ts:95-124`). |
| **Duplicate** | Two setup hosts and adapters (`apps/web/src/app/setup/page.tsx:19-87` vs `apps/setup/src/views/pages/setup.tsx:32-57`), two draft stores, two preflight lists, two completion components. |
| **Fake success** | `markSetupComplete()` fires on the stream's `completed`, before the ingress swap and browser verification (`setup-wizard.tsx:193-201`), then again in Continue (`progress-step.tsx:495-498`). Header says "Mesh node" / `v1.0.0`; a skipped required preflight counts as ready (`setup-preflight.ts:333-337`). Recovery always sets `local-progress` and the local DB tile, even for a remote join (`setup-wizard.tsx:175-187`). |
| **Fake state** | The checklist treats a failed query as "not done" (`onboarding-checklist.tsx:93-106`), links to legacy `/dashboard/admin/providers/...`, dismisses per browser forever (`:110-117`), and is never shown to the second operator. `listPostSetupHints` still ships a constant (`setup.controller.ts:174-221`). |

## 1. Modern direction

**Commissioning sheet, not a wizard.** The install is a record being written on a
machine; the UI should look like a competent commissioning record.

- **Type**: display face for stage titles, 14 px body, mono for every host, port,
  command, token and duration. No marketing subheads.
- **Colour**: neutral paper; amber only for "decision required"; emerald strictly
  after a check or endpoint answers; red only on a failed stage. No rainbow card
  grid (`mode-step.tsx:32-65`).
- **Layout**: one 680 px column. On ≥lg a quiet ledger lists Host, Admin,
  Address, Data, Review; mobile replaces it with `Step n of 5 · Review` and one
  bar. Each screen has one primary action.
- **Motion**: 150 ms state transitions only. A stage shows elapsed time and one
  line of evidence instead of an indeterminate spinner; logs expand in place.
- **First screen is evidence, not welcome**: host, claim state, preflight rows,
  and "Nothing has been written to this host yet." Completion is a receipt —
  endpoints, verified-at, Copy invite, Open dashboard — not a toast.
- **Empty console is a launch pad**: when `projectCount === 0`, suppress the
  attention queue, change feed and vitals; show the checklist and one primary
  "Deploy something" button.

```
┌ Deployer · commissioning ─────────────────────────────────────┐
│ STEP 3 OF 5 · ADDRESS                      nothing written   │
│ ledger              How will people reach this install?       │
│ ✓ Host      ready   ● sslip.io        <ip-dashed>.sslip.io    │
│ ✓ Admin     ada@…   ○ own domain      [ domain + DNS token ]  │
│ ○ Address   —       ○ tunnel          Cloudflare, later       │
│ ○ Data      —       ─────────────────────────────────────    │
│ ○ Review    —       [ Back ]                    [ Continue ] │
└───────────────────────────────────────────────────────────────┘
```

## 2. Page organisation and the target journey

| # | Surface | Operator sees | Ends when |
|---|---|---|---|
| 0 | terminal | one copy-paste block: claim URL, then the tunnel command only if no public address; per-check ticks; generated secrets named, never printed | operator opens the URL |
| 1 | `setup.<host>/?claim=…` | evidence sheet: claim accepted, 6 preflight rows with exact fixes, detected public address | blocking checks pass |
| 2 | setup | admin email/username/password + confirm; no other field | valid, announced errors |
| 3 | setup | address: sslip.io default, own domain, tunnel; shows the resulting web/API URLs | one choice |
| 4 | setup | data & shape: managed or existing DB; dashboard included or API-only; "Advanced" opens the URL | probe settled or explicit override |
| 5 | setup | review: every choice, "nothing has been written yet", Back / Install | trigger accepted |
| 6 | setup | provisioning ledger: per-stage start/end/duration, reconnecting notice, logs; then verification from server and this browser | both endpoints answer, or explicit unverified continue |
| 7 | console | first-run launch pad: checklist (address ✓, deploy ○), one "Deploy something" button | first project/service created |
| 8 | `/new` | paste a repo or image → detected builder → default project name → Deploy; same page becomes the run timeline | deployment `success` |
| 9 | service / run | live URL with **Open** and Copy; unverified URL is labelled | operator opens it |

Route changes:

| Current | Target | Action |
|---|---|---|
| `apps/setup` one page | canonical wizard | **keep**, add steps 2–5 |
| `apps/web/src/app/setup/**` | — | **delete**; bookmarks land on the setup host or `/dashboard` |
| `/setup/done` + `SetupComplete` + wizard completion | one receipt component | **merge**, render on `setup.<host>` after completion |
| dashboard `OnboardingChecklist` | `FirstRunPanel` inside the empty command center | **merge/replace**; no second panel |
| `/dashboard/new` (absent) | `/new` (top-level, not in the rail) | **add** |
| deployments row | live URL + Open when a lane route resolves | **extend**, reuse `serviceUrl` |
| `/dashboard/admin/providers/code/github` checklist link | `/settings/integrations` | **delete** the link |
| `PostSetupHints` + hint procedures | — | **delete** |

**Failure branches, designed rather than discovered.** API down: preflight still
answers, but review says "the API has not answered yet" and Install stays
disabled until a probe succeeds — never submit into a 503 and let the 300 s
timeout be the error. Wrong DB: classify DNS/auth/refused/missing-database, name
host and port, never echo the password, offer "provision managed instead". Node
not joining: one bundle, five named stages (manager reachable → token accepted →
admission → swarm join → agent online); pending approval is a state, not a
failure. Ingress/DNS not ready: verification rows, then a receipt marked
**unverified** with re-check. Restart mid-run: adopt the server run and render the
real strategy, never a fabricated DB tile.

## 3. Destructive actions

1. **Delete the web `/setup` host** (`apps/web/src/app/setup/**` plus its
   `domains/setup` adapter and draft). It contradicts the setup app's own contract;
   prerequisite: the setup host owns its done page and every bookmark.
2. **Delete `PostSetupHints`**, its root-layout mount (`app/layout.tsx:154`) and
   the hint procedures. A constant plus an unread flag; the checklist is the only
   onboarding surface.
3. **Delete the false completion write** on the `completed` event and the
   duplicate `markSetupComplete()` in Continue. One completion, written after
   verification and sign-in.
4. **Delete the local/remote mode step.** A fresh host is founding; joining is an
   installer `--join <bundle>` path and a Nodes task, not a question asked of
   someone with no token (`remote-token-step.tsx:32-34`).
5. **Delete the optional mesh `<details>`** from the wizard
   (`setup-wizard.tsx:407-417`); mesh is a Nodes surface, not onboarding.
6. **Delete the fabricated managed-DB panel**, the hardcoded `v1.0.0`, "Mesh
   node", and the two label arrays (`setup-wizard.tsx:96-100`).
7. **Delete the standalone checklist panel** and the empty dashboard instrument
   blocks in the zero-project state; one launch pad replaces four empty panels.
8. **Delete the "separate deployment page" step** in the first-run path: after
   create, stay on `/new` until the run succeeds, then offer Open.

## 4. New features and actions

| # | Capability | Value | Surface / data need | Effort | Depends |
|---|---|---|---|---|---|
| F1 | **Claim-URL entry + public address** — installer detects the public IP, defaults to sslip.io, prints one copyable URL; the wizard owns the address decision | the first live URL is reachable from another machine, not just the VPS | install.sh; address step; derive web/API origins, cookie domain, 443/ACME | L | W1.7 |
| F2 | **Review & secret-safe resume** — one summary screen; draft in `sessionStorage` with password stripped; reload re-prompts | no destructive click without a summary; a crash never loses choices or repeats a secret | setup wizard reducer + `SetupDraft`; already exists in draft.ts, needs one owner | M | — |
| F3 | **Quick deploy `/new`** — repo/image → detected builder → project + service + production environment → deploy, inline stages | dashboard to live URL in one screen, not five | web route; `detectRunner`; seed environments on create; trigger | L | F2, W1.11, honest deploy |
| F4 | **Live URL everywhere it matters** — Open/Copy in the run row, service header and `/new` result, derived from lane config | the journey ends visibly; no "where is my app?" | reuse `serviceUrl`; expose the route's host in the deployment list payload | S | W1.12 |
| F5 | **Stage failure receipts** — API unreachable, DB refused, join pending, ingress not routing each get a named stage, reason and one action | recovery is possible without reading logs or docs | wizard failure component + typed stage errors | M | — |
| F6 | **Join by bundle, not by wizard** — installer `--join`, one token carrying manager address + grant; no local admin/DB questions | adding a node is not a second first-run | install.sh, setup branch, Nodes admission | M | W1.2, mesh grant |
| F7 | **First-run launch pad** — checklist from real reads, one primary action, hidden when projects exist; dismissible per install and re-openable | the console does not look broken on an empty install | command center; install-keyed flag; error ≠ not done | S | — |
| F8 | **Setup receipt + re-check** — endpoints, verified-at, unverified label, "check again" | an honest counterweight to a success toast | completion component + `usePlatformVerification` | S | — |

## 5. Implementation plan

1. **P0 — truth first (S).** Delete the web setup host and hint queue; remove the
   completion write from the stream event; make skipped required checks fail
   preflight; fix the recovery step/strategy. Done when one URL serves the wizard,
   a skipped Docker row closes it with the reason, and a remote reload shows no DB tile.
2. **P1 — review and address (M).** Review screen, address step, one claim block,
   Install disabled while the API probe fails, password confirmation with
   announced errors. Done when no trigger precedes review and the printed URL
   opens from a second machine.
3. **P2 — finish the job (L).** Add `/new`, seed production on create, render the
   run timeline there, surface the live URL in the run row and service header.
   Done when a public Dockerfile repo reaches HTTP 200 within two minutes, with
   an Open button.
4. **P3 — branches (M).** Stage receipts for API/DB/join/ingress; join bundle and
   installer `--join`; the launch pad with install-keyed dismissal. Done when each
   injected failure names its stage and leaves a working retry.

## 6. Acceptance criteria

1. From a clean host, one installer command prints one URL; opening it on another
   machine reaches a signed-in dashboard in ≤ 3 minutes, no `.env` edit, no
   tunnel for the default sslip.io address.
2. No trigger without a review screen; a reload after review keeps every
   non-secret choice and re-asks for the password.
3. A failed DB probe names host, port and error class, offers managed
   provisioning, and never prints the connection string or password.
4. A failed API, ingress or join renders a named stage with a retry; pending
   admission says it is waiting for approval, not "failed".
5. One receipt exists, marked verified only when API and dashboard both answered;
   "Continue anyway" is visibly unverified and offers re-check.
6. An empty install shows one launch pad; `/new` reaches a live URL that opens
   from another machine; a failed deploy never links to an empty URL.
7. `/setup` exists on the setup host only; `/dashboard` renders no wizard or
   completion page.

## Cross-slice notes

- Slice 30 owns the wizard's screen internals; 33 owns the order, entry and exit.
  Do not add a second checklist or completion surface.
- Slices 21/23/25 own project/service/deployment pages; 33 owns their zero-project
  state and the live-URL affordance.
- Slice 49 owns `/` routing and public sign-in; 47 owns auth. The receipt grows no
  invite or session list (45/44). Slices 13/14 own admission; the join bundle
  consumes their grant.
