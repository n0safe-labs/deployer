# Repository standards recheck — 2026-12-06

> Recheck of the whole Deployer product (apps, packages, tooling, docs) after
> the 2026-12-05 audit, followed by a 2026-12-07 debt pass that closed the test
> ratchet. This records the gate state in the working tree at each snapshot.

## Snapshot (2026-12-07 follow-up)

- Branch: `rewrite-v3`.
- Head: `afdf1c336`; the 2026-12-07 fixes are in the working tree.
- Scope: 66 workspace manifests plus the Go `packages/terraform-provider`, all
  scoped `AGENTS.md` files, the root / per-app / per-package instruction files,
  and the CI workflows.

## Gates green in the working tree (2026-12-07)

| Gate | Result |
| --- | --- |
| `bun install --frozen-lockfile` | ✅ |
| `check:self-contained` | ✅ |
| `check-contract-implementations` | ✅ 1,009 procedures, 5 deferred |
| `check-contract-errors` | ✅ 1,008 procedures |
| `check-service-surface-parity` | ✅ |
| DI graph / imports / global modules / module claims | ✅ |
| package subpath imports / repo scope / effect runtime / swarm lock | ✅ |
| `check-env` | ✅ api, web, doc |
| `check:quality-ratchet` | ✅ 0 known-red tasks |
| `check:abort-signal` | ✅ C6 ratchet, 189 known sites |
| `check:test-ratchet` | ✅ 0 known-red tasks |
| `format:check` | ✅ 69 tasks |
| `lint:architecture` | ✅ 2,130 files |
| `test:build` | ✅ |
| Terraform provider `go test` + `go vet` | ✅ |
| actionlint on the product workflows | ✅ |
| hosted setup e2e | ✅ 3 tests |

## Debt closed on 2026-12-07

- **Test ratchet is empty.** `@deployer/shared` (154 files / 1,443 tests),
  `@deployer/svc-project` (47 / 630) and `@deployer/svc-node-agent`
  (81 / 629) all pass; `.test-baseline.json` now lists zero tasks.
- **Quality ratchet is empty.** `.quality-baseline.json` lists zero tasks.
- **Shared notifications** use one vocabulary: `events.registry.ts` owns the
  definitions, and `buildNotificationMessage` derives labels, links and
  severity from it.
- **Project contracts:** `verifyProjectDomain` and `setPrimaryServiceDomain`
  declare an empty update body instead of the full entity schema; their
  authorization specs now reach the auth gate instead of failing validation.
- **Node agent:** the overlay settlement/status/settings expectations, WireGuard
  endpoint sources, door-image digest refusal, audit-chain verification, relay
  trace headers, roster checkpoint/overlay gossip, join-token revocation after
  redemption and replica-link failure caching were fixed or updated.
- **Node-agent logging** goes through one scoped `nodeAgentLog`; the 37
  `console.*` calls in business code are gone and their specs spy on the log
  surface.
- **Join admission** is mounted at module init, before Nest installs its
  not-found handler, so a credential-less joiner can reach `POST /mesh/join`.
- **Duplicate mesh providers** were removed: `AgentLoad`, `NodeAgents`,
  `RelayMetrics` and `AgentLinkFactory` are owned once by the global
  observability module, so load/metrics are no longer split between instances.
- **Abort signals:** two new un-signalled `Effect.tryPromise` blocks were fixed
  (`DockerEntityDomainService` and `ConfigRepoGit`); the baseline shrank from
  191 to 189 sites.
- **Formatting** is green across all 69 non-vendor tasks after formatting the
  shared, bff, project, runtime and node-agent workspaces.

## Remaining known debt (baselined or documented)

- **Abort-signal C6:** 189 pre-existing `Effect.tryPromise` blocks without an
  `AbortSignal`; the baseline records them and CI fails on new ones.
- **Hard service rule:** 15 `Ports`-union / `make*` factory sites remain in the
  setup, reachability, mesh, local-database, supervision, BFF setup, fleet
  reachability and runtime docker modules. The rule (`docs/architecture/service-implementation-rule.md`)
  requires converting a file when it is next edited.
- **Node-agent environment reads:** 23 `process.env.*` reads remain in non-spec
  code (mostly `main.ts` and config; five are business code). The 37
  `console.*` calls were replaced by the scoped `nodeAgentLog` (or the shared
  logger at the process edge), and their specs now spy on that surface.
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

## 2026-12-06 snapshot (historical)

- Head at audit start: `9f32d966b`; the tree was being committed in parallel by
  another agent during the recheck.
- The gates above were green with ratchets at 2 quality tasks, 3 test tasks and
  191 abort-signal sites.
- The 2026-12-06 pass added the CI `tests` (format + test ratchet),
  `architecture` and `terraform-provider` jobs, fixed DI wiring for
  `DockerEngine`, aligned tier build paths, completed lint coverage, made the
  package manifests private except the SDK, removed product-root escapes,
  fixed the first batch of failing tests, and aligned the instruction/docs tree.
