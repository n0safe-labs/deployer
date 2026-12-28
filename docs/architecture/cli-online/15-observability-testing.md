# 15 — Observability, Failure Injection, and Test Strategy

|                     |                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Agent**           | 15 of 15                                                                                                                                                                                         |
| **Scope**           | Logs/events, metrics, tracing, failure injection, test pyramid, harnesses, CI, acceptance criteria, dual deployment modes, stack alignment                                                       |
| **Status**          | `draft`                                                                                                                                                                                          |
| **Date**            | 2026-12-03                                                                                                                                                                                       |
| **Depends on**      | [00-shared-brief](./00-shared-brief.md), [03-configurator-protocol](../03-configurator-protocol.md), [15-configurator](../15-configurator.md)                                                    |
| **Does not decide** | Protocol shape (06), relay internals (07), tunnel client (08), local session API (09), decision engine (10), release manifest (11), env contract (12), secret sealing (13), migration order (14) |

This report is written for approval of the telemetry and test architecture. It does not
change code. Where another report owns a decision, this report states what the test must
prove and what telemetry the decision must expose.

---

## 1. Executive summary

- **Three observability planes, never mixed.** The browser sees _product events_ only
  (revisioned oRPC event-iterator events). Operators and support see _operational
  telemetry_ (structured JSON logs, Prometheus metrics, OpenTelemetry traces). Auditors see
  _audit records_ (session/command/apply/upgrade facts). Raw Docker output, stack traces,
  payload bodies, and secrets never cross into the product plane.
- **One correlation tuple across every hop.** `trace_id` (W3C), `session_id`,
  `cli_instance_id`, `browser_session_id`, `operation_id`, `revision`, `command_id`,
  `event_id`/`sequence`, `node_id`, and the three versions (`build`, `ui`, `protocol`) are
  carried in headers/event metadata and logged at every component. The UI and CLI print a
  non-secret `support_code` derived from the trace id.
- **Do not collapse lifecycle vocabularies.** Relay session state, orchestrator setup
  phase, and UI editing phase are three different axes. Logs and metrics use distinct
  field names (`relay_state`, `setup_phase`, `ui_phase`); a single `state` label is
  forbidden.
- **Metrics are fixed-cardinality `deployer_*` series.** Labels come only from closed sets
  (`mode`, `phase`, `step`, `outcome`, `reason`, `type`, `side`, `direction`, `region`,
  release minor). Session ids, operation ids, node ids, URLs and error messages are never
  labels; they live in logs/traces/exemplars. The node agent's `/metrics` controller is the
  precedent.
- **Tracing is W3C end to end.** Browser → relay → CLI → orchestrator. Setup sessions are
  sampled at 100%; routine client-mode commands at 10%, errors always retained. A long
  apply is linked to, not parented by, the command that started it.
- **Tests use the real stack, not a custom protocol.** Every fake server is an oRPC router
  served by an `RPCHandler` with an `RPCLink` client (WebSocket) or by an event-iterator
  contract (SSE). The WebSocket tests copy the model in
  `packages/mesh/server/src/mesh-websocket.spec.ts`: credential at upgrade, calls and
  streams over one connection, ping timeout, frame cap, drain. Reconnect/replay tests
  assert through the real `AsyncIterable`, not a mock frame switch.
- **The failure matrix is an executable contract.** Eleven required faults (relay down, WS
  drop mid-apply, CLI kill, browser refresh, orchestrator restart, ingress swap, DB
  failure, version mismatch, duplicate frames, slow consumer, expired session) plus the
  registry/dual-mode faults each have an injection method, an expected operator-visible
  result, and an assertion that no side effect happened twice.
- **Dual mode is tested as two products, one code path.** Existing Compose stacks are
  proven unchanged by static/contract/smoke tests. `production` is tested against a fake
  registry/relay/UI and then staging. `local` builds the _production_ Dockerfiles, runs
  the real Compose setup service, and proves no hosted dependency is contacted.
- **CI separates host-only from Docker/Compose.** Protocol, command handlers, telemetry
  redaction, fake-transport integration and Compose static validation run on every PR
  without a Docker daemon. Dev-stack smoke, prod-image first-run, join, restart, upgrade,
  reconnect and sealing run nightly/on-demand. Hosted relay/registry e2e runs against
  staging, gated.
- **Biggest current gaps:** `@deployer/configurator-protocol` is unused and has no
  `commandId`; there is no relay or tunnel code; there is no structured log schema,
  correlation propagation, setup metrics, tracing, support bundle, fake registry/relay,
  transport-level test, or dual-mode test. The setup claim currently travels in a query
  string and the shared access log records `originalUrl`, both of which conflict with the
  target secret rules.

**Recommendation:** approve the telemetry contract and the host-only test tier first
(Phases 0–1 of §11), because they are prerequisites for proving every other report's
design. Do not accept a hosted relay or registry implementation without the failure matrix
and the secret-leak canary in this report.

---

## 2. Current state

### 2.1 What works

**Protocol schemas and pure tests**

- `packages/configurator-protocol/src/commands.ts:8-37` defines five commands
  (`configuration.update`, `configuration.validate`, `implementation.start`,
  `implementation.cancel`, `session.ping`) and a discriminated union.
- `packages/configurator-protocol/src/events.ts:6-14` gives every event an `eventId` and
  monotonic `sequence` explicitly for reconnect/replay. `events.ts:94-106` covers the
  event union, including `implementation.log` levels.
- `packages/configurator-protocol/src/version.ts:1-17` has `PROTOCOL_VERSION` and a major
  negotiation. `src/channel.ts:4-9` defines the transport-neutral `Channel`; `:17-60`
  provides an in-process loopback channel for tests.
- `packages/configurator-protocol/src/protocol.spec.ts:34-82` covers command/event
  round-trips, unknown-type rejection, loopback delivery, and negotiation.

**Setup UI pure logic**

- `apps/setup/src/lib/setup/machine.ts` + `machine.spec.ts` cover the wizard reducer,
  step guards, paths and draft projection.
- `apps/setup/src/lib/setup/sse.ts:26-81` is a streaming SSE parser; `:107-136` maps
  frames to messages and ignores unknown types; `:145-147` builds a replay-dedupe key.
  `sse.spec.ts` covers split frames, CRLF, comments and unknown types.
- `apps/setup/src/lib/setup/tasks.ts:34-39` knows which steps setup owns,
  `:69-86` fixes render order, `:119-199` merges snapshots from two producers, and
  `:220-226` decides when a stream is genuinely finished.
- `apps/setup/src/lib/setup/draft.ts:43-81` strips the admin password, DB password, join
  token and claim from the reload draft; `draft.spec.ts` pins it.
- `apps/setup/src/lib/setup/use-setup-stream.ts:30-38` defines bounded retry and a
  10-second inactivity watchdog; `:198-229` retries with backoff and accumulates events.
- `apps/setup/src/lib/setup/verification.ts:90-131` judges the API and dashboard through
  the ingress _and_ the operator's browser, distinguishing "not yet" from "broken".
- `apps/setup/src/lib/server/claim.ts:46-51` lists the mutating paths that need the claim;
  `:152-220` is the constant-time, single-use, expiring claim decision.
- `apps/setup/src/lib/server/forward.ts:24-55` filters hop-by-hop headers; `:73-92`
  converts the claim cookie to the header the orchestrator reads; `:94-109` preserves
  every `Set-Cookie` and marks SSE unbufferable; `:115-150` turns an unreachable upstream
  into a 503.
- `apps/setup/src/lib/server/boot.ts:21-58` exits 0 when the gate says
  `already-configured` and logs the single-use claim URL once.
- `apps/setup/src/proxy.ts:24-76` enforces the claim before any route handler runs.

**CLI tests**

- `apps/cli/src/__tests__/device-flow.spec.ts:20-94` drives pending → success and denied
  grants through an injected `fetchImpl` and `sleep`.
- `apps/cli/src/__tests__/credentials.spec.ts:9-35` proves the credentials file is
  `0600` and round-trips.
- `apps/cli/src/__tests__/mesh.spec.ts:24-88` proves an admission is previewed before a
  token is spent and that the profile is written `0600` without the token.
- `apps/cli/src/main.ts:167-172` maps an uncaught command failure to exit code 1.

**Orchestrator setup tests**

- `apps/api/tier/orchestrator/src/modules/setup-health/setup-phase.service.spec.ts`
  covers the sticky failure state and the gate opening at `launching` and staying open.
- `apps/api/tier/orchestrator/src/modules/setup-progress/services/orchestration-stream.service.spec.ts`
  covers reconnect re-sync: step definitions announced once, current snapshot not a
  reset, logs carried, only events after the checkpoint delivered.
- `apps/api/tier/orchestrator/src/modules/setup-handover/join-flow.integration.spec.ts`
  is the model integration test: real gate/phase/cluster/handover services, faked world
  leaves, one timeline, assertions about order and absence across a configuration matrix
  (`:222-356`, `:482-603`, `:605-645`).
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.timeline.spec.ts`
  covers the step timeline.
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.redact.spec.ts:1-65`
  covers verbatim secrets, longer-secret-first ordering, URL userinfo, decoded and raw
  passwords, and non-URL fallback.
- `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.spec.ts`
  covers the configured-vs-fresh boot decision and idempotence.

**Health, preflight, and metrics precedents**

- `apps/api/shared/src/server/health/health-registry.service.ts:92-95` defines a 15s
  drift cadence and a 5s per-indicator timeout; `:100-180` streams snapshots and only
  transitions. `apps/api/shared/src/server/health/health-transition-subscriber.ts:20-106`
  logs a transition and offers it to the event bus even when nobody is watching.
- `apps/api/shared/src/server/service-health.ts:66-146` separates liveness from cached
  readiness and reports `draining` as its own answer.
- `apps/api/shared/src/server/preflight/preflight.service.ts:152-184` runs the dependency
  suite once, logs the report, and never fails the process from `run()`.
- `apps/api/tier/node-agent/src/observability/node-metrics.service.ts:24-31` states the
  fixed-cardinality rule; `:58-112` renders Prometheus text; `metrics.controller.ts:13-33`
  serves it with a 200 even on render failure. This is the model for relay/orchestrator
  metrics.
- `apps/api/shared/src/core/middlewares/internal-error/request-context.edge.ts:18-38`
  already gives every HTTP request an `x-request-id` (caller-supplied or generated) and
  echoes it.
- `apps/api/shared/src/core/middlewares/access-log.edge.ts:9-52` has one access line per
  finished request.

**E2E and CI precedents**

- `apps/api/shared/src/e2e-harness/**` boots a real app root module against Testcontainers
  Postgres; `apps/api/docs/e2e-testing.md:24-31` defines the `*.e2e-spec.ts` suffix and
  `:83-122` documents the opt-in `VITEST_E2E=1` behavior, shared Postgres and cleanup.
- `tooling/config-vitest/src/service.ts` creates `<app>-unit` and opt-in `<app>-e2e`
  projects; the CLI and setup app currently use plain Node configs.
- `scripts/e2e/prod-handover.sh:1-38` is the real prod-profile handover E2E;
  `:221-307` proves the wizard, completion, 409 on re-trigger, one admin after restart,
  and tier roll-up readiness.
- `scripts/__tests__/compose-start-order.test.sh:1-57` is a no-daemon textual test of
  Compose ordering.
- `.github/workflows/ci.yml:24-46` runs host checks; `:58-101` validates Compose config
  and shell scripts; `:139-152` gates the opt-in prod handover E2E.

### 2.2 What is missing

| Area              | Missing today                                                                                           | Consequence                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Relay/tunnel      | No relay app, no tunnel client, no session store                                                        | Nothing in the target topology can be exercised end to end            |
| Protocol behavior | No `commandId`; no operation state/resume; no `revision` history model; package unused by CLI/setup     | Reconnect/dedupe semantics are documented but untested                |
| Correlation       | No cross-process trace/session/operation ids; only HTTP `x-request-id`                                  | A browser error cannot be tied to a CLI apply or orchestrator phase   |
| Logs              | Nest `Logger`/`console` strings; no JSON schema; no redaction at sink                                   | Secrets and payloads can leak through ad-hoc formatting               |
| Metrics           | No setup/relay/CLI metrics; no `/metrics` on orchestrator or setup                                      | No SLOs, no funnel, no failure-rate visibility                        |
| Tracing           | No OpenTelemetry anywhere                                                                               | Browser → relay → CLI → orchestrator cannot be followed               |
| Support           | No support bundle, no support code, no session lookup view                                              | Support must ask the operator for raw logs, risking secrets           |
| Tests: transport  | CLI tests stub `fetch`; no real oRPC `RPCLink`/`RPCHandler`; no WS drop/replay tests                    | Target transport can break without a test                             |
| Tests: e2e        | Only prod handover; no CLI first-run, join, restart, upgrade, reconnect, sealing                        | Acceptance claims are unproven                                        |
| Dual mode         | No `DEPLOYER_ENV`/image resolver; no release manifest; no registry fake; no local prod-image build test | Compose could regress or production could silently fall back to local |
| Setup UI          | Pure reducer tests only; no component/DOM or browser tests                                              | Refresh/reconnect/visual behavior is manual                           |

### 2.3 Conflicts with the target docs and hard requirements

1. **`commandId` is required by doc 03 §3.5 but absent from the protocol.**
   `docs/architecture/03-configurator-protocol.md:116-146` says every command carries
   `commandId` and §3.7 (`:173-184`) says commands are at-most-once with dedupe on
   reconnect. `packages/configurator-protocol/src/commands.ts:8-37` has no `commandId`.
   Test consequence: dedupe cannot be tested until the field is added.
2. **Three lifecycle vocabularies are conflated.**
   `docs/architecture/03-configurator-protocol.md:202-216` uses
   `CREATED → WAITING_FOR_CLI → CLI_CONNECTED → …`; `docs/architecture/15-configurator.md:52-71`
   uses `created → cli-connected → browser-paired → active → implementing → complete`;
   `packages/configurator-protocol/src/events.ts:81-92` uses
   `idle|editing|validating|implementing|completed|failed`; the orchestrator has its own
   `SetupPhase` (`apps/api/tier/orchestrator/src/modules/setup-health/setup-phase.types.ts:18-39`).
   These must be separate fields, not one enum. Logging a single `state` label would make
   dashboards lie.
3. **The setup claim is in a query string, not the fragment.**
   `apps/setup/src/lib/server/boot.ts:51-56` prints `/?claim=…`, and
   `apps/setup/src/proxy.ts:24-76` exchanges it. `docs/architecture/15-configurator.md:73-81`
   requires the browser secret in the URL fragment, stripped before the first request.
   A query parameter leaks via `Referer`, proxy logs and browser history.
4. **The shared access log records the full URL.**
   `apps/api/shared/src/core/middlewares/access-log.edge.ts:45` logs `originalUrl`, which
   would include `?claim=` or `#pair` if such a request reached a tier service. Any hosted
   relay/orchestrator access log must log path only, plus a redacted query summary.
5. **Two stream models with different correctness properties.**
   `SetupStreamEvent` (`packages/contracts/entities/src/entities/setup/index.ts:323-342`)
   is a step timeline with `seq`/`ts`; `ConfiguratorEvent`
   (`packages/configurator-protocol/src/events.ts:94-106`) is revisioned with
   `operationId`/`revision`/`eventId`/`sequence`. The CLI adapter must translate, and
   tests must prove that a failure for revision 2 is not rendered as the state of
   revision 3 (`docs/architecture/03-configurator-protocol.md:158-171`). Current setup
   tests only exercise the step timeline.
6. **`completed.result.databaseUrl` is schema-legal and redaction is producer-local.**
   `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.service.ts`
   calls `redactDatabaseUrl`, but
   `packages/contracts/entities/src/entities/setup/index.ts:328-336` allows any string and
   another producer could emit an unredacted URL. Redaction must be enforced at the
   telemetry sink and tested at the contract boundary, not trusted per producer.
