# B09 — incident postmortems + SLO/incident reports: integration notes

Branch `rewrite-v3`. This file records what the feature adds, the exact integration
lines that live in **shared files this workstream does not own**, and how the two
report kinds read live evidence instead of replaying a snapshot.

- Migration slot owned by B09: **0145 ONLY** —
  `20261210172000_0145_incident_postmortems_reports`.
- No edit was made to `apps/api/tier/bff/src/bff.module.ts`: `InboxModule` and
  `UsageModule` are already registered, and both new providers live inside them.
- No edit was made to `packages/contracts/bff/index.ts`: the postmortem procedures are
  added to the existing `inboxContract`, and the report kinds to the existing
  `usageContract`. Both modules are already composed as `inbox` and `usage`.
- No edit was made to `apps/dashboard/src/domains/**`; the postmortem hooks and
  components live under `app/(app)/inbox/**`. One **required** out-of-scope edit is
  listed in §5.2 (`domains/usage/labels.ts`), because widening the report-kind enum
  makes its exhaustive `Record<UsageReportKind, string>` incomplete.

---

## 1. New tables and ownership

| Table                         | Owner | Migration | Written by                                                   |
| ----------------------------- | ----- | --------- | ------------------------------------------------------------ |
| `incident_postmortems`        | `bff` | `0145`    | BFF inbox postmortem service (create/update/approve/publish) |
| `incident_postmortem_actions` | `bff` | `0145`    | BFF inbox postmortem service (action CRUD)                   |
| `operational_reports`         | `bff` | `0145`    | BFF usage service (SLO/incident report generation)           |

`incident_postmortems.incident_id` is the **public incident id**
(`<resourceKey>@<openedAt ms>` from `incidentIdOf`), not a foreign key: an incident is
a generation folded from one `notification_incidents` row per channel, so there is no
single ledger row to point at. The unique index on `incident_id` is the one-document
rule; `resource_key` is stored beside it for indexing and for a reader that does not
want to parse the id. `organization_id` is an optional label, not an FK — the incident
ledger is platform-wide.

`operational_reports` is separate from identity's report ledger because the content is
a render of evidence the BFF composes (the platform SLO summary and the incident
ledger). The usage screen merges both lists, but a report id resolves only in the
store that wrote it, so `deleteReport`/`reportFile` cannot cross kinds.

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **bff** section, directly after `access_review_event: 'bff',`:

```ts
    // B09: incident postmortems (the RCA document + its follow-ups) and the
    // generated SLO/incident reports. The BFF is the editor and renderer; the
    // incident ledger and the SLO evidence stay with their owners.
    incident_postmortems: 'bff',
    incident_postmortem_actions: 'bff',
    operational_reports: 'bff',
```

### 1.2 Schema barrels

`packages/nest/schema/src/global/platform/index.ts` is shared. Add, in the existing
alphabetical order (after `./github-provider`, before `./metric-sample`):

```ts
export * from './incident-postmortem'
```

Apply the barrel line together with the ownership entries: the moment a table is
barrelled it must be claimed, or
`packages/nest/schema/src/ownership/table-ownership.spec.ts` fails. The BFF imports the
tables by subpath (`@deployer/nest-schema/global/platform/incident-postmortem`), so the
feature works before the barrel line is applied; only the ownership spec notices.

Run `bun run build:types` in `packages/nest/schema` after applying so the BFF resolves
the new table module from `dist/types`.

---

## 2. Contracts (applied in this workstream)

### 2.1 `packages/contracts/bff/modules/inbox.ts`

- New schemas: `inboxPostmortemStatusSchema`, `inboxPostmortemActionPrioritySchema`,
  `inboxPostmortemActionStatusSchema`, `inboxPostmortemTimelineEntrySchema`,
  `inboxPostmortemActionSchema`, `inboxIncidentPostmortemSummarySchema`,
  `inboxPostmortemSchema`, the create/update/action input schemas and
  `inboxPostmortemDeletedSchema`.
