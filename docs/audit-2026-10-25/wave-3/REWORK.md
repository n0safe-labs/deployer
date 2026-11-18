# REWORK — the console as a bench instrument

Synthesis of the 40 wave-3 slices. This is the **decision document**: the design
language, the page organization, and the resolution of every cross-slice
conflict. Where a slice contradicted another, the conflict is settled here and
the loser is named.

Baseline: the wave-2 tree as implemented in `ui-wave-2` (66 routes, one-hop 308s,
the contracts and capabilities listed in `impl2/`). Code reads in the slices are
against that branch, not against `rewrite-v3` prose.

Collateral:

| File | Contents |
|---|---|
| `DELETE.md` | every removal, grouped by kind, with replacement and evidence |
| `FEATURES.md` | ~70 consolidated capabilities, ranked, deduped, with blocked ones marked |
| `PLAN.md` | ordered phases, gates, prerequisites |

## 1. The direction

**Bench Instrument.** A matte hairline chassis with data as the only lit readout
and one lamp per surface.

The console is not a dashboard and not an admin theme. It is a bench instrument:
the chassis is quiet, the numbers are the only thing that emits light, and every
surface carries exactly one lamp — one status, one verdict, one colour that
means "look here". Anything decorative is off.

Four rules that generate the rest:

1. **Hairlines, not boxes.** Structure is a 1 px rule at `border-border/60`.
   Cards are not containers of meaning; they are one surface, one job. Nested
   panels are a bug.
2. **One lamp per surface.** A page may light one thing. The command center
   lights the queue, the run page lights the verdict, the node page lights
   capacity. Two saturated elements on one screen means one of them is decoration.
3. **Data typography is editorial.** Values in the data face with
   `tabular-nums`; units and labels smaller and muted; ids and addresses in mono.
   Prose is 14/20, never 13/13.
4. **Motion reports, then stops.** 120–180 ms for state, 220 ms for a route
   pair, 280 ms maximum. Nothing loops, nothing fakes progress, nothing animates
   on focus or error.

The signature element is the **Signal Rail**: one horizontal rail of discrete
lamps, promoted from `platform-status.tsx` to the console-wide device. It is the
top of every page frame, and it is the only place an aggregate is allowed to be
a row of facts rather than a sentence.

### 1.1 Tokens

Palette keeps the 295°/304° identity and all five `--status-*` values verbatim.
What changes is neutral chroma (cut ~3× so the lamps separate), environment chips
(de-hued, so *Production* stops reading as *Failed*), and the chart ramp (aliased
to the status family instead of a fifth palette).

| Role | Light | Dark | Use |
|---|---|---|---|
| `--background` | neutral, chroma ≤0.006 | near-black | chassis |
| `--foreground` | ink | off-white | text |
| `--border` | 1 px rule | 1 px rule | all structure |
| `--status-ok` / `-warn` / `-err` / `-info` / `-idle` | unchanged | unchanged | the lamps |
| `--accent` | 295° | 304° | one link/active per view |

Type: Space Grotesk (display), Geist (interface/data), JetBrains Mono (ids,
addresses, code, console). **Inter is deleted** — it is declared twice on
`--font-sans`, which is the root cause of the type inconsistency wave 2 kept
finding. Seven named roles, 12 px floor enforced by lint.

Radius: 8 px controls, 12 px surfaces, 999 px chips. Elevation: two shadows
total (`--shadow-pop` for dialogs, `--shadow-stick` for sticky headers); nothing
else gets a shadow.

### 1.2 The ten primitives

Every surface composes from these; a page that invents an eleventh is rejected
in review.

