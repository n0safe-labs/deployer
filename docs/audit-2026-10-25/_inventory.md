# Inventory — what the audit covers

Single shared map so the 15 slices agree on names and paths. If a file moves,
fix the map in the same change.

## Routes (`apps/web/src/app`)

| Area | Pages | Path prefix |
|---|---|---|
| Command center | 1 | `dashboard` |
| Nodes | 3 | `dashboard/nodes`, `nodes/capacity`, `nodes/diagnostics`, `nodes/[nodeId]` |
| Cluster | 1 | `dashboard/cluster` |
| Network | 5 | `dashboard/network/{,dns,domains,ingress,mesh}` |
| Admin providers | 8 | `dashboard/admin/providers/**` |
| Docker / node engine | 9 | `dashboard/docker/{,activity,containers,images,logs,networks,shell,volumes}` |
| Projects | 9 | `dashboard/projects`, `projects/[projectId]/{,team,environments,configuration,configuration/environments/[environmentId],dependencies,deployments,domains,secrets}` |
| Services | 12 | `dashboard/projects/[projectId]/services/**` (detail + configuration/{general,environment,network,preview,provider} + deployments, logs, monitoring, previews) |
| Deployments | 1 | `dashboard/deployments` |
| Analytics | 1 | `dashboard/analytics` |
| Settings | 9 | `dashboard/settings/{,account,approvals,audit,maintenance,node,roles,secrets,users}` |
| Auth | 7 | `auth/{signin,signup,forgot-password,reset-password,verify,error,me}` |
| Onboarding | 4 | `setup`, `invite`, `device`, `manage/web-app` |
| Internal | 3 | `(internal)/middleware/error/{env,healthCheck}`, `(internal)/~offline` |
| Public landing | 1 | `(app)/page.tsx` |

## Shared components (`apps/web/src/components`)

| File | Role |
|---|---|
| `dashboard/PageHeader.tsx` | Page title block + **`PageFrame`** (the PPR fallback) |
| `dashboard/_components/panel.tsx` (route-local) | Command center surface language |
| `dashboard/StatStrip.tsx` | Inline label/value figures (no KPI cards) |
| `dashboard/status.tsx` | `StatusBadge`, `StatusDot`, tone tokens, `statusToneFrom` |
| `dashboard/PageStates.tsx` | `PageLoadingState`, `PageErrorState` |
| `dashboard/Skeletons.tsx` | `PageSkeleton`, `TableSkeleton`, `LineSkeleton` |
| `dashboard/EmptyState.tsx` | `EmptyState`, `FilteredEmptyState` |
| `dashboard/DashboardSidebar*.tsx` | Rail, live rail loader, static shell |
| `dashboard/DashboardBreadcrumbs*.tsx` | Breadcrumbs (client-only loader + live) |
| `dashboard/command-palette*.tsx` | ⌘K palette + store |
| `dashboard/keyboard-shortcuts.tsx` | Global shortcuts |
| `dashboard/SectionNav.tsx` | Section tab strip (URL-synced) |
| `dashboard/MeshPulse.tsx` | Node spine (command center + cluster) |
| `dashboard/SidebarProjectTree.tsx` | Projects under Workloads in the rail |
| `dashboard/SidebarUserMenu.tsx`, `HeaderLiveStatus.tsx`, `node-scope-picker.tsx`, `impersonation-banner.tsx`, `SearchTrigger.tsx`, `freshness.tsx`, `ScopeLabel.tsx`, `env-badge.tsx` | Shell pieces |
| `error/*` | `ErrorBoundary`, `QueryErrorBoundary`, `NoAccess`, fallbacks |
| `loading/AppLoadingScreen.tsx` | (Pre-PPR screen; root loading now returns null) |
| `setup/*` | Post-setup hints |
| `account/*` | Settings/account cards |
| `auth/*` | Role gates |
| `atomics/*` | Logs/terminal organisms |

## Data layer (for context only)

`apps/web/src/domains/<domain>` holds `endpoints.ts`, `hooks.ts` (TanStack
`use…` / `use…Suspense`), `invalidations.ts`. Pages prefetch via
`page({ loader })` in `lib/server/loader.tsx`; the contract for failures is
`lib/server/query.ts`.

## Conventions the audit holds the UI to

- **PPR**: `page({ fallback })` renders `PageFrame` — the real header, not bones.
  The shell must show the page's frame; only data components suspend.
- **No top KPI strip** (`apps/web/AGENTS.md`): figures sit next to the section
  they explain, as `StatStrip` or inline rows. Executive overview excepted.
- **One status vocabulary**: `StatusBadge`/`StatusDot` with `status-*` tokens;
  never raw palette steps or colour alone.
- **One page header**: `PageHeader` (eyebrow / title / description / actions).
- **One state vocabulary**: `PageLoadingState`, `PageErrorState`, `EmptyState`,
  `TableSkeleton`, `PageSkeleton`.
- **Tokens**: shared UI package (`@n0safe-labs/ui`) for colour, type, radius,
  motion; `font-display` = Space Grotesk, body = Geist, mono = JetBrains Mono.
- **Routing**: declarative `*.Link` route components; no hardcoded `href`.

## Known context (do not re-report as a new discovery)

- The dev stack is not onboarded in this environment; runtime-only claims are
  tagged `[runtime]`.
- `app/loading.tsx` returns `null` on purpose (PPR boundary, not a screen).
- `usePathname` consumers in the shell are browser-only (`ssr: false`) on purpose.
- `analytics/loading.tsx` was removed; the page's own frame covers it.
- Next 16.4.6 with `cacheComponents`; `export const instant = false` is not used.
