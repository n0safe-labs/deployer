# 05 — Network & DNS: register, zone writer, every field

Slice 05, wave 4. Element lens on `/network`, `/network/dns`, the Cloudflare
account route that writes zones, the record editor, the provider cards, and the
project domains section the rest of the product keeps pointing at.

## 1. Scope & method

Read every file in the slice, then counted.

| Area | Routes | Files | Lines | Enumerated |
|---|---|---|---|---|
| `/network` | 1 | 8 | 587 | 3 lane rows, 5 exposure rows, 3 mesh facts, 1 DNS count, ≤3 join paths |
| `/network/dns` | 1 | 4 | 165 | 1 card, 1 table (4 columns), 2 link-outs |
| DNS writer (`admin/providers/dns/**`) + chrome (`_components`, `_lib`) | 5 | 40 | 3,616 | 3 provider rows, 2 tabs, 1 zone select, 6 record columns, 5 dialog fields, 3 status dialects, 1 remove dialog, 5 CTAs |
| Project domains | 0 | 6 | 988 | 0 renderers (5 orphan sources, 2 tests, 3 orphan hooks) |
| Service `configuration/network` zone card | 1 | 2 | 361 | 1 table, 1 provision dialog, 4 fields |

Measured counts: **0 `<Button>` on either network page** (the tree's only one is
in `copy-button.tsx`, imported by nodes); **2 links** total; **11 payload fields
with zero readers** (`entryPort`, `consoleVisibility`, `consoleUrls`,
`mesh.doors`, `mesh.cidr`, `mesh.listenPort`, `mesh.lastGossipAt`,
`mesh.lastError`, `edge.providers`, `edge.active.serving`,
`edge.status.provisioned`); **13 UI strings** in 8 files naming a page called
"Network → Ingress & edge" that renders no ingress or edge control.

