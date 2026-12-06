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
| Docs/AGENTS accuracy | **partial** — root, service anatomy, 16-web-data and doc AGENTS fixed; `apps/api`/`shared` and 17 are user WIP |
| Live acceptance | **green for the core** — see [`live-acceptance-2026-12-06.md`](live-acceptance-2026-12-06.md) |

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

The parser gap is closed: the six remaining entries are deliberate
external/deferred surfaces in the script's allowlist, not CI failures.

### 2. Lint coverage is partial (dashboard blocked)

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

Fixed: root `AGENTS.md` (dashboard paths), `docs/architecture/05-service-anatomy.md`
(source-run build, no `app.config.ts`/`scripts/build.ts`/`apps/api/services`),
`docs/architecture/16-web-data.md` (marked legacy, points at the dashboard),
`apps/doc/AGENTS.md` (doc compose service), and per-workspace AGENTS for
`orchestrator`, `node-agent`, `relay`, `packages/contracts/setup` and
`packages/contracts/orchestrator`.

Still user WIP, so not edited here:

- `apps/api/AGENTS.md` — service count/names, contract packages and
  `.use(EffectContextOf)` are stale.
- `apps/api/shared/AGENTS.md` — still teaches `make<X>(deps)` factories.
- `docs/architecture/17-console-contracts.md` — the dashboard rewrite will decide
  its final primitives.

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

1. **Done.** Make the contract guard green (missing procedures or checker).
2. **Done except the dashboard.** Lint configs/scripts are in every package and
   `apps/setup`; the dashboard's config rides with its uncommitted rewrite.
   The missing Nest/Effect presets remain.
3. **Open.** Convert service-rule debt in files the current work already touches.
4. **Done.** Decide the single build path and align scripts + docs.
5. **Done for the clean pages.** Update the stale AGENTS/docs pages (the
   user-WIP ones remain).
6. **Done.** Add per-workspace AGENTS for `orchestrator`, `node-agent`, `relay`,
   `packages/contracts/setup` and `packages/contracts/orchestrator`.
