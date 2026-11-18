# 05 — Navigation & information architecture

## Verdict

The 52-page tree fixed the duplicate *pages* and left the duplicate *destinations*.
The rail still has six groups and twenty-one rows because it enumerates section
tabs (`Docker › Containers/Images/Storage/Logs/Events`, `Network › Network/DNS`,
`Settings › Settings/…`), the strip repeats the same list, and the two systems
disagree on order and names (`Activity` in the strip, `Events` in the crumb).
⌘K is a page jump box, not a command surface: no verbs, no actions, no server
search, a 100-row client slice, and two rival search fields in the rail itself.
Breadcrumbs read the path only, so `/deployments?project=atlas` loses the project.

The target is **four job groups, two home rows, fourteen rows**; the rail names the
system, a workspace owns one row and its strip, the trail names the object *and its
scope*, and ⌘K is the only place a verb or a noun is typed.
Findings (S1 blocks the job; S2 costs every session; S3 polish):

| # | Sev | Finding | Evidence |
|---|---|---|---|
| N1 | S1 | `Overview` is a time axis, `Operations` is a queue; neither is a job group. `Overview` exists only to hold a report (`Analytics`); the shipped rail folds that into a one-item `Observability` group. | `REDESIGN.md:30-36`; shipped `navigation.ts:151-188` |
| N2 | S1 | The rail enumerates section tabs. Docker appears six times and the page repeats all six as a strip; Network and Settings repeat too. 21 rail rows for 12 places. | `navigation.ts:225-330`; `docker-section-tabs.tsx:18-26`; `network-nav.tsx:12-21` |
| N3 | S1 | Rail and strip disagree. Docker rail order is Containers·Images·Storage·Logs·Events; strip order is Containers·Logs·Images·Storage·Activity. The crumb says `Events`, the strip says `Activity`, the rail says `Events`. | `navigation.ts:241-283`; `docker-section-tabs.tsx:18-26`; `breadcrumbs-model.ts:40` |
| N4 | S1 | ⌘K cannot act. It returns navigation entries plus two client-filtered lists capped at 100; recents store page ids only; no verb, confirmation, or capability gate. The rail has its own search button and the project tree its own filter field. | `command-palette.tsx:118-175,186-190`; `DashboardSidebar.tsx:193-217`; `SidebarProjectTree.tsx:96-116` |
| N5 | S2 | Breadcrumbs are path-derived. `?project=`, `?service=`, `?env=`, `?node=` are invisible, so a scoped run list reads `Dashboard › Deployments` and the project's own tabs vanish. Root crumb is `Dashboard`, rail row is `Command center`. | `breadcrumbs-model.ts:14-23`; `DashboardBreadcrumbs.tsx:44-57` |
| N6 | S2 | Three tab mechanisms: project/service tabs are routes, node detail is `?tab=`, Docker builds its own list. Nodes list has a one-item strip; Settings strip adds a `Maintenance` row that links back to the hub, not a page. | `project-section-nav.tsx:41-48`; `node-tab.ts:9-15`; `nodes-nav.tsx:9-27`; `use-settings-areas.ts:107-115` |
| N7 | S2 | One fact, several owners. Attention is rendered on the Command center, in Inbox, and as the bell count; the dashboard prefetches nine endpoints and re-derives platform state. `/dashboard/webhooks` exists with no nav row, no label, and no inbound link. | `app/dashboard/page.tsx:55-91`; `attention-bell.tsx`; `app/dashboard/webhooks/page.tsx` |
| N8 | S2 | Resource-shaped pages survive: the Settings hub is a table of contents duplicating the rail; `Audit` and `Delivery` are separate pages of one job; `Roles` and `Users` split one question ("who can do what"); `Analytics` is a report sitting in the rail. | `settings/page.tsx`; `operations/audit/page.tsx`; `operations/delivery/page.tsx`; `settings/roles/page.tsx` |


## 1. Modern direction

**A spine, not a menu.** Four horizontal bands, each with one job: rail =
system map; header = where am I + reachability; strip = the views of one
workspace; page = the object. Only the strip enumerates views. The rail uses
one row per workspace, 32px rows, a 2px left rule for the active place, group
labels in 11px caps, and a hairline between home rows and groups. Trail is
entity-first (`Projects / Atlas / Deployments`) with mono ids, scope as a
secondary line, and a chevron on entity crumbs that opens a switcher. Motion
is limited to the strip underline (120ms) and rail collapse (150ms). This is
the instrument-panel language of the rework: data typography, restrained
colour, structure by hairlines, not cards.

