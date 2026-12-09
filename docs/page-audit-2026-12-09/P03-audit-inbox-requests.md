# P03 — Audit, Inbox/Incidents, Requests

Baseline: `rewrite-v3` @ `6f3cab88b`. Audit date: 2026-12-09.
Read-only: no product code, build, tests or runtime changes. Claims are from
`git show HEAD:<path>` / `git grep`, statically checked; no live UI session.
Other page-audit/feature workstreams were editing unrelated files concurrently
(60 modified paths by the end of the audit). The five routes and their domain
hook directories below were unmodified in the working tree, and every citation
is taken from `HEAD` (`git show HEAD:<path>`) so it is a stable baseline.

Routes in this workstream:

| # | Route |
|---|---|
| 1 | `/audit` |
| 2 | `/inbox` |
| 3 | `/inbox/incidents` |
| 4 | `/inbox/incidents/[incidentId]` |
| 5 | `/requests` |

## Per-page verdicts

| Route | Verdict | Highest priority | Key evidence | Concrete change |
|---|---|---|---|---|
| `/audit` | **ENHANCE** | **P0** | `apps/dashboard/src/app/(app)/audit/page.tsx:149` and `:172`; `packages/contracts/bff/modules/platform-audit.ts:143-149`; `.../platform-audit.mapper.ts:501-555` | Scope/describe chain verification honestly; enrich `projectId`/`serviceId` or relabel the filters; surface retention/export manifest |
| `/inbox` | **ENHANCE** | **P1** | `apps/dashboard/src/app/(app)/inbox/page.tsx:142`; `apps/api/tier/bff/src/modules/attention/derive-attention-items.ts:132,216`; `.../attention-state.service.ts:117-122` | Add deployment approvals (or rename the promise); make quiet-state writes honest; fix dead links and static fingerprints |
| `/inbox/incidents` | **ENHANCE** | **P1** | `.../inbox/repositories/incident.repository.ts:35`; `.../incident.service.ts:346-439`; `packages/contracts/bff/modules/inbox.ts:269-304` | Surface the 2,000-row truncation; add service/time filters and owner; auto-resolve or mark lifecycle |
| `/inbox/incidents/[incidentId]` | **ENHANCE** (recovery half near REBUILD) | **P1** | `.../incident.service.ts:558-580,602-638,679-703`; `.../incident-read-model.ts:219-225` | Guard ack on closed; render close actor/reason; probe independently of a deploy; add postmortem/export and ownership |
| `/requests` | **ENHANCE** | **P0** | `packages/platform-supervisors/src/traefik/traefik-supervisor.ts:297-335`; `.../requests-read.service.ts:243,269`; `.../requests.capture.ts:145-152` | Enable access logs + header capture in the ingress spec; fix the live cursor; fix body redaction; add paging and cross-links |

No route is a **REMOVE**. See “Remove / merge / IA” for the two genuine overlaps.

---

## 1. `/audit`

### What is real

- **End-to-end, not a mock.** Page → `apps/dashboard/src/domains/platform-audit/hooks.ts:74-103` →
  `packages/contracts/bff/modules/platform-audit.ts:161-176,251-257` →
  `apps/api/tier/bff/src/modules/platform-audit/controllers/platform-audit.controller.ts:31-86` →
  `.../services/platform-audit.service.ts:339-433` →
  `.../repositories/platform-audit.repository.ts:208-304` → global Postgres table
  `platform_audit_events` (`packages/nest/schema/src/global/platform/platform-audit.ts:49`).
- **Keyset pagination is real:** `limit + 1`, `lt(id, beforeId)`, `nextCursor` (`repository.ts:285-304`,
  `service.ts:339-352`).
- **Filters reach SQL:** from/to, actorUserId, action, resourceType, resourceId, projectId, serviceId
  and text are all predicates (`repository.ts:208-252`). Nothing is silently dropped at SQL level.
- **Hash chain is real:** canonical JSON + SHA-256 over the row fields including `prevHash`
  (`.../platform-audit.hash.ts:109`); verification walks checkpoints first, then each row’s own hash,
  then the previous-link, reporting the first break (`.../platform-audit.verify.ts:126`).
- **Export is server-side:** capped at 10,000, NDJSON/CSV renderer, filename/media type and a manifest
  (`service.ts:376-433`; contract `:251-257`).
- **Retention and prune are built:** contracts `:340-355`, controller `:66-86`, service `:435-508`,
  repository runs delete + checkpoint in one transaction under the chain advisory lock
  (`repository.ts:436-551`).
- **Recording is central and safe:** an oRPC interceptor records every mutating BFF request, resolves
  the actor from the session, ignores reads, and stores only `{method,path,status,changedKeys}`
  (`.../interceptors/platform-audit.interceptor.ts:80-190`; metadata schema
  `packages/contracts/bff/modules/platform-audit.ts:23-32`). Explicit recorders cover variable keys,
  release triggers and promotion policy (`.../services/platform-audit.recorded-events.ts:37-74,208-223`).
  Unknown mutations get an honest `<resource>.mutation` fallback (`.../platform-audit.mapper.ts:1101-1116`).

### Issues

