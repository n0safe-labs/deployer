# R1 — Nodes & Network route cut

## Deleted (58 files)

- `apps/web/src/app/dashboard/cluster/**` (13: page, layout, route.info, view, 6
  `_components`, 2 `_utils` + guard test, `cluster.states.test.tsx`)
- `dashboard/network/ingress/**` (4) · `network/mesh/**` (4) · `network/domains/**` (12)
- `dashboard/nodes/capacity/**` (8) · `nodes/diagnostics/**` (10)
- Network components only those routes used: `doors-table`, `lane-cards`,
  `mesh-members-table`, `public-edge-panel`, `use-can-manage-network`,
  `use-network-action`. Kept `copy-button` (nodes + projects), `exposure-card`,
  `join-paths-card`, `dns-records-table`, `ingress-query-state`, `network-copy`.
- `nodes/_components/confirm-dialog.tsx` (only the capacity page used it).

## Kept / edited

- `network/_components/network-nav.tsx`: Reachability + DNS only.
- `network/network-view.tsx`: dropped the Ingress and Mesh links (cards stay,
  read-only); DNS link kept. `network/_components/node-network-card.tsx`: same
  (no Mesh link). `network/layout.tsx`: comment.
- `nodes/_components/nodes-nav.tsx`: single Fleet entry, no pending badge, hides
  unless `pathname === /nodes`. `nodes/layout.tsx`: comment.
- `nodes/_utils/node-lifecycle-guard.ts`: `quorumInfo` inlined (4 lines) instead of
  importing `cluster/_utils/node-change-guard`; the cluster copy is gone.
- Tests: `network.states.test.tsx` (ingress/mesh/domains cases removed),
  `nodes.states.test.tsx` (capacity/diagnostics cases removed).
- Prose pointing at the dead page: "Nodes → Capacity & admissions" → "Nodes →
  Capacity" in `node-config-tab.tsx`, `node-overview-tab.tsx`.

## Not done

- No `dr:build`, type-check or tests. `routes/index.ts` still imports the six
  deleted `route.info` files and `components/dashboard/navigation.ts` still lists
  them.
- No redirects.

## Coordinator

- Run `dr:build`: it drops the six route modules and their names.
- Redirects: `/dashboard/cluster` (already in `middlewares/WithLegacyRedirects.ts`)
  → `/dashboard/nodes?tab=membership`; ingress → `/dashboard/network`; mesh →
  `/dashboard/nodes?tab=membership`; domains → project settings; capacity and
  diagnostics → `/dashboard/nodes`.
- Cross-area links still importing the deleted routes: `dashboard/_components/`
  {`attention-link`, `onboarding-checklist`, `quick-actions`}, `dashboard/settings/settings-view.tsx`,
  `dashboard/admin/providers/**`, `dashboard/projects/_components/steps/StepDomains.tsx`,
  `dashboard/projects/[projectId]/services/[serviceId]/configuration/network/network-view.tsx`,
  `app/manage/web-app/web-app-view.tsx`, `components/dashboard/navigation.ts`.
- Mesh roster now has no page until the Membership tab exists on `/nodes`.
