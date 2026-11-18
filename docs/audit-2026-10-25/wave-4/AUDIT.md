# AUDIT — the element-level specification

Wave 4's consolidation. Wave 3 decided *what the console is*; this pass verified it
element by element and found what a proposal cannot see: the function that mangles
`100 MiB` into `1 MiB`, the dialog whose cancel button says “Keep account”, the
`AUTHZ_MODE` that ships `off`.

Read this together with `wave-3/REWORK.md` (language, page map, one owner per
fact), `wave-3/DELETE.md` (removals) and `wave-3/PLAN.md` (phases). This file
**amends** them: §2 corrects counts and claims, §3 is the severity register to fix
first, §4 is the element contracts every route must satisfy, §5 changes the build
order.

40 slices, 7 778 lines, ~600 enumerated controls, ~120 verified defects.

## 1. The census

Real counts from the tree, not estimates. These are the reviewable numbers a
rework must move.

| Thing | Count | Where |
|---|---|---|
| Page routes | 64 (51 under `/dashboard`) | 63 `page.tsx` + 1 `page.ts` |
| `route.info.ts` | 68 | 64 pages + 2 API + 2 layout-only |
| Rail links | 31 (23 rows + 8 nested) in 6 groups | `navigation.ts:133-398` |
| Legacy redirect rules | 29 (16 exact + 13 patterns) | `WithLegacyRedirects.ts:12-75` |
| Routes declaring search params | 12 | 12 × `search: z.object` |
| Route params declared but unread | 14 across 5 routes | `nodes`, project settings, service logs, deployments, operations |
| Routes with no inbound link | 9 | §2.1 |
| Routes with no outbound control | 13 | §2.1 |
| Links from outside into routes wave 3 deletes | 37 | 34 the `/admin/**` cluster |
| Tables | 45 render sites / 41 importers / 4 implementations | `Table` grep |
| Tables that can sort | 1 of 45 (`aria-sort`) | `containers-table.tsx:60` |
| `96dvw` modals | 4 (container, volume, network, image) | not 1 |
| Modal surfaces | 62 (57 Dialog, 3 AlertDialog, 1 command, 1 hand-rolled) | `Sheet` importers: **0** |
| Dialogs that are forms | 25 (42 %) | §4.4 |
| Dialogs keyed by URL | 0 | §4.4 |
| Destructive acts | 56 in 19 route families | 34 consequence / 10 none / 6 typed / 6 unbuilt |
| Confirm implementations | 6 | only 3 of 56 callers use `ConfirmDestructive` |
| Undo windows | 1 | 10 s role-change toast |
| Form controls | 283 across 128 `<form>` in 29 files | 167 Input, 69 Select, 33 Switch |
| Files using `FormField` | 2 | general 14, network 5 |
| `confirmNavigation` call sites | 0 | dirty state never blocks in-app nav |
| Mutation definitions / call sites | 153 / 127 in 67 files | 24 declare no invalidation, 0 optimistic |
| Toast call sites | ~260 in 84 files | 1 undo, 0 `toast.dismiss`, 0 ids |
| `EmptyState` sites with no action | 26 of 48 | §4.5 |
| Routes with a `fallback` | 22 of 51 | 29 render `null` |
| `PageSkeleton` importers | 15 | draws its own header under the real one |
| `placeholderData` / `data-pending` sites | 0 / 0 | refetch dims: unimplemented |
| Status enums → raw values | 32 → 80 | 28 mapped, **52 fall to `Unknown`** |
| Icons / glyphs | 748 / 147 | **632 unlabelled**, 8 sizes, 73 multi-size |
| User-facing strings | 2 543 (1 873 distinct) | 60 page titles, 30 title-case labels |
| Capabilities / system roles | 72 / 9 | 53 web gate expressions, 8 full-page denials |
| Credential surfaces | 24 | 5 URL-borne tokens, **1** stripped after read |
| Clipboard sites / export paths | 21 in 17 files / 15 | 4 copy components, 1 dead |
| Target route map (wave-3 §2.2) | **29 ship · 8 ship with the contract missing · 21 absent** | slice 01 |
| Page files still present behind the 11 deleted paths | **22**, and still linked | slice 01 |

## 2. Corrections to wave 3

Where this pass measured something wave 3 estimated, the measurement wins.

