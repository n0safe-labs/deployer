# Dev Docker Compose log audit — findings

> **Snapshot:** 2026-12-17 ~23:06–23:33 local times; final live state check
> 2026-12-18 00:15:37 UTC. **Scope:** compose project `nextjs-nestjs`, working
> directory `infra/docker/compose`, all 20 running-defined dev containers plus
> the dependency-builder refresh capture. **Audit was read-only:** no code,
> config or tests were changed and no compose command was run that mutates the
> stack. All findings, counts, excerpts and `file:line` references below are
> copied from the captured snapshot and the repository at the audit commit
> (`71537b808` plus the then-current uncommitted working tree).

## How to read this document

- **Severity:** `P0` critical (stack broken, active 500s, data/security exposure,
  broken core wiring), `P1` high (major functionality/auth/health/startup broken
  or misleading), `P2` medium (logging/observability gaps, noisy or confusing
  logs, hygiene), `P3` low (cosmetic drift, benign/expected observations, notes).
  Roadmap phases use the same `P0`–`P3` ordering.
- **Category:** `error`, `warn`, `abnormal`, `missing-log`, `wrong-log`,
  `excessive-log`, `config`, `security`.
- **Evidence convention:** `L/<file>:line` means the captured log artifact
  (produced with `docker logs <container> > <file> 2>&1`; see
  [`README.md`](./README.md) for the capture table and reproduction section).
  The temp capture directory is not in the repository; every load-bearing log
  line is quoted verbatim below and paired with the repository fix target.
  `C/` means `infra/docker/compose/` in earlier audit shorthand; this document
  writes repository paths explicitly.
- **Disposition:** `actionable` (roadmap task required), `expected/no-code`
  (record and monitor; no source change required), `static/non-dev` (not hit in
  this dev snapshot; fix only if the surface is used).
- **Snapshot counts are exact for the captured artifacts**; where an audit
  report count and a re-count differ by log boundary/restart, both are noted.
  Correlations across services are inferred from matching counts/timestamps
  because request IDs are largely missing (DL-109).

## Snapshot state and capture evidence

| Metric | Observed state |
| --- | --- |
| Compose services/containers | **20** declared dev services; every container has a matching log capture (`20` container logs + `dependency-builder-refresh.log`). |
| Final state | `nextjs-nestjs-dependency-builder-dev` **Restarting (1), unhealthy, 50 restarts** at the documented final check (after audit capture); **18 other services Up**; `nextjs-nestjs-build-svc-node-agent-1` **Exited (0)** expected. During capture the builder was still running/`health=starting` with restart count 3. |
| Missing healthchecks | **5 running services:** `dashboard-dev`, `doc-dev`, `otel-collector`, `traefik`, `edge-connector` (all `Healthcheck=NONE`). |
| Log rotation | None: all 20 containers use `json-file` with default unbounded rotation config. |
| Coordinated recreation | One stack-wide stop/recreate noted **23:13:18–23:13:19 → 23:14:42–23:14:44** (Postgres, Redis, Drizzle, OTel, Tempo, Traefik); not a crash loop. |
| Snapshot timestamps | Logs span ~23:06–23:33 on 2026-12-17 local time (BFF listing shows 11:22:07–11:29:25 PM). Captures were written ~23:30; refresh capture ~00:0x; final live check 00:15:37 UTC. |
| Builder log relationship | `nextjs-nestjs-dependency-builder-dev.log` (2,713 lines) is the prefix of `dependency-builder-refresh.log` (3,735 lines); both end mid-build. |
| Read-only | No uncommitted user files were modified by the audit; see [`ROADMAP.md`](./ROADMAP.md) for remediation only. |

### Snapshot/state findings

### DL-001 — Dependency-builder is in a restart/unhealthy crash loop [P0] [abnormal]
- **Service/area:** `dependency-builder` / dev stack startup gate.
- **Evidence:**
  - `infra/docker/compose/common/dependency-builder/docker-compose.config.dev.yml:236-251` — healthcheck tests `/app/dep-output/.initial-build-complete`, `start_period: 600s`, `restart: unless-stopped`.
  - Final live check after capture: `nextjs-nestjs-dependency-builder-dev` `Restarting (1)`, `unhealthy`, restart count **50**. Snapshot capture showed `status=running health=starting restarts=3 ExitCode=0 OOM=false`; health probes `ExitCode=1` with empty output.
  - `L/nextjs-nestjs-dependency-builder-dev.log:2205` — fatal watch build exit (full excerpt at DL-010).
- **Cause / impact:** Initial build fails, the stamp file is never written, the builder never becomes healthy, and `unless-stopped` restarts it forever; every app depending on `dependency-builder: service_healthy` is held behind it.
- **Fix direction:** Make build failures fail fast and visibly, remove/reset the marker at boot, bound restarts (`on-failure`/budget) or keep the container healthy-but-degraded with a clear failure status, and repair the underlying build failure (DL-008–DL-016) before gating apps on health.

### DL-002 — 20-service snapshot baseline and one coordinated recreation [P3] [config]
- **Service/area:** all dev compose services.
- **Evidence:**
  - Snapshot state: **20** services; **20** container log files + one orphan refresh capture; 18 services Up at final check, builder crash-looping, build-svc exited expected. No running-but-undeclared containers; `relay` and prod services are not running (expected).
  - Coordinated recreation: Postgres `FATAL: terminating connection due to administrator command` at `L/nextjs-nestjs-global-db.log:175-176`; Redis SIGTERM/shutdown at `L/nextjs-nestjs-services-redis.log:12-17`; Traefik graceful stop `23:13:18Z` and restart `23:14:44Z` at `L/nextjs-nestjs-traefik.log:17-22`; Drizzle stop/start at `L/nextjs-nestjs-drizzle-gateway.log:2`.
  - `infra/docker/compose/docker-compose.services.dev.yml` / `docker-compose.dev.yml` — 20-service dev topology.
- **Cause / impact:** Expected audit baseline and coordinated stack recreation, not a crash loop. Recording it prevents misclassifying the restart-window errors (proxy resets, shutdown logs) as independent faults.
- **Fix direction:** No source action; keep this baseline in future log-audit comparisons and distinguish coordinated recreates from crash loops.

### DL-003 — `build-svc-node-agent-1` Exited(0) is expected one-shot completion [P3] [config] — expected/no-code
- **Service/area:** `build-svc-node-agent` one-shot image producer.
- **Evidence:**
  - `L/nextjs-nestjs-build-svc-node-agent-1.log:1`: `mesh agent image built: deployer-svc-node-agent:dev`.
  - `infra/docker/compose/docker-compose.services.dev.yml:543-562` — build producer with `restart: 'no'`; `node-agent` depends on it with `condition: service_completed_successfully` (`infra/docker/compose/common/node-agent/docker-compose.config.yml:54-57`).
- **Cause / impact:** Expected completion; not missing logs or a failed service.
- **Fix direction:** None. Keep the one-shot `service_completed_successfully` dependency; exclude from failure counts.

### DL-004 — Five running services have no healthchecks [P2] [missing-log]
- **Service/area:** `dashboard-dev`, `doc-dev`, `otel-collector`, `traefik`, `edge-connector`.
- **Evidence:**
  - Container inspect: all five `Healthcheck=NONE`.
  - `infra/docker/compose/common/doc/docker-compose.config.dev.yml:5-60` (no healthcheck); `infra/docker/compose/common/observability/docker-compose.config.yml:11-37` (otel-collector has no healthcheck; tempo does at `:33-37`); `infra/docker/compose/common/traefik/docker-compose.config.yml:7-55` (no healthcheck); `infra/docker/compose/docker-compose.services.dev.yml:584-604` (edge-connector no healthcheck); dashboard dev config extends no healthcheck.
- **Cause / impact:** Docker cannot report dead/hung state for the console, docs, collector, ingress, or edge connector; failures surface only indirectly (e.g. proxy failures), and logs have no probe context.
- **Fix direction:** Add lightweight image/dependency-appropriate healthchecks (HTTP for dashboard/doc/edge as applicable, `/health` or filesystem spec check for otel/traefik) with conservative `start_period`; validate with compose config and inspect.

### DL-005 — No container log rotation/driver size limits [P2] [config]
- **Service/area:** all 20 containers.
- **Evidence:**
  - Container inspect (`HostConfig.LogConfig`): all 20 `Type=json-file`; default rotation (`max-size`/`max-file` absent).
  - Compose dev/prod services declare no `logging:` options; `infra/docker/compose/docker-compose.dev.yml`, `docker-compose.services.dev.yml`, `docker-compose.prod.yml`.
- **Cause / impact:** Unbounded disk growth on dev hosts; long-running crash loops (builder, repeated builds) accelerate growth.
- **Fix direction:** Add shared `x-logging` anchor (`json-file`, `max-size: 10m`, `max-file: 5`) to all dev/prod services, including included observability/traefik/db, or document a host daemon-level default; verify with `docker inspect`.

### DL-006 — Second builder startup never logs gate open/watch/summary/error; captured log ends mid-build [P2] [missing-log]
- **Service/area:** `dependency-builder`.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:2205-2213` restart; second build `:2369-2370` (`volume was incomplete; building the union before opening the gate`); captured log ends `:2712-2713` at:
    ```text
    @deployer/runtime-contracts:build:types: cache miss, executing f09ffc41d54c208a
    @deployer/runtime-contracts:build:types: $ bun --bun pkg-build --types
    ```
  - `dependency-builder-refresh.log:3285` fourth cycle starts 23:33:01, reaches `:3494` volume incomplete, ends `:3735` mid-build; no gate-open, watch-mode, summary or terminal error line after restart.
  - `tooling/dependency-builder/src/main.ts:56-62` (error handler), `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts:854-856`.
- **Cause / impact:** Fatal stderr is not flushed/terminated before `process.exit(1)`, and the captured artifact is a live snapshot ending mid-build; operators cannot see whether the retry opened the gate or failed again.
- **Fix direction:** Flush fatal diagnostics synchronously and terminate lines cleanly; add explicit boot/phase markers (`build start`, `build summary`, `gate open`, `watch mode`) and capture trailing logs with a complete-tail policy; see DL-016.

### Dependency-builder findings

### DL-007 — Healthcheck stamp is never written after failed initial build [P0] [error]
- **Service/area:** `dependency-builder` / health gate.
- **Evidence:**
  - `infra/docker/compose/common/dependency-builder/docker-compose.config.dev.yml:236-250`:
    ```yaml
    healthcheck:
      test: ["CMD-SHELL", "test -f /app/dep-output/.initial-build-complete"]
      interval: 2s
      timeout: 3s
      retries: 3
      start_period: 600s
    restart: unless-stopped
    ```
  - `tooling/dependency-builder/src/commands/build.command.ts:119-120` removes the marker each boot (`rmSync(marker, { force: true })`); `:202-203` writes it only after success.
  - `L/nextjs-nestjs-dependency-builder-dev.log:1964` failed project contract build; no stamp line; apps wait for `dependency-builder: service_healthy` (`infra/docker/compose/docker-compose.dev.yml:110-111`, `:158-159`, etc.).
- **Cause / impact:** Any initial build failure leaves `/app/dep-output/.initial-build-complete` absent; the healthcheck exits 1 forever and the builder crash-loops (DL-001), blocking the entire tier.
- **Fix direction:** Fix build failures first (DL-008–DL-016), then ensure the marker is written only after a verified successful union publish; on failure, log the failed task + stderr tail and exit non-zero; adjust healthcheck to surface failure state clearly and avoid `unless-stopped` infinite loops (use bounded restart or orchestrator-managed retry).

### DL-008 — `@deployer/bff-contracts:build:types` fails twice with no TypeScript diagnostics [P0] [error]
- **Service/area:** `dependency-builder` / `@deployer/bff-contracts` build.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:1130-1132,1147` and last `:1608-1610,1622` (refresh log has three bff failures at `:1130,:1608,:3265` and ERROR lines `:1147,:1622,:3277`):
    ```text
    @deployer/bff-contracts:build:types: x types build failed
    @deployer/bff-contracts:build:types: error: "pkg-build" exited with code 1
    @deployer/bff-contracts:build:types: error: script "build:types" exited with code 1
    @deployer/bff-contracts#build:types:  ERROR  command (/app/packages/contracts/bff) /usr/local/bin/bun run build:types exited (1)
    ```
  - No `error TS...` diagnostics anywhere in the builder logs (count 0).
  - Working tree at audit: modified `packages/contracts/bff/modules/config/upgrade.ts` (uncommitted per git status; see DL-017); stale `dist/types` possible.
- **Cause / impact:** Types build fails (likely a type error in the uncommitted contract change and/or symlink/watch race), but `pkg-build` hides compiler diagnostics. Stale types propagate to dependent services or block the gate.
- **Fix direction:** Enter `packages/contracts/bff`, run the workspace validation using the repo gate (`bun check --no-script` or `bun x turbo run lint type-check test --filter=@deployer/bff-contracts` per AGENTS), fix the type error in the touched contract files, ensure `pkg-build` forwards `tsc` diagnostics to stderr, and verify the build succeeds before the builder gate opens. Coordinate with the owner of the uncommitted `upgrade.ts` change.

### DL-009 — `@deployer/project-contracts:build:types` fails once with the same shape [P0] [error]
- **Service/area:** `dependency-builder` / `@deployer/project-contracts` build.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:1945-1947,1964` (refresh adds a second failure `:2714`/`:2728`):
    ```text
    @deployer/project-contracts:build:types: x types build failed
    @deployer/project-contracts:build:types: error: "pkg-build" exited with code 1
    @deployer/project-contracts:build:types: error: script "build:types" exited with code 1
    @deployer/project-contracts#build:types:  ERROR  command (/app/packages/contracts/project) /usr/local/bin/bun run build:types exited (1)
    ```
  - Working tree at audit: uncommitted/untracked `packages/contracts/project/index.ts`, `modules/service/index.ts`, `internal.ts`, `internal.spec.ts`, `modules/workload-config/` (DL-017).
- **Cause / impact:** Same missing-diagnostics failure mode; project contract consumers receive stale artifacts and the builder restart loop continues.
- **Fix direction:** Run the targeted contract workspace validation (`bun check --no-script` in `packages/contracts/project`, or one filtered Turbo run) after reconciling uncommitted work, fix type/export errors, and make `pkg-build` report the compiler tail; assert `@deployer/project-contracts#build:types` succeeds in a clean builder cycle.