| # | Primitive | Absorbs |
|---|---|---|
| 1 | `Surface` | `Card` + `Panel` + seven `bg-card` alphas |
| 2 | `PageFrame` / `PageHeader` | header bones, `PageLoadingState`, per-view width wrappers |
| 3 | `DataTableShell` | 41 raw `Table` importers, vendored `data-table/**`, `exceljs` |
| 4 | `StatStrip` / `Metric` / `MetaChip` | six chip dialects |
| 5 | `Status` | `statusToneFrom`, `TONE_DOT`, `ENV_META`, `presence-badge`, `engine-badge`, `node-engine-state` |
| 6 | `FormField` / `FormSaveBar` | two local field forks, four `ConfigurationReadOnlyNote` copies |
| 7 | `DecisionDialog` / `FormSheet` | three confirm forks, form-in-modal |
| 8 | `CommandPalette` | pseudo-palette surfaces, rail search, tree filter |
| 9 | `LogConsole` | five viewers, three `LEVEL_CLASS` maps, six palettes |
| 10 | `Timeline` | four hand-rolled timelines |

Interaction is component-owned: `data-density` (40 px default, 32 px compact,
44 px coalesced targets), focus ring inset inside scroll regions, refetch dims to
`data-pending` without skeletons, 120/180 ms `data-state` transitions, one
`PageAnnouncer` live region in the shell.

### 1.3 The four page templates

The shell stops owning page width. A page declares its job; the job selects a
template; the template owns header anatomy, grid, width, and collapse.

| Template | Width | Header | Body |
|---|---|---|---|
| `overview` | 1200 | eyebrow + h1 + ≤2 chips + one action cluster | Signal Rail, then one reading, then the queue/stream |
| `list` | 1536 | eyebrow + h1 + count line + filters | one table, no wrapping card, sticky head |
| `detail` | 1200 | eyebrow + h1 + one evidence sentence + actions | main column + one optional rail; tabs are routes |
| `form` | 880 | eyebrow + h1 + draft state | sections of hairline rows, one sticky save bar |

Prose is 640. Long tables get the full canvas. Forms never exceed 880 — the
current `sm:grid-cols-2/3` config forms are deleted.

## 2. The page organization

### 2.1 The rail

Six groups became **4 job groups + 2 home rows = 14 rail rows**, because
`Overview` is a *time axis* and `Operations` is a *queue*, not peers of the
resource pages.

```
  Command center        /                    ← home row 1
  Operations            /operations          ← home row 2, badge = blocking count
  ─────────────────────────────────────────
  NODES       Fleet · Membership · Capacity        → /nodes?tab=
  NETWORK     Lanes · DNS                          → /network, /network/dns
  WORKLOADS   Services · Deployments · Analytics    → /services, /deployments, /analytics
  DOCKER      Engine · Containers · Images · Storage → /docker/* (Engine is the group landing)
  ─────────────────────────────────────────
  SETTINGS    Account · Access · Node · Secrets · Integrations
```

Rules:

- A rail row links to its **landing page**; section tabs live in a strip owned by
  the section, and the strip's items are routes. The rail never enumerates a
  section's tabs (today Docker appears as six rows and Network/Settings twice).
- Scope (`?node=`, `?project=`, `?env=`) is a **bar under the header on
  consuming pages only** — Deployments, Engine, Logs, Containers. It is never in
  the header, never a React context, never a second badge at page top.
- Breadcrumbs carry the query that defines the scope, so
  `/deployments?project=x` keeps the project and its tabs. `pathLabels` dies.
- ⌘K is the single search and the single verb surface. There is no rail search
  field and no tree filter.
- One catalogue (`useShellCatalogue`) feeds trail, tree and palette; today the
  same project list is fetched at `limit:50`, `limit:50` and `limit:100`.

### 2.2 The page map (resolved)

Route prefix: all console routes live under `/dashboard` in code; short names
below. `308` from every removed path via `WithLegacyRedirects`, one hop.