| Wave-3 claim | Actual | Consequence |
|---|---|---|
| 10 vendor `data-table` files | **23 files**, `exceljs` in 2 `package.json`, `url-state.ts` unused | delete order matters: Images must migrate first |
| 1 `96dvw` modal | **4** | four routes, not one |
| 3 confirm forks | **6 implementations** | `ConfirmDestructive` already has the three tiers; wire it, don't write one |
| `PageSkeleton` in 10 files | **15** | two and three stacked headers in the project/service shells |
| two relative-time implementations | **5** (2 live, 3 dead with passing tests) | and the live past-only one renders future expiries as `just now` |
| rules are writable but unedited | **no runtime reads `environments.rules` at all** | the Rules card is inert end to end; delete it or add the pipeline |
| project notification prefs are fake | the card says “not wired up yet” while `alert-rules.ts:88-97` **delivers** from it | the copy is the lie |
| `?tab=` advertised, view ignores it | confirmed; **both** legacy redirects land on Fleet | — |
| inbox filters moved to the URL | true, but `state` is **undeclared** in `route.info.ts` | typed snoozed links cannot be built |
| project settings `section` dead | confirmed **and** `/admin/**` is shadowed by a 12-page redirect | 37 external refs point at deleted routes |
| `cancelled` is neutral | `status.tsx:149` maps it to **danger** | contradicts the settled decision |
| container modal has 13 tabs | confirmed; the 12-tab graph is **statically imported by every row trigger** | the list pays for the modal |
| 2 pages read the invite token in an initializer | **4** | — |
| setup completes once | **twice**, once before verification | — |
| analytics compare has no producer | true, **and** `compare` and `groupBy` both die in `analytics.controller.ts:715-731` | one root cause, one fix |
| health table drops `lastCheck` | true, **and** `health_checks` has two readers and **zero writers** | `hasHealthProbe` is always false; `Source: probes` unreachable |
| `reports-panel` is dead | the **surface** is dead; its producer persists and pages | mount it or delete with its endpoints |
| wave 2 split the runner config out | `provider-view` rebuilds `builderConfig` from builder keys and **drops** ports, command, args, mounts, strategy, secrets; the repo degrades to `null` | a config save can strip the next deploy |
| retention is unenforced | it **is** enforced; the copy lies and `autoCleanup` unset prunes at 5 while the switch reads off | — |
| `AUTHZ_MODE` on | compose ships **`off`**; `evaluate()` returns `via:'off'` without deciding | only project-access, user-admin rank and 4 hand checks actually refuse |

## 3. Severity register

Fix in this order. P0 is data loss or exposure; P1 is a lie that changes a
decision; P2 is a violation of a rule the rework already set; P3 is polish.

### P0 — data loss and exposure

| # | Defect | Evidence | Fix |
|---|---|---|---|
| P0-1 | Removing a user **cascades to every project they own**; the dialog names only the account | `project/deployment.ts:70-72`, `users-view.tsx:794` | ownership preflight; block or transfer before confirm |
| P0-2 | Saving **Build & run** drops the runner contract (ports, command, args, mounts, strategy, secretRefs); the repo stores `null` | `provider-view.tsx:205-241`, `config-fields.ts:54-72`, `service.repository.ts:57-59` | merge against the fetched config, never rebuild from schema keys |
| P0-3 | Any config edit **turns retention off** (`?? false` written back) and the policy reads `false` as “keep 0” — images start deleting | `general-view.tsx:99-105`, `deployment-retention.policy.ts:30` | three-state field; omit when unchanged |
| P0-4 | `invite.list` returns **every pending token in plaintext**; “shown once” is false and there is no revoke | invite contracts + `PendingInvitationsCard` | hash at rest, return once, wire `invitationRevokeContract` (already implemented) |
| P0-5 | API keys resolve to a **full session** (`enableSessionForAPIKeys: true`), no scopes, fixed 90-day expiry | api-key config | scopes + expiry + real capability resolution |
| P0-6 | `AUTHZ_MODE=off` in compose; `evaluate()` never decides | `docker-compose.config.services.yml:69`, `decision.ts:66-73` | default to enforce; document the off switch as dev-only |
| P0-7 | Project delete counts services from a **100-row window**, so the dialog can omit “its 5 services” | `project-overview.ts:48` | server `_count` |
| P0-8 | Env export ignores the search and dumps masked secrets as `.env` | export path | export the visible set only; unmask never |
| P0-9 | `100 MiB` renders as **`1 MiB`** (and `250` → `25`) in 10 importers; test only feeds powers of two | `docker/_utils/format.ts:30` | correct the regex, add non-power-of-two cases |

### P1 — decisions made on false information