| id | sev | area | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| A1 | **P0** | Verify claim | `audit/page.tsx:149` sends only `{limit:5000}`; copy claims “Checked N events in the selected window. No row was changed or removed.” (`:168-173`); the verify contract only accepts `fromId/toId/limit` (`packages/contracts/bff/modules/platform-audit.ts:143-149`) | Send the active id window, or say “newest 5,000 events”; state that older events/checkpoints were not checked and show the checkpoint anchors used |
| A2 | **P1** | Filters that lie | `projectId` is never set for service rows (`.../platform-audit.mapper.ts:273-310`) and `serviceId` is never set for release rows (`:501-555`); both filters are exact-match (`.../platform-audit.repository.ts:229-239`); the UI offers them as free-text ids (`audit/page.tsx:336-365`) | Enrich the row at write time (service→project lookup; run→serviceId) and add regression tests, or remove/relabel the filters |
| A3 | **P1** | Export completeness | `audit/page.tsx:101-115` uses only `file.text/filename/mediaType`; the contract returns a manifest with `count/truncated/complete/rowCap` (`packages/contracts/bff/modules/platform-audit.ts:193-250`) | Show exported count and warn/confirm when `manifest.truncated`; include the manifest in the artifact; offer CSV |
| A4 | **P1** | Retention / legal hold | Retention+prune exist server-side (contract `:340-355`, service `:435-508`) but no dashboard hook/control (`domains/platform-audit/hooks.ts` ends at 103). No legal-hold column/table/endpoint anywhere (repo-wide grep returns nothing) | Add a Retention panel: policy, cutoff, oldest/newest, latest checkpoint, dry-run then confirmed prune. Either add a legal-hold model or state explicitly that deletion is unconditional |
| A5 | **P1** | Denied state | `audit/page.tsx:396-404` renders a retryable `ReadError` for any failure; `/access/audit` has an explicit denied state (`apps/dashboard/src/app/(app)/access/audit/page.tsx:162-169`) | Detect 403/`audit:read` and render “you cannot read this log”, not “retry” |
| A6 | **P1** | Stale rows on filter change | `hooks.ts:86` keeps previous data; page passes `loading={query.isPending}` (`audit/page.tsx:396`); `DataTable` only dims for `pending` (`packages/ui/src/dashboard/data/data-table.tsx:92-98`) | Pass `pending={query.isPlaceholderData \|\| query.isFetching}` and label the stale window |
| A7 | **P2** | Stale verify result | The verify alert persists after filters change and is not tied to a window (`audit/page.tsx:159-200`) | Clear on filter change; record `{fromId,toId,checked}` beside the result |
| A8 | **P2** | No correlation id | Event schema has no request/session id (`packages/contracts/bff/modules/platform-audit.ts:37-60`); interceptor never reads `x-request-id` (`.../platform-audit.interceptor.ts:109-143`) | Add `requestId`/`sessionId`, capture the header, show them in the sheet |
| A9 | **P2** | Silent next-page failure | Footer has no error branch; only the first-page error is rendered (`audit/page.tsx:426-442`) | Surface `query.isFetchNextPageError` with retry |
| A10 | **P2** | Export auth mismatch | Export needs `superAdmin/admin` (`controller.ts:57`) but the button is always enabled for anyone with `audit:read` (`audit/page.tsx:136-144`) | Gate the button by capability or move export to `audit:export` like access audit |
| A11 | **P2** | Timezone | Date inputs are local (`audit/page.tsx:362-387`) but converted with a `Z` suffix (`hooks.ts:34-44`), shifting the window for non-UTC users | Convert in local time or label both inputs “UTC”; add range presets |
| A12 | **P2** | Exact-match styled as search | `eq` filters (`repository.ts:222-239`) with `SearchInput` placeholders “service.create”/“user id” (`audit/page.tsx:305-326`) | Use datalists from distinct values, or ILIKE for action/actor |
| A13 | **P2** | Checkpoint failures mislabeled | `verify.ts:85-95` returns `checked:0` and a checkpoint id; the UI prints “Event <id> (audit.prune)” and ignores `checkpointId` (`audit/page.tsx:180-190`) | Render “Checkpoint <id>” and the checkpoint/event counts checked |
| A14 | **P2** | No end-of-list / sort / deep link | Footer only hides the button (`audit/page.tsx:432-440`); `maxHeight="none"` disables sticky header (`:214`); sheet is local state (`:80`) | Add end-of-list copy, sticky header, `?event=<id>` deep link |
| A15 | **P2** | Search performance | Leading-wildcard ILIKE over four columns (`repository.ts:243-250`); no trigram index on the audit table | Add `pg_trgm` GIN indexes or a tsvector |
| A16 | **P3** | Sheet lacks context | Detail sheet shows ids but no link to the service/project/deployment or to `/access/audit` (`audit/page.tsx:463-575`) | Link resource ids to their pages; add a cross-log link |
| A17 | **P2** | Copy overclaims scope | “Every privileged change the platform made” (`audit/page.tsx:134`) but only BFF-mediated mutations are recorded; system/worker actions and Better Auth routes do not pass this interceptor | Reword to “privileged changes made through the console/API”, and list what is not covered |

### Audit quality summary

- **Filters:** all server-side and real; the defect is upstream enrichment, not the SQL.
- **Actor/action/object detail:** good actor label/id, action, resource type/id, metadata and hashes; no
  request id, no session id, no outcome filter (result is derived from `metadata.status`).
- **Export:** real, capped, but the completeness manifest is discarded and only NDJSON is offered.
- **Retention/legal hold:** backend complete (retention + checkpointed prune), UI absent; legal hold
  has no model at all.
- **Hash-chain surface:** genuine chain and verification, but the UI’s coverage claim is false.
- **Semantic coverage:** broad named rules plus an honest fallback, explicit recorders for body-only
  subjects. Gaps: system/worker mutations (not BFF), auth/login (outside this interceptor), failures of
  explicitly recorded routes (skipped by the interceptor and not written by the controller on error),
  and the prune action itself (only the generic fallback, no cutoff/count).
