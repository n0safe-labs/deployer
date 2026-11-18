# R2 — projects / services route cut

## Deleted
- `projects/[projectId]/configuration/**` (page, route.info) — replaces by settings.
- `projects/[projectId]/{dependencies,deployments,domains,secrets}/**` (7 views, 1 table, 2 dialogs, 2 utils + tests).
- `services/[serviceId]/{monitoring,previews,deployments,configuration/preview}/**`.
- Orphaned by the cut (no surviving importer): `[projectId]/_hooks/{use-project-detail,use-project-filters}.ts`,
  `[projectId]/_models/project-filters-schema.ts`, `[projectId]/_utils/dependency-topology{,.test}.ts`.

## Created / moved
- `git mv` `configuration/environments/[environmentId]/` → `environments/[environmentId]/`
  (route now `AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId`). Kept as the editor surface.
- `git mv` `configuration/{page.tsx,configuration-view.tsx}` → `settings/{page.tsx,settings-view.tsx}`
  (component `DashboardProjectSettingsView`), new `settings/route.info.ts` (`...ProjectIdSettings`).
  Config cards stay in `projects/_components/configuration/`; only import paths changed.
- `git mv` service `deployments/_components/deployment-logs-viewer{,.states.test}.tsx` and
  `deployments/_utils/deployment-logs{,.test}.ts` → `services/[serviceId]/logs/…`, because the
  surviving Logs tab renders them (rule 8: keep shared components).

## Tabs / links updated
- Project nav: Overview | Services | Deployments | Environments | Settings | Team. Deployments points at
  `AuthDashboardDeployments` with `?project=`; layout active-map now `settings`/`team`; header Settings button → settings route.
- Project overview: “Dependency graph” → Services (the list already renders `ServiceDependencyGraphPanel`);
  “All deployments” → global `/dashboard/deployments?project=`.
- Service nav: Overview | Deployments | Configuration | Logs. Deployments → `AuthDashboardDeployments?service=`;
  `ServiceSection` union reduced to the four tabs; configuration sub-nav drops “Previews”.
- Service overview “All deployments” and service config/env “Deploy” → global deployments with `?service=`;
  service config/env “Config” → new environments editor route.
- Service/project layout metadata descriptions updated (no monitoring/domains).

## Could not do
- Did not touch `projects/_components/{domains,dependencies}/**` (outside owned paths) — now orphaned; delete or
  reuse for the project-settings domains section.
- `[projectId]/_models/types.ts` was already orphaned before this cut; left alone.
- No graph view on the services list (`?view=graph`); the graph panel is rendered unconditionally today.
- Environments list has no row link to `environments/[environmentId]` (pre-existing); the editor is reachable
  from service configuration → Config.

## Coordinator must fix
1. `dr:build` (routes/index.ts is stale; new names above do not exist yet).
2. Global deployments route needs the query contract used by the new links — add to
   `apps/web/src/app/dashboard/deployments/route.info.ts`:
   `search: z.object({ project: z.string().optional(), service: z.string().optional() })`.
3. 308s for: `/dashboard/projects/[id]/{configuration,deployments,dependencies,domains,secrets}`,
   `…/configuration/environments/[envId]` → `/environments/[envId]`,
   `…/services/[id]/{monitoring,previews,deployments,configuration/preview}`.
4. Cross-area imports of deleted routes: `dashboard/_components/{activity-feed,attention-link}.tsx`,
   `dashboard/deployments/_components/deployments-table.tsx`, `projects/_components/CreateService.flow.ts`
   (`...ServicesServiceIdDeployments`), `projects/projects-view.tsx` (`...ProjectIdConfiguration`).
