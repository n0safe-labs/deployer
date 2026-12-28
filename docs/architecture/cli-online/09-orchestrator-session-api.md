# 09 — Orchestrator Session API (local configurator session)

> **Agent:** 09
> **Scope:** the local oRPC surface the CLI consumes and adapts to the configurator
> protocol: session lifecycle, snapshot, configuration revisions, validation,
> apply/cancel, event iterators, claim/bootstrap handshake, health. Host process,
> endpoint discovery, dual-mode behaviour.
> **Status:** `draft` — design review. No application code has been changed.
> **Date:** 2026-12-03
> **Hard requirements incorporated:** “Deployment modes” and “Stack reuse and
> transport” in [`00-shared-brief.md`](./00-shared-brief.md).
> **Reconciliation:** §13 records the merged position with report 10. Where
> §3–§9 below differ, §13 is the recommendation; the earlier text is the
> original 09 proposal kept for traceability.

---

## 1. Executive summary

- **Decision: add a dedicated `configuratorSessionContract` under
  `/orchestrator/session/*`** in `@deployer/orchestrator-contracts`. Do **not**
  reuse `setupAppContract` as the CLI’s API. The setup contract is the wizard’s
  form-shaped, cookie/claim-guarded surface; it has no session resource, no
  revisions, no operation ids, no idempotent apply, and no cancel/retry.
- **Host it inside the orchestrator process**, as a new
  `ConfiguratorSessionModule`, served by the same oRPC host on port `3100`. It is
  not a sidecar and not the CLI: only the orchestrator can call the gate, phase,
  in-process provisioning, handover and orchestration stream in-process.
- **One new router, no new transport.** The session procedures are ordinary
  unary oRPC calls; the snapshot/progress/log stream is a `streamed()` /
  `eventIterator` output over the existing HTTP host. No bespoke SSE endpoint, no
  second JSON frame protocol, no duplicate step schemas: the session stream wraps
  the existing `SetupStreamEvent` payload.
- **Reuse the stack:** `createInternalOrpcModule` (the orchestrator’s existing
  oRPC host), `@Implement`, `procedure(...).effect(...)`,
  `standardDomainErrorContracts`, `createORPCClient` + `RPCLink`, and
  `createEffectClient` for the CLI. No `express` route, no hand-written
  `text/event-stream`.
- **Apply is the existing engine**: `SetupGateService.open(input)` opens the gate;
  the already-armed `HandoverOrchestratorService` runs in-process provisioning, waits for
  the API, retargets the ingress and advances the phase. The session API does not
  call `InstallJobService` or Docker directly.
- **Revisions are the protocol revisions.** The session API stores the
  configuration draft and a monotonic revision journal, and returns the current
  revision. The CLI does not renumber. `operationId` is the idempotency key;
  duplicate applies return the existing operation instead of starting a second.
- **Secrets never enter the draft, snapshot, event, or ledger.** The admin
  password / fleet token are supplied only on `apply`, held in memory by the same
  service that already holds the setup trigger, and never echoed.
- **Dual-mode:** the router is part of the existing orchestrator image and the
  existing `3100` listener. `local` and `production` differ only in the base URL
  the CLI resolves and in whether the tunnel is the hosted relay or a local one.
  No new mandatory compose service, no compose edit, no public port.
- **Security:** the session surface requires a bearer token obtained from a
  one-time claim or a locally derived bootstrap token; it rejects `Origin`-bearing
  requests (no CORS), and it relies on `3100` never being published beyond
  loopback. The relay never sees the session token.
- **Known gap:** the current gate is one-shot (`SetupGateService.open()` returns
  early once `isReady()` is true). `deployer configure` on an already-configured
  node therefore opens a **read-only** session and `apply` is refused with
  `RECONFIGURE_NOT_IMPLEMENTED` until report 10 adds a reconfigure engine; it
  must not be faked by re-running `open()`.

---

## 2. Current state

### 2.1 What works today

| Piece                                 | Path                                                                       | Evidence                                                                                                                                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orchestrator oRPC host                | `apps/api/shared/src/server/mesh-orpc-host.ts`                             | `createInternalOrpcModule` is documented as the host of an app with neither a user session nor a mesh credential; “the port it listens on is published nowhere (`3100` exists only on the compose network)” — lines 102–113 |
| Wizard controller bound to a contract | `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts` | `@Controller()` + `@Implement(setupAppContract.*)` + `procedure(...).handler/.effect`, lines 127–159, 275–320, 408–413                                                                                                      |
| Setup app contract                    | `packages/contracts/bff/modules/setup/app.contract.ts`                     | `/setup/state`, `/setup/node-status`, `/setup/trigger`, `/setup/stream`, `/setup/handover/retry`; `getInitializeStream` is `.output((b) => b.observable(setupStreamEventSchema))`, lines 161–305                            |
| Gate                                  | `.../setup-wizard/setup-gate.service.ts`                                   | `start()`/`bootstrap()` lines 141–176; `open(input)` persists choices and converges the swarm lines 205–279; secrets stay in `pendingTrigger` memory, lines 68–90                                                           |
| Phase                                 | `.../setup-health/setup-phase.service.ts`                                  | `BehaviorSubject` snapshot, edge-triggered transitions, `isReady()` from `launching` onward, lines 73–79, 117–143, 152–205                                                                                                  |
| “Already running” refusal             | `.../setup-health/setup-run.ts`                                            | `isRunInFlight`, `SETUP_ALREADY_RUNNING`, lines 19–31                                                                                                                                                                       |
| Handover pipeline                     | `.../setup-handover/services/handover-orchestrator.service.ts`             | serialized RxJS pipeline, lines 258–520; in-process provisioning runs before the tier is released, lines 283–354, 715–762                                                                                                    |
| In-process provisioning               | `.../setup-install/install-job/install-job.service.ts` (`runLocalProvisioning`) | global ops baseline, five split service DBs, mandatory `platform_db`, identity admin seed; in-memory secrets, redaction, timeline                                                                                          |
| Progress stream                       | `.../setup-progress/services/orchestration-stream.service.ts`              | bounded `ReplaySubject` (200), `currentSnapshot`, `liveAfter`, `terminalEvent`, lines 72–160, 232–246, 327–345, 359–393                                                                                                     |
| Setup boot release                    | `.../setup-session/setup-session.service.ts`                               | `start()` releases ingress, routes, handover subscription, gate decision, lines 44–71                                                                                                                                       |
| Orchestrator boot                     | `apps/api/tier/orchestrator/src/main.ts`                                   | binds `3100`, starts `PhaseRunner`, then `SetupSessionService.start()`, lines 23–73                                                                                                                                         |
| Claim derivation                      | `apps/api/shared/src/core/modules/setup/setup-claim.ts`                    | HMAC of `AUTH_SECRET`, `x-setup-claim`, lines 43–73                                                                                                                                                                         |
| Browser claim edge                    | `apps/setup/src/lib/server/claim.ts`                                       | single-use link, cookie, claimed paths, lines 46–57, 152–220                                                                                                                                                                |
| Typed setup client                    | `apps/setup/src/lib/setup/orpc.ts`                                         | `createORPCClient` + `OpenAPILink`, lines 22–63                                                                                                                                                                             |
| Hand-written SSE parser               | `apps/setup/src/lib/setup/sse.ts`                                          | parses frames manually, lines 1–147                                                                                                                                                                                         |
| Orchestrator contract package         | `packages/contracts/orchestrator/modules/orchestrator/index.ts`            | `standard.zod(...)`, `.list()/.create()`, paths under `/orchestrator/*`, lines 153–273                                                                                                                                      |

### 2.2 What is missing

- **No session resource.** `setupAppContract` has no `POST /session`, no session
  id, no session token, no expiry, no close. A refresh is reconciled only by the
  wizard’s page state plus the stream replay.
- **No revisions or operations.** `SetupStreamEvent` carries `seq`/`ts` and step
  ids, but no configuration revision and no operation id. `implementation.*`
  semantics from `docs/architecture/03-configurator-protocol.md` §3.5–3.6 cannot
  be expressed on the current stream.
- **No idempotent apply.** `triggerInitialize` is a one-shot mutation that opens
  the gate and forwards; a duplicate is refused by `isRunInFlight`, but there is
  no `operationId` to dedupe a reconnect replay.
- **No cancel or retry endpoint with typed outcomes.** `retryHandover` exists on
  the wizard contract, but it is local to the wizard and returns only
  `{ accepted }`.
- **No auth on the orchestrator host.** `createInternalOrpcModule` “refuses
  nothing” (`mesh-orpc-host.ts` lines 102–113); the session mutations must add
  their own token check without importing the auth stack (`docs/architecture/14-orchestrator.md`
  §14.2 explains why the orchestrator must not import `AuthModule`).
- **No typed session client in the CLI.** `apps/cli/src/main.ts` is a thin
  Commander program; `apps/cli/src/commands.ts` uses a hand-written
  `request()`/`publicRequest()` API client, not `createORPCClient`. There is no
  local mode and no orchestrator URL.
- **No session API version.** The orchestrator contract has no version field;
  the configurator protocol has `PROTOCOL_VERSION` (`packages/configurator-protocol/src/version.ts`
  line 1), but the local adapter contract has no independent version.
- **No dual-mode endpoint discovery.** Nothing resolves
  `DEPLOYER_SESSION_API_URL`; nothing inspects the compose service.

### 2.3 Conflicts with the target documents (and recommended resolution)

| Conflict                                                                                                                                                                                                       | Where                                                                                                                                                                                                                            | Resolution                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Who writes `node_config` and validates** — `02-cli-onboarding.md` §2.4 step 9 says “CLI writes `node_config`”; `15-configurator.md` §15.9 says validate/persist/provision/advance belong to the orchestrator | `docs/architecture/02-cli-onboarding.md` lines 156–169 vs `docs/architecture/15-configurator.md` lines 147–175                                                                                                                   | **The orchestrator writes it.** The CLI only calls the session API; `SetupGateService.open()` persists. The CLI never opens SQLite. `02`’s step 9 is outdated and should be corrected in the synthesis.                                                                |
| **`localhost:3100` is the CLI’s local surface, but `3100` is not published** — `15-configurator.md` §15.1 puts the CLI on `localhost:3100`; the same section says the orchestrator’s port is internal          | `docs/architecture/15-configurator.md` lines 13–23; `mesh-orpc-host.ts` lines 106–109; compose has no `ports:` for `svc-orchestrator` (`docker-compose.services.dev.yml` lines 127–132; `docker-compose.prod.yml` lines 187–340) | The session API is a **router on the existing 3100 host**, not a new listener. The CLI’s reachability is a local-transport concern owned by reports 03/12: run the CLI in the compose network, or use a CLI-owned loopback publish. Never a public publish. See §3.10. |
| **Protocol version mismatch** — docs say protocol `4`; the package says `1`                                                                                                                                    | `docs/architecture/03-configurator-protocol.md` §3.3; `packages/configurator-protocol/src/version.ts` line 1                                                                                                                     | Report 06 owns the canonical value. This API has its **own** `SESSION_API_VERSION`; it does not assume the protocol number.                                                                                                                                            |
| **`setupAppContract` lives in `@deployer/bff-contracts` but is served by the orchestrator**                                                                                                                    | `packages/contracts/bff/modules/setup/app.contract.ts`; `wizard.controller.ts` line 5                                                                                                                                            | Do not extend that coupling. The new contract belongs in `@deployer/orchestrator-contracts`, the package of the process that serves it.                                                                                                                                |
| **Two “sessions”** — `setup-session/` is the boot release; the new surface is a configurator session                                                                                                           | `.../setup-session/setup-session.service.ts`                                                                                                                                                                                     | Name the new module `configurator-session/`, never `session/` or `setup-session-api/`.                                                                                                                                                                                 |
| **`observable()` vs `eventIterator`** — the setup stream uses `observable()` and the browser parses SSE by hand                                                                                                | `apps/setup/src/lib/setup/sse.ts`; `setupAppContract` line 303                                                                                                                                                                   | The new surface uses `streamed()`/`eventIterator` and a typed oRPC client. The old parser stays only for the retiring setup UI.                                                                                                                                        |
| **`02` says the CLI serves the UI itself; `15` says the UI is hosted/static**                                                                                                                                  | `docs/architecture/02-cli-onboarding.md` line 15 vs `docs/architecture/15-configurator.md` §15.1–15.2                                                                                                                            | Report 05/06 decide the UI transport. This report only says the CLI consumes the session API; it does not care whether the UI is local or hosted.                                                                                                                      |

---

## 3. Proposed design

### 3.1 Decision: dedicated contract vs `setupAppContract`

| Criterion           | Reuse `setupAppContract`                                                                                                                                                          | Dedicated `configuratorSessionContract`                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Security**        | Pre-auth, intended for the browser; mutations are guarded by a cookie/claim designed for the setup page. The CLI would have to impersonate a browser or synthesize claim cookies. | Explicit session token from a claim/bootstrap handshake; no cookies, no CORS, no browser semantics. The CLI is a first-class caller.  |
| **Versioning**      | The contract is the wizard UI’s shape. Adding revisions/operations changes the UI contract and forces UI/CLI lockstep.                                                            | Independent `SESSION_API_VERSION`; the protocol version stays with the relay/UI. Three versions remain separate.                      |
| **Semantics**       | No session, no revision, no operation id, no cancel/retry, no idempotency. `triggerInitialize` is a one-shot mutation that opens the gate.                                        | Native session/revision/operation model; `apply` is idempotent by `operationId`; `cancel`/`retry` are typed.                          |
| **Separation**      | CLI and setup UI share one contract forever; deleting the setup UI later would strand the CLI.                                                                                    | The CLI owns the contract; the setup UI keeps `setupAppContract` during transition. The new contract can outlive the setup container. |
| **Reuse of engine** | Yes, indirectly.                                                                                                                                                                  | Yes, directly: the session service calls the same gate/phase/handover/stream services. No second state machine.                       |
| **Cost**            | Low initially, high coupling later.                                                                                                                                               | One new contract module + one Nest module; no new transport, no new service.                                                          |

**Recommendation: dedicated contract.** The session API is an adapter, not a
second engine. Its only job is to expose the existing setup engine with session,
revision, operation, idempotency and cancel/retry semantics that the browser
contract does not have. Reusing `setupAppContract` would either force the CLI to
speak form-shaped calls or force the UI contract to grow CLI-only fields; both are
worse than one new router.

### 3.2 Process model: inside the orchestrator

**Decision: a Nest module in the orchestrator process, on the same HTTP server
(port `3100`).**

Why not a sidecar:

- The session API must call `SetupGateService.open()`, read `SetupPhase`, start
  the handover retry, and subscribe to `OrchestrationStreamService`’s in-memory
  replay. A sidecar would need a second client, a second replay buffer and a
  second sequence counter; that is a second streaming implementation.
- A sidecar would be a new container, which the dual-mode hard requirement
  forbids as a mandatory service.
- A sidecar would introduce a second failure boundary between the gate and the
  stream; the CLI would see “session API up, engine down” as a new state that
  nothing owns.

Why not the CLI:

- The CLI has no access to the engine, `node_config`, Docker, the phase or the
  in-process provisioning. Hosting the adapter in the CLI would either duplicate the engine
  or turn the CLI into the state machine, which the shared brief forbids.
