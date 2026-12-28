# Runbook — logging and log levels (R2.1)

## What changed

All server and browser logging goes through the shared `@n0safe-labs/logger` package. The logger uses pino when it can load, with a browser/import-safe structured console fallback when it cannot. The dependency builder, database pool metrics and Next apps now stay within a log budget instead of emitting raw per-package and periodic debug output.

## Shared logger

Import from `@n0safe-labs/logger`:

- `logger`: default instance.
- `createLogger(options)`: custom instance (`scope`, `base`, `level`, `redact`, `pretty`).
- `AppLogger`: app-tagged logger with `.scope(name)`, `.log`, and context-filter helpers.
- `.scope("Module")` prefixes nested scopes (`A:B`); `.child({ requestId })` binds fields onto every later record.
- `warn`, `error` and `fatal` accept `(Error)`, `(Error, data)`, `(message, Error)` and `(message, data)`; errors carry stack and cause.

Example usage:

```ts
import { AppLogger, createLogger, logger } from '@n0safe-labs/logger'

logger.info('server listening', { port: 3001 })

const buildLog = new AppLogger('dependency-builder').scope('TurboRunner').log
buildLog.info('build summary', { tasks: 42, failed: 0 })

const dbLog = createLogger({ scope: 'Database' }).child({ pool: 'main' })
dbLog.error(new Error('connection refused'))
```

Every emitted line normalises to the same shape: ISO UTC timestamp, uppercase level, scope, message and compact structured fields. Example:

```text
2026-12-18T03:04:05.000Z INFO [dependency-builder:TurboRunner] build summary {"tasks":42,"cached":38,"cacheMisses":4,"failed":0,"elapsedMs":1234}
```

Pino is used when available: JSON records in production, pretty output with ISO timestamps in development. The fallback has no static pino or Node imports, so browser and bundled imports stay safe. It still emits structured console records with the same normalised shape. If pino cannot be loaded or instantiated, the process prints one explicit fallback notice; additional loggers in that process do not repeat it.

## Levels and precedence

`LOG_LEVEL` accepts `trace`, `debug`, `info`, `warn`, `error`, `fatal` or `silent`, case-insensitively.

Precedence, highest first:

1. Explicit `level` passed to `createLogger` (or equivalent logger option).
2. `LOG_LEVEL` from the environment.
3. `NODE_ENV` default: `debug` in development, `info` otherwise.

The level gate is enforced in both the pino backend and the console fallback. Development compose passes `LOG_LEVEL=debug` to the API services and dependency-builder.

Nest bootstrap uses the same setting: its `ConsoleLogger` honours `LOG_LEVEL` for Nest levels and emits ISO timestamps. The dashboard logging facade also honours `LOG_LEVEL`.

## Redaction

`DEFAULT_REDACT_PATHS` covers `password`, `token`, `secret`, `apiKey`, `api_key`, `authorization`, `cookie`, `set-cookie`, their wildcard nested variants (for example `*.password`, `*.token`), and `req.headers.authorization` / `req.headers.cookie`. Callers can supply custom paths through the `redact` option.

Matched values are replaced with `[REDACTED]` in both pino and the fallback, including nested objects and array entries. Never put fixture secrets or live credentials in code, tests, examples or logs. Database DSNs and passwords are not logged.

## Dependency-builder output budget

Turbo's per-package/per-task lines are suppressed at `INFO`. They are emitted only at `DEBUG` or when a task fails:

- Failed task stderr is preserved, and `BuildFailedError` carries the Turbo task id plus a bounded tail of the failed output.
- Each build run emits one `INFO` summary with task and package counts, cache hits/misses, elapsed time and failures.
- Watch mode emits one summary per batch.
- The union planner emits the package list at `DEBUG` and its summary at `INFO`.

Target budget is under roughly 20% of the previous raw build output. A golden test enforces the summarised format and volume.

## Database pool metrics budget

`DatabasePoolMetrics` logs `WARN` only on transitions or anomalies. Waiting and saturated states are merged into one warning carrying the counters (`total`, `idle`, `waiting`, `max`, `connects`, `removes`). `at-max-idle` logs `DEBUG` once per transition. Healthy, stable pools stay silent: there is no periodic `DEBUG` summary, so idle services no longer repeat pool lines (DL-069). The service honours `LOG_LEVEL`.

