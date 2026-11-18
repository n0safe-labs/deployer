# 35 — Export, copy and download

Baseline: the wave-2 tree in this worktree; counts are from `apps/web/src`,
`apps/api/tier/identity` and `vendor/packages/ui` on this branch. Settled
inputs: wave-3 `06-data-display.md` §4 #7, `20-logs-activity.md` §4 #6 and
acceptance 4, `27-operations.md` §4 #6 and acceptance 5, `DELETE.md` §1 and
`FEATURES.md` C5/C7/I4. None is reopened; this slice records what each existing
control actually emits.

## 1. Scope & method

Enumerated every path that moves bytes out of the product:

- 4 copy components (`CopyId`, `network/CopyButton`, `DockerCopyButton`,
  `workload/CopyButton`) plus `CopyableMono`, `DockerCopyableId` and `IdChip`.
  29 files import one of them; `CopyId` has **zero** importers.
- 21 `navigator.clipboard` sites in 17 files: 4 in the copy components, 3
  logs, env, invite ×3, node, webhooks, password, diagnostics ×2, secrets ×3,
  devtools ×2.
- 15 download/export entry points built from 9 `createObjectURL` sites, the
  server audit CSV, the stored-report content route, and the vendored
  `exceljs`/CSV exporter. Absent by search: postmortem export, image pull
  command, copy-view link (0 hits each).

Method: opened each control, followed the value into its formatter, and checked
the produced filename against the rows in hand. §2 is the inventory; §4 is every
place the three disagree.

## 2. Current state, element by element

### 2.1 The copy primitives

| Component | Value | Feedback | Failure path | Callers |
|---|---|---|---|---|
| `CopyId` (`dashboard/_components/copy-id-button.tsx:10`) | full id, 12 chars shown | `toast.success` + `Check` | none — rejected promise unhandled (`:22-30`) | **0** |
| `CopyButton` (`network/_components/copy-button.tsx:9`) | any string | `Check` + aria/title swap | `.catch` sets copied=false, silent (`:34-36`) | 6 |
| `DockerCopyButton` (`docker/_components/docker-copy-button.tsx:11`) | any string | `Check` + aria swap | silent `.catch` (`:38-40`) | 10 |
| `CopyButton` (`projects/_components/workload/CopyButton.tsx:9`) | any string | `Check` only | **no catch** (`:28-34`) | 12 |

`CopyableMono` and `IdChip` wrap different parents; `IdChip` shortens to 8
chars, `CopyId` to 12, `DockerCopyableId` takes an arbitrary `short` — three
display lengths and four feedback contracts for one concept.

### 2.2 Copy actions

| Action (surface) | Payload | Scope / filters | Feedback | Verdict |
|---|---|---|---|---|
| Copy id (projects, services lists — `IdChip`) | full id, 8 shown | row | check only | works; id not fully visible |
| Copy id (deployments ledger — `deployments-table.tsx:230`) | full id, 8 shown | row | check only | column is optional; hide it and copy vanishes |
| Copy id / endpoint (node — `node-overview-tab.tsx:89-100`) and object ids in Docker detail (`docker-*`) | full id, `serverUrl` | node/object | check only | good scope, no announcement |
| Copy deployment id (rollback dialog — `service-actions.tsx:317-333`) | full id, 8 shown | the two runs | check only | copies an id the dialog never prints in full |
| Copy logs (Docker logs — `logs-workspace.tsx:79-82`) | `formatLinesAsText` of **search-filtered** buffer | filtered, ≤1 500 | aria only | label says "visible"; no line count in feedback |
| Copy logs (service output — `service-output-tab.tsx:151`) | filtered/paused `lines` | filtered, ≤200 retained | "Copied" | scope and cap unstated |
| Copy logs (service events — `service-events-tab.tsx:355`) | `formatActivityLines(displayedLogs)` | filtered | "Copied" | TSV, no header, unstated |
| Copy logs (run — `deployment-logs-viewer.tsx:95`) | all loaded history+stream | loaded window | "Copied" | unbounded but undisclosed |
| Copy env block (`env-editor-toolbar.tsx:65-74`) | `serializeEnvFile(entries)` | **all** entries; search ignored; masked secrets included | toast success/error | wrong scope, leaks hidden secrets |
| Copy invite link (`pending-invitations-card.tsx:97-100`, `invite-user-dialog.tsx:129-133`) | absolute `/invite?token=…` | one invite | toast | token is never shown on the row; same code twice |
| Copy join command / token (`add-node-dialog.tsx:232-276`) | `deployer join <origin>`, token | one grant | toast | token is shown; correct |
| Copy webhook URL (`webhooks-view.tsx:144-152`) | URL or secret field | project | generic "Copied" | same toast for two different payloads |
| Copy secret (API key, recovery codes, TOTP URI, password — `security-cards.tsx:590,1019,1194`, `user-dialogs.tsx:256-263`) | secret value | account/user | toast / "Copied" / **none** | two of four have no error path; password copy is fully silent |
| Copy diagnostics (`PageStates.tsx:8-31`, `RouteError.tsx:93-114`) | digest + details | page | label only | fine for support |

