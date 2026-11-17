# Delete list — what goes, in what order

Deletion is the cheapest change in this programme and the one most likely to
regress: a removed route needs a redirect, a removed action needs “not available
yet” in the same release, and a removed component needs its last importer gone.
This page consolidates every deletion proposed across the 30 slices.

**Rules**

1. Routes are deleted with a 308 to the target, ordered specific → general, one
   hop. No chain.
2. An operation without an endpoint is removed or disabled in the same change as
   its copy. Never leave a button that toasts success.
3. A dead file is deleted only after `rg` shows no import; the proposals name the
   counts, re-check at implementation time.
4. Tests for a deleted surface are deleted with it. A test that keeps a dead state
   alive is a false green.
5. Deletions that change a permission surface (provider admin, account) land with
   the new gate, not before it.

## A. Routes removed or merged

| Route | Action | Redirect / owner |
|---|---|---|
| `(app)/page` (marketing landing) | delete + group | `/` = session router (47, 49) |
| `/auth/signup` | delete | `/auth/signin` (server has `disableSignUp`) |
| `/auth/me` | delete | `/settings/account` |
| `/dashboard/cluster` | delete | `/nodes?tab=membership` |
| `/dashboard/nodes/capacity` | delete | `/nodes` (capacity column + node tab) |
| `/dashboard/nodes/diagnostics` | delete | `/nodes` (dissolved) |
| `/dashboard/network` index | rewrite | `/network` = Reachability |
| `/dashboard/network/ingress` | delete | `/network` |
| `/dashboard/network/mesh` | delete | `/nodes?tab=membership` |
| `/dashboard/network/dns` | keep | `/network/dns` (zones + providers) |
| `/dashboard/network/domains` | delete | project Settings → Domains |
| `/dashboard/admin/providers/**` | delete pages | `/settings/integrations` (Git) · `/network/dns?tab=providers` (DNS); keep OAuth callbacks |
| `/dashboard/docker/networks` | merge | `/docker/storage?kind=networks` |
| `/dashboard/docker/volumes` | merge | `/docker/storage?kind=volumes` |
| `/dashboard/docker/shell` | delete | `/docker` (no PTY contract) |
| `/dashboard/projects/[id]/configuration` | merge | `/projects/[id]/settings` |
| `/dashboard/projects/[id]/configuration/environments/[envId]` | move | `/projects/[id]/environments/[envId]` |
| `/dashboard/projects/[id]/deployments` | merge | `/deployments?project=` |
| `/dashboard/projects/[id]/dependencies` | merge | `/projects/[id]/services?view=graph` |
| `/dashboard/projects/[id]/domains` | merge | `/projects/[id]/settings` |
| `/dashboard/projects/[id]/secrets` | delete | `/projects/[id]/settings` (nothing stored) |
| `…/services/[id]/monitoring` | delete | `…/services/[id]` (overview) |
| `…/services/[id]/previews` | delete | `/deployments?service=` |
| `…/services/[id]/configuration/preview` | delete | — (pipeline ignores it) |
| `…/services/[id]/deployments` | merge | `/deployments?service=` |
| `/dashboard/settings/approvals` | delete | `/operations?type=approval` |
| `/dashboard/settings/audit` | move | `/operations/audit` |
| `/dashboard/settings/maintenance` | delete | disk → `/docker`, retention → env/service |
| `(internal)/~offline` | delete | no worker exists; offline becomes an in-shell banner |
| `sw.ts` + `service-worker.test.ts` + serwist deps | delete | no registration; push settings removed in the same release |

New routes are listed in `REDESIGN.md`; this page is only about removal.

## B. Capabilities removed because the API does not exist

