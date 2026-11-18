# 35 — Incident journey: alert → find → read → recover → confirm → record

## Verdict

The console can show a failure; it cannot hold an incident. Each step lives on
a different page with a different idea of "the problem", and no two steps share
an id: the inbox derives rows (`bff.attention.list`), the deployments page owns
the run, service Logs owns the output, and the audit log is the only thing that
keeps a record. The operator carries the thread — which is exactly the incident.

Two halves of the diagnosis lane are missing: **node silence never reaches the
inbox** (the BFF reads `nodes.listAdmissionRequests` only —
`apps/api/tier/bff/src/modules/attention/services/attention.service.ts:97,123`)
and **no workload health signal exists**. The only `service.down` event comes
from the API's own health registry (`apps/api/shared/src/server/health/
health-transition-subscriber.ts:62`), so "Service down — svc-runtime" is about
the console's database, not a deployed app.

## The journey as built

| Step | What exists | Where it breaks |
|---|---|---|
| Alert | 6 notifiable types (`notifications/types.ts:9-22`), channels + test (`operations/delivery`), bell with a real count | Delivery UI cannot choose event types (`channel-dialog.tsx` submit body has no `eventTypes`) and only creates `scope:'platform'`. `service.down` means the API's own dependency. Node death has no row. |
| Find | inbox row → `/dashboard/deployments` (`derive-attention-items.ts:171`) | The href carries no service, environment or run. The route *declares* `project`/`service`/`status`/`environment` (`deployments/route.info.ts`) and the view reads **only** `deploymentId` (`deployments-view.tsx:190`); the filters come from localStorage. A deep link cannot land. |
| Read logs | Service → Logs: replica stdout stream + latest build log (`service-output-tab.tsx`) | Container list is a 300-row global window filtered client-side by `serviceId` (`logs-view.tsx:24,63-79`): on a busy fleet a service can read "no replicas". Tail is 200 lines, no time range. The declared `?source=&replicaId=&deploymentId=` search (`logs/route.info.ts`) is dead — the view uses `useState`. |
| Mitigate | Cancel / Retry / Roll back / Deploy source again on one run (`deployment-run-detail.tsx:213-330`) | Reachable only through the deployments table (`WINDOW = 100`, `deployments-view.tsx:100`). Rollback target is resolved from that same window (`projects/_utils/rollback.ts:38-75`), so a good run older than the window reads "nothing safe to restore". |
| Confirm | Green `StatusBadge`, service URL on the overview (`service-overview-view.tsx:292,343`) | Deployment success is the only evidence. The attention row disappears the moment the latest run is not `failed` (`derive-attention-items.ts:139-159`) — the console claims recovery with no probe, no traffic fact, no error rate. |
| Record | Audit log + CSV export (`operations/audit`, 5000-row cap) | Audit has no incident verbs (`platform-audit-events.ts:13-24`: deployment/service/node only). No note, no acknowledgement, no severity, no link between the alert and the run that fixed it. |

## What the console does not show

- **The incident record the server already keeps.** `notification_incidents`
  (state, `lastNotifiedAt`, `notifyCount`) and `notification_deliveries`
  (`status`, `statusCode`, `error`) exist and are written
  (`packages/nest/schema/src/global/platform/notifications.ts:68-121`), and no
  contract reads them. Delivery history of the incident that just paged you is
  invisible.
- **Successful recovery deliveries.** `deployment.recovered` is in
  `RECOVERY_EVENT_TYPES` but no producer emits it; only `service.up`/`node.up`
  close an incident, so a failed-then-successful deploy never closes its
  incident row.
- **Age that survives a restart.** Edge/mesh row age comes from an in-memory
  `Map` (`attention.service.ts:74-84`): every BFF deploy resets "first seen"
  to ~0 s.
- **Which run is serving.** Rollback replaces a run; nothing states that the
  previous run stayed live during the failed attempt, or that it did not.
- **Why the fleet page and the inbox disagree.** Nodes computes `stale` /
  `offline` from `lastSeenAt` (`nodes-view.tsx:90-139`); the inbox has no node
  source, so 3 silent nodes produce 0 rows and 0 bell count.
- **Dead incident vocabulary.** `incidentSeveritySchema` /
  `incidentStatusSchema` (`packages/contracts/common/src/operations.schema.ts:13-17`)
  are consumed only by a mock scenario builder
  (`platform-domain.builder.ts:425-434,462`) — a sev1/sev2 model that exists
  solely to render fixtures.

## 1. Modern direction

**One incident is one object, and it is a timeline, not a page of widgets.**
The mental model is the incident strip in an incident channel: a durable header
(what, who is affected, since when, severity, state), then a single vertical
timeline where alerts, deploys, rollbacks, notes and the recovery check are
interleaved by time with causality indented. Type is editorial (14 px body,
12 px mono for ids and timestamps), structure is hairline rules, and colour
carries exactly four tones: `blocking`, `action`, `recovered`, `muted`. Motion
is limited to a timeline entry arriving; a resolved incident does not animate.

Density is decided by the clock: the strip shows only the last 60 minutes at
full density, older events collapse to one line per hour. Mobile is read + two
decisions (note, retry), and the strip is the whole page.

Today's closest thing is `DeploymentTimeline` (4 phases of one run) plus
`service-events-tab.tsx` — two half-timelines, neither of them the incident.

## 2. Page organisation

| Current | Target | Job |
|---|---|---|
| `/dashboard/operations` (inbox) | keep; alerts become rows of `kind:'incident'` linking to the incident | triage |
| — | `/dashboard/operations/incidents` | the incident list (filters: state, severity, service, since) |
| — | `/dashboard/operations/incidents/[incidentId]` | **the strip**: header, timeline, notes, actions, postmortem export |
| `/dashboard/deployments?deploymentId=` | keep as the run detail; incident strip embeds a run block that links here | run truth |
| `…/services/[serviceId]/logs` | keep; accept and honour `?deploymentId=&replicaId=&since=` (`route.info.ts` already declares all but `since`) | source logs |
| `…/services/[serviceId]/logs?tab=events` (`ServiceEventsTab`) | **delete**; the incident strip and run timeline own status history | — |
| `/dashboard/analytics` | keep; markers link to the incident, not only the run | hindsight |
| `/dashboard/operations/audit` | keep raw; the incident strip links to a pre-filtered `?targetId=` view | record |

One owner per fact: the run owns run facts, the incident owns state, severity,
owner and notes, the audit owns the immutable trail.

## 3. Destructive actions

1. **`ServiceEventsTab`** (`logs/_components/service-events-tab.tsx`) and the
   `tab=events` branch in `logs-view.tsx:38` — a second status timeline that
   contradicts the run timeline.
2. **Deployment log inside Service → Logs** (`service-output-tab.tsx:47`,
   `source: 'deployment'`) — 42:148 already ordered this moved to the run; it
   survives. Delete the toggle; keep replica output.
3. **Client-side 300-row filter** in `logs-view.tsx:63-79` — replace with a
   server read by `serviceId`; delete the "no replicas" false empty state.
4. **Dead `mockIncidentSchema`** and its `incidents: []` fixture
   (`platform-domain.builder.ts:425-434,462`), plus the incident enums if the
   new contract does not reuse them (`operations.schema.ts:13-17`). Fixtures
   that describe a product we do not have are the audit's own failure mode.
5. **`AttentionBell` count as the only alert status.** Keep the bell, delete
   any future temptation to render a second aggregate: the bell reads the same
   list as the inbox (46:193) and the inbox now includes incidents.
6. **Do not build** a generic "incident" form. Severity and state are set by
   the timeline (first alert proposes severity; recovery closes), not by a
   dropdown hierarchy nobody maintains.

## 4. New features & actions

| # | Capability | Value | Surface | Data/API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Correlated timeline** | One ordered history: alert, deploys, rollbacks, notes, recovery — with the causal run highlighted | incident strip | `bff.incident.get(id)` composing `notification_incidents`, `deployment.list?serviceId=&since=`, `audit.list?targetId=` | M | #2 |
| 2 | **Incident model + read API** | Stop deriving and start remembering: `{id, key, severity, state, openedAt, closedAt, serviceId, projectId, ownerId}` | contract `bff.incident.{list,get,ack,note,close}` | new table (or promote `notification_incidents`), uniqueness on the open key | M/L | — |
| 3 | **Node silence in the queue** | The most common outage finally rings: "2 of 3 nodes silent >5 min" | inbox row, `kind:'node'` | `nodes.list` + `nodePresence` (already in `nodes-view.tsx`), fingerprint per `node:<id>:stale:<bucket>` | S | — |
| 4 | **Watch this incident** | Leave the page and still learn it closed; "recovered at 14:22" toast/inline banner | strip header; bell row state | `deployment.stream` exists; cross-tab needs the incident read polled at 15 s | M | #2 |
| 5 | **Incident notes** | The sentence that survives the shift: what was tried, what was ruled out | strip composer; one `audit` action `incident-note` | note body stored with actor + timestamp (audit row or incident table) | S | #2, audit action |
| 6 | **Recovery check, not a green badge** | "Recovery confirmed: 2/2 replicas running, URL answered 200 at 14:22" | strip close block | existing container list + `ServiceUrl` probe server-side (`bff.incident.verify`) — never a client fetch | M | #2 |
| 7 | **Postmortem export** | Markdown/CSV of header + timeline + audit rows for the incident window | strip overflow → download | pure projection of #1; no new endpoint | S | #1 |
| 8 | **Alert → run deep link** | Land on the failing run with its environment, not on an unfiltered list | inbox row href, `?service=&deploymentId=` | read `routeSearch` in `deployments-view.tsx` (schema already declares it) | S | — |

Recovery honesty rule: no row, badge or toast may say "recovered" from a
deployment status alone. Until #6 lands the strip says "run succeeded — serving
not verified" and the row keeps a `verify` action instead of vanishing.

## 5. Implementation plan

1. **Honest wiring (S).** Read `project`/`service`/`status`/`environment` from
   `routeSearch` in `deployments-view.tsx`; make `derive-attention-items.ts:171`
   emit `/dashboard/deployments?service=<id>&deploymentId=<runId>`; honour
   `?deploymentId=&replicaId=` in `logs-view.tsx`. Accept: an inbox row opens the
   exact run, reload included.
2. **Node source (S).** Add `nodes.list` + presence to `AttentionSources`,
   derive one row per stale bucket, exact/fingerprint tests in
   `derive-attention-items.spec.ts`. Accept: a node silent 7 min produces one row
   and one bell increment; two silent nodes produce one grouped row.
3. **Logs by service (S/M).** Server-filtered container/deployment reads; delete
   the 300-row window and the Events tab. Accept: a service with 400 containers
   shows its own replicas; no page claims "no replicas" for an existing service.
4. **Incident object (M/L).** Migration + contract + BFF compose (`#2`), strip
   route `operations/incidents/[incidentId]`, inbox `kind:'incident'`, timeline
   from three reads with per-source `sections` (the `read-state` rule). Accept:
   a failed deploy creates one incident, one row, one bell count, one URL.
