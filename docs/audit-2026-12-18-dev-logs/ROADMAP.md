# Dev Docker Compose log audit — remediation roadmap

> **Source:** [`FINDINGS.md`](./FINDINGS.md) (`DL-001`–`DL-121`). **Snapshot:**
> 2026-12-17 23:06–23:33 local; final state check 2026-12-18 00:15:37 UTC.
> **Scope:** remediation plan only; the audit itself changed no files. This
> roadmap is docs-only and is prepared for the primary integrator to sequence
> and execute.

## Operating rules for every work item

- **One writer per file.** Work items are split by area; parallel work must not
  touch the same file. The primary integrator lands commits; managers/workers do
  not commit or push.
- **Validation discipline (AGENTS.md):** run **one** validation command at a
  time per workspace. Use `cd <workspace> && bun check --no-script` for a single
  workspace, or one `bun x turbo run lint type-check test --filter=@deployer/<name>`
  invocation for up to two related filters when the host is free. **Never** call
  raw `eslint`, `tsc`, `bunx tsc`, or `npx tsc`. Do not loop per-package Turbo
  invocations, do not use `--continue`/`--affected` while others work, and leave
  the repo-wide `bun check` to the primary integrator.
- **Compose validation (from product root / compose dir):** run one of:
  - `cd infra/docker/compose && docker compose --env-file ../../../.env -f docker-compose.dev.yml config -q`
  - single YAML parse over all compose files:
    `ruby -ryaml -e 'Dir["infra/docker/compose/**/*.yml"].each { |f| YAML.load_file(f) }'`
    (run from product root; first fix DL-050 or expect it to fail intentionally)
  - `bash scripts/__tests__/compose-start-order.test.sh`
- **Runtime smoke checks:** restarting/recreating affected containers is done by
  the primary integrator/user through the documented dev workflow; never use
  `docker compose down` (AGENTS MCP rule) or destructive volume removal without
  explicit user confirmation. Read-only checks: `docker ps`, `docker inspect`,
  `docker logs <container>`, `curl` via Traefik.
- **Security:** never put secret values, claim tokens, cookies or API keys in
  logs, docs, test fixtures or commit messages. `.env.local` is git-ignored and
  user/operator-owned; rotate invalid keys with `scripts/provision-observability-key.ts`.
- **Definition of done (global):** affected tests/checks pass with commands
  recorded exactly; runtime log assertions verified from a fresh stack snapshot
  or targeted restart; docs/status/changelog updated where behavior changes; no
  new uncommitted secrets/files; risk notes acknowledged; residual limitations
  listed in release/integration report.

## Rollout order (global)

1. **P0 — restore a working stack and stop active faults:** `R0.1` (contract
   builds/diagnostics) → `R0.2` (builder gate/volume/restart) → `R0.3` (DB
   migration/lease) and `R0.5` (observability/drizzle network + DB wiring) can
   proceed in parallel after `R0.1`; `R0.4` (identity/BFF authz 500s) can start
   in parallel with disjoint files.
2. **P1 — restore auth trust, access coverage, health, startup/proxy:** `R1.1`
   (background key/metrics/validation) and `R1.2` (system-actor claims/secret
   drift) first; `R1.3` (access coverage) after `R0.4`; `R1.4` (health/memory/
   pools/mesh/runtime) after `R0.3`/`R0.5`; `R1.5` (proxy/dashboard/BFF startup)
   after `R0.1`/`R0.2`; `R1.6` (Tempo/ingress writers) after `R0.5`.
3. **P2 — make logs truthful and observable:** `R2.1` (logger core) first;
   `R2.2`–`R2.5` after `R2.1` and their feature prerequisites (`R1.5` for proxy,
   `R1.6`/`R0.5` for ingress/otel/tempo, `R0.2` for builder, `R1.4` for health).
4. **P3 — harden and clean:** `R3.1` (security) can start after `R1.2`/`R2.3`
   but is release-blocking for non-dev; `R3.2` (compose hygiene/healthchecks/
   rotation/drift/expected notes) after `R0.5`/`R1.5` and before the final
   release gate.

## Phase P0 — stop the crash loop, broken wiring, and active 500s

### R0.1 — Fix contract build failures and builder failure diagnostics
- **Priority:** P0
- **Findings:** DL-008, DL-009, DL-010, DL-013, DL-016, DL-017
- **Owner area:** Dependency builder + contract packages + error reporting
- **Files:** `packages/contracts/bff/modules/config/upgrade.ts`; `packages/contracts/project/{index.ts,modules/service/index.ts,modules/service/internal.ts,modules/service/internal.spec.ts,modules/workload-config/**}`; `tooling/dependency-builder/src/main.ts`; `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts`; `tooling/dependency-builder/src/core/errors.ts`; tests beside those files; `vendor/packages/logger/src/index.ts` only if fatal formatting requires it (coordinate with R2.1)
- **Concrete steps:**
  1. Preserve the user's uncommitted/untracked contract WIP; agree with the integrator which changes are intended to land, isolate them from unrelated edits, and record the baseline.
  2. Run the targeted workspace checks for `packages/contracts/bff` and `packages/contracts/project` (one command at a time) to obtain the real TypeScript diagnostics that `pkg-build` hid; fix the contract type/export errors.
  3. Make `pkg-build`/dependency-builder surface child compiler `stderr`/TS diagnostics; include the failed task name, exit code and bounded stderr tail in `BuildFailedError`.
  4. Ensure fatal logging writes a complete newline-terminated line and flushes stdout/stderr before `process.exit(1)`; add a unit test for multi-line fatal formatting and for the error summary shape.
  5. Re-run the dependency-builder workspace gate and verify a clean contract build cycle reaches watch mode without `BuildFailedError`; leave cross-package final `bun check` to the integrator.
- **Dependencies:** None; `R0.2` depends on this result. Coordinate file ownership with `R1.1` (contracts/bff) if both touch contract files.
- **Acceptance criteria / tests:** both `@deployer/bff-contracts#build:types` and `@deployer/project-contracts#build:types` succeed with diagnostics visible on deliberate failure; `BuildFailedError` includes task + stderr tail; no concatenated error/startup line; tests cover formatting and failed-task reporting; no lost WIP.
- **Validation commands (run sequentially, one at a time):**
  - `cd packages/contracts/bff && bun check --no-script`
  - `cd packages/contracts/project && bun check --no-script`
  - `cd tooling/dependency-builder && bun check --no-script`
- **Rollout order:** 1st P0 work item. **Definition of done:** clean targeted gates; contract failures fixed or explicitly isolated; builder failure diagnostics verified by injected/real failing task; integrator review. **Risks/notes:** uncommitted user WIP could conflict—do not reset/stash without user/primary-integrator instruction; changing `pkg-build` affects all packages—keep changes backward-compatible and validate only affected workspaces before final gate.

### R0.2 — Repair builder volume publication, cache replay, gate marker, and restart policy
- **Priority:** P0
- **Findings:** DL-001, DL-006, DL-007, DL-011, DL-012
- **Owner area:** Dependency builder + dev compose
- **Files:** `infra/docker/compose/common/dependency-builder/docker-compose.config.dev.yml`; `tooling/dependency-builder/src/commands/build.command.ts`; `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts`; `tooling/dependency-builder/src/services/union-planner/union-planner.service.ts`; builder tests
- **Concrete steps:**
  1. Resolve the `@deployer/setup-ui`/`apps/**` exclusion mismatch that leaves the union target empty and makes `isDirEmpty` fail on every boot; add a regression test that seeds the image-baked volume and asserts the gate opens without rebuilding (or documents the intentional rebuild).
  2. Stop Turbo cache replay from replacing `dist/` symlinks with real directories: publish via staging/copy or otherwise guarantee consumers keep reading `/app/dep-output`; remove per-package relink stderr noise or re-link atomically with a summary; test cached replay + symlink invariant.
  3. Write `/app/dep-output/.initial-build-complete` only after verified publication; keep failure non-zero and log the failure; change `restart: unless-stopped` to a bounded policy (`on-failure`/budget or orchestrator-managed degraded state) so the container does not restart-loop forever.
  4. Emit explicit boot-phase logs (`build start`, `build summary`, `gate open`, `watch mode`, failure tail) and ensure the second startup doesn't end silently; add a compose/health test or script assertion for marker + healthcheck.
- **Dependencies:** R0.1; may need integrator restart/recreate of the builder container and a documented way to discard only the dev dep-output volume if corrupted (requires user confirmation; never run `down -v` unasked).
- **Acceptance criteria / tests:** warm restart opens the gate once; no `volume was incomplete` on warm boot with seed; no `REAL directory` detachment warnings; builder health becomes healthy and stays up; logs show complete phase narrative; unit tests cover empty target public case + cache replay.
- **Validation commands:** `cd tooling/dependency-builder && bun check --no-script`; `cd infra/docker/compose && docker compose --env-file ../../../.env -f docker-compose.dev.yml config -q`; after integrator restart: `docker inspect nextjs-nestjs-dependency-builder-dev` (health/running/restart count) and `docker logs nextjs-nestjs-dependency-builder-dev` read-only.
- **Rollout order:** 2nd P0 (after/in tandem with R0.1 failure fix). **Definition of done:** builder healthy without restart loop; clean logs; tests pass. **Risks/notes:** volume/recreate actions can discard dev artifacts—coordinate and confirm; restart policy change must still surface failure to operators; keep `/app/dep-output` compatibility with all apps.

### R0.3 — Ensure `control_plane_leases` migration and stop lease error/warning storms
- **Priority:** P0
- **Findings:** DL-018, DL-019, DL-020
- **Owner area:** Database schema/migrations + orchestrator lease recorder + shared storage errors
- **Files:** `packages/schema/src/global/platform/control-plane-lease.ts`; global migration directory (`packages/schema/migrations/global/...` including 0131 source); `apps/api/shared/src/core/modules/database/services/control-plane-leader.service.ts`; `.../control-plane-lease.recorder.ts`; `apps/api/shared/src/core/modules/database/storage.ts`; `apps/api/shared/src/core/modules/supervision/supervisors.module.ts`; database bootstrap/migration tests
- **Concrete steps:**
  1. Verify the `control_plane_leases` migration exists and is applied to the compose DB before any leadership/recorder starts (check migration state and table); fix ordering/bootstrap if missing/late/wrong DB.
  2. Unwrap nested cause chains in `ControlPlaneLeaderService.causeMessage`/server logs to show sanitized PG error code/relation while keeping public `StorageFailure` message generic; test nested `StorageFailure` → PG relation error.
  3. Defer recorder writes/retries until migrations are known applied, and add dedupe/backoff/jitter so repeated failures emit one transition summary instead of 56 WARN + 112 DB errors.
  4. Add a migration precondition/health test and verify lease acquisition, renewal and release rows persist; confirm no relation errors across a full restart cycle.