| Capability | Where | What replaces it |
|---|---|---|
| Create container | Docker containers | CTA absent until `containers.create` lands |
| Pull / tag / push / export / remove image | Docker images | Remove + prune + pull returned in that order once contracts exist; tag/push/export absent |
| Synthetic pull progress | Docker images | Deleted with the actions; real progress when `images.pull` lands |
| Container shell / PTY | Docker shell | Route deleted; exec history is a later feature |
| Volume file browser | Docker volumes | Tab deleted (the entity never carried files) |
| Project secrets tab | Project | Deleted; provider refs remain on service provider config |
| Project notifications editor | Project config | Hidden until a transport exists; Delivery console is the real surface |
| Maintenance page + retention editor | Settings | Disk in Docker, retention in env/service, auto-cleanup only if a sweep exists |
| Project dependencies page | Project | Services graph view with add/remove (API exists, unused) |
| Project domains tab | Project | Project Settings → Domains |
| Provider token rotation | Providers | Absent until replace-token endpoint; expired token currently dead-ends |
| DNS record edit | Cloudflare records | Restricted to A/AAAA/CNAME/TXT until `updateRecord`; no delete-then-create |
| Lane "soft off" | Ingress | One "Tear down" (typed) until `enabled`/`pause` exists |
| Account email change promise | Settings | Corrected copy; email change is not supported until API exists |
| Invitation email ("sent", "check your inbox") | Team/users | Copy-link only; no mail transport |
| Sign-up | Auth | Deleted; admin creates or invites |
| Passwordless magic link | Auth | Not proposed until mail transport exists |
| 2FA "Enable" button | Account | Removed until TOTP enrolment API is wired |
| Alerts / digest / escalation | Operations | Absent until evaluator + events + scheduler exist |
| Scheduled deploys / calendar | Deployments | No `scheduledAt`; do not render a fake future |
| Remote topology map | Nodes | Deleted; list is honest, position unknown |
| Offline read-only page | Public | Deleted; in-shell offline banner + allow-listed reads |

## C. Files and components to delete

### Design system (~900 lines, 2 primitives → 1)
- `apps/web/src/assets/css/tailwind.css` (95 lines, never imported),
  `apps/web/src/assets/css/tw-animate.css` (625 lines; the patched package is the
  imported one).
- `apps/web/src/components/ui/button.tsx`, `spinner.tsx` (one import each → package).
- `components/dashboard/DashboardLoadingSkeleton.tsx` (0 consumers),
  `PageStates.tsx` `PageLoadingState` (0), `status.tsx` `StatusMetric` (0),
  `DashboardSidebarSkeleton.tsx`.
- `app/dashboard/_components/panel.tsx` once `Card data-surface="inset"` exists.
- 7 unused shadcn primitives (`accordion`, `alert-dialog`, `form`, `radio-group`,
  `scroll-area`, `slider`, `toggle-group`).
- Tokens with zero consumers: `--radius-2xl/3xl/4xl`, `--font-serif`,
  `--shadow-{x,y,blur,spread,opacity,color}`, `--table-{row,head}-height`.

### Status / colour (6 vocabularies → 1)
- `statusToneClasses`, `statusToneFrom`, `StatusMetric`, `STATUS_VARIANT`.
- `EnvTone`/`envToneClasses`/`envDotClasses`, `ENV_META`, `ENV_EDGE_COLORS` +
  hash fallback.
- `layerTone` + the pull-layer colour map, `LEVEL` colour fields, `TONE_DOT`.
- 142 raw palette sites across 35 files (log/terminal allow-list), the amber
  reconnect banner.

### Forms (4 stacks → 1)
- RHF `form.tsx`, `react-hook-form`, `@hookform/resolvers`, `use-simple-form.ts`
  (after provider migration).
- Four field forks (`settings/node/field`, `docker/form-primitives`,
  `docker/text-field`, `providers/text-field`).
- Duplicate Save buttons (General ×3, Variables ×2), `GeneralConfigCard` form body,
  `/auth/me` profile form, silent disabled role submit, commit-on-change role
  select.

### Lists / tables (vendored layer → one shell)
- `vendor/.../data-table/` (30 files), `exceljs` (both packages),
  `use-docker-data-table.ts` (keep `sortAndPage`), `deployment-view-state`
  filters/columns, persisted filters/columns.
- 7 fake `sticky top-0` headers, 4 nested `overflow-x-auto` wrappers, project sort
  `<Select>`, duplicate deployment/domain/allocation tables.

### Shell / navigation (4 label sources → 1)
- `NodeScopePicker`, `NodeScopeProvider`/`node-context`, rail search button,
  `pathLabels`, `SHORTCUT_ROWS`/`GO_TO_BINDINGS`, `SettingsNav` hand list,
  `DashboardSidebarSkeleton`, nested `<main>` in `SidebarInset`.
- Duplicate shells: `MainNavigation`, `SessionHydrationProvider` (landing),
  `AdministratorsOnly` private main/h1 (appliance).

### States (two vocabularies → one)
- `PageSkeleton` header bones (rename body to `ContentSkeleton`),
  `PageLoadingState`, `PageErrorState`, `QueryErrorBoundary` mount,
  `NoAccess` + root 404 + node 404 trio, `(internal)/~offline`, `setup/loading.tsx`
  spinner, duplicate `loading.tsx` bodies, `role="status"` defaults on 9 primitives.

