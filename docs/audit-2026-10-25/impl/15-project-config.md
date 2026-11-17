# 15 — Project configuration & environments

## Done

- Removed the project notifications editor — `apps/web/src/app/dashboard/projects/[projectId]/configuration/configuration-view.tsx`, `apps/web/src/app/dashboard/projects/_components/configuration/ProjectConfigSections.tsx` — `NotificationConfigCard` and its two hook imports are gone; values stay stored and dormant behind `useProjectNotificationConfig` / `useUpdateProjectNotificationConfig` (`domains/project/hooks.ts:230,420`), with the restore point noted in the page comment. `rg NotificationConfigCard apps/web/src` → no match.
- Environment detail is no longer an edit dead end — `apps/web/src/app/dashboard/projects/[projectId]/configuration/environments/[environmentId]/environment-view.tsx` — copy now says "This view is read-only", and both the back link and a new "Edit in Environments" button point at the environments editor. Route and `route.info.ts` untouched.
- Paused environments get an honest Resume affordance — same file — when `env.isActive` is false the header renders a disabled `Resume` plus "Resume is unavailable until the environment update API accepts `isActive`". No control is written on the environments list, and no fake mutation was added.
- Lint: `bun lint --no-script` on the three files → 0 errors (two pre-existing `import/order` warnings in `ProjectConfigSections.tsx`, order unchanged).

## Skipped

- `ENV_NAMES` filtering (P01 sibling / proposal 39 §Destructive) — every match is outside this slice and owned by tasks 13/14: `services/[serviceId]/configuration/environment/environment-view.tsx:181-186,197-213`, `services/[serviceId]/configuration/preview/preview-view.tsx:68`, `services/[serviceId]/service-overview-view.tsx:202`, and `_utils/environment-link.ts:25`. The owned `configuration/**` and `environments/**` trees contain no `ENV_NAMES` or fixed env list (`rg` → no match); the project list already drives both the environment table and the service×environment matrix here, so a custom `qa` is created/saved on this surface. The Variables/Previews selectors need the service-slice change.
- Consolidating duplicate Save buttons — on this page each card writes a different endpoint (`general`, `deployment`, `security`, `resource`, `contracts`) and has exactly one Save, as proposed in 39 §Settings ("independent card saves"). The actual duplicate saves are service config: three in `services/[serviceId]/configuration/general/general-view.tsx:264,416,480` and two in `.../environment/environment-view.tsx:294,705` — tasks 13/14, not editable here.
- Deleting the read-only environment route / moving it under `/environments/:envId` — route cut is wave 2 and forbidden here.
- Pause/Resume write path — the update contract still omits `isActive` (`packages/contracts/project/modules/project/environments/update.ts`); API changes are forbidden.

## Risks

- Reviewer: confirm the disabled `Resume` reads as an API gap, not a permission problem; it only appears when the stored environment is paused.
- The removed notifications card leaves `useProjectNotificationConfig` unimported in the UI; if lint starts flagging unused exports, keep the hooks (they are the dormant storage path) rather than deleting the endpoints.
- `ProjectConfigSections.tsx` still carries the pre-existing `@deployer`/`@n0safe-labs` import-order warning; not reformatted to keep the diff to deletion.