- **Dependencies:** R0.5 not strictly required (global-db already running); coordinate schema changes with the primary integrator (migrations are immutable; do not rewrite applied migrations without approval).
- **Acceptance criteria / tests:** clean DB start applies migration before recorder use; 0 relation errors/lease warnings over >60s; sanitized server log surfaces underlying cause when simulated missing relation occurs; unit/integration tests pass.
- **Validation commands:** `cd packages/schema && bun check --no-script`; `cd apps/api/shared && bun check --no-script` (sequential; one command at a time); compose config `-q` if compose bootstrap changed; runtime check via `docker logs nextjs-nestjs-global-db` / `docker logs nextjs-nestjs-svc-orchestrator-dev` after integrator restart.
- **Rollout order:** 3rd P0 (parallel with R0.4/R0.5 after reviews). **Definition of done:** migration verified, no error storm, sanitized cause visible, tests pass. **Risks/notes:** data/schema changes; never reset the DB volume without confirmation; avoid leaking PG DSN/credentials in logs; migration ordering may require restart coordination.

### R0.4 — Fix identity/BFF unhandled authorization 500s and error correlation
- **Priority:** P0
- **Findings:** DL-027, DL-028
- **Owner area:** `svc-identity` organization controllers + shared authz ledger + BFF error insight/request context
- **Files:** identity organization/member/invitation controllers and their specs; `packages/nest/effect/src/access/ledger.ts`; `apps/api/shared/src/core/modules/auth/orpc/interceptors/interceptors.ts`; `apps/api/shared/src/core/middlewares/internal-error/internal-error-insight.service.ts`; `.../internal-error/request-context.edge.ts`; `packages/effect/orpc/src/handle/handle.ts`; BFF/identity tests
- **Concrete steps:**
  1. Enumerate the 16 `accessDeferred` org procedures from DL-027 and add explicit `Resource.require(...)`/declarative access decisions with the intended org/member/invitation authorization rules; ensure identity's access audit zeroes deferred for these and spec tests cover allow/deny.
  2. Propagate request context (`method`, `route`, `requestId`, `correlationId`) into ORPC error capture and insight payload/serialization; include cause chain and unify the ID with the identity defect line; avoid random unrelated trace IDs.
  3. Collapse duplicate defect/captured-error/stack dumps to one structured error event per failure at ERROR (full stack at debug), with procedure/route ID; never log request headers/cookies.
  4. Add controller authz tests under `AUTHZ_MODE=enforce` for all 16 procedures and a BFF-to-identity integration/contract test asserting 401/403 semantics, not 500.
- **Dependencies:** R1.3 tracks broader access coverage; this task is the immediate P0 slice. Coordinate shared files with R1.2 (error handler/middleware) and R2.1 (logger) via file ownership.
- **Acceptance criteria / tests:** all 16 procedures return proper allowed/denied responses (no accessDeferred defect/500); BFF internal error payload has route/method/requestId/correlationId; one structured log per failure; targeted tests cover each procedure and error capture.
- **Validation commands (sequential):** `cd apps/api/tier/identity && bun check --no-script`; `cd apps/api/tier/bff && bun check --no-script`; `cd apps/api/shared && bun check --no-script`; `cd packages/nest/effect && bun check --no-script`; `cd packages/effect/orpc && bun check --no-script` (if that workspace owns `handle.ts`; inspect package name first). Leave cross-repo gate to integrator.
- **Rollout order:** 4th P0, can proceed in parallel with R0.1/R0.3/R0.5 on disjoint files; shared-file order with R1.2 agreed before edits. **Definition of done:** 0 defects/500s observed in identity/BFF logs for a smoke run; auth tests pass; correlation visible. **Risks/notes:** authorization is security-sensitive; do not weaken checks; controller WIP conflicts; coordinate response contract changes with dashboard consumers.

### R0.5 — Fix observability DNS and Drizzle gateway DB connectivity/networks
- **Priority:** P0
- **Findings:** DL-047, DL-048
- **Owner area:** dev compose networks/healthchecks + observability/gateway wiring
- **Files:** `infra/docker/compose/common/observability/docker-compose.config.yml`; `infra/docker/compose/common/api/docker-compose.config.services.yml`; `infra/docker/compose/docker-compose.services.dev.yml`; `infra/docker/compose/common/drizzle-gateway/docker-compose.config.yml`; `infra/docker/compose/docker-compose.dev.yml`; compose tests/smoke docs
- **Concrete steps:**
  1. Put `otel-collector` and `tempo` on the same networks as tier apps (`deployer_platform` + `app_network_dev` or a dedicated shared observability network attached to both), add explicit aliases, and align `OTEL_EXPORTER_OTLP_ENDPOINT`/`OBSERVABILITY_TRACE_QUERY_URL` defaults.
  2. Fix `drizzle-gateway` DSN host to an alias present on its attached network (`global-db`/`nextjs-nestjs-global-db`) or attach the gateway to `deployer_platform`/add alias on `shared`; replace the image listening healthcheck with a real DB connectivity probe where possible.
  3. Add a compose-level DNS/connectivity smoke check (e.g., one-shot `getent`/wget from a tier container or documented validation script) and verify OTLP export/Tempo query plus Drizzle gateway connection; update comments.
- **Dependencies:** None; container recreation by integrator; coordinate with R1.6 (Tempo config) and R2.4 (Traefik/observability logs) to avoid conflicting compose edits.
- **Acceptance criteria / tests:** all tier apps resolve `otel-collector` and `tempo`; OTLP export and Tempo query work (no DNS errors); gateway resolves DB host, passes real connectivity check/query; compose config -q + start-order script pass; no unintended network exposure.
- **Validation commands:** `cd infra/docker/compose && docker compose --env-file ../../../.env -f docker-compose.dev.yml config -q`; `bash scripts/__tests__/compose-start-order.test.sh`; after integrator restart, read-only network/DNS smoke + `docker logs` checks; no `docker compose down`.
- **Rollout order:** 5th P0 (parallel with R0.3 after review; before P1 observability/runtime tasks). **Definition of done:** DNS/DB wiring verified; gateway queries work; compose validation passes. **Risks/notes:** network membership changes can alter exposure—keep loopback host publishes/internal networks; gateway alias may also be used by other services—audit aliases before editing; avoid DSN/password in logs.

## Phase P1 — restore auth trust, access coverage, health, startup/proxy

### R1.1 — Replace invalid background API key, unblind platform metrics, fix AI validation/logging and source timeouts
- **Priority:** P1
- **Findings:** DL-029, DL-030, DL-031, DL-037, DL-038, DL-039
- **Owner area:** BFF background auth/platform metrics/alerts + AI contracts + shared auth logging
- **Files:** `.env.local` (operator secret, not committed; do not print value); `scripts/provision-observability-key.ts`; `apps/api/tier/bff/src/clients/service-auth-context.ts`; `apps/api/tier/bff/src/modules/platform-metrics/...` (`platform-metrics.read-outcome.ts`, `platform-metrics.service.ts`); `apps/api/tier/bff/src/modules/alerts/services/alert-evaluation.service.ts`; `packages/contracts/bff/modules/ai/ai.ts`; `apps/api/shared/src/core/modules/auth/orpc/middlewares/middlewares.ts`; `.../interceptors/interceptors.ts`; BFF tests
- **Concrete steps:**
  1. Provision/rotate a valid observability key via `scripts/provision-observability-key.ts` into `.env.local` (operator/integrator action), recreate BFF/tier containers; never commit the key. Add startup validation that distinguishes `unset` vs `invalid/expired`, logs one actionable state-transition warning (no key value), and points to the provisioning script.
  2. Make platform metric read outcomes report source/credential failure clearly; aggregate warnings once per tick/state instead of 5 WARN/tick; verify all five sources (`backups`, `engine`, `nodes`, `apiTokens`, `certificates`) read for ≥5 alert intervals.
  3. Fix `aiStatusContract`/`aiUsageContract` `.read()`+`.query()` required-params bug; add tests for parameterless GET requests and invalid-input 400 behavior; downgrade client validation logs from ERROR to WARN/INFO, omit undefined `traceId`, include route/method.
  4. Collapse duplicate session-lookup/refusal WARNs into one structured auth diagnostic with route/method/request ID/caller source and distinct reason; log expected anonymous at debug.
  5. Profile `attention`/`needsYou` slow reads and fix timeout root cause (query/index/parallelism or documented budget); add latency breakdown and verify no 2s timeouts under baseline load.
- **Dependencies:** R0.4 (shared error/auth files coordination); R0.5 optional for BFF connectivity; coordinate `.env.local` with user/integrator.
- **Acceptance criteria / tests:** 0 `Invalid API key`/auth-required metric warnings over ≥5 ticks; all five sources observed; `/ai` GET requests return expected validation results and logs are not ERROR with undefined traceId; one auth warning per failed request; source timeouts eliminated or bounded with context.
- **Validation commands (sequential):** `cd packages/contracts/bff && bun check --no-script`; `cd apps/api/tier/bff && bun check --no-script`; `cd apps/api/shared && bun check --no-script`; after integrator recreates BFF: count log patterns read-only over several ticks. Do not log/read key value into docs.
- **Rollout order:** P1 first wave (after R0.4 file handoff; parallel with R1.2). **Definition of done:** metrics/auth/AI tests pass; runtime log assertions pass; secret handling reviewed. **Risks/notes:** secret rotation invalidates old key; coordinate with other background workers; don't weaken auth refusals; source timeout changes may need query tuning/load tests.