Settled by wave 3, not reopened: register shape (15 §1), four-fact exposure
ledger (15 §3 #1), one DNS owner at `/network/dns` (16 §2), four record writers
and no fifth (16 §6 #1). This slice records what those decisions look like
control by control in the tree as it stands.

## 2. Current state, element by element

### 2.1 `/network` — lane register

| Element | Contract | Writable | Feedback | Verdict |
|---|---|---|---|---|
| Lane row ×3 (`network-view.tsx:78-127`) | `lanes.local/private/public` | no | none | rewrite with state word |
| Lane state cell | `enabledLaneKeys` (`network-copy.tsx:47-54`) | — | — | **delete**; wrong for paused |
| Hostname cell + "off" badge (`:98-104`) | `domains[lane]` | no | none | rewrite: 2 states → 4 |
| Edge provider + health (`:105-119`) | `edge.active.provider.label`, `status.health` | no | poll 15 s | keep; add `detail` |
| Lane controls: serve/pause/resume/teardown; `[Check]` | `updateIngress`, `teardownPublicEdge`, `reachabilityCheck` | **absent** (all hooks 0 callers) | — | **build** (15 §4 #1, #3) |
| Exposure card (`exposure-card.tsx:49-70`) | 5 booleans (`contracts.ts:151-157`) | no | none | rewrite as 3 lines + preview |
| Exposure Yes/No cell (`:24-28`) | same | — | — | **delete**; tri-state impossible |
| Mesh card (`network-view.tsx:134-175`) + DNS card (`:176-195`) | `mesh.*`, `dns[]` | no | none | delete → one line each |
| Join paths ≤3 (`join-paths-card.tsx:41-77`) | `entryPoints.points` | no | none | move to node join |

### 2.2 `/network/dns` — records, read-only

| Element | Contract | Writable | Feedback | Verdict |
|---|---|---|---|---|
| Page card (`dns-view.tsx:38-77`) | `dns[]` | no | poll 15 s | keep |
| Lane-records table (`dns-records-table.tsx:33-76`) | `lane,name,type,contents,status,detail` | no | none | keep; 4→6 columns |
| Status cell (`:18-28`) | `synced\|manual\|error` | — | — | keep; add `unchecked` |
| "Converged every 10 minutes" (`dns-view.tsx:42-44`) | no timestamp in payload | — | — | **lies** |
| "DNS providers" link (`:45-48`) | — | — | leaves `/network` | re-target to `?tab=providers` |
| Zone table · record rows · provider cards | — | — | — | **do not exist here** |

### 2.3 DNS writer — Cloudflare account route

| Element | Contract | Writable | Feedback | Verdict |
|---|---|---|---|---|
| Two tabs (`cloudflare-account-view.tsx:102`) | local state | — | view lost on reload | rewrite to `?tab=` |
| `?zone,type,q,page` (`records-tab.tsx:86-91`) | URL via `useSafe…Zod` | yes | URL | keep; declare in `route.info` |
| Zone select (`:149-175`) | `cloudflareListZones` | no write | refetch | keep |
| `New record` (`:225-234`) | — | yes | disabled, **no reason** | add reason |
| Record table 6 columns (`:305-395`) | `name,type,content,ttl,proxied` | via dialog | toast | keep (`ttl===1 → Auto`) |
| Edit / Delete rows (`:359-391`), pager (`:398-431`) | `update`/`delete`/`page` | yes | toast + inline | keep |
| Zone detail route · per-record verification | — | — | — | **do not exist** |

### 2.4 Record editor — every field

| Field | Contract | Writable | Feedback | Verdict |
|---|---|---|---|---|
| type (`record-dialog.tsx:152-176`) | 4 of 20 types | create only | disabled + note when editing | keep |
| name (`:178-203`) | `string` | yes | `role="alert"` after submit | keep |
| content (`:204-224`) | `string` | yes | `role="alert"` after submit | keep |
| ttl (`:226-247`) | `int ≥1`, empty = 1 | yes | `role="alert"` after submit | keep |
| proxied (`:248-259`) | `boolean` | yes | switch | keep; hidden for TXT |
| save (`:274-280`) | — | — | disabled on pending only | keep |
| zone the write lands in | `params.zoneId` | implicit | none | **wrong zone** (D-05) |

### 2.5 Provider cards & token state

| Element | Contract | Writable | Feedback | Verdict |
|---|---|---|---|---|
| Provider rows ×3 (`integration-list.tsx:160-222`), Verify all (`:246-269`) | derived status; `checkState` | yes | toast on failure only | keep |
| Status badge (`status-line.tsx:11-19`) | `connected\|configured\|error\|inactive` | — | `title` only | keep |
| Account card (`cloudflare-account-card.tsx`) | `state.status/accountId/checkedAt` | via dialogs | per-card `role="status"` | keep |
| Checked-at (`:87-94`) | `checkedAt` | — | time, no date | rewrite |
| Add / Settings dialogs | `create` / `update` | yes | inline `role="alert"` | keep; scopes hardcoded (`add:58`) |
| **Replace token** | `replaceToken` | **absent** (0 callers) | — | **build** (16 §4 #2) |
| Remove (`remove-account-dialog.tsx`) | `delete` | yes | blocked reason | keep; wrong noun (D-09) |
| OAuth connect button | — | — | — | **0 in DNS** (token paste only) |

### 2.6 Project domains section

| Element | Contract | Writable | Feedback | Verdict |
|---|---|---|---|---|
| `/projects/[id]/domains` · section nav | 6 items, no Domains (`project-section-nav.tsx:45-50`) | — | — | **does not exist** |
| `ProjectDomainRow`, `AddDomainDialog`, `DomainDialogs`, 3 hooks | `verify, check, primary, remove` | dead | mount probe (`:55-57`) | delete (16 §3 #1) |
| Strings pointing at the dead page | 4 (`DomainPicker.tsx:77,122`; `AddDomainEntryForm.tsx:142`; `network-view.tsx:400`) | — | dead end | **fix** |
| Project DNS default (`useProjectNetwork`) | exists | 0 callers | — | build (16 §2) |

## 3. Target specification

**`/network` — register (1200, `detail`).** Header: eyebrow, h1 `Lanes`, one
evidence sentence, one `[Check all]`. Three lane rows, least-exposed first,
44 px closed: name · state word (`on`/`paused`/`off`/`unknown`) with dot ·
wildcard hostname in mono + copy · inline actions: local none; private switch +
domain + LAN-bind; public `Serve`/`Pause`/`Resume` + `⋯` (change, teardown).
Expanded public row adds provider, connector `connections`, cert issuer/expiry,
last check. Then Exposure ledger (three lines + one preview sentence), Served
routes (host, visibility, verified), Port map (`entryPort` + `mesh.doors`,
conflicts flagged); mesh and DNS collapse to one line each with a link.

**`/network/dns?tab=zones|providers` (1536, `list`).** Header carries the count
line (`14 records · 2 managed by the reconciler · converged 4 min ago`); the tab
is a route param. `zones`: 240 px zone roster + record table, 6 columns (name,
type, content, ttl, proxy, state), row expansion edits in place, delete confirms
`type name`. `providers`: account cards (name, live state, scopes, checked-at
with date, Verify, Replace token, Settings, usage, Remove). Lane records stay a
read-only section with `synced|manual|unchecked` and the exact record in the row.

**Zone detail** `/network/dns/[providerId]?zone=&type=&q=&page=` — filter bar,
table, in-row editor, pager; every value in the URL and restored by Back.

**Project domains** `/projects/[id]/domains` + `/[domainId]`. Table: domain,
state (`unchecked|pending|verified|failed`), method, TXT with copy, last attempt,
next retry, actions. Detail: ownership record, routing, bindings, TLS, danger.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| D-01 | **Paused lane renders as on.** `enabledLaneKeys` tests `lanes.public !== null`; the API keeps `domains.public` while paused. | `network-copy.tsx:47-54`; `network-view.tsx:97-99`; `ingress-edge.service.ts:328-334` | The row shows `*.example.com` with no state word while exposure says internet **No** — two facts, one screen, opposite answers. `publicLaneServing`/`enabledLanes` exist and are unimported (`lanes.schema.ts:159-171`). |
| D-02 | **No lane control exists.** `useUpdateIngress`, `pausePublicLane`, `resumePublicLane`, `useTeardownPublicEdge` have 0 call sites. | `reachability/hooks.ts:95-124`; `network-view.tsx` (0 buttons) | A lane cannot be served, paused or torn down from the console; 13 strings send the operator to a page with no such control. |
| D-03 | **13 strings name a page by a name it does not use.** Title `Network`, nav `Reachability`, target `Ingress & edge`. | `integration-list.tsx:199`; `cloudflare/page.tsx:180`; `tunnels-tab.tsx:92`; `configure-dialog:118`; `NodeNetworkConfig.tsx`; `StepNetwork.tsx` | The operator arrives looking for a chooser, on a page whose header contradicts the instruction. |
| D-04 | **Tri-state missing; unknown renders off.** Exposure is 5 booleans; `edge.active.serving` has 0 readers. | `contracts.ts:151-157`; §1 count | `health: 'unknown'` prints `internet · No`, a failed check presented as a fact; `private.enabled` with `mesh.doors[].state === 'absent'` prints `off machine · Yes` with no listener running. |
| D-05 | **Record editor writes to a different zone than it names.** `DnsRecordsCard` gets the override `values.zoneId/zoneName`; `records` come from the saved resolved zone; the provision payload carries no zone. | `network-view.tsx:639-644`; `DnsRecordsCard.tsx:63-66`; `ProvisionRecordDialog.tsx:70-76` | Pick zone B (unsaved): card says "Live records in zone B", dialog says "Create a record in zone B", record lands in zone A. Inherited services show "No zone resolved yet" beside a populated table. |
| D-06 | **Token can never be rotated.** `useReplaceDNSProviderToken` written, documented, unused; neither dialog has a token field. | `dns-providers/hooks.ts:57-64`; `cloudflare-configure-dialog.tsx:97-136` | A rejected token leaves the account `Needs attention` forever unless the account is deleted — which the edge blocks. |
| D-07 | **Tabs `defaultValue` loses the view.** `defaultValue="records"`, no URL; every `route.info.ts` in the slice declares `params: z.object({})`. | `cloudflare-account-view.tsx:102` | `?tab=tunnels` shared or a reload on Tunnels lands on DNS records; no search param is in the route contract at all. |
| D-08 | **Copy is four behaviours.** Silent `.catch`; no `.catch` (unhandled rejection); toast; `stopPropagation`; two change the aria label, two do not. | `network/copy-button.tsx:25-37`; `docker-copy-button.tsx:29-41`; `projects/…/CopyButton.tsx:27-34`; `copy-id-button.tsx:22-30` | Denied clipboard silently succeeds on one surface, throws on another, announces on a third. Neither network page has a copy affordance — the two pages made of hostnames and record values. |
| D-09 | **One confirm dialog serves accounts, tunnels and records; its cancel says "Keep account".** | `remove-account-dialog.tsx:89,97`; `records-tab.tsx:446-458`; `tunnels-tab.tsx:257-282` | Deleting a DNS record asks you to `Keep account`. |
| D-10 | **Edge block is inferred from `kind === 'tunnel'` only.** | `provider-status.ts:171-179` | An edge with no tunnel resource (direct/inbound) does not block account removal; the deletion is accepted and the edge then fails with no explanation. |
| D-11 | **Roll-up status is order-dependent.** `SEVERITY.unknown === SEVERITY.configured` and `reduce` keeps the first on a tie. | `provider-status.ts:91-98,112-114` | Two accounts, one `unknown` one `configured`: the badge flips with list order, not with state. |
| D-12 | **"Every 10 minutes", "as last converged" — no timestamp in the payload.** | `dns-view.tsx:42-44`; `contracts.ts:172-181`; `dns/layout.tsx:7-10` | A snapshot from a dead reconciler is indistinguishable from a fresh one; `synced` persists. |
| D-13 | **No check action; the only probe is dead and SSRF-shaped.** `reachabilityCheck` takes a client URL and returns `reachable: boolean` (no unknown); 0 callers. The single live call sits in a component with 0 importers. | `hooks.ts:20-22`; `contracts.ts:16-22,36-38`; `ProjectDomainRow.tsx:55-57` | Nothing can answer "is this lane reachable?"; the probe that exists nobody calls. |
| D-14 | **Checked-at has no date.** `toLocaleTimeString()` in the body, full string only in `title`. | `cloudflare-account-card.tsx:87-94` | "Checked 3:41:07 PM" — today's or last Tuesday's, unreadable. |
| D-15 | **`New record` disabled with no reason.** No `title`, no `aria-describedby`. | `records-tab.tsx:225-234` | The primary action is greyed out; the reason lives in a paragraph below the table. |
| D-16 | **`edge.status.detail/facts/provisioned` have 0 readers.** | `network-view.tsx:105-119`; §1 count | "Down" with no cause, though the provider reports it. |
| D-17 | **Skeleton does not match the page.** Vitals strip + 2 cards for a register. | `ingress-query-state.tsx:12-27` | Layout jumps on every cold load, on the one page with a server prefetch. |

## 5. New features & actions

Only elements wave 3 did not name.

1. **Portal address block** — `consoleUrls.*` has 0 readers. "This console at",
   one copy per lane, on the row it belongs to. `/network`, expanded row. No new
   data. Effort S.
2. **Door state per lane** — `mesh.doors[]` (`lane, container, bindAddress, port,
   state, detail`) has 0 readers. A lane is not "on" when its door is `absent`;
   read `on (door absent)`. Data exists. Effort S. Prerequisite for D-04.
3. **Record drift + heartbeat** — planned lane record (`planLaneDnsRecords`) vs
   `checkRecord`'s actual in two mono lines, plus one `convergedAt` rendered
   relative with the absolute in `title`. Kills D-12 without a new page;
   `cloudflareCheckRecord` exists with 0 callers. Effort S.
5. **Zone record usage guard** — before delete, name what resolves through it
   (`listRecords?name=` + matching project domains and service bindings). Delete
   confirm. Effort M.
6. **Provider impact before removal** — `usage { edge, projects, services,
   tunnels }` (16 §4 #7) as the blocked-reason body, replacing D-10's
   resource-kind inference. Effort M.

## 6. Acceptance criteria

1. A paused public lane renders `paused`, hostname muted, exposure
   `internet · no (paused)`, offering `Resume` and `Tear down`; `grep -rn
   "lanes.public !== null" apps/web/src` returns nothing outside `lanes.schema.ts`.
2. Every lane state has a control that leaves it; `/network` has ≥1 mutating
   control, 0 strings naming a page that does not exist, and every field in the
   "11 zero readers" list renders or leaves the payload.
3. `serving === false` and `health === 'unknown'` both render a non-Yes value; no
   row says `No` for a check that failed. `?tab=tunnels` reloads on Tunnels;
   `?zone=&type=&q=&page=` survive Back and a copied URL, every key declared in
   `route.info.ts`.
4. A record created with the zone select changed but unsaved either names the
   saved zone and says so, or is blocked until Save.
5. A rejected token has a `Replace token` path that keeps the working token on
   failure; no path requires deleting the account.
6. One copy component serves every surface in this slice, and denied clipboard
   permission produces one visible, announced message.

## Cross-slice

- 15 §4 items 1–8 are the register's hands; this slice adds doors, console URLs,
  drift and heartbeat to that list. The four dead-end strings (D-05 / project
  domains) move to 21's project routes; 04 absorbs the join paths.
- 24 loses the service zone editor (361 lines), keeping bindings only, so D-05
  disappears with it. 34/35 own the copy primitive and the export list.