### 2.3 Export

| Surface | Rows | Recorded scope | Filename | Feedback |
|---|---|---|---|---|
| Audit CSV (`audit-view.tsx:111-121`) | server query with `action`/`actorId`/`targetId`, cap 5 000 | filters used, **not written** | `audit-2026-11-18.csv` (`:66`) | truncation toast only, after download |
| Docker containers / images / volumes / networks (`containers-view.tsx:168`, `images-view.tsx:204`, `volumes-view.tsx:243`, `networks-view.tsx:230`) | client `filtered` | filter lost | `docker-<kind>.csv` | none |
| Scan findings (`docker-scan-findings-data-table.tsx:272`) | **current page** (10/20/50/100) | none | `items-export-<iso>.csv/.xlsx` | "Export successful · N items" |
| Images enhanced table (`images-view.tsx:293`) | current page | none | `items-export-<iso>.csv` | same |
| Analytics report (`reports-panel.tsx:60-79`) | stored report for a chosen period | report name only | `row.name.json` or `.csv` | error toast only |
| Account data (`data-export-card.tsx:26-43`) | session-scoped self export | session | `deployer-account-2026-11-18.json` | error toast only |
| Env `.env` (`env-editor-toolbar.tsx:55-63`) | all entries, secrets in clear | none | `.env` | none |

`auditRowsToCsv` (`apps/api/.../audit.service.ts:83-98`) and the Docker `toCsv`
(`docker-page-utilities.tsx:137-174`) both emit a bare header row: no comment
names the filters, range or cap.

### 2.4 Download

| Surface | Bytes | Cap / scope | Filename | Feedback |
|---|---|---|---|---|
| Docker logs (`logs-workspace.tsx:104-106`) | search-filtered buffer | 1 500 lines, cap only on the page (`logs-banners.tsx:48-54`) | `<container>-logs.txt` | none |
| Service output / events (`service-output-tab.tsx:402-415`, `service-events-tab.tsx:381-394`) | filtered/paused lines; filtered TSV | 200-line tail stated on page (`:271`); events cap unstated | `<container>-output.txt`, `<serviceId>-logs.txt` | none |
| Run logs (`deployment-logs-viewer.tsx:202-215`) | loaded history+stream | loaded window | `deployment-<id8>-logs.txt` | none |
| Container file (`use-container-files.ts:144-159`) | one file body | path-scoped | basename | "Downloaded <path>" |
| Vendored table (`data-export.tsx:320-328`) | page unless `getAllItems` | page silent; `exportAllPages` exists separately | `items-export-<iso>` | spinner toast |

### 2.5 Not present