### R1.2 — Align system-actor claims, dev secret defaults, verifier reasons, and retention/storage logging
- **Priority:** P1
- **Findings:** DL-032, DL-033, DL-034, DL-049
- **Owner area:** Compose auth secrets/projection + shared system-actor verification + BFF platform-audit caller + ORPC domain logging
- **Files:** `infra/docker/compose/docker-compose.services.dev.yml`; `infra/docker/compose/common/api/docker-compose.config.services.yml`; `.env.example`/docs for secret keys (no secrets committed); `apps/api/shared/src/core/modules/auth/orpc/middlewares/middlewares.ts`; `.../system-actor.ts`; `apps/api/tier/bff/src/modules/platform-audit/repositories/platform-internal.client.ts`; `apps/api/shared/src/core/modules/auth/orpc/.../secrets.ts`; projection/purpose-secret config; `packages/effect/orpc/src/handle/handle.ts`; tests
- **Concrete steps:**
  1. Align dev secret defaults across all six tier apps including `svc-orchestrator` (shared dev anchor or explicit values) and ensure BFF signer + orchestrator/identity verifier receive matching `ACTOR_CLAIM_SECRET`/purpose-secret projection; document `.env` keys and production fail-closed guard. Recreate containers after compose/`.env` change.
  2. Return a bounded failure-reason enum from system-actor verification (`missing-token`, `no-secret`, `wrong-audience`, `bad-signature`, `expired`, `malformed`), log a sanitized server-side WARN on every refusal (service/source/audience/expiry; no token/secret), and map client response without leaking internals.
  3. Replace default `onDomainCause` console dump with structured logger callback (timestamp, level, correlationId, code, cause summary); log expected downstream 401/StorageFailure at WARN without full stack; keep stack at debug and omit noisy duplicates.
  4. Add end-to-end/internal test: BFF-minted claim is accepted by orchestrator and identity; rejected wrong audience/expired/bad signature branches log correct reasons; platform audit retention enforcement completes.
- **Dependencies:** R0.3/0.5 for services; coordinate files with R1.1 (shared auth) and R2.1 (logger). Requires container recreation by integrator; may invalidate existing sessions/claims during cutover.
- **Acceptance criteria / tests:** inspect shows all tier apps have matching non-empty dev auth/claim secrets (or fail-closed prod config); 0 orchestrator/identity claim refusals; 0 BFF storage-failure 424s; 5 retention runs complete; verifier branch tests/log assertions pass; no secret values in logs/tests.
- **Validation commands (sequential):** `cd apps/api/shared && bun check --no-script`; `cd apps/api/tier/bff && bun check --no-script`; `cd apps/api/tier/orchestrator && bun check --no-script`; `cd apps/api/tier/identity && bun check --no-script`; compose config `-q`; targeted runtime log verification after integrator restart.
- **Rollout order:** P1 first wave (parallel with R1.1 after file handoff). **Definition of done:** claim/retention tests pass; runtime logs clean; compose parity verified; security review. **Risks/notes:** secrets/claim compatibility is security-critical; rotating dev secrets can log out sessions/reject in-flight claims; never bake production secrets into compose; rollback plan = restore prior `.env`/secret values and recreate.

### R1.3 — Close authorization declaration gaps across services and node-agent
- **Priority:** P1
- **Findings:** DL-035, DL-036, DL-089
- **Owner area:** Access declarations across tier services + node-agent procedure surface
- **Files:** `apps/api/tier/identity/...` (remaining/default check), `apps/api/tier/project/**` controllers/contracts, `apps/api/tier/runtime/**`, `apps/api/tier/fleet/**`, `apps/api/tier/orchestrator/**` (`src/main.ts` `accessAudit: 'report'` and Wizard/Orchestrator/Upgrade/SetupSession controllers), `apps/api/tier/node-agent/**` (procedures/doors), `apps/api/shared/src/core/authz/**`, `packages/contracts/**`, specs
- **Concrete steps:**
  1. Produce/record per-service inventory from access audits: orchestrator 47 undeclared in report mode; project 19 deferred; fleet 1 deferred; runtime 121 deferred; identity 16 deferred (R0.4); node-agent 0 declared/0 undeclared (vacuous).
  2. Add explicit access metadata/declarations and tests per procedure: runtime normalize the 12 observed shadow-warning procedures and remaining deferred; project/fleet close deferred; orchestrator define rules for all four undeclared controller groups (or document narrow internal/public exceptions explicitly).
  3. For node-agent, inventory socket/door/admin/runtime procedures and declare metadata or document non-oRPC doors with explicit auth tests; make strict audit meaningful (assert non-empty coverage where applicable).
  4. Remove/limit report-mode exceptions after coverage; add CI/test guard preventing new undeclared procedures; run runtime in enforce test configuration; roll out enforce only after tests pass.
- **Dependencies:** R0.4 (identity 16 first slice); R1.2 (claims auth context); shared file coordination with R2.2/R2.5 (log wording). Security review required.
- **Acceptance criteria / tests:** each service audit reports 0 undeclared and 0 deferred (except documented, tested internal/public exceptions); node-agent audit meaningful; runtime shadow warnings gone (12 observed paths decided); tests verify allow/deny for representative/all procedures; no 500/enforce regressions.
- **Validation commands (sequential; one workspace command at a time):** `cd apps/api/tier/runtime && bun check --no-script`; `cd apps/api/tier/project && bun check --no-script`; `cd apps/api/tier/fleet && bun check --no-script`; `cd apps/api/tier/orchestrator && bun check --no-script`; `cd apps/api/tier/node-agent && bun check --no-script`; `cd apps/api/shared && bun check --no-script`; leave cross-package gate to integrator.
- **Rollout order:** P1 after R0.4; can parallelize per-service after shared pattern agreed (disjoint workspaces). **Definition of done:** all audits clean/documented; enforce readiness test; CI guard. **Risks/notes:** large security-sensitive surface; split into per-service commits; do not turn enforce on in prod until staged/shadow validation; watch for tests requiring role fixtures.

### R1.4 — Stabilize memory health, database pools, PG client usage, mesh, runtime health and health/log contracts
- **Priority:** P1
- **Findings:** DL-021, DL-061, DL-062, DL-063, DL-064, DL-065, DL-066, DL-067, DL-068, DL-070, DL-071, DL-076, DL-077
- **Owner area:** Health indicators/transitions, DB pool metrics/config, tier mesh env, runtime Docker/scanner, health module/preflight
- **Files:** `apps/api/shared/src/server/health/indicators/memory.indicator.ts`; `.../health/health-transition-subscriber.ts`; `apps/api/shared/src/core/modules/database/global/database-pool-metrics/database-pool-metrics.service.ts`; database pool config/services; `apps/api/tier/{fleet,project,runtime,health}/...`; `infra/docker/compose/common/api/docker-compose.config.services.yml` / `docker-compose.services.dev.yml` (memory/mesh env); `apps/api/tier/runtime/src/modules/docker/...` (SSE, scanner); `apps/api/tier/health/src/app.module.ts` + `modules/health/health.module.ts`; tests
- **Concrete steps:**
  1. Profile memory/RSS against container limits; fix leaks/startup allocation and right-size dev limits/turbo concurrency; include heap ratio/threshold/consecutive samples/message in `platform.health.down` logs and events; add tests for detail output.
  2. Inspect slow checkpoint/host IO; reduce concurrent cold builds/scanner build (make scanner-runner image build cached/async with progress); record baseline checkpoint timing after fixes and alert threshold.
  3. Fix main pool saturation (queries/transactions/sizing) and background pool sizing/timeouts; emit one saturated transition warning (remove duplicate pair); audit raw `PoolClient` concurrent queries to eliminate pg@9 deprecation.
  4. Configure mesh advertise/bootstrap env for all six tier services (or explicitly disable with clean config/log), verify peer/isolated state expected; eliminate duplicate Docker SSE subscriptions; remove duplicate `HealthModule.forRoot` registration; reconcile svc-health declared dependencies (database-only vs add Redis explicitly) with tests.
- **Dependencies:** R0.3/R0.5 (DB/observability wiring); R1.3 not required; coordinate compose env with R1.5/R3.2.
- **Acceptance criteria / tests:** stable ≥10 min run shows no memory downs/flaps, no pool saturation or duplicate warnings, no pg deprecation warning; one SSE request at runtime startup; scanner image build cached/fast; svc-health routes/registrations single and dependency contract matches docs; mesh warnings gone or intentional mode logged; tests pass.
- **Validation commands (sequential):** `cd apps/api/shared && bun check --no-script`; `cd apps/api/tier/runtime && bun check --no-script`; `cd apps/api/tier/health && bun check --no-script`; `cd apps/api/tier/fleet && bun check --no-script`; `cd apps/api/tier/project && bun check --no-script`; compose config `-q`; runtime log assertions after integrator restart.
- **Rollout order:** P1 after R0.3/R0.5; can start profiling/checkpoint investigation in parallel. **Definition of done:** health/pool/runtime smoke clean; tests pass; baseline logs recorded. **Risks/notes:** lowering container memory too far risks OOM; async scanner build could race with first scan—schedule/queue; mesh enablement requires network/peer topology; duplicate HealthModule removal may change DI graph—test thoroughly.