| Job | Route | Was | Change |
|---|---|---|---|
| State now | `/` | `/dashboard` | rewrite: thesis + queue + stream, one derivation |
| Close what needs a human | `/operations` | same | rewrite as the duty desk; `?type=`, `?owner=`, `?sort=` |
| Incident | `/operations/incidents/[id]` | — | **new** (resolved conflict, §4.1) |
| Prove what happened | `/operations/audit` | same | tab of Operations; URL toolbar, `q`, `from`/`to`, export preview |
| Why didn't I get paged | `/operations/delivery` | same | **demoted** to a tab, reachable from inbox header + ⌘K |
| Fleet | `/nodes?tab=fleet` | `/nodes` | table, 5 columns |
| Membership | `/nodes?tab=membership` | — | **new tab** (not a page) |
| Capacity | `/nodes?tab=capacity` | — | **new tab** |
| One node | `/nodes/[nodeId]?tab=workloads\|capacity\|settings` | 5 tabs | 4→3 tabs; `deployments`+`fleet` merge |
| Lanes | `/network` | same | lane register, write actions, no mesh/DNS cards |
| DNS | `/network/dns?tab=zones\|providers` | `/dashboard/dns`, `/admin/providers/dns` | one owner |
| Projects | `/projects?q=&sort=&filter=` | same | table, URL filters, attention segmented control |
| One project | `/projects/[id]` | same | fact line + runs + activity |
| Project services | `/services?project=` | `/projects/[id]/services` | **deleted route** (one paged owner) |
| Project environments | `/projects/[id]/environments?vs=` | + `/compare` | compare route → `?vs=` |
| One environment | `/environments/[envId]` | `/projects/[id]/environments/[envId]` | editor, not a read-only restatement |
| Project settings | `/projects/[id]/settings?section=general\|domains\|access\|danger` | + `/team` | Team merges here; Domains section is new |
| Services | `/services?q=&project=&sort=` | same | server paged index |
| One service | `/projects/[p]/services/[s]` | same | run-sheet masthead, 3 tabs |
| Service logs | `…/[s]/logs?source=&replicaId=&deploymentId=&env=` | same | one source, URL state |
| Service config | `…/[s]/configuration/{runtime\|build\|variables\|network}` | `{general\|provider\|environment\|network}` | **renamed by job** |
| Deployments | `/deployments?q=&status=&env=&project=&service=&node=&group=&sort=&page=` | same | ledger, URL is the store |
| One run | `/deployments/[deploymentId]` | `?deploymentId=` panel | **split out** |
| Analytics | `/analytics?range=&compare=&service=&project=` | `/dashboard/analytics` | one reading |
| Engine | `/docker` | same | five bands, no KPI strip |
| Containers | `/docker/containers` | same | inventory, virtualized |
| One container | `/docker/containers/[id]?tab=overview\|logs\|exec\|files\|inspect` | 13-tab modal | **route replaces modal** |
| Images | `/docker/images` + `/docker/images/[imageId]?tab=&tag=` | inline modals | ledger + route |
| Storage | `/docker/storage?kind=volumes\|networks` + detail panel | `85dvh` modals | URL-keyed |
| Engine logs | `/docker/logs?container=&q=&levels=&since=&wrap=&follow=` | same | canonical `LogConsole` |
| Engine activity | `/docker/activity?event=` | same | `EventTable` + detail sheet |
| Account | `/settings/account` | `/dashboard/account`? | one route, sections |
| Security | `/settings/account/security` | inside account | **new** (password, 2FA, passkeys, activity) |
| Sessions | `/settings/account/sessions` | inside account | **new** (devices, API keys, sign-ins) |
| Access | `/settings/access` | `/settings/users` + `/settings/roles` | **merged** |
| One person | `/settings/access/[userId]` | — | **new** |
| Roles | `/settings/access/roles` + `/[roleId]` + `/new` | `/settings/roles` | matrix + route editor (no modal) |
| Node configuration | `/settings/node` | same | persists-vs-running, no identity section |
| Secrets | `/settings/secrets` | same | keep |
| Integrations | `/settings/integrations` | `/admin/providers/code/**` | **moved** |
| Sign in | `/auth/signin?returnTo=&error=` | + `/auth/error` | error page **deleted** |
| Second factor | `/auth/challenge?returnTo=` | in-page `useState` | **split out** |
| Reset | `/auth/reset?token=` | `/auth/forgot-password` + `/auth/reset-password` | **merged**, two views |
| Verify | `/auth/verify?token=` | same | shared link gate |
| Invite | `/invite?token=` | same | `PublicShell` |
| Device | `/device?user_code=` | same | `PublicShell` |
| Appliance | `/manage/web-app` | same | `PublicShell`, anonymous-safe |
| Setup | `setup.<host>/?claim=` (apps/setup) | + `apps/web/app/setup/**` | **one host**; web `/setup` becomes redirect + report |
| Guided deploy | `/new` | — | **new**, outside the rail |
| 404 | `not-found.tsx` | same | `PublicShell`, session-aware |

