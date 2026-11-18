# PLAN — order of work

Seven phases. The order is load-bearing: each phase removes a lie that would
otherwise be re-encoded by the next one. A phase ships whole or not at all — a
half-applied template system is a third implementation.

Rule for every phase: **delete before you build**. The `DELETE.md` item for a
surface lands in the same change as its replacement, not after.

---

## P0 — Truth

Nothing visual. Fix the readings that are false today, because a new chassis
around a lying number is worse than the old chassis.

| Work | Files | Exit |
|---|---|---|
| One attention projection | new `dashboard/_utils/thesis.ts`; delete `platform-verdict.ts` verdict path | Command center, inbox and rail badge render one count |
| One node health model | new `nodes/status.ts`; delete `presence-badge`, `engine-badge`, `node-engine-state`, `node-presence`, `mesh-pulse-model` | Fleet, membership, capacity and queue agree on a node's state |
| One lane state | `network-copy.tsx` uses `publicLaneServing`/`enabledLanes` | A paused lane reads paused in both places |
| One capacity forecast | replace `capacityForecast`'s `− largest` with `capacityLedger` | Node headroom equals what admission checks |
| Stop fake success | delete `nextjs-toploader`; un-mount `PostSetupHints`; remove `v1.0.0` | No progress bar without a task; one version string |
| Un-die the honest code | mount `stuck-after-success.ts` on the run page, or delete it | No unreachable truth |
| Seen watermark off mount | `inbox-view.tsx` marks seen on an explicit read | "New" survives the read that reveals it |

**Gate G0:** a grep test proving one derivation per fact — no two modules compute
attention, node presence, lane state or capacity headroom.

## P1 — Foundation

| Work | Notes |
|---|---|
| Tokens | neutral chroma cut, env chips de-hued, chart ramp aliased, Inter deleted, 12 px floor |
| Four page templates | `PageFrame`/`PageBody` width slots; delete the shell width cap and per-view roots |
| Ten primitives | `Surface`, `PageHeader`, `DataTableShell`, `StatStrip`/`Metric`/`MetaChip`, `Status`, `FormField`/`FormSaveBar`, `DecisionDialog`/`FormSheet`, `CommandPalette`, `LogConsole`, `Timeline` |
| State system | four owners, `PageAnnouncer`, size-parity literal, delete the four old state primitives |
| URL state | one grammar (`q,status,env,project,service,node,group,sort,page,view,sel`); `nuqs` |
| `useLedgerQuery` | server `q`/`page`/`meta.total`; `q` added to list contracts; index migration |

Vendored `data-table/**` + `exceljs` are deleted **after** Images moves to
`DataTableShell`, not before.

**Gate G1:** `/design` gallery renders every primitive in every state;
token lint and per-workspace `bun lint` clean; every list page renders from a URL.

## P2 — Shell, command center, operations

| Work | Depends on |
|---|---|
| Rail 4 groups + 2 home rows, 14 rows; `sections.ts` as the one catalogue | G1 |
| Header 48 px; trail stops at the page `h1`; `ScopeBar` on consuming pages only | G1 |
| Palette as the single search; delete rail search, tree filter, `pathLabels`, shortcut tables | G1 |
| Command center: thesis, queue, merged stream, first-run band, one-liners | G0 |
| Operations duty desk: URL filters, evidence rows, bulk quiet, undo, audit search, delivery ledger | G0 |
| Incident record route + `bff.incident.*` | G0, C1 contract |

**Gate G2:** ten-second test passes on healthy, critical and first-run data; every
inbox row lands on its object; no page shows two counts of the same fact; inbox
and audit are reachable from the rail and ⌘K (today the inbox is bell-only).

## P3 — Workloads and release

| Work | Depends on |
|---|---|
| Projects table + attention control; delete `/projects/[id]/services` | G1 |
| Project settings sections incl. **Domains**; Team merged | G1, E8 |
| Environment ledger + editor; `?vs=` replaces the compare route; rules editor | F6/F7 contracts |
| Service masthead run sheet; 3 tabs; Deployments external | G1 |
| Configuration `runtime · build · variables · network`; draft tray; impact tags; diff drawer | A5, F15 |
| Deployments ledger + `/deployments/[id]`; delete the inline panel and `NodeDeploymentsTab` | G1 |
| Release checklist, probe-now, same-env rollback, promote | G1, contract |

**Gate G3:** edit → deploy → verify → roll back completes without losing project,
service or environment scope in any URL; no deploy fires without a confirm that
names target, source and previous success; cross-environment rollback is
unreachable.

## P4 — Fleet, membership, network

| Work | Depends on |
|---|---|
| Fleet table (5 columns, attention sort) + first-node state | G0, G1 |
| `?tab=membership` (quorum band, master, three-plane roster) | G0 |
| `?tab=capacity` ledger + allocation editor + admission sheet | D5/D6 contracts |
| Drain wizard, placement, rebalance | D11 contract, D9 for live numbers |
| Lane register with actions + exposure preview + tri-state check | E1/E2 |
| DNS at `/network/dns`: zones + providers tab; record workbench; project domains | E7, E8 |
| Node resource sampling writer | engine stats read |