5. **Close the loop (M).** Notes (#5), watch (#4), recovery check (#6),
   postmortem export (#7), and `deployment.succeeded` closing the deployment
   incident through the dispatcher's existing recovery path. Accept: after a
   successful rollback the strip reads `resolved` with the run id that closed it.
6. **Delivery truth (S).** Show per-channel event types and the incident's
   delivery history (`notification_deliveries`), with `delivered/statusCode/error`
   rendered verbatim. Accept: a channel that only receives `node.down` says so.

## 6. Acceptance criteria

1. One failure produces one incident id, one inbox row and one bell count; the
   row links to `/dashboard/deployments?service=<id>&deploymentId=<runId>` and
   that URL opens that run after a hard reload.
2. The incident strip's timeline contains the alert, the failed run, the
   mitigating action and the recovery evidence, each with a server timestamp;
   no entry is inferred client-side.
3. A node silent for 7 minutes yields one `node` row while `/nodes` shows the
   same node as `stale`; an edge/mesh row's age does not reset on a BFF restart.
4. No surface renders "recovered"/"healthy" from a deployment status alone; the
   unverified case is worded as unverified.
5. A service with more containers than the old 300-row window still shows its
   own replicas and its latest build log, and Service → Logs has no deployment
   log source and no Events tab.
6. A postmortem export for a closed incident contains the header, every timeline
   entry and the audit rows for its window, with the same row count as the
   on-screen timeline plus notes.

## Cross-slice notes

- 25 owns the route moves; 46 owns the inbox item model — this slice consumes
  both and adds only the incident detail route.
- 42 already ordered the deployment-log removal and the `?deploymentId=` fix;
  both are still open here, so incident work must land together with 42's P1.
- 43's deploy markers become incident markers; the marker → run link should be
  upgraded in 43, not duplicated here.
