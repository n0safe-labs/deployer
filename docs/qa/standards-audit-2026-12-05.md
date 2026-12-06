# Repository standards audit — 2026-12-05

> Read-only audit of `rewrite-v3` against the current root/per-app `AGENTS.md`,
> `docs/architecture/service-implementation-rule.md`, the contracts rules and the
> console contracts. Paths below are the evidence; no source was changed by the
> audit itself.

## Status summary

| Area | Status |
| --- | --- |
| BFF/dashboard contract composition parity | **fixed** (`scripts/check-service-surface-parity.ts`) |
| `@deployer` package subpath exports | **fixed** for Gitea/Bitbucket/log-drain; script passes |
| Table ownership for provider webhook tables | **fixed** (`gitea_*`, `bitbucket_*`, `gitlab_webhook_events`) |
| Contract implementation guard | **fixed** — parses nested/aliased routers; 1,007 procedures covered; 6 external/deferred warnings |
| Workspace lint coverage | **partial** — contracts-common, provider-schema, entities, capabilities, config/env and `apps/setup` enabled; `apps/dashboard` is blocked on its uncommitted rewrite |
| Hard service-implementation rule | **debt** — pre-existing `make*` / `Ports` / `Effect.context` |
| Build path | **fixed** — tier apps run from source; `build` is the type-check gate |
| Docs/AGENTS accuracy | **drift** — many pages still describe `apps/web` / the monolith |

## Critical findings

### 1. Contract implementation guard (fixed)

The guard now understands inline/nested routers, re-export aliases and local leaf
procedures. It covers 1,007 procedures with no undeclared bindings; six
deliberately external/deferred procedures are warnings: setup `getPreflight`
(served by `apps/setup`) and the contract-only group-access grant surface.
Historical examples of the drift it caught:

- `bffContract.access.*` procedures missing;
- `setupContract.getPreflight`, `fleetServiceContract.ingress.routes`,
  `groupAccessContract.*`, `groupSettingsContract.*` missing;
- `serviceContract.deployHook.*`, `setupSessionContract.session.*` and
  `orchestratorContract.upgradePlan` undeclared.

Some entries look like parser drift caused by the new `setup`/`orchestrator`
contract packages, but the CI gate is still red. Either the missing procedures
or the checker must be corrected before the branch can pass CI.

### 2. Lint coverage is incomplete

`packages/contracts/common`, `packages/utils/provider-schema`,
`packages/contracts/entities`, `packages/capabilities`, `packages/config/env` and
`apps/setup` now have the standard scripts/config and pass lint. Measured
pre-existing violations were capabilities 38, config/env 24 and
contracts/entities 161 (149 zod-v4 deprecations); all are now zero.

`apps/dashboard` is the remaining gap, and it is **deliberately uncommitted**:
the working tree contains an in-progress rewrite of the whole app (hundreds of
modified and untracked files), so a lint-only commit cannot be separated from
that work without taking ownership of it. The lint config/scripts are prepared
in that working tree and the app passes once the rewrite lands; until then
`turbo lint` skips it, so CI stays green. `apps/setup/ui` is likewise entirely
untracked WIP.

The orchestrator also omits the Nest/Effect lint presets; `bff`, `runtime` and
`node-agent` omit `effectConventions`.

### 3. Hard service rule debt

**One-class-per-file:** fixed in wireguard, deployment ports, service-health and
secret-inventory. The remaining pre-existing debt uses banned service shapes:

- `makeUserService` (`identity/.../user.service.ts`),
  `makeApprovalService` (`identity/.../approval.service.ts`),
  `makeDeploymentService` / `Ports` (`runtime/.../deployment.service.ts`),
  `makeDeploymentExecutionWorkflow`;
- 20 forwarding methods in `analytics.service.ts`;
- `Effect.context<XPorts>()` in docker/cluster/analytics/setup controllers.

The rule says a file touched by a change that still has the pattern must be
converted in the same change. The current WIP touches several of these files.

### 4. Build path (fixed)

Tier apps now expose `main: src/main.ts`, `prod: bun src/main.ts` and
`build: bun run type-check`; production Docker already runs source. The normative
service-anatomy doc was updated to match. No bundled tier artifact remains.

### 5. Docs/AGENTS drift

Examples:

- `apps/api/AGENTS.md` still says one BFF + five services, omits
  `orchestrator`/`setup`/`node-agent` contracts, claims
  `@deployer/contracts-entities` is deleted, and describes `.use(EffectContextOf)`
  which no controller uses.
- `apps/api/shared/AGENTS.md` still teaches `make<X>(deps)` factories, which the
  root rule bans.
- `docs/architecture/05-service-anatomy.md` is marked normative but references
  `apps/api/services/*`, `app.config.ts`, `scripts/build.ts`, raw `tsc`/`eslint`.
- `docs/architecture/16-web-data.md` and `17-console-contracts.md` describe
  `apps/web` / `DataTableShell` / PPR that the dashboard no longer uses.
- Root `AGENTS.md`, `.husky/pre-commit` and `apps/doc/AGENTS.md` contain stale
  paths/versions.

## Compliant workspaces

Reference-quality / no blocking findings:

- `apps/api/tier/health`
- `packages/auth`, `packages/contracts/{bff,fleet,health,identity,node-agent,orchestrator,project,runtime}`
- `packages/database`, `packages/effect/*`, `packages/environment`,
  `packages/events`, `packages/mesh/*`, `packages/nest/{effect,mesh,schema}`,
  `packages/node-state`, `packages/node/agent-container`,
  `packages/platform-supervisors`, `packages/rate-limit`, `packages/release`,
  `packages/routing/declarative`, `packages/service-client`,
  `packages/supervision`, `packages/system-metrics`,
  `packages/transport/orpc`, `packages/ui`

## Remediation order

1. Make the contract guard green (missing procedures or checker).
2. Add lint configs/scripts to the eight workspaces, then enable the missing
   Nest/Effect presets.
3. Convert service-rule debt in files the current work already touches.
4. Decide the single build path and align scripts + docs.
5. Update the stale AGENTS/docs pages.
6. Add per-workspace AGENTS for `orchestrator`, `node-agent`, `relay`,
   `packages/contracts/setup` and `packages/contracts/orchestrator`.