| # | Defect | Evidence |
|---|---|---|
| P1-1 | Enter in the create-service wizard can **deploy an unreviewed service** | `deployAfterCreate.current` on last step |
| P1-2 | Deploy has no confirm and no returned run id; target defaults silently | `service-actions.tsx` |
| P1-3 | `CreateService.flow` returns `true` so the wizard closes when nothing deployed | `CreateService.flow.ts:122-126` |
| P1-4 | A paused lane renders **on** while exposure says internet `no` | `network-copy.tsx:47-54` vs `ingress-edge.service.ts:328-334` |
| P1-5 | 13 strings send the operator to “Network → Ingress & edge”, a chooser that does not exist | 8 files |
| P1-6 | 52 of 80 status values render `Unknown`; `deployment.phase` is `z.string()` so a cancelled run keeps `building` | `status.tsx`, contracts |
| P1-7 | Analytics marker ticks are all `bg-status-idle`, and the lane is offset by the Y-axis: **a failed run looks like a success** | `MarkerAxis` |
| P1-8 | Alert kinds share 4 hrefs; none lands on an object; `/deployments` reads 1 of 5 declared params | `derive-attention-items.ts`, `route.info.ts:7-14` |
| P1-9 | Approvals never enter the notifiable set; `deployment.recovered` is subscribed, never emitted; `node.down` untoggleable; node silence never produced | `events.ts:38`, `attention.service.ts:97,123` |
| P1-10 | The last-owner guard is **dead** — `countOwners` scans collaborator rows for `role === 'owner'`, which never exist | `project.service.ts:231-236` |
| P1-11 | `transferOwnership` deletes the target's row too, so the new owner disappears | transfer handler |
| P1-12 | Future expiries go through a past-only formatter: `expires just now`, `Snoozed until just now` | `pending-invitations-card.tsx:166`, `inbox-item-row.tsx:77` |
| P1-13 | `capacityForecast` subtracts `largest` where one allocation per node exists; `reserved` counts enabled rows, `footprints` include disabled | `capacity.ts:62-75`, `nodes-view` |
| P1-14 | `environments.securitySettings` read from a column that exists only on `environment_templates`; no runtime reads `environments.rules` | `deployment.repository.ts:597` |
| P1-15 | `verdict.items` is computed and never rendered; the level prints a count over a different derivation | `platform-verdict.ts:332` |
| P1-16 | `health_checks` has 0 writers, so `Source: probes` / uptime is structurally unreachable | `analytics.repository.ts:283,313` |
| P1-17 | Project team shows **`Has access`** on every pending invite (`acceptedAt === null`) | `team.ts:6-40`, `MembersTable.tsx:167` |
| P1-18 | Denial alert renders **above** the header on audit and delivery; four routes replace their own header with an error deck | `audit-view.tsx:98-109`, `services-view.tsx:116`, `secrets-view.tsx:121`, `users-view.tsx:351`, `roles-view.tsx:113` |
| P1-19 | Tables render an error **only when empty**, so a failed refetch keeps stale rows silently | `DataTableShell.tsx:97` |
| P1-20 | Role gates disagree three ways: nav `role:read`, page `settings:manage`, admin layout `RequirePlatformRole` — and `/admin/**` is shadowed entirely | `use-settings-areas.ts`, `navigation.ts:311-385`, `admin/layout.tsx:43` |
| P1-21 | **43 capability-gated sites render blank for any custom role**; `GET /roles` already returns `permissions`, so the fix is a catalogue join, not a new API | `permissions.ts:18-21`, `builder.ts:390-403` |
| P1-22 | Deployments has **no gate at all** (0 of 8 sites); Rollback is ungated globally and gated only on the service page | grep |
| P1-23 | User administration is a role **name** set (`{superAdmin, admin}`), so no custom role can ever administer users; a `maintainer` is under-granted (web checks project-`admin` keys, the server grants at `admin`) | `hierarchy.ts:39-42`, `project-permissions.ts:42-43` |

### P2 — the rework's own rules, unmet