- **Duplication:** `/access/audit` reads identity’s `auth_audit_events`; the platform log reads
  `platform_audit_events`. Identity’s event consumer also maps deployment/service/node events into the
  auth table (`apps/api/tier/identity/src/modules/audit/platform-audit-events.ts:13-25`), so the same
  deploy appears in both logs with different vocabulary. Keep the stores; merge the navigation.

---

## 2. `/inbox`

### What is real

- `useInbox` → `inbox.list` (`domains/inbox/hooks.ts:21-30`;
  `packages/contracts/bff/modules/inbox.ts:82-90`; controller
  `.../inbox/controllers/inbox.controller.ts:26-38`; service `.../inbox.service.ts:97-133`;
  attention `.../attention/services/attention.service.ts:170-208`).
- Rows are **derived on read** from approval, admission, service, deployment, node and ingress sources
  (`.../attention/derive-attention-items.ts:110-313`), deduped by fingerprint (`:115-119`).
- Per-user state is persisted in `app_config` as one JSON blob per user
  (`.../attention/services/attention-state.service.ts:46,92-165`), not `localStorage`.
- Snooze is capped at 24h and blocking rows are refused (`attention.service.ts:33,231-275`;
  `inbox-items.ts:28-34`).
- Approvals are real access requests with votes, self-approval refusal and step-up
  (`.../inbox.service.ts:163-218`; identity `.../approval/approval.service.ts:279-370`; tables
  `packages/nest/schema/src/global/identity/approval.ts:20,51`).
- The approval sheet is addressed by `?approval=<id>` and refuses nothing client-side that the server
  already enforces (`_components/approval-sheet.tsx:44-100`).

### Issues

| id | sev | area | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| B1 | **P1** | Promise / missing decisions | Page says “Everything that needs a person: decisions…” (`inbox/page.tsx:142`); the approval source is access approvals only (`inbox.service.ts:163-218`). Pending **deployment** approvals have a contract explicitly named “the inbox” (`packages/contracts/runtime/modules/deployment/approval.ts:89-125`) and the runtime calls the inbox the durable surface (`.../deployment.service.ts:1571`), but no BFF inbox call exists; they live only on `/releases` (`apps/api/tier/bff/src/modules/releases/services/releases.service.ts:1095`; `domains/releases/components/approvals-panel.tsx:23-127`) | Add a `release-approval` inbox kind + decision, or rename the inbox promise to “access approvals” and link to `/releases` |
| B2 | **P1** | Dead notification links | Notification messages carry legacy paths (`apps/api/shared/src/core/modules/notifications/events.registry.ts:55-56,84,100-101,137,169,251`) and are rendered verbatim (`.../channels/smtp.ts:425`); the v3 dashboard has no `/dashboard/*` routes (`apps/dashboard/src/app` has no `dashboard` segment) | One route builder in the BFF; emit `/releases?run=`, `/fleet/nodes/<id>`, `/inbox?approval=`, `/inbox/incidents/<id>`; translate on read for old rows |
| B3 | **P1** | Fake success on quiet writes | `AttentionStateService.save` catches and logs every failure (`attention-state.service.ts:117-122`); the inbox service still returns `{ok:true}` (`inbox.service.ts:148-158`); the toast shows success (`hooks.ts:43-60`) | Propagate the storage failure and toast failure; retry/queue the write |
| B4 | **P1** | Dismissal never returns | Node fingerprint is static `node:<id>:silent` (`derive-attention-items.ts:216`); edge/mesh fingerprints are also static (`:275,291`); page copy promises a changed row returns (`inbox/page.tsx:351,73`) | Include an outage generation / `lastSeenAt` epoch in the fingerprint for node/edge/mesh |
| B5 | **P1** | Board approval link goes home | Board maps attention links with `toDashboardRoute` (`board.service.ts:88-96`); the approval href is `/dashboard/operations?type=approval` (`derive-attention-items.ts:132`), which is not in the route table and falls back to `/` (`dashboard-routes.ts:31`). The inbox itself special-cases approvals (`inbox-items.ts:20-35`) | Board must call `toInboxItem`/the same mapper; add `/dashboard/operations?type=approval` to the route table as `/inbox` |
| B6 | **P1** | Deployment source is a truncated top-100 | The deployment source reads the newest 100 platform-wide (`attention.service.ts:139-145`); a failed latest run older than that is invisible and not reported in `notChecked` | Query failed deployments directly (`filter.status=failed`) instead of scanning a recent page |
| B7 | **P2** | Client-side filter/pagination | Search/kind filter and pagination run over the full `data.items` array in the browser (`inbox/page.tsx:84-99,330-350`); the server list has no limit/cursor (`inbox.service.ts:97-133`) | Add server-side limit + filters, or document the bounded queue and cap the fan-out |
| B8 | **P2** | Approval sheet only sees 100 | Pending approvals are capped at 100 (`inbox.service.ts:22,172`) and the sheet finds one in that page (`approval-sheet.tsx:55-58`) | Add `inbox.approvalGet(id)` and use it for the sheet |
| B9 | **P2** | Freshness copy | “show up here the moment they happen” (`inbox/page.tsx:65`) but the read is stale/focus-refetch, not a stream (`components/providers.tsx:93-105`) | Poll/SSE or soften the copy |
| B10 | **P2** | No undo | Snoozed/dismissed rows expose only “Open” (`inbox/page.tsx:104-114`) | Add “Unsnooze” / “Restore” actions |
| B11 | **P2** | Link degradation | `/dashboard/nodes/<id>` maps to `/fleet`, losing the node id; `/dashboard/nodes` maps to `/fleet`, losing admissions (`dashboard-routes.ts:9-11`) | Map to `/fleet/nodes/<id>` and `/fleet/admissions` |
| B12 | **P3** | Comment rot | `lib/nav.ts:196-206` still calls the inbox a “not-yet-built placeholder” | Update the comment/nav description |

