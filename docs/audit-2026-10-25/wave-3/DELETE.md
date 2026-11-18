# DELETE — what the rework removes

Every removal proposed across the 40 slices, deduped, grouped by kind. A deletion
carries its **replacement**, because a cut without one is just damage. Evidence
is a file or a greppable fact on `ui-wave-2`.

Totals: **17 routes**, **61 surfaces/components**, **14 duplicate
implementations**, **23 dead modules**, **12 reads**, **19 behaviours**.

---

## 1. Routes

All removed paths get a one-hop `308` in
`apps/web/src/middlewares/WithLegacyRedirects.ts`.

| Remove | Why | Target |
|---|---|---|
| `/projects/[id]/services` | Same table as `/services`, scoped; N windowed copies | `/services?project=` (40) |
| `/projects/[id]/team` | Sixth tab; administration belongs with settings | `/projects/[id]/settings?section=access` (21) |
| `/projects/[id]/environments/compare?a=&b=` | A destination for one query; diff is a column mode | `?vs=` on the environments list (22) |
| `/settings` card grid inside the page | No anchors, no section URL, a hub to a hub | row index + `?section=` (28) |
| `/dashboard/settings` → hub → branch by audience | users pick a page, not an audience | `/settings/account` / `/settings` rows (28) |
| `/settings/users`, `/settings/roles` | Two pages for one question | `/settings/access`, `/access/roles` (29) |
| `/admin/providers/**` (code) | A second integration hub | `/settings/integrations` (28) |
| `/admin/providers/**` (DNS) | A third DNS writer | `/network/dns?tab=providers` (16) |
| `/dashboard/webhooks` | Orphan: no rail, palette or inbound link | project settings + integrations (05/34) |
| `/dashboard/cluster`, `/dashboard/network/mesh` | Redirect to a tab that does not exist | `/nodes?tab=membership` (14/37) |
| `?tab=approval` mode on `/operations` | Second queue for one object | `?type=approval` (27) |
| `/auth/error` | A route for a redirect failure | `/auth/signin?error=CODE` (31) |
| `/auth/forgot-password` | Same job, different view | `/auth/reset` request view (31) |
| `/auth/reset-password?token` | Split from forgot for no reason | `/auth/reset?token` (31) |
| 2FA branch as in-page state | Refresh loses the flow | `/auth/challenge?returnTo=` (31) |
| `apps/web/src/app/setup/**` | Second wizard shell, second draft, second preflight | `setup.<host>` (30/33) |
| `/nodes/join-requests` (**never build**) | No contract; joins are token redemptions, not requests | inbox rows (13/14/34) |
| `/nodes/admissions` (**do not build**) | A second queue beside the inbox | `/operations?admission=` sheet (13/34/37) |
| `/nodes/capacity` (**do not restore**) | Three jobs, three better owners | fleet tab, node tab, queue (37) |
| `/dashboard/analytics` → `/analytics` | Legibility, not deletion — noted for the 308 | same page (26) |
| `/environments/compare` | Click-only compare, one entry link | `c` binding + `?vs=` (22/39) |

Kept against a earlier proposal: `/projects/[id]/environments/[envId]` (22/24
win over 21 — it is the only config editor), and container `?tab=exec`
(18 — the terminal and filesystem contracts already exist).

## 2. Page-level surfaces