Net: 66 → ~58 routes, of which 11 are new and 17 deleted. The deletions that
carry weight: the project services route, the environment compare route, the Team
tab, the Settings card grid, `/admin/providers/**`, the `/nodes/join-requests`
page that was planned and must not be built, the container modal, and
`/dashboard/webhooks`.

## 3. One owner per fact

The recurring defect across slices 12, 17, 21, 27, 34, 36, 37 is **two
derivations of the same fact disagreeing on screen**. The rework assigns one
writer and one reader.

| Fact | Owner (writer) | Read by |
|---|---|---|
| Attention / queue | one `_utils/thesis.ts` projection over `bff.attention` + node presence | command center, inbox, rail badge |
| Node health | `nodes/status.ts` (`state` × `scheduling`) | fleet, membership, capacity, queue |
| Run state | `deployments/[id]` (terminal truth + `deployment.stream`) | list rows, service ribbon, release strip |
| Service release | run record | service masthead, analytics markers, incident strip |
| Lane state | `publicLaneServing` / `enabledLanes` (one derivation) | network register, exposure, service config |
| Environment delta | one resolver project → env → service | environment editor, service variables, deploy confirm |
| Capacity | `capacityLedger` (ceiling − committed) | fleet tab, node tab, admission decision |
| Version | one build-derived constant | auth footer, appliance, setup, support |

Two forecasts existed for capacity (`ceiling − 2×budget` in web, `ceiling −
allocation` in API); one derivation existed twice for attention; one lane state
existed twice (`enabledLaneKeys` counts `public !== null`, so a paused lane
renders "on"). All three collapse.

## 4. Conflicts resolved

### 4.1 Incidents

35 proposes `/operations/incidents` + `/incidents/[id]`; 27 proposes three routes
only. **Resolved:** the *list* is the inbox filtered (`/operations?type=incident`)
— one queue, one seen watermark. The *record* gets a route,
`/operations/incidents/[incidentId]`, because a timeline must be linkable and
survive the shift. 27's delete of the `?type=approval` mode stands; `?type=` is
the typed filter, and approval/incident are two of its values.

### 4.2 Admissions

13, 14 and 34 say admissions belong in the inbox and `/nodes/join-requests` must
not exist. 37 wants `/nodes/admissions` with a decision dialog that writes the
allocation. **Resolved:** no admissions route. The inbox row's verb opens a
route-backed sheet (`/operations?admission=<id>`) that carries placement,
requested budget and the allocation field 37 needs. The capacity tab shows the
pending count and links to the filtered queue. One queue, one decision surface,
allocation still written.

### 4.3 People and roles

05 and 29 merge People + Roles into `/settings/access`; 38 keeps
`/settings/users/[userId]` and `/settings/roles`. **Resolved:** 29/05 win —
`/settings/access`, `/access/[userId]`, `/access/roles`, `/access/roles/[roleId]`.
38's person page, ownership preflight, transfer and access-audit features attach
to `/settings/access/[userId]`.

### 4.4 Settings

