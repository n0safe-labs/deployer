# FEATURES — the consolidated backlog

~280 capabilities were proposed across 40 slices; this is the deduped set.
Ranked by (a) it unblocks other work, (b) the data already exists, (c) it closes a
lie. `S` ≤1 day, `M` ≤3 days, `L` >3 days. `⇄` marks a capability whose contract
and hook already ship with **no caller** — the cheapest work in the list.

## A. Unblock first (other phases depend on these)

| # | Capability | Value | Surface | Effort | Owner | Needs |
|---|---|---|---|---|---|---|
| A1 | **One thesis projection** (`_utils/thesis.ts`) | Stops two counts disagreeing on the same screen | command center, inbox, rail badge | M | 12/34/35 | `bff.attention` + node presence |
| A2 | **`nodes/status.ts`** (`state` × `scheduling`) | One node health model for fleet, membership, capacity, queue | all node surfaces | M | 13/14/37 | — |
| A3 | **Server-truth list pipeline** (`useLedgerQuery`) | `1–20 of 1 284` becomes real; row 101 reachable | 5 big lists | M | 40 | `q` + `page` on list contracts |
| A4 | **URL state everywhere** (`nuqs`, one grammar) | Links and reloads stop losing the view | every list | M | 05/40 | A3 |
| A5 | **Draft store + wired `confirmNavigation`** | Section switches stop destroying edits | all config surfaces | S | 07/24 | — |
| A6 | **`useCapabilities` resolves custom roles** | The console can honour `custom`; today it resolves to `[]` | every gate | M | 29/38 | server capability set in session |
| A7 | **One catalogue** (`useShellCatalogue`) | Trail, tree and palette agree; one read instead of three | shell | S | 11 | — |
| A8 | **One build version constant** | Support stops guessing; today `v1.0.0` is hardcoded | auth, appliance, setup | S | 32 | build vars |

## B. Command center & the daily loop

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| B1 | **Ten-second contract** (level → row → stream → one-liners) | Answers "what is wrong" without reading | S | 12 |
| B2 | **Operator brief** (`since` watermark, runs, nodes, cleared) | A delta, not a re-read of the same counts | M | 34 |
| B3 | **Owned queue** (`?owner=mine`) with object verbs | "Show only what I can close", each row acts on its object | S | 27/34 |
| B4 | **Pasteable handover** sheet | Ends a shift with facts, not memory | S | 34 |
| B5 | **All-clear receipt** | Confidence to leave after the last blocking row | S | 34 |
| B6 | **Daily trio as pinned views** | Three morning questions one click away, shareable | S | 34/39 |
| B7 | **Log peek from a row** (50-line sheet → full logs) | Read where the problem was seen, no lost filter | M | 34 |
| B8 | **Row evidence** (`dueAt`, `source`, `evidence[]`) | Expiry and why-now readable without leaving the queue | M | 27 |
| B9 | **Bulk quiet + undo dismiss** | Clear a batch; recover a misclick | M | 27 |
| B10 | **Stale-page guard** (visible age + refresh) | Long-lived tab never lies about state | S | 12 |

## C. Operations as a duty desk

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| C1 | **Incident model + read API** (`bff.incident.{list,get,ack,note,close}`) | Stop deriving, start remembering | L | 35 |
| C2 | **Correlated timeline** (`/operations/incidents/[id]`) | Alert, deploy, rollback, note, recovery in one history | M | 35 |
| C3 | **Node silence in the queue** (`kind:'node'`) | The commonest outage finally rings | S | 13/35 |
| C4 | **Recovery verification** (replicas + URL probe) | A verdict, not "latest run wasn't failed" | M | 35/36 |
| C5 | **Incident notes + postmortem export** | The sentence and the file that survive the shift | S | 35 |
| C6 | **Audit search window** (`q`, `from`/`to`) | Find the event behind an incident | M | 27 |
| C7 | **Export preview** (filters in the filename and header) | No "did I export what I filtered" | S | 27 |
| C8 | **Delivery ledger + persistent test** | "Why didn't I get paged" answered by attempts | M | 27/10 |
| C9 | **Alert → run deep link** (`?service=&deploymentId=`) | Land on the failing run, not a list | S | 35 |