| Remove | Evidence | Replacement |
|---|---|---|
| Shell content width `mx-auto max-w-screen-2xl` | `dashboard/layout.tsx:105` | `PageBody` width slot (02) |
| Per-view root gaps `space-y-5/6/8` | `dashboard-view.tsx:178`, `projects-view.tsx`, `services-view.tsx` | template rhythm (02) |
| Page `StatStrip` on `/services` | `services-view.tsx:204-230`; banned by `apps/web/AGENTS.md` | one count line in the caption (23) |
| `StatStrip` on `/deployments` | `deployments-view.tsx:422-460`; broken arithmetic | one status sentence (25) |
| `StatStrip` on `/docker` (5 tiles) | KPI strip; zero reads to fill it | status band (17) |
| `StatStrip` in `node-fleet-tab` | `node-fleet-tab.tsx:112-143` | counts in the card description (37) |
| Project `StatStrip` and "N failing" | `overview-view.tsx:139-194`, `:124-127` — newest 8 only | header fact line + attention (21) |
| `VitalsPanel` + `Hint` | `dashboard-view.tsx:209-211` | rail one-liners + Nodes link (12/34) |
| `PlatformVerdict` (523 l) as a second derivation | `platform-verdict.ts` items/targets | one `_utils/thesis.ts` (12) |
| `OnboardingChecklist` above the band | `dashboard-view.tsx:186`; `localStorage` hides a fresh install | per-install `FirstRunPanel` (30) |
| Docker header + hand-rolled tab strip | three-row chrome, second tab impl | group landing + shell strip (02/17) |
| "Projects with services" tile **and its prefetch** | `runtime.snapshot` read just for a count | one workload band (17) |
| 12-row "recently changed" table | duplicates Activity | 5-line event digest (17) |
| `DockerEngineError` as the page body | a page-sized error for a page that needs a lamp | status band row (17) |
| `ExposureCard`, `JoinPathsCard`, DNS card, mesh card on `/network` | four jobs on a read-only page | lane register; join → add-node; mesh → Nodes (15) |
| Project settings: five cards, no anchors | `settings-view.tsx:60-67` | `?section=` nav (21) |
| `SecurityPostureCard`, `StepUpCard` as cards | `account/page.tsx:87,93` | header badges + inline row (28) |
| Node identity/address section in Settings | `node-view.tsx:49-54` | `nodeId` line + link to the node page (28) |
| Audit filter `Card` + 50/100/200 selector | two controls for one query | URL toolbar, fixed 100 (27) |
| Inbox `Card`, refresh button, two `Select`s | a container around a list | rows are the page (27) |
| `PageSkeleton` (10 importers, header bones) | `components/ui/page-skeleton.tsx` | template frame + content shape (08) |
| `PageErrorState`, `QueryErrorBoundary` mount | second and third error owner | `error.tsx` + region error (08) |
| `NoAccess` rendered as an `Alert` | a permission is not an alert | page state (08) |
| Public `AdministratorsOnly` `<h1>` and local `<main>` ×3 | `web-app-view.tsx:147-172`, `invite-view.tsx:141-145`, `device-view.tsx:316-320` | `PublicShell` (32) |
| `PatchRow` mode colouring | `web-app-view.tsx:115-144` | `ReachPointList` (32) |
| 404 `Home.Link` + unconditional "Sign in" | `not-found.tsx:20-30`; `Home` is gone | session-aware action (32) |
| `SubServiceBanner` (third state marker) | `service-overview-view.tsx:267-274` | one masthead line (23) |
| Header badge pile + second meta row | `service-detail-layout-inner.tsx:331-415` | one status sentence + one chip (23) |
| `PostSetupHints` + hint procedures | separate files, no owner after setup | setup status row (30/33) |
| Setup `ErrorScreen` + mesh block | duplicate failure path | one failure table (30) |
| Hub third group card grid + `SettingsCard` | `settings-view.tsx:100-131` | one "Lives elsewhere" row (28) |

## 3. Duplicate implementations

| Delete | Count | Kept / replacement |
|---|---|---|
| `components/atomics/organisms/logs/*` + `atoms/logs/logs-search-input` | 2 viewers | `components/console/LogConsole` (20) |
| `docker/logs/_components/{logs-viewer,logs-toolbar,logs-workspace,log-line-row,ansi-text}` | 5 files | same console, parser core kept (20) |
| `[serviceId]/logs/_components/{service-output-tab,deployment-logs-viewer,service-events-tab,replica-sidebar}` | 532/304/552/115 l | console + run detail (20/23/25) |
| `docker/activity/_components/{activity-table,activity-toolbar,activity-detail}` | 3 files fused to one source | `EventTable` + `EventDetail` sheet (20) |
| `vendor/packages/ui/src/components/data-table/**` + `exceljs` | 30 files, one caller | `DataTableShell` (06/40) |
| `use-docker-data-table.ts` | second table model | `sortAndPage` only (06) |
| Three `LEVEL_CLASS` maps, six hard-coded console palettes | 9 definitions | one `--console-*` token group (20) |
| Four copy components (`CopyId`, `DockerCopyButton`, `network/copy-button`, `workload/CopyButton`) | 4 behaviours, no view copy | one `CopyButton` + `y` (39) |
| Three tab implementations + `NodesNav` + `ServiceConfigSubNav` + `ScopedSectionNav` | 5 | one strip, route-owned (02/11) |
| Three confirm forks + `ConfirmDialog` variants | 3 | `DecisionDialog` (04) |
| Four hand-rolled timelines | 4 | `Timeline` (06) |
| `presence-badge`, `engine-badge`, `node-engine-state`, `node-presence` | 4 | `nodes/status.ts` (13/14) |
| `MeshPulse` + `mesh-pulse-model` | 4th presence model, mounted nowhere | deleted outright (37) |
| `statusToneFrom`, `TONE_DOT`, `ENV_META` + five chip dialects | 8 | `Status`, `MetaChip` (01/04) |
| `PageLoadingState`, `ListLoading`, `FilteredEmptyState`, `OfflineBanner` impl | 4 state primitives | four state owners + `PageAnnouncer` (08) |
| 71 `animate-spin`, `animate-ping` on status rows, `animate-pulse` | 71+ sites | one `BusyLabel`; no looping status (03) |
| `readToken()` × 3 (reset, verify, invite) | 3, each SSR the empty state | `useLinkToken()` (31) |
| `GO_TO_ENTRIES` / `SHORTCUT_ROWS` / `pathLabels` | 3 naming authorities | `routes.ts` + `sections.ts` (11/39) |