- The CLI already has one job: protocol adaptation and the tunnel. Adding the
  engine adapter would conflate the two.

Why the orchestrator is safe:

- The orchestrator is already the only writer of `node_config` during onboarding
  (`SetupGateService` note, lines 353–365). The session API calls that writer; it
  never writes the row itself.
- The orchestrator already owns the stream (`OrchestrationStreamService`) and the
  phase (`SetupPhase`). The session API is a projection of them.
- The orchestrator is already the process every other app gates on; it is
  available before the API (the API starts behind the gate), which is exactly the
  window the configurator needs.

### 3.3 Components and responsibilities

```text
CLI (Nest + Effect)
  ├─ ConfiguratorSessionClient   typed oRPC client, bearer token, retries
  ├─ SessionToProtocolAdapter    SessionEvent → ConfiguratorEvent (report 06)
  ├─ TunnelClient                outbound WSS to relay (report 08)
  └─ LocalLifecycle              starts/waits for the orchestrator (report 03)

Orchestrator (port 3100)
  ├─ ConfiguratorSessionController   @Implement(configuratorSessionContract.*)
  ├─ ConfiguratorSessionService      session lifecycle, apply/cancel/retry
  ├─ SessionRegistryService          in-memory sessions + token hashes + TTL
  ├─ SessionLedgerService            durable revision/operation journal
  ├─ SessionEventsService            SetupPhase + OrchestrationStream → SessionEvent
  └─ existing engine
       ├─ SetupGateService           persist choices + converge/open
       ├─ SetupPhase                 lifecycle phases
       ├─ HandoverOrchestratorService install + readiness + ingress swap
       ├─ InstallJobService          in-process provisioning (via handover)
       └─ OrchestrationStreamService bounded replay + terminal event
```

| Component                       | Owns                                                                                                                                             | Never does                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `ConfiguratorSessionController` | Binding each procedure with `@Implement`, reading the bearer token from `context.request`, mapping domain errors                                 | Business rules; direct engine calls in the controller body         |
| `ConfiguratorSessionService`    | `open`, `snapshot`, `update`, `validate`, `apply`, `cancel`, `retry`, `close`; revision checks; serialization                                    | Writing `node_config`; calling Docker; duplicating provisioning   |
| `SessionRegistryService`        | Active sessions, token hashes, TTL, one-session-per-client rule, close/expiry                                                                    | Durable setup decisions                                            |
| `SessionLedgerService`          | Monotonic revision, last applied revision, draft hash, operation records, terminal outcome; atomic 0600 write                                    | Deciding whether setup is done (that is `node_config`)             |
| `SessionEventsService`          | Wrapping `SetupPhase.snapshot$` and `OrchestrationStreamService.liveAfter` with `revision`/`operationId`; per-subscriber backpressure; heartbeat | Producing a second progress timeline                               |
| Existing engine                 | Everything from gate to ingress                                                                                                                  | —                                                                  |

**Backpressure.** `OrchestrationStreamService` is a push-based bounded
`ReplaySubject` (200 events). The session event iterator must not turn a slow
client into unbounded memory: each subscriber gets a bounded queue (256 events).
On overflow, the server drops the backlog, sends a fresh `session.snapshot` with
the current sequence, and continues from live. Logs are best-effort; the snapshot
is the source of truth (`04` §3.8’s “snapshot first, then events”). The
`ReplaySubject` remains the single producer; the session layer only reads it.

### 3.4 Session lifecycle

```text
(no session)
   │ openSession (claim | bootstrap)
   ▼
active ── update/validate ──► editing ── apply ──► implementing
   │                                                  │
   │ close / TTL                                      ├─ completed (phase ready)
   ▼                                                  ├─ failed    (phase failed)
closed / expired                                      └─ interrupted (orchestrator restart)

one active configurator session per node (keyed by clientId);
a second client gets 409 SESSION_ACTIVE unless the first is closed/expired.
```

- **`client.id`** is stable per CLI installation, persisted in
  `~/.config/deployer/session-client.json` (mode 0600). It is not a credential;
  the bootstrap/claim still authorizes. A reinstall that loses the id uses
  `force: true` with the claim, which closes the stale session only when no
  operation is running.
- **`active`** means the session exists and the token is valid; the node may be
  unconfigured (`setup`) or configured (`configure`, read-only until §3.8).
- **`implementing`** is a session view over `SetupPhase`; the authoritative node
  phase is still `SetupPhase`. The session never invents a phase.
- **`completed`** requires `phase === 'ready'` and `WizardStateService.isConfigured()`
  (or `setupState === 'setup_done'`), not merely a terminal stream event.
- **`close`** is not `setup_done`. Closing a pre-apply session just drops the
  draft and token; closing an in-flight session is refused.
- **Expiry**: idle 30 min, absolute 8 h (same order as the setup claim’s 8 h
  cookie). The CLI re-opens with the bootstrap token; a browser re-pairs through
  the relay.

### 3.5 Revision and idempotency model

#### 3.5.1 Revision authority

The **configuration revision is the protocol revision**. The session API does not
allocate a parallel number. That is what lets the UI render an outcome against the
revision it submitted (`docs/architecture/03-configurator-protocol.md` §3.6).

```ts
interface SessionLedger {
    version: 1
    sessionId: string | null
    clientId: string | null
    revision: number // highest accepted draft revision
    appliedRevision: number | null // highest revision whose implementation succeeded
    draft: SetupSessionDraft | null // no secrets
    draftHash: string | null // sha256(canonical draft)
    operations: SessionOperationRecord[]
    terminal: {
        type: 'completed' | 'failed'
        revision: number
        at: string
        message?: string
    } | null
    updatedAt: string
}
```

- The ledger lives at `SESSION_LEDGER_PATH` (default
  `/app/data/configurator-session.json`, mode `0600`), next to
  `ORCHESTRATOR_STATE_PATH`. It is a **journal**, not a decision source:
  `node_config.setupState` still decides whether the node is configured.
- The ledger is written atomically (temp + rename) **before** an operation starts
  and after it ends. An unwritable ledger means `apply` refuses with
  `SESSION_LEDGER_UNAVAILABLE`; running without idempotency is worse than a
  typed refusal.
- On restart, `revision` and `appliedRevision` survive. A new session starts at
  `revision + 1` for the next edit; it never resets to 0.

#### 3.5.2 Update (compare-and-swap)

`update({ sessionId, revision, configuration })`:

| Condition                                                             | Result                                                                                              |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `revision <= ledger.revision` and `hash(configuration) === draftHash` | `200` idempotent; return `{ revision, accepted: true, hash }`                                       |
| `revision <= ledger.revision` and hash differs                        | `409 REVISION_CONFLICT` with `{ currentRevision }`                                                  |
| `revision > ledger.revision`                                          | accept, store draft + hash, set `ledger.revision = revision`; return `{ revision, accepted: true }` |
| session closed/expired                                                | `410 SESSION_EXPIRED` / `409 SESSION_CLOSED`                                                        |
| an operation is running and `revision` is not its revision            | `409 IMPLEMENTATION_IN_FLIGHT` with `{ operationId, revision }`                                     |

The body is the **draft only**. Secret fields are not part of it (see §3.6).

#### 3.5.3 Apply (idempotent by `operationId`)

The CLI derives a deterministic operation id:

```ts
const operationId = `op_${revision}_${sha256(canonical(configuration)).slice(0, 12)}`
```

`apply({ sessionId, revision, operationId, secrets })`:

1. Assert token, session active, `revision === ledger.revision`.
2. If `operationId` already exists:
    - same revision and same draft hash → return the existing operation
      (`200`, `deduped: true`);
    - different revision/hash → `409 OPERATION_CONFLICT`.
3. If another operation is `running`:
    - same `operationId` → return it;
    - different `operationId` → `409 IMPLEMENTATION_IN_FLIGHT` with the active
      operation. The session API does **not** start a second run. The protocol’s
      “a newer start cancels the in-flight one” is not implemented by this engine
      (there is no cooperative cancel in `HandoverOrchestratorService`); the UI
      must wait or retry later. See §12.
4. If `isRunInFlight(phase.current().phase)` → `409 IMPLEMENTATION_IN_FLIGHT`
   (reuse `setup-run.ts`; do not call `open()` on a run that is already going).
5. If `WizardStateService.isConfigured()` and the session’s `mode === 'setup'` →
   `409 SETUP_ALREADY_CONFIGURED`. Do not re-open a completed gate. A
   `mode: 'configure'` session is read-only (§3.8).
6. If `phase === 'failed'` and the ledger has a failed operation for this
   revision → `409 RETRY_REQUIRED` with `{ operationId }`. The CLI calls `retry`;
   a fresh `apply` must not re-persist and re-converge the cluster after a failed
   handover. A new revision is a new `apply`.
7. Validate the composed `SetupInitializeInput` with the **same**
   `setupTriggerRefusal` used by `wizard.controller.ts` (extract it to
   `setup-trigger.ts`; no second rule set).
8. Write the operation as `running` to the ledger, then `await gate.open(input)`.
   `open()` returns immediately; the handover pipeline is already subscribed to
   the `launching` edge (`handover-orchestrator.service.ts` `start()`, lines
   213–223).
9. The `SessionEventsService` stamps every subsequent engine event with this
   `operationId` and `revision`.
10. On `phase === 'ready'` and configured → operation `succeeded`,
    `appliedRevision = revision`, terminal `completed`.
    On `phase === 'failed'` or the stream’s terminal `error` → operation `failed`,
    terminal `failed` with the engine’s reason.
11. On restart, a `running` operation is reconciled: if the node is
    `setup_done`, mark `succeeded` (the work completed while the CLI was away);
    otherwise mark `interrupted` with `code: 'ORCHESTRATOR_RESTARTED'`.

`apply` is serialized by a per-session `Effect.Semaphore(1)` (or an equivalent
promise chain) **and** by the gate’s own `isReady()` / `isRunInFlight` checks.
The session layer’s job is to return a typed answer before the engine refuses.

#### 3.5.4 Cancel

`cancel({ sessionId, operationId })`:

| State                                                         | Result                                                                                                                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No operation, or operation `queued` (before `open`)           | `{ cancelled: true }`; drop the draft, no engine call.                                                                                                  |
| `phase` is `awaiting`/`collecting` and `open()` has not run   | `{ cancelled: true }`; no gate side effect.                                                                                                             |
| `phase` is `clustering`/`launching`/`provisioning`/`handover` | `409 CANCEL_NOT_POSSIBLE` with `{ phase, irreversible: true }`. The cluster/install/ingress swap has no undo; pretending to cancel would lie to the UI. |
| `phase` is `ready`/`failed`                                   | `{ cancelled: true }` (terminal; no work to stop).                                                                                                      |

The CLI maps “not possible” to `implementation.completed` with
`{ success: false, result: { cancelled: false, irreversible: true, phase } }`
(the protocol already has `success: boolean` on `implementation.completed`). If
report 06 prefers a dedicated `implementation.cancelled`, it can add one; the
session API’s answer is the same.

#### 3.5.5 Retry

`retry({ sessionId, operationId })`:

- Allowed only when `phase === 'failed'` and the failed operation matches.
- Reproduce the wizard’s retry exactly: `orchestration.clearFailure()`,
  `phase.reset()`, `phase.record('launching', 'Retrying the handover')`,
  `handover.attempt()` — the same sequence as
  `wizard.controller.ts` `retryHandover` lines 517–537.
- Refused when the gate’s in-memory trigger payload is gone (orchestrator
  restart): in-process provisioning needs the admin password, which was never persisted.
  Return `409 CREDENTIALS_REQUIRED` with `{ requires: ['adminPassword'] }`; the
  CLI re-prompts and calls `apply` with a new revision/operation.
- A retry does **not** allocate a new configuration revision; it reuses the
  terminal operation’s revision and records a new attempt under the same
  operation id (or a child `attemptId` in the ledger; the wire `operationId`
  stays stable so the UI can reconcile).

### 3.6 Secrets

- `update` accepts **no** secret fields. The draft schema is
  `setupInitializeLocalInputSchema.omit({ password: true })` and
  `setupInitializeRemoteInputSchema.omit({ token: true, meshJoinToken: true })`
  — a projection of the existing schemas, not a copy.
- `apply` accepts a separate `secrets` object:
    ```ts
    {
        adminPassword?: string   // local strategy
        fleetToken?: string      // remote strategy
        meshJoinToken?: string | null
    }
    ```
    The service composes `setupInitializeInputSchema` from the stored draft plus
    these values and passes it to `gate.open()`. `SetupGateService` already holds
    the payload in memory and deliberately does not persist it
    (`setup-gate.service.ts` lines 68–90, 216–231).
- Secrets are never written to the ledger, the snapshot, an event, or a log
  line. In-process provisioning already redacts its output
  (`install-job.redact.ts`); the session API adds no new logging of the payload.
- If a credential is prompted by the CLI on the terminal, it never enters the
  browser or the relay (report 13). If the UI seals it to the CLI, the CLI
  unwraps it and passes it only on `apply`.

### 3.7 Mapping to the existing setup engine

| Session API operation | Engine call(s)                                                                                                                                                     | Reuses                                           | Does not do                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | ---------------------------------------------------- |
| `health`              | `SetupPhase.current()`, `WizardStateService.isConfigured()`, `OrchestratorService.status()`                                                                        | `setup-health`, `wizard-state`                   | No writes, no secrets                                |
| `open`                | `WizardStateService.getState/getNodeStatus`, `SetupPhase.current()`, `OrchestrationStreamService.currentSnapshot()/terminalEvent()`, `SessionLedgerService.load()` | `wizard-state`, `orchestration-stream`           | Does not call `SetupSessionService.start()`          |
| `snapshot`            | same as `open`, plus the ledger’s operation/terminal                                                                                                               | same                                             | No engine mutation                                   |
| `update`              | ledger only                                                                                                                                                        | —                                                | Does not validate or persist `node_config`           |
| `validate`            | `SetupDecisionEngine.validate(draft)` (report 10), `setupTriggerRefusal`                                                                                           | existing preflight/probe policy                  | No Docker, no install                                |
| `apply`               | `setupTriggerRefusal(input)`, `isRunInFlight(phase)`, `SetupGateService.open(input)`                                                                               | `setup-trigger.ts`, `setup-run.ts`, `setup-gate` | Does not call `InstallJobService` or Docker directly |
| `cancel`              | no engine call                                                                                                                                                     | —                                                | No cluster teardown                                  |
| `retry`               | `OrchestrationStreamService.clearFailure()`, `SetupPhase.reset()`, `SetupPhase.record('launching', …)`, `HandoverOrchestratorService.attempt()`                    | `wizard.controller.ts` retry path                | Does not re-open the gate                            |
| `events`              | `SetupPhase.snapshot$` + `OrchestrationStreamService.currentSnapshot()/liveAfter()/terminalEvent()`                                                                | `setup-phase`, `orchestration-stream`            | Does not produce a second step timeline              |
| `close`               | registry/ledger only                                                                                                                                               | —                                                | Does not withdraw setup or delete `node_config`      |
| `claim`               | `verifySetupClaim` + `deriveSetupClaimToken(AUTH_SECRET)`                                                                                                          | `setup-claim.ts`                                 | No platform auth                                     |