---

## 3. `/inbox/incidents`

### What is real

- `useIncidents` → `inbox.incidentList` (`domains/inbox/hooks.ts:99-117`;
  `packages/contracts/bff/modules/inbox.ts:269-304`) → `IncidentController.incidentList`
  (`.../inbox/controllers/incident.controller.ts:35-52`) → `IncidentService.list`
  (`.../incident.service.ts:346-439`) → `notification_incidents`
  (`.../incident.repository.ts:145-167`).
- Incidents are a **fold of notification campaign rows**, one per channel
  (`.../incident-read-model.ts:118-153`); generations are derived (`:83-110`); severity is derived from
  the event registry (`:168-176`).
- Ack/notes are real audit rows (`incident.repository.ts:39-44,257-278`); state transitions are real
  (`resolveRows`); `notChecked` honestly names deployment/audit sources that failed.
- Server-side filters: state, severity, `serviceId`, `since`, limit/offset
  (`incident.service.ts:363-393`; contract `:274-295`).

### Issues

| id | sev | area | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| C1 | **P1** | Silent truncation | The 30-day read is capped at 2,000 rows (`incident.repository.ts:35,163`) and the fold/filter happens in memory (`incident.service.ts:356-408`); there is no `truncated` flag in the contract (`packages/contracts/bff/modules/inbox.ts:262-272`) | Read pages from the DB and page/filter in SQL; expose `truncated` and surface it |
| C2 | **P2** | Missing service/time filters | UI offers only state + severity (`incidents/page.tsx:31-37,175-205`); server supports `serviceId` and `since` (contract `:274-295`; service `:363-393`) | Add a service picker and a time-window preset; deep-link from service pages |
| C3 | **P2** | No owner or search | Table has Acknowledged/Notes but no owner column (`incidents/page.tsx:128,145`); `ownerId` exists in the contract (`inbox.ts:256`) | Show owner and add text search |
| C4 | **P1** | Lifecycle never resolves | `approval.requested` and `deployment.failed` are non-recovery (`events.registry.ts:51-58,226-243`); only recovery events resolve campaigns (`dispatcher.ts:296-305`); no `deployment.recovered` producer was found | Auto-resolve on a successful redeploy/decision, or mark these incidents “awaiting manual close” |
| C5 | **P2** | Fold splits an outage | Any resolved row sets `currentResolved`, so a channel joining mid-outage starts a new generation (`incident-read-model.ts:140-148`) | Resolve only when **all** rows of the generation are resolved |
| C6 | **P2** | Denied/404 are retryable | List renders `ReadError` for every failure (`incidents/page.tsx:197-201`); `isNotFound` exists but is unused | Add denied/not-found states |
| C7 | **P2** | Wrong CTA | “Add a notification channel” links to `/settings/integrations` (`incidents/page.tsx:216-220`), which is GitHub/GitLab only | Link `/settings/integrations/notifications` |
| C8 | **P2** | Severity drift | A silent node is `action` in the inbox (`derive-attention-items.ts:218`) but `blocking` in the incident ledger (`incident-read-model.ts:168-176`) | One severity rule shared by both |

---

## 4. `/inbox/incidents/[incidentId]`

### What is real

- `useIncident` → `inbox.incidentGet` (`domains/inbox/hooks.ts:119-127`;
  `packages/contracts/bff/modules/inbox.ts:358-378`) → `IncidentService.get`
  (`.../incident.service.ts:441-556`) → rows, deployments, rollbacks, audit, deliveries, replicas.
- The timeline is composed on read and carries server timestamps (`incident-read-model.ts:343-413`);
  notes are append-only audit rows with actor/time (`incident.service.ts:583-600`).
- Ack writes an audit row and acknowledges escalations by resource key (`:558-580`); close resolves the
  generation, resolves escalations, writes `incident-close` with reason (`:602-638`).
- Verify is a real egress probe, not a status inference: runtime `probeHealth` stores the verdict
  (`apps/api/tier/runtime/src/modules/deployment/services/deployment-probe.service.ts:48-115`).
- Packaging/delivery history is shown (`page.tsx:293-380`), and the close dialog warns “Closing does not
  verify recovery” (`page.tsx:512-513`).

### Issues