05 says the Settings *hub* is deleted; 28 keeps `/settings` as a searchable
index. **Resolved:** the **card grid** and `SettingsCard` are deleted; `/settings`
survives as a one-column row index fed by one catalogue, reachable from the
account menu and ⌘K, and it is not a rail group of its own. `SettingsCard`,
`maintenance`, and the "Configured elsewhere" cards go.

### 4.5 Run detail

25 splits `/deployments/[deploymentId]`; 35 and 36 keep the
`?deploymentId=` query. **Resolved:** 25 wins. A run is an object with logs, a
timeline, rollback history and a verification checklist; it needs an address and
a back button. 36's release checklist and 35's incident "embed a run block" both
link to it.

### 4.6 Service configuration sections

07 says `deploy | runtime | network`; 24 says
`runtime | build | variables | network`. **Resolved:** 24 wins (finer, and
`variables` is a separate write path). The three *jobs* are still 07's: what
runs, how it is built, how it is reached. Port moves to `network`; identity
moves to the service Overview inline edit.

### 4.7 Containers

`REDESIGN.md` said "no terminal". 18 argues exec keeps a tab because the
terminal contracts (open/input/stream/close) and the filesystem contracts already
exist; only `resize` and `diff` are missing. **Resolved:** 18 wins. Exec keeps a
tab on the container route. The 13-tab `85vh` modal is deleted regardless.

### 4.8 Environment compare

22 deletes `/environments/compare` in favour of `?vs=`; 39 keeps the route for
`c` on two selected rows. **Resolved:** `?vs=` on the environments list. The `c`
binding sets the param; the pure diff (`environment-diff.ts`) becomes two
columns.

### 4.9 The environment detail route

21 deletes `/projects/[id]/environments/[environmentId]` as a read-only
restatement; 22 rewrites it as the editor and 24 needs a per-section
configuration surface. **Resolved:** 22/24 win. The route stays and becomes the
only editor (identity, rules, variables, services, deployment, danger). What 21
was right about is deleted instead: the `?env=` fact card, the "Edit in
Environments" button, the `EnvironmentFormDialog` edit and clone modes, and the
duplicate rules summary on the project page.

### 4.10 Membership and capacity tabs

14 wants `/nodes?tab=membership`; 37 wants `?tab=fleet|membership|capacity` and
notes the enum is already advertised in `route.info.ts` and already targeted by
two legacy redirects. **Resolved:** one enum, three tabs, `nuqs` with
`history:'replace'` for filters and `push` for tabs. The redirects land on a tab
that exists.

## 5. What the console may never do

A short denial list, extracted from the slices that found each violation:

- Two derivations of one fact on one screen.
- A count that is a property of a 100-row window presented as a fleet fact.
- A success message without a mutation; an unverified URL labelled verified.
- A page-sized `Alert` explaining the page that failed to load.
- A modal containing a form that creates or edits an object (a decision only).
- A KPI strip at the top of a list page.
- A second scope statement for the same scope.
- `role="status"` on chrome; more than one `alert` at a time.
- Loop animation on a status; fake progress; `nextjs-toploader`.
- A control whose capability the console cannot resolve (custom roles).
- A "Configured elsewhere" card, a "Coming soon" tile, or a report panel with no
  producer.

## 6. What the slices did not propose

Honesty list — these were considered and rejected in the 40 slices:

- SSO / SCIM / directory sync (no provider config, no tenant model).
- Canary and auto-rollback (no pipeline that reads strategy; `ENFORCED_RUNTIME_FIELDS` is empty).
- Alert thresholds / paging policy (no probe writer, no evaluator, no `alert` attention kind).
- Artifact promotion by digest (only config copy is honest; `environment_promotions` is unused).
- A saved-views page or a cursor API (`?view=` + indexes cover 10k rows).
- A topology canvas (no coordinates; adjacency matrix instead).
- A mutation queue in the service worker (offline reads only).
- Per-service preview create/expire (contracts absent; promote the existing runs instead).