**`InstallJobService` is never called directly by the session API.** Its
`runLocalProvisioning` path is invoked by `HandoverOrchestratorService.runInstallJob`
unconditionally for local installs (`handover-orchestrator.service.ts` lines
701–762). The session API sees its progress only through the existing
`InstallTimeline` → `OrchestrationStreamService.forward()` frames. That is the
single in-process provisioning path.

**`SetupSessionService` is never called by the session API.** It is the boot
release (`main.ts` lines 55–73). The session API is a sibling module; it must not
re-run the ingress bootstrap or the gate decision.

### 3.8 The `configure` gap (already-configured nodes)

`SetupGateService.open()` returns early when `phases.isReady()` is true (lines
205–214). `isReady()` is true from `launching` onward, including `ready`. So a
second `open()` on a configured node does nothing; there is no reconfigure path.

`docs/architecture/11-cli-as-a-client.md` §11.4 expects `deployer configure` to
re-open the same revisions pipeline. That is **not supported by the current
engine**. The session API must not pretend:

- `openSession({ mode: 'configure' })` on a configured node **opens a read-only
  session**: the snapshot is honest (`configured: true`, `state: 'completed'`,
  `capabilities.canApply: false`), and `apply` returns
  `409 RECONFIGURE_NOT_IMPLEMENTED` until report 10 defines a
  `SetupReconfigureService`. It does not fake a second `open()`.
- `openSession({ mode: 'configure' })` on an **unconfigured** node returns
  `409 SETUP_NOT_CONFIGURED`; there is nothing to reconfigure.
- The future reconfigure path must reuse the same session/revision/operation
  surface, but it is a new engine capability (domain/ingress/certificate
  updates), not a second call to `open()`.
- For the first milestone, `deployer configure` stays “open the configurator in
  read-only/preview mode” or is deferred. This is an operator decision
  (§12 Q2).

### 3.9 Data flow (apply)

```text
CLI                     Session API                         Engine
 │ openSession            │                                    │
 ├───────────────────────►│ registry: new session/token        │
 │◄── snapshot(rev 0) ────┤ phase: collecting                  │
 │                        │                                    │
 │ update(rev 1, draft)   │                                    │
 ├───────────────────────►│ ledger: draft, revision=1          │
 │◄── accepted ───────────┤                                    │
 │                        │                                    │
 │ validate(rev 1)        │ SetupDecisionEngine.validate       │
 ├───────────────────────►├───────────────────────────────────►│
 │◄── issues[] ───────────┤                                    │
 │                        │                                    │
 │ apply(rev 1, op_1,     │ isRunInFlight? configured?         │
 │       secrets)         │ setupTriggerRefusal(input)         │
 ├───────────────────────►├───────────────────────────────────►│ gate.open(input)
 │◄── operation(running) ─┤ ledger: running                    │  persist node_config
 │                        │                                    │  cluster / launching
 │ events (after seq)     │ SetupPhase.snapshot$               │
 ├───────────────────────►├───────────────────────────────────►│ handover:
 │◄── setup.event(s) ─────┤ wrap SetupStreamEvent              │  in-process provisioning
 │                        │                                    │  await API ready
 │                        │                                    │  retarget ingress
 │                        │                                    │  phase ready
 │◄── completed ──────────┤ ledger: succeeded, applied=1       │
 │                        │                                    │
 │ close                  │ registry: closed                   │
 ├───────────────────────►│                                    │
```

### 3.10 Dual-mode impact

> Required by the **Deployment modes** hard requirement. This section only
> answers how the session API behaves in each mode; image/tool resolution and
> env precedence are owned by reports 11 and 12.

| Concern             | `local` / `dev`                                                                                                                                                    | `production` (default)                                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artifact source     | locally built **production** image (prod Dockerfile), local tag                                                                                                    | registry / release manifest                                                                                                                                                                                          |
| Session API host    | the existing `svc-orchestrator` container, same `3100` listener                                                                                                    | the same `svc-orchestrator`, same `3100` listener                                                                                                                                                                    |
| Setup transport     | local compose setup UI + local relay, or direct session API                                                                                                        | hosted setup UI + hosted relay                                                                                                                                                                                       |
| New compose service | **none**                                                                                                                                                           | **none**                                                                                                                                                                                                             |
| Compose edits       | **none required**                                                                                                                                                  | **none required**                                                                                                                                                                                                    |
| Exposure            | loopback only; if the CLI publishes it, `127.0.0.1:3100:3100`                                                                                                      | no publish, no ingress route; the relay never reaches it                                                                                                                                                             |
| Discovery           | `DEPLOYER_SESSION_API_URL` → `ORCHESTRATOR_URL` → `http://127.0.0.1:3100` → `http://svc-orchestrator:3100` → Docker inspect of `svc-orchestrator`’s published port | `DEPLOYER_SESSION_API_URL` → the orchestrator address from the CLI’s local transport resolver (`ORCHESTRATOR_URL` when the CLI is in the platform network) → `127.0.0.1:3100` only if the orchestrator is host-local |
| Failure if missing  | `SESSION_ENDPOINT_UNREACHABLE` with the candidates and the active mode                                                                                             | same; never silently fall back to a local build or a public URL                                                                                                                                                      |

**Why “inside the existing stack” is inherent:** the session API adds _procedures
to the server that already exists_, not a listener or a container. The
orchestrator already binds `3100` for `/orchestrator/gate`,
`/orchestrator/status` and `/orchestrator/services`
(`packages/contracts/orchestrator/modules/orchestrator/index.ts` lines 164–218);
the session router is mounted on the same oRPC host. There is nothing for the
compose stack to add.

**Why production is not publicly exposed:** `svc-orchestrator` has no `ports:`
in either stack (`docker-compose.services.dev.yml` lines 127–132;
`docker-compose.prod.yml` lines 187–340); the setup container is reached through
Traefik only (`common/setup/docker-compose.config.prod.yml` lines 10–12). The
session router inherits that boundary. Even if an operator publishes it for
local debugging, the requirement is `127.0.0.1`, never `0.0.0.0`, and the bearer
token still applies.

**Discovery algorithm (CLI):**

```text
resolveSessionApi():
  1. if DEPLOYER_SESSION_API_URL is set and non-empty → use it (explicit wins)
  2. if ORCHESTRATOR_URL is set and reachable           → use it
  3. if http://127.0.0.1:3100/orchestrator/session/health answers → use it
  4. if http://svc-orchestrator:3100/... answers        → use it (CLI in network)
  5. inspect the container labelled
     com.docker.compose.service=svc-orchestrator for a published port
     whose host IP is 127.0.0.1; use it
  6. fail SESSION_ENDPOINT_UNREACHABLE { mode, candidates }
```

The CLI then calls `health` and checks `sessionApiVersion` before opening a
session. A version mismatch is `426`, not a fallback (`production` must fail
clearly, not silently use local artifacts).

### 3.11 Boot order

```text
1. orchestrator process starts
   ├─ Nest graph resolves (no auth, no Postgres dependency)
   ├─ bootstrapApiServer binds :3100
   ├─ GET /health answers from the bare Express gateway (mountLiveness)
   └─ the oRPC host is mounted; /orchestrator/session/health is answerable
2. main.ts: PhaseRunner.start()
   └─ reconcile() may move the phase from awaiting to collecting/launching
3. main.ts: SetupSessionService.start()
   ├─ configured node: arm handover subscription, withdraw setup.<host>, return
   └─ fresh node: bootstrap ingress, write wizard routes, arm handover, gate.start()
4. CLI connects
   ├─ GET /health (liveness)
   ├─ GET /orchestrator/session/health (session API + phase)
   ├─ POST /orchestrator/session (claim/bootstrap) → token + snapshot
   └─ GET /orchestrator/session/{id}/events (after snapshot.sequence)
5. browser connects
   ├─ hosted UI → relay (WSS)
   ├─ relay → CLI tunnel (outbound WSS)
   └─ CLI maps session events to protocol events; the browser never reaches :3100
6. operator edits / applies
   └─ apply → gate.open → cluster/handover/install → phase ready → completed
```

- The session API is **available from step 1’s port bind**, before
  `SetupSessionService.start()`. That is deliberate: the CLI can prove the
  endpoint and read the phase while the setup session is still being released.
- `open` refuses with `503 SETUP_ENGINE_NOT_READY` while the phase is still
  `awaiting`; the CLI retries. It must not call `gate.open()` before the boot
  session has taken its decision, or a fresh node could be converged twice.
- The browser is **last** on purpose. The CLI owns the session and the tunnel;
  the UI only sees protocol frames. A browser refresh never changes the boot
  order.

---

## 4. Contracts and schemas

### 4.1 Package and file

New module in the existing orchestrator contract package:

```text
packages/contracts/orchestrator/modules/session/
  index.ts          # contract router + type
  schemas.ts        # session-only schemas; imports the existing setup schemas
```

`packages/contracts/orchestrator/index.ts` re-exports it:

```ts
export * from './modules/orchestrator'
export * from './modules/session'
```

The package name stays `@deployer/orchestrator-contracts`; no new package. It
gains `@deployer/contracts-entities` as a dependency (today it has none) because
the session draft and event wrapper reuse the setup entity schemas. That matches
the documented direction `contracts-entities → <service>-contracts`.

### 4.2 Session-only schemas (single definitions)

```ts
// packages/contracts/orchestrator/modules/session/schemas.ts
import z from 'zod/v4'

import {
    setupInitializeInputSchema,
    setupInitializeLocalInputSchema,
    setupInitializeRemoteInputSchema,
    setupStreamEventSchema,
    setupStreamStepStateSchema,
} from '@deployer/contracts-entities'

/** `ses_` prefix so a static path can never be mistaken for an id. */
export const sessionIdSchema = z
    .string()
    .regex(/^ses_[0-9A-Za-z_-]{8,}$/, 'not a session id')

export const sessionApiVersionSchema = z.number().int().positive()

export const sessionStateSchema = z.enum([
    'active',
    'editing',
    'validating',
    'implementing',
    'completed',
    'failed',
    'closed',
    'expired',
])

/**
 * The draft is a PROJECTION of the existing initialize input, never a copy:
 * the strategy-dependent fields stay in one place, and the secrets are the only
 * thing omitted.
 */
export const sessionDraftSchema = z.discriminatedUnion('strategy', [
    setupInitializeLocalInputSchema.omit({ password: true }),
    setupInitializeRemoteInputSchema.omit({
        token: true,
        meshJoinToken: true,
    }),
])

export const sessionValidationIssueSchema = z.object({
    path: z.array(z.string()),
    message: z.string(),
    code: z.string().optional(),
    severity: z.enum(['error', 'warning']).default('error'),
})

export const sessionOperationStateSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'interrupted',
])

export const sessionOperationSchema = z.object({
    operationId: z.string().min(1),
    revision: z.number().int().positive(),
    state: sessionOperationStateSchema,
    step: z.string().nullable(),
    progress: z.number().min(0).max(1).nullable(),
    startedAt: z.string().datetime().nullable(),
    finishedAt: z.string().datetime().nullable(),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
})

export const sessionSnapshotSchema = z.object({
    sessionId: sessionIdSchema,
    sessionApiVersion: sessionApiVersionSchema,
    /** The checkpoint the next `events(after)` should use. */
    sequence: z.number().int().nonnegative(),
    /** Highest accepted configuration revision (0 = no draft yet). */
    revision: z.number().int().nonnegative(),
    /** Highest revision whose implementation succeeded. */
    appliedRevision: z.number().int().nonnegative().nullable(),
    state: sessionStateSchema,
    configured: z.boolean(),
    node: z.object({
        nodeId: z.string().nullable(),
        strategy: z.enum(['local', 'remote']).nullable(),
        configuredAt: z.string().datetime().nullable(),
    }),
    phase: z.object({
        /** Keep in sync with `setup-phase.types.ts`; this is the wire shape. */
        phase: z.enum([
            'awaiting',
            'clustering',
            'collecting',
            'launching',
            'provisioning',
            'handover',
            'ready',
            'failed',
        ]),
        detail: z.string(),
        apiUp: z.boolean(),
        apiReady: z.boolean(),
        updatedAt: z.string().datetime(),
    }),
    configuration: sessionDraftSchema.nullable(),
    validation: z
        .object({
            revision: z.number().int().positive(),
            issues: z.array(sessionValidationIssueSchema),
        })
        .nullable(),
    steps: z.array(setupStreamStepStateSchema).default([]),
    operation: sessionOperationSchema.nullable(),
    capabilities: z.object({
        canEdit: z.boolean(),
        canValidate: z.boolean(),
        canApply: z.boolean(),
        canCancel: z.boolean(),
        canRetry: z.boolean(),
        canClose: z.boolean(),
        requires: z.array(
            z.enum(['adminPassword', 'fleetToken', 'meshJoinToken'])
        ),
    }),
    expiresAt: z.string().datetime(),
})
```

**No `SetupStreamEvent` duplicate:** the event iterator wraps the existing
`setupStreamEventSchema` (which already defines `step_detail`, `snapshot`, `log`,
`heartbeat`, `completed`, `error` and the `SetupStepId` vocabulary). The session
envelope adds only `eventId`, `sequence`, `revision` and `operationId`.

```ts
export const sessionEventSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('session.snapshot'),
        eventId: z.string(),
        sequence: z.number().int().nonnegative(),
        ts: z.string().datetime(),
        snapshot: sessionSnapshotSchema,
    }),
    z.object({
        type: z.literal('session.state'),
        eventId: z.string(),
        sequence: z.number().int().nonnegative(),
        ts: z.string().datetime(),
        revision: z.number().int().nonnegative(),
        state: sessionStateSchema,
        detail: z.string(),
    }),
    z.object({
        type: z.literal('setup.event'),
        eventId: z.string(),
        sequence: z.number().int().nonnegative(),
        ts: z.string().datetime(),
        revision: z.number().int().nonnegative(),
        operationId: z.string().nullable(),
        /** The engine's own event, unmodified. */
        event: setupStreamEventSchema,
    }),
    z.object({
        type: z.literal('heartbeat'),
        eventId: z.literal(''),
        sequence: z.literal(0),
        ts: z.string().datetime(),
    }),
])
```

The `setup.event` variant is the **snapshot/progress/log stream**: the engine’s
`snapshot`/`log`/`completed`/`error` frames are carried unmodified, and the CLI
turns them into `implementation.progress` / `implementation.log` /
`implementation.completed` / `implementation.failed`. One iterator carries all
three, so there is one replay buffer, one sequence, and one reconnection rule. If
a consumer later needs a log-only or progress-only iterator, it is a server-side
filter over this same source and the same `SessionEvent` schema — not a second
stream implementation.

### 4.3 Inputs / outputs