| id | sev | area | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| D1 | **P1** | Ack on closed incidents | The Acknowledge button is always shown (`[incidentId]/page.tsx:202-210`); the service has no state guard and re-acknowledges escalations (`incident.service.ts:558-580`) | Hide/refuse ack when resolved; scope escalation ack to this incident row id |
| D2 | **P1** | Verify needs a deploy | `verify` returns “No successful run is recorded…” when no successful deploy exists after open (`incident.service.ts:695-703`), even though replicas were counted; node/edge incidents have no service at all | Probe the service’s health URL independently of a run; return replicas even with no closing run |
| D3 | **P1** | Close actor/reason invisible | Close reason is persisted (`incident.service.ts:627-635`) but the timeline kinds exclude `close` (`incident-read-model.ts:219-225`); the close actor is never shown | Add a `close` timeline entry with actor, time and reason |
| D4 | **P1** | No postmortem / export | No route/button/export anywhere in the detail page (grep for Download/Clipboard/Export returns nothing); only docs mention it | Add a Markdown/CSV postmortem export built from the timeline + close reason |
| D5 | **P2** | Note author/time not rendered | Notes store actor/server time (`incident.service.ts:583-600`) but the read model maps only body (`incident-read-model.ts:392-401`) and the contract note entry has no actor (`inbox.ts:228-238`) | Add `actorId`/name and `at` to timeline notes |
| D6 | **P2** | Stored probe detail discarded | `storedProbeOf` keeps only `ok/checkedAt/statusCode` (`incident.service.ts:120-135`), and the detail assembly forces `url: null, refused: false` (`:525-540`); the “Probed address” field is therefore always empty (`page.tsx:97`) | Store/read the full probe (url, error, refused) and render it |
| D7 | **P2** | No ownership/handoff | `ownerId` is just the last acknowledger (`incident-read-model.ts:212`); no assign/claim/handoff in contract or UI | Add assignee, claim/release and handoff (audited) |
| D8 | **P2** | Only open/resolved | Contract state is `open\|resolved` (`inbox.ts:208-209`); there is no reopen or “correct close” transition | Add reopen or an audited correction; show closed-at/closed-by |
| D9 | **P2** | No resource cross-links | Resource is shown as a raw key (`[incidentId]/page.tsx:439-442`); `serviceId` is available but unused | Link `/services/<id>`, `/releases?run=<deployId>` and `/audit?q=<incidentId>` |
| D10 | **P1** | Incident data leaks into access audit | Ack/notes/close are written to `auth_audit_events` (`incident.repository.ts:4,39-44`), the table `/access/audit` reads; the access UI’s default “all” group renders unknown actions (`access-extras/model.ts:126-150,210-237`). The platform `/audit` explicitly ignores `/inbox/incidents/*` (`platform-audit.mapper.ts:999`) | Give incident actions their own store/namespace, or exclude `incident-*` from the access audit read/export; decide where operational notes belong |
| D11 | **P2** | Not-found/denied are retryable | Detail renders `ReadError` for every error (`[incidentId]/page.tsx:160-166`) | Use `isNotFound`/403 states |
| D12 | **P3** | No silence on close | Close stops paging for this campaign only; the next event opens a new incident with no cooldown (`dispatcher.ts:292-324`; copy `page.tsx:513`) | Offer a maintenance/silence window on close |

---

## 5. `/requests`

### What is real

- Snapshot: `useRequests` → `requests.get` (`domains/requests/hooks.ts:26-32`;
  `packages/contracts/bff/modules/requests.ts:57-70`) → BFF (`.../requests.controller.ts:22-38`,
  `.../requests.service.ts:57-107`) → runtime (`.../runtime/.../requests.controller.ts:33-43`,
  `requests-read.service.ts:152-218`) → `request_events` (`packages/nest/schema/src/global/runtime/request-events.ts:31`).
- Detail: `requests.detail` returns the event plus a redacted, bounded capture; the list never carries
  bodies (`packages/contracts/bff/modules/requests.ts:83-93`).
- Live: a real oRPC observable over SSE (`apps/dashboard/src/lib/orpc/index.ts:25-35`), not a browser
  poll. The server polls Postgres every 1.5s (`requests-read.service.ts:278-282`).
- Capture: all ingress requests (not sampled), header/body redaction then caps (8KB body, 50 headers,
  1KB/header), query strings/fragments stripped (`requests.capture.ts:20-180`;
  `requests.parser.ts:90-160`). Retention 7 days / 20,000 rows, pruned every collector tick
  (`requests.types.ts:9-15`; `requests-collector.service.ts:110-124`; `requests.repository.ts:371-384`).
- The screen distinguishes not-configured / unavailable / empty / live and never charts zeroes when the
  source is absent (`domains/requests/model.ts:66-96`; `.../requests.service.ts:44-48`).

### Issues

