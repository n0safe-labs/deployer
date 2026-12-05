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
| Contract implementation guard | **red** — 181 disagreements on the WIP contract surface |
| Workspace lint coverage | **partial** — contracts-common and provider-schema enabled; 6 workspaces still gap |
| Hard service-implementation rule | **debt** — pre-existing `make*` / `Ports` / `Effect.context` |
| Build path | **contradiction** — tier apps bundle `dist` while Docker runs source |
| Docs/AGENTS accuracy | **drift** — many pages still describe `apps/web` / the monolith |

## Critical findings

### 1. Contract implementation guard is red

`scripts/check-contract-implementations.ts` reports 188 remaining missing/undeclared
procedures across the WIP contracts. The seven Bitbucket BFF procedures were
implemented after the first audit pass, but the rest remain. Examples:

- `bffContract.access.*` procedures missing;
- `setupContract.getPreflight`, `fleetServiceContract.ingress.routes`,
  `groupAccessContract.*`, `groupSettingsContract.*` missing;
- `serviceContract.deployHook.*`, `setupSessionContract.session.*` and
  `orchestratorContract.upgradePlan` undeclared.

Some entries look like parser drift caused by the new `setup`/`orchestrator`
contract packages, but the CI gate is still red. Either the missing procedures
or the checker must be corrected before the branch can pass CI.

### 2. Lint coverage is incomplete

`packages/contracts/common` and `packages/utils/provider-schema` now have the
standard scripts/config and pass lint. These still have no `eslint.config.ts`
and no `lint`/`lint:fix` scripts, so `turbo lint` skips them:

- `apps/dashboard`
- `apps/setup`
- `apps/setup/ui`
- `packages/capabilities`
- `packages/config/env`
- `packages/contracts/entities`

Measured pre-existing violations before enabling: capabilities 38 errors, config/env 24, contracts/entities 161 (149 zod-v4 deprecations).

The orchestrator also omits the Nest/Effect lint presets; `bff`, `runtime` and
`node-agent` omit `effectConventions`.

### 3. Hard service rule debt

Pre-existing code still uses banned forms:

- `makeUserService` (`identity/.../user.service.ts`),
  `makeApprovalService` (`identity/.../approval.service.ts`),
  `makeDeploymentService` / `Ports` (`runtime/.../deployment.service.ts`),
  `makeDeploymentExecutionWorkflow`;
- 20 forwarding methods in `analytics.service.ts`;
- `Effect.context<XPorts>()` in docker/cluster/analytics/setup controllers;
- multi-class files: `wireguard.service.ts`, `deployment.ports.ts`,
  `service-health.ts`, `secret-inventory.service.ts`.

The rule says a file touched by a change that still has the pattern must be
converted in the same change. The current WIP touches several of these files.

### 4. Build path contradiction

Tier apps expose `build` (bundle), `main: dist/main.js`, `prod: bun dist/main.js`
while `apps/api/shared/AGENTS.md` says “run from source, do not bundle” because
bundling breaks Nest DI. Production Docker runs `bun run start` on source. Pick
one path and update the docs/scripts together.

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