```ts
export const sessionOpenInputSchema = z.object({
    client: z.object({
        id: z.string().min(1), // stable per CLI installation
        name: z.string().min(1), // 'deployer'
        version: z.string().min(1), // deployment/build version
        sessionApiVersion: sessionApiVersionSchema,
    }),
    credential: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('bootstrap'), token: z.string().min(1) }),
        z.object({ kind: z.literal('claim'), token: z.string().min(1) }),
    ]),
    mode: z.enum(['setup', 'configure']).default('setup'),
    /** Take over a stale session for another client id. Requires the claim. */
    force: z.boolean().default(false),
})

export const sessionOpenResultSchema = z.object({
    sessionId: sessionIdSchema,
    /** Returned once; the CLI stores it in memory, never in a log. */
    sessionToken: z.string().min(32),
    expiresAt: z.string().datetime(),
    snapshot: sessionSnapshotSchema,
})

export const sessionUpdateInputSchema = z.object({
    revision: z.number().int().positive(),
    configuration: sessionDraftSchema,
})
export const sessionUpdateResultSchema = z.object({
    revision: z.number().int().positive(),
    accepted: z.literal(true),
    hash: z.string(),
})

export const sessionValidateInputSchema = z.object({
    revision: z.number().int().positive(),
})
export const sessionValidateResultSchema = z.object({
    revision: z.number().int().positive(),
    issues: z.array(sessionValidationIssueSchema),
    valid: z.boolean(),
})

export const sessionApplyInputSchema = z.object({
    revision: z.number().int().positive(),
    operationId: z.string().min(1),
    /** Present only on this call; never echoed, persisted or logged. */
    secrets: z
        .object({
            adminPassword: z.string().min(8).optional(),
            fleetToken: z.string().min(1).optional(),
            meshJoinToken: z.string().min(1).nullable().optional(),
        })
        .strict()
        .optional(),
})

export const sessionCancelResultSchema = z.object({
    cancelled: z.boolean(),
    phase: z.string(),
    irreversible: z.boolean(),
})

export const sessionEventsQuerySchema = z.object({
    /** The last `sequence` the caller applied. */
    after: z.coerce.number().int().nonnegative().optional(),
    /** Optional demultiplexing; the default is the full stream. */
    kinds: z.array(z.enum(['state', 'steps', 'log'])).optional(),
})

export const sessionHealthSchema = z.object({
    ok: z.boolean(),
    sessionApiVersion: sessionApiVersionSchema,
    protocolVersion: z.number().int().positive(), // advertised, not negotiated here
    configured: z.boolean(),
    phase: z.string(),
    activeSessionId: sessionIdSchema.nullable(),
    startedAt: z.string().datetime(),
})
```

### 4.4 Endpoint list

| #   | Procedure  | Method + path                                                                | Auth               | Purpose                                                                           |
| --- | ---------- | ---------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------- |
| 1   | `health`   | `GET /orchestrator/session/health`                                           | none (read-only)   | Discovery, session API version, phase, configured                                 |
| 2   | `open`     | `POST /orchestrator/session`                                                 | claim or bootstrap | **Create/open session + claim handshake**; returns the session token and snapshot |
| 3   | `snapshot` | `GET /orchestrator/session/{sessionId}`                                      | bearer             | Full state for refresh/reconnect                                                  |
| 4   | `update`   | `PUT /orchestrator/session/{sessionId}/configuration`                        | bearer             | Accept a draft revision (CAS, no secrets)                                         |
| 5   | `validate` | `POST /orchestrator/session/{sessionId}/configuration/validate`              | bearer             | Validate the stored draft at a revision                                           |
| 6   | `apply`    | `POST /orchestrator/session/{sessionId}/implementation`                      | bearer             | Start implementation; idempotent by `operationId`                                 |
| 7   | `cancel`   | `POST /orchestrator/session/{sessionId}/implementation/{operationId}/cancel` | bearer             | Cooperative cancel; refused once irreversible                                     |
| 8   | `retry`    | `POST /orchestrator/session/{sessionId}/implementation/{operationId}/retry`  | bearer             | Re-run the handover after a failure                                               |
| 9   | `events`   | `GET /orchestrator/session/{sessionId}/events`                               | bearer             | Event iterator: `session.snapshot`, `session.state`, `setup.event` (progress/log) |
| 10  | `close`    | `DELETE /orchestrator/session/{sessionId}`                                   | bearer             | Drop the token and draft; never withdraws setup                                   |

The claim handshake is the `open` call: it accepts either the installer claim or
the CLI’s derived bootstrap token and returns the session bearer. There is no
second “pairing” endpoint in this API; browser pairing belongs to the relay
(report 07). A local UI that wants a direct session uses `open` with
`credential.kind = 'claim'`.

### 4.5 Contract router

This mirrors the existing `orchestratorContract` style: `standard.zod(...)`,
`.path(...)`, `.input(...)`, `.output(...)`, `.errors(...)`. Union outputs
(`sessionEventSchema`) are anchored on an object builder and overridden, exactly
as `setupAppContract` does for the initialize union
(`app.contract.ts` lines 106–123).

```ts
import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    sessionApplyInputSchema,
    sessionCancelResultSchema,
    sessionEventSchema,
    sessionEventsQuerySchema,
    sessionHealthSchema,
    sessionIdSchema,
    sessionOpenInputSchema,
    sessionOpenResultSchema,
    sessionOperationSchema,
    sessionSnapshotSchema,
    sessionUpdateInputSchema,
    sessionUpdateResultSchema,
    sessionValidateInputSchema,
    sessionValidateResultSchema,
} from './schemas'

function sessionErrorContracts(e: (code?: string) => ErrorDefinitionBuilder) {
    const error = (code: string, message: string, status: number) =>
        e(code).message(message).status(status)
    return [
        ...standardDomainErrorContracts(e),
        error(
            'SESSION_API_VERSION_UNSUPPORTED',
            'This orchestrator does not serve the requested session API version',
            426
        ),
        error('SESSION_NOT_FOUND', 'The session does not exist', 404),
        error('SESSION_ACTIVE', 'Another configurator session is active', 409),
        error('SESSION_CLOSED', 'The session is closed', 409),
        error('SESSION_EXPIRED', 'The session has expired', 410),
        error(
            'SETUP_ENGINE_NOT_READY',
            'The setup engine is not released yet',
            503
        ),
        error(
            'SETUP_ALREADY_CONFIGURED',
            'This node is already configured',
            409
        ),
        error(
            'SETUP_NOT_CONFIGURED',
            'This node has no configuration to reconfigure',
            409
        ),
        error(
            'RECONFIGURE_NOT_IMPLEMENTED',
            'Reconfiguring a live node is not implemented yet',
            409
        ),
        error(
            'REVISION_CONFLICT',
            'That revision already exists with different content',
            409
        ),
        error(
            'REVISION_STALE',
            'The revision is older than the accepted draft',
            409
        ),
        error('VALIDATION_FAILED', 'The configuration is not valid', 422),
        error(
            'IMPLEMENTATION_IN_FLIGHT',
            'An implementation is already running',
            409
        ),
        error(
            'RETRY_REQUIRED',
            'The last implementation failed; retry it instead of applying again',
            409
        ),
        error('OPERATION_NOT_FOUND', 'The operation does not exist', 404),
        error(
            'OPERATION_CONFLICT',
            'The operation id belongs to another revision',
            409
        ),
        error(
            'CANCEL_NOT_POSSIBLE',
            'The implementation has reached a point that cannot be undone',
            409
        ),
        error(
            'CREDENTIALS_REQUIRED',
            'The retry needs credentials that are no longer in memory',
            409
        ),
        error(
            'SESSION_LEDGER_UNAVAILABLE',
            'The session journal cannot be written',
            503
        ),
        error(
            'ORIGIN_FORBIDDEN',
            'Browser-origin requests are not accepted on the session API',
            403
        ),
        error('CLAIM_REQUIRED', 'A claim or bootstrap token is required', 401),
        error('CLAIM_INVALID', 'The claim or bootstrap token is invalid', 403),
        error('ENGINE_UNAVAILABLE', 'The Docker engine is not reachable', 503),
        error('INSTALL_FAILED', 'In-process provisioning failed', 500),
        error('HANDOVER_FAILED', 'The handover failed', 500),
    ] as const
}

const healthOps = standard.zod(sessionHealthSchema, 'configuratorSessionHealth')
const openOps = standard.zod(sessionOpenResultSchema, 'configuratorSessionOpen')
const snapshotOps = standard.zod(
    sessionSnapshotSchema,
    'configuratorSessionSnapshot'
)
const updateOps = standard.zod(
    sessionUpdateResultSchema,
    'configuratorSessionUpdate'
)
const validateOps = standard.zod(
    sessionValidateResultSchema,
    'configuratorSessionValidate'
)
const applyOps = standard.zod(
    sessionOperationSchema,
    'configuratorSessionApply'
)
const cancelOps = standard.zod(
    sessionCancelResultSchema,
    'configuratorSessionCancel'
)
const retryOps = standard.zod(
    sessionOperationSchema,
    'configuratorSessionRetry'
)
const eventsOps = standard.zod(
    z.object({ event: sessionEventSchema }),
    'configuratorSessionEvents'
)
const closeOps = standard.zod(
    z.object({ closed: z.literal(true) }),
    'configuratorSessionClose'
)

export const configuratorSessionContract = oc
    .meta(openapi({ tags: ['ConfiguratorSession'] }))
    .router({
        /** Discovery/readiness. Unauthenticated, read-only, no secrets. */
        health: healthOps
            .list()
            .path('/orchestrator/session/health')
            .input(z.object({}))
            .output(sessionHealthSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Claim/bootstrap handshake: creates or re-attaches the one session. */
        open: openOps
            .create()
            .path('/orchestrator/session')
            .input((b) => b.body(sessionOpenInputSchema))
            .output(sessionOpenResultSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Full state for refresh/reconnect. */
        snapshot: snapshotOps
            .read({ idFieldName: 'sessionId', idSchema: sessionIdSchema })
            .path('/orchestrator/session/{sessionId}')
            .input((b) => b.params(z.object({ sessionId: sessionIdSchema })))
            .output(sessionSnapshotSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Accept a draft revision (no secrets). */
        update: updateOps
            .update({ idFieldName: 'sessionId', idSchema: sessionIdSchema })
            .path('/orchestrator/session/{sessionId}/configuration')
            .input((b) =>
                b
                    .params(z.object({ sessionId: sessionIdSchema }))
                    .body(sessionUpdateInputSchema)
            )
            .output(sessionUpdateResultSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Validate the stored draft at a revision. */
        validate: validateOps
            .create()
            .path('/orchestrator/session/{sessionId}/configuration/validate')
            .input((b) =>
                b
                    .params(z.object({ sessionId: sessionIdSchema }))
                    .body(sessionValidateInputSchema)
            )
            .output(sessionValidateResultSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Start implementation. Idempotent by operationId. */
        apply: applyOps
            .create()
            .path('/orchestrator/session/{sessionId}/implementation')
            .input((b) =>
                b
                    .params(z.object({ sessionId: sessionIdSchema }))
                    .body(sessionApplyInputSchema)
            )
            .output(sessionOperationSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Cooperative cancel; refused once irreversible. */
        cancel: cancelOps
            .create()
            .path(
                '/orchestrator/session/{sessionId}/implementation/{operationId}/cancel'
            )
            .input((b) =>
                b
                    .params(
                        z.object({
                            sessionId: sessionIdSchema,
                            operationId: z.string().min(1),
                        })
                    )
                    .body(z.object({}))
            )
            .output(sessionCancelResultSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Re-run the handover after a failure (same path as the wizard retry). */
        retry: retryOps
            .create()
            .path(
                '/orchestrator/session/{sessionId}/implementation/{operationId}/retry'
            )
            .input((b) =>
                b
                    .params(
                        z.object({
                            sessionId: sessionIdSchema,
                            operationId: z.string().min(1),
                        })
                    )
                    .body(z.object({}))
            )
            .output(sessionOperationSchema)
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /**
         * The event iterator. Carries `session.snapshot`, `session.state` and
         * `setup.event` (the engine's own step/progress/log events).
         * `streamed()` = SSE on the wire, Effect Stream on the CLI side.
         */
        events: eventsOps
            .list()
            .path('/orchestrator/session/{sessionId}/events')
            .input((b) =>
                b
                    .params(z.object({ sessionId: sessionIdSchema }))
                    .query(sessionEventsQuerySchema)
            )
            .output((b) => b.streamed(sessionEventSchema))
            .errors((e) => sessionErrorContracts(e))
            .build(),

        /** Drop the session token and draft. Never withdraws setup. */
        close: closeOps
            .delete({ idFieldName: 'sessionId', idSchema: sessionIdSchema })
            .path('/orchestrator/session/{sessionId}')
            .input((b) => b.params(z.object({ sessionId: sessionIdSchema })))
            .output(z.object({ closed: z.literal(true) }))
            .errors((e) => sessionErrorContracts(e))
            .build(),
    })

export type ConfiguratorSessionContract = typeof configuratorSessionContract
```

Notes on the builder calls:

- `read`/`update`/`delete` are available on the `standard` builder (the same
  operations used by the entity contracts); the router above is intentionally
  the same shape as `orchestratorContract`.
- The `events` builder is anchored on an object because `standard.zod` cannot
  clone a union (`app.contract.ts` lines 106–123 documents the same constraint);
  the output override carries the real union.
- The `close` output uses an inline object rather than a one-use schema, exactly
  as `setupAppContract` does for `{ accepted }` / `{ ok }`.

### 4.6 Client usage

> **Host choice note.** The hard requirement names `createOrpcModule`. That
> factory injects `AuthCoreService` (`apps/api/shared/src/server/orpc-host.ts`
> lines 89–120), which the orchestrator must not import
> (`docs/architecture/14-orchestrator.md` §14.2). The orchestrator already uses
> `createInternalOrpcModule` (`mesh-orpc-host.ts` lines 102–160), the no-auth
> variant of the same shared transport policy, and its controller uses
> `@Implement` + `procedure(...).effect(...)`. This report reuses **that**
> existing host; introducing `createOrpcModule` would drag auth into the boot
> authority and break the gate’s “answer before auth exists” property. Do not add
> a third oRPC host.

**CLI (inside Effect):**

```ts
import { createORPCClient } from '@orpc/client'
import { RPCLink } from '@orpc/client/fetch'
import { createEffectClient } from '@orpc/effect'

import { configuratorSessionContract } from '@deployer/orchestrator-contracts'

const link = new RPCLink({
    url: `${baseUrl}/orchestrator/session`,
    headers: () => ({ authorization: `Bearer ${sessionToken}` }),
})
const raw = createORPCClient<ConfiguratorSessionContract>(link)
const client = createEffectClient(raw)

// unary — stays in the Effect error channel
const snapshot = yield * client.snapshot({ sessionId })

// stream — Effect Stream, interrupted with the fiber
const events = yield * client.events({ sessionId, after: snapshot.sequence })
yield *
    events.pipe(
        Stream.tap((event) => adapter.toProtocol(event)),
        Stream.runDrain
    )
```

- The CLI uses `RPCLink` for HTTP; the relay uses the WebSocket `RPCLink`
  pattern from `packages/mesh/client/src/websocket-link.ts` (report 08). The
  session API itself is HTTP; the relay is not involved.
- The CLI wraps the raw client with `createEffectClient` so calls are
  interruptible and typed errors stay in the error channel. This is the same
  convention as `apps/api/shared/src/server/service-client.ts` and
  `packages/mesh/client/src/mesh-client.ts`.