## 4. Dead modules (no caller, no producer, or unreachable)

| Remove | Evidence | Note |
|---|---|---|
| `reports-panel.tsx` + its report hooks | 303 l, no caller, no producer | 26 |
| `stuck-after-success.ts` | zero importers — the only honest verify logic | **mount it or delete it**; do not leave it (36) |
| `useDeploymentRollbackHistory` | shipped, never called | wire it (§FEATURES) or delete (25) |
| `useUpsertFleetAllocation` / `useDeleteFleetAllocation` / `useResolveFleetAdmissionRequest` | imported nowhere | wire to the allocation editor / admission sheet (37) |
| `useUpdateIngress` / `useTeardownPublicEdge` | zero call sites | wire to the lane register (15) |
| `projects/_components/domains/**` (attach/verify UI) | hooks have no UI caller — domains cannot be attached at all | move to `settings?section=domains` (16/21/36) |
| `EnvironmentSelector.tsx` | no callers | delete (22) |
| `notification-inbox.tsx` | dead inbox component | delete (27) |
| `maintenance` settings area + `_utils/maintenance.ts` + test | no `settings/maintenance/` dir | delete (28) |
| `use-is-admin.ts` | second capability gate | capability check (28) |
| `usePlatformRole` / `RequirePlatformRole` | name-based gates + 3 more | capability set (29) |
| `users/layout.tsx` | metadata-only wrapper | page metadata (29/38) |
| `memberState`, `memberSummary`, `inviteRevokeUndo` | only tests import them | delete (38) |
| `sparkline.tsx` | dead | delete (06) |
| `DnsRecordsCard` / `ProvisionRecordDialog` | fifth DNS writer, service-scoped | zone workbench (16) |
| `PatchRow`, `KindBadge`, `Age`, `LinkPathLegend` | dead exports | delete (15/32) |
| `ProjectDomainRow` / `DomainVerificationSteps` | orphaned verify UI | project domains section (36) |
| `nextjs-toploader` | fakes route progress to 80 % | `data-state` route transition (03) |
| `_models/deployment-view-state.ts` + `usePersistedViewState` filter half | filters contradict URL | `useDeploymentFilters` (25/40) |
| `deployment-run-panel.tsx` inline panel + `openRun` | two detail surfaces | `[deploymentId]` route (25) |
| `NodeDeploymentsTab` | fifth run table, leaks service UUIDs | `/deployments?node=` (25) |
| `Project NotificationConfigCard` | fake project notification prefs | delivery tab (27) |

## 5. Reads and queries to stop making