7. **`apps/setup` is a Next server/proxy, not the target static artifact.**
   `apps/setup/src/app/setup/[[...path]]/route.ts:22-45` and `src/proxy.ts:24-76` are
   server runtime. Report 05 may replace this with a static SPA. Tests should target the
   contract and browser behavior, not Next route internals, so the harness survives the
   replacement.
8. **Current CLI tests use stubbed `fetch`, not the target oRPC stack.**
   `apps/cli/src/__tests__/device-flow.spec.ts:20-94` and `mesh.spec.ts:9-18` stub
   `globalThis.fetch`. The hard requirement (00-shared-brief §"Stack reuse and transport")
   says clients are typed oRPC clients over `RPCLink`/`OpenAPILink`. New tests must use
   the real adapters; the existing stubs may remain only for the REST device-flow
   endpoint, which is not an oRPC contract.
9. **`PROTOCOL_VERSION = 1` while the docs use examples 4 and 5.**
   `packages/configurator-protocol/src/version.ts:1` is the authority. Tests must import
   the constant, never hardcode a doc example. The three versions must stay distinct in
   logs and status.
10. **Existing E2E names and opt-ins do not cover a CLI app.**
    `apps/api/docs/e2e-testing.md:24-31` uses `*.e2e-spec.ts` with `VITEST_E2E=1` and a
    Testcontainers Postgres global setup. A CLI integration test that needs no Postgres
    must not inherit that harness; it needs a separate project (or a separate suffix) so
    `bun run test` stays host-only.
11. **There is no component/browser test for `apps/setup`.**
    `apps/setup/AGENTS.md` says components are verified manually in the browser at 1440
    and 375, light and dark. That is not sufficient for refresh/reconnect/sealing
    acceptance; a Playwright suite is needed for the target UI.

---

## 3. Proposed design

### 3.1 Three planes and one correlation model

```text
browser ── oRPC/WS ──► relay ── oRPC/WS ──► CLI ── oRPC/HTTP ──► orchestrator
   │                     │                   │                      │
   │ product events      │ frame metadata    │ local logs/traces    │ phase/apply/health
   │ (revisioned)        │ + session audit   │ + support bundle     │ + provisioning
   ▼                     ▼                   ▼                      ▼
 product plane        operational plane   operational plane      operational plane
                      + audit             + audit                + audit
```

| Plane       | Produced by                                 | Consumed by                   | Transport                            | Retention                        | Secret rule                              |
| ----------- | ------------------------------------------- | ----------------------------- | ------------------------------------ | -------------------------------- | ---------------------------------------- |
| Product     | CLI (via orchestrator), relay session state | Browser                       | oRPC event iterator (SSE/WS)         | Session + 24h snapshot           | No secrets, no raw logs, no stack traces |
| Operational | Relay, CLI, setup, orchestrator             | Logs/metrics/traces backends  | stdout JSON, OTLP, Prometheus scrape | Logs 14d, traces 7d, metrics 30d | Redacted at source **and** sink          |
| Audit       | Relay, CLI, orchestrator                    | Support, operator, compliance | Append-only store / local file       | 90d (configurable)               | IDs and outcomes only, never values      |

**Why three planes:** the browser's product events are a UX contract and must stay
revision-correct and small. Operational telemetry is high-volume and must never be
rendered by the UI. Audit is low-volume, durable, and must survive a log rotation. Mixing
them is how a stack trace ends up in a progress panel or a secret ends up in a metric
label.

### 3.2 Event and log model

#### 3.2.1 What the UI sees vs what is logged

| Concern                     | Browser sees (product event)                             | Structured log                                                         | Metric                                                                       | Trace                             |
| --------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------- |
| Connection / session state  | `session.state` with a high-level phase                  | `session.*` lifecycle events with `relay_state`                        | `deployer_relay_active_sessions{state}`                                      | `relay.session.*`                 |
| Setup phase                 | `implementation.progress` step + percent + message       | `setup.phase_changed{from,to}` (one line per edge, not per tick)       | `deployer_setup_phase{phase}`                                                | `orchestrator.setup.phase` span   |
| Curated progress log        | `implementation.log` lines from an allowlisted sanitizer | Same line + `source`, `step`, `level`; raw Docker output only at debug | `deployer_setup_stream_events_total{type}`                                   | Event on the apply span           |
| Validation                  | `configuration.validation` issues (path + message)       | Count, issue codes, field paths; never values                          | `deployer_cli_session_commands_total{type="configuration.validate",outcome}` | `cli.command.validate`            |
| Apply failure               | `implementation.failed{code,message,supportCode}`        | Full cause + stack (debug) + `error.code`; redacted                    | `deployer_cli_apply_failures_total{step,reason}`                             | Error status + exception event    |
| Raw Docker/container output | **Never** (only if an allowlisted line is promoted)      | Full, redacted, `deployer logs` on demand                              | —                                                                            | —                                 |
| Configuration values        | The form / accepted snapshot                             | `patchKeys`, `revision`, `sealedFieldCount`; never values              | —                                                                            | `configuration.update` attributes |
| Secrets                     | Ciphertext only (sealed fields); plaintext never         | Never; fingerprint at most                                             | Never                                                                        | Never                             |
| Deployment ids              | The deployment's own id                                  | `deployment_id`                                                        | Not a label                                                                  | Attribute                         |
| Support code                | Shown on error and in "copy diagnostics"                 | Logged with every error                                                | —                                                                            | Derived from trace id             |

**Rule:** `implementation.log` is a _curated_ product event, not a pipe to Docker. The
orchestrator's existing step log (`apps/api/tier/orchestrator/src/modules/setup-progress/services/orchestration-stream.service.ts:291-317`)
is already bounded to 500 lines; the CLI adapter must additionally redact and truncate
each line before it becomes a `ConfiguratorEvent`.

#### 3.2.2 Correlation identifiers

| Id                      | Generated by                  | Lifetime               | In logs | Secret?                         | Purpose                                               |
| ----------------------- | ----------------------------- | ---------------------- | ------- | ------------------------------- | ----------------------------------------------------- |
| `trace_id`              | root span (browser or CLI)    | one operation tree     | yes     | no                              | W3C trace correlation                                 |
| `support_code`          | any component from `trace_id` | same as trace          | yes     | no                              | Human-quotable support lookup                         |
| `session_id`            | relay                         | session                | yes     | **no** (not a credential alone) | Join browser, CLI and relay records                   |
| `cli_instance_id`       | CLI on first run              | installation           | yes     | no                              | Correlate CLI restarts on one node                    |
| `browser_session_id`    | browser tab                   | tab lifetime           | yes     | no                              | Distinguish two tabs; never auth                      |
| `command_id`            | browser                       | one command            | yes     | no                              | At-most-once dedupe                                   |
| `operation_id`          | CLI/orchestrator              | one apply              | yes     | no                              | Resume/replay one implementation                      |
| `revision`              | browser                       | configuration revision | yes     | no                              | Staleness correctness                                 |
| `event_id` / `sequence` | CLI                           | one event stream       | yes     | no                              | Replay dedupe                                         |
| `request_id`            | HTTP edge                     | one request            | yes     | no                              | Existing `x-request-id`                               |
| `node_id`               | orchestrator                  | node                   | yes     | no                              | Fleet correlation                                     |
| `build_version`         | release                       | install                | yes     | no                              | Deployment/build version                              |
| `ui_version`            | release                       | session                | yes     | no                              | UI artifact version                                   |
| `protocol_version`      | protocol package              | session                | yes     | no                              | Wire compatibility                                    |
| `deployment_id`         | platform                      | deployment             | yes     | no                              | Client-mode deployments (distinct from build version) |

`support_code` format: `DEP-XXXX-XXXX`, derived as the first 5 bytes of
`SHA-256(trace_id)` encoded base32 (8 characters), upper-cased. It is stable, non-secret,
and maps back to the trace in the support tool. It must not encode `session_id` (that
would leak a session identifier into screenshots).

Never use any of these as a Prometheus label. The label allowlist is in §6.4.

#### 3.2.3 Structured log record

```ts
// packages/contracts/entities/src/entities/telemetry/log.schema.ts
export const deployerLogSchema = z.object({
    ts: z.string().datetime(),
    level: z.enum(['debug', 'info', 'warn', 'error']),
    service: z.enum(['cli', 'relay', 'setup', 'orchestrator', 'ui']),
    version: z.string(),
    event: deployerLogEventSchema, // closed taxonomy, not a free string
    msg: z.string().max(2_000), // static template; values go in fields
    traceId: z.string().optional(),
    spanId: z.string().optional(),
    supportCode: z.string().optional(),
    sessionId: z.string().optional(),
    cliInstanceId: z.string().optional(),
    browserSessionId: z.string().optional(),
    operationId: z.string().optional(),
    revision: z.number().int().nonnegative().optional(),
    commandId: z.string().optional(),
    eventId: z.string().optional(),
    sequence: z.number().int().nonnegative().optional(),
    nodeId: z.string().optional(),
    deploymentId: z.string().optional(),
    buildVersion: z.string().optional(),
    uiVersion: z.string().optional(),
    protocolVersion: z.number().int().optional(),
    mode: z.enum(['production', 'local']).optional(),
    phase: z.string().optional(), // the component's own phase, named
    step: z.string().optional(),
    outcome: z
        .enum(['ok', 'failed', 'cancelled', 'timeout', 'rejected'])
        .optional(),
    durationMs: z.number().nonnegative().optional(),
    error: z
        .object({
            code: z.string(),
            message: z.string(),
            retryable: z.boolean(),
        })
        .optional(),
    redacted: z.array(z.string()).optional(),
})
```

`msg` must be a template. Untrusted values are JSON-encoded in fields, not interpolated
into `msg`; that prevents log injection and makes the redactor's job tractable.

**Levels**

| Level   | When                                                   | Examples                                                                          |
| ------- | ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `error` | an operator action is required, or the run is terminal | setup failed, migration failed, artifact digest mismatch, secret unseal failed    |
| `warn`  | degraded but auto-recovering                           | relay unreachable (retrying), WS drop, API not ready yet, backpressure            |
| `info`  | lifecycle edges                                        | session created/paired, phase changed, apply started/completed, upgrade completed |
| `debug` | frame-level diagnostics, opt-in                        | every command/event, snapshot sizes, retry attempts                               |

**Log destinations:** stdout JSON (Docker/journald), optional rotating file
`~/.local/state/deployer/cli.log` (`0600`, 10 MiB × 3), and no other sink. The relay and
orchestrator log to stdout only; the platform's log collector owns retention.

#### 3.2.4 Redaction rules

1. **Field-name deny list, before serialization:** `password`, `passwd`, `secret`,
   `token`, `authorization`, `cookie`, `set-cookie`, `privateKey`, `private_key`,
   `apiKey`, `api_key`, `claim`, `pair`, `pairingSecret`, `tunnelCredential`,
   `credentials`, `DATABASE_URL`, `AUTH_SECRET`, `INSTALL_ADMIN_PASSWORD`,
   `INSTALL_DATABASE_URL`, `SETUP_CLAIM_TOKEN`, `DEPLOYER_REGISTRY_PASSWORD`,
   `OTEL_EXPORTER_OTLP_HEADERS`. A record containing one is either dropped or replaced
   with `"[redacted]"` and `redacted: ["field"]` is added.
2. **Known-value pass:** for each apply, build the secret list with the existing
   `secretsOf` logic (`install-job/install-job.redact.ts:32-51`): admin password, database password
   raw and percent-decoded. Run `redactSecrets` (`:16-25`) over every free-text field,
   longest first. This is the pattern the orchestrator already tests.
3. **URLs:** strip userinfo and query strings from every logged URL. Log
   `scheme://host/path` only. A query parameter that is itself a credential must never be
   logged, even as a key with an empty value.
4. **Credential fingerprints:** when support needs to distinguish "same token" from
   "different token", log `HMAC-SHA256(nodePlatformSecret, value)` truncated to 8 hex
   characters, labeled `credential_fingerprint`. Never a plain hash of a low-entropy
   password.
5. **Sealed payloads:** log `ciphertextBytes`, `keyId`, `algorithm` and `fieldPath`; never
   the base64 body, the ephemeral public key's private half, or the plaintext.
6. **Curated `implementation.log`:** strip ANSI, cap each line at 2 KiB, cap the event at
   500 lines, redact known secrets and URL userinfo, and only promote lines from
   allowlisted step sources. Raw output stays in the platform logs and `deployer logs`.
7. **Errors:** the product sees `{code, message, supportCode}`. The internal cause and
   stack are logged at `error` with `error.code`; the stack is only included when
   `DEPLOYER_LOG_STACKS=1` (non-production default off).
8. **Configuration snapshots:** log an allowlist projection (`host`, `port`, `provider`,
   `size`, `domain`) and a `redactedKeys` list. Never log the full `configuration.update`
   patch; the relay must not log it at all.
9. **Log injection:** JSON-encode every field; replace control characters and newlines
   inside `msg`; enforce max lengths. A value must never be able to forge a second JSON
   record.
10. **Retention and deletion:** logs and traces are purged on a schedule; the support
    bundle is a point-in-time copy and is re-redacted at collection, not trusted from
    earlier logs.

### 3.3 Metrics

#### 3.3.1 Naming and cardinality rules

- Prefix: `deployer_` for platform-wide product metrics; the existing `node_agent_*`
  series stay as they are. Subsystems use `deployer_relay_*`, `deployer_cli_*`,
  `deployer_setup_*`, `deployer_upgrade_*`, `deployer_artifact_*`.
- A metric name never contains an id, a URL, a version string, or an error message.
- Label values are constants or bounded enums. `version` labels use the release **minor**
  (e.g. `34.2`), not the build number; `build_version` is an info metric value.
- Histogram buckets are chosen per metric; defaults: 5ms, 10ms, 25ms, 50ms, 100ms, 250ms,
  500ms, 1s, 2.5s, 5s, 10s, 30s, 60s, 120s, 300s.
- The local CLI does not run a Prometheus server. It keeps the same counters in memory
  and exposes them in `deployer status --json` / `deployer doctor --json`. The hosted
  relay and orchestrator expose `/metrics`; the setup UI reports its counters through the
  session and needs no separate scrape target.
- A label that is not in the allowlist is a **test failure**, not a runtime warning. The
  metrics registry rejects it at compile time where possible and at runtime otherwise.

#### 3.3.2 Relay metrics

| Metric                                         | Type      | Labels                                  | Meaning                                                                                        |
| ---------------------------------------------- | --------- | --------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `deployer_relay_build_info`                    | gauge 1   | `version`, `protocol_version`, `region` | Build metadata                                                                                 |
| `deployer_relay_active_sessions`               | gauge     | `state`, `mode`                         | Sessions in each relay lifecycle state                                                         |
| `deployer_relay_sessions_total`                | counter   | `state`, `outcome`, `mode`              | Session creation/termination outcomes                                                          |
| `deployer_relay_session_duration_seconds`      | histogram | `outcome`, `mode`                       | Session lifetime                                                                               |
| `deployer_relay_ws_connections`                | gauge     | `side` (`cli`/`browser`)                | Open sockets                                                                                   |
| `deployer_relay_ws_upgrades_total`             | counter   | `side`, `outcome`, `reason`             | Upgrade accepted/refused                                                                       |
| `deployer_relay_frames_total`                  | counter   | `direction`, `type`, `outcome`          | Frames routed/dropped                                                                          |
| `deployer_relay_frame_bytes_total`             | counter   | `direction`, `type`                     | Bandwidth by frame type                                                                        |
| `deployer_relay_frame_latency_seconds`         | histogram | `direction`, `type`                     | Relay-internal queue/hop time                                                                  |
| `deployer_relay_backpressure_events_total`     | counter   | `side`, `action`                        | Queue high-water/drop                                                                          |
| `deployer_relay_dropped_frames_total`          | counter   | `reason`                                | `slow_consumer`, `unknown_session`, `schema_invalid`, `unauthorized`, `too_large`, `duplicate` |
| `deployer_relay_pairing_total`                 | counter   | `outcome`                               | Pairing attempts/success/refusal                                                               |
| `deployer_relay_store_errors_total`            | counter   | `op`                                    | Session store failures                                                                         |
| `deployer_relay_replay_total`                  | counter   | `outcome`                               | Snapshot/replay requests                                                                       |
| `deployer_relay_http_request_duration_seconds` | histogram | `route`, `method`, `status_class`       | HTTP control plane                                                                             |