## Next apps (dashboard, setup, doc)

Server instrumentation prefixes unprefixed framework, app, console, stdout and stderr lines with an ISO timestamp, level and app scope: `[dashboard]`, `[setup]` or `[doc]`. It skips lines that already carry a timestamp or pino/structured logger format. The doc static server (`apps/doc/serve.ts`) uses the local doc log-line helper (`install`/`logLine` from `apps/doc/src/lib/log-line-prefix.ts`), not `@n0safe-labs/logger` (doc has no logger dependency); its startup and error lines emit ISO timestamp + uppercase level + `[doc]`. Browser bundles stay logger-safe: they use the browser console fallback and never statically import pino or Node modules.

A server line without a timestamp is normally native `next dev` output forwarded before instrumentation's `register()` line-prefixer is active; check the earliest startup lines. The prefixer covers server-side console/stdout/stderr after registration; it does not rewrite arbitrary direct writes that bypass those streams.

## Validate and troubleshoot

- Set `LOG_LEVEL=debug` when you need verbose per-task build output, the union package list, or pool at-max-idle transitions. With `info`, expect one summary per build/watch batch and no per-task chatter.
- A fallback notice means pino could not be loaded or instantiated in that process. Formatting, level gating and redaction still apply through the console fallback; check pino availability/bundling only if pretty or JSON pino output is required.
- To redact another field, add its path to the `redact` option (or extend `DEFAULT_REDACT_PATHS` for repo-wide coverage) and add a test covering nested and array values. Keep the censor value `[REDACTED]`.
- Tests live beside their sources: `apps/api/shared/src/server/__tests__/logger.spec.ts` (logger core via workspace alias), `apps/api/shared/src/server/__tests__/bootstrap-logger.spec.ts`, `apps/api/shared/src/core/modules/database/global/database-pool-metrics/database-pool-metrics.service.spec.ts`, `tooling/dependency-builder/src/services/turbo-runner/turbo-runner.service.spec.ts`, `tooling/dependency-builder/src/services/union-planner/union-planner.service.spec.ts`, `apps/dashboard/src/lib/system/logger.spec.ts`, `apps/dashboard/src/lib/system/log-line-prefix.spec.ts`, and `apps/setup/src/lib/server/log-line-prefix.spec.ts`. The doc app has no Vitest runner, so `apps/doc/src/lib/log-line-prefix.ts` has no runnable Vitest spec.

## Known limits

- Pino JSON/pretty formatting requires pino to load; environments that cannot load it (browsers, some bundles) intentionally use the structured console fallback.
- Native `next dev` output emitted before instrumentation registers can keep the framework's own timing.
- Request/access logs and request IDs are reviewed below.

## Request access logs and request IDs (R2.2)

Every tier app and the BFF mounts the HTTP edge by default from `createApiServerApp` (and therefore `bootstrapApiServer`): `requestContextEdge()` runs first, then `accessLogEdge()`, then Better Auth's container edge and the app's own edge. The `/health` liveness route is registered after the edge and before Nest's router initialises, so liveness and readiness probes pass through the same edge.