| id | sev | area | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| E1 | **P0** | No source on a managed ingress | The platform ingress spec builds its args with no `--accesslog` flag (`packages/platform-supervisors/src/traefik/traefik-supervisor.ts:297-335`); the bootstrap ingress also omits it (`.../bootstrap-ingress.service.ts:765-773`). `traefikAccessLogUsable` therefore returns false (`.../traefik-access-log.source.ts:66-73`) | Add `--accesslog=true --accesslog.format=json --accesslog.fields.headers.defaultmode=drop` plus explicit header names (and `fields.names`) to the ingress spec; otherwise the page is permanently “not configured” |
| E2 | **P0** | Live tail drops events | The stream starts at `cursor ?? query.since ?? now` (`requests-read.service.ts:243`) and, on an empty batch, sets `cursor ??= now` (`:269`). The collector inserts 10s-late rows with past `StartUTC` (`requests-collector.service.ts:140-176`; `requests.parser.ts:120-130`), so those rows are below the advanced cursor and never appear | Never advance the cursor on an empty batch; anchor to `latestOccurredAt()`/`min(now, latestStored)`; add a test that polls empty then inserts a past-`occurredAt` row |
| E3 | **P1** | “Live” is not truthful | `setConnected(true)` runs immediately on subscribe, before any event (`hooks.ts:126`); the server swallows store errors as `[]` (`requests-read.service.ts:253`); the pill shows “Live” (`page.tsx:516-523`) | Distinguish “subscribed” from “receiving”; surface last-event age and store errors; don’t show Live while the read is failing |
| E4 | **P1** | Redaction bug | `redactBody` applies Bearer/JWT regex to the raw text, then re-serializes the **original** parsed object, discarding the regex result (`requests.capture.ts:145-152`) | Redact string values after parsing (or don’t overwrite `redacted` when JSON); add a test with a JWT under a benign key |
| E5 | **P1** | Capture promise not met | Header capture requires Traefik `fields.headers`, which the ingress spec does not set; the access log has no body field, yet the code looks for `request_body` (`requests.capture.ts:196-205`) and the UI promises a “redacted capture” (`page.tsx:216`) | Configure header fields; remove the body promise or add a real proxy/plugin body path; tell the operator when capture is off |
| E6 | **P1** | No paging | The query has only `limit` (max 200) (`packages/contracts/runtime/modules/requests.ts:158`), the page hardcodes `limit: 100` (`page.tsx:353`) and renders no footer/pager | Add a `before` cursor and “Load older”; keep the 200 cap |
| E7 | **P1** | Keyboard inaccessible rows | Opening detail is a row `onClick` (`page.tsx:748-751`); `DataTable` renders `<tr onClick>` with no `tabIndex`/role (`packages/ui/src/dashboard/data/data-table.tsx:502-524`); path is a `<span>` (`page.tsx:425-431`) | Make path/status a button/link that opens the drawer; support Enter/Space and focus return |
| E8 | **P1** | Zero cross-links | The page has no `href`/`AppLink` at all (grep); service is the Traefik service name (`page.tsx:437-470`), not a Deployer service | Add `serviceId`/`deploymentId` to the event at parse/collect time; link to `/services/[id]`, `/releases`, `/logs?q=<requestId>`, `/network/routes?router=<router>` |
| E9 | **P1** | Filter typing reconnects the stream | Host/service/status inputs have no debounce (`page.tsx:759-798`); the stream key is `JSON.stringify(filters)` (`hooks.ts:77`), so every keystroke tears down/reopens the subscription | Debounce text filters and coalesce reconnects |
| E10 | **P2** | Dead/hidden filters | `router` is parsed but has no control (`page.tsx:79`); “Service” filters Traefik `ServiceName`, not a Deployer service (`page.tsx:776-782`) | Add a router filter; rename to “Traefik service” and add a real service filter after mapping |
| E11 | **P2** | Silent 500-event loss | The live buffer is sliced to 500 (`hooks.ts:136`; `page.tsx:390`) with no indicator | Show “live buffer full — refresh for older” |
| E12 | **P2** | Stream opens with no source / ignores denied | The stream starts even when `source.configured === false` (`page.tsx:355-373`); the BFF produces `notChecked`/`denied` (`requests.service.ts:88-105`) but the page never renders them | Disable the stream when unconfigured; render permission-specific state |
| E13 | **P2** | Not-configured hides retained history | `showData` excludes `not-configured` (`page.tsx:497-499`); `statusOf` flips to not-configured even when retained rows exist (`requests.service.ts:44-48`) | Keep showing retained rows with a “source stopped” banner |
| E14 | **P2** | Detail cache can freeze a null capture | `staleTime: Infinity` (`hooks.ts:39`); capture is inserted after the event (`requests.repository.ts:360-367`) | Short stale time or refetch when `captured` flips true |
| E15 | **P2** | No export | No download/export control (contrast `/audit` NDJSON and `/logs` download) | Add CSV/NDJSON export of the filtered window |
| E16 | **P2** | Retention invisible | Page prints “keeps 7 days / 20,000 rows” (`page.tsx:578-587`) but not oldest retained / collector lag; on a busy ingress the row cap can mean minutes | Show `lastEventAt`, oldest retained row and collector health |
| E17 | **P3** | Invalid status silently ignored | `exactStatus` returns `undefined` for “50” (`page.tsx:82-88`) | Inline validation hint |
| E18 | **P3** | Fingerprint collisions | Fingerprint omits a sequence/request id (`requests.parser.ts:139-160`); identical requests in the same instant collapse | Add `received_at`/sequence to the fingerprint or document the limit |
| E19 | **P3** | Source discovery picks any “traefik” | First candidate whose image/name contains traefik (`traefik-access-log.source.ts:241-260`) | Require the ingress role label; fail loudly on multiples |

### Cross-links

| Desired link | Present? | Evidence | Concrete change |
|---|---|---|---|
| Row → `/services/[serviceId]` | No | `page.tsx:437-470` renders `row.service` as text | Store resolved `serviceId` at parse/collect; link |
| Row → `/releases` (deployment) | No | no deployment id on the event (`packages/contracts/runtime/modules/requests.ts:66-91`) | Add `deploymentId`/environment when derivable |
| Row → `/logs?q=<requestId>` | No | `requestId` shown as text (`page.tsx:284-287`); `/logs` supports `q` | Link when non-null |
| Row → `/network/routes` (router) | No | router is text; routes page has no router param | Add `router` query support and link |
| Row → `/inbox/incidents/[id]` | No | incident timeline links only its own targets (`[incidentId]/page.tsx:276-286`) | Correlate by host/time, or skip; there is no shared id |
| Inbound from service detail | No | no `/requests` reference outside nav (`lib/nav.ts:122`) | Add a “Traffic” tab deep-linking `/requests?service=…` |
| Inbound from routes / fleet events | No | no references | Add “Recent requests” and host links |
| Deep-link one request | No | `selected` is local state (`page.tsx:349`); no `id` param in `LIST` (`:72-80`) | Add `?request=<id>` and open the drawer |

