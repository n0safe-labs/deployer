# Repository standards recheck — 2026-12-06

> Recheck of the whole Deployer product (apps, packages, tooling, docs) after
> the 2026-12-05 audit. The working tree was still carrying the feature WIP, so
> this records the gate state at the snapshot below, not a clean commit.

## Snapshot

- Branch: `rewrite-v3`.
- Head at audit start: `9f32d966b`; the tree was being committed in parallel by
  another agent during the recheck.
- Scope: 66 workspace manifests plus the Go `packages/terraform-provider`, all
  scoped `AGENTS.md` files, the root / per-app / per-package instruction files,
  and the CI workflows.

## Gates now green in the working tree

| Gate | Result |
| --- | --- |
| `bun install --frozen-lockfile` | ✅ |
| `check:self-contained` | ✅ |
| `check-contract-implementations` | ✅ 1,007 procedures, 6 deferred |
| `check-contract-errors` | ✅ 1,008 procedures |
| `check-service-surface-parity` | ✅ |
| DI graph / imports / global modules / module claims | ✅ |
| package subpath imports / repo scope / effect runtime / swarm lock | ✅ |
| `check-env` | ✅ api, web, doc |
| `check:quality-ratchet` | ✅ 2 known-red tasks |
| `check:abort-signal` | ✅ C6 ratchet, 191 known sites |
| `check:test-ratchet` | ✅ 3 known-red tasks |
| `format:check` | ✅ |
| `lint:architecture` | ✅ 2,126 files |
| `test:build` | ✅ |
| Terraform provider `go test` + `go vet` | ✅ |
| actionlint on the product workflows | ✅ |
| hosted setup e2e | ✅ 3 tests |

## What changed

- **CI now runs tests, formatting, the architecture gate and the Go provider.**
  `.github/workflows/ci.yml` gained `tests`, `architecture` and `terraform`
  jobs; `tests` runs `format:check` and `check:test-ratchet`.
- **The architecture gate works again.** `tooling/config-eslint` pins a supported
  TypeScript 6 compiler for `typescript-eslint` while the facts process keeps its
  `typescript-7-1` alias. The rule now understands Effect-layer exports.
- **DI wiring fixed** for the services that required `DockerEngine`
  (runtime deployment/database/schedules, fleet enrollment, shared swarm
  inventory) and `CoreDockerModule` exports the engine explicitly.
- **Build path aligned** with the canonical docs and Docker: tier apps expose
  `main: src/main.ts`, `build: bun run type-check`, `prod: bun src/main.ts`.
- **Lint coverage completed** for dashboard, setup, setup/ui, capabilities,
  config/env, entities; missing `lint:fix` variants added. The two meta-tooling
  config packages remain intentionally outside the self-lint graph.
- **TypeScript configs** now extend `@n0safe-labs/config-typescript` for the
  contract packages, doc app, setup e2e and config-vitest.
- **Package manifests** are private unless deliberately publishable; `@deployer/sdk`
  declares `publishConfig.access: public`; `packages/terraform-provider` is gated
  in CI.
- **Product root is self-contained**: the five `@n0safe-labs/*` scripts that
  climbed to `../../../packages`/`tooling` are gone, and the broken
  `@deployer/web` alias is now `@deployer/dashboard`.
- **Tests fixed**: Docker build-cache mock, Nest effect layer / schema codec
  timeouts, relay env selection, platform-supervisors path/start, identity push
  module wiring, orchestrator boot timeout, dashboard domain validator rename.
- **Docs and instructions aligned**: root README, `docs/README.md`, `.docs/README.md`,
  instruction `applyTo` globs, root / API / shared / contracts / dashboard / doc /
  setup AGENTS, architecture README index (orchestrator exists; 41/42/43 rows),
  architecture paths, PR/issue templates, Dependabot, Copilot setup, husky,
  turbo dead tasks, diagnostic scripts, stale probe files.

## Remaining known debt (baselined or documented)

- **Quality ratchet:** `@deployer/svc-identity#lint` and `@deployer/svc-project#lint`
  (49 pre-existing lint errors, mostly unsafe `any` from repository row shapes).
- **Test ratchet:** `@deployer/shared#test`, `@deployer/svc-node-agent#test`,
  `@deployer/svc-project#test`. The node-agent real-socket suite and the
  project service suite are red in the current WIP; the ratchet prevents new
  failures and may only shrink.
- **Abort-signal C6:** 191 pre-existing `Effect.tryPromise` blocks without an
  `AbortSignal`; the baseline records them and CI fails on new ones.
- **Hard service rule:** `makeUserService`, `makeApprovalService`,
  `makeDeploymentService` / `Ports`, `makeDeploymentExecutionWorkflow`, the
  analytics forwarding methods, and `Effect.context<…Ports>()` in the
  docker/cluster/analytics/setup controllers.
- **Node-agent hygiene:** 37 `console.*` calls and 25 `process.env.*` reads in
  business code; a scoped `AGENTS.md` is still missing for node-agent, relay,
  cli, orchestrator, contracts/setup and several packages.
- **Knip** runs but is noisy (832 unused-file findings, many Next/route false
  positives); it is not a CI gate yet.
- Historical `docs/` pages and `content-archive` still contain old paths; the
  canonical instruction files and architecture README are current.

## Verification

```bash
bun install --frozen-lockfile
bun run check:self-contained
bun scripts/check-quality-ratchet.ts
bun scripts/check-abort-signal.ts
bun scripts/check-test-ratchet.ts
bun run format:check
bun run lint:architecture
bun run test:build
(cd packages/terraform-provider && go test ./... && go vet ./...)
```