The rule that decides every dispute: **a destination exists once.** If a
workspace has a strip, the rail gets one row. Scope in the URL shows in the
trail. If an action can run, ⌘K can run it.

## 2. Page organisation — target v3 IA

```
⌂ Command center                /dashboard
  Inbox                         /operations          tabs: Inbox · Audit · Delivery
WORKLOADS
  Projects                      /projects
  Services                      /services
  Deployments                   /deployments         run: /deployments/[id]
FLEET                           → /nodes
  Nodes                         /nodes               tabs: Fleet · Membership · Capacity
  Docker                        /docker              tabs: Containers · Images · Storage · Logs · Events
NETWORK                         → /network
  Reachability                  /network
  DNS                           /network/dns
SETTINGS                        → /settings/account
  Account                       /settings/account    sections: profile · security · sessions
  Access                        /settings/access     tabs: Users · Roles
  Secrets                       /settings/secrets
  Integrations                  /settings/integrations  tabs: Git · DNS/edge · Webhooks
  This node                     /settings/node
```

`/analytics` keeps its route and loses its rail row: it is the long view of the
Command center's own facts, reached from the change stream ("Platform history →")
and ⌘K. Four groups, two home rows, fourteen rows; group labels that own a page
are links (Fleet → Nodes, Network → Reachability, Settings → Account).

Page ownership — one owner per fact, everyone else previews:

| Fact | Owner | Other surfaces |
|---|---|---|
| Attention, approvals, admissions | `/operations` | dashboard top 5 + bell count, never a second queue |
| Run history, rollback | `/deployments/[id]` | project/service tabs link scoped, no tables |
| Service config, scale | service `Configuration` | deployment detail shows a read-only snapshot |
| Domains, project membership | project `Settings` / `Team` | DNS shows the zone, not the domain |
| Node capacity, drain/promote | `/nodes/[id]` | list column + `/settings/node` (persisted config only) |
| DNS zones/records, edge credentials | `/network/dns` | project Settings links to the zone |
| Users, roles, effective access | `/settings/access` | audit rows, no inline editing |

Merges and deletions beyond wave 2:

| Current | Target | Reason |
|---|---|---|
| `/settings` hub | **delete**; group label → `/settings/account` | TOC duplicates the rail; no job of its own |
| `/settings/security` + `/sessions` | `/settings/account#security` / `#sessions` | three routes for one account job |
| `/settings/users` + `/settings/roles` | `/settings/access?tab=` | one question: who can do what |
| `/operations/audit` + `/delivery` | `/operations?tab=audit` / `?tab=delivery` | one inbox job, three views |
| `/dashboard/webhooks` | **delete**; project rules → project Settings; endpoint/secret → Integrations › Webhooks | orphan resource page, outside the tree |
| node `fleet` tab | merged into `workloads` | fifth tab duplicates the fleet list |

Net: **52 → ~46 routes, 14 rail rows**, one label table, one owner per fact.

## 3. Destructive actions

| Delete | What replaces it | Risk / prerequisite |
|---|---|---|
| Five Docker rail rows, duplicate Network row, Settings rows duplicated by the hub | one workspace row + its strip | strip must render from the same route table first |
| `nav search` button and project-tree filter input | ⌘K (and `?new=1` on the tree link) | palette needs a "search projects" path before the tree loses its filter |
| Settings hub page, Maintenance row | group label → Account; disk → Docker storage; retention → project/env | remove `useSettingsAreas`'s hub href |
| Three account routes → one; Users+Roles → Access; Audit+Delivery → tabs | tabs/sections on the owning page | 308 each retired path, one hop |
| `pathLabels` map | labels derived from the route table | breadcrumbs and strips must share the table in the same change |

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort |
|---|---|---|---|---|---|
| 1 | **Verb palette** | "deploy api", "drain node-3", "restart web-1" from the keyboard | ⌘K | existing mutations behind `ActionDef`; capability + confirm level | L |
| 2 | **Entity switcher on crumbs** | change project/service/node without going back to a list | entity crumb chevron | shell catalogue, already queried once | M |
| 3 | **URL scope bar + trail synthesis** | shareable `?project=&service=&env=&node=`; trail shows the scope even on global routes | header second line, scoped layouts | none beyond URL; read scope in breadcrumbs | M |
| 4 | **Pins + recents across kinds** | the three projects and two services you live in are one keystroke | rail top, palette | prefs (`{kind,id}`), labels resolved at render | S |
| 5 | **Context action strip** | the page's real verbs beside the title, same registry as the palette | page header | `ActionDef` availability | S |
| 6 | **Return to scope** | after opening a run from a project, go back to Atlas, not to a fleet list | header chip + ⌘K "Back to Atlas" | history + scope params | S |
| 7 | **Rail projection** | one row per workspace, group label links, active group foldable, generated `g` chords | rail | route table | S |