## D. Nodes, membership, capacity

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| D1 | **Five-column fleet table** + attention sort | Scannable at 50 nodes | S | 13 |
| D2 | **Membership tab** (`?tab=membership`) | Quorum, master, mesh in one roster; makes two redirects honest | M | 14 |
| D3 | **Quorum forecast ladder** | "Tolerates 1 more loss" before you drain | S | 14 |
| D4 | **Fleet capacity ledger** (`?tab=capacity`) | See every commitment; find the constraint | S | 37 |
| D5 | **Allocation editor** ⇄ `upsertAllocation`/`deleteAllocation` | A budget can finally be granted, shrink-guarded | S | 37 |
| D6 | **Admission decision sheet** ⇄ `resolveAdmissionRequest`, writes the allocation | Restores approve/reject without a second page | M | 13/37 |
| D7 | **Drain wizard** (destination headroom + progress + verify) | Draining stops being a guess | M | 14/37 |
| D8 | **Placement read-out** | What lives here before you evict or shrink | S | 37 |
| D9 | **Node resource sampling** (`cluster_node_metrics` writer) | The only honest "pressure"; today `cpuUsage = packetLossRatio` | L | 37 |
| D10 | **Verifiable inline join flow** (5 named stages) | The join tells you where it stopped | M | 13/14/30 |
| D11 | **Rebalance service** (new contract) | Move a service without scaling to zero | S | 37 |
| D12 | **First-node state** (join band, not a one-row table) | Empty fleet reads as a task | S | 13 |

## E. Network, lanes, DNS

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| E1 | **Lane actions** ⇄ `useUpdateIngress`/`useTeardownPublicEdge` | Lanes are changeable from the console at all | S | 15 |
| E2 | **Exposure preview** (`ingressExposure()`, exported unused) | Choose with the consequence visible | S | 15 |
| E3 | **Tri-state reachability** (ok / no / **unknown**) | "Unknown" stops reading as "off" | S | 15 |
| E4 | **Connector health + cert status** folded into `checkLane` | One check answers "is it actually serving" | M | 15 |
| E5 | **First-run address chooser** (sslip.io / own domain / tunnel) | The first URL is right and HTTPS exists day one | L | 30/33 |
| E6 | **Port map** per service | Expose without scanning configs | M | 15 |
| E7 | **DNS record workbench** ⇄ `updateRecord`, `replaceToken` | Edit and rotate without a provider console | M | 16 |
| E8 | **Project domains section** (attach / verify / release) | Domains currently cannot be attached at all | S | 16/21/36 |
| E9 | **Adopt existing record** (truthful verification states) | No duplicate CNAME, no false "pending" | M | 16 |
| E10 | **Bulk domain add + account usage** | Onboard ten domains in one action | S | 16 |