---

## Remove / merge / IA

No page is a REMOVE. All five routes have a real job and real data. The real
overlaps:

1. **`/audit` vs `/access/audit` — merge the navigation, not the tables.**
   Rail “Audit” goes to `/audit` (`lib/nav.ts:152-157`) but the command palette’s “Audit log”
   goes to `/access/audit` (`:451-456`). They read different stores
   (`platform_audit_events` vs identity `auth_audit_events`), have different retention and ownership,
   and the same deploy can appear in both via identity’s event consumer
   (`apps/api/tier/identity/src/modules/audit/platform-audit-events.ts:13-25`).
   Recommendation: one “Audit” workspace with two tabs (“Platform changes”, “Sign-in &
   authorization”), one palette entry, and cross-links when an event exists in both. Do not merge
   tables.
2. **`/inbox` vs `/releases` approvals — one decision surface.**
   The inbox owns access approvals and calls itself “everything that needs a person”; deployment
   approvals live only on `/releases`. Either add a `release-approval` kind to the inbox (preferred:
   that is what the runtime contract calls “the inbox”) or rename the inbox copy and add a prominent
   link to the Releases approvals panel. Do not maintain two unlinked approval queues.
3. **Board “Needs you” vs `/inbox` — one mapper, one attention instance.**
   Both derive from `AttentionService`, but the Board maps links with a different function and the
   approval row lands on `/` (`board.service.ts:94`; `dashboard-routes.ts:31`). `BoardModule` also
   creates its own `AttentionService` instance with a second in-memory first-seen map
   (`.../board/board.module.ts:20-27`), so edge/mesh row ages can differ between Board and inbox.
   Make both consume `toInboxItem` and share one provider.
4. **`/inbox` rows vs `/inbox/incidents` — same facts twice.**
   A failed deployment is a “last deployment failed” row and a `deployment.failed` incident; a silent
   node is a row and a `node.silent` incident, with different severity and no cross-link. Make the
   incident the detail of the row where one exists (row `to` → incident detail), or present both as
   one list filtered by kind.
5. **`/inbox/incidents` vs `/settings/on-call` — link, don’t merge.**
   On-call escalation rows carry `notificationIncidentId` but show only a resource key
   (`settings/on-call/page.tsx:532-607`); ack does not refresh on-call (`domains/inbox/hooks.ts:18`).
   Link each escalation to its incident and invalidate the on-call scope on ack.
6. **`/requests` vs `/logs` — keep separate, cross-link.**
   Traffic analytics vs persisted application output. Add service/log links; do not merge.

---

## Top 10 issues (cross-page)

1. **P0 — `/requests` has no source on a platform-managed ingress.** The supervisor and bootstrap
   ingress never pass `--accesslog`, so the page can only ever say “not configured”
   (`traefik-supervisor.ts:297-335`; `bootstrap-ingress.service.ts:765-773`).
2. **P0 — `/requests` live tail silently loses most events.** An empty poll advances the cursor to
   wall-clock `now`, while the collector inserts rows with 10s-old timestamps
   (`requests-read.service.ts:243,269`; `requests-collector.service.ts:140-176`).
3. **P0 — `/audit` “Verify chain” overclaims coverage.** The page sends no window filters but claims it
   checked the selected window and that no row changed/removed (`audit/page.tsx:149,172`; verify query
   `platform-audit.ts:143-149`). It checks at most the newest 5,000 events and does not say so.
4. **P1 — `/audit` project/service filters return misleading empties for deploy events.** The mapper
   never sets `projectId` on service rows or `serviceId` on release rows, while the repository matches
   exactly (`platform-audit.mapper.ts:273-310,501-555`; `platform-audit.repository.ts:229-239`).
5. **P1 — Notification deep links are dead, and the Board’s approval row goes to `/`.**
   Events emit legacy `/dashboard/*` paths with no translation (`events.registry.ts:55-56,84,251`;
   `smtp.ts:425`); `toDashboardRoute` falls back to `/` for `/dashboard/operations?type=approval`
   (`dashboard-routes.ts:31`; `board.service.ts:94`).
6. **P1 — `/inbox` omits deployment approvals while claiming “everything that needs a person”.**
   Only access approvals are wired (`inbox/page.tsx:142`; `inbox.service.ts:163-218`); deployment
   approvals live solely on `/releases` (`deployment/approval.ts:89-125`;
   `releases.service.ts:1095`).
7. **P1 — Incident notes/ack/close are written to the identity audit table.** They can surface in
   `/access/audit` (which reads all actions by default) and are deliberately ignored by `/audit`
   (`incident.repository.ts:4,39-44`; `access-extras/model.ts:210-237`;
   `platform-audit.mapper.ts:999`). No postmortem object/export exists.
8. **P1 — `/audit` export discards the completeness manifest, and retention/prune are unreachable
   from the UI.** `audit/page.tsx:101-115` ignores `manifest.truncated/complete/count`; retention
   contracts/services exist (`platform-audit.ts:340-355`; `service.ts:435-508`) but no hook/control,
   and legal hold has no model.
9. **P1 — Request capture is mostly hollow and one redaction path is wrong.** The ingress config sets
   no `fields.headers`; access logs cannot carry bodies; `redactBody` discards its regex redaction when
   JSON parsing succeeds (`requests.capture.ts:145-152`; `traefik-supervisor.ts:297-335`).
10. **P1 — Incident lifecycle is incomplete.** Ack is allowed on closed incidents, close actor/reason
    is never rendered, recovery verification requires a successful deployment, and there is no
    ownership/handoff (`incident.service.ts:558-580,695-703`; `incident-read-model.ts:219-225`).