- 44 of 45 tables cannot sort; 40 have no `<caption>`; 36 no labelled scroll region — §4.2.
- 62 modals, 0 `Sheet` importers, 0 URL-keyed, 25 forms, only 2 typed confirms — §4.4.
- 0 `placeholderData`, 18 generic `h-96` reserves, `PageFrame` itself `role="status"` — §4.5.
- 632 of 748 icons unlabelled; 8 sizes; `Online` and `Active` share a glyph in adjacent columns — §4.6.
- `--border` 2.26 light / 1.26 dark against 3.0; `--accent` text 1.78 / 1.14; chart pair 1.05 / 1.02; the compliant `--control-border` (3.35 / 3.43) has 0 consumers while `border-input` (1.32 / 1.01) has 5 — §4.7.
- 10 of 36 phone destinations break, 13 degrade, **0 refuse** (`RequiresDesktop`: 0 matches); 263 `title=`-only strings — §4.8.
- ~700 tab stops on Deployments with no cursor; 0 route-focus effects; ring removed at `column-header.tsx:55` — §4.9.
- Shell mounts 4 list reads (300 rows) on every route; `/` blocks on 9 reads; 29 of 51 routes have no streaming boundary — §4.10.
- 26 empty states with no action; `/nodes` offers admin-only “Add a node” to everyone; `/docker` prints a five-zero StatStrip under an engine error — §4.5.
- 5 log viewers over 8 mounts; 3 level maps; 62 hex colours in 12 files; 0 terminal tokens — §4.11.

### P3 — polish and copy

- Audit log renders `did deployment-failed on 8c…`: no platform verbs in `sentence.ts`.
- DNS delete dialog's cancel button says **“Keep account”**.
- Landing page has five names; rail says `Dashboard` prerender and `Command center` after hydration.
- One card says `Run id` and `Copy deployment id` in adjacent lines.
- Admission has four names; `Activity` vs `Events` on one page.
- An invitation copy link is built from a token the list never returns.
- Container `Labels` tab shows entity fields, not Docker labels.
- Images rows have `onRowClick={() => undefined}`.
- The one correct confirm (`confirm-destructive.tsx:135`) has zero importers.

## 4. Element contracts

Every route must satisfy these. They are the part of wave 4 that is new: wave 3
described the surfaces, these describe the controls.

### 4.1 Route

- Declared params are read, or deleted from `route.info.ts`. 14 are declared and unread.
- Every route has an inbound link and an outbound control; a detail is a route, not a modal.
- One `h1`, one `<main>`, one breadcrumb chain that carries the query scope.
- 308s are one hop. Today `configuration/preview` is two.

### 4.2 Table

`DataTableShell` owns: caption, `scope="col"`, `aria-sort` on the sorted column,
focusable scrollport with a name, sticky header via `stickyHeader` (not `top-0`),
selection on `<tr>` with `aria-selected` only where selection is real, row height
40/32, ≤7 columns by priority, 1 paged read, `1–20 of 1 284` from `meta.total`.
Mobile: card family declared per table (A record / B metric / C event / E detail),
never a column-count heuristic. Today: 1 sortable table, 0 captions, 3 tables with
no way in, 3 with a duplicate row target.

### 4.3 Form

`FormField` owns label (`htmlFor`), hint, required marker in text, error with
`aria-invalid` + `aria-describedby`, and inline (not toast-only) validation.
`FormSaveBar` owns the single save contract per section, dirty count, and the leave
guard. Enter submits the form and nothing else — never a step advance that deploys.
Today: 0 `confirmNavigation` callers, 0 autosave, 6 dialogs with no `<form>`, the
wizard with 0 `htmlFor`, and 8 `*`-only required markers against 1 sr-only.

### 4.4 Dialog

Modals are for decisions. Forms go in a `FormSheet`; objects get a route.
`DecisionDialog` takes `level: none | consequence | typed`, focuses Cancel, blocks
every close path while pending, and states the object by name. Survivors: 11
decision shapes at 24 sites, 14 sheet shapes at 22 sites, 9 route conversions,
4 deletions. Today: 62 surfaces, 25 forms, 0 URL-keyed, 0 dirty guards, every
one dropping state on a stray Esc.

### 4.5 State

Four owners (frame, region, shell row, page state), one announcer, size parity.
`EmptyState` = one sentence + one scope clause + one action that can change the
outcome (or none, plus a docs link). `Loading` = frame first, `contentShape`
reserve, `placeholderData`, dim on refetch, 180 ms before any indicator.
`Error` = frame survives, one alert, retry preserves filters, denied offers
request-access. Today: 48 empties (26 inert), 18 `h-96` reserves, error-only-when-empty.

### 4.6 Icon

One set, two sizes (16/20; 12 inside `Badge`), `aria-hidden` unless it is the only
label, no colour-only meaning beyond the status dot, and a brand mark that is not
a status glyph. Today: 748 elements, 632 unlabelled, 8 sizes, `Rocket` at five.

### 4.7 Colour and type