- `inboxIncidentDetailSourceSchema` gained `'postmortem'`.
- `inboxIncidentDetailSchema` gained `postmortem: inboxIncidentPostmortemSummarySchema.nullable()`
  — the link the incident page uses without a second round trip. A dedicated
  `incidentPostmortemGet` still exists because the document page needs the full body.
- New procedures on `inboxContract`:

| Procedure                        | Method + path                                                        |
| -------------------------------- | -------------------------------------------------------------------- |
| `incidentPostmortemGet`          | `GET /inbox/incidents/{incidentId}/postmortem`                       |
| `incidentPostmortemCreate`       | `POST /inbox/incidents/{incidentId}/postmortem`                      |
| `incidentPostmortemUpdate`       | `PATCH /inbox/incidents/{incidentId}/postmortem`                     |
| `incidentPostmortemApprove`      | `POST /inbox/incidents/{incidentId}/postmortem/approve`              |
| `incidentPostmortemPublish`      | `POST /inbox/incidents/{incidentId}/postmortem/publish`              |
| `incidentPostmortemActionCreate` | `POST /inbox/incidents/{incidentId}/postmortem/actions`              |
| `incidentPostmortemActionUpdate` | `PATCH /inbox/incidents/{incidentId}/postmortem/actions/{actionId}`  |
| `incidentPostmortemActionDelete` | `DELETE /inbox/incidents/{incidentId}/postmortem/actions/{actionId}` |

`incidentPostmortemGet` answers `null` when the incident exists but has no document;
an incident id the ledger does not back is still a 404.

### 2.2 `packages/contracts/bff/modules/usage.ts`

- `usageReportKindSchema` is now `'usage' | 'deployments' | 'audit' | 'slo' | 'incident'`.
- `usageReportSchema` gained `kind: usageReportKindSchema.nullable()`: `slo`/`incident`
  for a BFF-owned report, `null` for an identity report (identity stores sections, not a
  screen category). The rest of the shape is unchanged.
- `usageScheduleCreateInputSchema.kind` stays the three identity-backed kinds: identity
  cannot run an SLO or incident report, so a schedule cannot name one.

---

## 3. BFF wiring (applied inside owned modules)

`apps/api/tier/bff/src/modules/inbox/inbox.module.ts` registers and exports:

```ts
{ provide: IncidentPostmortemRepository, useClass: IncidentPostmortemRepository.live },
{ provide: IncidentPostmortemService, useClass: IncidentPostmortemService.live },
```

plus the new `IncidentPostmortemController`. The controller uses the same gate as the
incident controller: `requireAuth()` → `requirePlatformRole([...INCIDENT_ROLES])` →
`accessDelegated(...)`. Incident rows are platform-wide and operator-only; the
postmortem inherits that audience.

`apps/api/tier/bff/src/modules/usage/usage.module.ts` imports `PlatformMetricsModule`
and `InboxModule` (both already registered in `bff.module.ts`) and provides
`OperationalReportRepository`, with `DatabasePort` added to the module context.

### 3.1 Operator gate on operational reports

SLO and incident reports are platform-wide evidence (every tenant's probes and
outages), exactly like the incident ledger. `UsageService` therefore takes an
`isOperator` flag from the controller:

- `usage.reportGenerate` refuses `slo`/`incident` for a session outside
  `superAdmin`/`admin`/`operator` (`Forbidden`, 403) before reading any evidence;
- `usage.get` omits the local operational report list for those sessions (the
  identity-backed report list is unchanged);
- `usage.reportDelete`/`usage.reportFile` refuse a LOCAL report for them; identity
  reports keep their existing behavior.

The dashboard's incident page and postmortem page are operator-only, so their
buttons work; the settings usage page never offers the two operational kinds.

---

## 4. How the two report kinds are sourced (and why each is fresh)

### 4.1 `slo`

`UsageService.generateOperationalReport` → `UsageService.sloSummary(now)`:

```ts
const repository = yield * PlatformMetricsRepository
const [services, projects] =
    yield *
    Effect.all([
        repository.serviceProbeSlo(now),
        repository.projectDeploymentSlo(now),
    ])
return toPlatformSloSummary({ services, projects, now })
```