**Gate G4:** a redirect to `?tab=membership` lands on a tab that exists; every
row's verb resolves; capacity headroom on the tab equals the admission decision;
lane change is possible without leaving the console.

## P5 — Docker, logs, analytics

| Work | Depends on |
|---|---|
| `/docker` five bands; delete the KPI strip and prefetch | G0 |
| Container route with 5 tabs; delete the modal | G1 |
| Images ledger + image route; Storage URL-keyed panels; prune preview | G1 |
| One `LogConsole`, four mounts; delete five viewers | G1 |
| Analytics one reading; delete `reports-panel` and the compare control until it produces | G1 |

**Gate G5:** one console implementation in the tree (`grep -c LogConsole` = 4
mounts, 0 forks); the container modal is gone; no chart control can be set to an
unavailable comparison.

## P6 — Identity, onboarding, public

| Work | Depends on |
|---|---|
| `/settings/account` + `security` + `sessions`; `/settings/access` merge; roles as routes | A6 |
| Capability matrix, effective access, review queue, invitation ledger | J1 contract |
| Access-change audit + ownership preflight/transfer | J5/J6 |
| Auth door: 4 routes, passkey-first, `/auth/challenge`, `/auth/reset`; delete `/auth/error` | G1 |
| One public frame; install identity strip; anonymous-safe appliance; session-aware 404 | A8 |
| Setup: one host, six steps, review, resume, verified completion, claim reissue | E5 |
| `/new` guided deploy | K6 |

**Gate G6:** custom roles resolve to their real capability set; removing a user
cannot delete a project silently; no public surface claims an action the install
cannot perform; every auth and public page has one `<main>` and one `h1`.

## P7 — Scale and polish

| Work | Depends on |
|---|---|
| Virtualized inventory; group-by rollups; bulk across the filtered set | G1 |
| Verb palette, recents/pins, list cursor, focus mode, copy view, secondary pane | G2 |
| Motion tokens + `BusyLabel` + one route transition | G1 |
| A11y: focus order, targets, table semantics, chart alternatives, high contrast | G2–G6 |
| Phone on-call subset + real manifest + service worker (push + offline reads) | G2 |

**Gate G7:** 1 000 containers and 10 000 deployments stay interactive; the phone
can acknowledge an approval from a lock-screen notification; axe clean on the six
core surfaces; `⌘K` finds an object that is not in the first 100 rows.

---

## Prerequisites outside the web app

| Need | Blocks | Size |
|---|---|---|
| `q` / `page` / `meta.total` on list contracts | G1 | S |
| `deployments` / `deployment_logs` indexes | G7 | S |
| `bff.attention` gains `dueAt`, `source`, `evidence`, `since` | G2 | M |
| `bff.incident.{list,get,ack,note,close}` | G2 | L |
| Environment variables API (`environment_variables` table exists) | G3 | L |
| `requireApproval` on the environment entity (runtime already reads it) | G3 | S |
| `requireApproval`/`trigger` honesty: delete the read or add the writer | G3 | S |
| Allocation ceiling check server-side | G4 | S |
| `cluster_node_metrics` writer | G4 | M |
| `nodes.metricsHistory` read | G4 | S |
| `search { q, kinds }` | G7 | M |
| Server capability set in the session (custom roles) | G6 | M |
| `healthCheckOutput.version` + build vars | G6 | S |
| `deployment.probeHealth` with SSRF allowlist | G3 | M |
| `POST …/configuration/validate` | G3 | M |
| `cluster.rebalanceService` | G4 | S |

## Risks

| Risk | Mitigation |
|---|---|
| Templates land per page → five variants again | G1 gate: template-owned header, no page sets width or header anatomy |
| URL state regresses to `useState` on the next feature | one `useLedgerQuery`/`nuqs` path; review rule, not a doc |
| `DELETE.md` applied after the replacement → two systems | deletions are part of the same change; the gate greps for the old symbol |
| Contract work lands late → fake UI | the phase waits; no "coming soon" tile, no disabled control without a named reason |
| Scale features add a second list pipeline | inventory vs ledger is declared per list; one pipeline each |
| A11y treated as P7 | contrast, targets, one `<main>`/`h1` and the live region are G1 items |
| Two agents in the repo | all of this lands on `ui-wave-2` in the isolated worktree; main checkout is untouched |

## Measurement

- **Ten-second test:** three operators, healthy/critical/first-run, one question
  each ("what is wrong", "what do I do", "is it done"). Pass = answer without a
  click.
- **Clicks to act:** morning loop (0 to understand, 1 to act, 1 to leave);
  incident (alert → failing run = 1); release (deploy → URL = 1).
- **Fork budget:** primitive count, `Table` importers, `Dialog`-vs-`Sheet`, spin
  sites, `role="status"` sites — all tracked, all monotonically decreasing.
- **Shareability:** sample of 20 views; every one must be reproducible from its
  URL.