- **Postmortem download / image pull command.** No incident route or formatter,
  and no surface prints `docker pull <ref>` (0 hits). Wave-3 35 §4 #7 owns the
  postmortem design; this slice records the absence, not a shape.
- **Copy-view link / service connection info.** No control copies
  `window.location`; the node endpoint has a copy chip (`node-overview-tab.tsx:95`)
  while a service's URL, internal `host:port` and image reference have none.

## 3. Target specification

Keep the wave-3 decisions and fill in the contract they left implicit.

**One `CopyButton`** (`components/copy-button.tsx`), replacing `CopyId`,
`network/CopyButton`, `DockerCopyButton`, `workload/CopyButton` and the inline
handlers. Props: `value`, `label`, `scope` (`'value' | 'field' | 'buffer' |
'view'`), optional `count` and `truncated`. One feedback rule: icon swap for
1 500 ms + one `aria-live="polite"` announcement, `"Copied <label>"`, or
`"Copied <label> — <n> lines, capped"` when `truncated`. A rejected clipboard
promise shows `toast.error('The clipboard is not available')`; no silent catch.
`scope='view'` copies `location.href` with the current filters.

**Export** (`exportRows(rows, { filename, scope })`):
1. CSV begins with a `#` comment block: `product`, `route`, `filters`
   (`status=failed env=prod` or `none`), `rows`, `cap`, `generated` (UTC).
2. Filename carries the filter slug and the client scope:
   `audit-2026-11-18-action=role-change.csv`,
   `docker-containers-2026-11-18-status=running.csv`,
   `42 filtered of 310 on this node` printed next to the button.
3. The button states the count before the click (`Export 42 matching`) and the
   cap when it binds; audit keeps the server query and the 5 000 cap.
4. Env export uses `service-env-<project>-<env>-2026-11-18.env`, never `.env`,
   and asks once when some values are masked.

**Log download** is a menu, not a bare icon: `Filtered buffer (1 320 of 1 500
lines)`, `Everything this run wrote` when the run is finite, `Current page`.
Filename `<container>-logs-2026-11-18T14-02Z-1320l.txt`; line 1 of the file is
`# container=… node=… filter="timeout" lines=1320 cap=1500`.

**Copy-view link** sits in the header action cluster of every list and detail
route (deployments, audit, inbox, services, images, logs). The toast names the
scope it copied: `"Copied link — status=failed, env=prod"`.

**Postmortem** reuses `exportRows` when `/operations/incidents/[incidentId]`
lands: Markdown for the record, CSV for the timeline, `incident=<id>` in the
filename. It is not built before the route exists.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | Four copy components, three feedback contracts, one dead (`CopyId`). | §2.1 | The same icon behaves differently on adjacent pages; silent failures look like clicks that did nothing. |
| D2 | Clipboard rejection is swallowed (`network:34`, `docker:38`) or unhandled (`CopyId:23`, `workload:28`, `security-cards:1023,1198`). | §2.1 | On an insecure origin the user gets no error and no copy. |
| D3 | Audit export filters are not in the filename or the CSV header. | `audit-view.tsx:66`, `audit.service.ts:56-65` | A file on a ticket cannot prove which rows it contains; two exports of different filters have the same name. |
| D4 | Vendored table export copies the current page silently; filename is `items-export-…`. | `data-export.tsx:320-328`, `export-utils.ts:383-384` | The auditor believes the CSV is all CVEs; it is 10–100 rows. |
| D5 | Env export/copy ignores the search box and includes masked secrets. | `env-editor-toolbar.tsx:45,53,65-74` | A "filtered" copy hands over every variable, including ones the screen shows as •••. |
| D6 | Log downloads state the cap only on the page; service output is a 200-line tail. | `service-output-tab.tsx:59,271`; `logs-banners.tsx:48-54` | The ticket gets 200 lines with no indication that earlier lines were dropped. |
| D7 | Run-log filename truncates the id to 8 chars. | `deployment-logs-viewer.tsx:210` | Two runs on one day can produce the same filename. |
| D8 | Service-events download uses the raw service id and TSV with no header. | `service-events-tab.tsx:391`, `service-activity.ts:169` | The file is unattributable and the columns are unnamed. |
| D9 | No copy-view link on any route. | §2.5 | A filtered list cannot be shared; the recipient rebuilds the filters. |
| D10 | Copy-id on deployments lives in an optional column behind the Columns menu; the row ⋮ has no copy item. | `deployments-table.tsx:230`, `deployments-view.tsx:618` | Hide the column and there is no way to copy the id at all. |
| D11 | Pending-invite "Copy link" copies a `?token=` URL the row never renders. | `pending-invitations-card.tsx:97-100` | The user cannot verify what they copied; a mis-click shares a credential blind. |
| D12 | No copy for service connection info. | §2.5 | The most common support paste (URL, host:port, image) is retyped by hand. |
| D13 | Password copy (`user-dialogs.tsx:259`) has no toast, no error path. | §2.2 | A failed copy is indistinguishable from success in a one-time flow. |
| D14 | Docker exports have no feedback at all; vendored exports toast a count that is a page count. | `docker-page-utilities.tsx:186-268`, `data-export.tsx:396-400` | "Did it export?" and "how many?" are answered inconsistently or not at all. |