#### 3.3.3 CLI tunnel and local session metrics

| Metric                                          | Type      | Labels                         | Meaning                          |
| ----------------------------------------------- | --------- | ------------------------------ | -------------------------------- |
| `deployer_cli_tunnel_connected`                 | gauge     | `mode`                         | 1 when the outbound tunnel is up |
| `deployer_cli_tunnel_reconnects_total`          | counter   | `reason`                       | Reconnect attempts               |
| `deployer_cli_tunnel_rtt_seconds`               | histogram | `region`                       | Ping round-trip                  |
| `deployer_cli_tunnel_frames_total`              | counter   | `direction`, `type`, `outcome` | Tunnel traffic                   |
| `deployer_cli_tunnel_queue_depth`               | gauge     | —                              | Outbound queue depth             |
| `deployer_cli_tunnel_backpressure_events_total` | counter   | —                              | Queue saturation                 |
| `deployer_cli_session_commands_total`           | counter   | `type`, `outcome`              | Local session commands           |
| `deployer_cli_session_events_total`             | counter   | `type`, `outcome`              | Emitted product events           |
| `deployer_cli_session_sse_clients`              | gauge     | —                              | Browser/local clients attached   |
| `deployer_cli_session_replay_events`            | gauge     | —                              | Buffered replay size             |
| `deployer_cli_apply_duration_seconds`           | histogram | `step`, `outcome`              | Per-step apply duration          |
| `deployer_cli_apply_failures_total`             | counter   | `step`, `reason`               | Per-step failures                |
| `deployer_cli_last_success_timestamp_seconds`   | gauge     | —                              | Freshness                        |

#### 3.3.4 Setup phase and orchestrator metrics

| Metric                                         | Type          | Labels                       | Meaning                     |
| ---------------------------------------------- | ------------- | ---------------------------- | --------------------------- |
| `deployer_setup_phase`                         | gauge one-hot | `phase`, `mode`              | Current setup phase         |
| `deployer_setup_phase_transitions_total`       | counter       | `from`, `to`, `mode`         | Phase edges                 |
| `deployer_setup_phase_duration_seconds`        | histogram     | `phase`, `mode`, `outcome`   | Time in phase               |
| `deployer_setup_runs_total`                    | counter       | `mode`, `outcome`            | Run outcomes                |
| `deployer_setup_run_duration_seconds`          | histogram     | `mode`, `outcome`            | Whole run                   |
| `deployer_setup_gate_requests_total`           | counter       | `service`, `allowed`, `code` | Bottleneck visibility       |
| `deployer_setup_gate_wait_seconds`             | histogram     | `service`, `outcome`         | Who waits on the gate       |
| `deployer_setup_handover_duration_seconds`     | histogram     | `outcome`                    | Trigger → ingress swapped   |
| `deployer_setup_handover_failures_total`       | counter       | `step`, `reason`             | Where handover failed       |
| `deployer_setup_provisioning_duration_seconds` | histogram     | `step`, `outcome`            | Provisioning/migration time |
| `deployer_setup_provisioning_failures_total`   | counter       | `step`, `reason`             | Provisioning failure reasons |
| `deployer_setup_db_provision_duration_seconds` | histogram     | `outcome`                    | Managed DB creation         |
| `deployer_setup_api_ready_wait_seconds`        | histogram     | `outcome`                    | API boot wait               |
| `deployer_setup_ingress_swap_duration_seconds` | histogram     | `outcome`                    | Port release → serving      |
| `deployer_setup_stream_events_total`           | counter       | `type`, `producer`           | Event volume by producer    |
| `deployer_setup_stream_reconnects_total`       | counter       | `side`, `reason`             | UI/CLI reconnect            |
| `deployer_setup_stream_dropped_events_total`   | counter       | `reason`                     | Buffer overflow/malformed   |
| `deployer_setup_phase_stuck_seconds`           | gauge         | `phase`                      | Time since last edge        |

#### 3.3.5 Artifact, registry, and upgrade metrics

| Metric                                    | Type      | Labels                                                   | Meaning                   |
| ----------------------------------------- | --------- | -------------------------------------------------------- | ------------------------- |
| `deployer_artifact_resolve_total`         | counter   | `source` (`registry`/`local-build`), `outcome`, `reason` | Manifest/image resolution |
| `deployer_artifact_pull_duration_seconds` | histogram | `source`, `outcome`                                      | Pull time                 |
| `deployer_artifact_bytes_total`           | counter   | `source`                                                 | Bytes pulled/built        |
| `deployer_artifact_digest_mismatch_total` | counter   | `source`                                                 | Integrity failures        |
| `deployer_upgrade_runs_total`             | counter   | `from_minor`, `to_minor`, `outcome`                      | Upgrade outcomes          |
| `deployer_upgrade_step_duration_seconds`  | histogram | `step`, `outcome`                                        | Drain/migrate/restart     |
| `deployer_upgrade_rollbacks_total`        | counter   | `reason`                                                 | Rollbacks                 |
| `deployer_version_info`                   | gauge 1   | `component`, `version`, `protocol_version`               | Version skew visibility   |

#### 3.3.6 UI metrics (optional, session-scoped)

| Metric                                    | Type      | Labels            | Meaning                          |
| ----------------------------------------- | --------- | ----------------- | -------------------------------- |
| `deployer_ui_load_duration_seconds`       | histogram | `route`           | Time to interactive              |
| `deployer_ui_reconnects_total`            | counter   | `reason`          | Browser SSE/WS reconnects        |
| `deployer_ui_command_latency_seconds`     | histogram | `type`, `outcome` | Command ack time                 |
| `deployer_ui_event_apply_errors_total`    | counter   | `type`            | Client apply errors              |
| `deployer_ui_stale_revision_events_total` | counter   | —                 | Stale events rendered as history |

UI counters are sent only to the relay under the session credential, batched, and
sampled. They are never sent to a third party and never include form values.

#### 3.3.7 SLOs

| SLI                         | Definition                                       | Target            | Window       | Alert              |
| --------------------------- | ------------------------------------------------ | ----------------- | ------------ | ------------------ |
| Relay session create        | `2xx` / all create attempts                      | 99.9%             | 30d          | Fast burn 2% in 1h |
| Relay control-plane latency | p95 `POST /session`, `GET /session/:id`          | < 300ms           | 7d           | p95 > 500ms 10m    |
| Tunnel availability         | session-minutes with tunnel up / total           | 99.5%             | 30d          | Burn 5% in 1h      |
| Command latency             | browser send → CLI ack, both connected           | p95 < 200ms       | 7d           | p95 > 500ms 15m    |
| First-run online completion | created → `complete`, excluding operator abandon | 95%, p95 ≤ 8 min  | 30d          | < 85% 1d           |
| First-run local completion  | created → `complete`, images already built       | 95%, p95 ≤ 12 min | 30d          | < 85% 1d           |
| Join completion             | token accepted → node healthy                    | 95%, p95 ≤ 5 min  | 30d          | < 85% 1d           |
| Reconnect success           | dropped session resumes within 30s               | 99%               | 30d          | < 95% 1h           |
| Duplicate apply             | two applies for one `(operationId, revision)`    | 0                 | 30d          | any                |
| Upgrade success             | drain → healthy on target version                | 99%, p95 ≤ 10 min | 30d          | < 95% 1d           |
| Upgrade data loss           | rows lost / rows before                          | 0                 | every run    | any                |
| Secret leakage              | plaintext canary found in any sink               | 0                 | every run    | any                |
| Support lookup              | support code → complete trace                    | < 60s             | manual drill | > 5 min            |

SLOs are dashboarded by `mode`, `build_minor`, and `region`. A single global average
would hide a broken local mode or a broken production region.

### 3.4 Tracing

#### 3.4.1 Span model

| Span                             | Service      | Parent / link                         | Key attributes                                 |
| -------------------------------- | ------------ | ------------------------------------- | ---------------------------------------------- |
| `ui.session.load`                | UI           | root (browser)                        | `ui_version`, `session_id`, `protocol_version` |
| `ui.command.send`                | UI           | root                                  | `command_id`, `revision`, `type`               |
| `relay.session.create`           | Relay        | root/server                           | `mode`, `protocol_version`, `ui_version`       |
| `relay.ws.upgrade`               | Relay        | server                                | `side`, `outcome`, `remote_region`             |
| `relay.frame.forward`            | Relay        | `ui.command.send` (continued) or root | `type`, `direction`, `session_id`              |
| `relay.replay`                   | Relay        | root                                  | `from_sequence`, `event_count`                 |
| `cli.tunnel.connect`             | CLI          | `relay.ws.upgrade` (client)           | `mode`, `relay_region`                         |
| `cli.command.handle`             | CLI          | `relay.frame.forward`                 | `command_id`, `type`, `revision`               |
| `cli.apply`                      | CLI          | **link** to `cli.command.handle`      | `operation_id`, `revision`, `step`             |
| `cli.orchestrator.request`       | CLI          | `cli.apply`                           | `route`, `status_class`                        |
| `orchestrator.gate`              | Orchestrator | `cli.orchestrator.request`            | `service`, `allowed`, `code`                   |
| `orchestrator.setup.start`       | Orchestrator | root/server                           | `mode`, `setup_state`                          |
| `orchestrator.setup.phase`       | Orchestrator | `orchestrator.setup.start`            | `from`, `to`, `detail_code`                    |
| `orchestrator.cluster.bootstrap` | Orchestrator | phase span                            | `entry_mode`, `outcome`                        |
| `orchestrator.tier.provision`    | Orchestrator | `orchestrator.setup.start`            | `image_source`, `tier_count`                   |
| `orchestrator.install_job`       | Orchestrator | `orchestrator.setup.start`            | `image`, `step`, `outcome`                     |
| `orchestrator.db.provision`      | Orchestrator | `orchestrator.install_job`            | `outcome`, `duration_ms`                       |
| `orchestrator.handover`          | Orchestrator | `orchestrator.setup.start`            | `api_backend`, `outcome`                       |
| `orchestrator.ingress.swap`      | Orchestrator | `orchestrator.handover`               | `outcome`, `serving`                           |
| `orchestrator.api.wait_ready`    | Orchestrator | `orchestrator.handover`               | `attempts`, `last_status`                      |
| `orchestrator.setup.complete`    | Orchestrator | `orchestrator.setup.start`            | `node_id`, `setup_state`                       |
| `artifact.resolve`               | CLI/Relay    | root                                  | `source`, `version`, `digest`                  |
| `upgrade.run`                    | CLI          | root                                  | `from_minor`, `to_minor`                       |

**A long apply is a separate trace branch.** The command span ends when the command is
accepted; the apply span is created by the CLI/orchestrator and **linked** to the command
span. This avoids a 10-minute parent that makes every trace look slow and lets the apply
survive a browser reload. The same rule applies to an upgrade started by a CLI command.

#### 3.4.2 Propagation

- HTTP: standard W3C `traceparent`/`tracestate` headers. The existing `x-request-id` is
  kept as a separate request id; it is not the trace id.
- WebSocket: `traceparent` on the upgrade handshake, and a per-call `traceparent` in the
  oRPC client context headers. The mesh WebSocket already builds a per-call context from
  the caller's headers (`packages/mesh/server/src/mesh-websocket.ts:195-206`), and the
  per-call-context behaviour is asserted at
  `packages/mesh/server/src/mesh-websocket.spec.ts:390-437`; reuse that mechanism.
- Event iterators/SSE: a `traceparent` response header for the stream's root, and an
  optional `meta.traceId` on each event. The SSE `id:` remains the resume cursor; the
  trace id is diagnostic metadata, not ordering.
- The relay **continues** the browser's trace for a command and **links** the CLI's apply
  branch. It must not start a fresh root for every hop; otherwise the browser and CLI
  traces cannot be joined.
- Trust: a client-supplied `traceparent` is accepted for correlation but never for
  authorization. The relay validates the format and generates a new span id.

#### 3.4.3 Sampling and export

| Traffic                      | Sampling                                                | Rationale                                     |
| ---------------------------- | ------------------------------------------------------- | --------------------------------------------- |
| First-run, join, upgrade     | 100%                                                    | Low volume, high value, every failure matters |
| Routine client-mode commands | 10% head; 100% on error/slow                            | Cost control                                  |
| Relay health/metrics scrapes | 0%                                                      | Noise                                         |
| Local mode                   | 100% in-process                                         | No collector required; ring buffer            |
| Hosted relay/orchestrator    | OTLP to collector; tail sampling keeps errors and > p99 | One place to tune                             |

The CLI defaults to `DEPLOYER_TELEMETRY=local` (in-memory + support bundle). Exporting
traces off the operator's machine requires `DEPLOYER_TELEMETRY=otlp` and an endpoint; it is
opt-in and documented. The relay and orchestrator are always instrumented server-side.

#### 3.4.4 Attributes (closed set)

`deployer.mode`, `deployer.session.id`, `deployer.cli.instance_id`,
`deployer.browser.session_id`, `deployer.operation.id`, `deployer.revision`,
`deployer.command.id`, `deployer.event.id`, `deployer.sequence`, `deployer.node.id`,
`deployer.build.version`, `deployer.ui.version`, `deployer.protocol.version`,
`deployer.phase`, `deployer.step`, `deployer.outcome`, `deployer.reason_code`,
`deployer.artifact.source`, `deployer.artifact.digest`, `deployer.relay.region`,
`deployer.transport` (`ws`/`sse`/`http`). Every attribute is a string, number or boolean;
no maps, no arrays of unbounded size, no secrets.

### 3.5 Failure-injection matrix

The matrix is the test contract. "Injection" names the harness (§3.6.5); "Assertion"
names the invariant, not just the message. Every failure test also asserts **no duplicate
side effect** (admin count, migration count, operation count) and **no secret in any
captured sink**.