## F. Workloads: projects, environments, services, config

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| F1 | **Project list read with stats** (`projectWithStatsSchema` exists) | Correct counts, deletes the three-window glance | S | 21 |
| F2 | **Attention segmented control** (`All · Needs attention · Archived`) | The queue view replaces the KPI strip | S | 21 |
| F3 | **Archive / restore** ⇄ shipped, no UI | Retire without destroying evidence | S | 21 |
| F4 | **Transfer ownership** ⇄ shipped, no UI | The only exit for a departing owner | S | 21/38 |
| F5 | **Project activity** (`audit.list { targetId }` already accepts it) | "What changed here" without leaving | S | 21 |
| F6 | **Environment variables layer** (table exists, no contract) | A key that differs per env without a service copy | L | 22 |
| F7 | **Inheritance ledger** (project → env → service, one resolver) | "Where does this value come from" | M | 22 |
| F8 | **Rules editor** (writable in the contract, no UI sends them) | Every displayed rule gets a control | M | 22 |
| F9 | **Paused as its own axis** | A paused env stops hiding six healthy services | S | 22 |
| F10 | **Copy configuration to…** (dry-run diff) | The honest "promote" | M | 22 |
| F11 | **Clone with `include` flags** | The manifest stops promising what it doesn't copy | S | 22 |
| F12 | **Coverage view + bulk enable** | Place 7 services in a new env in one action | M | 22 |
| F13 | **Per-environment `requireApproval`** (runtime reads a phantom field) | Protection that can be turned on | S | 22 |
| F14 | **Section impact tags** (`now` / `next deploy` / `inert`) | Ends "did this need a redeploy" | S | 07/24 |
| F15 | **Diff vs live** (field-by-field, in the drawer) | What the next deploy actually changes | M | 24 |
| F16 | **Validate preflight** (field diagnostics, not a 400 toast) | Catches DNS/port conflicts before the write | M | 24 |
| F17 | **Config history + rollback** (restore creates a draft) | Recover a known-good config | L | 24 |
| F18 | **Secret references** (`secretRefs[]` editable) | Removes plaintext credentials | L | 24 |
| F19 | **`.env` dry-run per key** | No bulk overwrite of staging values | S | 24 |
| F20 | **Deploy confirm + returned run chip** | Named target, source, dirty-config warning | S | 36 |
| F21 | **Release diff** (source + config fingerprint vs previous success) | Know what changed before you ship | M | 36 |
| F22 | **Scale replicas** ⇄ `deployment.scale`, hook unused | FEAT-034 shipped, unreachable | S | 23 |
| F23 | **Live run ribbon** on the service masthead | Queued → building → success, cancellable in place | M | 23/25 |
| F24 | **Replicas ledger** (`serviceId` server filter) | Who is serving, and what a scale changes | M | 23 |
| F25 | **Copy connection info** | Paste-ready handoff | S | 23 |
| F26 | **Preview runs + promote** | Previews stop being a dead surface | S | 23/36 |

## G. Deployments & release

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| G1 | **Run detail route** `/deployments/[id]` | An addressable run with logs, timeline, rollback | M | 25 |
| G2 | **Load older** (`offset`/`hasMore` exist) | Find a run outside the newest 100 | S | 25 |
| G3 | **Watch this run** (`deployment.stream` replay exists) | Leave the page and still be told it ended | M | 25 |
| G4 | **Compare with a chosen run** | "What changed since the last good run" | M | 25 |
| G5 | **Source link on the row** (`commitUrl` allowlist exists) | Confirm the commit without opening the run | S | 25 |
| G6 | **Cancel with a reason** (body exists, unused) | An incident record instead of an anonymous cancel | S | 25 |
| G7 | **Rollback preflight + history** ⇄ `getRollbackHistory` | What you replace and what was restored before | S | 25/36 |
| G8 | **Verification checklist** on the run | A verdict: run facts, container health, route, unseen facts | M | 36 |
| G9 | **Probe now** against the recorded health URL | Turns a recorded URL into an answer | M | 36 |
| G10 | **Promote a verified release** to another env | Staged rollout without canary infra | M | 36 |
| G11 | **Copy run summary** | Hand off without screenshots | S | 25 |