This is the same pair of queries and the same `toPlatformSloSummary` the platform
metrics `slo` block uses (`PlatformMetricsService.snapshot()`), read directly so a
report does not fan out to fleet/runtime/identity for blocks it does not render. The
report stores objectives, target, samples, good count, observed ratio, p95, burn rates,
error budget and state, plus `generatedAt` and the report period. A repository failure
is caught and stored as `status = 'failed'`, `content = null`, `error = <reason>`.

### 4.2 `incident`

`UsageService.generateOperationalReport` → `UsageService.readIncidents(period)` →
`IncidentService.list({ since: null, … })` (the shipped incident read model), paged at
100 per call up to 500 incidents / 20 pages. Each generation is filtered to incidents
that **overlap the period**: `openedAt <= periodEnd` and
(`closedAt === null` or `closedAt >= periodStart`). `since: null` is what makes an
outage that opened before the period and is still open appear. The report records the
id, resource key, title, severity, state, opened/closed times, service, resource type/id
and the timeline summary the ledger exposes (acknowledgedAt, noteCount, channelCount,
notifyCount), plus `notChecked` from the incident read and a `truncated` flag. A list
failure is stored as a `failed` report with the reason.

### 4.3 Why it cannot be a repeated snapshot

`generateOperationalReport` always performs the read **inside the call**, renders the
document from that result, and inserts a new `operational_reports` row with its own
`content`, `period_start`, `period_end`, `generated_at` and `generated_by`. It never
selects a previous report to copy. `reportFile` returns the stored `content`; it never
re-renders.

Proof in the specs:

- `operational-report.model.spec.ts` — JSON/CSV shape, null evidence stays null/empty,
  header-only CSV is a real answer, no invented zero.
- `usage-operational.spec.ts` — "produces different content for different evidence,
  never a repeated snapshot": the fake SLO repository answers different rows on the two
  calls and the two stored bodies differ; the incident test asserts the whole-ledger
  read (`since: null`) and that a non-overlapping incident is absent.
- `usage-operational.spec.ts` — a failed SLO read stores `failed` + `error` + null
  content, and `reportFile` on it refuses with `UsageReportNotReadyError`.

---

## 5. Dashboard integration

### 5.1 Applied under `apps/dashboard/src/app/(app)/inbox/**`

- `_components/postmortem-model.ts` (+ `.spec.ts`) — status/priority marks, transition
  gating, approval-field check, route builder and list parsing.
- `_components/postmortem-hooks.ts` — local hooks for the eight postmortem procedures
  and the incident-report download (the shared `domains/inbox` hooks do not have the
  new procedures and that folder is out of scope).
- `_components/postmortem-panel.tsx` — the incident page's panel: status, open action
  count, "Create postmortem" when none exists, "Open postmortem" when one does.
- `_components/postmortem-document.tsx` — read-only RCA sections, the edit sheet, and
  the draft → in_review → approved → published buttons. Approve is disabled with the
  missing fields named.
- `_components/postmortem-actions.tsx` — action-item table, add/edit sheets,
  mark-done/reopen, delete confirm; read-only once published.
- `_components/create-postmortem-sheet.tsx`, `_components/incident-report-button.tsx`.
- `incidents/[incidentId]/postmortem/page.tsx` — the document route.
- `incidents/[incidentId]/page.tsx` — renders `PostmortemPanel` and the
  `IncidentReportButton`; `_components/inbox-model.ts` gained the `postmortem` source
  word.

The incident report action calls `usage.reportGenerate` with
`{ kind: 'incident', range: '30d', format: 'json' }`, then `usage.reportFile` and saves
the returned file. A `failed` generation throws the server's message and downloads
nothing.

### 5.2 REQUIRED out-of-scope edit (not applied)

`apps/dashboard/src/domains/usage/labels.ts` has an exhaustive
`Record<UsageReportKind, string>`. Widening the enum breaks its type-check. Add:

```ts
export const KIND_LABEL: Record<UsageReportKind, string> = {
    usage: 'Resource usage',
    deployments: 'Deployments',
    audit: 'Access audit',
    slo: 'SLO report',
    incident: 'Incident report',
}
```