### DL-010 — Turbo watch exits fatally at 23:27:46 and refresh repeats failures at 23:30/23:33 [P0] [error]
- **Service/area:** `dependency-builder` / Turbo watch process.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:1` first startup at 11:14:42 PM; `:2202-2205` fatal exit/restart at 23:27:46:
    ```text
    Finishing writing to cache...
      x Package change channel closed.

    BuildFailedError: Command failed with exit code 1: watch build --cache-dir=/opt/turbo-cache --filter=!./apps/**[Nest] 1  - 12/17/2026, 11:27:46 PM     LOG [NestFactory] Starting Nest application...
    ```
  - `L/dependency-builder-refresh.log:2730-2733` (23:30 failure: `94 successful, 107 total`, `Cached: 0 cached, 107 total`, `Failed: @deployer/project-contracts#build:types`), `:3279-3282` (23:33 failure: `105 successful, 113 total`, `80 cached`, `Failed: @deployer/bff-contracts#build:types`), and fatal lines `:2736,:3285`:
    ```text
    BuildFailedError: Command failed with exit code 1: run build --cache-dir=/opt/turbo-cache --filter=!./apps/**[Nest] 1  - 12/17/2026, 11:33:01 PM     LOG [NestFactory] Starting Nest application...
    ```
  - `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts:854-856` throws `BuildFailedError` on non-zero exit; `:890-914` scopes with `--filter=!./apps/**`.
- **Cause / impact:** The initial/build watch pass exits 1 (`x Package change channel closed.`), the container restarts, and the retry cycles repeat. Each restart removes the gate marker, keeping applications blocked and causing constant rebuild churn.
- **Fix direction:** Make failed contract builds fail with captured diagnostics (DL-008/009/016), then verify one clean `turbo watch` cycle reaches watch mode without exit; if watch dies, exit with a bounded retry and retain failure context; add a regression test/script asserting build gate marker + watch start.

### DL-011 — Every boot reports incomplete volume and rebuilds the entire union (136 tasks, 0 cached, 2m8s) [P1] [abnormal]
- **Service/area:** `dependency-builder` / volume publication.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:219-220` and `:2369-2370` (2/2 boots; refresh/inspection counts 4 cycles):
    ```text
    [dependency-builder:BuildCommand] volume was incomplete; building the union before opening the gate
    [dependency-builder:TurboRunner] building the union: turbo run build --cache-dir=/opt/turbo-cache --filter=!./apps/**
    ```
  - First build summary `:720-722`: `Tasks: 136 successful, 136 total`; `Cached: 0 cached, 136 total`; `Time: 2m8.369s`. Gate open at `:724` is the only gate-open line.
  - `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts:230` (`isDirEmpty(target)` sets `allPublished = false`), `:890-914` (`--filter=!./apps/**`); linked `@deployer/setup-ui` under `apps/**` (`:178,:2344`) is excluded from the filter while its target remains empty — likely makes `isDirEmpty` false on every boot.
- **Cause / impact:** The intended “image-baked artifacts adopted immediately” fast path is never taken; every boot blocks the gate for ~2 minutes and burns CPU/IO; cold image Turbo cache gets zero hits.
- **Fix direction:** Include/apps-scoped handling for linked `apps/setup/ui` (or exclude it consistently from publication/emptiness check), add a test that seeds/adopts the volume and asserts the gate opens without rebuilding; ensure `Cached` hits from baked `/opt/turbo-cache` on a warm boot or document why cold rebuild is expected; verify with a clean builder restart.

### DL-012 — Turbo cache replay detaches `dist/` symlinks; 72 warnings and relink bursts 43/4/25 [P1] [warn]
- **Service/area:** `dependency-builder` / Turbo cache replay publication.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:1312` (72 occurrences, 45 distinct packages, 7 bursts; burst lines `:1312-1354` (43), `:1444` (1), `:1452-1454` (3), `:2080-2081` (2), `:2086-2092` (7), `:2099-2103` (5), `:2140-2150` (11)):
    ```text
    [dependency-builder:TurboRunner] packages/auth/dist is a REAL directory where a symlink into /app/dep-output is expected — a Turbo cache replay detached it from the shared volume. Re-publishing its contents and re-linking; consumers read the previous volume tree until this completes.
    ```
  - Reconciliation summaries `L/dependency-builder-refresh.log:1355,:1455,:2155`:
    ```text
    reconciled published output: 43 re-linked, 0 created, 23 unchanged
    reconciled published output: 4 re-linked, 0 created, 62 unchanged
    reconciled published output: 25 re-linked, 0 created, 41 unchanged
    ```
  - Source: `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts:222-238`, `:247-...` (re-linking) and `:862-880` cache-dir rationale.
- **Cause / impact:** Turbo replay replaces symlinked `dist/` with real directories; consumers can read stale artifacts until the periodic reconcile runs. The warnings are unlabeled/noisy and hide the real volume-publication bug.
- **Fix direction:** Avoid symlink-over-output replay collision (publish from a copy/staging tree, or reconfigure outputs/volume), make re-link deterministic and atomic, and reduce per-package logs to a summary; add a test that runs a cached replay and asserts every published `dist` remains linked into `/app/dep-output` and consumers see the new artifact.

### DL-013 — Build error is concatenated with the next Nest startup on one line [P2] [wrong-log]
- **Service/area:** `dependency-builder` / fatal error formatting.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:2205` (refresh repeats at `:2736,:3285`):
    ```text
    BuildFailedError: Command failed with exit code 1: watch build --cache-dir=/opt/turbo-cache --filter=!./apps/**[Nest] 1  - 12/17/2026, 11:27:46 PM     LOG [NestFactory] Starting Nest application...
    ```
  - `tooling/dependency-builder/src/main.ts:56-62`, `tooling/dependency-builder/src/core/errors.ts:71-80` (error logger does not terminate/flush the line before process exit).
- **Cause / impact:** Newline corruption merges the fatal error with the next process startup line, breaking log parsing and obscuring the last failure evidence.
- **Fix direction:** Ensure fatal logging writes a complete line ending and flushes stdout/stderr synchronously before `process.exit(1)`; avoid unstructured Error coercion in nest-commander errorHandler; add a small test asserting multi-line fatal formatting.

### DL-014 — Builder warnings lack WARN level and timestamps (72 occurrences) [P2] [wrong-log]
- **Service/area:** `dependency-builder` / logger output.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:1312` (72 `REAL directory` lines; 0 contain `WARN`/`warn`/`warning`; only 10 Nest startup lines carry timestamps):
    ```text
    [dependency-builder:TurboRunner] packages/auth/dist is a REAL directory where a symlink into /app/dep-output is expected ...
    ```
  - `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts:222-238` calls `this.logger.warn(...)`; logger fallback is DL-108 (`vendor/packages/logger/src/index.ts:56-68,194-210,504-526`).
- **Cause / impact:** Warnings cannot be filtered by level or ordered across services; operators see a wall of unprefixed text with 10 timestamps total.
- **Fix direction:** Fix logger fallback/pino loading (DL-108), include ISO timestamp + level + scope + task/package in every line, and dedupe burst warnings into a summary with per-package details at debug.

### DL-015 — Build output is ~76–80% of the log with 445 `pkg-build` invocations and no summary [P2] [excessive-log]
- **Service/area:** `dependency-builder` / build log verbosity.
- **Evidence:**
  - Refresh capture: build-output lines `^@...:build` = **2,849/3,735 = 76.28%** (all `^@` 2,854/3,735 = 76.41%); dev prefix 2,221/2,713 = 81.87%; combined ~78.6%; prompt range ~76–80%.
  - `$ bun --bun pkg-build --types`: **445** lines in refresh (341 in dev prefix); plain pkg-build 329; total `$ bun --bun pkg-build*` 790; ~64 `adopted/linked` lines; `volume was incomplete` 4 times across refresh cycles.
  - `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts:222-238`; `tooling/dependency-builder/src/services/union-planner/union-planner.service.ts:128-135`.
- **Cause / impact:** Real failures are buried in per-package build chatter; logs are huge and slow to inspect, and there is no concise task summary/error digest.
- **Fix direction:** Aggregate package build output into a per-run summary (counts, elapsed, cache hits, failures) and emit per-package lines only on failure or at debug; preserve failed task output verbatim; add a log-volume check or golden fixture in tests.

### DL-016 — Failure diagnostics are missing: no TS diagnostics, fatal stderr not flushed, no failed task detail [P1] [missing-log]
- **Service/area:** `dependency-builder` / error reporting.
- **Evidence:**
  - `L/nextjs-nestjs-dependency-builder-dev.log:1964` and refresh `:1147,:1964,:3277` show only `ERROR command (...) /usr/local/bin/bun run build:types exited (1)`; no `error TS`/fatal/stderr lines anywhere.
  - `L/dependency-builder-refresh.log:3285` ends mid-build after the next restart; `BuildFailedError` only wraps command + exit code.
  - Source: `tooling/dependency-builder/src/main.ts:56-62` (`logger.error(...)` then `process.exit(1)`), `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.ts:854-856`, `tooling/dependency-builder/src/core/errors.ts:71-80`:
    ```ts
    super(`Command failed with exit code ${String(exitCode)}: ${command.join(' ')}`)
    ```
- **Cause / impact:** Crash reason, failed package, and compiler/type diagnostics are lost; operators cannot distinguish type errors, missing modules, or symlink races without entering the container.
- **Fix direction:** Capture child stdout/stderr including TS diagnostics, include failed task + exit code + tail in `BuildFailedError`, flush synchronously before exit, and emit one structured error summary; verify the next failure displays the compiler error (test fixture with a deliberate type error).

### DL-017 — Contract package working trees contain uncommitted/untracked changes during the audit [P3] [config]
- **Service/area:** `packages/contracts/bff`, `packages/contracts/project` / workspace hygiene.
- **Evidence:**
  - Git status at audit: modified `packages/contracts/bff/modules/config/upgrade.ts`; untracked/modified `packages/contracts/project/index.ts`, `modules/service/index.ts`, `internal.ts`, `internal.spec.ts`, `modules/workload-config/` (plus other repo WIP; see root `git status`).
  - Contract build failures DL-008/009 mention these packages; no commit pinned the audit baseline.
- **Cause / impact:** Build failures cannot be attributed cleanly to committed code; fixing/committing must preserve user WIP and validate against the intended change set.
- **Fix direction:** Preserve the user's WIP; coordinate with the integrator to commit/isolate contract changes before validating the builder fix; re-run targeted workspace checks after confirming a clean or documented diff; record the exact commit in release notes.

### Postgres, migrations, leases, and Redis

### DL-018 — `control_plane_leases` relation is missing: 112 errors + 112 statements every ~5s [P0] [error]
- **Service/area:** `global-db` / orchestrator control-plane lease recorder.
- **Evidence:**
  - `L/nextjs-nestjs-global-db.log:59-60` first error; `:303-304` last error; **112** ERROR lines and **112** matching `STATEMENT` lines:
    ```text
    2026-12-17 23:08:36.271 UTC [271] ERROR:  relation "control_plane_leases" does not exist at character 13
    2026-12-17 23:08:36.271 UTC [271] STATEMENT:  insert into "control_plane_leases" ("lease", "holder_id", "epoch", "acquired_at", "renewed_at", "expires_at", "released_at", "metadata") values ($1, $2, $3, $4, $5, $6, $7, default) on conflict ("lease") do update set "holder_id" = $8, "epoch" = $9, "acquired_at" = $10, "renewed_at" = $11, "expires_at" = $12, "released_at" = $13
    ```
  - Two windows: `23:08:36.271`–`23:13:16.217` and `23:17:14.706`–`23:21:55.291`; steady ~5s cadence (one gap across the coordinated DB restart). Errors stop at `23:21:55.291`; the snapshot cannot prove whether a migration fixed them or the caller stopped.
  - Source expectation: `apps/api/shared/src/core/modules/database/services/control-plane-lease.recorder.ts:43-61` inserts into `control_plane_leases`; schema/migration 0131 referenced in `:23-24`.
- **Cause / impact:** Lease evidence/fencing persistence fails; leadership coordination/observability is degraded, and the DB is flooded with errors. Missing migration/wrong database/schema are candidates.
- **Fix direction:** Apply/verify the `control_plane_leases` migration on the correct compose DB before leadership starts (verify schema/table exists, migration state), then confirm the insert succeeds with no PG errors; add a migration-precondition or health probe test and verify lease row renewal over >30s. After fix, confirm errors stay at zero through a restart.

### DL-019 — Orchestrator emits 56 lease warnings and hides the real PG error behind “The store is unavailable.” [P1] [wrong-log]
- **Service/area:** `svc-orchestrator` / `ControlPlaneLeaderService` + storage error boundary.
- **Evidence:**
  - `L/nextjs-nestjs-svc-orchestrator-dev.log:189` first and `:261` last; **56**:
    ```text
    [23:17:14.715] WARN (#277): Control-plane lease recorder failed (acquire): The store is unavailable.
    [23:21:55.297] WARN (#277): Control-plane lease recorder failed (acquire): The store is unavailable.
    ```
  - `apps/api/shared/src/core/modules/database/services/control-plane-leader.service.ts:129-133` (`causeMessage` reads only `cause.message`), `:220-237` (`persist` logs `causeMessage(cause)`), `apps/api/shared/src/core/modules/database/storage.ts:29-46` (`publicMessage(): 'The store is unavailable.'` wraps concrete cause).
- **Cause / impact:** The actual `relation "control_plane_leases" does not exist` cause is discarded before logging; operators see only a generic store warning and cannot distinguish schema, connectivity, or permission faults.
- **Fix direction:** Unwrap cause chains in `causeMessage` (bounded/sanitized) and log PG relation/code/message server-side without secrets; keep the public error generic only at the API boundary. Add a unit test asserting a nested StorageFailure/PG cause produces the underlying relation message in server logs while API output stays sanitized.

### DL-020 — Lease warning/DB error storm every ~5s with no backoff, dedupe or migration deferral [P2] [excessive-log]
- **Service/area:** `svc-orchestrator` / lease retry supervision + `global-db`.
- **Evidence:**
  - **56** orchestrator `Control-plane lease recorder failed (acquire)` warnings (DL-019) and **112** global-db relation/STATEMENT errors (DL-018) over ~13 minutes (two windows); retry cadence ~5s.
  - `apps/api/shared/src/core/modules/supervision/supervisors.module.ts:89-106` (periodic supervisor retry loop); `apps/api/shared/src/core/modules/database/services/control-plane-leader.service.ts:235` (warning on every attempt); `:186-194` documents pending acquisition retry on next held tick.
- **Cause / impact:** Pre-migration retries spam both logs and obscure other failures; repeated identical warnings drown signal.
- **Fix direction:** Defer lease recording until migrations are confirmed applied (or treat missing relation as non-actionable with backoff), throttle/dedupe warnings by cause key with a summary count, and add retry jitter; test that repeated failures emit one transition log and recover silently.

### DL-021 — Slow checkpoint takes 195.147s (write=192.058s) [P1] [abnormal]
- **Service/area:** `global-db` / Postgres IO.
- **Evidence:**
  - `L/nextjs-nestjs-global-db.log:305-307`:
    ```text
    2026-12-17 23:24:43.250 UTC [27] LOG:  checkpoint starting: time
    2026-12-17 23:27:58.397 UTC [27] LOG:  checkpoint complete: wrote 1786 buffers (10.9%); 0 WAL file(s) added, 0 removed, 1 recycled; write=192.058 s, sync=2.884 s, total=195.147 s; sync files=2204, longest=0.051 s, average=0.002 s; distance=18012 kB, estimate=18012 kB; lsn=0/30D0590, redo lsn=0/2B203F0
    ```
  - Earlier checkpoint `:122` had `write=4.236 s, total=4.292 s` for 45 buffers; next checkpoint starts `:308` with no completion in snapshot.
- **Cause / impact:** Severe write-phase IO stall/contention (192s write vs 2.9s sync); likely host disk pressure or resource contention during dev stack startup. Delays commits and can cascade to timeouts.
- **Fix direction:** Check host disk/IO pressure, Colima VM disk, Postgres shared_buffers/checkpoint settings, and concurrent builds (builder/scanner image builds). Record baseline checkpoint timing after reducing concurrent cold builds; add a DB metrics/log alert threshold and verify normal checkpoint completes within expected bounds.

### DL-022 — One-off client connection reset [P3] [warn]
- **Service/area:** `global-db` / client connection.
- **Evidence:**
  - `L/nextjs-nestjs-global-db.log:306`:
    ```text
    2026-12-17 23:25:09.575 UTC [838] LOG:  could not receive data from client: Connection reset by peer
    ```
  - Count **1**; no DB crash/restart line at that time.
- **Cause / impact:** A client container/connection disconnected abruptly (likely restart/watch reload); one-off, no evidence of data loss.
- **Fix direction:** Monitor/correlate with container stops; no code action unless it repeats. If it tracks graceful restarts, close pools cleanly before exit; note as expected transient in runbook.

### DL-023 — Initdb locale warnings (missing `locale`, no usable system locales) [P3] [warn]
- **Service/area:** `global-db` / Postgres initdb.
- **Evidence:**
  - `L/nextjs-nestjs-global-db.log:18-19`:
    ```text
    sh: line 0: locale: not found
    2026-12-17 23:06:06.854 UTC [34] WARNING:  no usable system locales were found
    ```
- **Cause / impact:** Alpine/musl Postgres image lacks locale binaries; init still completed UTF8, but requested locale/collation behavior may differ from host expectations.
- **Fix direction:** Document UTF8/C locale behavior or configure `POSTGRES_INITDB_ARGS`/locale packages if collation matters; verify initdb succeeds cleanly; low priority in dev.

### DL-024 — Initdb enables `trust` authentication for local connections [P2] [security]
- **Service/area:** `global-db` / Postgres auth config.
- **Evidence:**
  - `L/nextjs-nestjs-global-db.log:28-29`:
    ```text
    initdb: warning: enabling "trust" authentication for local connections
    initdb: hint: You can change this by editing pg_hba.conf or using the option -A, or --auth-local or --auth-host, the next time you run initdb.
    ```
  - `infra/docker/compose/common/database/global/docker-compose.config.yml:35-43` (postgres:16-alpine image, POSTGRES_* env, no `POSTGRES_INITDB_ARGS`/auth override).
- **Cause / impact:** Default initdb convenience enables trust for local connections; acceptable for isolated dev but must not leak to non-dev/shared hosts. Container has no published host port (compose comment `:44-46`), which limits exposure.
- **Fix direction:** Keep dev-only and explicitly validate non-dev uses `scram-sha-256`/secrets; optionally set `POSTGRES_INITDB_ARGS`/`pg_hba.conf` for deterministic auth and document in firewall/security runbook. Add compose config check that production never inherits dev trust warning defaults.

### DL-025 — Graceful restart `FATAL: terminating connection due to administrator command` is benign [P3] [config] — expected/no-code
- **Service/area:** `global-db` / coordinated stack recreation.
- **Evidence:**
  - `L/nextjs-nestjs-global-db.log:175-176`:
    ```text
    2026-12-17 23:13:18.185 UTC [270] FATAL:  terminating connection due to administrator command
    2026-12-17 23:13:18.185 UTC [263] FATAL:  terminating connection due to administrator command
    ```
  - Matches coordinated recreation (DL-002); Postgres restarts normally and serves afterward.
- **Cause / impact:** Expected backend termination during graceful shutdown; not a crash or data-loss event.
- **Fix direction:** None; annotate baseline/runbook so future triage does not treat restart-window `FATAL` lines as faults.

### DL-026 — Redis warns memory overcommit disabled on both boots [P3] [warn]
- **Service/area:** `services-redis` / host VM sysctl.
- **Evidence:**
  - `L/nextjs-nestjs-services-redis.log:1,18` (2 occurrences, once per boot):
    ```text
    1:C 17 Dec 2026 23:06:06.341 # WARNING Memory overcommit must be enabled! Without it, a background save or replication may fail under low memory condition. Being disabled, it can also cause failures without low memory condition, see https://github.com/jemalloc/jemalloc/issues/1328. To fix this issue add 'vm.overcommit_memory = 1' to /etc/sysctl.conf and then reboot or run the command 'sysctl vm.overcommit_memory=1' for this to take effect.
    ```
  - `infra/docker/compose/common/redis/docker-compose.config.yml` (no sysctl setting); host `vm.overcommit_memory` likely `0`.
- **Cause / impact:** Background save/replication can fail under low memory; no current failure logged. Redis `Ready to accept connections tcp`, AOF, SIGTERM shutdown benign (`L/...redis.log:11-17,35`).
- **Fix direction:** Set/document host `vm.overcommit_memory=1` for dev hosts (or document operational tradeoff and monitor BGSAVE failures); add to dev setup/preflight docs. No container-code change needed.

### Authorization, authentication, and validation

### DL-027 — `svc-identity` throws 16 unhandled `accessDeferred` defects → 16 HTTP 500s under enforce [P0] [error]
- **Service/area:** `svc-identity` / access ledger + organization controllers.
- **Evidence:**
  - `L/nextjs-nestjs-svc-identity-dev.log:306-308` first; last `:524-535`; 16 defect lines/`ledger.ts:47:46`/16 `InternalErrorInsightService`/ORPC 500:
    ```text
    [svc-identity] defect 88b1b02e-4c17-4f14-8a0e-6a68bfa06b77 Error: access never decided: an accessDeferred procedure finished without a Resource.require(...)
        at <anonymous> (/app/dep-output/packages/nest/effect/src/access/ledger.ts:47:46)
    [Nest] 361 - 12/17/2026, 11:22:43 PM ERROR [InternalErrorInsightService] Captured internal error: {"traceId":"d459d33c-2ee2-4912-a8ef-cdab1a1ed7df","source":"orpc","error":{"name":"ORPCError","message":"Internal Server Error"}...}
    ```
  - 16 affected procedures (access audit `:295`): `OrganizationController.list/create/get/update/remove/switchContext`; `OrganizationMemberController.list/setRole/remove/leave/transferOwnership`; `OrganizationInvitationController.list/create/revoke/accept/decline`.
  - Identity runs `AUTHZ_MODE=enforce`; access audit counts 196 procedures declare access, 0 do not, 5 public, 81 delegated, 16 deferred strict. Source: `packages/nest/effect/src/access/ledger.ts:27-47`; `packages/nest/effect/src/boundary/boundary.ts:48-52` raw `console.error`; `apps/api/shared/src/core/middlewares/internal-error/internal-error-insight.service.ts:68,108-111`; `apps/api/shared/src/core/modules/auth/orpc/interceptors/interceptors.ts`.
  - Each missing `Resource.require` creates defect + captured internal error + ORPC stack (3+ dumps, no procedure/route ID).
- **Cause / impact:** Under enforce, completing an `accessDeferred` procedure without a `Resource.require(...)` decision is treated as an internal defect → HTTP 500 for 16 organization/member/invitation APIs. Users cannot list/manage orgs, members, or invitations.
- **Fix direction:** Add/repair explicit `Resource.require(...)` authorization decisions (or `accessAudit`-compliant declarative access) for all 16 procedures, matching their intended org/member/invitation rules; add tests that each procedure resolves an access decision under enforce; reduce duplicate stack logging to one structured error with procedure/route/correlation; verify access audit drops deferred count to 0 and no defects appear.

### DL-028 — BFF logs 16 matching unhandled ORPC 500s; insight payload omits route/request/correlation IDs [P1] [missing-log]
- **Service/area:** `bff` / `InternalErrorInsightService` + ORPC error capture.
- **Evidence:**
  - `L/nextjs-nestjs-bff-dev.log:1108-1124` first, `:5884-5892` last (16 errors; 4 lines each; includes traceId `7871bba0-...`; last traceId `734cf5c7-624f-454b-a665-ebae40771dd5` at 11:29:00 PM):
    ```text
    [Nest] 363 - 12/17/2026, 11:22:44 PM ERROR [InternalErrorInsightService] Captured internal error: {"traceId":"7871bba0-607e-4380-b4f7-3cbd080ab69c","source":"orpc","error":{"name":"ORPCError","message":"Internal Server Error"},"modules":[{"module":"orpc","details":{"code":"INTERNAL_SERVER_ERROR","message":"Internal Server Error","causeName":"ResponseError"}},{"module":"fallback","details":{"name":"ORPCError","message":"Internal Server Error"}}]}
    ORPCError: Internal Server Error
        at createORPCErrorFromJson (.../@orpc/client/...mjs:22:21)
    ```
  - `apps/api/shared/src/core/middlewares/internal-error/internal-error-insight.service.ts:69-118` (payload construction), `:220-231` (description ignores `ORPCError.data.correlationId`, only code/status/message/causeName); `packages/effect/orpc/src/handle/handle.ts:129-131`; `interceptors.ts:134-136,191-193` calls `capture(error, { source: 'orpc' })` without the request context.
- **Cause / impact:** Matching 16 identity 500s are observable only as unhandled ORPC client errors; payload lacks route/method/requestId/correlationId, traceId is random and unrelated to `[domain]` correlation UUIDs, and identity defect lines use different UUIDs. Cross-service troubleshooting is impossible.
- **Fix direction:** Mount/propagate request context, include `correlationId`, route/method, requestId and cause chain in insight payload; use the same correlation ID across identity defect + BFF error + logs; add test asserting captured 500 includes route + correlationId matching response `x-request-id`. (See also DL-109.)

### DL-029 — Stale/invalid background API key causes 61 anonymous session lookups and 61 401s [P0] [error]
- **Service/area:** `bff`, `svc-fleet`, `svc-runtime`, `svc-identity` / background API key.
- **Evidence:**
  - `.env.local` contains a `dk_` `OBSERVABILITY_BACKGROUND_API_KEY` that the API rejects (`apps/api/tier/bff/src/clients/service-auth-context.ts:118-122` resolves it); `scripts/provision-observability-key.ts` is the documented provisioning path.
  - Counts of `session lookup failed, treating the caller as anonymous: APIError: Invalid API key.` plus paired `Refused [UNAUTHORIZED]: Authentication required`: **fleet 27 + 27** (`L/nextjs-nestjs-svc-fleet-dev.log:382-383` first, `:469` last), **runtime 25 + 25** (`:509-510` first, `:618` last), **identity 9 + 9** (`:303-304` first, `:539` last); total 61 + 61 across 9 waves at 23:22:11–23:29:25.
  - Example:
    ```text
    [23:22:11.068] WARN (#407): session lookup failed, treating the caller as anonymous: APIError: Invalid API key.
    [Nest] 360 - 12/17/2026, 11:22:11 PM WARN [ORPC Errors] Refused [UNAUTHORIZED]: Authentication required
    ```
  - Exact log text is `Invalid API key` (no `stale` text); identity log has only 9 `Refused [UNAUTHORIZED]` (no server-side forbidden/storage refusals).
- **Cause / impact:** Every scheduled background call uses an invalid credential and is treated as anonymous, producing 401s and denying service-to-service reads. It also masks whether callers are configured at all.
- **Fix direction:** Run `scripts/provision-observability-key.ts` to mint/rotate a valid key, store it only in `.env.local`/secret config, recreate containers, and validate key at startup (fail fast or explicit degraded mode); use a single structured refusal log with credential source/route/method (DL-039); verify 0 `Invalid API key` and 0 auth-required refusals over multiple ticks.

### DL-030 — All five BFF platform metric sources are blind: 45 warnings across 9 alert ticks [P0] [error]
- **Service/area:** `bff` / platform metrics + alerts.
- **Evidence:**
  - `L/nextjs-nestjs-bff-dev.log:1102-1106` first round, last `:5893-5897`; **45** WARN lines = 5 metrics × 9 ticks (times 23:22:11, 23:23:18, 23:24:19, 23:25:27, 23:26:27, 23:27:28, 23:28:14, 23:28:24, 23:29:25):
    ```text
    [23:22:11.015] WARN (#462): Platform metric "backups" not read: Authentication required
    [23:22:11.103] WARN (#439): Platform metric "engine" not read: Authentication required
    [23:22:11.111] WARN (#438): Platform metric "nodes" not read: Authentication required
    [23:22:11.136] WARN (#470): Platform metric "apiTokens" not read: Authentication required
    [23:22:11.203] WARN (#466): Platform metric "certificates" not read: Authentication required
    ```
  - `apps/api/tier/bff/src/modules/platform-metrics/domain/platform-metrics.read-outcome.ts:59-65`; `.../services/platform-metrics/platform-metrics.service.ts:97-102`; alert interval `apps/api/tier/bff/src/modules/alerts/services/alert-evaluation.service.ts:64`.
- **Cause / impact:** Same invalid background key (DL-029) makes all five platform metric sources unavailable, so alert evaluation and dashboards see missing/stale metrics rather than real state.
- **Fix direction:** Fix background key (DL-029) and re-test all five reads; add a startup/periodic self-check for metric sources, expose degraded state once per transition (not 5 warnings/tick), and add a BFF test that all five outcomes are observed/readable with a valid service key. Verify 0 Authentication-required metric warnings for ≥5 ticks after fix.

### DL-031 — Missing-key warning never fires when key is present but invalid [P1] [wrong-log]
- **Service/area:** `bff` / `platform-metrics` credential diagnostics.
- **Evidence:**
  - `OBSERVABILITY_BACKGROUND_API_KEY is not set` has **0** occurrences in all logs; `OBSERVABILITY_BACKGROUND_API_KEY` itself has 0 log lines.
  - `apps/api/tier/bff/src/modules/platform-metrics/services/platform-metrics/platform-metrics.service.ts:53-54` checks only undefined/empty; `:97-102` logs only when the key is absent; `platform-metrics.read-outcome.ts:59-65` collapses read failure to "Authentication required"; `service-auth-context.ts:118-122`.
- **Cause / impact:** Operators see repetitive auth-required warnings with no hint that a configured key is invalid, and the intended missing-key warning never appears. Credential misconfiguration is indistinguishable from service outage.
- **Fix direction:** Distinguish `unset` vs `invalid/expired/refused` credential states, log the state transition once per change with credential source (never key value), include remediation hint pointing to `scripts/provision-observability-key.ts`; add tests for undefined/present-valid/present-invalid key branches.

### DL-032 — System-actor claim mismatch: 34 orchestrator 401s, 12 BFF 424s and 5 disabled retention runs [P0] [error]
- **Service/area:** `svc-orchestrator`, `bff`, `svc-identity` / system actor claim.
- **Evidence:**
  - `L/nextjs-nestjs-svc-orchestrator-dev.log:272-273,284-285,288-313,316-320` — **34** `WARN [ORPC Errors] Refused [UNAUTHORIZED]: Invalid or expired system actor claim` (bursts 2+2+2+2+10+6+6+2+1+1; main burst at 23:25:26–23:25:59, including 24 at 23:25:56–59); example `:272`:
    ```text
    [Nest] 340 - 12/17/2026, 11:22:10 PM WARN [ORPC Errors] Refused [UNAUTHORIZED]: Invalid or expired system actor claim
    ```
  - BFF: **29** claim-error occurrences in total including **12x** `[domain] StorageFailure failed` raw stacks (11:25:57–11:25:59, `:3294-3737`), **12x** `ERROR [ORPC Errors] Error [FAILED_DEPENDENCY]: The store is unavailable.` (`:3330-3737`; HTTP 424 implied; underlying 401 `Invalid or expired system actor claim`), and **5x** `Platform audit retention enforcement failed` (`:1093,:2172,:3272,:4808,:5869`; timestamps 23:22:10, 23:23:18, 23:25:26, 23:28:14, 23:28:24):
    ```text
    [domain] StorageFailure failed (correlation 50776fae-cddc-4579-b0f3-75f9149a49c1) ...
    ORPCError: Invalid or expired system actor claim
    data: { statusCode: 401, code: "UNAUTHORIZED", message: "Invalid or expired system actor claim", orpcCode: "UNAUTHORIZED" }
    [23:25:57] ERROR [ORPC Errors] Error [FAILED_DEPENDENCY]: The store is unavailable.
    ```
    ```text
    [23:22:10.173] WARN (#387): Platform audit retention enforcement failed: Cause([Fail(StorageFailure: The store is unavailable. (cause: ORPCError: Invalid or expired system actor claim (cause: ResponseError: Received a 401 response.)))])
    ```
  - `svc-identity` logs **0** server-side refusals (`Refused [FORBIDDEN]`, 403, FAILED_DEPENDENCY, StorageFailure absent) despite BFF 17 related 401s (5 retention + 12 StorageFailure).
  - Source: `apps/api/tier/bff/src/modules/platform-audit/repositories/platform-internal.client.ts:62-84` (claims minted fresh 60s at `:69-78`), `apps/api/shared/src/core/modules/auth/orpc/middlewares/middlewares.ts:147-184`; `system-actor.ts:28,76`. Compose lacks projection wiring on orchestrator vs BFF claim projection (see DL-049 secret drift; projection config in `infra/docker/compose/common/api/docker-compose.config.services.yml` and `docker-compose.services.dev.yml`).
- **Cause / impact:** BFF mints system-actor claims that orchestrator (raw/legacy verifier) rejects, so platform-internal reads fail with 424 and audit retention never runs; identity side logs nothing because rejection occurs before/without logging. Service-to-service trust is broken and audit compliance silently lapses.
- **Fix direction:** Align signing/verification keys and projection wiring (`ACTOR_CLAIM_SECRET` + purpose-secret projection) across BFF signer and every verifier, fix audience/key derivation mismatch, and add an end-to-end internal-call test that BFF-signed claim is accepted by orchestrator and identity; log sanitized verifier reason server-side. After fix verify 0 orchestrator/identity claim refusals, 0 BFF 424 StorageFailures, and retention enforcement completes with success log.

### DL-033 — System-actor verifier collapses all failure reasons; identity emits no server-side refusal log [P1] [wrong-log]
- **Service/area:** shared ORPC system-actor middleware (`bff`/identity/orchestrator).
- **Evidence:**
  - `apps/api/shared/src/core/modules/auth/orpc/middlewares/middlewares.ts:148-184` returns `Unauthenticated({ reason: 'Invalid or expired system actor claim' })` for any failed verification; no branch reports missing/wrong audience/bad signature/no configured secret.
  - Logs: BFF 29 claim errors (12 full stacks) and orchestrator 34 refusals both say only `Invalid or expired system actor claim`; identity has 0 refusals/log lines for system actor despite BFF 17 related 401s (DL-032).
  - `middlewares.ts:145-146` JSDoc admits failure kinds but implementation collapses them; `system-actor.ts:28,76` verifier returns null rather than reason.
- **Cause / impact:** Operators cannot distinguish expired clock, wrong audience, bad signature, missing secret/projection, or malformed header; identity rejection is invisible. Misconfigurations persist.
- **Fix direction:** Change verifier to return a bounded reason enum (`missing-token`, `no-secret`, `wrong-audience`, `bad-signature`, `expired`, `malformed`), log a sanitized server-side WARN on every refusal with service/source/audience/expiry (never secret/raw token), and map client responses without leaking details. Add unit tests per reason branch and verify identity logs a line for a rejected claim.

### DL-034 — `[domain] StorageFailure failed` logs raw multi-line stacks with no timestamp/route (12x) [P2] [wrong-log]
- **Service/area:** shared ORPC domain handler + BFF.
- **Evidence:**
  - `L/nextjs-nestjs-bff-dev.log:3294-3296` first (12 occurrences through `:3737`), preceded by 12 ERROR lines; raw:
    ```text
    [domain] StorageFailure failed (correlation 50776fae-cddc-4579-b0f3-75f9149a49c1) ...
    ORPCError: Invalid or expired system actor claim
    ...
    ```
  - `packages/effect/orpc/src/handle/handle.ts:58-62` (default `onDomainCause` uses `console.error('[domain] ... failed', value)`); `:61`.
- **Cause / impact:** Unstructured multi-line stack for an expected downstream 401 floods logs, lacks timestamp/route/request ID, and duplicates the structured BFF error. Hard to correlate/parse.
- **Fix direction:** Replace default `onDomainCause` with structured logger callback (timestamp, level, correlationId, code, cause summary), log expected downstream auth/storage failures at WARN without full stack, and include route/request context from middleware; test output is one parseable line per failure (stack at debug).

### DL-035 — `svc-runtime` logs 12 shadow-mode `access never decided` warnings (121 deferred procedures) [P1] [warn]
- **Service/area:** `svc-runtime` / access ledger.
- **Evidence:**
  - `L/nextjs-nestjs-svc-runtime-dev.log:517,518,529,530,534,542,560,565,567,569,581,608` — **12**:
    ```text
    [23:22:45.516] WARN (#660): access never decided: an accessDeferred procedure finished without a Resource.require(...)
    [23:28:59.410] WARN (#1863): access never decided: an accessDeferred procedure finished without a Resource.require(...)
    ```
  - `[authz] mode shadow` (`:10,:12`); access audit `:497` reports **121** delegated/deferred procedures; source `packages/nest/effect/src/access/ledger.ts:42-50`.
- **Cause / impact:** Shadow mode only warns, but promoting runtime to enforce would turn these 12 observed (and potentially 121 deferred) procedures into 500s, like DL-027. Access decisions are incomplete.
- **Fix direction:** Enumerate the 121 deferred runtime procedures, add explicit access declarations/`Resource.require` rules per contract (prioritize the 12 observed paths), add tests that enforce mode decides every authz-protected procedure, then promote runtime to enforce only when deferred count reaches 0 (or documented exceptions). Keep shadow warnings concise with procedure/route ID.

### DL-036 — Access-audit coverage gaps across services [P1] [config]
- **Service/area:** `svc-orchestrator`, `svc-project`, `svc-fleet`, `svc-node-agent`, `svc-identity`, `svc-runtime`.
- **Evidence:**
  - Orchestrator `L/nextjs-nestjs-svc-orchestrator-dev.log:177-178`:
    ```text
    [access-audit] 49 procedures declare access, 47 do not, 49 delegated
    [access-audit] undeclared: WizardController.*, OrchestratorController.*, UpgradeController.*, SetupSessionController.* ...
    ```
    Access audit uses `accessAudit: 'report'` exception in `apps/api/tier/orchestrator/src/main.ts:31-36`.
  - Project `L/nextjs-nestjs-svc-project-dev.log:285-287`: `195 procedures declare access, 0 do not, 14 delegated`; **19 deferred** procedures (Project/ConfigRepo/Service/ServiceDomain) in strict mode.
  - Runtime `L/...svc-runtime-dev.log:497`: **121 delegated/deferred** (shadow mode).
  - Identity access audit `:294-296`: `196 procedures declare access, 0 do not, 5 public, 81 delegated`; **16 deferred** strict (DL-027).
  - Fleet: **1 deferred** procedure (cross-cutting audit report).
  - Node-agent `L/deployer-node-agent.log:47-48`:
    ```text
    [access-audit] 0 procedures declare access, 0 do not
    [access-audit] access audit is strict: areas may be flipped to enforce
    ```
- **Cause / impact:** Authorization policy is incomplete/unverified in all tier/agent services; report mode and shadow mode hide gaps until enforce flips, causing either 500s or unprotected procedures.
- **Fix direction:** Produce a tracked inventory of undeclared/deferred procedures per service; declare access for each using contract-auth conventions; gate enforce promotion on zero unresolved deferrals (documented public/internal exceptions only); add CI/check that fails on new undeclared procedures, and unit tests per service verifying every non-public procedure resolves access. Start with identity 16 (active 500s) and runtime 121 deferred.

### DL-037 — BFF logs 7 client validation errors at ERROR with `traceId: undefined` (`/ai` contracts) [P1] [wrong-log]
- **Service/area:** `bff` / AI contract + ORPC error interceptor.
- **Evidence:**
  - `L/nextjs-nestjs-bff-dev.log:2195-2205` (7 errors: `/ai/status` ×4, `/ai/usage?limit=50` ×3; 11:23:46–11:23:53):
    ```text
    ERROR [ORPC Errors] Validation Error [INPUT] GET /ai/status: { traceId: undefined, prettified: '✖ Invalid input: expected object, received undefined\n  → at params', fields: [ 'params' ] }
    ERROR [ORPC Errors] Validation Error [INPUT] GET /ai/usage?limit=50: { traceId: undefined, prettified: '✖ Invalid input: expected object, received undefined\n  → at params', fields: [ 'params' ] }
    ```
  - Source: `packages/contracts/bff/modules/ai/ai.ts:411-419,461-469` — `aiStatusContract`/`aiUsageContract` combine `.read()` + `.query()` leaving required params on GET; `apps/api/shared/src/core/modules/auth/orpc/interceptors/interceptors.ts:118-176` assigns traceId only for `INTERNAL_SERVER_ERROR` (`:132-137`) while logging validation errors at ERROR.
- **Cause / impact:** Client requests receive 400 due to contract shape bug, logged as server ERROR with literal undefined traceId; noise and misleading alerting.
- **Fix direction:** Fix contract input schema/route definition (remove required params combination or define proper GET query inputs for status/usage), add contract test calling both endpoints without params; downgrade validation to WARN (or INFO for expected 4xx), omit undefined traceId, include route/method; verify 400 is clean and log level matches caller fault.

### DL-038 — BFF insight sources time out 4 times (`attention` ×3, `needsYou` ×1) [P2] [warn]
- **Service/area:** `bff` / insight/attention aggregation.
- **Evidence:**
  - `L/nextjs-nestjs-bff-dev.log:1112,2190,3738,5888`:
    ```text
    [23:22:44.793] WARN (#586): Source "attention" not read: timed out after 2000ms (latencyMs=2029)
    [23:23:41.444] WARN (#513): Source "attention" not read: timed out after 2000ms (latencyMs=2193)
    [23:26:21.714] WARN (#966): Source "needsYou" not read: timed out after 2000ms (latencyMs=2022)
    [23:28:59.908] WARN (#516): Source "attention" not read: timed out after 2000ms (latencyMs=2086)
    ```
- **Cause / impact:** Insight sources routinely exceed the 2s budget during boot/load; UI/bell/triage loses data when sources time out, with only warning and no cause latency breakdown.
- **Fix direction:** Profile slow DB queries/service calls behind `attention`/`needsYou`, parallelize independent reads or adjust timeout with bounded retries, and log slow source timing once with operation breakdown. Verify source reads succeed under normal dev load and timeouts produce actionable context.

### DL-039 — Two WARNs per anonymous request with no route/method/caller [P2] [excessive-log]
- **Service/area:** shared ORPC auth middleware + interceptor (`bff`, `svc-runtime`, `svc-fleet`, `svc-identity`, `orchestrator`).
- **Evidence:**
  - `L/nextjs-nestjs-svc-runtime-dev.log:509-510` (25 pairs), fleet 27 pairs (`:382-383`), identity 9 pairs (`:303-304`), orchestrator 34 refusal lines; example:
    ```text
    session lookup failed, treating the caller as anonymous: APIError: Invalid API key.
    Refused [UNAUTHORIZED]: Authentication required
    ```
  - Source: `apps/api/shared/src/core/modules/auth/orpc/middlewares/middlewares.ts:83-86` (`session lookup failed...` WARN) and `apps/api/shared/src/core/modules/auth/orpc/interceptors/interceptors.ts:143-149` (`Refused [code]: message` WARN).
- **Cause / impact:** Duplicate WARNs per failure with no route, method, caller/service identity, or request ID; expected anonymous/caller conditions are indistinguishable from credential failures; log noise scales with background pollers.
- **Fix direction:** Emit one structured refusal/auth diagnostic with method/route/request ID/caller source and auth reason (invalid key vs anonymous vs expired), log expected anonymous at debug, and avoid double-logging between middleware and interceptor; add a unit test asserting one line per failed auth.

### Connectivity, proxy, and startup

### DL-040 — Dashboard logs 40 failed proxy requests to BFF: 38 ECONNREFUSED across 22 endpoints + 2 resets [P1] [error]
- **Service/area:** `dashboard-dev` → `bff:3007` / startup gating.
- **Evidence:**
  - `L/nextjs-nestjs-dashboard-dev.log:194-994`; **40** `Failed to proxy` lines, **38** `connect ECONNREFUSED 172.18.0.8:3007` across **22** endpoints, **2** non-refused resets. Endpoint distribution: `/groups/tree` 4; `/organizations/context` 4; `/releases/approvals`, `/inbox/bell`, `/fleet/node?nodeId=...`, `/fleet/images?limit=200&offset=0`, `/settings/registries/embedded`, `/settings/registries`, `/declarative/environments`, `/status-page/preview`, `/status-page/incidents?rootId=...`, `/usage?range=30d`, `/on-call`, `/kubernetes/clusters` ×2 each; `/api/auth/get-session`, `/metering?range=30d`, `/billing/account/payment-methods`, `/billing/account`, `/billing/meta`, `/billing/subscription` ×1 each.
  - Representative refusal `:222`:
    ```text
    Failed to proxy http://bff:3007/releases/approvals error: connect ECONNREFUSED 172.18.0.8:3007
    error: connect ECONNREFUSED 172.18.0.8:3007
    ```
  - Resets: `/fleet/overview` socket hang up (`:194-220`) and `/ai/usage?limit=50` `read ECONNRESET` (`:402-415`):
    ```text
    Failed to proxy http://bff:3007/fleet/overview ...
    error: socket hang up
    Failed to proxy http://bff:3007/ai/usage?limit=50 error: read ECONNRESET
    ```
  - BFF blocks before binding in `waitForGate` (`apps/api/tier/bff/src/main.ts:48-51`); dashboard depends only on `bff: condition: service_started` (`infra/docker/compose/docker-compose.dev.yml:151-159`); setup/dashboard attempts continue during gate wait.
- **Cause / impact:** Dashboard starts when BFF container exists but before BFF listens (gate wait), so browser/SSR requests get connection refused/reset. User-visible errors during every boot; proxy failures dominate dashboard log.
- **Fix direction:** Either make dashboard wait/retry gracefully for BFF readiness (bounded backoff, friendly 503/retry UI) instead of `service_started`, and/or have BFF bind a gated listener earlier/return structured 503 while waiting; change dashboard service dependency to `service_healthy` only if onboarding allows (otherwise implement client-side retry/circuit breaker). Add test for dashboard start during gate hold; verify 0 ECONNREFUSED across boot.

### DL-041 — Dashboard rewrite bypasses custom Route Handler 502/504 JSON + correlation path [P1] [wrong-log]
- **Service/area:** `dashboard-dev` / Next rewrite vs route handler.
- **Evidence:**
  - `apps/dashboard/next.config.ts:132-139` rewrites `/api/:path*` to BFF; `apps/dashboard/src/app/api/[...path]/route.ts:20-23,67-134` claims the route handler answers `/api/*` with timeout, JSON error, and `x-request-id` correlation, but never runs for rewritten traffic.
  - `L/nextjs-nestjs-dashboard-dev.log:222` shows Next internal proxy error (`Failed to proxy ...`/plain 500-style output), not the route handler's structured 502/504 JSON + correlation response; no route logger lines in dashboard capture.
- **Cause / impact:** Intended error contract/timeout/correlation is dead; clients receive Next internal proxy errors and no request ID, making failures harder to correlate and breaking API error handling.
- **Fix direction:** Remove or scope the `/api/:path*` rewrite so the dynamic Route Handler handles browser API traffic (or move structured timeout/error logic into the proxy middleware), ensure `correlationId`/`x-request-id` is returned and logged, and add a dashboard route test asserting 502/504 JSON envelope + header on BFF failure.

### DL-042 — Dashboard proxy failures are duplicated raw Node stacks; no timestamps/request IDs/access logs [P2] [excessive-log]
- **Service/area:** `dashboard-dev` / proxy error logging.
- **Evidence:**
  - 40 failures produce **80** `error:` lines (39 inline + 41 standalone) and **160** stack-frame lines (`at ...`); representative `:222,:232,:239-240`:
    ```text
    at afterConnect (node:net:2001:39)
    at connectError (node:net:963:21)
    ```
  - Dashboard log is **995 lines**, 40 failures/duplication ~81% of file; **no per-line timestamps**; zero HTTP method/status access logs or recovery evidence; log ends unresolved at `:976` refusal and `:994` stack frame.
  - `apps/dashboard/src/app/api/[...path]/route.ts:67-134` lacks logger; `next.config.ts:132-139` bypasses handler (DL-041).
- **Cause / impact:** Raw duplicated stacks with no timestamp/request ID bury useful signal and cannot correlate failures to requests; no evidence of successful proxy recoveries.
- **Fix direction:** Add structured dashboard request/proxy logger (timestamp, method, path, status, duration, correlationId, errorName—not headers/cookies); dedupe stack traces to debug/once; log recovery/first success; add access log for proxied requests and a log-volume/regression test.

### DL-043 — Orchestrator wizard upstream hits 5 ECONNREFUSED results from `bff:3007/health/ready` [P2] [warn]
- **Service/area:** `svc-orchestrator` / `WizardUpstreamService`.
- **Evidence:**
  - `L/nextjs-nestjs-svc-orchestrator-dev.log:267-271` at 23:22:00, 23:22:02, 23:22:04, 23:22:06, 23:22:08 (5 occurrences):
    ```text
    [Nest] 340  - 12/17/2026, 11:22:00 PM    WARN [WizardUpstreamService] Upstream http://bff:3007/health/ready unreachable: ECONNREFUSED: Unable to connect. Is the computer able to access the url?
    ```
- **Cause / impact:** BFF is not bound yet while waiting for the orchestrator gate, so setup/orchestrator readiness checks fail repeatedly during boot; noisy and can delay wizard readiness signals.
- **Fix direction:** During onboarding gate hold, treat expected pre-bind unavailability as bounded retry/INFO with backoff (or have BFF report gated state on a known port); include attempt count/timeout; verify wizard upstream becomes reachable once BFF starts and no ECONNREFUSED warnings remain.

### DL-044 — BFF boots 5 times in 6m17s with no restart/shutdown reason [P1] [missing-log]
- **Service/area:** `bff-dev` / dev watch + lifecycle logging.
- **Evidence:**
  - Starts: `L/nextjs-nestjs-bff-dev.log:52` (23:22:07), `:1131` (23:23:17), `:2231` (23:25:24), `:3767` (23:28:12), `:4828` (23:28:23); listening at `:1097,:2176,:3276,:4812,:5873`; same PID 363; 5 full Nest boots in **6m17s** (first start → last successful start 23:28:24), 4 reloads, last reload gap 11s.
  - Startup excerpt `:52`,`:4`:
    ```text
    $ bun --bun --watch src/main.ts
    [Nest] 363  - 12/17/2026, 11:22:07 PM     LOG [NestFactory] Starting Nest application...
    [bff] 🚀 bff listening on 0.0.0.0:3007
    ```
  - No shutdown/reload/start-reason lines; `bun --bun --watch` (`apps/api/tier/bff/package.json`); default Nest logging in `apps/api/shared/src/server/bootstrap.ts:95-108`.
- **Cause / impact:** Source sync/host watch edits trigger repeated reloads; no log explains why or whether in-flight requests drained. Duplicate initialization also inflates OTel/authz logs (DL-045).
- **Fix direction:** Log watch reload trigger (file/path/reason), graceful shutdown sequence and boot id; ensure `develop.watch` only restarts BFF when intended files change (narrow sync/include rules) and configure `bun --watch` ignore paths for dep-output/generated files; add lifecycle log tests. Verify boot count matches actual file changes and every stop has a reason.

### DL-045 — BFF boot log is dominated by 4,160 route map lines and duplicate OTel/authz initialization [P2] [excessive-log]
- **Service/area:** `bff-dev` / bootstrap logging + duplicate module evaluation.
- **Evidence:**
  - `RouterExplorer...Mapped`: **4,160** of **5,897** lines = **70.54%**; `RoutesResolver`: 475.
  - `OpenTelemetry tracing started` blocks: **12** for 5 boots (initial boot alone 8 at `:5,:11,:16,:22,:28,:34,:40,:46`; each reload adds 1 at `:1125,:2225,:3761,:4822`); `[authz] mode enforce`: **16** (`:10,:21,:27,:33,:39,:45,:51,:53` then 2 per reload):
    ```text
    [observability/tracing] OpenTelemetry tracing started {...}
    [authz] mode enforce (AUTHZ_MODE=enforce)
    ```
  - `apps/api/shared/src/server/bootstrap.ts:95-108`; BFF package watch script; tracing/authz module import behavior.
- **Cause / impact:** Real errors buried; duplicate OTel tracer providers/authz module evaluation suggests multiple module copies/watch-state duplication and can duplicate instrumentation or resource use.
- **Fix direction:** Suppress/summarize `RouterExplorer` route mappings in dev (or log one summary count); initialize tracing/authz once per process (guard module-level singleton on watch reload, dedupe logging), and add a boot-log budget/assertion test.

### DL-046 — BFF agent supervision door probe missed once without restart/retry policy [P2] [warn]
- **Service/area:** `bff-dev` / node-agent Unix socket supervision.
- **Evidence:**
  - `L/nextjs-nestjs-bff-dev.log:3745`:
    ```text
    [23:27:12.414] INFO (#383): Agent supervision: door did not answer (1/3) at /run/deployer-node/agent.sock; not restarting yet
    ```
  - Count 1 across all logs; `deployer-node-agent.log` has no door-response/connection logs (DL-090).
- **Cause / impact:** A supervision probe failed once; INFO-only line lacks reason/retry schedule, and no recovery/next state log appears. Operators cannot tell if agent door is healthy or degrading.
- **Fix direction:** Include probe error cause/duration and retry cadence, log WARN on failure and INFO on recovery/final restart decision; align with node-agent door logging and add a supervision test for missed answer/retry/restart thresholds.

### Compose, wiring, and configuration

### DL-047 — Tier apps cannot resolve `otel-collector`/`tempo`: observability isolated on default network [P0] [config]
- **Service/area:** compose networks between tier apps and observability.
- **Evidence:**
  - Tier defaults `infra/docker/compose/common/api/docker-compose.config.services.yml:78-79`:
    ```yaml
    OTEL_EXPORTER_OTLP_ENDPOINT: ${OTEL_EXPORTER_OTLP_ENDPOINT:-http://otel-collector:4318}
    OBSERVABILITY_TRACE_QUERY_URL: ${OBSERVABILITY_TRACE_QUERY_URL:-http://tempo:3200}
    ```
  - `infra/docker/compose/common/observability/docker-compose.config.yml:11-37` declares no `networks:` block, so `otel-collector`/`tempo` attach only to project default `nextjs-nestjs_default`; tier apps (`bff`, `svc-*`, `setup-dev`, `dashboard-dev`) attach only `deployer-platform` + `nextjs-nestjs_app_network_dev` (e.g. `docker-compose.dev.yml:138-141,169-172`). Network inspect confirms only observability containers on `nextjs-nestjs_default`.
  - Node-agent unaffected: host network + `OTEL_EXPORTER_OTLP_ENDPOINT` default `http://127.0.0.1:4318` (`common/node-agent/docker-compose.config.yml:76-78`).
- **Cause / impact:** OTLP export from every tier app and Tempo trace queries fail DNS in dev; trace explorer is effectively unconfigured/broken even though OTel reports started.
- **Fix direction:** Attach observability services to `deployer_platform` and `app_network_dev` (or shared network) with stable aliases, or change tier endpoints to reachable addresses; add compose network smoke test (`getent hosts otel-collector tempo` from tier/service) and verify spans exported/Tempo query returns. Validate with compose config and a one-shot `/trace`/export check.

### DL-048 — Drizzle gateway DB hostname `compose-global-db` is absent from its `shared` network [P1] [config]
- **Service/area:** `drizzle-gateway` / global DB networking.
- **Evidence:**
  - `infra/docker/compose/docker-compose.services.dev.yml:621-629`: `DATABASE_URL_Deployer` uses `${MANAGED_GLOBAL_DB_HOST:-compose-global-db}`, networks `shared: {}` only:
    ```yaml
    DATABASE_URL_Deployer: postgresql://${MANAGED_GLOBAL_DB_USER:-deployer}:${MANAGED_GLOBAL_DB_PASSWORD:-deployer}@${MANAGED_GLOBAL_DB_HOST:-compose-global-db}:5432/${MANAGED_GLOBAL_DB_NAME:-deployer}
    networks:
      shared: {}
    ```
  - `docker-compose.services.dev.yml:146-155`: global-db attaches `compose-global-db` alias only to `deployer_platform`; on `shared` aliases are `nextjs-nestjs-global-db` and `global-db`. Gateway starts; image healthcheck passes; only 3 lifecycle lines in `L/nextjs-nestjs-drizzle-gateway.log` (`listening`/`stopping`/`listening`) with no DB query.
- **Cause / impact:** Gateway UI/query connections fail DNS for `compose-global-db` despite healthy container; operator SQL surface unavailable while healthcheck falsely reports healthy.
- **Fix direction:** Use an alias reachable on `shared` (`nextjs-nestjs-global-db` or `global-db`) or attach gateway to `deployer_platform`/add `compose-global-db` alias on shared; replace image healthcheck with a real DB connectivity check (or verify connection log) and add a smoke query; verify gateway connects and can list tables, not just HTTP listener.

### DL-049 — Auth/actor-claim secret drift: `svc-orchestrator` gets empty secrets while other tier apps get dev defaults [P0] [config]
- **Service/area:** compose env anchors / `svc-orchestrator`.
- **Evidence:**
  - Shared API anchor `infra/docker/compose/common/api/docker-compose.config.services.yml:270-271,278`:
    ```yaml
    BETTER_AUTH_SECRET: ${AUTH_SECRET:-}
    AUTH_SECRET: ${AUTH_SECRET:-}
    ACTOR_CLAIM_SECRET: ${ACTOR_CLAIM_SECRET:-}
    ```
  - Dev anchor `infra/docker/compose/docker-compose.services.dev.yml:90-95` supplies dev defaults to other tier services:
    ```yaml
    AUTH_SECRET: ${AUTH_SECRET:-dev-only-auth-secret-change-me-0123456789abcdef}
    BETTER_AUTH_SECRET: ${AUTH_SECRET:-dev-only-auth-secret-change-me-0123456789abcdef}
    ACTOR_CLAIM_SECRET: ${ACTOR_CLAIM_SECRET:-dev-only-actor-claim-secret-change-me-0123456789abcdef}
    ```
  - `.env` lacks `AUTH_SECRET`/`ACTOR_CLAIM_SECRET` keys; container inspect at audit: `svc-orchestrator` has empty `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `ACTOR_CLAIM_SECRET`, while `bff`, `svc-health`, `svc-identity`, `svc-project`, `svc-runtime`, `svc-fleet` have dev defaults.
  - `infra/docker/compose/docker-compose.services.dev.yml:162-184` `svc-orchestrator` extends base without the dev default anchor; setup claim HMAC fallback disabled by empty secret; explicit `SETUP_CLAIM_TOKEN` currently matches setup.
- **Cause / impact:** Cross-process secret drift breaks system-actor claims (DL-032) and makes auth/setup secret derivation depend on container inheritance; production safety also at risk if anchors misused.
- **Fix direction:** Put shared dev defaults on a common anchor used by all tier apps including orchestrator (or explicit env in compose with documented dev-only guard), keep production values required/fail-closed, and recreate containers after `.env`/compose change; add compose-config test asserting all six tier apps resolve identical non-empty dev `AUTH_SECRET`/`ACTOR_CLAIM_SECRET` or all production values. Verify claims work end-to-end and `setup` claim still matches.

### DL-050 — Malformed YAML in dormant `common/api/docker-compose.config.yml` [P2] [config]
- **Service/area:** compose legacy/dormant file.
- **Evidence:**
  - `infra/docker/compose/common/api/docker-compose.config.yml:23` has 6-space indentation under `environment:`, parsing fails (`mapping values are not allowed in this context at line 23 column 32`):
    ```yaml
              TRAEFIK_CONFIG_VOLUME: ${TRAEFIK_CONFIG_VOLUME:-deployer-traefik-config}
    ```
  - File is not included by current dev/prod compose (legacy mesh reference); parse validation in audit: 18 files OK / 1 malformed.
- **Cause / impact:** Dormant invalid YAML will fail compose validation/startup if anyone re-includes or references it; hides config drift.
- **Fix direction:** Fix indentation or delete/quarantine the legacy file if unused; add a CI/compose-config parse test over every YAML under `infra/docker/compose` (including dormant files) so syntax drift cannot regress; verify `docker compose config -q` for dev/prod and YAML parser over all files.

### DL-051 — Profiles omit required services; `COMPOSE_PROFILES=all` masks gaps [P2] [config]
- **Service/area:** dev compose profile wiring.
- **Evidence:**
  - `infra/docker/compose/docker-compose.dev.yml:35` `bff` profiles `["all","services"]`; `:150` `dashboard-dev` profiles `["all","services"]`; comment `:148-149` claims “`dashboard` selects it on its own” but `dashboard` is absent. `setup-dev` profiles `["all","setup","services"]` (`:186`) omits `dashboard`/`api`; prompt notes dashboard profile omits bff and dashboard-dev; `.env:19` `COMPOSE_PROFILES=all` currently masks bug.
  - `package.json:238` `dev:filter` uses compose-run `--require-profile`; selecting `dashboard` starts infra+tier+traefik but no BFF/dashboard.
- **Cause / impact:** Documented profile shortcuts fail; users cannot start only dashboard/API by profile; hidden by permissive default `all`.
- **Fix direction:** Define a consistent profile matrix (`all`, `api`, `dashboard`, `setup`, `services`, `doc`) and add missing profile entries to BFF/dashboard/setup and dependencies; add compose profile test that for each supported profile all required services resolve and start; verify `dev:filter dashboard` brings up BFF + dashboard (or documented minimal set) and docs reflect matrix.

### DL-052 — Optional relay compose wiring binds loopback inside container, ignores intended env vars, lacks restart/name [P2] [config]
- **Service/area:** optional relay (`docker-compose.relay.yml`) / static non-running surface.
- **Evidence:**
  - `infra/docker/compose/docker-compose.relay.yml:21,23,25-30`: profile `['relay']`, publishes `127.0.0.1:3021:3021`, sets `NODE_ENV: development`, `RELAY_PORT`, `RELAY_PUBLIC_URL`, `RELAY_UI_BASE_URL: http://127.0.0.1:3016`, `RELAY_SESSION_TTL_MS: '3600000'`, `RELAY_TERMINAL_GRACE_MS`; no `name:`/`restart: unless-stopped`; uses `Dockerfile.relay` vs the documented separate file (`docs/architecture/cli-online/07-relay-service.md:595-623` documents `name:`, `RELAY_MODE: local`, `RELAY_STORE: memory`, `RELAY_UI_URL_TEMPLATE`, `RELAY_ALLOWED_ORIGINS`, `restart: unless-stopped`, healthcheck `/healthz`; actual compose deviates).
  - `apps/relay/src/config/relay-config.ts:86-97`: with `NODE_ENV=development` and no `RELAY_MODE`/`RELAY_HOST`, mode resolves `local`/host `127.0.0.1`, so process binds loopback inside container and host-published port cannot reach it. Real vars: `RELAY_UI_URL_TEMPLATE`/`RELAY_UI_URL` (`:107-116`), `RELAY_SESSION_MAX_TTL_MS` (`:155`) — configured names have no readers (`RELAY_SESSION_TTL_MS` intent 1h ignored).
  - Relay not running in dev snapshot (expected, separate compose file not included by dev/prod; profile dormant); snapshot 20-service baseline excludes relay.
- **Cause / impact:** If relay profile is used, it is unreachable from host, UI/TTL config ignored, and lacks restart/project naming consistency; `relay` feature path unverified.
- **Fix direction:** Set `RELAY_MODE=hosted` for container (so host 0.0.0.0) or `RELAY_HOST=0.0.0.0`; replace env names with `RELAY_UI_URL_TEMPLATE`/`RELAY_UI_URL` and `RELAY_SESSION_MAX_TTL_MS`; add project `name:` and `restart: unless-stopped`; align Dockerfile to docs; add compose+container smoke test (`curl 127.0.0.1:3021/health`) and a config-parsing unit test for relay env names. Mark static/non-dev if relay not used.

### DL-053 — Stale `DEPLOYER_WEB_TARGET=web-dev` reaches five containers; no `web-dev` service exists [P1] [config]
- **Service/area:** tier env wiring (`bff`, `svc-health`, `svc-identity`, `svc-project`, `svc-runtime`).
- **Evidence:**
  - `infra/docker/compose/common/api/docker-compose.config.services.yml:307`:
    ```yaml
    DEPLOYER_WEB_TARGET: ${DEPLOYER_WEB_TARGET-web-dev}
    ```
  - Only `svc-orchestrator` (`docker-compose.services.dev.yml:235`) and `svc-fleet` (`:474`) override to `dashboard-dev`; container inspect shows `bff`, `svc-health`, `svc-identity`, `svc-project`, `svc-runtime` have `DEPLOYER_WEB_TARGET=web-dev`. No `web-dev` service exists in dev compose (old web app removed; dashboard-dev is console).
  - `common/api/docker-compose.config.services.yml:281-307` comments describe old web-dev/monolith target.
- **Cause / impact:** Platform web-target resolution in these services can point at a nonexistent container; ingress/handover decisions relying on the env value are inconsistent with actual dashboard service.
- **Fix direction:** Default to `dashboard-dev` or empty (with documented behavior) on the shared anchor, keep orchestrator/fleet override consistent; update comments/dead refs (DL-060); add compose-config test asserting no container has `DEPLOYER_WEB_TARGET=web-dev` and ingress resolution targets existing service; smoke test web route resolves.

### DL-054 — BFF `TRUSTED_ORIGINS` lists dead localhost:3100 origins; dashboard publishes no host port [P2] [config]
- **Service/area:** `bff-dev` CORS/origin config.
- **Evidence:**
  - `infra/docker/compose/docker-compose.dev.yml:78`:
    ```yaml
    TRUSTED_ORIGINS: ${DASHBOARD_TRUSTED_ORIGINS:-http://web.deployer.localhost,http://localhost:${DASHBOARD_PORT:-3100},http://127.0.0.1:${DASHBOARD_PORT:-3100}}
    ```
  - `docker-compose.dev.yml:166-168` dashboard-dev has no published port (`PortBindings={}`); only `http://web.deployer.localhost` via Traefik :80 works (doc header `:12-15`).
- **Cause / impact:** CORS/preflight allowlist accepts origins that can never reach the app; docs/comments imply direct port access; security surface drift/confusion.
- **Fix direction:** Remove dead localhost origins from default unless an explicit host-port override exists; document Traefik hostname as canonical origin; add config test comparing `TRUSTED_ORIGINS` to published ports/ingress names and verifying preflight works from `http://web.deployer.localhost`.

### DL-055 — API port drift: env files 3001 vs prod image/default 3005 vs dev BFF 3007 [P1] [config]
- **Service/area:** env examples/compose/prod Dockerfile/setup.
- **Evidence:**
  - `L/.env` etc are repo files, not logs: `P/.env:44`, `P/.env.example:44`, `P/.env.prod.example:21` set `API_PORT=3001`.
  - `infra/docker/compose/docker-compose.prod.yml:259-260`: `SETUP_API_URL: ${SETUP_API_URL:-http://svc-bff:${API_PORT:-3005}}`, `SETUP_API_PORT: ${API_PORT:-3005}`; `infra/docker/compose/common/setup/docker-compose.config.prod.yml:41` same 3005 default; `infra/docker/builder/api/Dockerfile.api.prod:73,229-231` build arg/default 3005; `packages/config/env/src/index.ts:273-278,480-487` keeps `API_PORT` default 3001 / `SETUP_API_PORT` default 3005; `docs/architecture/cli-online/12-local-dev-env.md:172` already notes `.env.example` 3001 vs dev BFF 3007.
  - Dev BFF binds 3007 (`docker-compose.dev.yml:49-50`); prod scripts load `.env` via dotenv (`package.json:268,299`).
- **Cause / impact:** With repo `.env` loaded in prod, setup/scheduled API port becomes 3001 while image healthcheck/EXPOSE/default expects 3005; without `.env` prod uses 3005. Port mismatch can make setup/health checks fail or target wrong listener.
- **Fix direction:** Pick one canonical port contract per mode; use distinct env names if dev/prod differ (e.g. `BFF_PORT` vs `API_PORT`), update `.env.example`/prod compose/setup/Dockerfile/comments consistently, and remove/rename `.env` local override if accidental; add config test asserting rendered compose ports match Dockerfile defaults/healthchecks for prod, and smoke test setup→BFF health at configured port.

### DL-056 — Dev and prod Redis volumes share the same literal volume name [P2] [config]
- **Service/area:** Redis persistence across compose profiles.
- **Evidence:**
  - `infra/docker/compose/docker-compose.services.dev.yml:775-776`:
    ```yaml
    redis_data_dev:
      name: ${COMPOSE_PROJECT_NAME:-nextjs-nestjs}-redis-data
    ```
  - `infra/docker/compose/docker-compose.prod.yml:470-471` declares `redis_data_prod` with the same literal name `${COMPOSE_PROJECT_NAME:-nextjs-nestjs}-redis-data`; dev comments `:771-774` say shared with monolith intentionally.
- **Cause / impact:** Running dev and prod with same project name shares Redis dataset, causing cross-environment key collision, session/queue leakage, and destructive prod/dev interference.
- **Fix direction:** Give dev/prod distinct volume names (`${COMPOSE_PROJECT_NAME:-nextjs-nestjs}-redis-data-dev` vs `-prod` or project-scoped defaults); update docs/migration notes; verify `docker volume` names differ for both profiles and no shared writer.

### DL-057 — Declared-but-unmounted volumes in dev and prod [P3] [config]
- **Service/area:** dev/prod compose volumes.
- **Evidence:**
  - Dev: `deployer_scanner_cache` (`docker-compose.services.dev.yml:688-689`, named `deployer-scanner-cache`; env `SCANNER_CACHE_VOLUME=deployer-scanner-cache` at `common/api/docker-compose.config.services.yml:624` but no service mount); `web_next_cache_dev` (`:718-719`); `web_instance_token_dev` (`:730-731`). Absent from `docker volume ls`; no direct service mounts.
  - Prod: `api_db_data_prod`, `redis_data_prod`, `bun_cache_prod`, `turbo_cache_prod`, `doc_next_cache_prod`, `api_uploads_prod` declared at `infra/docker/compose/docker-compose.prod.yml:468-479`; no service references them. Only `api_local_db_data_prod` (`:376`) and node-agent volumes (`:381-383`) mounted.
- **Cause / impact:** Dead declarations mislead operators and accumulate unused Docker volumes if ever created; unclear intended persistence for scanner/web caches and prod data.
- **Fix direction:** Remove unused declarations or mount them on the intended services after confirming state requirements; add a compose-volume reference test that fails on declared-unmounted volumes; regenerate/cleanup docs.

### DL-058 — Watch rule references nonexistent `docker-compose.dashboard.dev.yml` [P3] [config]
- **Service/area:** `setup-dev`/`dashboard-dev` develop.watch.
- **Evidence:**
  - `infra/docker/compose/common/setup/docker-compose.config.dev.yml:78` and `infra/docker/compose/common/dashboard/docker-compose.config.dev.yml:83` include `infra/docker/compose/docker-compose.dashboard.dev.yml` in restart watch includes; file does not exist (actual dashboard dev config is `common/dashboard/docker-compose.config.dev.yml`; dev files listed separately).
- **Cause / impact:** Editing compose files may not trigger intended restart/recreate; hidden config change surface.
- **Fix direction:** Replace missing path with actual files (`infra/docker/compose/docker-compose.dev.yml`, `docker-compose.services.dev.yml`, `common/dashboard/docker-compose.config.dev.yml` etc.); add a watch-path existence check/test; verify changing dashboard config triggers watch restart.

### DL-059 — Dev dashboard runs production `next build`/`next start`, not HMR; warnings/contradictions [P1] [config]
- **Service/area:** `dashboard-dev` build/start command.
- **Evidence:**
  - `infra/docker/compose/common/dashboard/docker-compose.config.dev.yml:12` `restart: always`; `:16-19`:
    ```yaml
    command:
      - sh
      - -lc
      - cd /app/apps/dashboard && if [ ! -f .next/BUILD_ID ]; then NODE_ENV=production bun --bun next build; fi; bun --bun next start -H 0.0.0.0 -p ${DASHBOARD_PORT:-3100}
    ```
    Comments `:6,13-15,70-151` claim Webpack dev/HMR and sync rules.
  - `L/nextjs-nestjs-dashboard-dev.log:187` non-standard NODE_ENV warning and `:193`:
    ```text
    ⚠ You are using a non-standard "NODE_ENV" value in your environment. This creates inconsistencies in the project and is strongly advised against.
    ⚠ "next start" does not work with "output: standalone" configuration. Use "node .next/standalone/server.js" instead.
    ```
  - `apps/dashboard/next.config.ts:88,93-97` sets standalone; build output also shows `Skipping validation of types` and `Finished TypeScript config validation` contradiction; production build suppresses request/access logs.
- **Cause / impact:** Dev console does not get HMR despite docs/comments; `NODE_ENV=development` with `next start` triggers warnings and behavior drift; `restart: always` restarts even clean exits; standalone build startup path mismatch; request logging suppressed, hiding dashboard traffic.
- **Fix direction:** Choose one contract: either run `next dev` (with needed config/HMR settings) for dev, or explicitly document production build mode and use standalone server (`node .next/standalone/server.js`) with consistent `NODE_ENV=production`; remove misleading HMR comments/watch rules or implement them; use `restart: on-failure`; verify warnings gone, request logs emitted, edits trigger HMR (if dev chosen).

### DL-060 — Low-severity compose/comment drift cluster [P3] [config]
- **Service/area:** dev/prod compose comments and declarations.
- **Evidence:**
  - Duplicate `- setup` aliases in both network lists: `infra/docker/compose/docker-compose.dev.yml:196-203` (alias appears twice per list).
  - Contradictory setup profile comment: `:177` says “only, NOT `all`” while `:186` includes `"all"`.
  - Prod profile comment duplicates `doc`: `infra/docker/compose/docker-compose.prod.yml:19-21` lists `COMPOSE_PROFILES=doc` twice.
  - Traefik comment claims only app-facing port published (`common/traefik/docker-compose.config.yml:34-37`), while doc (`common/doc/...:22-23`), Drizzle (`common/drizzle-gateway/...:13-14`), OTel (`obs:19-21`), and Tempo (`obs:31-32`) publish host ports.
  - Dev comment says apps address DB as `global-db` (`docker-compose.services.dev.yml:147-150`) while env uses `compose-global-db` (`:194`).
  - Stale `web-dev`/monolith refs in `common/api/docker-compose.config.services.yml:285,296-297`; comment drift around `DEPLOYER_WEB_TARGET` (`:281-307`).
- **Cause / impact:** Operators and agents following comments make wrong topology assumptions (ports, profiles, DB alias, web target); review noise.
- **Fix direction:** Fix all comments/duplicate aliases in one compose hygiene pass; add a lightweight docs/comment lint or update compose tests; no runtime behavior change expected beyond alias cleanup—validate with `docker compose config`.

### Health, runtime, setup, node-agent, observability, and supervisors

### DL-061 — Memory health goes down for fleet/project and flaps 3x for runtime without recovery [P1] [warn]
- **Service/area:** `svc-fleet`, `svc-project`, `svc-runtime` / memory health indicator.
- **Evidence:**
  - Fleet: up `L/nextjs-nestjs-svc-fleet-dev.log:389` `23:22:20.685 svc-fleet platform.health.up (all indicators up)` → down `:390` `23:22:51.263 WARN svc-fleet platform.health.down (memory)`; no later up through 23:30:19; heap ratio ≥0.95 for 3 samples.
  - Project: up `L/nextjs-nestjs-svc-project-dev.log:293` `23:22:18.838` → down `:297` `23:23:50.860 WARN svc-project platform.health.down (memory)`; no recovery through 23:30:12.
  - Runtime: 3 flaps (`L/nextjs-nestjs-svc-runtime-dev.log:513-603`): up 23:22:20.305/down 23:22:51.003; up 23:24:08.699/down 23:24:54.374; up 23:27:44.417/down 23:28:29.545 (ends down). Identity only logs up at `:305` 23:22:19.308; svc-health logs up twice 52ms apart (DL-076).
  - Source: `apps/api/shared/src/server/health/indicators/memory.indicator.ts:80-104` (`HEAP_DOWN_CONSECUTIVE_SAMPLES`, 0.95 threshold); `apps/api/shared/src/server/health/health-transition-subscriber.ts:58-74` drops detail when publishing transition.
- **Cause / impact:** Memory pressure exceeds 95% for 3 consecutive samples; services report degraded/unhealthy health, fleet/project never recover in snapshot, runtime flaps at every probe cycle. Could trigger restarts/cascading errors under load.
- **Fix direction:** Profile RSS/heap and container limits in dev; right-size memory limits/Node heap/turbo concurrency; avoid repeated startup allocation leaks; verify memory stabilizes below threshold and health transitions return to up. Log heap ratio/consecutive count in transition (DL-062). Add regression load test/probe for memory indicator and check that recovery/up is logged.

### DL-062 — Health transition log omits heap ratio, threshold, and reason [P2] [wrong-log]
- **Service/area:** shared health transition subscriber + memory indicator (`svc-*`).
- **Evidence:**
  - Logs only `platform.health.down (memory)` (DL-061), never the indicator's message/ratios.
  - `apps/api/shared/src/server/health/health-transition-subscriber.ts:66-74`: builds `changed` from indicator names and logs `${serviceName} ${eventType} (${changed...})`; `apps/api/shared/src/server/health/indicators/memory.indicator.ts:95-102` constructs `check.down({ message: 'heap is at X% for N consecutive samples — out of memory imminent', ...detail })` but subscriber discards it.
- **Cause / impact:** Operators cannot tell whether down is 95%/100%, how many samples, RSS or container ratio; triage requires guessing.
- **Fix direction:** Include bounded indicator message + key metrics (heap ratio, threshold, consecutive samples, RSS/limit MB) in transition log/event payload; add unit test for transition detail output; ensure secrets/sensitive values excluded.

### DL-063 — `svc-runtime` DB pool exhausted: 11 clients waiting, `max=10` [P1] [warn]
- **Service/area:** `svc-runtime` / main DB pool.
- **Evidence:**
  - `L/nextjs-nestjs-svc-runtime-dev.log:577-578` at 23:27:13 (duplicate pair same tick):
    ```text
    WARN [DatabasePoolMetrics] [db-pool:main] 11 client(s) waiting — total=10, idle=0, waiting=11, max=10, connects=11, removes=0
    WARN [DatabasePoolMetrics] [db-pool:main] saturated — total=10, idle=0, waiting=11, max=10, connects=11, removes=0
    ```
  - Source: `apps/api/shared/src/core/modules/database/global/database-pool-metrics/database-pool-metrics.service.ts:9,150-167`.
- **Cause / impact:** Pool fully occupied with 11 waiters; requests/schedulers queue and time out; likely slow queries, long transactions, or pool sizing/leaks during startup.
- **Fix direction:** Inspect active queries/transactions at saturation; fix long-running/leaked clients, set statement/timeout limits, consider pool size and concurrency for runtime; add metric/alert for waiting>0; load-test and verify saturation warning no longer appears under baseline stack traffic.

### DL-064 — Duplicate saturation WARN pair emitted same tick [P2] [excessive-log]
- **Service/area:** `svc-runtime` / `DatabasePoolMetrics`.
- **Evidence:**
  - `L/nextjs-nestjs-svc-runtime-dev.log:577-578` emits both `11 client(s) waiting` and `saturated` warnings for the same timestamp/state; source `database-pool-metrics.service.ts:9,150-167` logs both conditions separately.
  - Same service also emits 35 DEBUG lines (DL-069).
- **Cause / impact:** Duplicate warnings inflate noise and suggest two events when one transition occurred.
- **Fix direction:** Emit one transition warning combining total/idle/waiting/max/queue count; dedupe by state fingerprint with cooldown; update unit tests to assert one warning per saturated transition.

### DL-065 — BFF background DB pool saturated (`max=2`, `connects=8`, `removes=0`) [P1] [warn]
- **Service/area:** `bff-dev` / background pool.
- **Evidence:**
  - `L/nextjs-nestjs-bff-dev.log:3744`:
    ```text
    [Nest] 363 - 12/17/2026, 11:27:12 PM WARN [DatabasePoolMetrics] [db-pool:background] saturated — total=2, idle=0, waiting=0, max=2, connects=8, removes=0
    ```
  - `apps/api/shared/src/core/modules/database/global/database-pool-metrics/database-pool-metrics.service.ts:9,150-167`; background pool configured small (`BackgroundDatabasePort` docs `storage.ts:16-26`).
- **Cause / impact:** Background pollers (metrics/alerts/outbox) saturate the 2-connection background pool; alerts/metrics can stall or time out (see DL-030, DL-038); connections churn (`connects=8`, `removes=0`).
- **Fix direction:** Tune background pool for expected pollers, serialize/limit concurrent background jobs, add statement timeouts, and monitor pool wait; verify no saturation during a stable 10-minute run and background pollers complete on schedule.

### DL-066 — `svc-runtime` logs pg client double-query deprecation warning [P2] [warn]
- **Service/area:** `svc-runtime` / Postgres client usage.
- **Evidence:**
  - `L/nextjs-nestjs-svc-runtime-dev.log:500-501`:
    ```text
    (node:361) DeprecationWarning: Calling client.query() when the client is already executing a query is deprecated and will be removed in pg@9.0. Use async/await or an external async flow control mechanism instead.
    (Use `bun --trace-warnings ...` to show where the warning was created)
    ```
- **Cause / impact:** Concurrent queries on one pg client will break under pg@9; can cause protocol/query ordering bugs/transaction corruption.
- **Fix direction:** Audit raw `PoolClient` usage in runtime; serialize queries on checked-out clients or use separate clients/transactions; add lint/test for unchecked concurrent client.query. Verify warning gone with `bun --trace-warnings` and no double-query paths.

### DL-067 — Mesh disabled on all six `svc-*`: Docker container id not resolvable by peers [P1] [warn]
- **Service/area:** all tier services / mesh bootstrap env.
- **Evidence:**
  - `L/nextjs-nestjs-svc-identity-dev.log:302` `...Mesh disabled: the docker-generated container id 79670af1e201 is not resolvable by peers. Set MESH_ADVERTISE_URL (or MESH_ADVERTISE_HOST) to an address peers can reach.`
  - Also fleet `:380` (`31a1622b8742`), runtime `:506` (`5c0da7ca370d`), project `:292` (`5048ed57d2dd`), health `:65` (`0feb1e9701a6`), orchestrator `:188` (`874d84e0d058`). All six tier services run with mesh disabled.
- **Cause / impact:** No peer mesh/overlay participation; service-to-service mesh discovery/transport features unavailable and node isolation errors.
- **Fix direction:** Set `MESH_ADVERTISE_URL` or `MESH_ADVERTISE_HOST` (reachable service/container address) in dev compose anchors for all tier apps, or disable mesh explicitly by configuration without startup warnings; validate peer discovery/connection smoke test and logs show mesh enabled with advertised address. Ensure compose env parity across all six services.

### DL-068 — `svc-fleet` has no bootstrap peers and starts isolated [P1] [warn]
- **Service/area:** `svc-fleet` / mesh bootstrap.
- **Evidence:**
  - `L/nextjs-nestjs-svc-fleet-dev.log:368`:
    ```text
    [23:22:05.148] WARN (#311): ⚠️  No bootstrap peers configured — this node will start isolated.
    ```
- **Cause / impact:** Even with advertise URL fixed, fleet has no bootstrap peer list, so it starts isolated and cannot form mesh/coordination.
- **Fix direction:** Configure bootstrap peers for dev (self/node-agent or documented single-node peer config) or explicitly accept single-node mode in config; log expected mode at INFO not warning; add compose env + smoke check that fleet reports mesh state (isolated only when intentionally single-node).

### DL-069 — `DatabasePoolMetrics` DEBUG spam: 104 lines across five services [P2] [excessive-log]
- **Service/area:** shared DB pool metrics (`fleet`, `runtime`, `identity`, `health`, `orchestrator`).
- **Evidence:**
  - Counts in snapshot: fleet **36**, runtime **35**, identity **31**, health **1**, orchestrator **1** = **104** DEBUG lines; e.g. fleet `L/nextjs-nestjs-svc-fleet-dev.log:391-474`:
    ```text
    DEBUG [DatabasePoolMetrics] [db-pool:main] at max size with idle connections — total=10, idle=8, waiting=0, max=10, connects=11, removes=0
    ```
  - Source `apps/api/shared/src/core/modules/database/global/database-pool-metrics/database-pool-metrics.service.ts:9,150-167` logs periodic DEBUG ~every 12.5s; pool stats are steady.
- **Cause / impact:** Log volume inflated with no change/actionable signal, masking warnings/errors and increasing storage/IO.
- **Fix direction:** Log pool metrics only on state transitions/anomaly (saturation, waiters, churn) at WARN and periodic summary at DEBUG gated by `LOG_LEVEL`; honor `LOG_LEVEL=debug` only when explicitly enabled via working logger (DL-108); add test/assertion for transition-only logs.

### DL-070 — `svc-runtime` duplicates Docker SSE stream requests at startup [P2] [abnormal]
- **Service/area:** `svc-runtime` / Docker event stream.
- **Evidence:**
  - `L/nextjs-nestjs-svc-runtime-dev.log:490-493` at 23:22:05: each appears twice:
    ```text
    stream request -> since= until= sources=[] actions=[]
    docker.getEvents options={}
    ```
- **Cause / impact:** Duplicate Docker event subscriptions/SSE streams may double-process container events, waste connections, and cause duplicate activities/races.
- **Fix direction:** Ensure stream subscription is created once (module singleton/effect scoped layer, release on shutdown), add idempotency guard/dedupe for event handlers, and test startup emits one event stream request; verify Docker event handling not duplicated after reload.

### DL-071 — Scanner-runner image build at startup takes ~134s [P3] [abnormal]
- **Service/area:** `svc-runtime` / scanner-runner image build.
- **Evidence:**
  - `L/nextjs-nestjs-svc-runtime-dev.log:507-508` at 23:22:08.219 `Building scanner-runner image "deployer-scanner-runner:latest" from /app/infra/docker/scanner-runner (single attempt)`; `:543-546` at 23:24:22.632 `Image deployer-scanner-runner:latest built successfully`, then trivy/grype/dive shared containers created at `:544-546` (~134s).
- **Cause / impact:** Cold image build delays scanner/tool availability and adds load/IO contention at startup (possibly related to slow checkpoint DL-021).
- **Fix direction:** Prebuild/cache scanner-runner image in dev image/compose, or build asynchronously with clear progress/cache key and bounded timeout; document cold-start cost and verify subsequent boots reuse cached image and complete quickly.

### DL-072 — `Ingress retargeted` is logged on initial ingress creation [P2] [wrong-log]
- **Service/area:** `svc-orchestrator` / ingress handover.
- **Evidence:**
  - `L/nextjs-nestjs-svc-orchestrator-dev.log:184-185`: `Ingress retargeted: setup → this app` and `Ingress retargeted: web → ...` on the first publish.
  - `apps/api/tier/orchestrator/src/modules/setup-handover/services/ingress-handover/ingress-handover.service.ts:147-171,187-202`.
- **Cause / impact:** Misleading history says routes were retargeted when initially created; confuses debugging handover/recreation.
- **Fix direction:** Distinguish create vs retarget by checking prior route/config existence, log `Ingress created` vs `Ingress retargeted` with old/new target; add unit test for first publish and subsequent retarget.

### DL-073 — Setup phase log ordering is inverted and repeats same-phase provisioning [P2] [wrong-log]
- **Service/area:** `svc-orchestrator` / setup phase gate.
- **Evidence:**
  - `L/nextjs-nestjs-svc-orchestrator-dev.log:250-257` logs `launching → provisioning` / `Setup trigger accepted` after `provisioning → provisioning` and install job start; same-phase `provisioning → provisioning` contradictory.
  - `apps/api/tier/orchestrator/src/modules/setup-health/setup-phase/setup-phase.service.ts:259-274`; `.../setup-gate/setup-gate.service.ts:325-332` log after synchronous `next()` subscribers run.
- **Cause / impact:** Timeline inversion makes setup debugging/audit unreliable; observers see state transitions out of order.
- **Fix direction:** Log transition/phase intent before invoking `next()` and format detail updates separately; avoid logging no-op same-phase transitions; add test asserting ordered phase logs and no duplicate state events.

### DL-074 — `RedisSupervisor` logs no-op `Redis managed` line every ~60s [P2] [excessive-log]
- **Service/area:** `svc-orchestrator` / Redis supervisor.
- **Evidence:**
  - `L/nextjs-nestjs-svc-orchestrator-dev.log:190,206,219,232,245,281,283,286,287,314,315,318,321,322` — 14 periodic managed lines (grep shows 16 total RedisSupervisor references incl boundary lines; prompt says 14x):
    ```text
    [Nest] 340  - 12/17/2026, 11:17:14 PM LOG [RedisSupervisor] Redis managed (compose/operator) — no swarm to bridge, compose network only
    ```
  - Source `packages/platform-supervisors/src/redis/redis-supervisor.ts:225-230`.
- **Cause / impact:** Constant INFO no-op noise in compose mode; adds log volume and buries errors.
- **Fix direction:** Log managed mode once on startup/config change (or at debug), suppress recurring no-op INFO; add supervisor unit test asserting no periodic log in compose mode unless state changes.

### DL-075 — `svc-project` auto-verification loop logs 8 no-op rounds every ~60s [P2] [excessive-log]
- **Service/area:** `svc-project` / domain auto-verification.
- **Evidence:**
  - `L/nextjs-nestjs-svc-project-dev.log:294-318`, 23:23:04.252–23:30:12.401: 8 iterations x3 lines (`Running auto-verification for pending domains...`, `Found 0 due domains to verify (of 0)`, `Auto-verification completed`); one took ~3.94s. Representative:
    ```text
    Running auto-verification for pending domains...
    Found 0 due domains to verify (of 0)
    Auto-verification completed
    ```
  - Source `apps/api/shared/src/core/modules/domain/services/domain-verification/domain-verification.service.ts:18,374-420`.
- **Cause / impact:** Idle scheduler wakes every minute and logs 3 INFO lines for zero work; noise obscures real verification.
- **Fix direction:** Skip/emit debug when pending count is 0, or only log on actual due domains/state transition; add scheduler test for zero-work quiet path and verify normal due-domain path still logs.

### DL-076 — `svc-health` initializes `HealthModule` twice: duplicate routes/registries/up transitions [P1] [abnormal]
- **Service/area:** `svc-health` / Nest module registration.
- **Evidence:**
  - `L/nextjs-nestjs-svc-health-dev.log:31-32` two `HealthModule dependencies initialized`; duplicate `/health/stream` mappings `:45-46,:55-56`; duplicate `GET /health` mappings `:42-43,:47-48`; duplicate up:
    ```text
    [23:22:17.865] INFO (#103): svc-health platform.health.up (all indicators up)
    [23:22:17.917] INFO (#105): svc-health platform.health.up (all indicators up)
    ```
  - Source: `apps/api/tier/health/src/app.module.ts:92` and `apps/api/tier/health/src/modules/health/health.module.ts:33` both call `HealthModule.forRoot({ indicators: 'database' })` (duplicate registration).
- **Cause / impact:** Duplicate dependency initialization, route handlers, registries and transition events; potential double health checks/resources and inconsistent logs.
- **Fix direction:** Import/register `HealthModule` once (remove one `forRoot`/module import), verify DI test/route table has single `/health`/`/health/stream`, logs one up transition; ensure dashboard/doc etc keep their own healthcheck wiring (DL-004).

### DL-077 — `svc-health` contract/comment says DB-only but preflight requires Redis [P2] [wrong-log]
- **Service/area:** `svc-health` / preflight dependencies.
- **Evidence:**
  - `apps/api/tier/health/src/main.ts:36-41,60,67` comments/declaration say database only and do not declare Redis; `apps/api/tier/health/src/app.module.ts:81` uses `PreflightModule.forRoot({ dependencies: DEPENDENCIES.platform })`; log `L/nextjs-nestjs-svc-health-dev.log:64`:
    ```text
    ✓ redis redis:6379 reachable (33ms)
    ```
- **Cause / impact:** Health gates on undeclared Redis; readiness contracts/comments disagree with runtime behavior, causing surprises if Redis unavailable and misleading operators.
- **Fix direction:** Decide intended dependency set: use `DEPENDENCIES.database` if DB-only, or declare Redis explicitly in comments/tests/health indicators; add preflight unit test aligning declared vs checked deps and update docs.

### DL-078 — `svc-health` goes silent after 23:22:27 and `Effect.logDebug` lines are filtered [P2] [missing-log]
- **Service/area:** `svc-health` / health probe scheduler.
- **Evidence:**
  - Last log `L/nextjs-nestjs-svc-health-dev.log:68` 23:22:27 DEBUG DatabasePoolMetrics; no health transitions after 23:22:17, no scheduler/probe logs over ~8 min while peers log to ~23:30; no crash/error line.
  - No `DEBUG (#` lines from Effect; `Effect.logDebug` skipped at `apps/api/tier/health/src/modules/service-health-probe/services/service-health/service-health.service.ts:224,239,346,407` (`Service health skipped ...`); scheduler only warns on sweep failure `apps/api/tier/health/src/modules/service-health-probe/services/service-health-scheduler/service-health-scheduler.ts:75,87-89`; targets debug `apps/api/tier/health/src/modules/service-health-probe/services/service-health-targets.service.ts:114,127`; health sweep summary absent.
- **Cause / impact:** Probe skips, targets, failed sweeps, and continuous health sweep operation are invisible; apparent silence hides healthy polling and makes failure diagnosis impossible.
- **Fix direction:** Configure Effect log level so debug is visible in dev (`LOG_LEVEL=debug` connected to Effect logger), emit periodic INFO sweep summary/transition logs (counts, duration, skips, missing containers, failures), add WARN on probe failures with target detail; verify logs continue after 23:22 during steady state.

### DL-079 — Setup responds 58x 503 `/setup/health` before trigger, then 54x 200 [P2] [excessive-log]
- **Service/area:** `setup-dev` / health gate.
- **Evidence:**
  - `L/nextjs-nestjs-setup-dev.log:21-148`: **58** `/setup/health` 503s (36 GET, 22 HEAD); `:149` `POST /setup/trigger 201`; `:151-210` 54 `/setup/health` 200s (total 200 responses across setup 61 incl state; validation count). Representative:
    ```text
    HEAD /setup/health 503 in 2.2s (next.js: 1661ms, proxy.ts: 366ms, application-code: 216ms)
    GET /setup/health 503 in 160ms (next.js: 57ms, proxy.ts: 24ms, application-code: 79ms)
    POST /setup/trigger 201 in 474ms (next.js: 27ms, proxy.ts: 61ms, application-code: 386ms)
    HEAD /setup/health 200 in 501ms (next.js: 33ms, proxy.ts: 16ms, application-code: 452ms)
    ```
  - `infra/docker/compose/common/setup/docker-compose.config.dev.yml:55-64` healthcheck retries 300; setup polls while gate closed (expected behavior, noisy).
- **Cause / impact:** Intentional setup gate 503 is correct, but every poll is logged as a request line, creating 58 lines before trigger and burying real errors; operators may interpret 503 storm as failure.
- **Fix direction:** Keep gate semantics 503 (expected), quiet/summarize expected health probe logging (rate-limit or log debug/state transition only), optionally use a lighter readiness endpoint/status code contract; ensure repeated 503s don't page/trip monitors; test setup proceeds normally and logs one clear gate-waiting → ready transition.

### DL-080 — Setup React hydration mismatch on `remail_body` class [P3] [warn]
- **Service/area:** `setup-dev` / browser hydration.
- **Evidence:**
  - `L/nextjs-nestjs-setup-dev.log:35-76`: 1 warning + 42-line component tree; server vs client className:
    ```text
    + className="bg-background text-foreground min-h-dvh antialiased"
    - className="bg-background text-foreground min-h-dvh antialiased remail_body"
    ```
  - Repo layout `apps/setup/.../layout.tsx:54` does not include `remail_body`; likely browser extension/DOM mutation.
- **Cause / impact:** Dev-only hydration warning/UI mismatch; no server crash or functional block observed.
- **Fix direction:** Confirm whether browser extension injects `remail_body`; add `suppressHydrationWarning` only where intentional or document exclusion, and verify clean dev console without the extension; no server fix if purely client extension.

### DL-081 — Turbopack warns frequent file updates from `/app/dep-output` [P3] [warn]
- **Service/area:** `setup-dev` / Turbopack cache watch.
- **Evidence:**
  - `L/nextjs-nestjs-setup-dev.log:147`:
    ```text
    Turbopack has seen frequent file updates and is waiting for the filesystem to settle (0.5s elapsed so far; last modified: "/app/dep-output/packages/@deployer/provider-schema/src").
    ```
- **Cause / impact:** Builder syncing/publishing into dep-output triggers Turbopack settle delays in setup; slower cold start/dev reload.
- **Fix direction:** Stabilize dependency-builder publication before apps start (builder health gate/one-time publish), keep dep-output changes out of Turbopack's dev watch/cache scope if possible, or document expected settle; verify warning absent after stable startup once builder fixes land.

### DL-082 — Setup cold startup and health are very slow (GET / 71s; health 27.1s) [P2] [abnormal]
- **Service/area:** `setup-dev` / Next/Turbopack cold compile.
- **Evidence:**
  - `L/nextjs-nestjs-setup-dev.log:30`: `GET / 200 in 71s (next.js: 50s, proxy.ts: 12ms, application-code: 20.9s)`; `:31` `HEAD /setup/health 503 in 27.1s`; `:32` health 9.0s; `:78` state 7.1s; `:79` health 7.4s.
- **Cause / impact:** Cold Turbopack compile/start is slow enough to risk healthcheck timeout/operator confusion and delay setup wizard; likely compounded by builder/dep-output churn (DL-081) and resource contention.
- **Fix direction:** Prewarm/warm Next cache in image/dev startup, reduce compile scope/dependencies, raise healthcheck start_period appropriately only if unavoidable, and measure cold vs warm latency; target documented budget with verification via timed `GET /`/health readiness after fresh start.

### DL-083 — Setup logs full claim token in URL [P1] [security]
- **Service/area:** `setup-dev` / setup claim secret logging.
- **Evidence:**
  - `L/nextjs-nestjs-setup-dev.log:11-12` prints `🔑 Claim URL: http://setup.deployer.localhost/?claim=<redacted>` (full token; dev-only deterministic default from `common/setup/docker-compose.config.dev.yml:41`; value intentionally not repeated in this doc). Prompt notes dev default sensitive outside dev.
  - Source: `apps/setup/src/lib/server/boot.ts:54-60` logs full `claim.token`; compose default line 41.
- **Cause / impact:** Anyone with logs/console can redeem setup capability; in non-dev/staging or shared logs this is credential disclosure. Capability token also potentially replayed within TTL.
- **Fix direction:** Never log raw claim token: redact/mask URL (`?claim=***`), or log only a short hash/last4; generate per-run random token instead of deterministic dev default (store in secret/env), expire/rotate after use; add test asserting logs contain no claim token; docs use placeholders only.

### DL-084 — Setup claim/trigger/boot lifecycle logs missing; upstream errors and gate failures silent [P2] [missing-log]
- **Service/area:** `setup-dev` / proxy, forwarder, claim, boot gate.
- **Evidence:**
  - Logs show only Next request lines (`POST /setup/trigger 201`, 503s) with no app-side claim outcome/upstream status; 58 health 503s only Next request lines.
  - Source gaps: `apps/setup/src/proxy.ts:44-75` refusal/exchange/expire no log; `apps/setup/src/lib/server/forward/forward.ts:137-155` logs only fetch throw, not upstream 4xx/5xx/abort; `apps/setup/src/lib/server/claim/claim.ts:188-222` (`state.exchanged = true` / exchange/refuse returns) has no log (audit shorthand cited `claim.ts:258-264`; current file is 247 lines and `lib/setup/claim/claim.ts` is the client half); `apps/setup/src/lib/server/boot.ts:36-49` rethrows non-alreadyConfigured gate error without `[setup]` log; `apps/setup/src/lib/setup/core/hooks.ts:84-94,102` and `apps/setup/src/lib/setup/stream/use-setup-stream.ts:216-226` return null/UI text only; `setup boot gate failure` log missing.
- **Cause / impact:** Cannot audit claim redemption/refusal/expiry, trigger result, or boot gate failure; upstream failures appear as generic setup UI/Next status with no cause.
- **Fix direction:** Add structured `[setup]` logs (no token) for claim issue/redeem/refuse/expire/retire, trigger request/result, forward upstream method/path/status/duration/abort, boot gate failure with error context, and polling state transitions; rate-limit expected health polls; add tests using fake timers/fetch asserting lifecycle logs and redaction.

### DL-085 — Setup polls every 3s producing 144 of 210 request lines; excess 304s [P2] [excessive-log]
- **Service/area:** `setup-dev` / setup hook polling.
- **Evidence:**
  - `L/nextjs-nestjs-setup-dev.log`: 144 request lines of 210 total (43 GET + 69 HEAD health, 26 state, plus trigger/SSE), including 58 health 503s, 24x 304 state polling (`:83-155`), SSE 200 34.4s (`:163`); `hooks.ts:102` sets `refetchInterval: 3_000`.
  - `apps/setup/src/lib/setup/core/hooks.ts:84-94,102`; `apps/setup/src/lib/setup/stream/use-setup-stream.ts:216-226` silent.
- **Cause / impact:** 3s polling spams Next request logs and hammers the orchestrator health/state endpoints; true issues buried.
- **Fix direction:** Use SSE/websocket or longer/backoff polling while waiting for gate, increase interval after first wait, quiet probe request logging or log only state transitions; verify polling traffic and log lines drop substantially while setup UX remains responsive.

### DL-086 — Edge-connector is stuck waiting for `/spec/edge-connector.spec`; child cloudflared failure logs missing [P2] [missing-log]
- **Service/area:** `edge-connector` / connector script + compose spec volume.
- **Evidence:**
  - `L/deployer-edge-connector.log:1-2` (no timestamps):
    ```text
    [edge-connector] waiting for /spec/edge-connector.spec
    [edge-connector] waiting for /spec/edge-connector.spec
    ```
  - `infra/docker/compose/docker-compose.services.dev.yml:601` mounts `deployer-edge-connector-spec:/spec:ro`; no startup/listening/connection/auth/error logs; snapshot shows connector never initialized/served lanes; likely spec absent/not populated (could still be waiting).
  - `infra/docker/compose/common/edge-connector/connector.sh:28-37,81-99`: logs waiting once, starts cloudflared; child kill/wait ignores exit status and restart reason unlogged.
- **Cause / impact:** Edge connector cannot serve tunnels in snapshot; stuck wait is opaque and tunnel crashes/restarts would be silent (A13).
- **Fix direction:** Log spec path presence/parse result once per state change; populate/spec volume contract from dev compose or make waiting explicit readiness (healthcheck) with reason; capture cloudflared exit code/signal/restart reason and rate-limit wait logs; verify connector initializes/listens or fails clearly with documented dev-unused state.

### DL-087 — Node-agent peer door runs in plaintext on 192.168.5.1:3106 [P1] [security]
- **Service/area:** `node-agent` / peer door + host firewall.
- **Evidence:**
  - `L/deployer-node-agent.log:9-10`:
    ```text
    [svc-node-agent] Peer door on 192.168.5.1 (plaintext)
    [svc-node-agent] Peer door is plaintext on 192.168.5.1: the swarm credential is the only authentication, so keep 3106/tcp closed to everything but this node's peers (docs/runbooks/firewall.md)
    ```
  - `infra/docker/compose/common/node-agent/docker-compose.config.yml:86` sets `NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: "true"`; `:93-97` healthcheck probes `http://$h:3106/health` on host network; node-agent runs `network_mode: host`, user root, cap_add NET_ADMIN (docs/runbooks/firewall.md).
- **Cause / impact:** Peer door authenticates only with swarm credential over plaintext HTTP; LAN peers/attackers on 3106 can attempt credential abuse/sniffing. Dev explicitly allows plaintext; unsafe outside isolated dev/firewalled host.
- **Fix direction:** Dev-only opt-in is valid only if firewall blocks 3106 to non-peer interfaces; enforce firewalling/document verification, prefer WireGuard/TLS/mTLS transport for peer door, avoid host-network plaintext by default, and add startup fail-closed guard when non-dev lacks firewall/secure transport. Verify with `docs/runbooks/firewall.md` checks/nmap from non-peer host (authorized testing) and healthcheck works.

### DL-088 — Node-agent sourcemap decode warning for mesh client chunk [P3] [warn]
- **Service/area:** `node-agent` / sourcemap loading.
- **Evidence:**
  - `L/deployer-node-agent.log:45`:
    ```text
    warn: Could not decode sourcemap in '/app/packages/mesh/client/dist/esm/chunks/agent-labels-td4c4yyt.mjs': UnsupportedFormat
    ```
- **Cause / impact:** Sourcemaps for one mesh client chunk are malformed/unsupported; stack traces may be less useful in that chunk. Nonfatal startup warning.
- **Fix direction:** Fix build/sourcemap output format for `@deployer/mesh-client` chunk (or exclude sourcemap when absent) and verify warning disappears; test sourcemap decode in CI/packaging if stack quality matters.

### DL-089 — Node-agent access audit reports 0 procedures declare access / 0 do not [P2] [security]
- **Service/area:** `node-agent` / access audit coverage.
- **Evidence:**
  - `L/deployer-node-agent.log:47-48`:
    ```text
    [access-audit] 0 procedures declare access, 0 do not
    [access-audit] access audit is strict: areas may be flipped to enforce
    ```
  - Cross-cutting access audit report says node-agent has 0 procedures declaring access and 0 not; strict mode readiness claim covers only empty surface (see DL-036).
- **Cause / impact:** Strict audit passes vacuously; if procedures are added/registered later without access metadata, coverage is not demonstrated, and current node-agent surface authz isn't audited by this mechanism.
- **Fix direction:** Inventory node-agent procedures/doors (peer door, admin socket, runtime gateway) and declare access metadata for all procedure surfaces, or explicitly document which are non-oRPC socket doors and audit their auth at integration tests; add a non-empty-procedure assertion/test so strict audit is meaningful.

### DL-090 — Node-agent logs stop at startup; no connection/auth/roster/wireguard/door/transport activity [P2] [missing-log]
- **Service/area:** `node-agent` / network ticks + transports.
- **Evidence:**
  - `L/deployer-node-agent.log` has 49 lines; startup healthy (Nest `:46`, local sockets `:43-44`, listen `:49`):
    ```text
    [svc-node-agent] 🚀 svc-node-agent listening on 192.168.5.1:3106
    ```
    No peer/edge/control-plane connection, auth, relay, roster, or handshake logs; `publishSwarmNodeId` catch returns null silently.
  - Sources: `apps/api/tier/node-agent/src/network/wireguard-tick/wireguard-tick.service.ts:256-266,315+`; `.../transport/mesh-transport.service.ts:298-342,419-432`; `.../network/doors/doors-tick/doors-tick.service.ts:82-106`; `.../transport/runtime-transport.module.ts:185-203`; `door-converger.ts:60-136` failures only returned views.
- **Cause / impact:** Active WireGuard loop and door/runtime transport state are silent; cannot confirm peer connections, auth, or failures. Background Docker/roster errors hidden (A8/D6).
- **Fix direction:** Add transition/once-per-state logs for wireguard/doors/mesh/runtime transport (disabled/enabled, peer convergence, failure cause throttled), log publishSwarmNodeId errors, include connection/auth/roster summaries; test log output on simulated failure and verify steady-state quiet without losing initial state.

### DL-091 — Node-agent logs `Adopted platform secret` even when configure failure is swallowed [P2] [wrong-log]
- **Service/area:** `node-agent` / platform secret sync.
- **Evidence:**
  - Source `apps/api/tier/node-agent/src/modules/mesh/services/platform-secret-sync/platform-secret-sync.service.ts:106-120`: `state.configure(...).pipe(Effect.catch(() => Effect.succeed(undefined)))` then unconditionally logs `Adopted platform secret generation ...` and returns true; log line `Adopted platform secret` not hit in dev snapshot (no bootstrap peers/mesh disabled) — static/source-confirmed wrong-log path.
- **Cause / impact:** A failed secret adoption is reported as success and returns true, so callers proceed with stale/missing secret; future failures invisible.
- **Fix direction:** Check configure result; log success only after successful configuration, log/return failure with sanitized cause (no secret), and add unit test stubbing configure failure asserting false return + WARN/ERROR log with no success message.

### DL-092 — Tempo ignores unowned WAL file `blocks` every boot [P1] [abnormal]
- **Service/area:** `tempo-dev` / ingester WAL volume.
- **Evidence:**
  - `L/nextjs-nestjs-tempo-dev.log:38,140` (2 occurrences, every boot):
    ```text
    level=warn ts=2026-12-17T23:06:05.344503597Z caller=wal.go:94 msg="unowned file entry ignored during wal replay" file=blocks err=null
    ```
  - `infra/docker/compose/common/observability/docker-compose.config.yml:23-37` mounts `tempo_data` volume; no cleanup/ownership init.
- **Cause / impact:** Persistent unexpected `blocks` entry in ingester WAL directory; ignored on replay, possible unflushed trace data/dirty volume state. Trace durability/consistency uncertain.
- **Fix direction:** Inspect Tempo volume contents/ownership; ensure only expected WAL files and consistent ownership/permissions, clean/reset dev volume with documented procedure, or migrate/compact WAL properly; verify warning disappears after clean boot and trace write/read still works (test export→query).

### DL-093 — Tempo logs 20 `queue is stopped` gRPC warnings during shutdown [P2] [excessive-log]
- **Service/area:** `tempo-dev` / shutdown.
- **Evidence:**
  - `L/nextjs-nestjs-tempo-dev.log:57-63,69-81` — 20 occurrences first shutdown only:
    ```text
    level=warn ts=2026-12-17T23:13:18.214651651Z caller=server.go:1516 method=/frontend.Frontend/Process duration=7m12.838753846s msg=gRPC err="queue is stopped"
    ```
  - All same `method=/frontend.Frontend/Process`, streams opened near Tempo start and cancelled at shutdown; likely benign shutdown cancellation.
- **Cause / impact:** Shutdown noise obscures real gRPC errors; clients holding long-lived streams get cancelled without clear shutdown context.
- **Fix direction:** Configure graceful stream drain/shutdown ordering or suppress expected queue-stopped warnings during shutdown; log summary/drain count instead; verify no error-level logs and clean restart; mark expected if stream cancellation unavoidable.

### DL-094 — Tempo emits config warnings: metrics-generator disabled and empty single-binary worker address [P3] [warn]
- **Service/area:** `tempo-dev` / observability config.
- **Evidence:**
  - `L/nextjs-nestjs-tempo-dev.log:13,105`: `metrics-generator is not configured. err="no metrics_generator.storage.path configured, metrics generator will be disabled"` (2x).
  - `L/nextjs-nestjs-tempo-dev.log:5,111`: `Worker address is empty in single binary mode. Attempting automatic worker configuration. If queries are unresponsive consider configuring the worker explicitly. address=127.0.0.1:9095` (2x).
  - `infra/docker/compose/common/observability/tempo.yaml` (no metrics_generator storage/worker config).
- **Cause / impact:** Expected config warnings; metrics-generator feature unavailable; query unresponsiveness possible if worker config wrong.
- **Fix direction:** Decide whether metrics-generator needed; configure `metrics_generator.storage.path` and explicit worker address if yes, otherwise document intentional disablement/set level; verify Tempo ready and trace query works; test config parse/startup logs have no unexpected warnings.

### DL-095 — OTel collector and Tempo warn they bind `0.0.0.0` (4+4 occurrences) [P2] [security]
- **Service/area:** `otel-collector-dev`, `tempo-dev` / network exposure.
- **Evidence:**
  - OTel `L/nextjs-nestjs-otel-collector-dev.log:6,8,20,22` (4 warnings): `Using the 0.0.0.0 address exposes this server to every network interface, which may facilitate Denial of Service attacks.`; listeners on `0.0.0.0:4317`/`:4318` (`:7,9,21,23`).
  - Tempo `L/nextjs-nestjs-tempo-dev.log:44,48,136,143` (4 warnings): `Using the 0.0.0.0 address exposes this server to every network interface...`; compose publishes only `127.0.0.1` ports (`obs compose:19-21,31-32`), but container-internal bind is all interfaces; on shared Docker networks peers can reach.
- **Cause / impact:** OTLP receivers/Tempo HTTP/gRPC exposed to all container networks; unauthenticated DoS/data ingestion risk if network not isolated; currently tier apps can't resolve them (DL-047) but node-agent/other containers can.
- **Fix direction:** Bind loopback/container-network address per deployment (or firewall/internal-only networks with auth/proxy), enable collector/Tempo protections/limits, document host publish constraints; verify expected bind + reachability from tier network after DNS fix and no unintended host/LAN exposure.

### DL-096 — Traefik logs 33 duplicate-service warnings (47% of log); winning config unclear [P2] [excessive-log]
- **Service/area:** `traefik` / file provider dynamic config.
- **Evidence:**
  - `L/nextjs-nestjs-traefik.log:37-69` — **33** WRN (11 each): `HTTP service already configured, skipping filename=dynamic-lanes.yml providerName=file serviceName=platform-api-svc` / `platform-setup-svc` / `platform-web-svc` (3 each at `23:22:06Z`, 4 each at `23:22:13Z`, 4 each at `23:22:16Z`); 47% of 70-line log. Representative:
    ```text
    2026-12-17T23:22:06Z WRN HTTP service already configured, skipping filename=dynamic-lanes.yml providerName=file serviceName=platform-api-svc
    2026-12-17T23:22:06Z WRN HTTP service already configured, skipping filename=dynamic-lanes.yml providerName=file serviceName=platform-setup-svc
    2026-12-17T23:22:06Z WRN HTTP service already configured, skipping filename=dynamic-web.yml providerName=file serviceName=platform-web-svc
    ```
- **Cause / impact:** Duplicate service definitions across dynamic files/repeated publish/reload; later definitions skipped, reloads may not apply routes; operators cannot tell which config wins.
- **Fix direction:** Fix duplicate config writers (DL-097/DL-098), deduplicate/unique names per service, and make Traefik file provider output deterministic; log winning definition at debug or summarize skipped duplicates; add test that one service definition per name exists across dynamic config files and routes update to new target on change.

### DL-097 — Duplicate Traefik dynamic config writers race: orchestrator handover + shared ingress config [P1] [config]
- **Service/area:** `svc-orchestrator` + shared Traefik ingress service.
- **Evidence:**
  - `apps/api/tier/orchestrator/src/modules/setup-handover/services/ingress-handover/ingress-handover.service.ts:163,195,284,330,341` writes ingress config; `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config/traefik-ingress-config.service.ts:71-74` also writes/coordinates dynamic config; duplicate writers produce duplicate service definitions/warnings (DL-096).
  - `L/nextjs-nestjs-traefik.log:37-69` shows repeated duplicate warnings; `L/nextjs-nestjs-svc-fleet-dev.log:381,388` shows fleet also publishes routes twice (DL-098).
- **Cause / impact:** Multiple writers/sources of truth for Traefik dynamic config cause races, skipped service updates, duplicate warnings, and nondeterministic routing during setup handover.
- **Fix direction:** Establish a single owner/writer for dynamic ingress files (or serialize through one coordinator/atomic replace), make fleet/handover publish idempotent, and add file-level uniqueness/race tests plus reload verification; ensure setup handover owns setup/web targets until handover completes.

### DL-098 — `svc-fleet` publishes ingress routes twice within 10s [P2] [abnormal]
- **Service/area:** `svc-fleet` / ingress reconciliation.
- **Evidence:**
  - `L/nextjs-nestjs-svc-fleet-dev.log:381` `23:22:06.601 INFO (#375): Ingress routes published to /app/traefik-configs/dynamic-lanes.yml`; `:388` `23:22:16.904 INFO (#375): Ingress routes published to /app/traefik-configs/dynamic-lanes.yml`.
- **Cause / impact:** Redundant publish/reload may trigger duplicate Traefik warnings (DL-096) or interrupt routing; likely reconciliation ticks before prior publication settled/idempotent state not compared.
- **Fix direction:** Compare desired vs persisted route config before writing/publishing, debounce startup reconciliation, and log only on actual change (or coalesce); add test that unchanged routes publish once and Traefik sees one definition.

### DL-099 — Traefik encoded-path split-view warning (2 occurrences) [P1] [security]
- **Service/area:** `traefik` / path normalization vs backends.
- **Evidence:**
  - `L/nextjs-nestjs-traefik.log:1,21` (second at 23:14:44Z):
    ```text
    2026-12-17T23:06:05Z WRN Traefik can reject some encoded characters in the request path. When your backend is not fully compliant with RFC 3986, it is recommended to set these options to false to avoid split-view situation. Refer to the documentation: https://doc.traefik.io/traefik/v3.6/migrate/v3/#encoded-characters-configuration-default-values
    ```
  - `infra/docker/compose/common/traefik/docker-compose.config.yml` (no encoded-characters config/secure middleware).
- **Cause / impact:** Front proxy and backend may parse encoded path characters differently, enabling auth/route bypass (split-view) depending on backend behavior. Security risk.
- **Fix direction:** Audit router/backend path parsing and configure Traefik encoded-character options consistently with backends (or normalize/reject encoded separators), add security test cases for `%2f`, `%2e`, double-encoding against auth/routing, and verify warning/config intent documented; treat as security release blocker if backend noncompliant.

### DL-100 — Traefik warns new release 3.8.3 while running 3.6.25 [P3] [warn]
- **Service/area:** `traefik` / image pin.
- **Evidence:**
  - `L/nextjs-nestjs-traefik.log:70` `2026-12-17T23:24:45Z WRN A new release of Traefik has been found: 3.8.3. Please consider updating.`; running version `3.6.25` (`:2`); compose image `${MANAGED_TRAEFIK_IMAGE:-traefik:v3.6}` (`common/traefik/docker-compose.config.yml:9`).
- **Cause / impact:** Outdated ingress version; missing fixes/security patches; upgrade may change behavior.
- **Fix direction:** Evaluate/pin newer Traefik patch/minor in compose, run ingress/integration tests, and update expected version/docs; verify no startup warnings and routes/TLS/accesslog behavior unchanged.

### DL-101 — Traefik has no access/ACME/error logs; dev compose lacks `--accesslog` JSON flags [P2] [missing-log]
- **Service/area:** `traefik` / access logging + ingress observability.
- **Evidence:**
  - `L/nextjs-nestjs-traefik.log`: 70 INFO/WRN lines; **0** HTTP access/request logs, **0** observable 404/502/504/route/TLS failures/ACME certificate obtain/renew/errors (only provider startup `:16,36`), no explicit entrypoint listening line; no ERR/fatal/panic/fail.
  - `infra/docker/compose/common/traefik/docker-compose.config.yml:18-32` has `--log.level=INFO`, Docker/file providers, entrypoints but no `--accesslog` flags.
  - Consumer `apps/api/tier/runtime/src/modules/requests/traefik-access-log.source.ts:71-94` requires `--accesslog=true --accesslog.format=json`; Requests UI cannot receive ingress data.
- **Cause / impact:** No request routing/TLS/ACME visibility; runtime requests feature has no data in dev; 404/502/504 cannot be verified from Traefik logs.
- **Fix direction:** Enable dev Traefik JSON access logs (`--accesslog=true --accesslog.format=json` + file path/stdout per runtime consumer), configure ACME logging/diagnostics for non-dev, add explicit entrypoint/providers ready logs, and verify access records reach runtime capture with no sensitive headers (DL-102); ensure log volume/rotation (DL-005).

### DL-102 — Production Traefik access-log schema preserves Authorization/Cookie/Set-Cookie headers [P1] [security]
- **Service/area:** platform supervisors / Traefik production access logs + runtime capture.
- **Evidence:**
  - `packages/platform-supervisors/src/traefik/schemas.ts:21-53` sets `--accesslog.fields.headers.names.<header>=keep` for sensitive headers (`Authorization`, `Cookie`, `Set-Cookie`); runtime redacts only on display in `apps/api/tier/runtime/src/modules/requests/requests.capture.ts:108-109`, not in Docker log stream.
  - Not observed in dev dump because dev Traefik has no accesslog (DL-101); static/source-confirmed security gap for prod/Swarm path (B12).
- **Cause / impact:** Future production access logs persist credentials/session cookies in Docker logs/collectors; anyone reading logs can hijack sessions/tokens. Display redaction is insufficient.
- **Fix direction:** Drop sensitive header fields at source (`drop`/omit `Authorization`, `Cookie`, `Set-Cookie`, `X-Api-Key`, auth query params) in Traefik accesslog headers config; ensure runtime capture filters them before persistence/stream; add tests/golden schema asserting no credential headers are captured; audit existing prod logs for exposure if enabled and rotate credentials.

### DL-103 — Drizzle gateway logs only 3 lifecycle lines; no connection/query/error visibility [P2] [missing-log]
- **Service/area:** `drizzle-gateway`.
- **Evidence:**
  - `L/nextjs-nestjs-drizzle-gateway.log:1-3`:
    ```text
    Drizzle Gateway listening on http://[::]:4983, store at /app
    Drizzle Gateway stopping
    Drizzle Gateway listening on http://[::]:4983, store at /app
    ```
  - No connection/query/error logs; combined with DL-048 DB alias unreachable, healthcheck passes while gateway cannot connect; startup/stop/startup only.
- **Cause / impact:** Operators cannot verify DB connectivity/query errors from logs; silent misconfiguration.
- **Fix direction:** Enable gateway connection/error logging (without DSN/password), add startup DB connectivity check or healthcheck query, and log connection target alias/schema sanitized; verify failed connection logs clearly and successful query reachable; pair with DL-048 fix.

### DL-104 — Scanner idle-monitor logs self-stop to a hidden file (container log is `tail -f /dev/null`) [P2] [missing-log]
- **Service/area:** scanner-runner entrypoint / idle monitor.
- **Evidence:**
  - `infra/docker/scanner-runner/scripts/scanner-entrypoint.sh:20-25` redirects idle monitor output to `/var/log/scanner/idle-cron.log`; `idle-monitor.sh:27` logs self-stop (`kill 1`) off stdout; container log is `tail -f /dev/null`; self-destruct invisible in Docker logs.
  - Runtime scanner-runner build creates trivy/grype/dive containers (`L/nextjs-nestjs-svc-runtime-dev.log:543-546`); no idle-monitor logs visible.
- **Cause / impact:** Scanner container lifecycle/self-stop/errors invisible to operators; debugging scanner disappearance requires exec/volume inspection; potential silent data/scan loss.
- **Fix direction:** Send idle-monitor logs to stdout/stderr (or tee) and record self-stop reason in container logs; ensure PID 1 handles signals and exit status; test idle timeout emits visible log and container exits cleanly; avoid hidden `/var/log` file only.

### DL-105 — Platform supervisors swallow failures or report missing service/task on Docker errors [P2] [wrong-log]
- **Service/area:** `platform-supervisors` / global-db, managed-web, node-agent, traefik supervisors, swarm-service-ops.
- **Evidence:**
  - Sources: `packages/platform-supervisors/src/global-db/global-db-supervisor.ts:224-235,339-345`; `.../managed-web/managed-web-supervisor.ts:288-304`; `.../node-agent/node-agent-supervisor.ts:213-232`; `.../traefik/traefik-supervisor.ts:576-593,626-638`; `.../swarm-service/swarm-service-ops.ts:111-121` use `orElseSucceed(null)`/catch-all then emit service/task missing.
  - Snapshot logs show no supervisor error details (orchestrator only initial converged/deferred; see DL-106); misleading path triggered when Docker socket/engine fails: report says missing service/task with no engine error logged (static/source-confirmed; dev snapshot did not exercise Docker failure).
- **Cause / impact:** Transient Docker API/socket failure is misreported as missing service/task, with no underlying error cause; operators chase wrong remediation and supervisors may recreate/fail unexpectedly.
- **Fix direction:** Preserve probe error detail; distinguish Docker engine/socket error from genuinely missing service/task, log sanitized cause at WARN with service/task id and retry state; add unit tests with Docker API errors asserting error-specific log and no false “missing” message; verify classification on a simulated engine blip.

### DL-106 — Additional supervisor/probe missing logs: local DB, managed-web payload, external probe, drift sweep [P2] [missing-log]
- **Service/area:** platform supervisors / local DB, managed web, external probes, supervision orchestrator, health sweep.
- **Evidence:**
  - `packages/platform-supervisors/src/local-db/local-db-supervisor.ts:140-199` has no logger; `.../managed-web/managed-web-supervisor.ts:341-386` warnings only in payload; `.../global-db/external-probe.ts:27-63` `orElseSucceed(unreachable)`; `packages/supervision/src/orchestration/orchestrator.ts:150-182` drift sweep logs only initial summary.
  - Orchestrator log has no recovery/health-transition lines after initial converged/deferred; `ServiceHealthScheduler` `health sweep` absent from svc-health log (DL-078).
- **Cause / impact:** Background probes/supervision state changes are invisible; failures look like no-ops; recovery cannot be audited.
- **Fix direction:** Add logger to local-db supervisor, log external probe transitions/failures with cause, emit drift sweep state changes/recovery summaries (not only initial), and log health sweep transitions/counts; add tests asserting state-change logging and no-op quietness.

### DL-107 — Swallowed background errors across orchestrator, setup gate, fleet, runtime, node-agent [P2] [missing-log]
- **Service/area:** background schedulers/catches (D6).
- **Evidence:**
  - `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.service.ts:178-208` state load/persist catch silent; `.../setup-wizard/setup-gate/setup-gate.service.ts:578-581` `void Effect.runPromise(this.backfill.run()).catch(() => undefined)`; `apps/api/tier/fleet/src/modules/status-checks/services/status-check-scheduler/status-check-scheduler.ts:52-65` `tryAcquire(...).pipe(Effect.orElseSucceed(() => false))`; `apps/api/tier/runtime/src/core/mesh/join-runtime-mesh.ts:102-109` roster catch; `apps/api/tier/node-agent/src/network/wireguard-tick/wireguard-tick.service.ts:258,266,315-340`; `.../doors/door-converger/door-converger.ts:60-136` failures only returned views.
  - Logs NOT FOUND: `backfill|Status check|selfNodeId|door|wireguard` transitions; errors swallowed.
- **Cause / impact:** Background failures are indistinguishable from no-op; recurring faults hidden during audit.
- **Fix direction:** Log caught causes at WARN with operation/id (dedupe state transitions, no secrets), return failure info where callers need it, and add tests for each catch path ensuring one sanitized warning + continued retry. Verify the named operations emit start/state/failure logs under simulated errors.

### Logging infrastructure, missing logs, and excessive/noisy logs

### DL-108 — Logger falls back to console when pino is not loaded; levels/redaction/LOG_LEVEL are dead [P2] [config]
- **Service/area:** all logger consumers / shared logger package.
- **Evidence:**
  - `vendor/packages/logger/src/index.ts:56-68`: `loadPinoFactory()` uses `eval("require")("pino")` inside catch and returns `null` on failure; `:504-526`: `createPinoLogger` defaults level from `NODE_ENV` and `if (!pinoFactory) return createConsoleBackend(scope, base)`; `:194-210` defines `DEFAULT_REDACT_PATHS`.
  - `L/nextjs-nestjs-bff-dev.log:5` shows console-prefixed records `[observability/tracing]...` rather than pino pretty/JSON; no fallback notice logged.
  - Compose sets `LOG_LEVEL: debug` (`infra/docker/compose/common/api/docker-compose.config.services.yml:70`; `common/dependency-builder/docker-compose.config.dev.yml:106`) but no logger reads `LOG_LEVEL` (`rg LOG_LEVEL vendor/packages/logger/src/index.ts` = 0); `@deployer/config-env` not wired.
- **Cause / impact:** No level filtering, redaction enforcement, or structured timestamps/fields in dev; debug env is dead; log noise (DL-014/069/119) and possible sensitive fields escape fallback. Same fallback explains unprefixed builder/other logs.
- **Fix direction:** Load pino statically (or a deterministic structured fallback) so bundled/browser/runtime paths work; honor `LOG_LEVEL` via env config; enforce level gate + redaction in fallback; log one explicit fallback warning at startup. Add unit tests for pino present/absent, LOG_LEVEL filtering, and redaction paths (`authorization`, `cookie`, `token`, etc.).

### DL-109 — No access/request logs or request IDs in BFF/identity/project/health; captured errors lack request context [P2] [missing-log]
- **Service/area:** BFF + tier services HTTP edge / error capture.
- **Evidence:**
  - Source helpers exist: `apps/api/shared/src/core/middlewares/access-log.edge.ts:34-56` (`accessLog()` + `accessLogEdge`) and `.../internal-error/request-context.edge.ts:18-41` (`requestContext()` sets/propagates `x-request-id`, method/path/IP/user-agent and echoes header).
  - Mounted edge is only `[tenantEdge(), serviceAuthContextEdge()]` in `apps/api/tier/bff/src/main.ts:45` and `[tenantEdge()]` in `apps/api/tier/identity/src/main.ts:63`; health/project omit both; `rg` shows `accessLogEdge`/`requestContextEdge` not mounted anywhere in app source.
  - Logs: `svc-health:41` `[http-edge] mounted: better-auth, body-parsing`; **0** access-log/x-request-id lines across BFF, identity, project, health logs; `svc-project` has 0 DEBUG lines.
  - `interceptors.ts:134-136,191-193` calls `capture(error, { source: 'orpc' })` without request; captured payloads lack request/requestId; traceId random unrelated to `[domain]` correlation UUIDs (D2; see DL-028).
- **Cause / impact:** Zero per-request access logs, caller/IP/status/route/request IDs across all services; cannot correlate failures across BFF ↔ service logs (even health probes/access), despite helpers existing.
- **Fix direction:** Mount `requestContextEdge()` + `accessLogEdge()` by default in `bootstrapApiServer`/http-edge for all tier apps and BFF; pass request context into ORPC error capture; unify `x-request-id`/correlation ID across logs; log health probe requests at debug/summary (not zero); add an integration test asserting `x-request-id` echo and one access log per request with status/latency. Verify logs contain method/path/status/request ID for BFF, identity, project, health.

### DL-110 — Gate waits and readiness probes are completely silent [P2] [missing-log]
- **Service/area:** gated API services + setup + orchestrator (`waitForGate`).
- **Evidence:**
  - `packages/orchestrator/src/client/client.ts:98-143`: `while (Date.now() < deadline) { try { const decision = await readGate(options)...` with no logging; `not-yet|unconfigured` sets `deadline = Infinity`; `packages/orchestrator/src/runner/runner.ts:56-75` probes; `apps/api/tier/orchestrator/src/modules/orchestrator/phase-runner.ts:108-118`, `.../orchestrator.service.ts:169-176` advance silently (A3).
  - Logs: NOT FOUND `waitForGate|orchestrator/gate|did not release` in bff/health/identity/project/runtime/fleet/setup logs; orchestrator has no ready→running/probe-failure lines. `setup` 503s only Next lines (DL-079/084); dashboard proxy failures show waits indirectly (DL-040).
- **Cause / impact:** Operators cannot tell which service is waiting, on what gate state, for how long, or whether a readiness probe failed permanently; “infinitely waiting” states are invisible.
- **Fix direction:** Log wait start/state denial transitions/release/timeout with service name, gate state, attempt count/backoff, and per-service probe failure cause (throttled/aggregated); log infinite deferral once at WARN; add unit tests with fake clock/gate assertions and verify boot shows one clear waiting → released/failed timeline.

### DL-111 — Dashboard silently swallows proxy/health/auth/middleware catches; no app logs [P2] [missing-log]
- **Service/area:** `dashboard-dev` / Route Handlers + gates/middleware.
- **Evidence:**
  - `apps/dashboard/src/app/api/[...path]/route.ts:67-134` catches return `errorResponse('BAD_GATEWAY'|'GATEWAY_TIMEOUT', correlationId)` silently, no logger (A4).
  - `apps/dashboard/src/app/api/locale/route.ts:28-64`; `apps/dashboard/src/app/health/route.ts:36-37` (`catch { return 'down' }`); `apps/dashboard/src/middlewares/gates/WithHealthCheck.ts:70-71,93-95`; `apps/dashboard/src/middlewares/gates/WithAuth.ts:110-116,127,131-141,165-169`; `apps/dashboard/src/lib/auth/session-fetch.ts:86-91`; `apps/dashboard/src/middlewares/utils/stackMiddlewares/stackMiddlewares.ts:92-97` outer catch (D1).
  - Dashboard dump has only Next internal proxy failures (DL-040/042), no app log lines; production `next start` suppresses request logging (DL-059).
- **Cause / impact:** Health failures, fail-open auth decisions, retry/session errors, locale failures, and outer 500s are invisible; intended structured 502/504 correlation path never logs.
- **Fix direction:** Use structured dashboard logger in all catches with `{pathname, method, status, decision, correlationId, errorName}` (never cookies/headers); log outer middleware catch at ERROR, health/auth downgrade transitions at WARN, retries at INFO; ensure proxy route is active (DL-041); add unit tests spying logger for each catch and verify dashboard logs after boot.

### DL-112 — `svc-fleet` status-check, ingress DNS reconciler, mesh health monitor logs are silent [P2] [missing-log]
- **Service/area:** `svc-fleet` background loops.
- **Evidence:**
  - `apps/api/tier/fleet/src/modules/status-checks/services/status-check-scheduler/status-check-scheduler.ts:81-105`; `.../reachability/services/ingress-dns-reconciler/ingress-dns-reconciler.ts:29-56`; `.../reachability/services/mesh-health-monitor.ts:47-115` (A7).
  - Logs NOT FOUND `StatusCheck|IngressDns|MeshHealth|scheduled every`; only `L/nextjs-nestjs-svc-fleet-dev.log:32` `[PreviewTtlCleanup] ... scheduled every 10 minutes`. Loops run silently with success/no-work; no start/summary/error lines.
- **Cause / impact:** Active schedulers/reconcilers are indistinguishable from disabled/broken; DNS/mesh health failures hidden.
- **Fix direction:** Log loop start/interval once, periodic summary only on non-zero work or errors, and WARN transitions with cause/context (throttled); add tests for failure logging and quiet no-op behavior; verify fleet logs summary during steady state.

### DL-113 — Node-agent misc raw console/bootstrap/join logs; `publishSwarmNodeId` errors swallowed [P2] [wrong-log]
- **Service/area:** node-agent + orchestrator/runtime/fleet bootstrap.
- **Evidence:**
  - `packages/mesh/service/src/join-service-mesh-on-node/join-service-mesh-on-node.ts:229-235` uses `console.log` (no level/timestamp); `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:419-432` `publishSwarmNodeId` `.catch(() => null)` hides Docker/roster failures (A8).
  - Boot raw `console.error`: `apps/api/tier/orchestrator/src/main.ts:58,80,111`; `apps/api/tier/runtime/src/main.ts:85,88`; `apps/api/tier/fleet/src/main.ts:93,96` (D8). Logs show `[fleet]/[orchestrator] Mesh disabled` without Nest timestamp/level; boot failures not triggered in dump.
  - `L/deployer-node-agent.log:1-2` shows baked-deps entrypoint start (`[entrypoint:node-agent] baked dependencies — starting directly` / `starting: bun --bun src/main.ts`); no connection/join logs after startup (DL-090).
- **Cause / impact:** Raw console lines lack level/timestamp/scope, break structured logging/alerting; swallowed `publishSwarmNodeId` failure prevents detecting incomplete node registration/roster failure.
- **Fix direction:** Replace raw console calls with shared Nest/structured logger including scope/timestamp/level; log `publishSwarmNodeId` failure with sanitized cause and retry outcome; add tests for join failure path and startup log format; verify no raw console usage in these entrypoints (`rg`).

### DL-114 — Identity report/audit-retention schedulers and BFF metric sampler silently swallow failures [P2] [missing-log]
- **Service/area:** `svc-identity` schedulers + `bff` metric sampler.
- **Evidence:**
  - `apps/api/tier/identity/src/modules/analytics/services/report-scheduler.service.ts:26,114-136,180,248` and `.../audit/audit-retention-scheduler.service.ts:29-48,103,249` log failures only if reached; all-log search for `Scheduled reports failed|Scheduled report tick failed|ReportScheduler|Auth audit retention` = **0** lines; identity has 0 scheduler log lines (A9).
  - `apps/api/tier/bff/src/modules/platform-metrics/services/metric-sampler/metric-sampler.service.ts:214-280` stores plugin errors then skips with `.pipe(Effect.timeout(...), Effect.ignore)` at `:474`; logs NOT FOUND `metric sampler tick failed|container metrics unavailable`.
- **Cause / impact:** Periodic report generation, identity audit retention, and container metric sampling can fail silently; observers cannot distinguish no-op from failure. (BFF audit retention failure observed separately via system-actor 401 in DL-032; identity-side scheduler silence remains.)
- **Fix direction:** Log start + periodic completion summary (counts/duration) at INFO, aggregate tick errors at WARN with plugin/source + cause (no secrets), avoid `Effect.ignore` swallowing unless logging transition; add tests forcing plugin/scheduler failure and assert structured WARN once per state change; verify identity schedulers emit normal-run summary logs.

### DL-115 — Orchestrator node-config backfill logs only applied/write-failed; skipped/noop/agent-unavailable silent [P2] [missing-log]
- **Service/area:** `svc-orchestrator` / node-config-backfill.
- **Evidence:**
  - `apps/api/tier/orchestrator/src/modules/node-config-backfill/node-config-backfill.bootstrap.ts:20-34` logs only applied/write-failed; `.../service.ts:16-35,70-99` returns skipped/noop; log search NOT FOUND `Node config backfill` (A10).
- **Cause / impact:** Backfill status/reasons (why skipped, agent unavailable, noop) are invisible; adoption of node config cannot be audited.
- **Fix direction:** Log every status/reason (`applied`, `skipped: <reason>`, `agent-unavailable`, `noop`, `write-failed`) with context; WARN on agent-unavailable; add tests for each branch; verify startup/setup logs show backfill outcome.

### DL-116 — Healthchecks log no failure reason/body; cached boot preflight can leave `/health/ready` 200 after dependency failure [P2] [missing-log]
- **Service/area:** compose healthchecks + preflight.
- **Evidence:**
  - `infra/docker/compose/common/api/docker-compose.config.services.yml:415,501` (`wget --spider ... || exit 1`), `common/setup/docker-compose.config.dev.yml:59`, `common/node-agent/docker-compose.config.yml:97`, `common/redis/docker-compose.config.yml:12`, `common/database/global/docker-compose.config.yml:51`; no healthcheck failure reason/body in any dump (setup only HEAD /setup/health 503; builder checks exit 1 empty output).
  - `apps/api/shared/src/server/preflight/preflight.service.ts:22-29`: verdict cached at boot; post-boot dependency failure can leave `/health/ready` 200 (D7; design comment `:30-40` says post-boot failure belongs to swarm restart).
- **Cause / impact:** Unhealthy containers provide no reason/response body; readiness may stay 200 after dependencies fail, so load balancers/operators see healthy while DB/Redis down.
- **Fix direction:** Make healthcheck probes print HTTP status/body/stderr reason on failure; add missing healthchecks (DL-004); reassess cached readiness—either re-check critical dependencies periodically/cache TTL or document/emit readiness degradation when DB/Redis connectivity changes (at least health event); add tests for post-boot dependency failure and readiness response; verify `docker inspect` health log contains failure reason.

### DL-117 — Relay static/non-dev silent catches (Redis sessions, tunnel gateway, MCP, CLI) [P3] [missing-log] — static/non-dev
- **Service/area:** relay + MCP/CLI (not running in dev snapshot).
- **Evidence:**
  - Relay not included in dev/prod (`infra/docker/compose/docker-compose.relay.yml:1-8`); static gaps: `apps/relay/src/session/store/redis-session-store.ts:41-42,51-52,79-80,94-95,127-128,135-136,176-177` swallows Redis errors to `false`; `apps/relay/src/tunnel/gateway/tunnel.gateway.ts:149-185` refusals/no logs, `:201-203` empty socket error; `apps/mcp/src/main.ts:46-48` discards error writing generic stderr; `apps/cli/src/runtime/command/effect-command.ts:220-228` defect omits `correlationId`.
- **Cause / impact:** Not observable in dev because surfaces are static/non-dev; if relay/mcp/CLI deployed, failures are silent/unstructured.
- **Fix direction:** Fix only if relay/MCP/CLI surfaces are used in dev/prod: log Redis failure cause (sanitized) with session key id, tunnel refusal/socket error reason, include full error/cause in MCP main, propagate correlationId in CLI defect; add unit tests raising/log assertions. Otherwise document known gap and exclude from dev audit scope.

### DL-118 — `doc-dev` logs only 14 idle lines; no request/compile/error logs; experimental notice [P2] [missing-log]
- **Service/area:** `doc-dev`.
- **Evidence:**
  - `L/nextjs-nestjs-doc-dev.log` = **14 lines**; startup/ready/tail:
    ```text
    ✓ Ready in 991ms
    ✓ Generated upgrade instructions in AGENTS.md. Set `experimental.agentUpgrade: false` in next.config to disable.
    ```
    No requests/compile/error/shutdown activity; no timestamps (DL-119).
  - Benign experimental notice `L/nextjs-nestjs-doc-dev.log:10-12`:
    ```text
    - Experiments (use with caution):
      ⨯ turbopackFileSystemCacheForBuild
      ✓ turbopackRustReactCompiler
    ```
- **Cause / impact:** Docs service normally idle in this stack; however no request/access logs means doc traffic/errors cannot be verified; experimental warning is benign config noise. Captured 14-line log is expected idle snapshot plus missing request instrumentation.
- **Fix direction:** Ensure doc dev server logs requests/errors at appropriate level (or document expected idle-only capture in audit); keep experimental notice unless changing config; add healthcheck/access logging if docs is routed; verify doc request produces an access log line.

### DL-119 — Missing per-line timestamps in dashboard/setup/doc/builder logs; dashboard dominated by duplicated failures [P2] [wrong-log]
- **Service/area:** `dashboard-dev`, `setup-dev`, `doc-dev`, `dependency-builder`.
- **Evidence:**
  - `L/nextjs-nestjs-dashboard-dev.log`: **0** timestamp-like lines; **995** lines dominated by 40 failures/160 stack frames/duplicated error dumps (DL-042); log ends unresolved.
  - `L/nextjs-nestjs-setup-dev.log`: no per-line timestamps (Next request lines have durations, no times).
  - `L/nextjs-nestjs-doc-dev.log`: 14 lines, no timestamps.
  - `L/nextjs-nestjs-dependency-builder-dev.log`: 72 warnings with no WARN/timestamps (DL-014); only 10 Nest startup lines carry timestamps in refresh capture (20 timestamped Nest lines in refresh; build lines none).
- **Cause / impact:** Cross-service chronology is impossible without timestamps; correlations inferred from counts/approximate order; dashboard failures dominate log volume. Logger fallback root cause DL-108.
- **Fix direction:** Route all stdout/stderr through structured logger with ISO timestamp + level + scope + fields; normalize Next/builder child output (prefix/multiplex timestamps); reduce duplicate error stack dumps; add a log-format test/golden assertion for each app entrypoint.

### DL-120 — Dev-only auth/actor-claim secret fallbacks in compose risk accidental reuse [P2] [security]
- **Service/area:** dev compose secrets vs production guard.
- **Evidence:**
  - `infra/docker/compose/docker-compose.dev.yml:61-63` and `infra/docker/compose/docker-compose.services.dev.yml:90-95` embed deterministic dev defaults for `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `ACTOR_CLAIM_SECRET` (values intentionally not repeated here; prompt notes dev-only defaults); `.env` lacks those keys (DL-049).
  - Production safety depends on prod compose never loading dev anchors and env validation rejecting placeholder values; audit did not exercise prod startup (prod services not running in dev snapshot). No secrets leaked in logs observed beyond setup claim (DL-083).
- **Cause / impact:** Deterministic dev fallbacks make local sessions consistent but risk accidental non-dev reuse if prod path misconfigured or logs/config copied; `svc-orchestrator` missing defaults (DL-049) shows drift is already possible.
- **Fix direction:** Keep dev defaults clearly scoped to dev anchors/files; add explicit production env validation that rejects known dev defaults/short placeholders (config-env tests); document rotation/provisioning; never log secret values; consider having dev defaults generated per workspace env file for stronger isolation. Verify prod config test refuses placeholder secrets and dev stack works with existing defaults.

### DL-121 — Expected, benign, static/non-dev, and “not hit” observations (no code action) [P3] [config] — expected/no-code
- **Service/area:** cross-cutting audit notes.
- **Evidence:**
  - Expected/benign:
    - `build-svc-node-agent-1` Exited(0) expected (`L/nextjs-nestjs-build-svc-node-agent-1.log:1`; DL-003).
    - Postgres graceful restart `FATAL: terminating connection due to administrator command` (`L/...global-db.log:175-176`; DL-025).
    - Redis `Ready to accept connections tcp`, AOF, SIGTERM shutdown normal, no errors/fatal/panic (`L/...services-redis.log:11-17,35`; DL-026); overcommit warning is operational risk (not caused by app code).
    - OTel collector `Everything is ready. Begin running and processing data.` + graceful shutdown (`L/...otel-collector-dev.log:10-14`); metrics endpoint `localhost:8888` (`:2,16`); bind warning actionable at DL-095.
    - Tempo `Tempo started` (`L/...tempo-dev.log:50,147`), GRPC/HTTP listening healthy, no level=error/fatal/panic/export/storage failure; shutdown queue warnings likely benign but noisy (DL-093); config warnings at DL-094; WAL at DL-092.
    - Traefik graceful stop `I have to go...`/`Stopping server gracefully`/`Server stopped`/`Shutting down` (`L/...traefik.log:17-20`) and restart at 23:14:44 (`:22`, 86s gap) match coordinated recreation (DL-002); no ERR/fatal/panic/fail; provider startup ACME lines `:16,36` benign.
    - Setup experimental notice (`L/...setup-dev.log:14-17`), 24× 304 state polling (`:83-155`), SSE 200 34.4s (`:163`) expected; claim URL printing is intentional dev behavior but still security issue DL-083; hydration mismatch likely extension (DL-080).
    - Doc-dev experimental notice (`L/...doc-dev.log:10-12`) benign config noise; only startup/idle expected for docs in this stack aside from missing request logs (DL-118).
  - Static/non-dev / not hit:
    - Relay not in dev/prod compose (`docker-compose.relay.yml:1-8`); relay static catches DL-117; prod services not running expected; no running-but-undeclared containers.
    - MCP/CLI stdio/client are not containers; doc `serve.ts` prod-only; setup env-error/already-configured/unreachable branches not hit; dashboard middleware-layer error not hit.
    - No unhandled promise rejections, OOM, SIGTERM/SIGINT (outside coordinated shutdown), EADDRINUSE, ENOENT, ETIMEDOUT, EAI_AGAIN, FATAL/panic beyond lines noted; no missing-env/preflight failures logged.
  - Audit note: `docker compose config --services` returned 20 services; all 20 containers have matching log files + orphan `dependency-builder-refresh.log`; no files changed by audit.
- **Cause / impact:** Recording these prevents false positives and preserves scope boundaries; several “failures” are expected lifecycle events or static paths not exercised in dev.
- **Fix direction:** No source action required. Keep this list in audit baselines; if any listed expected behavior becomes unexpected (e.g., build-svc exit non-zero, Postgres FATAL outside coordinated restart, Redis errors), treat as regression. Static/non-dev gaps (DL-117) tracked separately only if those surfaces are enabled.

## Corpus coverage and verification map

- Findings are numbered `DL-001`–`DL-121`; every finding above is mapped to at least
  one roadmap task in [`ROADMAP.md`](./ROADMAP.md) (the matrix there contains
  **121/121** IDs, no missing or duplicated primary mappings).
- All three audit workstreams’ sections were reconciled; this table maps each
  corpus section to the finding IDs that carry it into the docs.

### Report 1 — infra/tooling logs and compose config

| Corpus area | Findings |
| --- | --- |
| `global-db` relation errors, slow checkpoint, reset, locale/trust, benign FATAL | DL-018, DL-019, DL-020, DL-021, DL-022, DL-023, DL-024, DL-025 |
| `services-redis` overcommit warning + benign ready/AOF | DL-026, DL-121 |
| `drizzle-gateway` minimal log / DB connectivity | DL-048, DL-103 |
| `otel-collector` warnings/ready lines | DL-095, DL-121 |
| `tempo` metrics-generator/worker warnings, 0.0.0.0, WAL, shutdown queue, healthy lines | DL-092, DL-093, DL-094, DL-095, DL-121 |
| `traefik` encoded-path, duplicate services, graceful stop/restart, outdated release, no access/ACME logs | DL-002, DL-096, DL-099, DL-100, DL-101, DL-102, DL-121 |
| `node-agent` plaintext peer door, sourcemap, access-audit 0/0, no connection logs | DL-087, DL-088, DL-089, DL-090, DL-121 |
| `edge-connector` stuck waiting spec + child restart logging | DL-086 |
| `build-svc-node-agent` expected one-shot exit | DL-003, DL-121 |
| Dependency-builder crash loop/build failures/volume/cache/log diagnostics/final state | DL-001, DL-006, DL-007, DL-008, DL-009, DL-010, DL-011, DL-012, DL-013, DL-014, DL-015, DL-016, DL-017 |
| Compose state, networks/DNS/Drizzle, secrets, malformed YAML, profiles, relay, web target, origins, API port, Redis volume, healthchecks, dev dashboard, rotation, watch file, volumes, comment drift | DL-002, DL-003, DL-004, DL-005, DL-047, DL-048, DL-049, DL-050, DL-051, DL-052, DL-053, DL-054, DL-055, DL-056, DL-057, DL-058, DL-059, DL-060, DL-121 |

### Report 2 — application service logs

| Service/area | Findings |
| --- | --- |
| `bff-dev` 16 internal 500s, 7 validation errors, 12 StorageFailure/424, 45 platform metric warnings, 5 retention failures, 4 source timeouts, pool warning, 5 boots, agent probe, route-map/OTel/authz noise, raw StorageFailure console | DL-028, DL-029, DL-030, DL-031, DL-032, DL-037, DL-038, DL-039, DL-044, DL-045, DL-046, DL-065, DL-121 |
| `dashboard-dev` 40 proxy failures (38 ECONNREFUSED/2 resets), duplicate raw stacks/no access logs, NODE_ENV/standalone warnings, silent catches | DL-040, DL-041, DL-042, DL-059, DL-111, DL-119 |
| `setup-dev` hydration, 58x503/trigger/54x200, Turbopack, slow startup, claim URL, missing logs, polling noise | DL-079, DL-080, DL-081, DL-082, DL-083, DL-084, DL-085, DL-119, DL-121 |
| `doc-dev` 14 idle lines + experimental notice | DL-118, DL-119, DL-121 |
| `svc-identity-dev` 16 accessDeferred defects/500s, 9 invalid key pairs, mesh disabled, access audit, pool debug | DL-027, DL-029, DL-036, DL-061 (up transition), DL-067, DL-069, DL-120 |
| `svc-fleet-dev` 27 invalid key pairs, memory down, no bootstrap peers, mesh disabled, pool debug, duplicate ingress publish | DL-029, DL-061, DL-067, DL-068, DL-069, DL-098 |
| `svc-runtime-dev` 25 invalid key pairs, 12 shadow access warnings, memory flaps, pool exhaustion/duplicate pair, pg deprecation, mesh, scanner build, duplicate SSE, pool debug | DL-029, DL-035, DL-061, DL-063, DL-064, DL-066, DL-067, DL-069, DL-070, DL-071 |
| `svc-project-dev` memory down, mesh disabled, auto-verification no-op, 19 deferred audit | DL-036, DL-061, DL-067, DL-075 |
| `svc-health-dev` silent after 23:22:27, duplicate HealthModule/routes/up, mesh disabled, DB debug, Redis dependency comment | DL-061, DL-067, DL-069, DL-076, DL-077, DL-078, DL-121 |
| `svc-orchestrator-dev` 34 system-actor 401s, 56 lease warnings, 5 WizardUpstream, mesh disabled, 47 undeclared access report, RedisSupervisor loop, ingress retarget, setup phase order | DL-019, DL-032, DL-036, DL-043, DL-067, DL-072, DL-073, DL-074 |
| `dependency-builder-dev` & refresh capture | DL-001, DL-006, DL-007, DL-008, DL-009, DL-010, DL-011, DL-012, DL-013, DL-014, DL-015, DL-016, DL-017 |
| `build-svc-node-agent-1` expected one-shot | DL-003, DL-121 |
| Cross-cutting app patterns (auth key/claim roots, access gaps, health, mesh, gating churn, log noise/gaps, absent panic/OOM/etc.) | DL-027–DL-039, DL-061–DL-078, DL-109, DL-119, DL-121 |

### Report 3 — source-code log coverage audit (A/B/C/D)

| ID | Section | Findings |
| --- | --- | --- |
| A1 | Logger fallback/pino/LOG_LEVEL/redaction | DL-108 |
| A2 | Access-log/request-context not mounted | DL-109 |
| A3 | Gate wait/readiness probes silent | DL-110 |
| A4 | Dashboard API proxy route silent | DL-111, DL-041 |
| A5 | Dependency-builder missing diagnostics/newline corruption | DL-016, DL-013, DL-006 |
| A6 | `svc-health` Effect debug/sweep logs skipped | DL-078 |
| A7 | `svc-fleet` status/DNS/mesh loops silent | DL-112 |
| A8 | Node-agent wireguard/doors/transport silent; publishSwarmNodeId swallowed | DL-090, DL-113 |
| A9 | Identity schedulers + BFF metric sampler silent | DL-114 |
| A10 | Orchestrator node-config backfill silent | DL-115 |
| A11 | Setup claim/trigger lifecycle silent | DL-084, DL-083 |
| A12 | Traefik accesslog + scanner idle monitor hidden | DL-101, DL-104 |
| A13 | Edge-connector child wait/restart reason silent | DL-086 |
| B1 | BFF boot/route-map/duplicate OTel/authz noise | DL-044, DL-045 |
| B2 | Auth refusal duplicate WARNs/no route/caller | DL-039 |
| B3 | Platform metric warning repetition/invalid key state | DL-030, DL-031 |
| B4 | Lease warning/DB error storm | DL-018, DL-019, DL-020 |
| B5 | DB pool debug spam + duplicate saturation pair | DL-069, DL-064 |
| B6 | Identity triple stack per defect | DL-027 |
| B7 | Setup/dashboard excessive polling/stacks | DL-079, DL-085, DL-040, DL-042 |
| B8 | Traefik duplicate service warnings/writers | DL-096, DL-097, DL-098 |
| B9 | Dependency-builder excessive build output | DL-012, DL-015 |
| B10 | RedisSupervisor / domain auto-verification no-op spam | DL-074, DL-075 |
| B11 | `svc-health` duplicate HealthModule | DL-076 |
| B12 | Setup claim token + prod Traefik credential headers | DL-083, DL-102 |
| B13 | Raw `[domain] StorageFailure` console | DL-034 |
| C1 | Dashboard rewrite bypasses Route Handler | DL-041 |
| C2 | Lease cause hidden behind “store unavailable” | DL-019 |
| C3 | System-actor verifier collapses reasons; identity silent | DL-032, DL-033 |
| C4 | Health transition omits indicator detail | DL-062 |
| C5 | `svc-health` undeclared Redis dependency | DL-077 |
| C6 | Setup phase log ordering inverted | DL-073 |
| C7 | Ingress “retargeted” on initial create | DL-072 |
| C8 | Validation ERROR/traceId undefined | DL-037 |
| C9 | Internal error insight drops correlation/route | DL-028 |
| C10 | Platform secret sync logs success on swallowed failure | DL-091 |
| C11 | Supervisors report missing on Docker errors | DL-105 |
| C12 | Dashboard NODE_ENV/standalone/typecheck contradictions | DL-059 |
| D1 | Dashboard silent catches/session/auth/health/locale | DL-111 |
| D2 | BFF/identity captured errors missing request context | DL-109, DL-028 |
| D3 | Identity emits no system-actor refusal log | DL-032, DL-033 |
| D4 | Setup forward/gate/claim logs missing | DL-084 |
| D5 | Supervisor/health background missing logs | DL-106 |
| D6 | Swallowed orchestrator/setup/fleet/runtime/node-agent errors | DL-107 |
| D7 | Healthcheck failure/readiness blind spots | DL-116 |
| D8 | Bootstrap raw console severity/format | DL-113 |
| Static | Relay/MCP/CLI static non-dev silent catches | DL-117 |
| Expected | Expected/benign/not-hit observations | DL-003, DL-025, DL-121 |

### Verification notes

- **Corpus count vs docs:** 121 stable finding IDs created; every corpus numbered
  item (Report 1 infra items 1–16 + builder/state, Report 2 per-service
  errors/warns/abnormals/wrong/missing + extra source timeouts/ingress duplicate,
  Report 3 A1–A13/B1–B13/C1–C12/D1–D8 + static/expected) is represented in the
  tables above. The roadmap matrix maps each of DL-001–DL-121 to exactly one
  primary work item (18 tasks).
- **Counts that vary between captures** (e.g., builder restart count 50 at the
  documented final check vs later live inspect 93 while the crash loop continued;
  prompt’s 14× RedisSupervisor vs live grep 16 total references / 14 managed
  lines; dev capture prefix vs extended refresh log) are stated with their
  capture context rather than hidden.
- **Snapshot limitations:** the snapshot is a point-in-time read-only capture;
  correlations across services without request IDs are inferred from matching
  counts/timestamps and are flagged as such. See [`README.md`](./README.md) for
  capture method, limits and reproduction commands.