| Remove | Evidence | Replacement |
|---|---|---|
| Every `limit: 100, offset: 0` window as the only read | `projects-view`, `services-view`, `deployments-view`, palette | server `q`/`page`/`meta.total` (40) |
| `?view=popular\|failed` hardcoded image enum | `docker/images/filter-config.ts:21-25` | saved views (19/40) |
| 500-row global container read filtered in the browser | `service-detail-layout-inner.tsx:116-118` | `serviceId` server filter (23) |
| 300-row global log window filtered client-side | `logs-view.tsx:63-79` | scoped read + URL params (20/36) |
| Deployment query on the images list | `images-view.tsx:93,124-136` | drop; join is not the image's job (19) |
| Palette's two 100-row list loads on every layout mount | `layout.tsx:113` | `search { q, kinds }` (39/40) |
| Three fetches of the project catalogue | `limit:50/50/100` | `useShellCatalogue` (11) |
| `runtime.snapshot` prefetch on `/docker` | used for one tile | delete (17) |
| `reports` hooks / `useAnalyticsOverview` (BFF) | no producer | export view instead (26) |
| Window-derived counts (glance chips, activity trio, KPI values) | function of a 100-row window | `meta.total` or delete (40) |
| Second attention derivation (`platform-verdict` items) | disagrees with `bff.attention` | thesis projection (12/34) |
| `useMeshPeers` / `useMeshMembershipSnapshot` | competing membership reads | one roster (14) |

## 6. Behaviours, copy and defaults

| Remove | Why | Replacement |
|---|---|---|
| Deploy with no confirmation and no returned run id | `service-actions.tsx` mutates silently to a default target | confirm naming target/source/previous success (36) |
| "Redeploy latest source" menu item | duplicates primary Deploy | one deploy path (36) |
| Header rollback pair that ignores environment | `rollbackPair` filters success only | same-env rollback + `resolveRollbackTarget` (36) |
| Rollback dialog showing two ids and an age | hides env and commit | env + commit + "replaces X with Y" (36) |
| Environment rule claims (`healthGate`, `strategy`, `trafficPolicy`, replica range) as facts | `findEnvironmentById` returns no rules; the runtime never reads them | delete until the pipeline reads them (36) |
| `ENV_NAMES` gating environment membership | `environment-view.tsx:175-187,290,381`; projects can create `qa` | membership from link rows (07/22/24) |
| `collaborator.permissions` jsonb | written, read by no authz check | delete the column (38) |
| One-click device revoke | irreversible, unnamed | `ConfirmDestructive` with device name (28) |
| `markSeen` firing on inbox mount | "New" clears in the read that reveals it | explicit seen + brief (27/34) |
| Generic row verbs "Open deployments" / "Open nodes" | land on lists and dead ends | object verbs; disabled with a reason (13/34) |
| Approval detail printing a raw ISO expiry | `derive-attention-items.ts` | `formatDateTime` + `RelativeTime` (27) |
| Audit/delivery rendering their denial `Alert` before `PageHeader` | alert above the page it denies | page state after the header (27) |
| Explainer `Alert`s that are permanent | prose pretending to be status | delete both (27) |
| Session-local delivery test result | `F3-delivery.md:47-48` | persist `lastTestedAt/lastResult` (27) |
| Public `indicators` in `health.check` | leaks indicator names/messages anonymously | `{status, service, version, timestamp}` (32) |
| Public reach points / `tunnel` in `managedWebState` | answers to anyone who guesses the URL | admin-only split (32) |
| Hardcoded `v1.0.0` | wrong version on a self-hosted appliance | one build-derived constant (32) |
| "from the emailed link" | no mail transport exists | trust copy table (31/32) |
| `confirmNavigation` uncalled; dirty state never blocks | `useDirtyGuard` only `beforeunload` | draft tray + real guard (07/24) |
| `role="status"` on frame/`StatStrip`/`Freshness`/`OfflineBanner` | 48 occurrences, one voice lost | one `PageAnnouncer` (08/09) |
| `transition-all` on `Progress`/`Button`, global smooth scroll | motion without intent | tokenised transitions (03) |
| Template PWA manifest | still says "Next.js NestJS Turborepo Template" | app manifest, `start_url=/operations` (10/40) |

---

## What survives and why

Named so the next wave does not re-propose the cuts already rejected:

- **Logs are not one page.** Four mounts of one console (engine, run, service,
  container) — different scopes, same primitive.
- **Containers keep exec.** The terminal and filesystem contracts exist; only
  `resize`/`diff` are missing.
- **The environment detail route stays.** It is the editor.
- **Delivery stays a page, demoted to a tab.** A monthly setup job still needs a
  URL.
- **Analytics stays one page.** It does not become a section of Deployments.
- **Membership is a tab, capacity is a tab, admissions are inbox rows.**
- **No new saved-views page, no cursor API, no topology canvas, no canary.**