### R1.5 — Fix dashboard/BFF proxy startup failures, BFF watch churn, stale web target, API port contract, and dev dashboard mode
- **Priority:** P1
- **Findings:** DL-040, DL-041, DL-042, DL-043, DL-044, DL-045, DL-046, DL-053, DL-055, DL-059
- **Owner area:** Dashboard proxy/startup + BFF bootstrap/watch + dev compose env/ports
- **Files:** `apps/dashboard/next.config.ts`; `apps/dashboard/src/app/api/[...path]/route.ts`; `apps/api/tier/bff/src/main.ts`; `apps/api/shared/src/server/bootstrap.ts`; `packages/orchestrator/src/client/client.ts`; `apps/api/tier/orchestrator/src/modules/setup-wizard/.../WizardUpstreamService`; `infra/docker/compose/docker-compose.dev.yml`; `infra/docker/compose/common/dashboard/docker-compose.config.dev.yml`; `common/api/docker-compose.config.services.yml`; `docker-compose.services.dev.yml`; `.env.example`/`.env.prod.example` (and doc note for `.env`); `infra/docker/builder/api/Dockerfile.api.prod`; `common/setup/docker-compose.config.prod.yml`; `docker-compose.prod.yml`; tests
- **Concrete steps:**
  1. Remove/scope the `/api/:path*` rewrite so the dynamic Route Handler handles API traffic; return structured 502/504 JSON + `x-request-id`, log structured proxy errors (method/path/status/correlationId/error) and recovery; add tests for handler route and BFF-down behavior. For boot, add bounded retry/backoff and user-friendly gated response or align dependency/readiness without deadlocking onboarding.
  2. Make orchestrator wizard upstream retries backoff-aware/expected-state INFO; log gate wait and release (coordinate R2.2); add test for retry/backoff.
  3. Fix BFF dev watch churn: narrow watch/sync includes or ignore generated/dep-output; log reload trigger/shutdown reason with boot ID; initialize OTel/authz once per process (avoid duplicate module evaluation); suppress/summarize RouterExplorer route mappings in dev; log agent-supervision probe cause/retry/recovery. Add boot-log assertions/tests.
  4. Change stale `DEPLOYER_WEB_TARGET` default from `web-dev` to `dashboard-dev`/empty consistently across five services; update comments/tests.
  5. Unify API port contract across dev (3007 BFF), prod image/default (3005), env examples/local `.env` (currently 3001): use distinct env names or reconcile values; update prod compose/setup/Dockerfile/docs; add config test that rendered ports match healthcheck/Dockerfile. Document required `.env` edit (do not silently rewrite user's `.env` without integrator).
  6. Dev dashboard: implement real HMR/dev mode or explicitly document production-build mode and run standalone server with consistent `NODE_ENV`, `restart: on-failure`; remove dead HMR watch/comment claims; ensure request logging returns.
- **Dependencies:** R0.1/R0.2 for stable stack; assist from R2.1 logger for structured output; coordinate compose edits with R0.5/R1.4/R3.2; requires container recreation by integrator.
- **Acceptance criteria / tests:** dashboard boot log has 0 ECONNREFUSED/ECONNRESET; forced BFF-down request returns structured 502 JSON + request ID; BFF boot count matches edits, each stop has reason, no duplicate OTel/authz init, route map summarized; agent probe logs context/recovery; no container reports `DEPLOYER_WEB_TARGET=web-dev`; rendered prod API port matches image healthcheck/Dockerfile; dashboard either HMR works or standalone documented mode runs without warnings and logs requests; targeted tests pass.
- **Validation commands (sequential):** `cd apps/dashboard && bun check --no-script`; `cd apps/api/tier/bff && bun check --no-script`; `cd apps/api/tier/orchestrator && bun check --no-script` (if WizardUpstream source changed); `cd packages/orchestrator && bun check --no-script` (verify package name/path first; run one at a time); compose config `-q` for dev and prod; integration smoke via Traefik/curl after integrator restart; read-only logs.
- **Rollout order:** P1 after R0.1/R0.2; can split into proxy/dashboard, BFF-watch, env/port sub-PRs with integrator sequencing. **Definition of done:** all smoke/log assertions pass; docs/config updated; no dead rewrite; port contract tested. **Risks/notes:** removing rewrite can expose route handler gaps—test every dashboard API path; port changes can break CLI/prod—coordinate and maintain compatibility docs; changing watch config can affect other apps sharing sync rules; HMR choice affects dev performance/memory.

### R1.6 — Fix Tempo WAL replay state and establish a single Traefik dynamic config writer
- **Priority:** P1
- **Findings:** DL-092, DL-097
- **Owner area:** Tempo dev volume/config + orchestrator/shared Traefik ingress writers
- **Files:** `infra/docker/compose/common/observability/tempo.yaml`; `infra/docker/compose/common/observability/docker-compose.config.yml`; `apps/api/tier/orchestrator/src/modules/setup-handover/services/ingress-handover/ingress-handover.service.ts`; `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config/traefik-ingress-config.service.ts`; `.../managed-ingress-config-publisher/managed-ingress-config-publisher.service.ts`; `apps/api/tier/fleet/...` publisher usage if needed; tests
- **Concrete steps:**
  1. Inspect/reset Tempo dev WAL/volume ownership (documented, non-destructive if trace data not needed; coordinate with user before deleting volume) and configure cleanup/ownership so `blocks` entry is gone and WAL replay clean; verify clean boot warning disappears and trace write/read still works.
  2. Choose one owner/writer for dynamic Traefik config (or serialize handover + managed publisher through a single coordinated atomic writer); prevent duplicate service definitions for `platform-api-svc`/`platform-setup-svc`/`platform-web-svc`; make fleet/handover publish idempotent and log write owner/change.
  3. Add tests for writer race/idempotency, unique service names across dynamic files, and handover route updates; verify `dynamic-lanes.yml`/`dynamic-web.yml`/`dynamic-api.yml` don't duplicate names.
- **Dependencies:** R0.5 (obs/network); coordinate with R2.4 (Traefik logs/access) and R2.5 (fleet duplicate publish DL-098); tests may need orchestrator/shared/fleet workspaces. Integrator restart + trace smoke.
- **Acceptance criteria / tests:** Tempo boot has no unowned WAL warning; trace export/query works; Traefik logs no `HTTP service already configured` warnings; route config files contain one service definition per name; handover/fleet publish is idempotent (one write per actual change); tests pass.
- **Validation commands (sequential):** `cd apps/api/tier/orchestrator && bun check --no-script`; `cd apps/api/shared && bun check --no-script`; `cd apps/api/tier/fleet && bun check --no-script` if touched; compose config `-q`; after integrator restart, inspect Tempo/Traefik logs and trace query smoke.
- **Rollout order:** P1 after R0.5; can run parallel with R1.4/R1.5 if file ownership respected. **Definition of done:** clean Tempo boot + no duplicate Traefik warnings; tests pass. **Risks/notes:** trace volume deletion loses dev traces—confirm/user coordination; writer refactor touches routing during setup—test handover and rollback (restore previous files) carefully.

## Phase P2 — logging infrastructure, missing logs, wrong/noisy logs, observability access

### R2.1 — Build structured logging core: pino/fallback, LOG_LEVEL, redaction, timestamps, noise budgets
- **Priority:** P2
- **Findings:** DL-014, DL-015, DL-069, DL-108, DL-119
- **Owner area:** Shared logger package + dependency-builder output + DB pool metrics + app log formatting
- **Files:** `vendor/packages/logger/src/index.ts`; `infra/docker/compose/common/api/docker-compose.config.services.yml`; `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts`; `tooling/dependency-builder/src/services/union-planner/union-planner.service.ts`; `apps/api/shared/src/core/modules/database/global/database-pool-metrics/database-pool-metrics.service.ts`; app entrypoints/logger wiring; tests; docs/runbook logging note
- **Concrete steps:**
  1. Make logger load pino reliably (static/import-safe fallback) and log one explicit fallback notice if fallback used; implement level gate + `DEFAULT_REDACT_PATHS` redaction in fallback; read `LOG_LEVEL` from env and wire through shared config; test pino-present/absent, level thresholds, redaction of authorization/cookie/token/apiKey fields.
  2. Normalize timestamps/level/scope/structured fields across builder/dashboard/setup/doc by routing outputs through logger prefixes/multiplexing where feasible; ensure per-line timestamps.
  3. Aggregate dependency-builder per-package output into a run summary (counts/cache/time/failures), emit per-package lines only on failure/debug, preserve failed task stderr; add a log-size test/golden assertion.
  4. Change `DatabasePoolMetrics` to transition/anomaly-only WARN and periodic summary at DEBUG; merge duplicate saturated warnings; test stable pool produces no periodic DEBUG spam.
- **Dependencies:** R0.1/R0.2 (builder format/error code); coordinate with all P2 tasks that add logs (define structured logger API first). No secret values in fixtures/logs.
- **Acceptance criteria / tests:** logs contain ISO timestamp + level + scope; LOG_LEVEL filters correctly; fallback notice once and redaction tests pass; builder output summarized (<~20% of prior log volume or documented target) with failed task details; pool DEBUG spam gone; tests pass.
- **Validation commands (sequential):** validate logger through owning workspace (`cd vendor/packages/logger && bun check --no-script` if its package scripts exist; otherwise `cd apps/api/shared && bun check --no-script`) and `cd tooling/dependency-builder && bun check --no-script`; `cd apps/api/shared && bun check --no-script` for pool service; run one at a time.
- **Rollout order:** First P2 task (foundation for R2.2–R2.5). **Definition of done:** structured logger adopted, noise budgets met, tests/docs updated. **Risks/notes:** logger is used by every app/browser—avoid breaking browser build or pino bundling; redaction must not redact useful IDs; reducing logs must preserve error diagnostics.

### R2.2 — Add request access logs, request IDs, gate wait visibility, and background/silent catch logs
- **Priority:** P2
- **Findings:** DL-109, DL-110, DL-111, DL-112, DL-113, DL-114, DL-115, DL-116
- **Owner area:** Shared HTTP edge/ORPC capture + orchestrator gate wait + dashboard catches + fleet schedulers + node-agent/bootstrap + identity/BFF schedulers + node-config backfill + healthchecks/preflight
- **Files:** `apps/api/shared/src/core/middlewares/access-log.edge.ts`; `.../internal-error/request-context.edge.ts`; `apps/api/shared/src/server/bootstrap.ts`; `apps/api/tier/{bff,identity,project,health}/src/main.ts`; `packages/orchestrator/src/client/client.ts`; `.../runner/runner.ts`; `apps/api/tier/orchestrator/src/modules/orchestrator/{phase-runner,orchestrator.service}.ts`; `apps/dashboard/src/app/api/[...path]/route.ts`; `apps/dashboard/src/app/api/locale/route.ts`; `apps/dashboard/src/app/health/route.ts`; dashboard gates/session/stack middleware files; `apps/api/tier/fleet/src/modules/status-checks/services/status-check-scheduler/status-check-scheduler.ts`; `.../ingress-dns-reconciler/ingress-dns-reconciler.ts`; `.../mesh-health-monitor.ts`; `apps/api/tier/node-agent/src/.../join-service-mesh-on-node.ts`; main entrypoints orchestrator/runtime/fleet; `apps/api/tier/identity/src/modules/analytics/services/report-scheduler.service.ts`; `.../audit-retention-scheduler.service.ts`; `apps/api/tier/bff/src/modules/platform-metrics/services/metric-sampler/metric-sampler.service.ts`; `apps/api/tier/orchestrator/src/modules/node-config-backfill/**`; compose healthcheck commands; `apps/api/shared/src/server/preflight/preflight.service.ts`; tests
- **Concrete steps:**
  1. Mount `requestContextEdge()` + `accessLogEdge()` by default for all tier apps/BFF; propagate request context/correlation ID into ORPC error capture and expose `x-request-id`; log method/path/status/latency/caller safely with header/query redaction; add integration test.
  2. Add gate wait logs (start/denial transitions/release/timeout/per-service probe failures throttled), infinite deferral WARN once; add fake-clock tests.
  3. Add structured dashboard catch logs for route handler, health, auth gates, session fetch, stack middleware, locale with pathname/decision/status/correlation (no cookies); log health failure transitions/retries.
  4. Add fleet scheduler/reconciler/mesh-monitor start/summary/failure transition logs; node-agent/bootstrap/join replace raw `console.*` with logger and log `publishSwarmNodeId` failures; identity/BFF schedulers/sampler log start/summary/errors (aggregate tick errors, no `Effect.ignore` silence); node-config-backfill log all statuses/reasons.
  5. Improve healthchecks to print status/body/stderr on failure; address cached preflight readiness blind spot (periodic/live critical dependency check or documented/observable degradation) and add missing healthchecks via R3.2; test healthcheck failure output and post-boot DB loss behavior.
- **Dependencies:** R2.1 logger core; R1.4/R1.5 for preflight/proxy behavior; coordinate files with R0.4 (request context/insight) and R2.3 (setup/node-agent logs) and R2.4 (supervisor logs).
- **Acceptance criteria / tests:** every HTTP request to BFF/identity/project/health logs access + x-request-id correlation; gate/denials/timeouts/probe failures visible; dashboard catches emit logs; fleet/identity/BFF/schedulers/backfill failures visible with WARN; node-agent join failure logged; healthcheck failure reason visible; preflight readiness behavior documented/tested; unit/integration tests pass and log volume reasonable.
- **Validation commands (sequential; one workspace gate at a time):** `cd apps/api/shared && bun check --no-script`; then each affected workspace (`apps/dashboard`, `apps/api/tier/bff`, `svc-identity`, `svc-orchestrator`, `svc-fleet`, `svc-node-agent`, `svc-health`, `svc-runtime`) separately as appropriate; `cd packages/orchestrator && bun check --no-script` if package path/name verified; compose config `-q` for healthcheck changes; runtime log smoke after integrator restart. Do not launch parallel workspace gates.
- **Rollout order:** P2 after R2.1; split by area into separate commits/workers with disjoint files (shared edge first, then services/scripts). **Definition of done:** missing-log paths covered; request IDs traceable end-to-end; tests pass; log redaction verified. **Risks/notes:** request logging can leak cookies/tokens/query secrets—strict redaction; log volume increases—sample/summarize expected probes; readiness change can affect gate/probes—coordinate with integrator and test.

### R2.3 — Fill setup/doc/service lifecycle logs and fix claim/edge/node-agent/secret-sync visibility
- **Priority:** P2
- **Findings:** DL-078, DL-082, DL-084, DL-085, DL-086, DL-090, DL-091, DL-103, DL-118
- **Owner area:** Setup proxy/claim/boot/polling + svc-health logs + edge-connector + node-agent + Drizzle gateway + doc-dev
- **Files:** `apps/setup/src/proxy.ts`; `apps/setup/src/lib/server/forward/forward.ts`; `apps/setup/src/lib/server/claim/claim.ts`; `apps/setup/src/lib/server/boot.ts`; `apps/setup/src/lib/setup/core/hooks.ts`; `apps/setup/src/lib/setup/stream/use-setup-stream.ts`; `apps/api/tier/health/src/modules/service-health-probe/**` (`service-health.service.ts`, `service-health-scheduler.ts`, `service-health-targets.service.ts`); `infra/docker/compose/common/edge-connector/connector.sh`; `apps/api/tier/node-agent/src/network/**` (`wireguard-tick`, `doors-tick`, `door-converger`, mesh/runtime transport); `apps/api/tier/node-agent/src/modules/mesh/services/platform-secret-sync/platform-secret-sync.service.ts`; drizzle gateway compose/logging config; doc app logging; tests
- **Concrete steps:**
  1. Setup: add structured `[setup]` logs for claim issue/redeem/refuse/expire/retire (never log token; coordinate R3.1 redaction), forward upstream method/path/status/duration/abort, boot gate failures, trigger outcomes, polling state; rate-limit/summarize expected 3s health polls/SSE while keeping 503 gate semantics; add tests with mocked fetch/timers.
  2. `svc-health`: configure Effect log level so debug is visible in dev; add INFO sweep summary/state transitions and WARN probe failures with target detail; verify logging continues steady-state and no duplicate module logs (R1.4).
  3. Edge connector: log spec presence/parse result/state, populate spec volume contract or explicit wait state, capture cloudflared exit code/signal/restart reason. Node-agent: add transition logs for wireguard/doors/mesh/runtime transport and publishSwarmNodeId errors; make platform-secret-sync log success only after configure succeeds (log/return failure otherwise) with tests.
  4. Drizzle gateway: enable connection/error logging (no DSN/password) + startup DB connectivity check (pair R0.5). Doc-dev: add request/error instrumentation or document idle expectation; verify doc request logs.
  5. Setup cold startup: reduce repeat compile cost with warm/prebuild cache if safe, document budget; verify warning DL-082 reduces/resolved.
- **Dependencies:** R2.1 logger core; R0.5 for Drizzle/gateway; R1.4 for health duplicate/module; R3.1 for setup token redaction (implement redaction here or coordinate so token never printed). File ownership: setup/node-agent/health separate from R2.2 shared files.
- **Acceptance criteria / tests:** setup logs show claim lifecycle (redacted), upstream statuses, trigger/boot/gate outcomes, quiet polling; svc-health steady-state sweep summary visible; edge connector init or explicit reason; node-agent transport events/failures and secret sync false-on-failure tested; Drizzle connection failures visible; doc-dev request logs; tests pass.
- **Validation commands (sequential):** `cd apps/setup && bun check --no-script`; `cd apps/api/tier/health && bun check --no-script`; `cd apps/api/tier/node-agent && bun check --no-script`; setup/node-agent scripts shellcheck if repo script checks exist; compose config `-q`; runtime log smoke after integrator restart. Do not run workspace gates concurrently.
- **Rollout order:** P2 after R1.4/R2.1; coordinate setup/edge changes with security R3.1. **Definition of done:** all missing lifecycle logs present with redaction; tests pass; steady-state logs not noisy. **Risks/notes:** setup claim logs security-sensitive—never emit token; changing polling may affect setup responsiveness; edge connector spec population may require orchestrator/agent integration; Drizzle logging must not leak credentials/DSN.

### R2.4 — Repair ingress/observability access logs, supervisor error reporting, scanner visibility, and swallowed background errors
- **Priority:** P2
- **Findings:** DL-093, DL-094, DL-096, DL-098, DL-101, DL-104, DL-105, DL-106, DL-107
- **Owner area:** Traefik/OTel/Tempo logging + runtime accesslog consumer + supervisors + scanner runner + swallowed catches
- **Files:** `infra/docker/compose/common/traefik/docker-compose.config.yml`; `apps/api/tier/runtime/src/modules/requests/traefik-access-log.source.ts`; `infra/docker/compose/common/observability/*`; `apps/api/tier/fleet/src/modules/...` ingress publisher; `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config/**` (coordinate R1.6); `infra/docker/scanner-runner/scripts/{scanner-entrypoint.sh,idle-monitor.sh}`; `packages/platform-supervisors/src/**` (`global-db`, `managed-web`, `node-agent`, `traefik`, `swarm-service`, `local-db`, `external-probe`); `packages/supervision/src/orchestration/orchestrator.ts`; `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.service.ts`; `.../setup-wizard/setup-gate/setup-gate.service.ts`; `apps/api/tier/fleet/src/.../status-check-scheduler.ts`; `apps/api/tier/runtime/src/core/mesh/join-runtime-mesh.ts`; `apps/api/tier/node-agent/src/network/**`; tests
- **Concrete steps:**
  1. Enable dev Traefik JSON access logs with flags/file/stdout path matching runtime consumer requirement (`--accesslog=true --accesslog.format=json`); coordinate with runtime source to ingest; add redaction/header-drop (R3.1) and verify Requests UI receives records; document ACME/entrypoint visibility for non-dev.
  2. Fix duplicate service warnings/winner clarity and fleet double publish: ensure single writer/idempotent publish (DL-097) then summary/one warning with winning file/source; test route updates not skipped.
  3. Reduce/configure Tempo/OTel shutdown/config noise (20x queue stopped, metrics-generator/worker warnings documented, graceful shutdown) while keeping WARN for real errors; test clean shutdown/startup.
  4. Scanner idle-monitor send logs to stdout/stderr and record self-stop reason; supervisors classify Docker engine errors vs missing service/task and log sanitized cause; add logger to local-db supervisor, log external-probe transitions, drift sweep summaries, health sweep; fix D6 swallowed catches (orchestrator state load/persist, setup-gate backfill catch, fleet tryAcquire, runtime roster, node-agent wireguard/door converger) with WARN + dedupe.
- **Dependencies:** R1.6 (single Traefik writer), R1.4 (node-agent/runtime), R2.1 (logger), R0.5 (observability networks); coordinate Traefik compose with R3.1 security headers and R3.2 log rotation.
- **Acceptance criteria / tests:** Traefik emits JSON access records with no credential headers and runtime consumer reads them; 0 duplicate service warnings / one winner; Tempo/OTel expected-noise rules documented and clean; scanner idle logs visible in container logs; supervisor/D6 failures log correct cause with no false “missing” classification; tests cover each catch/supervisor error path and log assertions.
- **Validation commands (sequential):** `cd apps/api/tier/runtime && bun check --no-script`; `cd apps/api/tier/orchestrator && bun check --no-script`; `cd apps/api/tier/fleet && bun check --no-script`; `cd packages/platform-supervisors && bun check --no-script`; `cd packages/supervision && bun check --no-script`; `cd apps/api/tier/node-agent && bun check --no-script`; compose config `-q`; shellcheck scanner scripts if configured; smoke logs after integrator restart (Traefik access/Requests UI check). Do not parallelize gates.
- **Rollout order:** P2 after R1.4/R1.6/R2.1; split ingress/accesslog, supervisors, scanner/D6. **Definition of done:** observability and supervisor logs accurate; tests pass; runtime Requests UI verified; log rotation configured (R3.2). **Risks/notes:** accesslog volume/cost—requires rotation; Traefik log format sensitive headers must be dropped before enabling; supervisor changes touch core convergence—test failure classes; scanner script changes affect job lifecycle—verify idle timeout behavior with short test env if available.

### R2.5 — Fix misleading/noisy log semantics and setup UX warnings
- **Priority:** P2
- **Findings:** DL-072, DL-073, DL-074, DL-075, DL-079, DL-080, DL-081, DL-088
- **Owner area:** Orchestrator ingress/setup phase logs + Redis/domain supervisors + setup UI/Turbopack + node-agent sourcemap
- **Files:** `apps/api/tier/orchestrator/src/modules/setup-handover/services/ingress-handover/ingress-handover.service.ts`; `.../setup-health/setup-phase/setup-phase.service.ts`; `.../setup-wizard/setup-gate/setup-gate.service.ts`; `packages/platform-supervisors/src/redis/redis-supervisor.ts`; `apps/api/shared/src/core/modules/domain/services/domain-verification/domain-verification.service.ts`; setup UI `hooks.ts`/layout; setup/dashboard compose dev configs; node-agent/mesh client sourcemap build config; tests
- **Concrete steps:**
  1. Log ingress create vs retarget correctly; log setup phase intent before synchronous `next()` subscribers and format detail updates separately; avoid same-phase `provisioning → provisioning` lines; add ordered-timeline unit test.
  2. Suppress recurring no-op RedisSupervisor INFO and domain auto-verification logs when zero work (transition/non-zero only); retain startup/config log once; test no-op quiet path.
  3. Reduce setup gate 503 log noise without changing 503 semantics (summarize expected health polling, quiet request logs or log state transition; keep per-request visibility at debug/trace); verify setup UX remains.
  4. Investigate `remail_body` hydration mismatch (likely browser extension; add targeted suppression/documentation if extension-caused, otherwise fix class mismatch); stabilize Turbopack dep-output watch/cache (after builder fixes) or document; fix `@deployer/mesh-client` sourcemap format warning; test.
- **Dependencies:** R0.2 builder publication stability (DL-081), R1.6/R2.4 ingress/Traefik, R2.1 logger; setup UI security R3.1 for any claim changes.
- **Acceptance criteria / tests:** logs distinguish created vs retargeted; setup phase timeline ordered; no periodic Redis/auto-verification no-op spam; setup 503 log volume reduced with semantics preserved; hydration warning gone or documented as extension-only; Turbopack warning gone or documented; sourcemap warning gone; tests pass.
- **Validation commands (sequential):** `cd apps/api/tier/orchestrator && bun check --no-script`; `cd apps/api/shared && bun check --no-script`; `cd packages/platform-supervisors && bun check --no-script`; `cd apps/setup && bun check --no-script`; `cd apps/api/tier/node-agent && bun check --no-script` if mesh build touched; compose config `-q`; smoke logs after integrator restart.
- **Rollout order:** P2 after R1.6/R2.1/R0.2; can run parallel with R2.3/R2.4 if disjoint files. **Definition of done:** misleading/noisy semantic issues fixed; tests and log assertions pass; UX warnings verified. **Risks/notes:** reducing setup logs must not hide real errors/trigger failures (keep WARN/ERROR transitions); phase log changes may affect any log-parsing tests/monitoring—update fixtures; Turbopack cache experiments could regress startup—benchmark.

## Phase P3 — security hardening, compose hygiene, healthchecks, rotation, drift, and docs

### R3.1 — Security hardening: secrets/tokens, plaintext doors, bind exposure, path split-view, access-log headers
- **Priority:** P3 (contains P1/high-severity security items; release-blocking for non-dev)
- **Findings:** DL-024, DL-083, DL-087, DL-095, DL-099, DL-102, DL-120
- **Owner area:** Security/config across setup, node-agent, observability, Traefik, runtime capture, Postgres, env validation
- **Files:** `infra/docker/compose/common/database/global/docker-compose.config.yml`; `apps/setup/src/lib/server/boot.ts`; `apps/setup` claim generation/config; `infra/docker/compose/common/node-agent/docker-compose.config.yml`; `infra/docker/compose/common/node-agent/**`/scripts; `infra/docker/compose/common/observability/docker-compose.config.yml` + `tempo.yaml` + `otel-collector.yaml`; `infra/docker/compose/common/traefik/docker-compose.config.yml`; `packages/platform-supervisors/src/traefik/schemas.ts`; `apps/api/tier/runtime/src/modules/requests/requests.capture.ts` (+ `traefik-access-log.source.ts`); `packages/config/env/src/index.ts`; `docs/runbooks/firewall.md`; tests
- **Concrete steps:**
  1. Setup claim: stop logging raw claim token (mask URL/only short hash), generate per-run random dev claim or keep deterministic default only with explicit dev warning; never include token in error/access logs; update docs placeholders; add test asserting captured log/response contains no full token. Coordinate R2.3 structured setup logs.
  2. Node-agent peer door: keep plaintext behind explicit dev-only opt-in with startup fail-closed guard if not dev or if firewall not verified; document/verify 3106/tcp firewall runbook; prefer TLS/WireGuard/mTLS path; ensure healthcheck works securely.
  3. OTel/Tempo: bind loopback/container-internal address or strictly isolate networks/firewall; enable DoS/rate protections; verify external/non-tier reachability minimal; document dev-only exposure; test bind reachability.
  4. Traefik: configure encoded-character behavior consistent with backends (normalize/reject encoded separators) and add security path tests (`%2f`, `%2e`, double encoding); verify split-view warning addressed. Production access logs: drop `Authorization`, `Cookie`, `Set-Cookie`, API keys/query credentials at source in schema; ensure runtime capture filters before persistence/stream; add schema/golden test; if prod logs already emitted, rotate affected credentials—coordinate with user/operator.
  5. Postgres: document/ensure dev-only trust cannot be inherited by non-dev; optionally set explicit initdb auth args; add prod config guard/test. Env: reject known dev default/short placeholder secrets in production (`packages/config/env`), document rotation; tests for placeholder rejection. Ensure no token/secret values in logs.
- **Dependencies:** R1.2 (secret drift/claims), R2.3 (setup logs), R2.4 (Traefik accesslog), R3.2 (compose hygiene); security review sign-off required; user confirmation before rotating existing prod credentials/logs or changing firewall behavior.
- **Acceptance criteria / tests:** logs contain no claim token/auth headers/cookies; setup claim flow still works with redacted logs; node-agent has non-plaintext or explicit dev-only guarded mode + documented firewall; OTel/Tempo bind warning addressed or exposure documented/allowed; encoded path tests pass and warning resolved; prod accesslog schema test proves credential headers dropped; prod env validation rejects dev placeholder secrets; security checklist re-run with no high findings.
- **Validation commands (sequential):** affected workspace gates one at a time: `cd apps/setup && bun check --no-script`; `cd packages/platform-supervisors && bun check --no-script`; `cd apps/api/tier/runtime && bun check --no-script`; `cd packages/config/env && bun check --no-script`; compose config `-q`; relevant script tests (`bash scripts/__tests__/firewall-preflight.test.sh` if applicable; verify script exists before invoking); manual security checks/read-only log assertions; no raw eslint/tsc.
- **Rollout order:** P3 but start security design review after R1.2/R2.3; land before any non-dev release; coordinate compose changes with R2.4/R3.2. **Definition of done:** security tests/checks pass and reviewed; no high-severity residual; docs/runbook updated; credential rotation handled. **Risks/notes:** high blast radius—changing node-agent transport/firewall can lock out peers; Traefik path config can break legitimate encoded routes—test; claim token rotation invalidates old setup links (acceptable); production header/log changes may require credential rotation.

### R3.2 — Compose hygiene, missing healthchecks, log rotation, drift fixes, and baseline/no-code documentation
- **Priority:** P3
- **Findings:** DL-002, DL-003, DL-004, DL-005, DL-022, DL-023, DL-025, DL-026, DL-050, DL-051, DL-052, DL-054, DL-056, DL-057, DL-058, DL-060, DL-100, DL-117, DL-121
- **Owner area:** Compose/config hygiene + dev operational docs + static/non-dev note tracking (plus baseline docs)
- **Files:** `infra/docker/compose/docker-compose.dev.yml`; `docker-compose.services.dev.yml`; `docker-compose.prod.yml`; `docker-compose.relay.yml`; `common/dashboard/docker-compose.config.dev.yml`; `common/setup/docker-compose.config.dev.yml`; `common/traefik/docker-compose.config.yml`; `common/api/docker-compose.config.yml`; `common/doc/docker-compose.config.dev.yml`; `common/observability/docker-compose.config.yml`; `docs/runbooks/firewall.md` / dev docs; `docs/audit-2026-12-18-dev-logs/README.md` maybe status note (future docs update by integrator/docs owner, not this audit edit); compose/script tests
- **Concrete steps:**
  1. Add shared `x-logging` anchor (`json-file`, `max-size`/`max-file`) to all 20 dev services and prod services; add healthchecks for `dashboard-dev`, `doc-dev`, `otel-collector`, `traefik`, `edge-connector` (lightweight, conservative start periods; edge connector spec-aware); validate with compose config + inspect.
  2. Fix dormant YAML `common/api/docker-compose.config.yml:23` indentation or remove file; add YAML parse check across all `infra/docker/compose/**/*.yml`; keep start-order test passing.
  3. Fix profile matrix: include `dashboard-dev`/`bff` in `dashboard`, setup/api profiles consistent; test each profile resolves required services; comments updated.
  4. Fix relay compose env names/host bind/name/restart and docs alignment (or clearly mark static/non-dev unused); fix BFF dead `TRUSTED_ORIGINS` localhost defaults; separate dev/prod Redis volumes; remove/mount declared-unmounted volumes per intended persistence (scanner cache note); fix missing watch file path; clean comment/alias drift (duplicate aliases, contradictory profile comment, prod doc duplicate, Traefik port/global-db/web-dev stale refs).
  5. Track Traefik update 3.8.3 vs 3.6.25: evaluate/pin newer version with ingress tests or document decision/defer with CVE review; update docs/changelog note if necessary. Record expected/benign/no-code items (DL-002, DL-003, DL-025, DL-121) and static/non-dev gaps (DL-117 unless surfaces enabled) in runbook/audit follow-up; document connection reset (DL-022), locale (DL-023), Redis overcommit host setting (DL-026) as operational notes/monitoring.
- **Dependencies:** R0.5 (observability/drizzle networks), R1.5 (env profiles/ports), R2.4/R3.1 (Traefik/accesslog/logging) for compose edits; coordinate one compose owner to prevent overlapping edits; user confirmation for volume/recreate changes.
- **Acceptance criteria / tests:** all compose YAML parses (including previously dormant); `docker compose ... config -q` passes dev/prod; start-order test passes; every long-running dev service has a healthcheck and log rotation; profiles work; relay config parses and (if run) reachable; no duplicate/shared dev-prod Redis volume; no declared-unmounted volumes left unexplained; all comment drift fixed; Traefik version decision documented; expected/no-code and static notes recorded; no destructive volume changes without approval.
- **Validation commands:** from product root `ruby -ryaml -e 'Dir["infra/docker/compose/**/*.yml"].each { |f| YAML.load_file(f) }'`; `bash scripts/__tests__/compose-start-order.test.sh`; `cd infra/docker/compose && docker compose --env-file ../../../.env -f docker-compose.dev.yml config -q`; inspect read-only after integrator restart (`docker inspect` health/log config, `docker volume ls`); docs link/coverage check (see README). No source workspace gate required unless scripts/tests modified; if modified, run owning workspace gate one at a time.
- **Rollout order:** P3 after P0/P1 compose owners finish; can split into hygiene vs healthchecks/rotation vs docs, but one compose owner at a time. **Definition of done:** compose validation passes; runtime inspection confirms healthchecks/rotation; all drift items closed/deferred with docs; baseline notes recorded. **Risks/notes:** log rotation changes require container recreation (existing logs may be lost—operator choice); new healthchecks can mark services unhealthy if probes mismatch—tune/test; profile/volume changes can affect dev reset/state—preserve data; Traefik upgrade may change path/TLS behavior—test/rollback.

## Traceability matrix (every finding ID → roadmap task)

The matrix below is generated from the finding headings and the task assignment above. Each `DL-XXX` appears at least once.

| ID | Severity | Category | Roadmap task | Finding |
| --- | --- | --- | --- | --- |
| DL-001 | P0 | abnormal | R0.2 | Dependency-builder is in a restart/unhealthy crash loop |
| DL-002 | P3 | config | R3.2 | 20-service snapshot baseline and one coordinated recreation |
| DL-003 | P3 | config | R3.2 | `build-svc-node-agent-1` Exited(0) is expected one-shot completion |
| DL-004 | P2 | missing-log | R3.2 | Five running services have no healthchecks |
| DL-005 | P2 | config | R3.2 | No container log rotation/driver size limits |
| DL-006 | P2 | missing-log | R0.2 | Second builder startup never logs gate open/watch/summary/error; captured log ends mid-build |
| DL-007 | P0 | error | R0.2 | Healthcheck stamp is never written after failed initial build |
| DL-008 | P0 | error | R0.1 | `@deployer/bff-contracts:build:types` fails twice with no TypeScript diagnostics |
| DL-009 | P0 | error | R0.1 | `@deployer/project-contracts:build:types` fails once with the same shape |
| DL-010 | P0 | error | R0.1 | Turbo watch exits fatally at 23:27:46 and refresh repeats failures at 23:30/23:33 |
| DL-011 | P1 | abnormal | R0.2 | Every boot reports incomplete volume and rebuilds the entire union (136 tasks, 0 cached, 2m8s) |
| DL-012 | P1 | warn | R0.2 | Turbo cache replay detaches `dist/` symlinks; 72 warnings and relink bursts 43/4/25 |
| DL-013 | P2 | wrong-log | R0.1 | Build error is concatenated with the next Nest startup on one line |
| DL-014 | P2 | wrong-log | R2.1 | Builder warnings lack WARN level and timestamps (72 occurrences) |
| DL-015 | P2 | excessive-log | R2.1 | Build output is ~76–80% of the log with 445 `pkg-build` invocations and no summary |
| DL-016 | P1 | missing-log | R0.1 | Failure diagnostics are missing: no TS diagnostics, fatal stderr not flushed, no failed task detail |
| DL-017 | P3 | config | R0.1 | Contract package working trees contain uncommitted/untracked changes during the audit |
| DL-018 | P0 | error | R0.3 | `control_plane_leases` relation is missing: 112 errors + 112 statements every ~5s |
| DL-019 | P1 | wrong-log | R0.3 | Orchestrator emits 56 lease warnings and hides the real PG error behind “The store is unavailable.” |
| DL-020 | P2 | excessive-log | R0.3 | Lease warning/DB error storm every ~5s with no backoff, dedupe or migration deferral |
| DL-021 | P1 | abnormal | R1.4 | Slow checkpoint takes 195.147s (write=192.058s) |
| DL-022 | P3 | warn | R3.2 | One-off client connection reset |
| DL-023 | P3 | warn | R3.2 | Initdb locale warnings (missing `locale`, no usable system locales) |
| DL-024 | P2 | security | R3.1 | Initdb enables `trust` authentication for local connections |
| DL-025 | P3 | config | R3.2 | Graceful restart `FATAL: terminating connection due to administrator command` is benign |
| DL-026 | P3 | warn | R3.2 | Redis warns memory overcommit disabled on both boots |
| DL-027 | P0 | error | R0.4 | `svc-identity` throws 16 unhandled `accessDeferred` defects → 16 HTTP 500s under enforce |
| DL-028 | P1 | missing-log | R0.4 | BFF logs 16 matching unhandled ORPC 500s; insight payload omits route/request/correlation IDs |
| DL-029 | P0 | error | R1.1 | Stale/invalid background API key causes 61 anonymous session lookups and 61 401s |
| DL-030 | P0 | error | R1.1 | All five BFF platform metric sources are blind: 45 warnings across 9 alert ticks |
| DL-031 | P1 | wrong-log | R1.1 | Missing-key warning never fires when key is present but invalid |
| DL-032 | P0 | error | R1.2 | System-actor claim mismatch: 34 orchestrator 401s, 12 BFF 424s and 5 disabled retention runs |
| DL-033 | P1 | wrong-log | R1.2 | System-actor verifier collapses all failure reasons; identity emits no server-side refusal log |
| DL-034 | P2 | wrong-log | R1.2 | `[domain] StorageFailure failed` logs raw multi-line stacks with no timestamp/route (12x) |
| DL-035 | P1 | warn | R1.3 | `svc-runtime` logs 12 shadow-mode `access never decided` warnings (121 deferred procedures) |
| DL-036 | P1 | config | R1.3 | Access-audit coverage gaps across services |
| DL-037 | P1 | wrong-log | R1.1 | BFF logs 7 client validation errors at ERROR with `traceId: undefined` (`/ai` contracts) |
| DL-038 | P2 | warn | R1.1 | BFF insight sources time out 4 times (`attention` ×3, `needsYou` ×1) |
| DL-039 | P2 | excessive-log | R1.1 | Two WARNs per anonymous request with no route/method/caller |
| DL-040 | P1 | error | R1.5 | Dashboard logs 40 failed proxy requests to BFF: 38 ECONNREFUSED across 22 endpoints + 2 resets |
| DL-041 | P1 | wrong-log | R1.5 | Dashboard rewrite bypasses custom Route Handler 502/504 JSON + correlation path |
| DL-042 | P2 | excessive-log | R1.5 | Dashboard proxy failures are duplicated raw Node stacks; no timestamps/request IDs/access logs |
| DL-043 | P2 | warn | R1.5 | Orchestrator wizard upstream hits 5 ECONNREFUSED results from `bff:3007/health/ready` |
| DL-044 | P1 | missing-log | R1.5 | BFF boots 5 times in 6m17s with no restart/shutdown reason |
| DL-045 | P2 | excessive-log | R1.5 | BFF boot log is dominated by 4,160 route map lines and duplicate OTel/authz initialization |
| DL-046 | P2 | warn | R1.5 | BFF agent supervision door probe missed once without restart/retry policy |
| DL-047 | P0 | config | R0.5 | Tier apps cannot resolve `otel-collector`/`tempo`: observability isolated on default network |
| DL-048 | P1 | config | R0.5 | Drizzle gateway DB hostname `compose-global-db` is absent from its `shared` network |
| DL-049 | P0 | config | R1.2 | Auth/actor-claim secret drift: `svc-orchestrator` gets empty secrets while other tier apps get dev defaults |
| DL-050 | P2 | config | R3.2 | Malformed YAML in dormant `common/api/docker-compose.config.yml` |
| DL-051 | P2 | config | R3.2 | Profiles omit required services; `COMPOSE_PROFILES=all` masks gaps |
| DL-052 | P2 | config | R3.2 | Optional relay compose wiring binds loopback inside container, ignores intended env vars, lacks restart/name |
| DL-053 | P1 | config | R1.5 | Stale `DEPLOYER_WEB_TARGET=web-dev` reaches five containers; no `web-dev` service exists |
| DL-054 | P2 | config | R3.2 | BFF `TRUSTED_ORIGINS` lists dead localhost:3100 origins; dashboard publishes no host port |
| DL-055 | P1 | config | R1.5 | API port drift: env files 3001 vs prod image/default 3005 vs dev BFF 3007 |
| DL-056 | P2 | config | R3.2 | Dev and prod Redis volumes share the same literal volume name |
| DL-057 | P3 | config | R3.2 | Declared-but-unmounted volumes in dev and prod |
| DL-058 | P3 | config | R3.2 | Watch rule references nonexistent `docker-compose.dashboard.dev.yml` |
| DL-059 | P1 | config | R1.5 | Dev dashboard runs production `next build`/`next start`, not HMR; warnings/contradictions |
| DL-060 | P3 | config | R3.2 | Low-severity compose/comment drift cluster |
| DL-061 | P1 | warn | R1.4 | Memory health goes down for fleet/project and flaps 3x for runtime without recovery |
| DL-062 | P2 | wrong-log | R1.4 | Health transition log omits heap ratio, threshold, and reason |
| DL-063 | P1 | warn | R1.4 | `svc-runtime` DB pool exhausted: 11 clients waiting, `max=10` |
| DL-064 | P2 | excessive-log | R1.4 | Duplicate saturation WARN pair emitted same tick |
| DL-065 | P1 | warn | R1.4 | BFF background DB pool saturated (`max=2`, `connects=8`, `removes=0`) |
| DL-066 | P2 | warn | R1.4 | `svc-runtime` logs pg client double-query deprecation warning |
| DL-067 | P1 | warn | R1.4 | Mesh disabled on all six `svc-*`: Docker container id not resolvable by peers |
| DL-068 | P1 | warn | R1.4 | `svc-fleet` has no bootstrap peers and starts isolated |
| DL-069 | P2 | excessive-log | R2.1 | `DatabasePoolMetrics` DEBUG spam: 104 lines across five services |
| DL-070 | P2 | abnormal | R1.4 | `svc-runtime` duplicates Docker SSE stream requests at startup |
| DL-071 | P3 | abnormal | R1.4 | Scanner-runner image build at startup takes ~134s |
| DL-072 | P2 | wrong-log | R2.5 | `Ingress retargeted` is logged on initial ingress creation |
| DL-073 | P2 | wrong-log | R2.5 | Setup phase log ordering is inverted and repeats same-phase provisioning |
| DL-074 | P2 | excessive-log | R2.5 | `RedisSupervisor` logs no-op `Redis managed` line every ~60s |
| DL-075 | P2 | excessive-log | R2.5 | `svc-project` auto-verification loop logs 8 no-op rounds every ~60s |
| DL-076 | P1 | abnormal | R1.4 | `svc-health` initializes `HealthModule` twice: duplicate routes/registries/up transitions |
| DL-077 | P2 | wrong-log | R1.4 | `svc-health` contract/comment says DB-only but preflight requires Redis |
| DL-078 | P2 | missing-log | R2.3 | `svc-health` goes silent after 23:22:27 and `Effect.logDebug` lines are filtered |
| DL-079 | P2 | excessive-log | R2.5 | Setup responds 58x 503 `/setup/health` before trigger, then 54x 200 |
| DL-080 | P3 | warn | R2.5 | Setup React hydration mismatch on `remail_body` class |
| DL-081 | P3 | warn | R2.5 | Turbopack warns frequent file updates from `/app/dep-output` |
| DL-082 | P2 | abnormal | R2.3 | Setup cold startup and health are very slow (GET / 71s; health 27.1s) |
| DL-083 | P1 | security | R3.1 | Setup logs full claim token in URL |
| DL-084 | P2 | missing-log | R2.3 | Setup claim/trigger/boot lifecycle logs missing; upstream errors and gate failures silent |
| DL-085 | P2 | excessive-log | R2.3 | Setup polls every 3s producing 144 of 210 request lines; excess 304s |
| DL-086 | P2 | missing-log | R2.3 | Edge-connector is stuck waiting for `/spec/edge-connector.spec`; child cloudflared failure logs missing |
| DL-087 | P1 | security | R3.1 | Node-agent peer door runs in plaintext on 192.168.5.1:3106 |
| DL-088 | P3 | warn | R2.5 | Node-agent sourcemap decode warning for mesh client chunk |
| DL-089 | P2 | security | R1.3 | Node-agent access audit reports 0 procedures declare access / 0 do not |
| DL-090 | P2 | missing-log | R2.3 | Node-agent logs stop at startup; no connection/auth/roster/wireguard/door/transport activity |
| DL-091 | P2 | wrong-log | R2.3 | Node-agent logs `Adopted platform secret` even when configure failure is swallowed |
| DL-092 | P1 | abnormal | R1.6 | Tempo ignores unowned WAL file `blocks` every boot |
| DL-093 | P2 | excessive-log | R2.4 | Tempo logs 20 `queue is stopped` gRPC warnings during shutdown |
| DL-094 | P3 | warn | R2.4 | Tempo emits config warnings: metrics-generator disabled and empty single-binary worker address |
| DL-095 | P2 | security | R3.1 | OTel collector and Tempo warn they bind `0.0.0.0` (4+4 occurrences) |
| DL-096 | P2 | excessive-log | R2.4 | Traefik logs 33 duplicate-service warnings (47% of log); winning config unclear |
| DL-097 | P1 | config | R1.6 | Duplicate Traefik dynamic config writers race: orchestrator handover + shared ingress config |
| DL-098 | P2 | abnormal | R2.4 | `svc-fleet` publishes ingress routes twice within 10s |
| DL-099 | P1 | security | R3.1 | Traefik encoded-path split-view warning (2 occurrences) |
| DL-100 | P3 | warn | R3.2 | Traefik warns new release 3.8.3 while running 3.6.25 |
| DL-101 | P2 | missing-log | R2.4 | Traefik has no access/ACME/error logs; dev compose lacks `--accesslog` JSON flags |
| DL-102 | P1 | security | R3.1 | Production Traefik access-log schema preserves Authorization/Cookie/Set-Cookie headers |
| DL-103 | P2 | missing-log | R2.3 | Drizzle gateway logs only 3 lifecycle lines; no connection/query/error visibility |
| DL-104 | P2 | missing-log | R2.4 | Scanner idle-monitor logs self-stop to a hidden file (container log is `tail -f /dev/null`) |
| DL-105 | P2 | wrong-log | R2.4 | Platform supervisors swallow failures or report missing service/task on Docker errors |
| DL-106 | P2 | missing-log | R2.4 | Additional supervisor/probe missing logs: local DB, managed-web payload, external probe, drift sweep |
| DL-107 | P2 | missing-log | R2.4 | Swallowed background errors across orchestrator, setup gate, fleet, runtime, node-agent |
| DL-108 | P2 | config | R2.1 | Logger falls back to console when pino is not loaded; levels/redaction/LOG_LEVEL are dead |
| DL-109 | P2 | missing-log | R2.2 | No access/request logs or request IDs in BFF/identity/project/health; captured errors lack request context |
| DL-110 | P2 | missing-log | R2.2 | Gate waits and readiness probes are completely silent |
| DL-111 | P2 | missing-log | R2.2 | Dashboard silently swallows proxy/health/auth/middleware catches; no app logs |
| DL-112 | P2 | missing-log | R2.2 | `svc-fleet` status-check, ingress DNS reconciler, mesh health monitor logs are silent |
| DL-113 | P2 | wrong-log | R2.2 | Node-agent misc raw console/bootstrap/join logs; `publishSwarmNodeId` errors swallowed |
| DL-114 | P2 | missing-log | R2.2 | Identity report/audit-retention schedulers and BFF metric sampler silently swallow failures |
| DL-115 | P2 | missing-log | R2.2 | Orchestrator node-config backfill logs only applied/write-failed; skipped/noop/agent-unavailable silent |
| DL-116 | P2 | missing-log | R2.2 | Healthchecks log no failure reason/body; cached boot preflight can leave `/health/ready` 200 after dependency failure |
| DL-117 | P3 | missing-log | R3.2 | Relay static/non-dev silent catches (Redis sessions, tunnel gateway, MCP, CLI) |
| DL-118 | P2 | missing-log | R2.3 | `doc-dev` logs only 14 idle lines; no request/compile/error logs; experimental notice |
| DL-119 | P2 | wrong-log | R2.1 | Missing per-line timestamps in dashboard/setup/doc/builder logs; dashboard dominated by duplicated failures |
| DL-120 | P2 | security | R3.1 | Dev-only auth/actor-claim secret fallbacks in compose risk accidental reuse |
| DL-121 | P3 | config | R3.2 | Expected, benign, static/non-dev, and “not hit” observations (no code action) |

## Findings requiring no code action (expected / static / non-dev)

- **Expected/no-code baseline:** DL-003 (`build-svc-node-agent-1` Exited(0) expected), DL-025 (Postgres graceful-shutdown `FATAL` benign), DL-121 (consolidated expected/benign/static/no-code observations: OTel ready/graceful, Tempo started/no errors, Traefik graceful stop/restart, Redis ready/AOF, setup expected 304/SSE/experimental notices, doc experimental notice, expected absences, no OOM/unhandled rejection/EADDRINUSE/etc.). Keep monitored as regression checks; no source change.
- **Baseline/operational notes:** DL-002 (20-service snapshot + coordinated recreation), DL-022 (one-off client reset; monitor unless recurring), DL-023 (initdb locale; document or configure), DL-026 (Redis overcommit host sysctl; host/config doc), DL-080 (setup hydration mismatch likely browser extension; verify/document; no server fix if extension-only), DL-117 (relay/MCP/CLI static/non-dev silent catches; fix only if those surfaces are enabled). Static/non-dev items are mapped to R3.2 so they stay visible in the matrix, not dropped.
- **Everything else is actionable** and mapped to an implementation task above; P0/P1 items block a healthy dev stack and must be resolved (or explicitly accepted with user/security sign-off) before releasing audit remediation.

## Verification of this roadmap

- Roadmap tasks: 18 (`R0.1`–`R0.5`, `R1.1`–`R1.6`, `R2.1`–`R2.5`, `R3.1`–`R3.2`).
- Findings mapped: **121/121** `DL-001`–`DL-121`, one primary task each, no duplicates/missing (see matrix).
- Validation commands respect AGENTS.md: workspace `bun check --no-script` or single filtered Turbo, never raw `eslint`/`tsc`; compose checks use `docker compose config -q`, YAML parse and `scripts/__tests__/compose-start-order.test.sh`; one validation command at a time; final repo-wide gate remains the primary integrator’s.
- No files outside this audit’s owned docs were modified by the audit; implementation requires integrator sequencing and code/config ownership decisions.