## 5. New features & actions

Only what wave-3 `FEATURES.md` did not name:

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | `CopyButton scope='view'` | Share the exact filtered screen | every list/detail header | `location.href`; `route.info` filters already in URL | S |
| 2 | Line-count filename + `#` header for logs | Evidence file is self-describing | log toolbar | formatter returns count/cap/container/node | S |
| 3 | Pre-download count + cap line | No more "did I export the filtered set" | audit, Docker exports | list `meta.total`, filtered length | S |
| 4 | Service connection block with three copy chips | URL / host:port / image in one paste | service overview | `service.url`, `service.internalHost`, `image.ref` (first two exist) | S |
| 5 | Copy the deployment id from the row menu | Works when the id column is hidden | deployments ledger | none | S |
| 6 | Postmortem export (Markdown + CSV) | The shift handover | incident strip overflow | composition only, once the incident route exists | S |

## 6. Acceptance criteria + cross-slice notes

1. Exactly one copy component exists; `CopyId` is deleted and every copy
   failure shows an error while every success is announced once.
2. Every CSV's first line names route, filters, row count, cap and UTC time; the
   filename slug matches the filter chips on screen.
3. An export button states `Export N matching` before it is clicked; a client
   export says `N filtered of M`; a page-scoped export says "this page".
4. Env copy honours the search box; when any value is masked, the action asks
   before copying plaintext; the filename is
   `service-env-<project>-<env>-<date>.env`.
5. Every log download names container/run, node, filter, line count and cap in
   both the filename and the file's first line; a 200-line tail is labelled a
   tail.
6. Every list/detail header has `Copy view link`; the toast repeats the filters
   it copied; reloading the link reproduces the screen.
7. Service overview offers copy for URL, `host:port` and image reference.
8. No postmortem button appears before `/operations/incidents/[id]` exists; when
   it lands, its export passes criteria 2–3.
9. `bun x turbo run lint type-check test --filter=@deployer/web` passes; deleted
   copy files leave no imports.

Cross-slice notes:
- 06 owns `DataTableShell`; the vendored `exceljs` exporter and its page-scoped
  export die there, not here — this slice only names the payload contract.
- 20 owns the buffer and `LogConsole`; criterion 5 attaches to `LogToolbar`, and
  the `aria-live="off"` rule still holds (the copy announcement is a separate,
  polite region).
- 27 owns audit filters and the export preview; criterion 2 is its acceptance 5
  with the filename/header detail it lacked.
- 34 owns secret reveal; env copy must not become a second way around the mask.
- 35 (wave 3) owns the incident record; this slice supplies only its export
  contract.