Optionally add the two entries to `REPORT_KINDS` if the settings screen should offer
them in its generate form; the incident page's own button does not need that.

No other shared dashboard file changes: no nav entry (the document is reached from the
incident), no shell/layout edit, no settings-page edit.

---

## 6. State machine (server-enforced)

| From        | Action                           | To          | Precondition                                                                |
| ----------- | -------------------------------- | ----------- | --------------------------------------------------------------------------- |
| `draft`     | `update { status: 'in_review' }` | `in_review` | —                                                                           |
| `in_review` | `update { status: 'draft' }`     | `draft`     | —                                                                           |
| `in_review` | `approve`                        | `approved`  | non-empty `summary` and `root_cause`; records `approved_by` + `approved_at` |
| `approved`  | `publish`                        | `published` | records `published_at`; document and action items become read-only          |
| `published` | —                                | —           | no further writes                                                           |

`update` is refused outside draft/in_review. Approval and publication are their own
procedures, so no PATCH body can skip the gate. Every write records `updated_by` and
`updated_at` and increments `row_version`; an update that names a stale version is
refused (`IncidentPostmortemStaleError`, 409) instead of overwriting a colleague.

Action items: `open`/`in_progress`/`done`/`cancelled`, priorities
`low`/`medium`/`high`/`urgent`, owner as `owner_user_id` or `owner_label`, optional due
date. Completing sets `completed_at`; reopening/cancelling clears it. Editable until
the document is published.

---

## 7. Degraded paths (explicit)

1. **SLO source unavailable.** `serviceProbeSlo`/`projectDeploymentSlo` fails → the
   generation stores a `failed` `operational_reports` row with the error and no content.
   The screen lists it as failed; download refuses with the reason. It never stores an
   empty "successful" report.
2. **Incident source unavailable.** `IncidentService.list` fails → same failed row.
   A partial incident read (`notChecked: ['deployments'|'audit']`) still completes the
   report and records those sources in `coverage.notChecked`; `noteCount` stays `null`,
   not `0`.
3. **No SLO objectives measured.** The read succeeded but the platform has no health
   probes/deployments yet → a completed report with zero objectives (header-only CSV /
   empty JSON array). That is a measured absence, distinct from a failed read.
4. **Incident report truncation.** More than 500 overlapping incidents, or more than 20
   pages → `coverage.truncated: true`; the list is capped, never silently complete.
5. **No postmortem.** `incidentPostmortemGet` answers `null` (the incident page shows
   "Create postmortem"); the incident detail's `postmortem` is `null`.
6. **Postmortem block unreadable.** The incident detail read folds the postmortem leg
   under `optional`, adds `'postmortem'` to `notChecked`, and the page shows "could not
   be read" instead of offering a create that might duplicate a document.
7. **Unknown incident.** Creating a postmortem validates the id through
   `IncidentService.head` (the ledger read model); an unknown incident is a 404 and no
   row is written.
8. **Report download limitation.** The browser downloads the stored text via a Blob;
   there is no streaming endpoint. `reportFile` refuses a `failed` report rather than
   returning an empty file. Identity-backed downloads keep their existing behavior.
9. **Concurrent edits.** A stale `expectedRowVersion` is refused; the screen shows the
   conflict message and the user reloads.
10. **Non-operator sessions.** SLO/incident generation and local report download/delete
    answer `Forbidden` (403), and the usage screen omits the local report list. This is
    a deliberate refusal, not a degraded read: the evidence is platform-wide.

---

## 8. Validation

Run from the worktree:

| Command                                                                            | Result               |
| ---------------------------------------------------------------------------------- | -------------------- |
| `cd apps/api/tier/bff && bun --bun vitest run src/modules/inbox src/modules/usage` | ✓ 10 files, 70 tests |
| `cd apps/dashboard && bun --bun vitest run "src/app/(app)/inbox"`                  | ✓ 2 files, 13 tests  |

Intentionally not run by this workstream: the repo-wide gate, `tsc`, `eslint`, Turbo,
`db:global:generate`, and any migration against the dev database. The manager runs the
full gates after all workers finish.