| #   | Fault                                           | Injection                                                             | Expected behavior                                                                                                                                                                     | Assertion                                                                       | Level              |
| --- | ----------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------ |
| F1  | Relay down before session create                | `fake-relay` refuses upgrades / `fault-proxy` drops                   | CLI reports `relay_unreachable`, retries with backoff, no local fallback in production                                                                                                | exit non-zero after budget; no `node_config` write; `artifact`/mode unchanged   | Integration + E2E  |
| F2  | Relay down after session create, before pairing | close both sockets; hold session                                      | Session stays resumable until idle TTL; browser shows "waiting for node"; CLI keeps dialing                                                                                           | session record still `created`/`cli-connected`; pairing not consumed; no apply  | Integration        |
| F3  | Relay down mid-apply                            | cut browser and CLI sockets during `run_migrations`                   | Apply continues in orchestrator; CLI buffers events; on reconnect snapshot + missed events; UI shows reconnecting                                                                     | one `implementation.completed`; one admin; revision outcome correct             | E2E + integration  |
| F4  | WS half-open / no close frame                   | `fault-proxy` stops forwarding without FIN; ping timeout              | Relay drops the peer after keep-alive; CLI/browser reconnect; session survives                                                                                                        | `tunnel.dropped`/reconnect counter; no duplicate command                        | Integration        |
| F5  | CLI killed (SIGKILL) mid-apply                  | kill process during step                                              | The orchestrator operation must not be owned by the HTTP request: it continues (or is resumable), the CLI restart finds it `completed`/`failed`; UI shows interrupted then reconciles | no second migration/admin; `operationId` same; status explains interruption     | E2E                |
| F6  | CLI killed before apply                         | kill after pairing                                                    | Session expires; no orchestrator work; browser shows "session expired, run `deployer start`"                                                                                          | no node_config write; no container created                                      | Integration        |
| F7  | Browser refresh mid-apply                       | reload page                                                           | New client gets `session.snapshot` + events after `sequence`; no command replayed; apply continues                                                                                    | same `operationId`, one completion, no duplicate start                          | E2E + Playwright   |
| F8  | Browser closed / reopened later                 | close tab, reopen URL                                                 | Same as refresh; session resumable until TTL                                                                                                                                          | snapshot restores revision/implementation; no second apply                      | Integration        |
| F9  | Orchestrator restart mid-apply                  | SIGTERM/SIGKILL orchestrator, restart                                 | CLI sees `orchestrator_unreachable`; on restart, operation is not silently lost: either resumes from persisted step or reports `apply_interrupted`; retry is idempotent               | one admin; migrations applied once; no orphan install container (label cleanup) | E2E                |
| F10 | Orchestrator not yet up                         | start CLI before orchestrator; return 503/ECONNREFUSED                | CLI retries with a bounded budget; UI shows "starting"; no false failure                                                                                                              | no `setup_done`; no partial apply; final status accurate                        | Integration        |
| F11 | Ingress swap (local mode)                       | release entry port while browser connected                            | Hosted path unaffected; local UI's connection drops, reconnects to same URL, replays; no duplicate step                                                                               | `promote_ingress` completes once; browser shows one timeline                    | E2E                |
| F12 | DB unavailable at install                       | fake Docker/job refuses DB; or DB container stopped                   | `db_unavailable`/`migration_failed`; operator sees step + reason; retry after recovery succeeds                                                                                       | `node_config.setupState` not `setup_done`; no admin; no partial schema          | Integration + E2E  |
| F13 | DB drops mid-migration                          | kill DB during `run_migrations`                                       | Transaction rolls back; job fails with reason; retry re-runs idempotently                                                                                                             | migration count consistent; no duplicate rows                                   | E2E                |
| F14 | DB disk full / read-only                        | fake job returns ENOSPC; or volume read-only                          | clear `migration_failed` reason; no retry storm; operator action                                                                                                                      | no data loss; status `FAILED`/`DEGRADED`; support bundle contains disk facts    | Integration        |
| F15 | Protocol version mismatch                       | relay configured to reject `PROTOCOL_VERSION+N`                       | CLI exits with `version_mismatch`; UI never talks to an incompatible node; no session created                                                                                         | error code + build/ui/protocol versions in output; no fallback                  | Unit + integration |
| F16 | UI artifact version mismatch                    | request a UI version mapping to another protocol                      | Relay rejects session with `protocol_mismatch`; UI shows update message                                                                                                               | no session; no partial UI                                                       | Unit + integration |
| F17 | Duplicate command frame                         | send same `commandId` twice, including across reconnect               | CLI returns cached result / ignores duplicate; one apply                                                                                                                              | `command.deduped` log; one operation; no second side effect                     | Unit + integration |
| F18 | Duplicate event frame                           | replay same `eventId`/`sequence`                                      | UI dedupes by `(producer,eventId)`; timeline unchanged                                                                                                                                | no duplicated log lines; snapshot sequence monotonic                            | Unit + Playwright  |
| F19 | Slow consumer (browser or CLI)                  | `fault-proxy` throttles reads; queue fills                            | Relay applies backpressure; commands never silently dropped; events may be coalesced/dropped with a gap marker; UI resyncs via snapshot                                               | `backpressure_events_total`; no lost command; eventual snapshot matches         | Integration        |
| F20 | Expired session                                 | advance clock past idle/max TTL; close with typed reason              | WS/HTTP close with `session_expired`; CLI stops tunnel but keeps local state; UI says run `deployer start` again; reconnect gets 410                                                  | no apply started after expiry; typed close code logged                          | Unit + integration |
| F21 | Pairing wrong/expired/replayed                  | fake pairing code; reuse link                                         | 401/410 with a message; rate limit after N failures; no session activation                                                                                                            | `pairing_total{outcome}`; no credential in logs                                 | Unit + integration |
| F22 | Two browsers pair                               | second pair attempt                                                   | Policy: reject second browser or transfer; must be explicit; first is not silently evicted                                                                                            | one active browser credential; audit event                                      | Integration        |
| F23 | Two CLI sessions on one node                    | start a second `deployer start`                                       | Second detects existing session/instance; either attaches or refuses with `session_conflict`; no two applies                                                                          | one tunnel per node; no duplicate install                                       | Integration        |
| F24 | Frame too large / schema-invalid                | send 2 MiB frame; send unknown `type`                                 | Relay rejects before routing; CLI/UI ignore with a logged error; connection may stay open                                                                                             | `dropped_frames_total{reason}`; no crash                                        | Unit + integration |
| F25 | Clock skew / expired token                      | clock jump; short TTL                                                 | Typed `token_expired`; refresh or re-pair; no silent auth bypass                                                                                                                      | no privileged call after expiry                                                 | Unit               |
| F26 | Registry unavailable (production)               | fake registry: DNS fail/connection refused/timeout                    | `artifact_resolve_failed` (`registry_unavailable`); clear next step; no local build; state unchanged                                                                                  | no compose up; `status` shows mode/source; exit 5/1 as report 03 defines        | Integration + E2E  |
| F27 | Registry auth/tag/digest failure                | fake registry: 401, 404 tag, wrong digest, truncated blob, wrong arch | Specific reason codes; never fall back; if an image already exists locally, do not silently use it                                                                                    | `artifact_resolve_total{outcome,reason}`; no pull/build of a different version  | Integration        |
| F28 | Local build failure                             | fake Docker build error; missing Dockerfile                           | `local_build_failed` with the failing target; no half-started stack                                                                                                                   | no `node_config` write; `doctor` shows build/source                             | Integration + E2E  |
| F29 | Compose service missing / port busy             | remove a service from a temp compose project; bind 80                 | CLI reports which service/port; does not rewrite compose; retry is safe                                                                                                               | compose files unchanged (read-only check); explicit error                       | Integration + E2E  |
| F30 | `node_config` corrupt/unreadable                | chmod/truncate; invalid JSON                                          | Treated as unconfigured for the boot decision (existing rule), but `status` reports corrupt; no crash loop                                                                            | one warning; wizard shown; no crash; operator can recover/repair                | Unit + integration |
| F31 | In-process provisioning timeout                 | provisioning exceeds `DEFAULT_TIMEOUT_MS`                             | `InstallJobFailed` with timeout reason; retryable                                                                                                                                     | no partial admin                                                                | Integration        |
| F32 | Duplicate admin on restart                      | restart after setup                                                   | Existing setup path already asserts one user (`prod-handover.sh:285-305`); new CLI path must too                                                                                      | exactly 1 admin; no second known password                                       | E2E                |
| F33 | Setup container exits 0 on configured node      | restart local compose                                                 | `already-configured` → exit 0; no wizard; ingress still answers                                                                                                                       | container state `exited(0)`; no restart loop                                    | E2E                |
| F34 | Secret seal key lost/expired                    | expire/delete CLI ephemeral key                                       | `sealed_payload_expired`/`sealed_payload_invalid`; UI re-prompts; no apply                                                                                                            | no partial config; no plaintext in logs                                         | Unit + E2E         |
| F35 | Relay restart with persisted sessions           | restart relay process                                                 | Sessions survive (store), CLI reconnects, browser reconnects, replay works                                                                                                            | same `sessionId`; no re-pairing if credential valid                             | Integration        |
| F36 | Relay DNS/TLS failure                           | fault proxy / bad cert                                                | `relay_unreachable` with reason; bounded retry; no insecure fallback                                                                                                                  | certificate error surfaced, never `NODE_TLS_REJECT_UNAUTHORIZED`                | Integration        |
| F37 | Browser sleep/wake                              | long inactivity, then resume                                          | Watchdog detects dead stream; reconnect; snapshot; no duplicate                                                                                                                       | same as F3/F7                                                                   | Playwright         |
| F38 | Old client/unsupported protocol                 | client sends lower major                                              | Relay rejects with `protocol_unsupported`; UI says update                                                                                                                             | no session; clear versions                                                      | Unit               |
| F39 | Cancel mid-step                                 | `implementation.cancel`                                               | Cooperative cancel at a step boundary; operation ends `cancelled`; no half-written row                                                                                                | cancel event once; state resumable                                              | Integration        |
| F40 | Stale revision apply                            | start revision 2, submit revision 3                                   | Newer revision cancels in-flight; failure for 2 shown as history, not current                                                                                                         | event `revision` respected; no wrong-state render                               | Unit + Playwright  |
| F41 | Queue overflow / backpressure                   | send bursts beyond queue                                              | Commands rejected with `backpressure`; events drop oldest with gap marker; snapshot resync                                                                                            | no silent command loss; UI recovers                                             | Integration        |
| F42 | Telemetry exporter down                         | point OTLP at closed port                                             | App continues; exporter logs a warning with backoff; no request latency impact                                                                                                        | no crash; local buffer bounded                                                  | Unit + integration |
| F43 | Log disk full                                   | fill temp log volume                                                  | Logger drops to stderr-only with one warning; never blocks the command                                                                                                                | command succeeds; `doctor` reports disk                                         | Integration        |
| F44 | Metrics label attack                            | send unexpected label value                                           | Registry rejects/clamps; no new series                                                                                                                                                | series count fixed; alert on rejected label                                     | Unit               |
| F45 | Claim leakage                                   | request with `?claim=` through access log                             | Query stripped; claim never in logs/Referer                                                                                                                                           | canary absent from all sinks                                                    | Unit + CI          |

**Required scenarios in detail**

1. **Relay down (F1/F2/F3).** The relay is not on the node's critical path once a session
   exists: the CLI's apply is local and continues. The relay is on the _observability_
   path: browser and support lose live events. The CLI must buffer events and the relay
   must replay from the last acknowledged `sequence` on reconnect. A blocked browser must
   never block the CLI.
2. **WS drop mid-apply (F3/F4).** The CLI must not cancel the apply because a socket
   closed. The apply is a separate operation in the orchestrator; closing the tunnel only
   detaches the observer. Reconnect must resume the same `operationId`, not start a new
   one. The UI must render the snapshot's `implementation.state` and then apply events
   with `sequence > snapshot.sequence`.
3. **CLI kill (F5).** The orchestrator owns the apply, not the CLI. If the CLI dies, the
   operation must either continue to a terminal state or be recoverable by a restart. The
   in-process provisioning must leave no partial admin; migrations must be idempotent. The
   new CLI must query the operation before deciding to retry.
4. **Browser refresh (F7).** The UI must not resend `implementation.start`. It reconnects,
   reads `session.snapshot`, and folds only newer events. The existing
   `use-setup-stream.ts:198-229` retry and `tasks.ts:119-199` merge are the model, but the
   new client must use the configurator `eventId`/`sequence`, not the full-payload
   `eventKey`.
5. **Orchestrator restart (F9).** The CLI's local session client must distinguish
   "connection refused" (retry) from "operation gone" (report interruption). The
   orchestrator must persist enough to avoid duplicate admin/migrations; the existing
   `setup_done` and in-process provisioning idempotency are the foundation. A restarted orchestrator
   must not reopen the wizard (`SetupSessionService.start()` already checks
   `nodeConfig.find()`, `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.ts:44-71`).
6. **Ingress swap (F11).** In the target hosted topology, the node's ingress is not on the
   browser↔relay path, so the swap must be invisible to the hosted UI. In local mode the
   UI may be proxied through the ingress; it must reconnect to the same URL and replay.
   The existing handover already reports the swap as a step and waits for the new ingress
   to serve (`handover-orchestrator.service.ts:378-467`); the test must prove the browser
   does not see a false terminal state.
7. **DB failure (F12/F13/F14).** The setup contract must carry a stable
   `error.code` plus the step; the installer must not mark `setup_done` on a failed
   migration. The retry must be safe (in-process provisioning's converge/migrate/seed
   contract). The test must assert row counts, not just exit codes.
8. **Version mismatch (F15/F16).** Three versions are checked independently: protocol
   (relay rejects), UI artifact (relay rejects/redirects), build (CLI `doctor`/`status`
   reports). A mismatch must never silently downgrade to local artifacts or a different
   protocol.
9. **Duplicate frames (F17/F18).** Commands dedupe by `commandId` at the CLI; events
   dedupe by `eventId` (or `(operationId, revision, sequence)`) at the UI. The relay may
   deliver duplicates after a reconnect; that is expected. The test must assert one side
   effect, not just one rendered line.
10. **Slow consumer (F19).** Backpressure policy is asymmetric: commands are never
    dropped (reject with a typed error), events may be dropped/coalesced because a
    snapshot can rebuild them. The queue bound and the gap marker are part of the
    contract; the test must fill the queue and prove the UI resyncs.
11. **Expired session (F20).** Expiry is a typed close, not a silent hang. The CLI keeps
    local state; the browser gets an actionable message. Reconnect after expiry must be
    refused with 410/`session_expired`, not 404 (so the UI can distinguish "wrong code"
    from "too late").

### 3.6 Test pyramid and harnesses

#### 3.6.1 Pyramid

| Layer         | Target count | Runtime   | Docker?       | Proves                                                                                                                    |
| ------------- | ------------ | --------- | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Unit          | 150–200      | < 15s     | no            | Schemas, reducers, redaction, command handlers, phase machine, version resolver, metric label guard                       |
| Integration   | 40–60        | < 2 min   | no            | Real oRPC server/client over WS/SSE, fake relay/orchestrator/registry, session lifecycle, reconnect, dedupe, backpressure |
| E2E (Compose) | 8–12         | 10–40 min | yes           | First-run local/prod images, join, restart, upgrade, reconnect, sealing, Compose unchanged                                |
| E2E (Hosted)  | 2–3          | 20–40 min | yes + staging | Relay + hosted UI + registry, real network/TLS                                                                            |
| Manual        | checklist    | —         | —             | Browser/OS matrix, accessibility, real NAT/DNS, relay failover, support drill                                             |

The PR gate is unit + integration + static Compose. Docker and hosted runs are
nightly/on-demand; a PR that touches `infra/**`, `apps/cli/**`, `apps/setup/**`,
`packages/configurator-protocol/**` or the relay must run the relevant Compose job before
merge (label-gated).

#### 3.6.2 Unit tests

- **Protocol:** every command/event schema valid/invalid; unknown type; `commandId`
  required (after the fix); `revision` non-negative; `sequence` monotonic; snapshot
  round-trip; `negotiate` major; loopback channel ordering and close.
- **Channel adapter:** buffered send, at-most-once command `send`, reconnect resume,
  close semantics, `send` after close, backpressure threshold, no unbounded queue.
- **CLI commands:** `status`, `start`, `stop`, `join`, `upgrade`, `doctor`, `version`,
  `login`, `configure`, `config *`, `projects *`, `services *`, `deployments *`,
  `nodes *`, `users *`, `health`, `logs`, `restart`, `events`. Each with a fake port and
  a fake clock. Assert human output, `--json` schema, `--quiet`, exit codes (0/1/2/3/4/5/6).
- **Telemetry:** redaction property tests with a sentinel in every field; log schema
  rejects unknown fields; support code stable; metric label allowlist; trace attribute
  allowlist; no secret in `JSON.stringify(record)`.
- **Setup UI:** keep the existing machine/sse/tasks/draft/surface/verification tests;
  add a reducer for the configurator event stream with revision history and stale
  events, and a reconnect reducer that dedupes by `eventId`.
- **Orchestrator:** existing phase/gate/stream/install tests; add a test that every
  `SetupStreamEvent` mapped to `ConfiguratorEvent` preserves `revision` and
  `operationId`, and that a failure for an older revision is not emitted as the current
  state.
- **Dual mode:** resolver picks the right source for every combination; production
  missing registry/relay fails; local never reads registry; local-build uses prod tags;
  `status --json` reports mode/source; `doctor` reports artifact provenance.
- **Version matrix:** build/ui/protocol combinations; mismatch errors; pinned digest
  parsing.

#### 3.6.3 Integration tests

No Docker, no Testcontainers. Use real HTTP/WS servers in-process.