- `requestContext` keeps a caller-supplied `x-request-id` (sanitised: short printable ASCII), derives one from `x-correlation-id` or a UUID when absent, stores method/path/IP/route in the internal error context, and echoes `x-request-id` and `x-correlation-id` on the response. ORPC error capture reads that context, so insight records carry `requestId`, `correlationId`, method, path and route (R0.4).
- `accessLog` writes one structured `http` record when the response closes (never calls `res.end()`): `method`, `path` (pathname only, query stripped), `status`, `durationMs`, `requestId`, `correlationId`, bounded `caller` IP and optional `route`. `5xx` logs at `error`, `4xx` at `warn`, everything else at `debug`. Health probes are logged at `debug` (not skipped); `/metrics*` and `/favicon.ico` are skipped. Request headers (cookie, authorization, tokens, user-agent/referer), raw URLs, query strings and bodies are never logged.
- Gate waits (`waitForGate`, wired through `createGateWaitLog` in app `main.ts`) log `gate wait started`, denial transitions at `info`/`warn`, throttled `gate wait still waiting`, one `gate wait deferring indefinitely` WARN for `not-yet`/`unconfigured`, `gate wait timed out` WARN and `gate released` INFO, with exponential backoff capped at 5 s (seams: `now`, `random`, `sleepImpl` for tests).
- `PhaseRunner` logs probe failures on transition at `warn`, retries at `debug` (rate-limited to 30 s), recovery and release at `info`, and one unhealthy-services summary per state change / 30 s window. `OrchestratorService` logs phase transitions.
- Dashboard route handlers, health, locale, auth/health gates, session fetch and the middleware stack log structured failures/decisions (`pathname`, `method`, `status`, `decision`, `correlationId`, `errorName`, bounded message) and never log cookies, headers, query strings or stacks. Health and auth log state transitions rather than repeating every request.
- Fleet status-check/DNS/mesh loops log loop start once, non-zero work summaries at `info`, failure transitions at `warn` (throttled), and stay quiet on no-op ticks. Identity report/audit-retention schedulers log loop start and per-tick summary counts/duration, with sanitised failure warnings. The BFF metric sampler aggregates per-tick read failures into one WARN and records the same errors on the ingest state; container stream timeout is logged instead of silently ignored. Node-config backfill logs every outcome (`applied`, `noop`, skipped reason, `agent-unavailable`, `write-failed`, thrown error) with field names only, never config values.
- Compose healthchecks print failure reason/status/body to stderr (API/setup-dev curl prints curl exit, HTTP status/reason and body; setup-prod Bun fetch prints HTTP status/body and catch reason; node-agent prints last host and wget output; Redis prints `redis-cli` rc/output; global-db prints `pg_isready` rc/output).

## Readiness and cached preflight (R2.2)

`PreflightService` still runs the dependency suite once at boot with the retry policy, and `bootstrapApiServer` exits 5 when that verdict is not ready. After a ready boot, `/health/ready` uses the cached verdict; once it is older than the recheck TTL (default 10 s) `isReady()` revalidates with `REPORT_ONLY` in a single-flight call shared by concurrent probes. A ready→degraded transition logs one WARN with the failing dependency detail (DSN credentials, passwords, tokens, secrets redacted) and recovery logs one INFO; repeated degraded probes stay quiet. Tests live in `apps/api/shared/src/server/preflight/__tests__/readiness-recheck.test.ts` and cover cache/TTL, degraded/recovery transitions, concurrent single-flight, redaction and unchanged boot policy.

## Request/background log tests (R2.2)

- Shared edge/ids: `apps/api/shared/src/core/middlewares/edge-functions.spec.ts`, `apps/api/shared/src/server/__tests__/boot-gating.integration.spec.ts`.
- Gate waits/probes: `packages/orchestrator/src/client/client.spec.ts`, `apps/api/tier/orchestrator/src/modules/orchestrator/phase-runner.spec.ts`.
- Dashboard catches: specs beside the route handlers, gates, session fetch and middleware stack.
- Fleet schedulers: `status-check-scheduler.spec.ts`, `ingress-dns-reconciler.spec.ts`, `mesh-health-monitor.spec.ts`; identity schedulers; BFF metric sampler; node-config-backfill bootstrap spec.
- Compose healthchecks: `bash scripts/__tests__/compose-healthchecks.test.sh`.

## Ingress, observability and scanner logs (R2.4)

### Traefik dev access logs

The dev Traefik service runs with `--accesslog=true`, `--accesslog.format=json`, `--accesslog.fields.headers.defaultmode=drop` and `--accesslog.fields.queryparameters.defaultmode=drop`. Access logs go to stdout (no `--accesslog.filepath` and no log volume); the runtime `TraefikAccessLogSource` reads them from the ingress container's Docker log stream. Header and query capture are dropped by default, so the dev access log captures no request/response headers and no query strings. Never log headers, query strings or credentials.

- Log rotation/retention is provided by the shared `x-logging` anchor (`json-file`, `max-size: 10m`, `max-file: 5`) on every dev/prod compose service (R3.2); containers must be recreated for Docker to apply it. See `docs/runbooks/dev-stack.md`.
- R1.6 verified duplicate Traefik dynamic config writers publish idempotently; no residual duplicate-writer issue is known.

### R3.1 — production access-log hardening, encoded paths, observable binds (DL-099, DL-102, DL-095)