### Nodes / cluster
- `fleet-topology-panel`, `fleet-latency-map` (fabricated coordinates + healthy
  markers), `cluster-view` + `cluster-nodes-table` + `fleet-workloads-panel` +
  `swarm-event-feed-panel`, `cluster-summary` (extract arithmetic first),
  `node-presence.ts`, `node-engine-state.ts`, `NodeCapacityCards` inline editor,
  `NodesNav`, the “API does not exist” banner sentence.

### Docker
- Create-container UI + 14 stage/hook files (keep model/test/validation),
  image action buttons + `queueImageOp` + `use-pull-scan-flow` progress, logs
  `events`/`all` source, volume Files tab, image URL `page/pageSize`,
  `docker-modal-quick-actions`, five `85vh` overrides, orientation paragraph.

### Projects / services / deployments
- Project secrets/dependencies/domains/configuration pages; env detail read-only
  page (replaced by editor); “Type” column, `ENV_NAMES` filtering, “Real state”
  dependency mode, project-scoped `VariableTemplatesCard`, notifications editor.
- Service monitoring/previews/preview-config routes, Events tab, duplicate
  `loading.tsx` chrome, list `StatStrip`, client-side project filter.
- Four deployment tables, `selectedId`/`rows[0]`, duplicated filter bars,
  deployment log copy in service Logs, “Activity” labels.

### Settings / operations / auth / setup / public
- Maintenance page + util/test + `ENFORCED_RETENTION_FIELDS`/`NOT_ENFORCED_LABEL`;
  node identity block; `/auth/me`; three admin gates; one-click role delete and
  2FA disable.
- Approvals route and its nav entries; project notifications card; push card
  counters.
- Signup page/schema/route; `/auth/me`; regex error hints; `revalidateAll` action;
  three token readers (replace with one).
- Second setup host, 16px spinner, duplicate failure alerts, `PostSetupHints` +
  hint API, false success toast, phantom `'complete'`, `v1.0.0`/jargon/`&apos;`.
- Landing group/nav/session provider, `/~offline`, service worker + serwist,
  landing palette/hardcoded LED map, unconditional 404 “Back to dashboard”.

## D. Duplicates collapsed to one

| Concept | Today | Target |
|---|---|---|
| Confirmation dialog | 6 implementations | `ConfirmDestructive` (levels: none/consequence/typed) |
| Log console | 3 toolbars/consoles, 2 palettes | `LogConsole` + `LogToolbar` |
| Relative time | 4 renderers | one `formatRelative`/`RelativeTime` |
| Bytes / duration / percent | 4 / 2 / ad-hoc | one formatter per unit |
| Status vocabulary | 2 tables + 3 env maps | one semantic module |
| Node presence | 3 calculators, 2 thresholds | `node-status.ts` |
| Node identity | 4 formats | `nodeIdentity()` |
| Nav labels | 4 sources | `routes/labels.ts` |
| Surface primitive | `Card` + `Panel` | `Card` (+ inset variant) |
| Table shell | vendored + bespoke | `DataTableShell` |
| Charts | local + near-duplicate purples | `ChartFrame` + `Series` |
| 404 / no-access | 3 surfaces | one (`mode="hidden"`) |
| Error surfaces | 4 | 3 (route / inline / unavailable) |
| Pre-PPR loaders | 9 | 0 |

## E. Order and risk

1. **Copy and false claims first** (no code risk): “Invitation sent”, “queued”,
   “Turn off”, “not enforced yet”, “API does not exist”, ticket IDs.
2. **Fake operations next**, shipping “not available yet” in the same change:
   Docker create/image ops, invite mail, maintenance, project secrets.
3. **Dead code after the primitives land**: `Panel` after `Card` inset, RHF after
   TanStack migration, vendored table after `DataTableShell`, field forks after
   `FormField`.
4. **Routes last**, after their target exists and with redirects: cluster, network,
   docker storage/shell, project tabs, settings approvals/audit/maintenance,
   auth signup/me, landing.
5. **Permission-sensitive deletions** (provider admin pages, `/auth/me`, account
   controls) land with the replacement gate in the same release.

Largest single win: the design-system cleanup (~900 lines, 6 colour vocabularies →
1, 5 confirm frames → 1). Largest behavioural win: removing the fake Docker
operations and the fake map. Largest structural win: 27 fewer routes.