1. **CLI Nest context + fake orchestrator + fake relay.** Boot the real CLI application
   context (agent 02's shape), run the Commander action through the Effect host, and
   assert the wire calls. The fake orchestrator is a real oRPC router over `node:http`
   with an event iterator; the fake relay is a real oRPC WebSocket server. This proves
   command → contract → session → SSE → output.
2. **Relay + fake CLI/browser.** Real WS server (`attachRelayWebSocket` generalized from
   mesh), in-memory session store, scripted faults. Assert pairing, routing, replay,
   expiry, duplicate/backpressure. This is the main transport test.
3. **Orchestrator + fake Docker/ingress/node_config.** Real phase service, cluster and
   handover pipelines; fake world leaves. Assert failure paths: engine down, API never
   ready, ingress not serving, provisioning failure, DB failure. Model:
   `join-flow.integration.spec.ts`.
4. **Setup UI + fake backend.** Real oRPC contract server; headless client; assert
   reconnect/refresh/dedupe, claim refusal, 503 rendering, verification. For DOM
   behavior, use jsdom with the real event iterator; Playwright covers the real browser.
5. **Telemetry pipeline.** In-memory log/span/metric sink; run a scripted session with
   canary secrets; assert the sink has zero canaries, every span has a parent, every
   event has a correlation id.

#### 3.6.4 E2E tests (Compose)

- `scripts/e2e/cli-local.sh`: `docker-compose.services.dev.yml` + CLI local mode +
  compose setup UI + local relay or direct session API. No hosted calls. Asserts
  first-run local and `status` mode/source.
- `scripts/e2e/cli-local-prod-images.sh`: build the production Dockerfiles locally
  (`Dockerfile.api.prod`, `Dockerfile.setup.prod`, `Dockerfile.dashboard.prod`,
  node-agent prod) with local tags, run `docker-compose.prod.yml`, CLI local. This is
  the "local uses the same production images" gate.
- `scripts/e2e/cli-production.sh`: registry images (fake or staging) + hosted relay + hosted
  UI; CLI production. Asserts no local build, no fallback, manifest/digest, secret
  integrity.
- `scripts/e2e/join.sh`: two nodes/projects; A configured, B joins; assert fleet
  membership, one admin, B healthy, token single-use.
- `scripts/e2e/restart.sh`: stop/start; no wizard, no new session, services healthy,
  `setup_done` preserved, user count unchanged.
- `scripts/e2e/upgrade.sh`: previous release → current; drain/migrate/restart; assert data
  counts, version stamp, rollback on injected migration failure.
- `scripts/e2e/reconnect.sh`: fault proxy in front of relay; kill/duplicate/delay; assert
  snapshot + one apply.
- `scripts/e2e/sealing.sh`: canary secret in sealed fields; grep relay logs/traces and
  all captured artifacts; assert ciphertext only at relay.
- Keep `scripts/e2e/prod-handover.sh` unchanged as the "Compose path still works without
  the CLI" gate.

#### 3.6.5 Harness catalog

| Harness            | Path (proposed)                                              | What it is                                                                                                                                                                        | What it does not fake                                                      |
| ------------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Fake registry      | `apps/cli/src/__tests__/harness/fake-registry.ts`            | Node HTTP server implementing OCI `/v2/` manifests/blobs/tags; modes: ok, 401, 404, 429, timeout, wrong digest, truncated blob, wrong arch, slow                                  | Docker pull; a real registry container is used in Compose E2E              |
| Fake relay         | `apps/cli/src/__tests__/harness/fake-relay.ts`               | Real `http.createServer` + `attachRelayWebSocket` (RPCHandler), in-memory sessions; methods `dropCli()`, `dropBrowser()`, `duplicateNext()`, `delayNext(ms)`, `expire(sessionId)` | Real relay persistence/scaling; the contract and transport are real        |
| Fake setup UI      | `apps/cli/src/__tests__/harness/fake-setup-ui.ts`            | Headless oRPC client that plays a scripted operator: update, validate, start, wait, refresh; assertions on event sequence                                                         | React rendering; Playwright covers the real UI                             |
| Fake orchestrator  | `apps/cli/src/__tests__/harness/fake-orchestrator.ts`        | Real oRPC HTTP server + event iterator; controllable setup state machine; snapshot/replay; pause/fail/cancel                                                                      | Docker/swarm/DB; the real orchestrator integration uses fake engine leaves |
| Fake device flow   | `apps/cli/src/__tests__/harness/fake-device-flow.ts`         | HTTP server for `/device/code`, `/device/token`; sequences pending/slow_down/denied/expired/success                                                                               | Browser approval UI; optional Playwright page                              |
| Fake Docker engine | `apps/api/tier/orchestrator/src/test-support/fake-docker.ts` | In-memory `DockerEngineShape`; records create/start/wait/logs/remove; injectable pull/migration/timeout failures                                                                  | Real Docker; E2E uses real engine                                          |
| Fault proxy        | `apps/cli/src/__tests__/harness/fault-proxy.ts`              | TCP proxy: cut, half-close, delay, throttle, reorder; per-direction rules                                                                                                         | Application logic                                                          |
| Telemetry sink     | `apps/cli/src/__tests__/harness/telemetry-sink.ts`           | In-memory OTel exporter, log sink, Prometheus registry; canary scanner                                                                                                            | Backend retention/alerting                                                 |
| Fake clock         | `apps/cli/src/__tests__/harness/fake-clock.ts`               | `now`/`sleep` injection; TTL advance                                                                                                                                              | Real time                                                                  |

**Harness rule:** a fake is a _contract-compatible oRPC router_, never a custom JSON
socket. If a test needs to assert a frame, it asserts a typed procedure call or a typed
event; if it needs to break transport, it breaks the real socket (fault proxy) or the real
server (fake relay methods).

### 3.7 CI jobs and local commands

#### 3.7.1 CI jobs

| Job                         | Runs                                                                                                                                                                             | Docker?              | Trigger          | What it proves                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------- | --------------------------------------------------------- |
| `checks`                    | existing `bun-ci` scripts (`check:self-contained`, DI, contracts, env, quality)                                                                                                  | no                   | every push/PR    | Repo invariants                                           |
| `unit`                      | `bun x turbo run test --filter=@deployer/cli --filter=@deployer/setup --filter=@deployer/configurator-protocol --filter=@deployer/svc-orchestrator --filter=@deployer/telemetry` | no                   | every PR         | Unit pyramid                                              |
| `integration-host`          | new `bun run test:integration:cli` (Vitest project, fake servers)                                                                                                                | no                   | every PR         | Real oRPC transport, reconnect, dedupe, redaction         |
| `infra`                     | `docker compose ... config -q`, shellcheck, existing shell tests, new `compose-contract.test.sh`                                                                                 | CLI only (no daemon) | every PR         | Compose files still parse and match the contract snapshot |
| `secrets`                   | gitleaks + `scripts/__tests__/telemetry-leak.test.sh`                                                                                                                            | no                   | every PR         | No canary in captured fixtures, no known pattern          |
| `e2e-dev-stack`             | `docker compose -f docker-compose.services.dev.yml up -d --wait` + health probes + down                                                                                          | yes                  | nightly / label  | Dev stack unchanged and boots                             |
| `e2e-prod-build`            | `scripts/e2e/prod-handover.sh --build --require`                                                                                                                                 | yes                  | nightly          | Prod Compose path unchanged, no CLI                       |
| `e2e-cli-local`             | `scripts/e2e/cli-local.sh --require`                                                                                                                                             | yes                  | nightly / label  | Local first-run through CLI                               |
| `e2e-cli-local-prod-images` | `scripts/e2e/cli-local-prod-images.sh --require`                                                                                                                                 | yes                  | nightly          | Local mode uses production images                         |
| `e2e-cli-production`        | `scripts/e2e/cli-production.sh --require --registry ... --relay ...`                                                                                                             | yes + staging        | manual / release | Online first-run, registry + hosted relay                 |
| `e2e-join`                  | `scripts/e2e/join.sh --require`                                                                                                                                                  | yes                  | nightly          | Join + one admin                                          |
| `e2e-restart`               | `scripts/e2e/restart.sh --require`                                                                                                                                               | yes                  | nightly          | Restart without wizard                                    |
| `e2e-upgrade`               | `scripts/e2e/upgrade.sh --require --from <prev>`                                                                                                                                 | yes                  | nightly          | Upgrade + rollback                                        |
| `e2e-reconnect`             | `scripts/e2e/reconnect.sh --require`                                                                                                                                             | yes                  | nightly          | Reconnect/idempotency                                     |
| `e2e-sealing`               | `scripts/e2e/sealing.sh --require`                                                                                                                                               | yes                  | nightly          | No plaintext at relay                                     |

**PR policy:** host-only jobs block. Compose jobs are label-gated (`e2e:compose`) and
required before merge for changes under `infra/docker/compose`, `apps/cli`, `apps/setup`,
`packages/configurator-protocol`, `packages/contracts`, or the new relay. Hosted jobs are
release gates, not PR gates.

#### 3.7.2 Local commands

| Goal                                      | Command                                                                                  | Docker?                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------- |
| Protocol unit                             | `bun --cwd packages/configurator-protocol test`                                          | no                     |
| Telemetry unit                            | `bun --cwd packages/telemetry test`                                                      | no                     |
| CLI unit                                  | `bun --cwd apps/cli test`                                                                | no                     |
| CLI integration (fake relay/orchestrator) | `bun --cwd apps/cli test:integration`                                                    | no                     |
| Setup pure/UI unit                        | `bun --cwd apps/setup test`                                                              | no                     |
| Orchestrator unit/integration             | `bun --cwd apps/api/tier/orchestrator test`                                              | no                     |
| Full host gate                            | `bun run check`                                                                          | no                     |
| Compose static                            | `docker compose -f infra/docker/compose/docker-compose.prod.yml --profile all config -q` | compose CLI, no daemon |
| Dev stack smoke                           | `docker compose -f infra/docker/compose/docker-compose.services.dev.yml up -d --wait`    | yes                    |
| Local first-run                           | `scripts/e2e/cli-local.sh`                                                               | yes                    |
| Local prod images                         | `scripts/e2e/cli-local-prod-images.sh`                                                   | yes                    |
| Existing prod handover                    | `sudo scripts/e2e/prod-handover.sh --build`                                              | yes                    |
| Online first-run                          | `scripts/e2e/cli-production.sh --registry <url> --relay <url>`                           | yes + registry/relay   |
| Reconnect drill                           | `scripts/e2e/reconnect.sh`                                                               | yes                    |
| Support bundle drill                      | `deployer support bundle --out /tmp/dep-support.tar.gz` (new)                            | no                     |

### 3.8 End-to-end flows and acceptance criteria

#### 3.8.1 First run, online (production)

1. `deployer start` loads the release manifest (`artifact.resolve{source=registry}`),
   validates three versions, and creates a relay session (`relay.session.create`).
2. CLI dials the relay outbound (`cli.tunnel.connect`); prints `browserUrl` with the
   pairing secret in the fragment and a `support_code`.
3. Browser loads the immutable UI artifact, pairs (`relay.pairing_total{outcome=ok}`),
   and sends `configuration.update`.
4. CLI validates locally, returns `configuration.validation`; UI sends
   `implementation.start`.
5. CLI runs the orchestrator pipeline; every phase emits `setup.phase_changed` and a
   span; curated progress events go to the browser; raw logs stay local.
6. Orchestrator marks `setup_done`, retargets the ingress, and reports ready; CLI prints
   the dashboard URL.
7. `deployer status --json` reports `HEALTHY`, `mode=production`,
   `imageSource=registry`, resolved digests, three versions.

Acceptance: AC-1.

#### 3.8.2 First run, local

1. `DEPLOYER_ENV=local DEPLOYER_IMAGE_SOURCE=local-build deployer start`.
2. Resolver uses local tags built from the production Dockerfiles; setup UI is the local
   Compose `setup-prod` service; relay is optional (direct session API).
3. Same protocol and same orchestrator phases as online.
4. `deployer status --json` reports `mode=local`, `imageSource=local-build`, local
   artifact paths/digests; `doctor` shows no hosted dependency.
5. The setup container exits 0 after completion; `setup.<host>` still answers the done
   page; Compose files are byte-identical (git diff empty).

Acceptance: AC-2.

#### 3.8.3 Join

1. Operator runs `deployer join <url>` on a fresh node and pastes a one-time token.
2. CLI creates a session, collects the remote strategy, and applies.
3. Orchestrator founds a temporary lone swarm only if needed, then the API joins the
   fleet from the grant; the token is consumed once.
4. Fleet lists the new node; the node reports `HEALTHY`; exactly one admin on the
   founding node; the joining node does not create a second admin.

Acceptance: AC-3.

#### 3.8.4 Restart

1. `deployer stop` stops the platform; configuration preserved.
2. `deployer start` sees `setup_done`, converges the swarm/tier, starts no wizard and
   creates no relay session.
3. Health returns; `status` goes `STOPPED` → `HEALTHY`; user count unchanged; boot time
   within the configured SLO.

Acceptance: AC-4.

#### 3.8.5 Upgrade

1. `deployer upgrade` resolves the target release, checks the migration path, drains,
   migrates, restarts.
2. `node_config.deployerVersion` is stamped; data counts unchanged; `status` HEALTHY.
3. An injected migration failure leaves `upgrade_failed`, the old version running, and a
   tested rollback path.

Acceptance: AC-5.

#### 3.8.6 Reconnect

1. During apply, cut the relay (or the browser socket).
2. Browser shows reconnecting; CLI keeps applying; relay replays from the last
   `sequence`.
3. Browser receives snapshot + missing events; revision outcome is correct; exactly one
   completion.
4. Refresh the browser at the same point; no duplicate command, same result.

Acceptance: AC-6.

#### 3.8.7 Secret sealing

1. UI seals credential fields to the CLI's ephemeral public key.
2. Relay forwards ciphertext only; its logs/traces contain `ciphertextBytes`/`keyId`,
   never plaintext.
3. CLI decrypts in memory, prompts locally for any field not sealed, and sends the
   secret only to the orchestrator's in-memory provisioning inputs.
4. Canary grep across relay logs, traces, metrics, support bundle, browser events and
   `node_config` finds zero plaintext.
5. Expired/wrong key yields `sealed_payload_expired`/`invalid`; UI re-prompts; no apply.

Acceptance: AC-7.

#### 3.8.8 Local development (compose dev stack)

1. `docker compose -f infra/docker/compose/docker-compose.services.dev.yml up -d`
   starts the dev stack; the setup service, orchestrator and tier are the real Compose
   services.
2. The CLI runs with `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`,
   `DEPLOYER_SESSION_API_URL=http://127.0.0.1:3100`; it may use the local relay or the
   direct session API.
3. A developer changes source; Compose watch/sync rebuilds; the same command and protocol
   still work. No hosted relay, registry or static CDN is contacted.
4. The dev loop is covered by `e2e-dev-stack` (stack boots) and `cli-local` (CLI path),
   plus the unit/integration suites; a source change must not require editing a Compose
   file.

#### 3.8.9 Acceptance criteria table

| ID    | Criterion                                                                                            | Evidence                                                                  | Gate     |
| ----- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------- |
| AC-1  | First-run online completes on a clean node; `status` HEALTHY; mode/source correct; no local fallback | `scripts/e2e/cli-production.sh` + relay/registry traces + `status --json` | Gate D   |
| AC-2  | First-run local completes using production images and local Compose setup; no hosted call            | `scripts/e2e/cli-local-prod-images.sh` + network block + `status --json`  | Gate B   |
| AC-3  | Join consumes one token, adds one node, creates no second admin                                      | `scripts/e2e/join.sh` + DB count + fleet listing                          | Gate C   |
| AC-4  | Restart shows no wizard, no session, same data, healthy in SLO                                       | `scripts/e2e/restart.sh` + server logs + user count                       | Gate B   |
| AC-5  | Upgrade preserves data and stamps version; rollback works                                            | `scripts/e2e/upgrade.sh` + row counts + version stamp                     | Gate D   |
| AC-6  | Reconnect/refresh produces one completion, correct revision, no duplicate                            | `scripts/e2e/reconnect.sh` + Playwright refresh + operation count         | Gate C   |
| AC-7  | Sealed secrets never appear in clear at relay/logs/traces/support                                    | `scripts/e2e/sealing.sh` + canary scan                                    | Gate C   |
| AC-8  | Existing Compose stacks boot unchanged without the CLI                                               | `e2e-dev-stack` + `prod-handover.sh --build` + compose contract snapshot  | Gate A/B |
| AC-9  | Production registry failures fail clearly with no fallback                                           | fake-registry integration + `cli-production --fail-registry`              | Gate D   |
| AC-10 | Host-only CI runs all unit/integration/static tests without Docker                                   | `unit` + `integration-host` + `infra` jobs                                | Gate A   |

---

## 4. Stack alignment (hard requirement)

The target stack is oRPC everywhere. Tests must exercise the same contracts and adapters
that production uses; a mock custom protocol would test a system that does not ship.

### 4.1 Contracts and clients

- Every wire surface is an oRPC contract in `packages/contracts/**`, built with
  `@deployer/orpc-utils` (`standard`, `route`, `eventIterator`, `observable`, `streamed`,
  `standardDomainErrorContracts`). Tests import the contract object, not a hand-written
  router shape.
- Servers implement contracts with `@deployer/nest-effect` `procedure(...)` and
  `@Implement`; tests boot the real Nest module/controller where possible, or a
  `RPCHandler` over the same router.
- Clients are `createORPCClient` + `RPCLink` (HTTP), `@orpc/client/websocket` `RPCLink`
  (WS), or `OpenAPILink` where the surface is OpenAPI. Inside Effect, wrap with
  `createEffectClient`.
- Reuse `@deployer/service-client` and `@deployer/effect-orpc` (`handle`,
  `catchDomainErrors`) rather than re-implementing retries/deadlines/actor forwarding.

### 4.2 WebSocket: copy the mesh test, don't invent one

`packages/mesh/server/src/mesh-websocket.ts:117-272` is the reference server:
`RPCHandler`, `WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES })`,
credential at upgrade, per-call context, ping/pong, in-flight accounting, drain.

`packages/mesh/client/src/websocket-link.ts:46-116` is the reference client:
`RPCLink` with `connect`, `headers` from the per-call context, bounded `reconnect`.

The relay/CLI tunnel tests must reproduce these behaviors (not necessarily these exact
names):

```ts
// apps/cli/src/__tests__/harness/fake-relay.ts (shape)
import { WebSocket as NodeWebSocket } from 'ws'
import { RPCLink } from '@orpc/client/websocket'

const server = createServer((_req, res) => res.writeHead(404).end())
const gateway = attachRelayWebSocket({
    // generalized from attachMeshWebSocket
    server,
    path: '/relay/ws',
    router: relayRouter, // the real oRPC router under test
    verify: (credential) => credential === CLI_TOKEN,
    context: (_upgrade, call) => ({ headers: call.headers }),
    keepAliveMs: 50,
})
await listen(server)
const url = `ws://127.0.0.1:${port}/relay/ws`

const link = new RPCLink({
    connect: () =>
        Promise.resolve(
            new NodeWebSocket(url, {
                headers: { authorization: `Bearer ${CLI_TOKEN}` },
            }) as unknown as WebSocket
        ),
    reconnect: { enabled: true, maxAttempt: 3, delay: () => 10 },
})
```

Assertions copied from `mesh-websocket.spec.ts`:

- credential in the upgrade `Authorization` header, never a query parameter
  (`:97-112`);
- a unary call answers over the socket (`:136-144`);
- a stream yields over the same persistent connection (`:146-161`);
- many calls share one connection (`:163-174`);
- a peer that stops answering pings is dropped (`:206-215`);
- a frame over `MAX_FRAME_BYTES` (1 MiB) is rejected (`:377-387`);
- drain waits for in-flight calls, force-closes at the deadline, refuses new
  connections (`:440-540`).

Add relay-specific cases: resume a session after socket loss, replay from
`sequence`, duplicate `commandId` idempotency, typed close on expiry, and a second
browser/CLI policy.

### 4.3 Event iterators and SSE

- One-way progress uses `eventIterator`/`observable()` and travels as SSE over HTTP. Do
  not call it "two-way SSE"; commands are unary oRPC calls in the other direction.
- Tests consume the real `AsyncIterable` from the typed client; they do not parse raw
  `data:` lines unless they are testing the transport adapter itself.
- Replay model: the protocol's `eventId`/`sequence`
  (`packages/configurator-protocol/src/events.ts:6-14`) is the resume cursor. The setup
  stream's `seq` is per producer; the CLI adapter re-stamps a single monotonic sequence
  (`orchestration-stream.service.ts:359-385`) and must expose `eventId` stably.
- The existing SSE parser (`apps/setup/src/lib/setup/sse.ts:26-81`) and the TanStack
  accumulator (`packages/transport/orpc/src/observable/tanstack-query.ts:335-440`) are
  the model: a reconnect accumulates rather than resets, and dedupes by
  `(kind, stepId, seq)` / `eventId`.
- Tests must cover: split chunks, CRLF, comments/heartbeat, clean end vs drop, `done`
  event, `Last-Event-ID`/resume where the server supports it, and a replay that contains
  events the client already applied.

### 4.4 Reconnect and replay

Three layers, tested separately:

1. **Transport reconnect.** `RPCLink` reconnect attempts; a failed handshake rejects
   waiting calls; the link replaces an unhealthy connection. Test with a real server that
   closes the socket and a real `RPCLink` with `reconnect`.
2. **Session resume.** The CLI/relay session survives a socket drop; `session.resume`
   (or equivalent) returns the snapshot and the event backlog. Test the full
   close → reconnect → snapshot → events sequence.
3. **Client dedupe.** The UI/browser applies snapshot then only events after
   `snapshot.sequence`; a replayed event is ignored. Test with duplicate frames and a
   reconnect that replays history.

The hard requirement "cover WebSocket reconnect, stream replay, and SSE/event-iterator
behavior using the existing mesh websocket tests as a model" maps exactly to these three
layers; none may be tested with a `ws.on('message')` switch or a custom frame array.

### 4.5 CLI command execution

- Commander is the argument/UX layer. Every action runs an Effect program through the
  real `EffectHost`/`EffectRuntime`; tests boot the Nest application context and invoke
  the action, not just a bare function.
- Assert domain errors are mapped by the shared error mapper, not by a CLI-local
  `try/catch` that invents exit codes. The command boundary is the only `async` edge.
- Interruption: Ctrl-C/SIGINT must interrupt the Effect and close the session; test that
  no orphan operation is left and the exit code is the documented one.

### 4.6 What changes in existing tests

- Keep pure tests (`machine`, `sse`, `tasks`, `draft`, `claim`, `forward`, `verification`,
  protocol schema round-trips, provisioning parsing/redaction).
- Replace stub-`fetch` tests for anything that is a target oRPC surface with real
  `RPCLink`/`OpenAPILink` integration tests. The device-flow REST fake may stay.
- Keep `join-flow.integration.spec.ts` as the orchestrator integration model; add a
  transport-level test around it rather than a second orchestration test.
- Keep `prod-handover.sh` and `compose-start-order.test.sh`; they are the "Compose still
  works" proof.

---

## 5. Dual-mode impact (hard requirement)

The CLI must run in `production` (registry images + hosted setup/relay) and `local`
(locally built **production** images + local Compose setup) without forking the command
surface, protocol, or state machine. Tests are the proof.

### 5.1 Compose stacks still work unchanged

| Test                  | What it does                                                                                                                                                                                              | Pass condition                                                      | Docker daemon? |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------- |
| `compose-config`      | `docker compose -f docker-compose.prod.yml --profile all config -q`; same for `docker-compose.services.dev.yml`, `docker-compose.dev.yml`                                                                 | Exit 0, no warnings                                                 | No (CLI only)  |
| `compose-contract`    | Render each file to JSON, project a normalized shape (service names, image default, profiles, `depends_on`, healthcheck test/interval/retries, ports, volumes, networks), compare to a checked-in fixture | Exact match; a deliberate change updates the fixture in the same PR | No (CLI only)  |
| `compose-start-order` | Existing `scripts/__tests__/compose-start-order.test.sh`                                                                                                                                                  | Existing assertions + "no CLI-only service added"                   | No             |
| `dev-stack-smoke`     | `docker compose -f docker-compose.services.dev.yml up -d --wait`; probe `/health/ready` for every service; `down -v`                                                                                      | All healthy; no new mandatory service                               | Yes            |
| `prod-handover`       | Existing `scripts/e2e/prod-handover.sh --build`                                                                                                                                                           | Existing assertions pass with the CLI absent                        | Yes            |

**No CLI writes to Compose.** Add a test that runs `deployer start` with the compose
directory bind-mounted read-only (or a temp checkout marked read-only) and asserts:
success, no file mtime change, no `docker compose` config write, and a static grep of
`apps/cli` for Compose file writes. The CLI may _invoke_ `docker compose up`; it must not
edit the files or require new services.

**No new mandatory services.** The normalized fixture is the authority. If the CLI needs
a relay in local mode, it is optional: Compose must still boot without it, and the CLI
must fall back to the direct local session API.

### 5.2 First run, `production` (registry + hosted relay)

Tests:

1. **Fake registry + fake relay + fake setup UI** (host-only):
    - `DEPLOYER_ENV=production`, `DEPLOYER_IMAGE_SOURCE=registry`;
    - resolver reads the release manifest, pins digests, passes image refs to the
      orchestrator;
    - the fake image resolver asserts no local-build path and no `docker build` call;
    - fake relay asserts session creation and tunnel auth;
    - fake UI asserts the UI artifact version matches the CLI's required pair.
2. **Staging** (Docker + real registry/relay/CDN):
    - `scripts/e2e/cli-production.sh --registry <url> --relay <url>`;
    - asserts first-run online AC-1 and the relay can see only ciphertext for sealed
      fields.
3. **Structural wiring before the hosted side exists:** `production` may be
   non-functional, but it must fail at the first missing dependency with
   `production_not_configured`/`registry_unavailable`/`relay_unreachable`. It must not
   silently run a local build or a local relay.

Failure tests (see F26/F27): registry 401/404/429/timeout/digest mismatch/wrong arch;
relay unreachable/wrong protocol/TLS failure; UI artifact 404/protocol mismatch. Each
asserts the reason code, no fallback, and `status`/`doctor` reporting mode/source.

### 5.3 First run, `local` (locally built production images + local Compose setup)

Tests:

1. **Build the production Dockerfiles** with local tags:
   `Dockerfile.api.prod`, `Dockerfile.setup.prod`, `Dockerfile.dashboard.prod`,
   node-agent prod. Assert the images run with `NODE_ENV=production`, no source bind
   mounts, no dev entrypoint.
2. **Run the prod Compose stack** (`docker-compose.prod.yml`) with those tags; the
   `setup-prod` service defined by `common/setup/docker-compose.config.prod.yml` is the
   local wizard; the orchestrator is local; no hosted calls.
3. **CLI local mode** points at the local setup UI and local session API; relay is
   absent or a local relay.
4. **Assert:** `status --json` reports `mode=local`, `imageSource=local-build`,
   artifact paths/digests; `doctor` shows no hosted dependency; setup exits 0 after
   completion; `setup.<host>` answers the done page; Compose files unchanged.
5. **Offline proof:** run with a network namespace/hosts block that makes the registry
   and hosted relay unreachable; the run still succeeds.

### 5.4 Registry-unavailable production failure tests

| Case                                 | Fake registry behavior        | Expected error               | Assertion                                                                                       |
| ------------------------------------ | ----------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------- |
| DNS/connection refused               | close listener                | `registry_unavailable`       | bounded retry, clear next step, no build                                                        |
| Auth                                 | 401 + `WWW-Authenticate`      | `registry_unauthorized`      | no credential in log; no fallback                                                               |
| Missing tag                          | 404 manifest                  | `artifact_not_found`         | names image/tag; no local tag reuse                                                             |
| Digest mismatch                      | 200 with wrong digest         | `artifact_digest_mismatch`   | refuse image; no stack start                                                                    |
| Truncated blob                       | partial body                  | `artifact_integrity_failed`  | retry once, then fail                                                                           |
| Rate limit                           | 429 + `Retry-After`           | `registry_rate_limited`      | backoff, no busy loop                                                                           |
| Wrong arch                           | manifest for another platform | `artifact_platform_mismatch` | fail before pull                                                                                |
| Registry returns a different version | tag moved                     | `artifact_version_mismatch`  | pin by digest, refuse                                                                           |
| Local image already present          | registry down                 | `registry_unavailable`       | do **not** silently use the local image in production (only an explicit, reported override may) |

The last row is the subtle one: a production node with a stale local image must not
"work by accident". The resolver records `source=registry` and refuses to satisfy it from
the local daemon unless the operator explicitly opts into a local fallback (which would
be a different, reported mode).

### 5.5 CI separation

| Tier           | Jobs                                                                                                                                                      | Docker        | Frequency       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------------- |
| Host-only      | `checks`, `unit`, `integration-host`, `infra` (config), `secrets`                                                                                         | No daemon     | Every PR        |
| Compose/Docker | `e2e-dev-stack`, `e2e-prod-build`, `e2e-cli-local`, `e2e-cli-local-prod-images`, `e2e-join`, `e2e-restart`, `e2e-upgrade`, `e2e-reconnect`, `e2e-sealing` | Yes           | Nightly + label |
| Hosted         | `e2e-cli-production` (staging relay/registry/CDN)                                                                                                         | Yes + staging | Manual/release  |

`docker compose config -q` needs the Compose CLI but not a running daemon, so it belongs
to the host-only tier. Everything that starts a container is in the Docker tier.

### 5.6 Mode reporting acceptance

`deployer status --json` and `deployer doctor --json` must include:

```json
{
    "mode": "production",
    "imageSource": "registry",
    "relay": { "configured": true, "reachable": true, "url": "wss://…" },
    "setup": { "transport": "hosted-relay", "uiVersion": "34-1" },
    "artifacts": [
        { "name": "svc-bff", "source": "registry", "digest": "sha256:…" }
    ],
    "versions": { "build": "34.2.7", "ui": "34-1", "protocol": 4 }
}
```

The JSON above is illustrative; the actual protocol value is read from
`PROTOCOL_VERSION`, never hardcoded in a test. Local mode reports `mode=local`,
`imageSource=local-build`, `setup.transport=local-compose` and local paths/digests. A
status that cannot name the mode/source is a test failure.

---

## 6. Contracts and schemas

### 6.1 Telemetry context and headers

```ts
// packages/contracts/entities/src/entities/telemetry/context.schema.ts
export const telemetryContextSchema = z.object({
    traceId: z.string().regex(/^[0-9a-f]{32}$/),
    spanId: z.string().regex(/^[0-9a-f]{16}$/),
    supportCode: z.string().regex(/^DEP-[A-Z0-9]{4}-[A-Z0-9]{4}$/),
    requestId: z.uuid().optional(),
    sessionId: z.string().optional(),
    cliInstanceId: z.string().optional(),
    browserSessionId: z.string().optional(),
    operationId: z.string().optional(),
    revision: z.number().int().nonnegative().optional(),
    commandId: z.string().optional(),
    eventId: z.string().optional(),
    sequence: z.number().int().nonnegative().optional(),
    nodeId: z.uuid().optional(),
    deploymentId: z.string().optional(),
    buildVersion: z.string(),
    uiVersion: z.string().optional(),
    protocolVersion: z.number().int(),
    mode: z.enum(['production', 'local']),
})

export const telemetryHeadersSchema = z.object({
    traceparent: z.string().optional(),
    tracestate: z.string().optional(),
    'x-request-id': z.string().optional(),
    'x-deployer-session-id': z.string().optional(),
    'x-deployer-cli-instance': z.string().optional(),
    'x-deployer-operation-id': z.string().optional(),
    'x-deployer-revision': z.coerce.number().int().nonnegative().optional(),
    'x-deployer-command-id': z.string().optional(),
    'x-deployer-support-code': z.string().optional(),
    'x-deployer-mode': z.enum(['production', 'local']).optional(),
})
```

Headers are parsed at the edge into the typed context. Unknown `x-deployer-*` headers
are ignored, never trusted.

### 6.2 Protocol metadata (recommendation to report 06)

The product contract should add, without changing semantics:

```ts
const eventMetaSchema = z.object({
    traceId: z.string().optional(),
    supportCode: z.string().optional(),
    emittedAt: z.string().datetime().optional(),
    producer: z.enum(['cli', 'orchestrator', 'relay']).optional(),
})

// on the envelope
const envelope = {
    eventId: z.string(),
    sequence: z.number().int().nonnegative(),
    meta: eventMetaSchema.optional(),
}

// on every command
const commandEnvelope = {
    commandId: z.string(), // required; dedupe key
    revision: z.number().int().nonnegative(),
}
```

`commandId` is non-negotiable: without it, "at-most-once commands" (doc 03 §3.7) cannot
be implemented or tested. `meta` is additive and optional; clients that ignore it still
work. If report 06 chooses a different envelope, the test contract is: every command has
a stable id, every event has a stable id and monotonic sequence, and a reconnect can
resume without re-applying.

### 6.3 Error codes

A closed enum shared by the CLI, relay, setup and orchestrator. The UI shows
`code`/`message`/`supportCode`; logs add the internal cause.

```ts
export const deployerErrorCodeSchema = z.enum([
    // connectivity / session
    'relay_unreachable',
    'relay_tls_failed',
    'relay_rejected_protocol',
    'protocol_mismatch',
    'token_expired',
    'session_not_found',
    'session_expired',
    'session_conflict',
    'pairing_invalid',
    'pairing_expired',
    'pairing_rate_limited',
    'tunnel_dropped',
    'tunnel_backpressure',
    // orchestrator / setup
    'orchestrator_unreachable',
    'orchestrator_not_ready',
    'node_config_unreadable',
    'validation_failed',
    'apply_conflict',
    'apply_cancelled',
    'apply_interrupted',
    'apply_failed',
    'db_unavailable',
    'migration_failed',
    'admin_seed_failed',
    'api_not_ready',
    'ingress_swap_failed',
    'handover_failed',
    // versions / artifacts
    'version_mismatch',
    'protocol_unsupported',
    'ui_artifact_missing',
    'artifact_resolve_failed',
    'artifact_not_found',
    'artifact_digest_mismatch',
    'artifact_integrity_failed',
    'artifact_platform_mismatch',
    'artifact_version_mismatch',
    'registry_unavailable',
    'registry_unauthorized',
    'registry_rate_limited',
    'local_build_failed',
    'production_not_configured',
    // secrets
    'sealed_payload_invalid',
    'sealed_payload_expired',
    'secret_prompt_declined',
    // upgrade
    'upgrade_failed',
    'rollback_failed',
    // generic
    'internal_error',
])
```

Mapping to exit codes stays report 01/03's authority: `3` configuration required, `4`
platform unhealthy, `5` engine/dependency unavailable, `6` auth required; new artifact
and version errors default to `5` unless report 01 says otherwise.

### 6.4 Metric constants and label allowlist

```ts
export const METRIC_LABELS = {
    mode: ['production', 'local'],
    phase: [
        'awaiting',
        'clustering',
        'collecting',
        'launching',
        'provisioning',
        'handover',
        'ready',
        'failed',
    ],
    relayState: [
        'created',
        'cli-connected',
        'browser-paired',
        'active',
        'implementing',
        'complete',
        'expired',
        'closed',
    ],
    outcome: ['ok', 'failed', 'cancelled', 'timeout', 'rejected'],
    side: ['cli', 'browser'],
    direction: ['in', 'out'],
    frameType: ['command', 'event', 'snapshot', 'ping', 'pong', 'ack', 'error'],
    source: ['registry', 'local-build'],
    artifactReason: [
        'unavailable',
        'unauthorized',
        'not_found',
        'digest_mismatch',
        'integrity',
        'platform_mismatch',
        'rate_limited',
    ],
    step: [
        'resolve',
        'validate',
        'cluster',
        'provision',
        'install',
        'migrate',
        'seed',
        'handover',
        'ingress',
        'verify',
        // provisioning step ids are a bounded set owned by the orchestrator
        'provision_database',
        'ensure_empty',
        'run_migrations',
        'seed_initial_data',
        'register_node',
        'finalize',
    ],
} as const
```

The metrics registry exposes `assertLabels(metric, labels)` and throws in tests on a
non-allowlisted key/value. Production clamps and increments
`deployer_telemetry_rejected_labels_total{metric}` rather than creating a series.

### 6.5 Support bundle schema

```ts
export const supportBundleManifestSchema = z.object({
    createdAt: z.string().datetime(),
    supportCode: z.string(),
    traceId: z.string(),
    sessionId: z.string().optional(),
    nodeId: z.uuid().optional(),
    mode: z.enum(['production', 'local']),
    buildVersion: z.string(),
    uiVersion: z.string().optional(),
    protocolVersion: z.number().int(),
    files: z.array(
        z.object({
            path: z.string(),
            bytes: z.number().int(),
            redacted: z.boolean(),
            sha256: z.string(),
        })
    ),
    redaction: z.object({
        fields: z.array(z.string()),
        rules: z.array(z.string()),
        canaryScan: z.enum(['clean', 'failed', 'not_run']),
    }),
})
```

Bundle contents are allowlisted, not collected by directory glob: `status.json`,
`doctor.json`, redacted `node_config.json`, last 2,000 CLI log lines, last 500
orchestrator log lines, session metadata (ids/timestamps only), version manifest, Docker
`info`/`service ls`, normalized Compose config. No `.env`, no credentials file, no DB
dump, no container env, no payload bodies.

---

## 7. Module/file layout

| Path                                                                                     | Purpose                                                                 |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `packages/telemetry/src/context.ts`                                                      | `TelemetryContext`, support code, header parse/serialize, `traceparent` |
| `packages/telemetry/src/log.ts`                                                          | Structured logger, schema validation, field allowlist, `msg` templating |
| `packages/telemetry/src/redact.ts`                                                       | `redactSecrets`, URL/query/userinfo scrub, field deny list, fingerprint |
| `packages/telemetry/src/metrics.ts`                                                      | Counter/gauge/histogram registry, label guard, Prometheus text renderer |
| `packages/telemetry/src/otel.ts`                                                         | Tracer provider, sampler, span helpers, async links                     |
| `packages/telemetry/src/support.ts`                                                      | Support bundle builder, manifest, redaction report, canary scan         |
| `packages/telemetry/src/index.ts`                                                        | Public exports; no Nest dependency                                      |
| `packages/telemetry/src/*.spec.ts`                                                       | Redaction property tests, schema, label guard, support code             |
| `packages/contracts/entities/src/entities/telemetry/context.schema.ts`                   | Context/headers (shared by all apps)                                    |
| `packages/contracts/entities/src/entities/telemetry/log.schema.ts`                       | Log record + event taxonomy                                             |
| `packages/contracts/entities/src/entities/telemetry/error-codes.ts`                      | Closed error enum                                                       |
| `packages/contracts/entities/src/entities/telemetry/support-bundle.schema.ts`            | Bundle manifest                                                         |
| `apps/cli/src/telemetry/context.ts`                                                      | CLI instance id, mode/build version, context factory                    |
| `apps/cli/src/telemetry/logger.ts`                                                       | JSON logger + rotating file sink                                        |
| `apps/cli/src/telemetry/metrics.ts`                                                      | Local counters exposed in `status --json`                               |
| `apps/cli/src/telemetry/support-bundle.ts`                                               | Collection + redaction + tar                                            |
| `apps/cli/src/session/{client.ts,events.ts}`                                             | Local session adapter (report 09 owns the contract)                     |
| `apps/cli/src/relay/{tunnel.ts,reconnect.ts}`                                            | Tunnel client (report 08 owns the behavior)                             |
| `apps/cli/src/__tests__/unit/**`                                                         | Command handlers, telemetry, resolver                                   |
| `apps/cli/src/__tests__/integration/**`                                                  | CLI Nest context + fake relay/orchestrator                              |
| `apps/cli/src/__tests__/harness/**`                                                      | Fake registry/relay/UI/orchestrator/device-flow/fault-proxy/sink/clock  |
| `apps/relay/src/telemetry/{metrics.ts,tracing.ts}`                                       | Relay metrics and spans (report 07 owns the app)                        |
| `apps/relay/src/e2e/{session,reconnect,backpressure}.e2e-spec.ts`                        | Relay transport E2E                                                     |
| `apps/setup/src/lib/telemetry/{client.ts,redact.ts}`                                     | UI counters and error rendering                                         |
| `apps/setup/e2e/**`                                                                      | Playwright acceptance (browser matrix, refresh, reconnect)              |
| `apps/api/tier/orchestrator/src/modules/setup-observability/setup-metrics.service.ts`    | Phase/apply/handover metrics                                            |
| `apps/api/tier/orchestrator/src/modules/setup-observability/setup-tracing.ts`            | Spans around phase/cluster/install/handover                             |
| `apps/api/tier/orchestrator/src/modules/setup-observability/support-snapshot.service.ts` | Redacted state snapshot for support                                     |
| `apps/api/tier/orchestrator/src/modules/setup-observability/__tests__/**`                | Metric/span/redaction tests                                             |
| `scripts/e2e/cli-local.sh`                                                               | Local first-run                                                         |
| `scripts/e2e/cli-local-prod-images.sh`                                                   | Local mode with production images                                       |
| `scripts/e2e/cli-production.sh`                                                          | Online first-run (fake/staging)                                         |
| `scripts/e2e/join.sh`                                                                    | Join                                                                    |
| `scripts/e2e/restart.sh`                                                                 | Restart                                                                 |
| `scripts/e2e/upgrade.sh`                                                                 | Upgrade                                                                 |
| `scripts/e2e/reconnect.sh`                                                               | Reconnect/fault proxy                                                   |
| `scripts/e2e/sealing.sh`                                                                 | Secret sealing                                                          |
| `scripts/__tests__/compose-contract.test.sh`                                             | Normalized Compose snapshot                                             |
| `scripts/__tests__/telemetry-leak.test.sh`                                               | Canary scan over fixtures/bundles                                       |
| `tooling/config-vitest/src/cli.ts`                                                       | CLI unit/integration projects (SWC decorators, no Postgres)             |

The existing `apps/setup` pure tests stay where they are. The existing
`apps/api/shared/src/e2e-harness` stays for tier services; the CLI integration project
must not import its Testcontainers global setup.

---

## 8. Configuration/env

| Variable                         | Default                           | Production           | Local                          | Owner |
| -------------------------------- | --------------------------------- | -------------------- | ------------------------------ | ----- |
| `DEPLOYER_ENV`                   | `production`                      | `production`         | `local`                        | 12    |
| `DEPLOYER_IMAGE_SOURCE`          | follows `DEPLOYER_ENV`            | `registry`           | `local-build`                  | 11/12 |
| `DEPLOYER_REGISTRY_URL`          | unset                             | required             | ignored                        | 11    |
| `DEPLOYER_REGISTRY_AUTH_FILE`    | unset                             | `0600` file or stdin | ignored                        | 11/13 |
| `DEPLOYER_RELEASE_MANIFEST`      | unset                             | URL/path             | path to local manifest         | 11    |
| `DEPLOYER_RELEASE_CHANNEL`       | `stable`                          | `stable`             | `dev`                          | 11    |
| `DEPLOYER_RELAY_URL`             | unset                             | required `wss://…`   | ignored (optional local relay) | 07/12 |
| `DEPLOYER_SETUP_UI_URL`          | unset                             | hosted URL           | local Compose URL              | 05/12 |
| `DEPLOYER_SETUP_UI_VERSION`      | resolved                          | pinned by manifest   | local tag                      | 11    |
| `DEPLOYER_SESSION_API_URL`       | `http://127.0.0.1:3100`           | local                | local                          | 09    |
| `DEPLOYER_ORCHESTRATOR_URL`      | `http://127.0.0.1:3100`           | local                | local                          | 09    |
| `DEPLOYER_TELEMETRY`             | `local`                           | `local` or `otlp`    | `local`                        | 15    |
| `DEPLOYER_TELEMETRY_ENDPOINT`    | unset                             | OTLP URL if `otlp`   | optional                       | 15    |
| `DEPLOYER_TELEMETRY_SAMPLE_RATE` | `1.0` setup, `0.1` client         | same                 | `1.0`                          | 15    |
| `DEPLOYER_LOG_LEVEL`             | `info`                            | `info`               | `debug`                        | 15    |
| `DEPLOYER_LOG_FORMAT`            | `pretty` on TTY, `json` otherwise | `json`               | `pretty`                       | 15    |
| `DEPLOYER_LOG_FILE`              | `~/.local/state/deployer/cli.log` | same                 | same                           | 15    |
| `DEPLOYER_LOG_MAX_BYTES`         | `10485760`                        | same                 | same                           | 15    |
| `DEPLOYER_LOG_STACKS`            | `0`                               | `0`                  | `1`                            | 15    |
| `DEPLOYER_SUPPORT_BUNDLE_DIR`    | `~/.local/state/deployer/support` | same                 | same                           | 15    |
| `RELAY_PORT`                     | `8080`                            | required             | —                              | 07    |
| `RELAY_PUBLIC_URL`               | unset                             | required             | —                              | 07    |
| `RELAY_SESSION_STORE_URL`        | unset                             | required             | —                              | 07    |
| `RELAY_SESSION_IDLE_TTL_MS`      | `600000`                          | same                 | —                              | 07    |
| `RELAY_SESSION_MAX_TTL_MS`       | `7200000`                         | same                 | —                              | 07    |
| `RELAY_PAIRING_TTL_MS`           | `600000`                          | same                 | —                              | 07    |
| `RELAY_MAX_FRAME_BYTES`          | `1048576`                         | same                 | —                              | 07    |
| `RELAY_MAX_SESSIONS_PER_IP`      | `20`                              | same                 | —                              | 07    |
| `RELAY_METRICS_PORT`             | `9090`                            | same                 | —                              | 15    |
| `RELAY_OTLP_ENDPOINT`            | unset                             | required for traces  | —                              | 15    |
| `DEPLOYER_FAULT`                 | unset                             | **rejected**         | dev/test only                  | 15    |

**Precedence:** CLI flag > environment > credentials/config file > default. A flag that
overrides a mode must be explicit (`--mode local`, `--image-source registry`) and printed
in `status`. Secrets never travel in argv; the registry auth and telemetry token are read
from a `0600` file or stdin.

**Cross-mode rules:**

- `production` never reads `DEPLOYER_IMAGE_SOURCE=local-build` unless the operator
  explicitly passes it as a verification override; the run is then reported as
  `mode=production, imageSource=local-build, verified=false` and does not claim a real
  install.
- `local` never contacts the registry or hosted relay. If `DEPLOYER_IMAGE_SOURCE=registry`
  is explicitly set for a local registry test, it is allowed but warned and reported.
- `DEPLOYER_ENV` wins over `NODE_ENV` for _product_ mode; `NODE_ENV` still controls
  framework runtime (`production` vs `development`).
- The setup container keeps its six existing keys
  (`apps/setup/src/lib/env.ts`); telemetry adds only optional keys and must not require
  them.

**Fault injection:** `DEPLOYER_FAULT` is compiled into test builds only or guarded by
`NODE_ENV !== 'production'`; a production build that sees it refuses to start. Tests use
the harnesses directly, so the env is a convenience for local drills, not the primary
mechanism.

---

## 9. Failure modes (operator-facing)

### 9.1 Injection matrix

See §3.5 for the full F1–F45 matrix. The eleven required faults are F1–F3 (relay),
F4 (WS drop), F5 (CLI kill), F7 (browser refresh), F9 (orchestrator restart), F11
(ingress swap), F12–F14 (DB), F15–F16 (version), F17–F18 (duplicate frames), F19 (slow
consumer) and F20 (expired session).

### 9.2 What the operator sees

| Failure                 | CLI / operator                                                   | Browser                                       | Support evidence                                             | Recovery                                   |
| ----------------------- | ---------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------ |
| Relay unreachable       | `relay_unreachable` + retry count; local apply may continue      | "Cannot reach the setup session"              | `tunnel.reconnect_scheduled`, trace to relay                 | Retry; check DNS/TLS; `doctor`             |
| WS drop mid-apply       | `tunnel_dropped` (warn); apply continues                         | "Reconnecting to the node"                    | `relay.frame` gap + replay counter                           | Automatic; snapshot on reconnect           |
| CLI killed              | Shell exits; node status `PROVISIONING` or `FAILED`              | "Node disconnected"                           | Last operation state + provisioning logs                     | Restart `deployer start`; operation lookup |
| Browser refresh         | No CLI impact                                                    | Reloads, restores snapshot                    | `relay.replay` counter                                       | Automatic                                  |
| Orchestrator restart    | `orchestrator_unreachable`/`apply_interrupted`                   | "Node restarted, retrying"                    | Phase + container/service events                             | Retry; idempotent                          |
| Ingress swap            | Step `promote_ingress`; may show a brief reconnect in local mode | Reconnect or no drop (hosted)                 | `ingress_swap_duration_seconds`                              | Automatic; retry handover                  |
| DB failure              | `db_unavailable`/`migration_failed` + step                       | Failure with reason + support code            | `deployer_setup_provisioning_failures_total{step}` + DB probe | Fix DB; retry                             |
| Version mismatch        | `version_mismatch` + three versions                              | "Update the CLI" or "UI incompatible"         | `artifact/version` fields                                    | Install matching build/UI                  |
| Duplicate frames        | No visible duplicate; maybe a dedupe debug line                  | One step/log                                  | `command.deduped`, replay counter                            | None needed                                |
| Slow consumer           | Backpressure warning; command may be rejected                    | Progress pauses; resyncs                      | Queue depth/backpressure metrics                             | Retry command; snapshot                    |
| Expired session         | `session_expired`; local state kept                              | "Session expired; run `deployer start` again" | Relay close reason                                           | New session                                |
| Registry unavailable    | `registry_unavailable` + image/tag; no fallback                  | Wizard cannot start (production)              | `artifact_resolve_total{outcome}`                            | Restore registry/auth; retry               |
| Sealed payload invalid  | `sealed_payload_invalid`/`expired`                               | Re-prompt the field                           | `secret.*` event, no value                                   | Re-pair/re-prompt                          |
| Telemetry exporter down | A single warn; commands unaffected                               | Unaffected                                    | Local buffer/`doctor`                                        | Fix collector or set `local`               |

The CLI's human output always includes: what failed, which step/phase, whether it is
retryable, the support code, and the next command. It never prints a stack trace unless
`DEPLOYER_LOG_STACKS=1` (local debug) and never prints a secret.

### 9.3 What support can collect

`deployer support bundle` (new, report 01 owns the command surface) produces a
`tar.gz` with:

- `manifest.json` (schema in §6.5) and `redaction-report.json`;
- `status.json`, `doctor.json`, redacted `node_config.json`;
- last 2,000 CLI log lines, last 500 orchestrator log lines (both redacted);
- session metadata (ids, timestamps, states, versions) — no payloads;
- Docker/swarm info (`docker info`, `docker service ls`, normalized Compose config);
- the three versions and the resolved artifact digests;
- a `canaryScan` result.

It does **not** include: `.env`, credentials file, DB dump, container env, payload
bodies, sealed ciphertext, or raw browser form data. Support can also look up the
`support_code` in the hosted telemetry backend (trace + session timeline) with the
operator's permission; the relay's support view shows frame metadata only.

---

## 10. Security

### 10.1 Telemetry threat model

| Threat                        | Vector                                      | Mitigation                                                               | Test                                     |
| ----------------------------- | ------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------- |
| Secret in logs/traces         | ad-hoc formatting, error echo, payload dump | field deny list + known-value redaction + sink re-redaction + canary     | `telemetry-leak.test.sh`, property tests |
| Secret in metrics             | high-cardinality label/value                | closed label allowlist; reject/clamp; no payload in labels               | label-guard unit test                    |
| Secret in support bundle      | collecting `.env`/env/DB                    | allowlisted files + collection-time redaction + canary scan              | bundle fixture test                      |
| Relay reads sealed fields     | TLS terminates at relay                     | seal to ephemeral CLI key; relay logs ciphertext metadata only           | sealing E2E                              |
| Relay reads non-sealed fields | relay is a TLS endpoint                     | classify fields; non-secrets may be visible; document in UI              | review + test                            |
| Log injection                 | untrusted hostname/message                  | JSON encoding, field limits, no string interpolation                     | fuzz/property test                       |
| Trace spoofing                | forged `traceparent`                        | validate format; never use for auth; new span id                         | unit test                                |
| Metric cardinality DoS        | malicious label values                      | allowlist; clamp; alert                                                  | F44                                      |
| Telemetry endpoint abuse      | unauthenticated OTLP/UI counters            | session credential or mTLS; rate limit; batch cap                        | integration                              |
| PII in logs                   | email/name in messages                      | allowlist; hash/redact where not needed                                  | review + canary                          |
| Claim/pair leak               | query string, Referer, access log           | fragment for browser secret; path-only logs; exchange to HttpOnly cookie | F45 + browser test                       |
| Support bundle exfiltration   | operator shares bundle                      | passphrase option; short retention; no secrets by construction           | manual drill                             |

### 10.2 What the relay can see

The relay terminates TLS, so it can see every non-sealed application frame. It must:

- route `configuration.*`/`implementation.*` frames without interpreting payloads;
- log only `type`, `direction`, byte size, session id, sequence, trace id, outcome;
- never log a `configuration.update` body, a `sealed` body, or a field value;
- expose a support view of frame metadata, not payloads;
- hold no platform credential and no route to `/orchestrator/*`
  (`docs/architecture/15-configurator.md:13-23`).

The browser must warn (in the UI) that fields not explicitly sealed are visible to the
hosted relay. The recommended default is to seal every credential field; non-secret
fields (hostnames, sizes, provider names) may travel normally.

### 10.3 No-secret-leakage verification

A sentinel secret (e.g. `CANARY-7f3a…`) is generated per E2E run and placed in every
secret field. The test greps:

- relay logs/traces/metrics (captured by the fake collector);
- CLI logs and support bundle;
- orchestrator logs and in-process provisioning output;
- browser event payloads and snapshots;
- `node_config` and any generated Compose env (excluding the credential file itself).

Any hit fails the run. The same scan runs on captured fixtures in `telemetry-leak.test.sh`
on every PR, without Docker.

---

## 11. Migration/rollout

| Phase | Change                                                                                                                        | Test gate                                      | Deletion                                                                                    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 0     | Add `packages/telemetry` + correlation/redaction + log schema; instrument existing setup/orchestrator without behavior change | unit + telemetry leak                          | none                                                                                        |
| 1     | CLI Nest/Effect app + local session + local mode; fake relay/orchestrator integration; local Compose E2E                      | AC-2, AC-4, AC-8                               | old direct-HTTP CLI helpers after client-mode parity                                        |
| 2     | Relay + tunnel + hosted UI (staging); production mode structurally wired; failure matrix for relay/WS/expiry                  | AC-1 (staging), AC-3, AC-6, AC-7               | none yet                                                                                    |
| 3     | Registry default; artifact resolver + failure tests; production first-run                                                     | AC-1, AC-5, AC-9                               | `DEPLOYER_*_IMAGE`-only scheduling as the default (keep local override)                     |
| 4     | Delete the old setup proxy path / contracts only after Gate E                                                                 | full AC matrix + upgrade from previous release | `apps/setup` server routes, `/setup/*` proxy, unused protocol schemas, old CLI REST helpers |

**What proves a replacement before deletion:**

- `apps/setup` route handlers / `src/proxy.ts`: first-run local + online E2E, restart,
  and an upgrade from the previous release. The Compose stack still boots without the
  CLI (`prod-handover.sh`), and the setup service is still a valid Compose service.
- `/setup/*` orchestrator surface: the local session contract serves the same decisions;
  first-run/join/restart E2E pass with the new path and the old path disabled.
- `SetupGateService`/`/setup/health`: only after the orchestrator's gate semantics are
  covered by the node-status/CLI tests; do not delete while Compose still gates on it.
- `packages/configurator-protocol` schemas: only after report 06's contracts are the
  single source and the CLI/UI both import them; the protocol tests move with the schema.
- Old CLI `fetch` helpers: after every client-mode command has a typed oRPC contract test
  and the old tests are deleted, not kept as a second path.

**Backward compatibility:** the old `apps/setup` and the Compose `depends_on` graph keep
working through Phases 0–3. The new CLI must not require edits to
`docker-compose.prod.yml`, `docker-compose.dev.yml`, `docker-compose.services.dev.yml`,
or `common/**` (`00-shared-brief.md:36-53`). The transition is additive until Gate E.

---

## 12. Open questions

| #   | Question                                                              | Recommendation                                                                                                                             |
| --- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Is CLI telemetry opt-in or opt-out?                                   | Default `local` (no export); hosted relay/orchestrator always server-side. Export requires explicit `DEPLOYER_TELEMETRY=otlp` and consent. |
| 2   | Should the browser send `traceparent`?                                | Yes, for correlation; never trust it for auth. The relay generates its own span and links the CLI apply.                                   |
| 3   | One `state` field or three?                                           | Three distinct fields: `relay_state`, `setup_phase`, `ui_phase`. A single enum will lie on dashboards.                                     |
| 4   | Should `support_code` encode the session id?                          | No. Derive from the trace id only; support looks up the mapping server-side.                                                               |
| 5   | Is `DEPLOYER_FAULT` acceptable in production builds?                  | No. Test builds only, or compiled out. Use harnesses for tests.                                                                            |
| 6   | Compose contract snapshot: full config hash or normalized projection? | Normalized projection. A full hash is brittle across Docker versions and env defaults.                                                     |
| 7   | Fake registry or real `registry:2` in CI?                             | Both: fake for host-only integration/failure tests; real container for nightly E2E pull path.                                              |
| 8   | Where do local metrics live?                                          | In `status --json`/`doctor --json` and an optional local `/metrics`; no Prometheus dependency for `deployer start`.                        |
| 9   | Playwright for the setup UI?                                          | Yes for acceptance (refresh, reconnect, sealing, browser matrix); keep pure reducers for logic.                                            |
| 10  | Log/trace retention?                                                  | Logs 14d, traces 7d, audit 90d; operator-configurable. Support bundle is point-in-time and short-lived.                                    |
| 11  | `local` vs `dev` naming?                                              | One product mode `local`; `dev` is a Compose profile/runtime detail, not a second mode. Report 12 should confirm.                          |
| 12  | May `production` be shipped structurally wired but non-functional?    | Yes, if it fails fast with `production_not_configured`/`registry_unavailable` and never silently falls back. Gate D makes it functional.   |
| 13  | One relay per region or one global?                                   | Report 07 decides; telemetry must label `region` and SLOs must be per-region.                                                              |
| 14  | Should the relay persist sessions across restarts?                    | Yes for the absolute TTL; otherwise a relay deploy drops every onboarding. Test F35.                                                       |
| 15  | How is a second browser/CLI handled?                                  | Explicit policy (reject or transfer) and an audit event; never silent eviction. Test F22/F23.                                              |
| 16  | Do we instrument the setup UI with a third-party RUM?                 | No. First-party counters only, session-scoped, no form values.                                                                             |

---

## 13. References

### Documents

- `docs/architecture/cli-online/00-shared-brief.md` — deployment modes (`:26-57`), stack
  reuse/transport (`:59-120`), constraints (`:122-147`), report format (`:184+`).
- `docs/architecture/03-configurator-protocol.md` — messages (`:116-146`), revisions
  (`:148-171`), delivery (`:173-184`), snapshot (`:186-200`), lifecycle (`:202-216`),
  threat model (`:243-255`).
- `docs/architecture/15-configurator.md` — split (`:8-23`), lifecycle (`:52-71`), pairing
  (`:73-81`), capabilities (`:83-94`), versions (`:96-124`), secrets (`:125-138`),
  setup ownership (`:147-175`).
- `docs/architecture/02-cli-onboarding.md` — status (`:30-73`), first run (`:140-200`).
- `docs/architecture/11-cli-as-a-client.md` — diagnostics (`:135-167`), exit codes
  (`:169-181`).
- `docs/architecture/13-readiness-and-preflight.md` — checks/streaming (`:35-211`).
- `docs/architecture/14-orchestrator.md` — phases/gate (`:100-160`).
- `docs/architecture/08-boot-sequences.md` — worked first-run/restart/degraded/doctor/
  upgrade sequences.
- `apps/api/docs/e2e-testing.md` — e2e harness and opt-in (`:24-31`, `:83-122`).

### Code

- `packages/configurator-protocol/src/{commands,events,channel,version}.ts`,
  `src/protocol.spec.ts`.
- `apps/setup/src/lib/setup/{machine,sse,tasks,draft,surface,verification,use-setup-stream}.ts`
  and their specs; `apps/setup/src/lib/server/{claim,forward,boot,origin,claim-runtime}.ts`;
  `apps/setup/src/proxy.ts`; `apps/setup/src/app/setup/[[...path]]/route.ts`.
- `apps/cli/src/{main,commands,api,device-flow,credentials}.ts`,
  `src/__tests__/{device-flow,credentials,mesh}.spec.ts`.
- `apps/api/tier/orchestrator/src/modules/setup-health/{setup-phase.service.ts,setup-phase.types.ts,setup-readiness.indicator.ts}`.
- `apps/api/tier/orchestrator/src/modules/setup-progress/services/orchestration-stream.service.ts`
  (`:44-45`, `:156-160`, `:232-246`, `:291-317`, `:327-340`, `:359-385`, `:395-442`).
- `apps/api/tier/orchestrator/src/modules/setup-wizard/{wizard-stream.service.ts,wizard-upstream.service.ts,setup-gate.service.ts}`.
- `apps/api/tier/orchestrator/src/modules/setup-handover/services/{handover-orchestrator.service.ts,api-readiness-watcher.service.ts}`;
  `setup-handover/join-flow.integration.spec.ts`.
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job/{install-job.service.ts,install-job.redact.ts,install-job.timeline.ts}`
  and specs.
- `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.ts`.
- `apps/api/tier/orchestrator/src/modules/orchestrator/{phase-runner.ts,orchestrator.service.ts}`.
- `apps/api/shared/src/server/health/{health-registry.service.ts,health-transition-subscriber.ts,types.ts}`;
  `src/server/{service-health.ts,preflight/preflight.service.ts,bootstrap.ts}`;
  `src/core/middlewares/{access-log.edge.ts,internal-error/request-context.edge.ts}`.
- `apps/api/tier/node-agent/src/observability/{node-metrics.service.ts,metrics.controller.ts}`.
- `packages/mesh/server/src/{mesh-websocket.ts,mesh-websocket.spec.ts}`;
  `packages/mesh/client/src/websocket-link.ts`.
- `packages/transport/orpc/src/observable/tanstack-query.ts` (`:335-440`).
- `packages/contracts/entities/src/entities/setup/index.ts` (`:77-88`, `:178-182`,
  `:323-342`); `packages/contracts/bff/modules/setup/app.contract.ts`.
- `tooling/config-vitest/src/{service.ts,index.ts}`; root `vitest.config.mts`.
- `.github/workflows/ci.yml` (`:24-46`, `:58-101`, `:139-152`).
- `scripts/e2e/prod-handover.sh` (`:1-38`, `:221-307`);
  `scripts/__tests__/{compose-start-order.test.sh,phase1-scripts.test.sh}`;
  `infra/docker/compose/docker-compose.prod.yml`,
  `docker-compose.services.dev.yml`, `common/setup/docker-compose.config.{dev,prod}.yml`.
- `scripts/install.sh` (`:402-430`) — the current operator-facing claim/support text.