**Header and query drop at the source (DL-102).** `packages/platform-supervisors/src/traefik/schemas.ts` now implements the hardened production schema shared by the swarm supervisor and setup's bootstrap ingress:

- `defaultmode=drop` stays, and the explicit keep list is reduced to safe headers only: `User-Agent`, `X-Request-Id`, `X-Forwarded-For`, `X-Real-Ip`, `Content-Type`, `Accept`, `Content-Length`.
- Credential headers `Authorization`, `Cookie` and `Set-Cookie` are removed from the capture list; `Referer` and `Location` are removed too because they can carry query strings/tokens.
- `--accesslog.fields.queryparameters.defaultmode=drop` drops every query parameter at the ingress. The dev compose ingress carries the same flags (`--accesslog=true`, `--accesslog.format=json`, both `defaultmode=drop` flags); log rotation/volume remains R3.2.
- Runtime request capture (owned separately) is defense-in-depth, not a reason to log credentials or query strings at the ingress.

Operator action required: credentials already emitted in any pre-hardening production access logs must be audited and rotated by the operator (confirm scope first: Authorization/Bearer tokens, Cookie sessions, Set-Cookie values, tokens in Referer/Location/query strings). Do not assume old log lines are safe; nothing in this change rotates credentials for you.

**Encoded-path reject-all policy (DL-099).** Every declared ingress entrypoint (`local`, `private`, `public`, and `public-tls` when ACME/public TLS is configured in the swarm supervisor; `web` in setup's bootstrap ingress; `web`, `private`, `public` in the dev compose ingress) passes all seven flags as `false`: `allowencodedslash`, `allowencodedbackslash`, `allowencodednullcharacter`, `allowencodedsemicolon`, `allowencodedpercent`, `allowencodedquestionmark`, `allowencodedhash`. There are no per-entrypoint exceptions — split-view routing depends on all seven staying off. Consequences:

- Encoded separators/control characters are rejected at the entrypoint with HTTP 400: `%2f`, `%5c`, `%00`, `%3b`, `%25`, `%3f`, `%23`.
- Double-encoded forms such as `%252f` and `%252e` are not decoded into path separators/dots and are rejected or handled as literal segments (never allowed to become `/` or `..`).
- `%2e` (dot) is not one of the seven flags; Traefik may normalize/sanitize it only within the safe path rules (no traversal, no route confusion). Do not treat `%2e` as an encoded-separator bypass.
- The helper is `traefikEncodedCharacterArgs(entrypointNames)` in `packages/platform-supervisors/src/traefik/schemas.ts`; golden assertions live in `schemas.spec.ts` and the compose guard is `scripts/__tests__/compose-traefik-observability-security.test.sh`.

### Tempo / OTel expected noise

Tempo stays at `log_level: error`. Expected benign Tempo 2.6.1 lines suppressed at this level (or emitted during shutdown) are:

- ~20x `gRPC queue is stopped` during graceful shutdown.
- `metrics-generator is not configured` — the metrics generator is intentionally disabled.
- `Worker address is empty in single binary mode... automatic worker configuration`.

Keep `log_level: error` so real errors still surface; do not enable metrics-generator/storage or add volumes just to silence expected noise. The collector keeps `memory_limiter` at 256MiB and both services keep their `otel-collector`/`tempo` aliases on `deployer_platform` and `app_network_dev`.

### OTel collector / Tempo bind exposure (DL-095)

Both `otel-collector` and `tempo` listen on `0.0.0.0` **inside the container**. This is deliberate and accepted: tier apps dial `http://otel-collector:4318` and `http://tempo:3200` across two Docker bridge networks (`deployer_platform` + `app_network_dev`), and binding container-loopback would break cross-network reachability. The ports are container-internal only and compose publishes them on host loopback only (`127.0.0.1:4318`, `127.0.0.1:4317`, `127.0.0.1:3200`); nothing is exposed beyond loopback on the host. This is dev-only single-host isolation. Production deployments must isolate/firewall the tier networks so only platform containers can reach the collector and Tempo ports. Comments in `infra/docker/compose/common/observability/docker-compose.config.yml`, `otel-collector.yaml` and `tempo.yaml` carry the same warning; the static guard is `scripts/__tests__/compose-traefik-observability-security.test.sh`.

### Scanner idle monitor

The scanner entrypoint now starts the idle-monitor loop with inherited stdout/stderr, so `docker logs` shows its startup line, heartbeats and self-stop message instead of a hidden `/var/log/scanner/idle-cron.log`. If `idle-monitor` exits nonzero, the entrypoint logs a visible stderr line and continues the loop. PID 1 traps SIGTERM/SIGINT, stops the background loop and exits 0.

When idle time reaches `SCANNER_IDLE_TIMEOUT_SECONDS`, `idle-monitor` logs a sanitised stdout line before killing PID 1 (or the configured test target):

```text
[idle-monitor] self-stop reason=idle-timeout idle_seconds=<seconds> timeout_seconds=<timeout> idle_minutes=<minutes> target_pid=<pid>
```

Errors go to stderr. Paths/PID can be overridden for tests via `SCANNER_ACTIVITY_FILE` and `SCANNER_STOP_PID`; container defaults remain `/var/run/scanner/last-activity` and `1`. Shell test: `bash infra/docker/scanner-runner/scripts/idle-monitor.test.sh`.

### Supervisors / swallowed catches (R2.4)

Platform supervisors now classify Docker failures before reporting health: only a typed `DockerNotFound` / tagged 404 means a service or task is missing. Any other engine error is logged at WARN once per changed cause with a bounded, sanitized fragment (URL userinfo and password/token/secret/authorization assignments stripped) and reported as a probe failure, never “missing” or “0 running tasks”. Checks live in `packages/platform-supervisors/src/errors.ts` and its spec.

- `swarm-service-ops.ts` propagates non-not-found task-listing errors instead of returning `0/0`.
- `global-db` distinguishes missing managed service/volume/replicas from engine failures; external database probes record a sanitized failure cause and log UP/DOWN/changed-cause transitions without leaking it into the payload. Repeated identical failures stay quiet.
- `local-db` accepts optional `{ log?, warn? }` deps and falls back to `Effect.logWarning`; ping and measurement failures are sanitized and deduped, clearing on success.
- `managed-web` logs engine probe failures with detail `managed web service probe failed: <cause>`, propagates non-not-found convergence errors for retry, and logs route-warning/recovery transitions deduped.
- `node-agent` and `traefik` task probes propagate non-not-found lookup errors and report `mesh agent task probe failed: <cause>` / `ingress task probe failed: <cause>`; legacy-forwarder, overlay and bootstrap checks no longer swallow non-not-found errors. `redis`, database instances and edge connectors received the same missing-vs-engine classification.
- `packages/supervision` logs degraded/pending/recovered state transitions during drift and reconcile sweeps, logs health-sweep summaries only when health changes, and dedupes repeated `everyInterval` failures. Steady no-op sweeps and health sweeps stay quiet.
- Swallowed background catches fixed: `OrchestratorService` state load/persist WARN with sanitized cause and dedupe (cleared on success); runtime mesh roster lookup WARN; fleet status-check lease acquisition WARN with sanitized deduped cause (a follower's normal `false` stays quiet, and success clears the failure state). The `statusCheckSweep` retry keeps running; scheduler start/failure/recovery logging from R2.2 is unchanged.
- Node-agent wireguard tick and door converger already log deduped state/failure transitions from R2.3; R2.4 additionally logs a failed cleanup after a failed door start instead of ignoring it.
- Out of scope pending: `setup-gate.service.ts` `triggerBackfill()` still catches with `.catch(() => undefined)` (R2.5 owns that file). The scanner Dockerfile still creates the unused hidden `/var/log/scanner/idle-cron.log` path; runtime no longer writes it.
- Production header-drop schema hardening in `packages/platform-supervisors/src/traefik/schemas.ts` was completed in R3.1 (see the R3.1 section above): credential/URL headers removed, query parameters dropped, encoded paths rejected.

Tests added beside sources: `errors.spec.ts`, `swarm-service-ops.spec.ts`, `global-db-supervisor.spec.ts`, `local-db-supervisor.spec.ts`, `managed-web-supervisor.spec.ts`, `node-agent-supervisor.spec.ts`, `traefik-supervisor.spec.ts`, `packages/supervision/src/orchestration/orchestrator.spec.ts`, `orchestrator.service.spec.ts`, `join-runtime-mesh.spec.ts`, `status-check-scheduler.spec.ts`, and `traefik-access-log.source.spec.ts`.