### Command / verb model

One field, two grammars. A bare token searches nouns (places, projects,
services, nodes, runs); a leading known verb switches to action mode:

```
verb  object [scope]        deploy api to production
                            rollback api --to v42
                            drain node-a3
                            restart container web-1
```

- Every verb is an `ActionDef` (slice 04/23): id, synonyms, object kind,
  capability, confirm level, step-up, availability reason. The palette never
  owns a mutation the buttons do not.
- Scope is inferred from the URL and shown in the row (`api · production`);
  `deploy` without an environment asks, and never defaults to production.
- Unavailable verbs stay visible with the reason ("needs `service:deploy`");
  destructive verbs the session cannot run are hidden.
- Results: verb+object first, then the object alone (open), then navigation.
  Enter runs; ⌘Enter opens the object; Esc closes.
- Recents store `{verb, kind, id, scope}`, not an href, so "rollback api" can be
  replayed after the run id changes.
- Every dispatch writes the same audit event as the button. A palette-only path
  is a bug.

## 5. Implementation plan

**P0 — one table.** `components/dashboard/nav/routes.ts` + `sections.ts`: every
destination once (builder, title, group, strip, `rail`, gate, shortcut,
keywords). Derive `NAV_GROUPS`, strips, crumbs, shortcuts and metadata. Delete
`pathLabels`, `SHORTCUT_ROWS`, the four hand navs, Docker's local `TABS`.
Acceptance: every rail row appears in one strip or owns one; no label differs.

**P1 — rail collapse.** One row per workspace; group label link; fold the active
group; delete the rail search, the tree filter, and the five Docker rows.
Acceptance: 14 rows at 1280px; at 128 projects the tree shows pins + current +
a real total.

**P2 — trail and scope.** Crumbs read query scope and synthesize entity crumbs;
the entity chevron opens the switcher; ScopeBar on deployments/docker/nodes;
mobile keeps a separator before the last crumb. Acceptance:
`/deployments?project=x&service=y` reads `Projects / x / y / Deployments`.

**P3 — merges.** Settings hub, account split, Access, Operations tabs, webhooks
split, node tab trim. Ship 308s before deleting. Acceptance: every old path
answers one hop to a 200; no retired label survives.

**P4 — palette v2.** Server search (2+ chars, 8/kind), recents/pins by kind,
verb registry wired to `ActionDef`, disabled reasons, `aria-live` count.
Acceptance: "deploy api" runs the same action as the button; a keyword, a
service and a project each return the right row.

**P5 — keyboard and titles.** `g` chords generated from rail rows only; `?`
guarded against open dialogs; `⌘.` focus mode; `generateMetadata` from the trail.
Acceptance: no hand-written key label; every tab title names object and parent.

## 6. Acceptance criteria

1. Rail has four groups + two home rows + fourteen destinations; no group or row
   shares a title with a row inside it; no workspace is enumerated twice.
2. Rail, strip, crumb, palette and document title read one label per route,
   enforced by a test over the route table.
3. A scoped global route (`/deployments?project=&service=`, `/docker?node=`)
   renders its scope in the trail and the ScopeBar, and survives reload/share.
4. Every palette verb resolves to the same `ActionDef` as a visible control, and
   an unavailable verb states its reason instead of disappearing silently.
5. Every deleted or merged path answers 308 in one hop; no orphan page exists
   without a rail row, a labelled crumb, or an explicit owner.
6. At 375px the trail shows the parent and the current object with a separator;
   the strip scrolls the active tab into view; the rail sheet closes on choice.

## Cross-slice notes

- 04/23 own `ActionDef`; this slice consumes it and adds no second registry.
- 02/11 own header height, rail width, focus order; this slice owns the contents.
- 06 owns row actions; "open in context" is one there. 27 owns the Inbox body.
- 28/29 own Account and Access bodies; 39/40 test the 14-row rail at 50+ nodes.