- The CLI’s adapter (`SessionToProtocolAdapter`) maps:
    - `session.snapshot` → `ConfiguratorEvent` `session.snapshot` (revision,
      configuration, implementation ref);
    - `setup.event` with `event.type === 'snapshot'` → aggregate
      `implementation.progress` (completed steps / total, current step title);
    - `setup.event` with `event.type === 'log'` → `implementation.log` (level
      derived from the step: `error` when the step failed, else `info`);
    - `setup.event` with `event.type === 'completed'` → `implementation.completed`;
    - `setup.event` with `event.type === 'error'` → `implementation.failed`
      (`code: 'SETUP_FAILED'`);
    - `session.state` → `session.state`;
    - `heartbeat` → the relay’s ping, or a no-op for the UI.
- **The browser/UI never calls the session API in online mode.** It speaks the
  configurator protocol to the relay; the CLI is the only session-API client.
  In local-dev direct mode the UI may call the same contract with the claim
  token, but it uses the same generated client (see `apps/setup/src/lib/setup/orpc.ts`
  for the pattern) and the same schemas. There is no second client layer.

### 4.7 Error mapping (session API → protocol)

`SESSION_ENDPOINT_UNREACHABLE` and `SESSION_ENDPOINT_NOT_LOOPBACK` are **CLI-side
discovery codes**; the orchestrator never returns them. They are listed in §6 and
§8 for the operator’s diagnostics, not in the contract’s error set.

| Session API error                                        | Protocol outcome                                                                                   | UI behaviour                                                    |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `SESSION_EXPIRED` / `SESSION_CLOSED`                     | `session.state = expired/closed` + close                                                           | “Run `deployer start` again”                                    |
| `SESSION_API_VERSION_UNSUPPORTED`                        | transport failure                                                                                  | `deployer` prints the required/actual versions and exits        |
| `SETUP_ENGINE_NOT_READY`                                 | transport failure (retry)                                                                          | “Node is starting…”                                             |
| `SETUP_ALREADY_CONFIGURED` (`mode:'setup'`)              | command refused                                                                                    | open the done page; do not show the form                        |
| `RECONFIGURE_NOT_IMPLEMENTED` (`mode:'configure'` apply) | command refused; snapshot is read-only                                                             | show the current config; do not offer Apply                     |
| `REVISION_CONFLICT` / `REVISION_STALE`                   | fresh `session.snapshot`                                                                           | rebase the editor; the UI’s revision model already expects this |
| `VALIDATION_FAILED`                                      | `configuration.validation`                                                                         | field-level issues                                              |
| `IMPLEMENTATION_IN_FLIGHT`                               | attach to the existing `implementation.started`                                                    | show the active operation; disable a second Apply               |
| `RETRY_REQUIRED`                                         | `implementation.failed { code:'RETRY_REQUIRED' }`                                                  | offer Retry, not Apply                                          |
| `CANCEL_NOT_POSSIBLE`                                    | `implementation.completed { success:false, result:{ cancelled:false, irreversible:true, phase } }` | explain that the run cannot be undone                           |
| `CREDENTIALS_REQUIRED`                                   | `implementation.failed { code:'CREDENTIALS_REQUIRED' }`                                            | re-prompt; a new revision/operation                             |
| `INSTALL_FAILED` / `HANDOVER_FAILED`                     | `implementation.failed { code, message }`                                                          | show the failed step + retry                                    |
| `ORIGIN_FORBIDDEN` / `CLAIM_INVALID`                     | transport/auth failure                                                                             | do not retry in a loop; print the fix                           |

---

## 5. Module / file layout

### 5.0 Reused vs new

| Reused as-is                                                                   | New                                                      |
| ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `createInternalOrpcModule` / `@Implement` / `procedure(...).effect(...)`       | `ConfiguratorSessionModule`, controller, service         |
| `standard.zod`, `standardDomainErrorContracts`, `streamed()` / `eventIterator` | `configuratorSessionContract` + session envelope schemas |
| `SetupGateService.open`, `SetupPhase`, `isRunInFlight`, `setupTriggerRefusal`  | Session registry, revision ledger, operation idempotency |
| `HandoverOrchestratorService` + `InstallJobService` (inside the handover)      | `retry`/`cancel` typed outcomes                          |
| `OrchestrationStreamService` replay/terminal                                   | `SessionEventsService` wrapper (revision/operation)      |
| `WizardStateService.getState/getNodeStatus`                                    | `snapshot` projection                                    |
| `deriveSetupClaimToken` / `verifySetupClaim`                                   | `deriveSessionBootstrapToken` (same HMAC pattern)        |
| `SetupStreamEvent` / `SetupStepId` / `setupStreamStepStateSchema`              | Session envelope only; no duplicate step schema          |
| `RPCLink` / `createEffectClient` / `createORPCClient`                          | CLI `SessionClient` + `SessionToProtocolAdapter`         |
| Compose `svc-orchestrator` and its `3100` listener                             | Nothing (no new service, no new port)                    |

### 5.1 Orchestrator (server)

```text
packages/contracts/entities/src/entities/setup/index.ts          # export the draft/step schemas (already exists)
packages/contracts/orchestrator/modules/session/schemas.ts        # new session-only schemas
packages/contracts/orchestrator/modules/session/index.ts          # contract router
packages/contracts/orchestrator/modules/session/contract.spec.ts  # schema round-trip / paths
packages/contracts/orchestrator/index.ts                          # export * from './modules/session'

apps/api/tier/orchestrator/src/modules/configurator-session/
  configurator-session.module.ts
  configurator-session.controller.ts
  configurator-session.errors.ts
  session-auth.ts
  services/configurator-session.service.ts
  services/session-registry.service.ts
  services/session-ledger.service.ts
  services/session-events.service.ts
  configurator-session.controller.spec.ts
  services/configurator-session.service.spec.ts
  services/session-ledger.service.spec.ts
  services/session-events.service.spec.ts
```

`app.module.ts` adds `ConfiguratorSessionModule` next to `WizardModule` and
`SetupSessionModule` (lines 79–95). `main.ts` does not change: the HTTP server is
already listening before `SetupSessionService.start()` (lines 23–73), which is
what makes the session API reachable during onboarding.

`ConfiguratorSessionModule` imports:

- `WizardModule` — `SetupGateService`, `WizardStateService`;
- `SetupHealthModule` — `SetupPhase`;
- `SetupProgressModule` — `OrchestrationStreamService`;
- `HandoverModule` — `HandoverOrchestratorService` (for `retry`);
- `NodeStateModule` — `LocalNodeConfig` (for the snapshot);
- `EnvModule` — `AUTH_SECRET` for the claim/bootstrap derivation.

It exports nothing. It must **not** import `SetupSessionModule` (the boot
release) or `SetupInstallModule` (in-process provisioning is the handover’s).

### 5.2 CLI (client)

```text
apps/cli/src/session/
  session.client.ts        # createORPCClient + RPCLink + createEffectClient
  session.adapter.ts       # SessionEvent → ConfiguratorEvent
  session.service.ts       # Effect service: open, update, apply, stream, close
  session.module.ts        # Nest module wiring
  discovery.ts             # DEPLOYER_SESSION_API_URL / ORCHESTRATOR_URL / docker inspect
  session.errors.ts        # typed CLI failures + exit-code mapping
  session.client.spec.ts
  session.adapter.spec.ts
  discovery.spec.ts
```

The CLI package gains `@orpc/client`, `@orpc/effect`,
`@deployer/orchestrator-contracts`, and `@deployer/orchestrator` (for
`deriveSessionBootstrapToken`). Those are implementation-time manifest changes;
this report does not edit them.

### 5.3 Shared bootstrap token

```text
packages/orchestrator/src/session-bootstrap.ts
```

```ts
import { createHmac } from 'node:crypto'

const CONTEXT = 'deployer/configurator-session/v1'

/** The CLI's local proof: derived, never transported, never persisted. */
export function deriveSessionBootstrapToken(
    authSecret: string | undefined
): string | null {
    if (authSecret === undefined || authSecret.length === 0) return null
    return createHmac('sha256', authSecret)
        .update(CONTEXT)
        .digest('hex')
        .slice(0, 32)
}
```

This mirrors `deriveSetupClaimToken` (`setup-claim.ts` lines 43–51) so the CLI
and orchestrator derive the same value from the same `.env`/secret. It is a pure
function in the existing `@deployer/orchestrator` library; no new package.

---

## 6. Configuration / env

> The bridge/engine names below are superseded by §13.6:
> `DEPLOYER_SESSION_BIND` (bridge) and `DEPLOYER_ORCHESTRATOR_URL` /
> `DEPLOYER_ORCHESTRATOR_SOCKET` (engine). The table is kept as the original 09
> proposal.

| Variable                   | Default                               | Local / dev                                                                                                                              | Online / production                                  | Precedence                                                                                  |
| -------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `DEPLOYER_SESSION_API_URL` | unset                                 | `http://127.0.0.1:3100` or `http://svc-orchestrator:3100`                                                                                | the orchestrator’s node-local URL                    | **highest**; explicit override                                                              |
| `ORCHESTRATOR_URL`         | unset                                 | `http://svc-orchestrator:3100` (already set by the compose common config, `common/api/docker-compose.config.services.yml` lines 270–272) | the orchestrator service URL on the platform network | second                                                                                      |
| `SESSION_API_ENABLED`      | `true`                                | `true`                                                                                                                                   | `true`                                               | runtime kill switch; `false` makes every session procedure `404` (still no public exposure) |
| `SESSION_API_VERSION`      | `1`                                   | `1`                                                                                                                                      | `1`                                                  | contract/build version; not `PROTOCOL_VERSION`                                              |
| `SESSION_LEDGER_PATH`      | `/app/data/configurator-session.json` | same (the `node_config` volume)                                                                                                          | same                                                 | path override for tests                                                                     |
| `SESSION_IDLE_TTL_MS`      | `1800000` (30 min)                    | same                                                                                                                                     | same                                                 | CLI may shorten                                                                             |
| `SESSION_ABSOLUTE_TTL_MS`  | `28800000` (8 h)                      | same                                                                                                                                     | same                                                 | operator may lower                                                                          |
| `SESSION_API_TOKEN`        | unset                                 | optional fixed token for dev                                                                                                             | unset                                                | if set, accepted instead of the derived bootstrap; **dev only**                             |
| `SETUP_CLAIM_TOKEN`        | unset                                 | the setup claim (already exists)                                                                                                         | the installer’s claim                                | claim credential for `openSession({kind:'claim'})`                                          |
| `AUTH_SECRET`              | unset                                 | required for bootstrap derivation                                                                                                        | required                                             | if absent, only the claim/`SESSION_API_TOKEN` path works; log a warning                     |
| `DEPLOYER_ENV`             | `production`                          | `local`                                                                                                                                  | `production`                                         | report 12 owns the full semantics; the session API only reports it in `health`              |

Precedence rules:

1. An explicit `DEPLOYER_SESSION_API_URL` always wins; no fallback if it is set
   but unreachable (fail with `SESSION_ENDPOINT_UNREACHABLE`).
2. `ORCHESTRATOR_URL` is the existing service-discovery value; the session API
   uses it when set.
3. Otherwise the CLI tries loopback, then the compose service name, then the
   Docker inspect path.
4. `production` never falls back to a local artifact or a local orchestrator; a
   missing hosted side is a clear error, not a silent local run.

---

## 7. End-to-end flows

### 7.1 First run, online (production default)

1. Operator runs `deployer start`. The CLI reads `node_config`; `setupState` is
   `not_started` (no row).
2. The CLI ensures the orchestrator is running and waits for
   `GET :3100/health` (liveness, already mounted before Nest boots,
   `bootstrap.ts` `mountLiveness`). It resolves the session API via §3.10.
3. `health` returns `{ configured:false, phase:'collecting', sessionApiVersion:1 }`.
4. `openSession({ credential:{kind:'bootstrap', token}, client:{id,…}, mode:'setup' })`
   returns `sessionId`, `sessionToken`, `snapshot` (revision 0, no draft, phase
   `collecting`).
5. The CLI creates the relay session (report 07/08), prints the browser URL +
   pairing code, and starts the outbound tunnel.
6. The CLI subscribes to `events({ sessionId, after: snapshot.sequence })`.
7. The browser loads the hosted UI, pairs, and receives `session.snapshot` from
   the CLI (the CLI maps the session snapshot to the protocol snapshot).
8. The operator edits; the UI sends `configuration.update` (revision 1). The CLI
   calls `update` (no secrets) and emits `configuration.accepted`.
9. The UI sends `configuration.validate`; the CLI calls `validate`; the session
   API returns issues (or none); the CLI emits `configuration.validation`.
10. The UI sends `implementation.start`; the CLI prompts for the admin password
    locally (or unseals it), derives `operationId`, and calls `apply`.
11. The orchestrator:
    - checks `isRunInFlight` / configured / `setupTriggerRefusal`;
    - writes the ledger operation as `running`;
    - calls `gate.open(input)`; the gate persists choices and either opens the
      compose gate (`launching`) or starts the cluster (`clustering`);
    - the handover subscribes to `launching`, runs in-process provisioning when enabled,
      waits for the API, retargets the ingress, and records `ready`.
12. The session events flow: `setup.event` wrappers around the engine’s
    `step_detail`/`snapshot`/`log`/`completed` frames; the CLI maps them to
    `implementation.started/progress/log/completed`.
13. `phase === 'ready'` and `isConfigured()` → the session marks the operation
    `succeeded`, `appliedRevision = 1`, terminal `completed`.
14. The UI receives `implementation.completed`; the CLI may close the session
    (`close`) after the UI acknowledges, or keep it for a later `configure`.
15. The CLI proceeds to boot-existing (`02` §2.3), prints the dashboard URL.

### 7.2 First run, local dev

1. `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`; the compose stack
   is up (or the CLI starts it with the prod images built locally).
2. The setup container remains a valid compose service; the local setup UI is
   reachable at `setup.<host>` through the dev ingress.
3. The CLI resolves the session API from `ORCHESTRATOR_URL` (if it runs in the
   compose network) or `http://127.0.0.1:3100` (host-run/loopback).
4. `openSession` with the derived bootstrap (or the setup claim) works exactly as
   in production.
5. The local UI talks to the local relay, or directly to the session API with
   the claim token; the CLI uses the same contract and the same adapter.
6. No hosted relay, no registry. The protocol and the session semantics are
   identical; only the endpoints differ.

### 7.3 Reconnect (CLI restart while the orchestrator runs)

1. The orchestrator keeps the session and the running operation; the CLI’s
   in-memory token is gone.
2. The CLI calls `openSession` with the same `client.id` and the bootstrap
   token. The registry sees an active session for that client and **rotates the
   token** (the old token is revoked) instead of creating a second session.
3. The snapshot shows the current revision, the active operation and the current
   phase. The CLI subscribes with `after = snapshot.sequence`.
4. If the operation is still `running`, the CLI re-emits `implementation.started`
   with the same `operationId`; it does not call `apply`.
5. If the operation completed while the CLI was away, the snapshot’s `operation`
   is `succeeded`; the CLI emits `implementation.completed` after the UI
   re-pairs.
6. The relay session (browser side) may have expired; the CLI creates a new one
   and prints a new URL. The node work is unaffected.

### 7.4 Orchestrator restart

1. The process restarts; `SetupPhase` starts at `awaiting`; `SetupSessionService.start()`
   re-reads `node_config` and either serves the wizard (`collecting`) or takes
   the restart path (`open(undefined)` on a configured node).
