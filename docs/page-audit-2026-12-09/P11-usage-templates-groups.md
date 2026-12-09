# P11 — Usage, metering, on-call, templates, groups, import, shared

Read-only audit of nine dashboard routes and their full wiring. Baseline: `rewrite-v3`
at `6f3cab88b` (`git show HEAD:<path>` used for every line citation; the working tree was
clean apart from this docs directory when the audit started). Other managers were
implementing feature bundles concurrently; findings describe HEAD, not any later edit.

**Chain checked for every page:** route → `apps/dashboard/src/domains/*` hook/store →
`packages/contracts/bff/modules/*` → `apps/api/tier/bff/src/modules/*` → tier service
(`apps/api/tier/{project,runtime,identity}`) → schema/DB. Mocks, client-only state,
hardcoded values, dead controls and fake success are findings.

## Verdict summary

| Route | Verdict | Priority | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/settings/usage` | **ENHANCE** | P1 | `apps/dashboard/src/app/(app)/settings/usage/page.tsx:472`; `apps/api/tier/identity/src/modules/analytics/services/analytics.service.ts:1095-1107,1418,1475`; `apps/dashboard/src/lib/nav.ts:545-546` | Rename to “Usage & reports” (no cost data exists), make report contents match their labels or relabel them, add server paging and a real write-permission gate. |
| `/settings/metering` | **ENHANCE** | P1 | `apps/dashboard/src/app/(app)/settings/metering/page.tsx:210-251`; `apps/api/tier/runtime/src/modules/metering/quota.policy.ts:95-129`; `apps/api/tier/bff/src/modules/metering/services/metering.service.ts:153,344-345` | Show effective caps (min of explicit/default/plan), validate and normalize quota input, render `notChecked`/`denied`, page projects beyond 100. |
| `/settings/on-call` | **ENHANCE** | P1 | `apps/api/tier/bff/src/modules/on-call/services/on-call.service.ts:272-297`; `apps/dashboard/src/app/(app)/settings/on-call/page.tsx:356`; `apps/dashboard/src/app/(app)/settings/layout.tsx:11-28` | Add a nav/settings entry, poll or show `generatedAt`, filter banned users, correct destruct/override copy, gate write controls by role. |
| `/templates` | **ENHANCE** | P2 | `apps/dashboard/src/domains/templates/hooks.ts:30-41`; `apps/dashboard/src/app/(app)/templates/page.tsx:110-129` | Paginate/server-search instead of a silent 250-row fetch; make the empty state offer a real next step. |
| `/templates/[templateId]` | **ENHANCE**; upgrade sub-flow **REBUILD** | **P0** | `apps/api/tier/project/src/modules/template/repositories/template.repository.ts:954-979`; `apps/dashboard/src/domains/templates/model.ts:521-529`; `.../templates/[templateId]/page.tsx:554-560`; `.../upgrade-dialog.tsx:73-74` | Split “installation provenance” from “config applied to the service”; add an apply-to-service rollout; do not render **Current** while the service runs old config. |
| `/groups` | **ENHANCE** | **P0** | `packages/contracts/project/modules/group/index.ts:179-194`; `apps/api/tier/project/src/modules/group/repositories/group.repository.ts:1294-1317`; `apps/dashboard/src/domains/tree/store.ts:280-313,389` | Add ETag/version (or per-action routes) to the full-tree save; fix empty-tree skeleton; navigate after rename. |
| `/groups/[...path]` | **ENHANCE** | P1 | `apps/dashboard/src/domains/tree/components/group-view.tsx:518-548`; `.../components/access/access-panel.tsx:67`; `.../components/path-crumbs.tsx:31-34`; `apps/dashboard/src/app/(app)/groups/[...path]/page.tsx:57-76` | Gate controls on effective group role, fix draft links/removal, return a real 404/denied distinction. |
| `/import` | **MERGE → NewProjectSheet; REMOVE standalone route** | P2 | `apps/dashboard/src/app/(app)/import/page.tsx:106,313-320`; `packages/deployer-config/src/imports/render.ts:68-69`; no inbound link in `lib/nav.ts` or command menu | Move the converter into “New project → From compose/Coolify/Dokploy”, label its create-only plan, and print the `deployer apply -f deployer.yaml` handoff. |
| `/shared` | **ENHANCE** | P2 | `apps/dashboard/src/app/(app)/shared/page.tsx:208-209`; `apps/dashboard/src/domains/tree/shared-ports.ts:7-14,94-114`; `apps/dashboard/src/lib/nav.ts:80-85` | Rename to “Shared ports”, show rows per service (or group ports by service), label consumers as bindings, add a stale-error banner and a link from group Network. |

## Page details

### `/settings/usage` — ENHANCE (P1)

**Reality**

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| Totals, CPU/memory/egress series | runtime metering rollups + identity deployment series | REAL / DERIVED | `apps/api/tier/bff/src/modules/usage/services/usage.service.ts:303-305`; `apps/api/tier/runtime/src/modules/metering/services/metering-read.service.ts:25-31` |
| By group | identity deployment breakdown joined to runtime buckets **by project name** | DERIVED, fragile | `usage.service.ts:353,368` |
| Reports | `analytics_reports` rows, JSONB content | REAL | `analytics.repository.ts:412,489` |
| Schedules | `analytics_report_configs` + delivery ledger | REAL | `usage.service.ts:295`; `report-scheduler.service.ts:311` |
| Generate | synchronous build, row inserted `completed` | REAL | `analytics.service.ts:1466-1475` |
| Download | stored content rendered to CSV/PDF/JSON | REAL | `analytics.controller.ts:604-621` |
| Sort/search/page | client-side over a single `limit: 100` response | LOCAL-ONLY | `apps/api/tier/bff/src/modules/usage/services/usage.service.ts:288-296`; `usage/page.tsx:446-447,704` |

**Truthfulness**

- **There is no billing data.** No price, invoice, currency or tax code exists; the architecture doc says so explicitly (`docs/architecture/41-metering-and-quotas.md:152`). The page header already says “Usage and reports” (`usage/page.tsx:472`) but the rail says “Usage and billing” (`nav.ts:545-546`). Everything shown is capacity: CPU-hours, GiB-hours, bytes, deployments.
- **The export is not this screen.** “Resource usage” in a generated report is identity’s single live host snapshot copied into every bucket (`analytics.service.ts:1084-1100`: “The same sample for all three”), while the screen plots runtime metering. “Deployments” claims every deployment (`labels.ts:23`) but stores daily aggregates (`analytics.service.ts:1418`). “Access audit” is empty: “no audit log is written” (`analytics.service.ts:1107`), flagged `unavailable` at `:1129`.
- **Generate is synchronous but the UI says otherwise.** The row is stored `completed` before the call returns (`analytics.service.ts:1475`), yet the toast says “Report is being generated” (`apps/dashboard/src/domains/usage/hooks.ts:28`). A build failure stores a `failed` row and still resolves; the toast still says generated.
- **7-day charts are hourly, titled “per day”** (`metering-read.service.ts:28`; `usage/page.tsx:520,537,555,573`). Egress prints raw rounded bytes (`:567`) and CPU/GiB·h round to integers (`:549`), so sub-1 values display `0`.
- **Silent truncation:** reports, schedules and projects are each read with `limit: 100`; metering buckets are filtered to that project page (`usage.service.ts:288-296,328-340`). With >100 projects, totals are incomplete while the screen presents them as complete.
- **Paused schedule resume loses cadence:** resuming omits cadence and the BFF defaults to `monthly` (`usage.service.ts:526-528`), so a weekly schedule silently becomes monthly.
- **Write gate:** generation/deletion uses `requirePlatformRole(analyticsRoles())` (`analytics.controller.ts:434-444,556-560`). `roleNamesWithPermission('analytics:read')` reads the role catalogue; `platform-read` grants `analytics:read` and `viewer` carries `platform-read` (`packages/auth/src/authz/definition.ts:369-385,492-498`). That appears to admit a read-only viewer to report generation/deletion, yet the e2e asserts a viewer is refused (`authenticated-routes.e2e-spec.ts:302-313,346`). Treat as an unverified contradiction (see Unverified); either the snapshot differs from the code table or one of the two is wrong.

**Flows**

- Range defaults to `30d`, is stored in the URL via `useUrlState` and is deep-linkable (`usage/page.tsx:86,412`). The server uses rolling `now-Nd`, UTC-floored (`metering-read.service.ts:30`), with no timezone label; 30 days can span 31 calendar dates.
- The generate sheet snapshots `defaultRange` on mount (`usage/page.tsx:147`), so changing the page range afterwards does not change the report; `pdf` is mapped to `csv` in dead code (`:168`).
- Report delete has a confirmation (`:953`); empty and no-match states are distinct (`:805`); search does not reset the offset (`:704`).
- Download reads the stored report (`hooks.ts:54-61`), not a re-query — good; the caveat is that the stored content is not the screen.

**State / UX**

- `SourceGate` orders skeleton → error+retry → denied → content correctly (`settings/_components/source-gate.tsx:31-49`), and report/schedule reads are never shown as empty on failure.
- Runtime metering failure is swallowed to `null` and not listed in `notChecked` (`usage.service.ts:303-305`), so a failed source degrades to “Not reported” with no retry.
- `keepPreviousData` plus `pending: query.isPending` (`usage/hooks.ts:21`; `page.tsx:452`) leaves stale rows/charts on a range switch with no “updating” indicator.
- Charts have an aria label/description and a text summary (`components/charts/metric-chart.tsx`); tables are captioned, numbers right-aligned, mobile columns trimmed. Download is disabled when content is incomplete without an exposed reason (`page.tsx:761`).

**Issues:** P1 export content ≠ screen (two of three report kinds misleading/empty); P1 viewer write-gate contradiction; P2 7d labelling/formatting; P2 100-row caps presented as complete; P2 resume cadence; P3 “billing” naming.

### `/settings/metering` — ENHANCE (P1)

**Reality**

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| Totals/series/groups | runtime rollups, derived totals | REAL / DERIVED | `apps/api/tier/bff/src/modules/metering/services/metering.service.ts:196`; `apps/api/tier/runtime/src/modules/metering/repositories/metering.repository.ts:167` |
| Quotas/entitlements | project list + plan + settings JSONB | REAL / DERIVED | `metering.service.ts:260-318` |
| Quota save | `setPlan` then `updateResourceConfig` | REAL, non-atomic | `metering.service.ts:357-383` |
| Enforcement | service create, deploy, scale, storage | REAL | `apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts:2780-2814`; `apps/api/tier/runtime/src/modules/deployment/services/deployment-scale.service.ts:123-130`; `apps/api/tier/project/src/modules/service/services/service.service.ts:977` |
| Reclaimed bytes | `app_config` GC ledger | REAL, cumulative | `metering.service.ts:205-206` |
| `notChecked`/`denied` | computed by the BFF, **never read by the page** | DEAD IN UI | `metering.service.ts:344-345`; no reference in `page.tsx` |

**Truthfulness**

- The page promises “A missing measurement is shown as ‘Not reported’, never as zero” (`page.tsx:289`). A failed project read becomes `quotas = []` → “No projects / Create a project” (`metering.service.ts:344-345`; `page.tsx:100,389`); a failed runtime read becomes “Not reported … no samples for this window yet” (`page.tsx:368`). Both are failed reads rendered as absence, with no retry.
- **Displayed caps are not effective caps.** CPU is `min(maxCpuLimit, defaultCpuLimit)` and storage/services are `min(setting, plan entitlement)` (`quota.policy.ts:95-129`). The table prints bare `row.maxCpuLimit` / `row.maxStorageBytes` (`page.tsx:218-251`), so “CPU cap 4” may really be 0.5 cores and “Storage cap 20 GiB” may really be 10 GiB.
- **Quota validation is unsafe.** CPU/memory accept any non-empty string (`page.tsx:438-439`); unparseable values become `null` in `quota.policy.ts:110-117`, i.e. no cap. `maxStorageBytes: 0` is accepted by the form but rejected by `parsePositiveInteger` (`:126-128`), so it renders as a cap and is ignored. Invalid/fractional replicas become `null` (unlimited) via `optionalInteger` (`page.tsx:86-91`); invalid services silently return with no error (`:417-428`).
- **100-project cap:** `limit: 100` (`metering.service.ts:153`); `projectsByOwner` and `quotas` are computed only from that page (`:217-223,296`), so usage and quota rows silently undercount.
- **Replica counts undercount multi-node services:** rollups key excludes `nodeId` and take `Math.max` (`apps/api/tier/runtime/src/modules/metering/metering.rollup.ts:33-40,96-98`) while the collector counts local containers (`apps/api/tier/runtime/src/modules/metering/services/metering-collector.service.ts:497`). Totals use the latest bucket per service in the window (`metering-read.service.ts:109-115`), so a service stopped days ago can still appear running.
- `reclaimedBytes` is cumulative but labelled “Registry reclaimed” without “all time” (`page.tsx` cards; `metering.service.ts:205`).

**Flow / state**

- Range is local `useState('30d')` (`page.tsx:93`), not URL state: no deep link, resets on navigation. `keepPreviousData` (`metering/hooks.ts:20`) plus no `isPending` check shows stale data on range switch.
- Quota form prefills raw values (`page.tsx:68-78`); blank means “no extra limit”, not unlimited — legacy defaults and plan still cap. Save always sends `planId` (`:437`), so `setPlan` runs even when unchanged, sequentially before `updateResourceConfig` (`metering.service.ts:357-383`). Lowering caps has no confirmation or impact summary; it affects future deploys/scales only.
- No optimistic update; invalidation refetches the whole query (`metering/hooks.ts:36`). Failure leaves the draft open but only toasts.
- Loading is text “Reading metering…” (`page.tsx:321-324`), not skeletons. A 403 renders as a generic `ReadError` (“check the API is reachable”, `:305-314`), not “ask an administrator”. 404 becomes `Missing` (“no metering to read”).
- No sort/search/pagination on either table; all groups/quotas render. The contract carries `resolution` and three series, but the page draws no chart.

**Issues:** P1 failed legs as empty/no retry; P1 invalid quota strings silently disable/misdisplay caps; P1 raw caps presented as effective; P1 100-project undercount; P2 replica max-not-sum/stale running; P2 non-atomic save and no confirmation; P3 403 copy, loading text, unlabeled cumulative bytes.

**IA:** Usage and Metering read the same runtime rollups but are not subsets: Usage adds reports/schedules/project grouping; Metering adds service-level rows, reclaimed bytes, entitlements and the quota editor. Duplication is consumption totals. Recommendation: keep `/settings/usage` as the single “Usage & reports” entry; retitle `/settings/metering` to **“Quotas”**, platform-admin-only, or merge its service table into Usage as a detail tab. Do not remove it without moving service-level samples, reclaimed bytes, entitlement-vs-usage and plan editing.

### `/settings/on-call` — ENHANCE (P1)

**Reality**

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| On call now | schedules/members/overrides resolved at request time, no stored flag | REAL | `apps/api/tier/bff/src/modules/on-call/services/on-call.service.ts:223,272-297`; `apps/api/shared/src/core/modules/notifications/on-call/on-call.ts:341-380` |
| Schedules/rotations | CRUD → `on_call_schedules` + members | REAL, weekly rotation | `packages/contracts/bff/modules/on-call.ts:202-301`; `apps/api/shared/src/core/modules/notifications/on-call/on-call.repository.ts:432-504`; schema `packages/nest/schema/src/global/platform/notifications.ts:257-302` |
| Overrides | create/delete → `on_call_overrides`; latest-start active override wins | REAL | `on-call.service.ts:506-553`; `on-call.ts:276-332`; schema `:305-327` |
| Policies/steps | CRUD → `notification_escalation_policies/steps`, one default partial unique | REAL | contract `:233-245`; schema `:331-391` |
| Worker/pages | `NotificationEscalation` reconcile every 30s in identity; dispatcher + push adapter | REAL code path; runtime unverified | `apps/api/shared/src/core/modules/notifications/on-call/escalation.service.ts:36,109-227,497-609`; `apps/api/shared/src/core/modules/notifications/notifications.module.ts:143-162`; identity `apps/api/tier/identity/src/app.module.ts:27,97` |
| Attempt history | `notification_incident_escalations/events`, capped 50/100 | REAL worker output | `on-call.service.ts:239-240,322-372` |

Strengths: timezone/DST is genuine IANA with tests (`on-call.ts:64-72,145-161`; `on-call.spec.ts:38-78`); writes are admin-gated (`on-call.controller.ts:14-15,26-135`); server validates names, zones, anchors, `HH:mm`, unique/existing members and non-empty enabled schedules (`on-call.service.ts:391-429`).

**Truthfulness / permissions**

- **The page is unreachable from the product.** No entry in the settings tabs (`settings/layout.tsx:11-28`), the rail (`lib/nav.ts`), or any `href` in the dashboard. It is URL-only.
- “On call now” only lists **enabled** schedules (`on-call.service.ts:273`); a disabled schedule vanishes instead of showing “Nobody”.
- The overrides panel says an override “disappears when its end passes” (`page.tsx:356`), but `listOverrides(null)` returns every override (`on-call.service.ts:236`), with no active/expired marker.
- “One state row per open incident campaign” (`page.tsx:534`) is false: `listEscalationStates` has no status filter (`on-call.repository.ts:~1098-1126`), so resolved/stopped rows appear.
- A policy step prints “on-call” when all referenced names are missing (`page.tsx:472`), even if it targets deleted channel/user IDs; names are silently dropped (`on-call.service.ts:117-125`).
- Delete-schedule copy says escalation history keeps its snapshot (`page.tsx:730`), but `policies.schedule_id` and `escalations.schedule_id` are `ON DELETE SET NULL` (`packages/nest/schema/src/global/platform/notifications.ts:344-346`) and the displayed schedule name is a live join (`on-call.service.ts:140-143`).
- The user directory includes banned users: `listUsers` selects `user` without a ban filter (`on-call.repository.ts:751-765`); `banned` is defined in `auth.ts:40-42`.
- The UI renders every write control to every viewer and relies on the server (`page.tsx:66-68,82-127`); a denied operator sees buttons that 403.

**Flows / UX**

- Create schedule → members → save works; the client only relies on native `required`, the timezone is free text (`schedule-sheet.tsx:121-133`).
- A new policy defaults `isDefault=true` (`policy-sheet.tsx:64`), silently replacing the current default. Step delays are absolute from cycle start but labelled only “Step N delay / minutes” (`policy-sheet.tsx:261-263`), inviting a relative reading. Clearing a description omits the field (`:90-95`), so it cannot be cleared.
- Override create validates end > start server-side (`on-call.service.ts:511-531`), not client-side. The sheet only offers enabled schedules (`override-sheet.tsx:44-45`), so with none the submit is disabled with no explanation (`:80-85`).
- Delete has a `ConfirmDialog` but no type-to-confirm; mutation errors are swallowed by the dialog (`confirm-dialog.tsx:114-125`) and the page has no catch/toast (`page.tsx:748-756`).
- First-load failure renders `ReadError`, not “nobody” (`page.tsx:130-148`). But `keepPreviousData` (`hooks.ts:33`) plus the `isError && data === undefined` gate means a failed refetch silently keeps stale “current” rows.
- **No polling or `useNow`:** `generatedAt` is returned but never shown. A handoff can pass while the tab sits open, leaving the wrong person displayed until manual refresh (`hooks.ts:30-35`; `page.tsx:130`).
- Sheets are Radix dialogs with focus trap/Escape (`sheet.tsx:3,28-36,115-121`); tables hide columns and scroll (`data-table.tsx:47-49,154-159`). No fake avatars/TODOs.
- `loading.tsx` uses the `form` skeleton for a table-heavy page (`loading.tsx:4`).

**Issues:** P1 no nav entry; P1 no polling/`generatedAt`; P1 banned/deleted members can leave enabled schedule with zero members and no warning; P1 destructive copy and swallowed delete errors; P2 write controls not role-gated; P2 step-target fallback; P2 delay semantics; P2 expired overrides; P2 default-policy replacement; P2 missing audit/createdBy; P3 copy/format/labels.

### `/templates` — ENHANCE (P2)

**Reality**

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| Catalogue query | fixed `limit:250, offset:0`, sort name, `kind in [app,database]`, `status=active` | REAL; silent cap | `apps/dashboard/src/domains/templates/hooks.ts:30-41` (“~50 keys × 3 rows must fit in ONE page”) |
| Contract | list supports pagination/sort/key+name filters | REAL | `packages/contracts/bff/modules/template/catalogue.ts:56-60`; `packages/contracts/project/modules/template/list.ts:13-28,49-60` |
| BFF | project list + version migrations, one card per key | REAL composition | `apps/api/tier/bff/src/modules/template/services/template.service.ts:54-78,293-318` |
| DB | `deployment_templates`, one row per `(key,version)` | REAL | `packages/nest/schema/src/global/project/template.ts:46-69`; migration `20261117143000_0051...:10,27` |
| Seed | boot seeder reconciles the code catalogue at revision 2 | Populated fresh install | `apps/api/tier/project/src/modules/template/services/template-catalogue.seeder.ts:20-29`; `template-catalogue.ts:160-162,795-796`; `template.module.ts:49-53` |
| Version picker | newest-first, row URL navigation | REAL; no status metadata | `model.ts:240-252`; `page.tsx:191-210` |

The seeded catalogue is 45 apps + 5 databases = 50 keys; three versions each = 150 rows (`template-catalogue.spec.ts:60-70`). Names are real; no placeholder logos are rendered (the model drops `metadata.logo`). “Platform” is `isSystem`, not a marketplace rating — all seeds are system, so every card says Platform (`page.tsx:161-165`; `model.ts:174,201`).

**Issues**

- Search is client-side over the fetched rows (`page.tsx:50-60`); the contract’s `ilike` filter is unused. A truncated/failed fetch cannot be searched server-side.
- The 250-row cap is silent; no pagination, total, sort control or view toggle. A single legacy row is still labelled “Latest” (`page.tsx:171-183`).
- `latestVersions` is returned but never used (`catalogue.ts:31-34`).
- Empty state is developer-facing and dead-ended: “The catalogue is seeded at boot; check that the project service applied its migrations”, with no Create/Import action (`page.tsx:110-129`).
- Loading, error+retry, filtered-empty and true-empty states are distinct (`page.tsx:97-130`). A failed refetch with cached data silently renders stale rows (`page.tsx:103`; `hooks.ts:77`).
- `q`/`kind` persist in the URL (`page.tsx:29-32,47`); no pagination. Responsive grid collapses cleanly. No destructive actions.

**Issues:** P2 silent cap/server search; P2 empty-state dead end; P2 “Latest” on a single legacy row; P3 unused `latestVersions`, unused logo, keep-previous silent error.

### `/templates/[templateId]` — ENHANCE; upgrade sub-flow REBUILD (P0)

**Reality**

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| Detail | BFF composes row, installations, migrations, version view, validation, compatibility | REAL, sections degrade | `apps/api/tier/bff/src/modules/template/services/template.service.ts:85-204`; `apps/dashboard/src/domains/templates/hooks.ts:107-121` |
| Versions | all rows of key/kind from DB, semver-sorted | REAL | `apps/api/tier/project/src/modules/template/services/template.service.ts:346-370`; `packages/contracts/project/modules/template/versioning.ts:299-320` |
| Install | `template.install` creates project/environment/service/link/installation; optional runtime DB/deploy | REAL, synchronous, compensated | `.../template/install.ts:32-54`; `template.service.ts:910-1334` |
| Config | server-generated grouped view; typed read-only fields, editable env | REAL, no schema validation | `versioning.ts:668-750`; `template-config-panel.tsx:20-104`; `install-template-sheet.tsx:254-316` |
| Facts | operator-entered architecture/engine/OS; blank = unknown | What-if only, never live | `target-facts-panel.tsx:27-115`; `page.tsx:86-88` |
| Upgrade | preview + apply of a version transform | Provenance-only; admin-gated | `page.tsx:222-263`; `template.service.ts:761-871`; `template.repository.ts:790-1039` |
| Management | create/update/delete/import contracts exist, no dashboard UI/hooks | MISSING UI | `packages/contracts/bff/modules/template/index.ts:42-48`; no matches in `apps/dashboard/src` |

**P0 — upgrade changes provenance, not the service, then says Current**

- Apply writes only `deployment_templates` and `template_installations`: `template.repository.ts:954-979` updates `templateId`, `templateVersion` and migration metadata. No service row, environment variables, mounts or deployment is written. `template.service.ts:854-865` is the only caller; runtime has no `templateId` consumer (`rg` over `apps/api/tier/runtime/src`).
- The badge is computed from the installation row alone: `model.ts:526-528` returns `current` when `installation.templateVersion === latest`; the page renders **Current** at `page.tsx:554-560`; the success toast says “Template migrated from A to B” (`hooks.ts:144-145`).
- **Repro (fresh seeded install):** open an app at `1.0.0` (e.g. n8n) → Install (service gets the 1.0.0 env shape, `PORT`, no 2.0.0 data dir/mount) → on that row Upgrade to `2.0.0` → Apply. The row disappears from the 1.0.0 page because installations are filtered by exact row id (`bff service:121-123`; `repository.ts:1053-1075`); open the 2.0.0 page and the installation shows `2.0.0` + **Current**. The service’s Variables/volumes still show the 1.0.0 config.
- **Divergence:** installation provenance = 2.0.0; running service config = 1.0.0. The apply dialog does disclose “No service is redeployed by this step” (`upgrade-dialog.tsx:73-74`), but that sentence is transient and the persistent page then claims Current. If the upgrade exists for a security fix, the user is told the service is current when it is not. Ranked P0 truthfulness with that mitigation stated.
- **Smallest fix:** record `metadata.appliedTemplateVersion` at install; have `installationStanding` compare that, not `templateVersion`, and render “Provenance updated — service still runs {applied}” plus an **Apply to service** action that patches env/mounts from the target config and triggers a deployment. Full fix: perform that rollout in/after `applyVersionMigration`. Update `model.spec.ts`.

**Other findings**

- **P1 apply 403 for non-admins:** the dialog/apply button is shown to any authenticated user (`page.tsx:628-636,660-683`); apply requires `settings:manage` + `assertOperator` (`project controller:349-377`). A non-admin gets to the last step and fails.
- **P1 install has no destination:** on success the sheet closes and refetches; the page shows only truncated `projectId`/`serviceId` and never links to `/services/{serviceId}` (`page.tsx:586-597`; sheet `96-98`). Deployment status/id is not rendered.
- **P1 secret-named env defaults would be unmasked (latent):** `versioning.ts:372` classifies `SECRET|TOKEN|PASSWORD|KEY` env names as `secret`; the config panel prints `defaultValue` (`template-config-panel.tsx:35-41`); the install sheet uses it as hint/placeholder in a plain `TextInput` (`install-template-sheet.tsx:267-268,281-288`). No shipped catalogue env triggers this (all eight `env` maps are clear-named; secrets live in `generatedSecrets`), so today’s impact is latent P2. The related real bug is that service creation marks only generated secrets as secret (`template.service.ts:1144-1148`), so a future/custom secret-named env would also be returned in clear by the service read seam. P1 when such a template exists.
- **P2 silent 250 cap** (same as list); project picker caps at 100 (`hooks.ts:180-186`).
- **P2 failed migrations read renders “No upgrade path”** (`page.tsx:558-560`); `notChecked` covers versions/installations only (`:480,497`).
- **P2 breaking-change flag absent from the upgrade dialog** (`version-changes-panel.tsx:95-97` vs `upgrade-dialog.tsx`).
- **P2 row `status` never displayed; `deprecated` comes from metadata; draft rows are installable by direct URL** (`versioning.ts:310-315`; service `947-960`; hooks `37-40`).
- **P2 env field kinds (`number`/`url`/`secret`) ignored by the form**, no format validation (`install-template-sheet.tsx:262-290`; `versioning.ts:361-374`).
- **P2 compensation failure is permanent for the sheet’s idempotency key until reopened** (`template.service.ts:990-1008`; sheet `95`).
- **UX:** target-facts typing triggers a full composed detail request per keystroke, no debounce (`page.tsx:86-88`; `target-facts-panel.tsx:68-113`). Form has required alerts, disabled reasons, server error, loading button and close guard; double-submit prevented (`install-template-sheet.tsx:160-165`; `sheet.tsx:152-176`).
- **No management UI** for create/publish/deprecate/delete/registry import despite contracts existing; nav promises “upgrades” that are admin-only and provenance-only (`lib/nav.ts:93-100`).

### `/groups` — ENHANCE (P0)

**Reality**

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| Page state | `useTree` → `groups.tree` | REAL read | `apps/dashboard/src/app/(app)/groups/page.tsx:28`; `apps/dashboard/src/domains/tree/store.ts:269` |
| Contract | re-export of project `groupContract`; `save` body is `groupApplySchema` | Full snapshot, no version | `packages/contracts/bff/modules/groups.ts:5-25`; `packages/contracts/project/modules/group/index.ts:179-194` |
| BFF | one-line forward | Pass-through | `apps/api/tier/bff/src/modules/groups/groups.controller.ts:90-98` |
| Project tier | `accessSelf` + `GroupStore.apply` | Owner-scoped, not grant-scoped | `apps/api/tier/project/src/modules/group/controllers/group.controller.ts:61-73` |
| DB | transaction replace; absent groups deleted | **Destructive replace** | `group.repository.ts:1106,1294-1317` |
| Persistence | groups/settings/envs real; `projectId === null` services browser-local | Split model | `store.ts:18-23,46-72,169-189` |

**P0 — lost update on the full-tree save**

`groups.save` carries every group, service, setting, allow, environment, blueprint, port, binding and policy (`group/index.ts:179-194`) with no ETag/version (contrast `group-settings-panel.tsx:223-227`, which does send `expectedEtag`). The server “replaces the whole tree” and deletes every group id absent from the payload (`group.repository.ts:1106,1294-1302`), cascading to group settings/environments. Services are not deleted: `services.group_id` has no FK (`packages/nest/schema/src/global/project/deployment.ts:141`), so they survive as orphan rows that disappear from the tree. Two tabs (or a slow save racing a second edit) therefore silently delete each other’s groups/settings and orphan their services; there is no 409. Fix: version the tree (ETag/updatedAt) and reject stale snapshots, or route create/rename/move/delete through the already-existing per-action procedures (`groups.controller.ts:101-137`, unused by the dashboard).

**Other findings**

- **P1 empty tree skeleton forever:** `ready = state.groups.length > 0` (`store.ts:389`); with a successfully-read empty tree the browser shows `TreeSkeleton` indefinitely (`tree-browser.tsx:417-425`) instead of the “No groups yet” empty state (`:426-431`). The page itself also keys only on `!ready && isError` (`page.tsx:96-103`).
- **P1 rename breaks the view:** `renameGroup` changes the slug (`state.ts:114`), and the form calls `apply(...)` without `router.replace` (`group-view.tsx:779-802`). The route recomputes `nodeAtPath` from the stale URL and renders “Nothing at this address” (`[...path]/page.tsx:39,57-76`).
- **P1 draft/preview services are unreachable:** `serviceHref` ignores state and always returns `/services/${id}` (`path-crumbs.tsx:31-34`), while draft ids are client-generated; the service page then shows API “Missing” (`services/[serviceId]/page.tsx:438-441`). The preview page exists (`[...path]/page.tsx:102-136`) but is only reachable by typing its URL.
- **P1 drafts cannot be deleted:** `removeService` has no caller (`state.ts:200`; only spec references), and any service blocks group delete (`state.ts:143-147`), so a group holding a draft is permanently undeletable.
- **P1 server cycle validation absent:** `depthOfInput` recurses before memoizing (`group.repository.ts:1127-1145`), so a crafted move-into-descendant can stack-overflow. The UI blocks it (`move.ts:66-74`), the save path does not.
- **P2 “Live” means `projectId !== null`, not a running deployment** (`tree-browser.tsx:233-238`; `group-view.tsx:483-490`).
- **P2 “Preview group exists only in this browser” is false** (`overview.ts:185-205`): groups persist; only project-less services are local.
- **P2 attention/readiness is pure tree/settings config, never deployment/health** (`readiness.ts:16-21`), yet the empty panel claims “every service has what it needs” (`attention-list.tsx:53-54`) with no approximation label.
- **P2 provider read failures count as checked:** `isPending` ignores errors (`apps/dashboard/src/domains/tree/schema/use-schema-context.ts:158-165`) and the page passes `providersChecked: !choicesPending` (`page.tsx:50-53`), producing false “not connected” setup items.
- **P2 saves are fire-and-forget:** dialogs close/navigate before the save resolves; failure only toasts and rolls back the tree (`new-group-sheet.tsx:150-159`; `store.ts:304-313`), leaving the user on a path that may not exist.
- **P2** `starting-points` copy says a group starts with production, but presets add it only for Product and only when none is visible (`new-group-sheet.tsx:81-91`).
- **P3** `groups.create/update/remove` are unused; stale-data errors after `ready` are not surfaced (`page.tsx:96`).

### `/groups/[...path]` — ENHANCE (P1)

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| Path → node | decode + `nodeAtPath` | Works; unknown = empty state | `[...path]/page.tsx:33-39,57-76`; `path.ts:103-145` |
| Group view | Contents/Graph/Settings/Environments/Network/Previews/Access/Manage | REAL panels | `group-view.tsx:85-94,617-922` |
| Settings | `groups.settings.patch` with ETag | Concurrency-safe | `group-settings-panel.tsx:223-227` |
| Access | grants contract + BFF/project service | REAL membership UI, no UI gate | `access-panel.tsx:67`; `group-access.service.ts:298,361,425` |
| Unknown path | custom `EmptyState`, no `notFound()` | HTTP 200, not 404 | `[...path]/page.tsx:57-76` |

**Findings**

- **P1 controls are not permission-gated:** `readOnly` is only `group.reserved` (`group-view.tsx:341`); Move/Add/New/Delete are gated by `readOnly`/`isRoot` (`:518-548`), never by effective group role. `canGive = !readOnly` (`access-panel.tsx:67`) renders “Give access”, role selects and remove controls for any user; the server refuses below maintainer (`group-access.service.ts:298,361,425`). Add a `effectiveRole`/`useCan` pre-check or label the controls advisory.
- **P1 group tree writes are owner-scoped, not grant-scoped** (`group.controller.ts:61-73`): the Access panel’s claim that access “applies to everything below” does not govern rename/move/settings on the server.
- **P1** rename navigation and draft links/removal (shared with `/groups` above).
- **P2** role hint says maintainer “can manage settings, and owner can change access” (`give-access-sheet.tsx:187-190`), but the server allows maintainers to grant access; developer’s “can change services” is not enforced by this tree model.
- **P2** unknown paths return 200 “Nothing at this address” with no distinction between deleted and forbidden; use `notFound()` for unknown and a denied state for known-but-forbidden.
- **P3** distinguish “no access” from “does not exist”.
- Move updates the URL correctly (`group-view.tsx:946-948,962-966`); delete is protected; tabs/focus/keyboard are implemented; read failure shows `TreeReadError` with retry (`[...path]/page.tsx:52-54`).

### `/import` — MERGE into NewProjectSheet, REMOVE the standalone route (P2)

**Reality**

- The page is **pure browser parsing** of `@deployer/deployer-config`; no fetch, no upload, no apply (`import/page.tsx:6-13,70-93,106`: “Parsing happens in your browser; the text is not uploaded.”).
- There is no server config-file apply: `configContract` exposes only effective/get/set/export/diff (`packages/contracts/bff/modules/config.ts:223-229`). Project transfer imports a different format (`deployer.project-export/v1`, `project-transfer/index.ts:44`).
- The generated YAML is real and is consumed by the CLI `plan/apply` (`apps/cli/src/commands/client/deploy-config.service.ts:730`; registered in `client-commands.module.ts:55-56,144-145`) — but the UI never names that handoff.
- The page is **not in the nav, command palette, or any `href`**; it is URL-only (`lib/nav.ts:56-96`; `components/shell/command-menu.tsx:10,48-71`).

**Truthfulness / completeness**

- “Generate preview” re-parses the canonical YAML through the strict schema and computes a **create-only** plan against empty state: `importedConfigPlan` calls `planConfig(normalizeConfig(...), { projects: [] })` (`packages/deployer-config/src/imports/render.ts:68-69`). The page shows only `plan.summary.create` (`import/page.tsx:313-320`), so a re-import over a non-empty platform is presented as all creates. Label it “against an empty platform” or render the plan entries.
- Compose import maps image/git builds, ports, env, healthcheck, replicas/resources; it warns and drops volumes, top-level networks/secrets/configs, `depends_on`, `restart`, labels, build args and local build contexts (`imports/compose.ts:39-101,1035-1042,1114-1185`). Compose `${VAR}` interpolation is detected and replaced with `IMPORT_NEEDS_VALUE` (`imports/env.ts:108-118`); secrets are heuristically marked/redacted (`:47-75`). Coolify/Dokploy flatten nested projects with a warning (`coolify.ts:130-133`; `dokploy.ts:126-129`). The warning table is real (`import/page.tsx:223-272`); nested source-specific subfields are only as exhaustive as each whitelist.
- **Security/privacy:** no network, analytics or logging; `CodeBlock` avoids `dangerouslySetInnerHTML` (`packages/ui/src/dashboard/data/code-block.tsx:16`); React escapes names/paths. But there is **no file-size/text cap** before `file.text()` and synchronous parse (`import/page.tsx:158-168`; `file-drop.tsx`), so a large/hostile YAML can freeze the tab; secrets under unrecognized keys are serialized into the download.
- Bad YAML/JSON is caught and displayed (`import/page.tsx:83-92,213-219`). No sample button.

**Recommendation:** move the converter into `NewProjectSheet` (`apps/dashboard/src/domains/tree/components/new-project-sheet.tsx`) as “From compose / Coolify / Dokploy”, reuse the warnings/download, show the exact `deployer apply -f deployer.yaml` command, then delete `/import`. The parser’s output is a project config; `/setup` is not a route in this dashboard and `/templates` is a different catalogue.

**Issues:** P2 orphan route/merge; P2 create-only plan unlabeled; P2 no size cap; P2 no CLI continuation; P3 local build-context warning; P3 source auto-detection.

### `/shared` — ENHANCE (P2)

**Reality**

| Block | Source | Verdict | Evidence |
|---|---|---|---|
| Rows | ports with `exposure.kind ∈ {group,ancestor,public}`; consumers = `service_bindings.providerPortId` | CORRECT for “reach beyond own service” | `apps/dashboard/src/domains/tree/shared-ports.ts:7-14,26-32,87-135`; exposure semantics `exposure.ts:34-58` |
| Data origin | `useTree` → `groups.tree` → project service → `service_ports`/`service_bindings` | REAL server data | `store.ts:26-30,269-273`; `groups.controller.ts:24-32`; `group.repository.ts:~370-431` |
| BFF `shared` | no contract/controller; `ScreenReadService` utility is provided by board/logs/projects modules | Not orphaned, **not** the `/shared` backend | `apps/api/tier/bff/src/modules/shared/services/screen-read.service.ts:16-24,362-366`; `board.module.ts:9,33` |
| Detail | sheet → service/ports/consumer links | Links resolve | `shared/page.tsx:170-174`; `detail-sheet.tsx:63,77,141` |

**Truthfulness**

- “Shared services” is really **shared ports**: one row per port, so a two-port service appears twice. Public ports with zero bindings are included and labelled “No binding” (`page.tsx:137`).
- Nav “Services other groups consume” (`nav.ts:84`) overstates: a public port may have no consumer, and a group-exposed port need not be consumed.
- “Consumers” are bindings, not groups (`shared-ports.ts:94-114`); the detail sheet correctly says “Bindings” (`detail-sheet.tsx:121`).
- Dangling bindings are labelled “A service that no longer exists” but still link to `/services/<missing id>` (`shared-ports.ts:100-103`; `detail-sheet.tsx:140-145`).
- No `exposure="shared"` or grants concept remains; `nav.ts:263` keyword “grants” is stale.

**Flow / state**

- Row → sheet → service/Ports tab works; search/sort work; empty state links to a real Ports tab or `/services`. No pagination; `maxHeight="none"` renders every row (`page.tsx:261`).
- First-load failure shows `ReadError` (`page.tsx:234-242`); a failed refetch after data was restored is silent (`failed = isError && !restored`, `:47`). Access-filtered empty data is indistinguishable from a genuinely empty platform; no denied state.
- No group grouping/summary. Mobile columns hide and scroll via `DataTable`; the sheet is Radix-based.

**IA:** `/shared` overlaps only the group Network ports view (`apps/dashboard/src/domains/tree/components/network/network-tab.tsx:16,141`) as a cross-group roll-up. `/infrastructure` is the dependency graph; `/network` is ingress/Traefik/DNS; `/fleet` is nodes/containers. Keep it, rename it “Shared ports”, add a group-Network link to it.

**Issues:** P2 name/nav copy; P2 bindings-vs-groups; P2 silent stale error; P2 no cross-link from group Network; P3 dangling link; P3 stale “grants” keyword; P3 no pagination/summary.

## Remove / merge

| Surface | Action | Destination / reason |
|---|---|---|
| `/import` route | **REMOVE after merge** | Move its converter, warnings, file drop and download into `NewProjectSheet` as an import source; print the CLI apply command. The route is orphaned, client-only and has no server apply. |
| `/settings/metering` nav entry | **KEEP, retitle “Quotas”**, platform-admin-only (or merge into Usage detail) | Its unique value is service-level samples, reclaimed bytes, entitlement-vs-usage and quota editing. Removing it without moving those loses real function. |
| `/settings/usage` “billing” label | **REMOVE label** | No price/invoice/currency code exists; capacity consumption only. |
| `/shared` name | **RENAME “Shared ports”** | Rows are ports; “services other groups consume” is inaccurate. |
| `groups.create/update/remove` procedures | **KEEP or route actions through them** | They exist but the dashboard uses the full-tree `save`; the per-action path would remove the lost-update class of bug. |
| `/settings/on-call` | **KEEP, add entry** | Real rotation/policy/worker implementation; only discoverability and freshness are missing. |

No other page is a placeholder or duplicate. `/templates`, `/groups`, `/groups/[...path]`, `/templates/[templateId]` are real and should be enhanced, not rebuilt (except the upgrade sub-flow).

## Top 10 issues

1. **P0 — concurrent group saves silently delete groups/settings and orphan services** (`groups.save` full snapshot, no version, absent ids deleted; `services.group_id` has no FK): `packages/contracts/project/modules/group/index.ts:179-194`; `apps/api/tier/project/src/modules/group/repositories/group.repository.ts:1294-1302`; `apps/dashboard/src/domains/tree/store.ts:280-313`; `packages/nest/schema/src/global/project/deployment.ts:141`.
2. **P0 — template “upgrade” updates provenance only, then shows Current while the service runs old config**: `template.repository.ts:954-979`; `model.ts:521-529`; `page.tsx:554-560`; mitigation disclosed only at `upgrade-dialog.tsx:73-74`.
3. **P1 — group rename leaves the URL on the old slug and the page renders “Nothing at this address”**: `group-view.tsx:779-802`; `[...path]/page.tsx:39,57-76`.
4. **P1 — project-less draft services link to `/services/{id}` and 404; drafts cannot be deleted and block group deletion**: `path-crumbs.tsx:31-34`; `state.ts:143-147,200`.
5. **P1 — an empty, successfully-read tree renders skeleton rows forever**: `store.ts:389`; `tree-browser.tsx:417-425`.
6. **P1 — on-call is unreachable and stale**: no settings tab/rail/command entry (`settings/layout.tsx:11-28`; `lib/nav.ts`), no polling or `generatedAt` display (`on-call/hooks.ts:30-35`; `page.tsx:130`), disabled schedules excluded from “now” (`on-call.service.ts:273`).
7. **P1 — usage reports do not match their labels**: “Resource usage” is one live host sample copied into every bucket; “Deployments” stores daily aggregates; “Access audit” is empty (`analytics.service.ts:1095-1107,1418`); generation is synchronous but the toast says “being generated” (`usage/hooks.ts:28`; `analytics.service.ts:1475`). Nav also falsely says “billing” (`nav.ts:546`).
8. **P1 — metering displays raw caps as effective caps and accepts invalid quota strings**: `metering/page.tsx:210-251,438-439`; `quota.policy.ts:95-129`; failed legs render as “No projects”/“Not reported” with no retry (`metering.service.ts:344-345`).
9. **P1 — template install/upgrade permission and handoff gaps**: apply button shown to non-admins though server requires operator (`page.tsx:628-636`; project controller `349-377`); install success has no link to the created service (`page.tsx:586-597`); installations are filtered by exact version row (`bff service:121-123`), hiding older installs.
10. **P2 — `/import` is an orphaned, client-only converter with a create-only plan and no next step**: `import/page.tsx:106,313-320`; `imports/render.ts:68-69`; no inbound link.

## Backend / contract gaps

| Area | Gap | Evidence |
|---|---|---|
| Groups | `groupApplySchema` has no version/ETag; the BFF forwards a destructive full-tree replace. | `group/index.ts:179-194`; `group.repository.ts:1106,1294-1317` |
| Groups | Server `apply` lacks cycle detection; moving a group into its descendant can recurse unbounded. | `group.repository.ts:1127-1145` |
| Group access | Tree writes authorize owner only; group grants do not govern rename/move/settings. | `group.controller.ts:61-73` |
| Templates | Installations are listed by exact `templateId`; there is no key-scoped listing for all installs of a template. | `bff template.service.ts:121-123`; `template.repository.ts:1053-1075` |
| Templates | No applied-config version separate from provenance; migration apply has no service rollout or rollback endpoint. | `template.repository.ts:954-979`; `template.service.ts:854-869` |
| Templates | `secretEnvironmentVariables` is populated from generated secrets only, not secret-classified env keys. | `template.service.ts:1144-1148`; `versioning.ts:361-374` |
| Templates | Create/update/delete/registry-import contracts exist but no dashboard hooks/UI. | `packages/contracts/bff/modules/template/index.ts:42-48` |
| Usage | Report/read contracts expose no total or cursor; the page pages client-side over 100 rows. | `usage.service.ts:288-296` |
| Usage | There is no analytics *write* permission; generation/deletion reuse `analytics:read`, creating a possible viewer write path. | `analytics.controller.ts:434-444`; `packages/auth/src/authz/definition.ts:369-385,492-498` |
| Usage | Report kinds lack distinct content semantics: resource usage is a live snapshot, deployments are daily aggregates, access audit is unavailable. | `analytics.service.ts:1095-1107,1418` |
| Metering | The BFF computes `notChecked`/`denied` per source but the contract/page never renders them. | `metering.service.ts:344-345`; `metering/page.tsx` |
| Metering | Quota input has no schema/normalization in the contract; strings and `0` are accepted and silently mean “unlimited” downstream. | `quota.policy.ts:95-129`; `page.tsx:438-439` |
| Metering | Projects are read with `limit: 100`; there is no pagination/total. | `metering.service.ts:153` |
| On-call | No active/expired flag on overrides; no enabled filter for schedules; user list lacks banned/active status; no schedule-name snapshot on delete. | `on-call.service.ts:236,273,117-125`; `on-call.repository.ts:751-765` |
| On-call | No write permission distinction in the UI; controllers gate admin but the contract doesn’t expose capabilities. | `on-call.controller.ts:14-15`; `page.tsx:66-68` |
| Import | No server apply/rollback for `deployer.yaml`; the only consumer is the CLI. | `config.ts:223-229`; `apps/cli/.../deploy-config.service.ts:730` |
| Shared | No contract/backend for the `/shared` screen; it derives from `groups.tree`. The `shared` BFF module is an unrelated `ScreenReadService` utility. | `shared-ports.ts:7-14`; `bff shared/services/screen-read.service.ts:16-24` |

## Unverified

- **Viewer report write gate:** `packages/auth/src/authz/definition.ts:369-385,492-498` grants `analytics:read` via `platform-read` to `viewer`, which would admit viewer to `analyticsRoles()` at `analytics.controller.ts:434-444`; `authenticated-routes.e2e-spec.ts:302-313,346` asserts a viewer is refused and calls viewer “a real role with NO permissions”. One of the two is wrong. Confirm with `bun --bun x vitest run apps/api/tier/identity/src/e2e/module-workflows/authenticated-routes.e2e-spec.ts` or a viewer session against `POST /analytics/reports/generate`.
- **DB contents/seed counts:** expected 150 `deployment_templates` rows (50 keys × 3 versions); on-call tables migrated; metering rollups populated; >100 projects/reports. Confirm: `psql "$DATABASE_URL" -c "select key,version,status,is_system from deployment_templates order by key,version"`, `\dt on_call_*`, `select count(*) from metering_rollups`.
- **Escalation worker actually runs and pages:** identity imports `NotificationsModule` (`app.module.ts:27,97`), but delivery depends on deployment, SMTP/VAPID/webhook config, and a paging provider. Confirm by triggering an incident and inspecting `notification_escalation_events`/`notification_deliveries`.
- **Template install runtime leg:** timeout/compensation under a slow/partial runtime. Confirm with `bun --bun x vitest run apps/api/tier/project/src/modules/template/services/template.service.install.spec.ts` and a manual install with runtime unavailable.
- **Group rename browser behavior:** code implies the stale-URL empty state; confirm with a component/e2e test that renames a group and asserts the URL/breadcrumb.
- **Non-owner with a group grant:** whether they receive an editable mirrored group and whether edits leak to the owner. Confirm with two sessions and `select id,owner_id,parent_id,slug,project_id from groups order by created_at desc limit 30`.
- **CLI apply rejects `IMPORT_NEEDS_VALUE`:** the generated YAML contains the placeholder string; the schema may accept it literally. Confirm with `deployer plan -f deployer.yaml` on a generated file.
- **Whether `/import` is intentionally hidden/flagged:** no flag or link exists in this tree. Check product intent/commit history: `git log --all -- 'apps/dashboard/src/app/(app)/import'`.
- **Whether `/setup` consumes the generated YAML:** no `/setup` route exists in this dashboard; check the setup app/wizard before claiming compatibility.
- **Browser behaviors:** timezone parsing of `datetime-local`, locale 12/24h time rendering, and large-tree table performance; all code-level only.
- **Metering enforcement coverage:** the code paths exist (`apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts:2780-2814`; `.../deployment-scale.service.ts:123-130`; `apps/api/tier/project/src/modules/service/services/service.service.ts:977`), but no test was run to confirm every create/scale/storage path rejects over-quota requests.

## Cross-links and what should work differently

- `/groups` should link to `/shared` from the group Network tab (`apps/dashboard/src/domains/tree/components/network/network-tab.tsx`), and `/shared` back to the group path for each port. Today neither direction exists.
- `/templates` should link install outcomes to `/services/{serviceId}` and to the group path, not show truncated ids.
- `/templates` and `/import` are complementary: templates are a curated catalogue; import is a one-off converter. Keep them separate but cross-link “Import an existing stack” from the template empty state and “Start from a template” from the import page, after import moves into `NewProjectSheet`.
- `/settings/usage` and `/settings/metering` should share one “Usage” entry with tabs (Consumption / Reports / Quotas), or the metering page should be a Quotas panel linked from Usage; today the rail presents two overlapping pages and calls one “billing” without any billing data.
- `/settings/on-call` belongs beside Alerts & incidents (`/settings/alerts`) in the settings tabs and should be linked from the incident/notification screens, which already depend on its policies.