Runner-ups: `/inbox` quiet-state writes report success after a swallowed DB failure
(`attention-state.service.ts:117-122`); node/mesh dismissals never return
(`derive-attention-items.ts:216,275,291`); incident list silently truncates at 2,000 rows
(`incident.repository.ts:35`); `/requests` has no paging or cross-links.

---

## Backend / contract gaps

### Audit

- **Correlation:** `requestId`/`sessionId` per event, captured at the interceptor and exposed in the
  contract and sheet (`platform-audit.ts:37-60`; `interceptor.ts:109-143`).
- **Enrichment:** `projectId` on service events and `serviceId` on release events; a backfill strategy
  for existing rows.
- **Legal hold:** no column/table/endpoint anywhere. A retention policy without a hold is a compliance
  gap, not just a UI gap.
- **Retention/verify contract surface:** expose the checkpoint count/window and whether the verified
  window is the whole log; make checkpoint failures actionable (`verify.ts:85-95`).
- **Export:** stream instead of buffering a 10k-row `text` field; include the manifest in the artifact;
  offer CSV in the UI; use `audit:export` rather than a hardcoded admin role
  (`service.ts:398-399`; `controller.ts:57`).
- **Semantic coverage:** system/worker mutations, Better Auth routes, failed explicit-recorded routes,
  and the prune action itself are not first-class events. Add named rules or document the boundary.
- **Append-only enforcement:** migrations create no trigger or revoked UPDATE/DELETE on
  `platform_audit_events` (migration `0074`), so only the application is append-only.
- **Outcome filter:** the contract has no success/refused filter even though the row carries
  `metadata.status`.

### Inbox / incidents

- **Deployment approvals:** a real inbox kind and decision procedure (or a first-class link-through);
  the runtime contract already calls `/approvals/pending` “the inbox”
  (`deployment/approval.ts:89-125`).
- **Incident model:** `notification_incidents` has no severity/owner/acknowledgedAt/notes/closedAt/link
  (`packages/nest/schema/src/global/platform/notifications.ts:168-196`); everything is derived.
  A first-class incident table (or columns) would fix lifecycle, ownership and postmortem.
- **Postmortem:** no export endpoint/route; the timeline is already the document, so add a
  Markdown/CSV export and a close-reason field in the read model.
- **Ownership:** replace “last acknowledger” with assignee/claim/handoff (audited).
- **State machine:** only `open|resolved`; no ack state, no reopen/correct-close, no severity override.
- **Notification links:** one route builder; add an incident deep link to messages; translate legacy
  `/dashboard/*` on read.
- **Incident audit store:** stop writing operational notes into `auth_audit_events`, or exclude them
  from the access audit read/export.
- **List pagination/truncation:** page in SQL and expose `truncated`; the 2,000-row in-memory cap is
  invisible today.
- **Probe target:** service-level health URL, not “the newest successful deployment’s healthCheckUrl”.
- **Retention:** no pruning of `notification_incidents`; detail reads cap at 500 rows.

### Requests

- **Ingress contract:** the platform must configure `--accesslog=true --accesslog.format=json` and
  `--accesslog.fields.headers.*` (and declare body capture impossible) in both the supervisor and
  bootstrap specs.
- **Live stream semantics:** a cursor that cannot skip late rows; server-side `latestStoredAt`; tests
  for the empty-poll/late-insert race.
- **Paging:** `before`/cursor and `nextCursor` in `requestsQuerySchema`/`RequestsReadOutput`
  (`packages/contracts/runtime/modules/requests.ts:158,204-219`).
- **Capture policy/health:** why capture is off, collector last run/lag/error, headers enabled or not;
  extend `RequestsSource` (`:115-130`).
- **Redaction:** apply pattern redaction to JSON values; expose “why redacted” metadata; consider
  read-time redaction policy.
- **Export/retention config:** export the filtered window; make the 7d/20k policy visible and
  configurable.
- **Service identity:** resolve the deployer service/deployment id at parse/collect time instead of
  exposing only Traefik slugs.

---

## Unverified

- Whether an out-of-repo deployment script adds `--accesslog` to the Swarm service. The code paths that
  build the ingress (supervisor + bootstrap) do not; if an external script does, the supervisor
  reconcile would overwrite it, so E1 remains a P0 in practice.
- Whether migrations `0074/0076/0092` are applied in every deployment (SQL exists; no journal in repo).
- Live UI behavior (keyboard/focus in `Sheet`/`DataTable`, Next decoding of `:`/`@` in
  `[incidentId]`, SSE idle timeouts) — no app run.
- Whether a `deployment.recovered` producer exists outside `apps/api`; grep found none.
- Traefik’s exact access-log schema for body fields (documented behavior, not executed).
- `@orpc/tanstack-query` key derivation at the pinned beta (checked against a cached 2.0.0 build).
- Runtime DB grants/triggers beyond migration text; collector lifecycle in a deployed runtime.
- No page-level tests exist for these routes (only `inbox-model.spec.ts` and BFF unit specs).

## Validation

- Read-only static checks: `git show HEAD:<path>`, `git grep`, `grep`/`sed` on the working tree.
- No build, lint, type-check, tests, install, commit or push were run, per the read-only mandate.
- `git status` showed no edits in the five routes/domain-hook directories at audit time; unrelated
  files elsewhere in the tree were being modified concurrently by feature workstreams, so no
  working-tree behavior was assumed. The report file is the only artifact this workstream added.