2. All session tokens are invalid. The ledger survives.
3. The CLI calls `health`; if the phase is still `awaiting`, it waits/retries
   (`SETUP_ENGINE_NOT_READY`) until `collecting`/`launching`.
4. `openSession` re-attaches (same `client.id`) and returns a snapshot:
    - if `setupState === 'setup_done'` and the ledger had a `running` operation,
      the operation is `succeeded` with `result.recovered = true`;
    - otherwise the operation is `interrupted`; the CLI emits
      `implementation.failed { code:'ORCHESTRATOR_RESTARTED' }`.
5. The progress history (the in-memory `ReplaySubject`, 200 events) is lost; the
   snapshot carries the current steps and the ledger’s terminal event. The UI
   renders the snapshot, not a replayed history.
6. A retry requires the admin password again (the gate’s `pendingTrigger` is
   memory-only). The CLI re-prompts and calls `apply` with a new revision.

### 7.5 Join (remote strategy)

1. The operator runs `deployer join <url>`; the CLI opens a session in `setup`
   mode with `strategy:'remote'`.
2. The draft carries `serverUrl` and the swarm/mesh options, but **not** the
   fleet token; the token is a secret.
3. `apply` composes `setupInitializeRemoteInputSchema` from the draft + the
   fleet token supplied by the CLI (prompted locally or sealed).
4. The gate opens; `SetupGateService.entryModeFrom` may found a local swarm and
   the handover/API joins the target cluster from the grant (the existing
   two-phase behavior, `setup-gate.service.ts` lines 297–348).
5. The session events are the same; the step vocabulary includes
   `initialize_swarm`, `start_api`, `await_api_boot`, `promote_ingress`.

### 7.6 Upgrade

`deployer upgrade` is a local lifecycle command (report 03). It does not use the
session API: migrations and the restart pipeline are owned by
`BootstrapOrchestratorService` / in-process provisioning, not by a configurator session.
If a post-upgrade configuration change is needed, it uses `configure` once the
engine supports it (§3.8).

### 7.7 Browser refresh

1. The UI reloads; the relay re-pairs or the browser reconnects with its session
   secret.
2. The CLI already holds the latest `SessionSnapshot` and the event stream; it
   sends the protocol `session.snapshot` immediately.
3. If the CLI itself reconnected, it calls `snapshot` and subscribes with
   `after`; the UI sees the snapshot first, then only newer events.
4. The UI never calls the session API in online mode; it only sees protocol
   events.

---

## 8. Failure modes

| Failure                                 | Detection                                                    | Behaviour                                                                                                               | Recovery                                                                         |
| --------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Orchestrator not up                     | `ECONNREFUSED` / `health` timeout                            | CLI retries with backoff; `deployer start` waits                                                                        | Start/wait for the orchestrator; exit 5 if the deadline passes                   |
| CLI request timeout                     | `RPCLink` deadline / abort                                   | The call is aborted; unary calls are retried only with the same `operationId`; `apply` is never blindly repeated        | Reconnect with `after`; read `snapshot`                                          |
| Relay / tunnel loss                     | the CLI’s outbound WSS closes                                | The node work continues; the CLI keeps the session and its event stream; the browser shows “reconnecting”               | CLI reconnects to the relay; the UI re-pairs and gets a snapshot (report 08)     |
| Browser refresh                         | a new browser connection                                     | The UI gets `session.snapshot` from the CLI, then events after `sequence`; the session API is not called by the browser | Automatic                                                                        |
| CLI process loss                        | the orchestrator sees no client, but the operation continues | The session stays until TTL; the implementation is not aborted; a restart re-attaches with the bootstrap token          | Re-run the CLI; `snapshot`/`events` reconcile                                    |
| HTTP up, setup session not released     | `phase === 'awaiting'`                                       | `openSession` → `503 SETUP_ENGINE_NOT_READY`                                                                            | CLI retries; `main.ts` releases the session before the CLI is expected           |
| Session token lost (CLI restart)        | `401` / no token                                             | CLI re-opens with the bootstrap token; the registry rotates the token for the same `client.id`                          | Automatic                                                                        |
| Session expired                         | `410 SESSION_EXPIRED`                                        | CLI re-opens; a new browser session is created                                                                          | Automatic; the node work is unaffected                                           |
| Stream drop                             | iterator error / no heartbeat                                | CLI reconnects with `after = lastSequence`; the server replays or sends a fresh `session.snapshot`                      | Automatic                                                                        |
| Replay buffer overflow                  | `after < emittedCount - 200`                                 | Server starts the iterator with a fresh `session.snapshot`; the client replaces its state and dedupes by `sequence`     | Automatic                                                                        |
| Duplicate `apply` (retry)               | same `operationId`                                           | `200` with the existing operation, `deduped:true`                                                                       | No second run                                                                    |
| Concurrent `apply` (different op)       | `running` operation                                          | `409 IMPLEMENTATION_IN_FLIGHT` with the active operation                                                                | UI waits or retries after; no auto-cancel                                        |
| `apply` on a configured node            | `isConfigured()`                                             | `409 SETUP_ALREADY_CONFIGURED` (setup) / `409 RECONFIGURE_NOT_IMPLEMENTED` (configure)                                  | `configure` is read-only until the reconfigure engine exists                     |
| Cancel after `launching`                | phase                                                        | `409 CANCEL_NOT_POSSIBLE`, `irreversible:true`                                                                          | Let the run finish; retry only on failure                                        |
| Orchestrator crash mid-apply            | ledger `running` on boot                                     | `succeeded` if `setup_done`, else `interrupted`                                                                         | Re-prompt credentials and `apply` (new revision)                                 |
| Credentials lost after restart          | ledger/`pendingTrigger` null                                 | `409 CREDENTIALS_REQUIRED` on retry                                                                                     | CLI re-prompts; the admin may already exist, but provisioning needs the value    |
| Provisioning failed                     | phase `failed`, stream `error`                               | Operation `failed`, `INSTALL_FAILED` with the redacted reason                                                           | `retry` re-runs the handover; provisioning is resumable/idempotent                |
| Handover failed (ingress/API)           | phase `failed`, stream `error`                               | Operation `failed`, `HANDOVER_FAILED`                                                                                   | `retry` (same as the wizard)                                                     |
| Ingress swap                            | browser fetch fails; CLI tunnel drops                        | The session API is on `3100`, not through the ingress, so the engine stream survives; the CLI reconnects the relay      | Automatic                                                                        |
| Duplicate browser tabs                  | two `configuration.update`s                                  | CAS on revision; the loser gets `REVISION_CONFLICT` and a fresh snapshot                                                | UI rebases                                                                       |
| Version mismatch                        | `health.sessionApiVersion` / `426`                           | CLI refuses to open; prints required/actual                                                                             | Install the matching CLI/orchestrator                                            |
| Ledger disk full                        | write fails                                                  | `apply` → `503 SESSION_LEDGER_UNAVAILABLE`; no run without idempotency                                                  | Free space; retry                                                                |
| Payload too large                       | body limit                                                   | `413`                                                                                                                   | The draft is small; a huge payload is a bug                                      |
| Browser `Origin` / DNS rebinding        | request header                                               | `403 ORIGIN_FORBIDDEN`                                                                                                  | Use the CLI/relay; no CORS to add                                                |
| Another local process creates a session | no claim/bootstrap                                           | `401 CLAIM_REQUIRED`                                                                                                    | The operator’s claim or the CLI’s derived token                                  |

---

## 9. Security

### 9.1 Threat model

| Adversary                                      | Capability                                                      | Mitigation                                                                                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A local unprivileged process on the node       | Can reach `127.0.0.1:3100` if published, or the compose network | Bearer token from claim/bootstrap; no unauthenticated mutations; session token scoped to one session; timing-safe compare; TTL                 |
| A malicious web page in the operator’s browser | Can issue cross-origin requests to loopback                     | Reject `Origin`; no CORS on session routes; no cookies; the token is not in a URL                                                              |
| Another container on the compose network       | Can reach `svc-orchestrator:3100`                               | Same bearer token; the session API is not a generic tunnel; the gate’s existing mutation surface is unchanged                                  |
| A compromised relay                            | Sees protocol frames                                            | It never sees the session token or the session API; it routes opaque configurator frames. Secrets are prompted locally or sealed (report 13)   |
| A malicious UI                                 | Can send any protocol command                                   | The CLI validates and maps; the session API independently validates revision/operation/auth; `apply` requires the CLI’s token, not the UI’s    |
| A stolen `AUTH_SECRET`                         | Can derive the bootstrap token                                  | This is the node’s root secret; if stolen, the node is already owned. The claim derivation has the same property (`setup-claim.ts` lines 7–13) |

### 9.2 Authentication and the claim handshake

- **`openSession` is the claim handshake.** It accepts either:
    - `credential.kind = 'bootstrap'`: the CLI’s HMAC-derived token (§5.3). This
      is the primary path: the CLI and orchestrator share `AUTH_SECRET`, so no
      token is transported over the relay or stored in a URL.
    - `credential.kind = 'claim'`: the installer’s one-time claim
      (`SETUP_CLAIM_TOKEN` / `deriveSetupClaimToken(AUTH_SECRET)`), for a local UI
      that wants a session directly.
- On success, the server returns a **session token**: 32 random bytes, base64url,
  stored only as a SHA-256 hash in the registry, compared in constant time. It is
  returned once and never logged.
- All other procedures require `Authorization: Bearer <sessionToken>`, and
  **only** that header: never a query parameter, never a cookie, never a URL
  fragment. The controller reads `context.request.headers` (the same shape
  `setupClaimFromRequest` handles, `setup-claim.ts` lines 79–92) and throws a
  typed `ORPCError` on failure. This keeps the token out of logs, browser history
  and `Referer` headers.
- **No auth stack import.** The orchestrator must not import `AuthModule`
  (`docs/architecture/14-orchestrator.md` §14.2). This is an HMAC/bearer check,
  not a platform session.
- **`SESSION_API_TOKEN`** is a dev-only fixed token; if set, it is accepted in
  place of the derived bootstrap. It is never set in production.
- **Claim single-use**: the setup claim is already single-use at the setup edge
  (`apps/setup/src/lib/server/claim.ts` lines 152–220). The session API reuses
  `verifySetupClaim`, not the edge’s cookie state; a claim replay after the
  first exchange is refused by the edge, and the session API’s own registry
  refuses a second session for a different client while one is active.

### 9.3 Network exposure

- The session router is on the existing `3100` host. It has no new listener and
  no ingress route. `svc-orchestrator` publishes no port in either compose stack
  (`docker-compose.services.dev.yml` lines 127–132; `docker-compose.prod.yml`
  lines 187–340).
- If an operator/CLI publishes it for local dev, the only acceptable mapping is
  `127.0.0.1:3100:3100`. The CLI must reject a discovered mapping whose host IP
  is not loopback (`0.0.0.0`, a LAN IP, or a mesh IP) with
  `SESSION_ENDPOINT_NOT_LOOPBACK`.
- No CORS headers are added for the session routes. The shared CORS middleware
  (`bootstrap.ts` lines 30–80) may answer a preflight for an allowed origin, but
  the session handler rejects any request carrying `Origin` (or a
  `Sec-Fetch-Site: cross-site` header). The CLI sends neither.
- `health` is unauthenticated but returns only versions, booleans and the phase;
  no configuration, node id, or secret.

### 9.4 Secrets

- The draft, snapshot, events and ledger contain **no** admin password, fleet
  token, mesh join token, or database password.
- `apply` is the only procedure that accepts secrets; they are merged into the
  `SetupInitializeInput` in memory, passed to `gate.open`, and dropped. The gate
  already keeps the trigger payload in memory only (`setup-gate.service.ts`
  lines 68–90) and never persists it.
- Logs from in-process provisioning are already redacted (`install-job.redact.ts`); the
  session API wraps them without adding the config.
- The CLI’s own credential storage is report 04; the session token is ephemeral
  and never written to `~/.config/deployer/credentials.json` (that file is for
  the platform API token).

---

## 10. Migration / rollout

| Phase                     | What ships                                                                                                                                                                             | What is still true                                                                                   | Gate                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **0. Contract + module**  | `configuratorSessionContract`, `ConfiguratorSessionModule`, controller + ledger + tests. `SESSION_API_ENABLED=true` by default (the router is token-protected; no client uses it yet). | `setupAppContract` unchanged; the setup UI works.                                                    | Contract + unit tests; no UI dependency                                                    |
| **1. Local CLI**          | CLI session client, discovery, adapter; `deployer start` opens the session and drives local setup. The setup UI may still be used.                                                     | Both surfaces share `SetupGateService`/`SetupPhase`/`HandoverOrchestratorService`; no second engine. | Gate B: first-run local end to end with no hosted relay                                    |
| **2. Hosted CLI + relay** | Hosted UI + relay (reports 05–08); the CLI is the only session-API client.                                                                                                             | The setup UI remains a supported fallback during the transition.                                     | Gate C                                                                                     |
| **3. Registry default**   | Production uses registry images; local build is the explicit override.                                                                                                                 | Same session API, same contract.                                                                     | Gate D                                                                                     |
| **4. Delete**             | Remove the setup app’s mutating/stream procedures from `setupAppContract` and `wizard.controller.ts` once no UI calls them; remove the browser SSE parser.                             | `SetupGateService` etc. remain (the engine).                                                         | Gate E: an upgrade from the previous release is proven; no UI calls the removed procedures |

Feature flag:

- `SESSION_API_ENABLED=false` makes every session procedure return `404`
  (or the module is not imported). Default `true`; it is a kill switch, not a
  fork. The engine and the setup UI are unaffected.
- `SESSION_API_VERSION` is bumped when the contract changes incompatibly. The
  CLI’s build declares the version it requires; `health` advertises the
  orchestrator’s. No silent compatibility shim.

What is **not** deleted in this report’s scope:

- `setupAppContract` and `wizard.controller.ts` stay until Gate E (report 14
  owns the deletion). The new session API is additive.
- `apps/setup` stays a compose service (the dual-mode requirement).
- `SetupSessionService` (boot release) stays; it is not the configurator
  session.

---

## 11. Acceptance criteria

1. **Contract:** `configuratorSessionContract` is in
   `@deployer/orchestrator-contracts`, builds with `standard`/`zod`, and has no
   dependency cycle (`contracts-entities → orchestrator-contracts`).
2. **Stack reuse:** the controller uses `@Implement` + `procedure(...).effect(...)`
   on the existing `createInternalOrpcModule`; the stream uses `streamed()` /
   `eventIterator`; there is no `express` route, no manual `text/event-stream`,
   no custom frame parser.
3. **Engine reuse:** `apply` calls `SetupGateService.open`; in-process provisioning
   runs only through `HandoverOrchestratorService`; no new Docker/swarm/migration
   owner exists.
4. **Revision:** `update` is CAS; `apply` is idempotent by `operationId`;
   duplicate apply returns the same operation; a stale revision gets a typed
   `409` and a fresh snapshot.
5. **Stream:** a client reconnecting with `after=sequence` receives only newer
   events or a fresh snapshot; the terminal event is replayed from the ledger
   after an orchestrator restart.