Two themes with the same semantics; text 4.5:1, non-text 3:1, measured with the
repo's own `scripts/contrast.ts`. One lamp per surface. Every number `tabular-nums`
with a unit; `—` for missing; four chart kinds; dotted gap for `null`; zeroed Y.

### 4.8 Phone

Width decides layout, pointer decides target. Below 768 px each route either works,
degrades with a card projection, or **refuses with a reason** — the third state does
not exist today. 44 px coarse targets, no `title`-only affordance, sheets not
`90dvh` dialogs, logs as a reader.

### 4.9 Keyboard

One cursor per list (`j/k`, `/`, `↵`, `o`, `x`), route focus to `h1`, ring
everywhere, dialogs to Cancel, `?` filtered by page, `g` chords inert behind
dialogs.

### 4.10 Performance

Overview ≤2 blocking reads, list 1 + count, detail 2, form 1; **layout: 0 blocking
reads and ≤50 rows**; heavy imports route-local; prefetch only on key match.

### 4.11 Console

One `LogConsole`, four mounts, one `--console-*` token group, level as stripe +
word, search highlights, bounded ring buffer with a disclosed cap, copy/download
scoped to what is visible.

## 5. Build order — what wave 4 changes

Two constraints that the area-level plan could not see:

1. **`/projects/[p]/services` is the only mount** of `CreateServiceWizard`,
   `ServiceDependencyGraphPanel` and `useServicePreviews`. Deleting it without a
   destination removes create, delete, teardown facts and the graph. Destinations:
   create/delete → actions column on `/services` (which has none today); graph →
   project overview; previews → Deployments filter + run detail.
2. **Reverse links need routes first.** Container → image and image → container
   cannot be built while both are modals, and `/deployments/[id]` must exist before
   `deploymentDetailsHref` can be mounted. So the P0 truth fixes and the three route
   splits (`/deployments/[id]`, `/docker/containers/[id]`, `/docker/images/[id]`)
   precede any cross-linking work.

Additions to `wave-3/PLAN.md`:

- **P0 gains five items:** P0-1…P0-9 above (data loss, exposure, the formatter).
- **P1 gains** the status vocabulary table (31), the time helpers (24), the
  contrast token swap (37), and `contentShape` (26) — these are one-day fixes that
  otherwise get re-encoded by every page built after them.
- **P2 gains** the URL-param cleanup (14 declared/unread) and the dead-route
  sweep: `/admin/**` (12 shadowed pages), `/webhooks`, `/dev/components`,
  `/auth/error`, `/nodes` tabs.
- **P3 gains** the naming pass (30) as a sweep, not a per-page edit.

**The route work is bigger than it looks.** Of the target map, 29 routes ship,
8 ship with their contract missing, and 21 are absent — but **22 page files behind
the 11 deleted paths are still present and still linked**, and the `/admin/**`
cluster is the largest single block (12 pages, 34 external references, 0
reachable because a 308 shadows the whole tree). The sweep is therefore: delete
the 11 paths *and* their 22 files *and* the 37 external links in one change, or
the crawler keeps finding the same orphans.

## 6. Acceptance for the whole rework

Testable, in the order a reviewer would check them.

1. Crawler: 0 orphans, 0 dead ends, 0 multi-hop redirects, 0 declared-unread params, 0 links to deleted routes.
2. Element census: 1 table implementation, 0 form-in-modal, 0 unkeyed dialog, 0 unlabelled form control, 0 unlabelled icon beside a word, 1 sortable convention, 1 confirm primitive used by all 56 destructive acts.
3. Truth: every number has a source and a unit; `—` for missing; no count derived from a 100-row window; no status value renders `Unknown`; no past/future formatter mismatch.
4. States: every route has all five states, every empty has an action or a docs link, every error keeps the frame, every retry preserves filters, no layout shift over one row.
5. Access: every gate resolves against the real capability set, nav and page agree, no full-page denial reachable from a visible link, no cascade without a named consequence.
6. Phone: every route classified works/degrades/refuses, 0 breakage, 44 px targets, no hover-only information.
7. Performance: shell 0 blocking reads and ≤50 rows; overview ≤2; 1 000 rows interactive; 10k deployments paged.
8. Keyboard: every listed action reachable, cursor in every list, focus lands on `h1` after navigation, no trap outside dialogs.
9. Contrast: every text pair ≥4.5, every non-text of meaning ≥3, both themes, measured not asserted.
10. Copy: one term per concept, 0 title-case labels, 0 raw ids in prose, 0 `just now` on a future date, 0 console log lines in the UI language.