## H. Docker: engine, containers, images, storage

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| H1 | **Engine status band** (`DockerEngine.info()` exists, unsurfaced) | Daemon/API/root/stream state in one band | S | 17 |
| H2 | **Prune advisor + three-bucket preview** | Reclaim disk with the consequence named | M | 17/19 |
| H3 | **Disk pressure read** (`diskUsage`; no `df` anywhere today) | Pressure before the disk fills | M | 17/19 |
| H4 | **First-run engine panel** (reuse `setup-preflight` facts) | Down ≠ unconfigured ≠ empty | S | 17 |
| H5 | **Container detail route** (replaces the 13-tab modal) | Linkable tabs: overview, logs, exec, files, inspect | M | 18 |
| H6 | **Live container resources** (metric SSE already emitted) | CPU/mem/restarts truthful; today hardcoded null/0 | M | 18 |
| H7 | **Attention-sorted container list** | Dead > unhealthy > restarting > running | S | 18 |
| H8 | **Bulk by predicate** | Stop 20 containers without page-by-page selection | M | 18/40 |
| H9 | **Exec history + changed files** | Know what changed inside a container | M | 18 |
| H10 | **Image update detection** (registry digest vs local) | Stop running stale `:latest` for weeks | M | 19 |
| H11 | **Volume usage + in-use map** | "Which volume is 8 GB and who writes it" | M | 19 |
| H12 | **Pull progress** ⇄ `Images.pull` + `followProgress` | A pull that reports instead of spinning | S | 19 |
| H13 | **Registry credentials** (`registry-auth.ts` spec'd, no caller) | Private registries | M | 19 |

## I. Logs, activity, analytics

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| I1 | **One `LogConsole`** over one line DTO, four mounts | One viewer, one palette, one search | M | 20 |
| I2 | **Saved searches + level triage** | Repeat an incident query; find the error in 5 000 lines | S | 20 |
| I3 | **Match navigation** (`n`/`N`) + bounded ring buffer | Walk 40 matches; no jank or OOM | M | 20/39 |
| I4 | **Scoped copy / download** | Right evidence into a ticket | S | 20 |
| I5 | **Shareable console state** (`?q=&levels=&since=&wrap=&follow=`) | A log view a colleague can open | S | 20/39 |
| I6 | **Run correlation** (container → run → back) | Provenance, not guessing | M | 20 |
| I7 | **Event → object → logs** | From "container died" to its last lines | M | 20 |
| I8 | **Analytics export + saved views** | Hand evidence out; no re-picking four controls | S | 26 |
| I9 | **Compare made real** (API returns `previous`) | "Worse than last week" without arithmetic | M | 26 |
| I10 | **Breakdown top 5 + Other** (`groupBy` unimplemented) | "Which service causes the failures" | M | 26 |
| I11 | **One health panel** with `lastCheck` | Two mounts, one owner; "since when" answered | S | 26 |
| I12 | **Range-scoped markers** (`from`/`to` on the run list) | The run behind a spike, not the newest 100 | M | 26 |

## J. Access, settings, identity

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| J1 | **Effective-access inspector** (`GET /users/{id}/access`) | "Why can Grace delete a project" | M | 29/38 |
| J2 | **Capability matrix** (`role-matrix.ts` row builder exists) | "Who can reveal secrets" in one row | S | 29 |
| J3 | **Access review queue** + invitation ledger | Exceptions with an owner and an age; revoke before it lands | S | 29 |
| J4 | **Role change simulator** | Before/after delta + revocation in one confirm | S | 29 |
| J5 | **Ownership preflight on removal** | Account cleanup stops deleting projects | S | 38 |
| J6 | **Access-change audit** (`projectId` filter) | Review → change → audit closes | M | 38 |
| J7 | **Settings search** (one catalogue with synonyms) | Find "2fa" without knowing the page | S | 11/28 |
| J8 | **Change password** (complete) + sign-in methods summary | Rotate a credential; answer "can I be locked out" | S | 28 |
| J9 | **Device sessions** (last seen, rename, confirm) | Revoke the right device | M | 28/31 |
| J10 | **API tokens with scopes + expiry** | CI credentials that expire | M | 28 |
| J11 | **Persisted vs running node config** | Know whether a restart is pending | M | 28 |
| J12 | **Passkey-first door** + remembered device with stated lifetime | One gesture; "how long am I signed in" | S | 31 |
| J13 | **Re-auth sheet on expiry** | Keeps the route and the draft | M | 31 |
| J14 | **Admin temporary password** (forced change, sessions ended) | The only recovery path without mail | M | 31 |
| J15 | **Trusted 2FA device** + last sign-in line | TOTP stops taxing your own machine | S | 31 |
| J16 | **Session-aware 404 + install identity strip** | Strangers get "Sign in"; support gets host + version | S | 32 |

## K. First run

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| K1 | **Review + one Install** step | Confirm facts, not a mode you no longer remember | S | 30/33 |
| K2 | **Resume + run adoption** (draft age, password re-prompt) | A reload never costs an install | M | 30/33 |
| K3 | **Claim reissue / doctor** (`deployer setup-url`) | A lost tab is not a lost host | S | 30/33 |
| K4 | **Verified completion report** (server + browser rows) | The only place success is claimed, and it is evidence | S | 30/33 |
| K5 | **First-run band, per install** | Onboarding survives a second operator | S | 30 |
| K6 | **Guided first deploy** (`/new`: repo/image/compose → URL) | Dashboard to live URL under two minutes | L | 33 |
| K7 | **Setup status for re-entry** | A bookmarked `/setup` answers instead of redirecting | S | 30 |

## L. System: keyboard, motion, a11y, scale

| # | Capability | Value | Effort | Owner |
|---|---|---|---|---|
| L1 | **Verb palette** (`>` prefix, `ActionDef`) | Deploy/rollback/cancel/copy/pin from the keyboard | M | 39 |
| L2 | **Recents + pins across kinds** (one store) | The four things you touched, one keystroke away | S | 39 |
| L3 | **List cursor** (`j/k`, `/`, `↵`, `o`, `x`) | Every table usable without a mouse | M | 39/09 |
| L4 | **Focus mode** (`⌘.`) + chord HUD | Full width for logs; learn `g` where it matters | S | 11/39 |
| L5 | **Copy view link** (`y`) | Paste the exact filtered view | S | 39 |
| L6 | **Secondary pane** (`?pane=`, `?compare=`) | Two runs or two envs side by side, shareable | M | 39 |
| L7 | **Motion tokens + `BusyLabel`** | One duration set, one spinner | S | 03 |
| L8 | **Shared-element route transition** | Where the page came from, once | M | 03 |
| L9 | **`PageAnnouncer`** (one live region, transitions only) | One voice; silent under 400 ms | S | 08/09 |
| L10 | **Size-parity `contentShape`** | Loading never jumps the layout | S | 08 |
| L11 | **Virtualized inventory** (`react-virtual` installed unused) | 1 000 containers at 60 fps | M | 40 |
| L12 | **Group-by with server rollups** | 1 000 runs → 40 groups with worst status | M | 40 |
| L13 | **Bulk across the filtered set** | Retry 40 failed runs without paging | M | 40 |
| L14 | **Fleet-wide ⌘K entity search** | Find project 101, last week's run, a container by image | M | 39/40 |
| L15 | **Index migration for paging** | Offset pages stay fast at 10k rows | S | 40 |
| L16 | **Phone on-call subset** (queue, run, node, container) | Read + retry/rollback/approve/stop, one thumb | M | 10/40 |
| L17 | **`/design` gallery + token lint + primitive contract tests** | The language stops drifting | M | 01/04 |
| L18 | **Settings: high contrast, reduced motion, density** prefs | The instrument adapts without a fork | S | 09 |

---

## The cheap wins, in order

Capabilities whose contract, hook or component **already ships with no caller**.
Eight of these close a shipped-but-unreachable promise:

1. `useScaleService` → Scale (F22)
2. `useTransferProjectOwnership` → transfer (F4)
3. `project.archive` → archive/restore (F3)
4. `useUpsertFleetAllocation` → allocation editor (D5)
5. `resolveAdmissionRequest` → admission sheet (D6)
6. `useUpdateIngress` / `useTeardownPublicEdge` → lane register (E1)
7. `replaceToken` / `updateRecord` → DNS workbench (E7)
8. `getRollbackHistory` → rollback history (G7)
9. `Images.pull` + `followProgress` → pull progress (H12)
10. `ingressExposure()` → exposure preview (E2)
11. `projectWithStatsSchema` → list stats (F1)
12. `serve|pause|resume` lane contract → actions (E1)

## Not proposed, with the reason

| Rejected | Why |
|---|---|
| SSO / SCIM | No provider config, no tenant model, no mapping contract |
| Canary / auto-rollback | No pipeline reads strategy or health gate |
| Alert thresholds & paging policy | No probe writer, no evaluator, no `alert` attention kind |
| Digest-promotion across environments | Only config copy is honest; `environment_promotions` is unused |
| Saved-views page / cursor API | `?view=` + indexes cover 10k rows; add when sharing or p95 drifts |
| Topology canvas | No coordinates; adjacency matrix instead |
| Offline mutation queue | Offline reads only; a queue needs conflict rules nobody specified |
| Preview create/expire | No contract; promote existing runs instead |
| Per-node charts | No history table and no writer until D9 |
| Custom dashboards | The instrument is opinionated; views are params, not layouts |