6. **Security:** `openSession` requires a claim/bootstrap; all other procedures
   require a bearer token; `Origin` is refused; no secret appears in the draft,
   snapshot, event, or ledger.
7. **Dual-mode:** the same image/contract works with `DEPLOYER_ENV=local` and
   `production`; no compose file is edited; no new service is required; a
   discovery failure is a clear typed error, not a silent local fallback.
8. **Failure:** orchestrator restart, duplicate apply, cancel-after-launching,
   and install/handover failure each produce the documented typed outcome.
9. **Tests:** unit tests for the registry/ledger/revision/idempotency; a
   controller test against a fake engine; an integration test that drives
   `open → update → validate → apply → events → completed` with a fake
   `SetupGateService`/`OrchestrationStreamService`; a CLI adapter test mapping
   `SessionEvent` → `ConfiguratorEvent`.

---

## 12. Open questions

> Q1, Q4, Q5, Q6 and Q8 below are superseded by the merged position in §13
> (engine `3100` + local bridge `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or a Unix
> socket, SQLite `setup_run`, CLI-generated per-run token, one setup run, local
> UI through the CLI bridge).

| #   | Question                                                                                                                                                   | Recommendation                                                                                                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | **How does a host-run CLI reach `3100` without a compose edit?** The compose files publish no orchestrator port; `15-configurator.md` says it is internal. | Make the session API a router on the existing host (this report). For local dev, let the CLI compose an **additive** override that publishes `127.0.0.1:3100:3100`, or run the CLI in the compose network. Report 03/12 owns the exact mechanism; do not add a tracked compose service. |
| Q2  | **Does `configure` reuse `SetupGateService.open()`?** The gate is one-shot.                                                                                | No. Report 10 must add a reconfigure engine; until then `openSession({mode:'configure'})` is read-only and `apply` returns `409 RECONFIGURE_NOT_IMPLEMENTED`. Do not fake it.                                                                                                           |
| Q3  | **Cancel semantics after the gate opens.** The protocol says “cooperatively”; the engine has no cancel.                                                    | Reject with `CANCEL_NOT_POSSIBLE` once `launching`; the UI shows `completed { success:false, result:{cancelled:false, irreversible:true} }`. If the operator wants true cancellation, it is a separate engine feature (Docker/swarm task removal), not a session-API flag.              |
| Q4  | **Durable ledger vs in-memory.** A JSON file is a new artifact next to `node_config`.                                                                      | Keep the ledger: without it, a restart loses revisions and idempotency, and `configure` cannot continue. It is a journal, not a state machine. If the operator rejects a second file, use a table in the local SQLite with a migration (report 10), not memory.                         |
| Q5  | **Bootstrap token vs operator claim as the CLI’s primary credential.**                                                                                     | Bootstrap (HMAC of `AUTH_SECRET`) primary; claim for the local UI. The bootstrap never crosses the relay or a URL.                                                                                                                                                                      |
| Q6  | **One active session per node, or many?**                                                                                                                  | One, keyed by `client.id`; a second client gets `SESSION_ACTIVE`. Setup is serialized; multiple sessions would race the gate.                                                                                                                                                           |
| Q7  | **Separate `progress`/`logs` iterators or one `events` with a filter?**                                                                                    | One `events` iterator carrying `session.snapshot`, `session.state` and `setup.event`; the CLI demultiplexes. Add a query filter only if a consumer proves the bandwidth matters.                                                                                                        |
| Q8  | **Does the local UI call the session API directly?**                                                                                                       | Through the CLI/relay for parity. Direct is a dev-only fallback with the claim token; same contract, same client library.                                                                                                                                                               |
| Q9  | **Protocol `implementation.cancelled` vs `completed { success:false }`.**                                                                                  | Report 06 decides; this API returns a typed `CancelResult` either way.                                                                                                                                                                                                                  |
| Q10 | **Should the session API advertise the configurator `PROTOCOL_VERSION` in `health`?**                                                                      | Yes, informationally, so the CLI can print a mismatch before contacting the relay. It does not negotiate the protocol; report 06/07 does.                                                                                                                                               |

---

## 13. Cross-report reconciliation (09 vs 10)

Report 10 owns the setup **decision engine** — the state machine, validation,
persistence, install/handover orchestration and the durable run. This report owns
the **local host** — the oRPC surface, the process, discovery, security and the
CLI adapter. The two overlap on the contract and the session lifecycle. Where
this section differs from the earlier sections above, **this section is the
recommendation**; the earlier text remains as the original 09 proposal for
traceability.

### 13.1 Decision table

| Topic                     | 09 proposed                                                                                                                 | 10 proposed                                                                                                                                                                                                                                | Recommendation                                                                                              | Why                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Contract package**      | `@deployer/orchestrator-contracts/modules/session`                                                                          | new `@deployer/setup-contracts` (`setupSessionContract`)                                                                                                                                                                                   | **10: new `@deployer/setup-contracts`**                                                                     | Setup is a domain consumed by the UI, CLI, relay and orchestrator. A dedicated package keeps the orchestrator’s boot contract (`status`/`gate`/`boot`/`handover`) small and stops the relay/UI depending on boot-authority internals. The orchestrator still **serves** the contract; this is not a return to `@deployer/bff-contracts` ownership.                                                      |
| **Route / namespace**     | `/orchestrator/session/*`                                                                                                   | `session.*` under `/setup/session`                                                                                                                                                                                                         | **10: `session.*` under `/setup/session/*`**                                                                | The wire should name the setup domain, not the host process. `/orchestrator/*` is the boot authority’s internal API and should stay narrow. During the transition the setup app’s `/setup/*` proxy would also forward `/setup/session/*`; the session token is still required, and the proxy is deleted in report 10’s phase 2. Do not add `/setup/session` to the setup claim’s unauthenticated paths. |
| **Durable journal**       | JSON ledger at `SESSION_LEDGER_PATH` (`configurator-session.json`)                                                          | SQLite `setup_run` + `setup_run_step` rows                                                                                                                                                                                                 | **10: SQLite `setup_run`/`setup_run_step`**                                                                 | The run state must be transactional with `node_config` and survive a crash; a JSON file is a second store that can drift, cannot be queried for `failedPhase`/attempts, and cannot share a transaction with the node row. The orchestrator already owns the local SQLite. The JSON file is at most a Phase 0 fallback, not the target.                                                                  |
| **Apply semantics**       | `apply` calls `SetupGateService.open(input)`; the gate opens at `launching`                                                 | `SetupRunService.apply` re-validates, persists **all** choices, sets `setup_in_progress`, starts the run; the gate opens at `installing`/`launching` (compose immediately, swarm after the cluster is active)                              | **10: `SetupRunService.apply`**                                                                             | The current gate cannot express `preflight`, does not persist `swarmConfig`/remote `strategy`/`managedWeb`, never writes `setup_in_progress`, and `isReady()` closes on `failed`. Report 10 fixes those P0/P1 defects. `SetupGateService` remains the gate/persist collaborator and a **latch**; it is not the run.                                                                                     |
| **Retry semantics**       | `retry` clears the failure, resets the phase and calls `HandoverOrchestratorService.attempt()`                              | `session.retry` re-enters `applying/<failedPhase>`: cluster, install, boot or handover                                                                                                                                                     | **10: phase-aware retry**                                                                                   | A cluster failure retried as a handover never creates a swarm; a migration failure retried as a handover does not resume the install. `HandoverOrchestratorService.attempt()` is only the `booting`/`handover` branch. The `retry` endpoint, the `RETRY_REQUIRED` guard and “retry, don’t blindly re-apply” stay from 09.                                                                               |
| **Session ownership**     | One configurator session object owned by the orchestrator, with a token issued by `openSession`; the CLI is the only client | Three-way split: orchestrator owns the **run**, CLI owns the **transport session**, relay owns its **session**                                                                                                                             | **10: three-way split**                                                                                     | The word “session” was doing three jobs. The engine owns `runId`/status/phase/revision/operation/steps; the CLI owns pairing, tunnel, command dedupe and last sequence; the relay owns its session/pairing state. This resolves the brief’s “CLI owns the setup session” ambiguity.                                                                                                                     |
| **Local token / open**    | `openSession` exchanges a claim/bootstrap for an engine-issued session token                                                | CLI generates a random per-run token in a 0600 file (`SETUP_SESSION_TOKEN_FILE`); the engine verifies it; the first call is `session.snapshot`                                                                                             | **10: CLI-generated per-run token**, with 09’s claim/bootstrap as a **transitional fallback**               | Per-run rotation is stronger than an `AUTH_SECRET`-derived long-lived value. The engine has one run, not a session registry; `openSession` and the engine-issued token are redundant. Keep a small unauthenticated `session.health`/discovery call.                                                                                                                                                     |
| **Snapshot shape**        | `sessionSnapshotSchema` with `sessionId`, narrow `phase`, `steps`, `operation`, `capabilities`                              | `setupSnapshotSchema` with `runId`, `status` + `phase`, `configuration` (redacted), `validation`, `preflight`, `capabilities`, `progress`, `steps`, `gate`, `issues`, `destination`, `node`, `versions`, `managedWeb`, `database`, `swarm` | **10: `setupSnapshotSchema`**                                                                               | The UI and CLI must render capabilities, blockers, versions and destination from the engine, not re-derive them. 09’s snapshot was a transport projection; 10’s is the domain snapshot.                                                                                                                                                                                                                 |
| **Update / apply inputs** | `sessionDraftSchema` + `sessionApplyInputSchema` (secrets only on apply)                                                    | `setupConfigurationUpdateSchema` (`revision`, `commandId`, `patch`, sealed secrets) + `setupApplySchema` (`revision`, `operationId`, optional retry)                                                                                       | **10’s schemas**, with 09’s “no secret in the draft/snapshot” rule                                          | 10’s `patch`/`commandId`/sealed-secret model is the complete revision semantics; 09’s separate `secrets`-on-apply is a subset. The rule that the snapshot/event/ledger never contains a secret stays.                                                                                                                                                                                                   |
| **`configure`**           | Read-only session on a configured node; `apply` → `RECONFIGURE_NOT_IMPLEMENTED`                                             | Not in the state machine; `succeeded` is terminal except host reset                                                                                                                                                                        | **10’s state machine + 09’s read-only stopgap**                                                             | Report 10 does not define a reconfigure path; re-running `open()` is unsafe. A read-only snapshot is an honest stopgap until report 10 or a later report adds `SetupReconfigureService`.                                                                                                                                                                                                                |
| **Port / host**           | Engine session API on the orchestrator’s existing `3100` oRPC host; the CLI consumes it                                     | No browser-facing port of its own: the contract is served by the orchestrator. Report 05 proposed a CLI bridge on `3110`; **agent 13 resolved it to `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or a Unix socket)**.                           | **Engine `3100` (internal) + browser bridge on `DEPLOYER_SESSION_BIND` (default `127.0.0.1:3010`, or UDS)** | The browser cannot reach the container’s `3100` without publishing it; a loopback/UDS bridge gives the local UI a reachable, CORS-free, token-scoped endpoint while the engine stays internal. The bridge is a typed oRPC pass-through, not a second engine.                                                                                                                                            |

### 13.2 What I would change in this report (09)

- **§3.1 / §4.1 / §4.5:** move the contract from
  `@deployer/orchestrator-contracts/modules/session` to
  `@deployer/setup-contracts/modules/session`; rename `ConfiguratorSessionModule`
  to report 10’s `SetupEngineModule` and the service to `SetupRunService`.
- **§3.4 / §3.5:** replace “configurator session” with **setup run**; use
  `runId`, not `sessionId`, on the engine wire. Drop `openSession` and the
  engine-issued token; adopt the CLI-generated `SETUP_SESSION_TOKEN_FILE` model
  (report 10 §10.4). Keep the claim/bootstrap derivation only as the transitional
  path while the setup container exists.
- **§3.5 / §5.1:** replace `SessionLedgerService` and `SESSION_LEDGER_PATH` with
  `SetupRunRepository` (`setup_run` / `setup_run_step`). Keep the revision CAS,
  `commandId`/`operationId` idempotency, terminal replay and “journal is not the
  decision” rules; they move into the run row.
- **§3.5.3 / §3.7:** `apply` calls `SetupRunService.apply` (re-validate, persist
  all choices, `setup_in_progress`, start the run); `SetupGateService.open` is
  the collaborator that persists/opens and latches `gateOpenedAt`, not the
  top-level apply. Adopt the `installing`/`launching` gate timing.
- **§3.5.5 / §3.7:** `retry` calls `SetupRunService.retry({ operationId })` and
  dispatches by `failedPhase`; `HandoverOrchestratorService.attempt()` is only
  the `booting`/`handover` branch.
- **§3.8:** keep the read-only `configure` stopgap, but label it as outside
  report 10’s canonical state machine; it is a separate engine capability.
- **§4.2 / §4.3:** adopt report 10’s `setupSnapshotSchema`,
  `setupConfigurationUpdateSchema`, `setupApplySchema`, `setupIssueSchema` and
  `setupRunErrorSchema`; 09’s `sessionSnapshotSchema`/`sessionDraftSchema` become
  aliases or projections, not separate definitions.
- **§4.4 / §4.5:** change paths to `/setup/session/*` and procedure names to
  `session.snapshot`/`update`/`validate`/`apply`/`cancel`/`retry`/`events`/
  `preflight`/`probeDatabase`; keep the `health`/discovery procedure.
- **§4.7 / §8 / §11:** align error codes to report 10’s `SETUP_*` catalog
  (`SETUP_RUN_IN_FLIGHT`, `SETUP_REVISION_CONFLICT`, `SETUP_NOT_CANCELLABLE`,
  `SETUP_ORCHESTRATOR_RESTARTED`, …) and use `failedPhase`/`gateOpenedAt` in the
  restart and retry rows.
- **§6:** remove `SESSION_LEDGER_PATH`, `SESSION_API_TOKEN` and the separate
  `SESSION_API_VERSION` **wire negotiation**; the contract package version stays
  as build metadata, while report 10’s `versions`/`protocolVersion` fields carry
  the three canonical versions. Use report 10’s `SETUP_SESSION_TOKEN_FILE`,
  `SETUP_SESSION_TTL_MS`, `SETUP_APPLY_TIMEOUT_MS`, `SETUP_HANDOVER_TIMEOUT_MS`,
  `SETUP_VERIFY_TIMEOUT_MS`. Keep `DEPLOYER_SESSION_API_URL` and the dual-mode
  discovery.
- **§10:** defer the engine phases/deletions to report 10; keep 09’s host,
  discovery, security and CLI-adapter rollout.

### 13.3 What I would keep from report 10

- The canonical state machine: `SetupRunStatus` + `SetupRunPhase` + the
  `node_config.setupState` axis; `setup_done` = provisioned,
  `succeeded` = converged; `failedPhase` for retry.
- The gate latch (`gateOpenedAt`): a failed run after the gate does not close
  the API’s permission.
- `SetupRunService` as the only contract-facing orchestrator, with
  `SetupConfigurationService`, `SetupValidationService`, `SetupSnapshotService`,
  `SetupEventsService` and `SetupRunRepository`.
- The SQLite `setup_run`/`setup_run_step` journal, bounded event buffer and
  `reset: true` replay rule.
- The rich `SetupSnapshot` / `SetupConfigurationUpdate` / `SetupApply` schemas,
  redacted secret view (`missing`/`provided`), capabilities, versions,
  destination, preflight and `issues`.
- The P0 fixes: `configuredAt`, full choices at apply, `setup_in_progress`,
  `markProvisioned`, gate latch.
- In-process provisioning (`InstallJobService.runLocalProvisioning`) as the
  canonical local executor; the API-side `LocalInitializationService` is the
  legacy duplicate to delete.
- The phase-aware retry and the partial-install rules.
- The three-way session ownership and the CLI-generated per-run token.

### 13.4 What I would keep from this report (09)

- The **host/process model**: an in-process orchestrator module on the existing
  oRPC host at `3100`, no sidecar, no new listener, no new mandatory compose
  service, no compose edit.
- The **dual-mode** section: local works inside the existing compose
  `svc-orchestrator`; production never publishes the session API; discovery via
  `DEPLOYER_SESSION_API_URL` → `ORCHESTRATOR_URL` → loopback → compose DNS →
  Docker inspect; a clear failure, never a silent local fallback.
- **Security**: loopback/network boundary, no CORS, reject `Origin`, header-only
  bearer token, no secret in the snapshot/events/journal, claim only as the
  transitional path.
- **Streaming**: one `session.events` event iterator, `streamed()` /
  `eventIterator`, snapshot first then deltas after `sequence`, per-subscriber
  backpressure/overflow reset, heartbeat.
- **CLI adapter**: `SessionEvent` → `ConfiguratorEvent`, revision/operation
  passthrough, reconnect from the last sequence, no second state machine.
- **Boot order** and the failure analysis for “orchestrator not up”, “stream
  drop”, “API not ready”, “CLI loss”, “relay loss”.
- The **acceptance criteria** that concern the host, discovery, security and the
  CLI adapter; the engine criteria come from report 10.

### 13.5 Net merged design

```text
CLI (transport session, pairing, tunnel, local token)
  │  session.* over oRPC HTTP RPCLink to 127.0.0.1:3100
  ▼
Orchestrator — SetupEngineModule (in-process)
  ├─ setupSessionContract  (@deployer/setup-contracts, /setup/session/*)
  ├─ SetupRunService       (status/phase/revision/operation/gate latch)
  ├─ SetupRunRepository    (setup_run / setup_run_step in local SQLite)
  ├─ SetupEventsService    (eventIterator: snapshot + step/log deltas)
  └─ existing engine: SetupGateService, ClusterOrchestratorService,
     InstallJobService, HandoverOrchestratorService, IngressHandoverService
```

The CLI owns the transport session and the per-run token; the orchestrator owns
the run and every setup decision; the relay owns only pairing and the opaque
frame pipe. `setup_done` means the database/schema/admin exist; `succeeded` means
the ingress converged and setup withdrew. Apply is the irreversible point; the
gate is a latch opened at `installing`; retry re-enters `failedPhase`; a restart
converts `applying` to `failed / SETUP_ORCHESTRATOR_RESTARTED` and never
auto-resumes.

### 13.6 Port and host: engine `3100`, browser bridge `DEPLOYER_SESSION_BIND`

Agent 13 resolved the bridge/port conflict. The CLI browser bridge is
**`DEPLOYER_SESSION_BIND=127.0.0.1:3010`** (or a Unix socket), not `3110`. The
engine stays internal on the orchestrator’s `3100`, reached by the CLI through
**`DEPLOYER_ORCHESTRATOR_URL`** or **`DEPLOYER_ORCHESTRATOR_SOCKET`**. These are
two different surfaces with two different consumers:

| Surface                                          | Listener                                                                                                                                                | Consumer             | Exposure                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------- |
| **Engine session API** (`setupSessionContract`)  | orchestrator `3100`, same oRPC host as `/orchestrator/*` and `/setup/health`; reached via `DEPLOYER_ORCHESTRATOR_URL` or `DEPLOYER_ORCHESTRATOR_SOCKET` | the CLI only         | compose/swarm network; **no published host port** |
| **CLI browser bridge** (outer envelope/contract) | CLI `DEPLOYER_SESSION_BIND=127.0.0.1:3010`, or a Unix socket                                                                                            | the local browser UI | loopback/UDS only; `Origin` check + pairing token |
| **Hosted UI transport**                          | hosted relay (HTTPS/WSS), separate deployable                                                                                                           | the hosted browser   | public; no route to the node                      |

**Recommendation: keep `3100` for the engine, bind the browser bridge to
`DEPLOYER_SESSION_BIND` (default `127.0.0.1:3010`, or a Unix socket), and do not
merge them.** In the shared brief’s terminology, the **Session API** is the
CLI-facing engine surface on `3100`; the `DEPLOYER_SESSION_BIND` listener is the
**browser-facing bridge**, not the Session API. The local UI must reach the
**CLI bridge**, not the orchestrator directly.

Why:

- The browser cannot reach the orchestrator container’s `3100`: compose publishes
  no port (`docker-compose.services.dev.yml` lines 127–132;
  `docker-compose.prod.yml` lines 187–340), and `15-configurator.md` §15.1 says
  `3100` is internal. Publishing it to the host would expose the engine surface to
  the LAN and break that rule.
- The bridge is loopback/UDS only, checks `Origin`, and holds the **engine
  token**. The browser never sees the engine token; it holds only the bridge
  pairing/browser token.
- The bridge is a **typed oRPC pass-through over the outer envelope/contract**:
  it accepts the browser’s `session.*` calls/events, validates the outer
  envelope, and forwards them to the engine over the inner contract. It is not a
  second implementation — no run state, no event buffer, no validation, no
  revision logic.
- The bridge gives the local UI the same topology as the hosted UI: browser →
  session peer (relay or bridge) → engine. The UI code and contract are identical;
  only the link URL changes.
- The CLI already has to reach the engine; the bridge reuses that connection. It
  needs no `host.docker.internal`, no `extra_hosts`, and no compose edit.
- A Unix socket is the strictest option: no TCP port at all, and the socket file’s
  permissions are the local boundary.

```text
hosted:  browser ──HTTPS/oRPC+SSE──► relay ◄──outbound WSS── CLI ──HTTP 3100──► orchestrator
local:   browser ──WS 127.0.0.1:3010 (or UDS)──► CLI bridge ──HTTP 3100──► orchestrator
```

- **Engine:** `DEPLOYER_ORCHESTRATOR_URL` (default
  `http://127.0.0.1:3100` when host-local, or `http://svc-orchestrator:3100`
  when the CLI is in the platform network) or `DEPLOYER_ORCHESTRATOR_SOCKET`
  (Unix socket). The CLI uses the socket when set, otherwise the URL. `3100`
  stays unpublished.
- **Bridge:** `DEPLOYER_SESSION_BIND` (default `127.0.0.1:3010`, or
  `unix:/path/to/session.sock`). It is started only in `local` mode; production
  uses the hosted relay and does not start the bridge.
- If the bridge binds a TCP loopback port, `setup-runtime.json` (report 05 §3.3)
  points the local UI at `ws://127.0.0.1:3010/rpc`. If it binds a Unix socket, the
  browser cannot dial a UDS directly: the local setup host (or a same-origin
  proxy) must expose the bridge over HTTP/WS on the setup origin, and the browser
  uses that same-origin URL. The browser never talks to the engine token or the
  engine socket.
- The bridge is a typed oRPC `RPCHandler` (`@orpc/server/websocket`, the
  `packages/mesh/server/src/mesh-websocket.ts` pattern) forwarding unary calls
  and the `session.events` iterator to the engine’s `RPCLink`
  (`@orpc/client/fetch`). It validates the outer envelope/contract and passes the
  payload through; it does not reinterpret the run.
- If local TLS is enabled, use `wss://` with a loopback certificate; never bind
  the bridge beyond loopback or the socket path.

**What report 05 must change:**

1. **Port:** replace `3110` / `DEPLOYER_SESSION_PORT` with
   `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or a Unix socket). Call it the **CLI
   browser bridge**, not “the session API”. The engine session/run API is the
   orchestrator’s `3100`.
2. **Engine discovery:** replace `ORCHESTRATOR_URL` / `DEPLOYER_ENGINE_URL` with
   `DEPLOYER_ORCHESTRATOR_URL` and `DEPLOYER_ORCHESTRATOR_SOCKET`; the bridge
   resolves the engine link, the browser resolves only the bridge.
3. **Contract package and path:** report 05 currently imports
   `setupSessionContract` from `@deployer/bff-contracts` (its `Channel` snippet)
   and proposes `packages/contracts/bff/modules/setup/session.contract.ts`, with a
   fallback move to `@deployer/setup-contracts`. Align with report 10 from the
   start: `@deployer/setup-contracts`, route `/setup/session/*` (not
   `/setup-session`).
4. **Snapshot/schema:** report 05’s `SetupSessionSnapshot` (`sessionId`, narrow
   `phase`) is a UI projection. It must render report 10’s `setupSnapshotSchema`
   (`runId`, `status` + `phase`, `capabilities`, `versions`, `gate`, `issues`,
   `destination`) or explicitly derive a view from it. Do not define a second
   snapshot.
5. **Bridge is a pass-through:** state that the bridge forwards the same
   `session.*` procedures over the outer envelope/contract to the engine’s
   `3100`; it does not own the run, the event buffer or validation, and it does
   not re-implement `session.events`.
6. **Token boundary:** keep report 05’s pairing for the bridge, but add: the
   bridge holds the engine token; the browser gets only the bridge/browser token.
   The engine token never enters `setup-runtime.json`, `sessionStorage` or the UI.
7. **UDS browser hop:** if `DEPLOYER_SESSION_BIND` is a Unix socket, report 05
   must say how the browser reaches it (same-origin proxy through the local setup
   host), because a browser cannot dial a UDS.

**What this report (09) changes for the same reason:** add
`apps/cli/src/session/bridge.ts` (typed oRPC pass-through + engine `RPCLink`) to
§5.2; replace `DEPLOYER_SESSION_API_URL` / `ORCHESTRATOR_URL` (and the old
`DEPLOYER_SESSION_PORT` proposal) with `DEPLOYER_SESSION_BIND`,
`DEPLOYER_ORCHESTRATOR_URL` and `DEPLOYER_ORCHESTRATOR_SOCKET` in §6; and change
§3.10/§7.2 so the local UI goes **through the CLI bridge**, not directly to
`3100`. The earlier “local UI may call the session API directly with the claim
token” is superseded: direct `3100` is for the CLI only; the browser uses the
bridge. The engine stays on `3100` and is never published.

---

## 14. References

### Documents

- [`00-shared-brief.md`](./00-shared-brief.md) — mission, hard constraints,
  deployment modes, stack reuse.
- [`00-index.md`](./00-index.md) — decision 5 (local session API).
- `docs/architecture/15-configurator.md` — §15.1–15.9, especially §15.9.
- `docs/architecture/03-configurator-protocol.md` — §3.5–3.8 (messages,
  revisions, snapshot + stream).
- `docs/architecture/14-orchestrator.md` — §14.1–14.8 (host, gate, phase,
  ownership; no auth import).
- `docs/architecture/02-cli-onboarding.md` — §2.3–2.4 (first-run flow; its
  “CLI writes node_config” step is superseded by `15` §15.9).
- `docs/architecture/11-cli-as-a-client.md` — §11.3–11.4 (`configure`, client
  commands).
- `apps/setup/AGENTS.md` — the setup app is presentation/proxy only.
- `apps/api/AGENTS.md` — controller → service → repository, `procedure().effect()`.
- `packages/contracts/AGENTS.md` — contract package ownership and composition.

### Code

- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts`
  (lines 127–159, 275–320, 408–413, 517–537)
- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.module.ts`
  (lines 28–104)
- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard-state.service.ts`
  (lines 63–137)
- `apps/api/tier/orchestrator/src/modules/setup-wizard/setup-gate.service.ts`
  (lines 68–90, 141–176, 205–279, 353–365, 367–461)
- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard-stream.service.ts`
  (lines 227–302, 348–399)
- `apps/api/tier/orchestrator/src/modules/setup-health/setup-phase.service.ts`
  (lines 73–79, 117–143, 152–205)
- `apps/api/tier/orchestrator/src/modules/setup-health/setup-run.ts`
  (lines 19–31)
- `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.ts`
  (lines 44–71)
- `apps/api/tier/orchestrator/src/modules/setup-handover/services/handover-orchestrator.service.ts`
  (lines 213–223, 258–520, 701–762, 814–856)
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.service.ts`
  (lines 43–65, 81–96, 119–148)
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.timeline.ts`
  (lines 16–63)
- `apps/api/tier/orchestrator/src/modules/setup-progress/services/orchestration-stream.service.ts`
  (lines 72–160, 191–246, 327–345, 359–393)
- `apps/api/tier/orchestrator/src/app.module.ts` (lines 52–95)
- `apps/api/tier/orchestrator/src/main.ts` (lines 23–73)
- `apps/api/shared/src/server/mesh-orpc-host.ts` (lines 102–160)
- `apps/api/shared/src/server/orpc-host.ts` (lines 89–120)
- `apps/api/shared/src/server/bootstrap.ts` (lines 268–320)
- `apps/api/shared/src/core/modules/setup/setup-claim.ts`
  (lines 43–73, 79–92)
- `apps/setup/src/lib/server/claim.ts` (lines 46–57, 152–220)
- `apps/setup/src/lib/setup/orpc.ts` (lines 22–63)
- `apps/setup/src/lib/setup/sse.ts` (lines 1–147)
- `packages/contracts/bff/modules/setup/app.contract.ts`
  (lines 106–123, 161–305)
- `packages/contracts/orchestrator/modules/orchestrator/index.ts`
  (lines 153–273)
- `packages/contracts/orchestrator/index.ts` (lines 1–6)
- `packages/contracts/entities/src/entities/setup/index.ts`
  (lines 110–182, 215–279, 323–342)
- `packages/configurator-protocol/src/version.ts` (line 1)
- `packages/configurator-protocol/src/commands.ts`
- `packages/configurator-protocol/src/events.ts`
- `packages/transport/orpc/src/observable/stream.ts` (`streamed`,
  `streamFromAsyncIterable`, lines 39–131)
- `packages/transport/orpc/src/observable/contract.ts`
  (`toAsyncIteratorFromObservable`)
- `packages/mesh/client/src/websocket-link.ts` (the WebSocket `RPCLink` pattern,
  report 08)
- `packages/mesh/client/src/mesh-client.ts` (`createEffectClient`)
- `apps/api/shared/src/server/service-client.ts` (`createEffectClient`,
  `effectClientFor`, lines 59–76, 180–195)
- `apps/cli/src/main.ts`, `apps/cli/src/commands.ts` (current direct-HTTP CLI)

### Compose / deployment

- `infra/docker/compose/docker-compose.services.dev.yml` (lines 127–132: no
  published orchestrator port)
- `infra/docker/compose/docker-compose.prod.yml` (lines 187–340: no published
  orchestrator port)
- `infra/docker/compose/common/setup/docker-compose.config.prod.yml`
  (lines 10–12: “NO `ports:` — reached through Traefik only”)
- `infra/docker/compose/common/api/docker-compose.config.services.yml`
  (lines 270–272: `ORCHESTRATOR_URL: http://svc-orchestrator:3100`)
