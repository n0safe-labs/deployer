# 16 — Master Architecture: CLI, Hosted Setup, Relay, and Dual-Mode Releases

| Field               | Value                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Status              | **Proposed for approval** — no application code changed                                                                                                                        |
| Date                | 2026-12-03                                                                                                                                                                     |
| Inputs              | 15 reports under `docs/architecture/cli-online/`, `00-shared-brief.md`, `00-stack-alignment.md`, `00-review-log.md`                                                            |
| Supersedes          | The contradictory 09/10 reconciliation; the 3110 bridge; the relay-issued `pairSecret`; the typed-relay inner proxy; the custom `ConfiguratorCommand`/`ConfiguratorEvent` wire |
| Implementation plan | [`17-implementation-plan.md`](./17-implementation-plan.md)                                                                                                                     |

---

## 1. Executive summary

- **The CLI becomes the operator entrypoint.** It is a NestJS application
  bootstrapped by `CommandFactory.run(CliModule)` using **`nest-commander`**:
  each command is an `@Injectable()` `EffectCommandRunner` class with
  `@Command` and `@Option`, registered in a module. Commands use **Effect DI,
  not NestJS DI**: `execute()` is `Effect.gen` yielding `Context.Service`s, and
  `run()` calls `EffectHost.run(...)` as the only async boundary, with the
  same `provideRequest` + `handle` behavior as an oRPC endpoint. The CLI owns
  the Compose project lifecycle, the transport session, local observation and
  upgrade sequencing.
- **The orchestrator remains the setup decision engine.** It owns validation,
  persistence, `node_config`, the setup run journal, the gate, install,
  handover and ingress. The CLI submits; it never writes `node_config`.
- **Setup is a hosted UI + relay + CLI tunnel in production, and a local
  Compose UI + CLI bridge in development.** The same Vite/React artifact, the
  same oRPC contracts, the same state machine; only the transport and artifact
  source change.
- **Every wire surface is oRPC.** Unary commands are oRPC procedures; progress
  and logs are oRPC event iterators (SSE over HTTP); the CLI tunnel is oRPC
  WebSocket RPC. No `socket.io`, no custom JSON frame switch, no second client.
- **The tunnel is reverse-RPC.** The CLI dials out (TCP client) but serves
  `setupTunnelContract` via `RPCHandler`; the relay is the `RPCLink` client.
  The socket direction and the RPC role are independent.
- **The relay is untrusted for confidentiality and mutation integrity.** It
  routes opaque AEAD envelopes (`sessionId`, `kind`, `sequence`, `expiresAt`,
  `nonce`, `ciphertext`) and never sees the inner setup contract, the claim
  token, the E2E key or a plaintext secret.
- **The CLI generates the claim/pair secret.** The relay receives only a
  commitment, `cliPublicKey`, `cliNonce` and `keyMac`. The browser reads the
  secret from the URL fragment, verifies the CLI key, and derives an E2E key
  with X25519 + HKDF-SHA256 + AES-256-GCM.
- **One setup run journal, one state machine.** SQLite `setup_run` /
  `setup_run_step` in the orchestrator. `SetupRunService.apply` is the
  irreversible point; the gate latches at `installing`/`launching`; retry is
  phase-aware; an orchestrator restart mid-apply becomes
  `failed / SETUP_ORCHESTRATOR_RESTARTED`.
- **Two deployment environments, one code path.** `DEPLOYER_ENV=production`
  uses the signed release manifest and hosted relay; `local` uses locally built
  **production** images and the existing Compose stack. `production` fails
  closed; it never silently falls back to local.
- **The existing Compose stacks keep working.** Tracked Compose files are not
  rewritten. The only optional local addition is an untracked loopback override
  or Unix socket so the CLI can reach the orchestrator's internal `3100`.
- **The release is signed and digest-pinned.** One manifest names every image by
  digest, the setup-UI artifact by hash, the protocol range, the minimum CLI and
  schema compatibility. Tags are discovery only.

**Decision requested:** approve this architecture and the phase order in
`17-implementation-plan.md`. Implementation starts only after approval.

---

## 2. Goals and non-goals

### Goals

1. Make `deployer start` the first-run entrypoint on a node with only Docker.
2. Keep the orchestrator as the only setup decision engine and Docker/Swarm
   owner.
3. Support hosted setup (UI + relay) and local setup (Compose + bridge) with one
   protocol and one state machine.
4. Give the CLI the full documented command surface: local lifecycle, client
   mode, setup/configurator, and mesh/guest operations.
5. Use the repository's existing oRPC, NestJS, Effect, Drizzle, Docker and
   service-client stack everywhere.
6. Make production use signed, digest-pinned registry images by default, with a
   local-build override for development and offline verification.
7. Preserve every existing Compose stack and the current setup path until the
   migration gates pass.

### Non-goals for this architecture

- Building a second setup engine in the CLI or UI.
- A public inbound port on the node.
- A generic oRPC proxy or arbitrary `exec` over the relay.
- Replacing Redis/Postgres with a new store.
- A second auth stack; Better Auth remains the identity system.
- Cloudflare Durable Objects for relay v1.
- Rewriting tracked Compose files at runtime.
- Supporting every reserved CLI namespace (`extensions`, `authz`, `approvals`,
  `releases`, `canary-status`) in v1. They stay behind their owning designs.

---

## 3. System context

```text
                         HOSTED / SEPARATE TRUST BOUNDARY
 ┌───────────────────────────────────────────────────────────────────────────┐
 │  CDN: immutable setup UI artifact (v<ui>/...)                            │
 │                                                                           │
 │  Relay (NestJS + oRPC + Effect + ws)  ──►  Redis (sessions, pub/sub)     │
 │    ├─ HTTPS oRPC + SSE  ◄── browser (HttpOnly __Host- cookie)            │
 │    └─ WSS oRPC          ◄── CLI tunnel (Authorization: Bearer at upgrade)│
 │                                                                           │
 │  Release registry: signed manifest + digest-pinned images                │
 └───────────────────────────────────────────────────────────────────────────┘
                                    ▲ outbound WSS (opaque AEAD envelopes)
                                    │
 ┌──────────────────────────────────┴────────────────────────────────────────┐
 │  NODE (operator's machine / VPS)                                          │
 │                                                                           │
 │  CLI (Nest app context)                                                   │
 │    ├─ ComposeStack: svc-orchestrator, setup, image producers              │
 │    ├─ TunnelSession: reverse-RPC server for the relay                    │
 │    ├─ LocalBridge: 127.0.0.1:3010 / UDS for the local setup UI           │
 │    ├─ OrchestratorClient: oRPC HTTP/UDS to internal 3100                 │
 │    └─ Client commands: typed oRPC to the BFF                             │
 │                                                                           │
 │  Orchestrator (compose service, internal 3100)                            │
 │    ├─ SetupEngineModule: setupSessionContract, SetupRunService           │
 │    ├─ setup_run / setup_run_step (local SQLite)                          │
 │    ├─ SetupGateService, in-process provisioning, handover, ingress       │
 │    └─ Docker / Swarm / node_config                                       │
 │                                                                           │
 │  Setup container (local mode)                                             │
 │    ├─ serves the same static UI artifact                                 │
 │    ├─ legacy /setup/* proxy + /api/auth/* (local only)                   │
 │    └─ no Docker socket, no node_config, no ingress volume                │
 │                                                                           │
 │  BFF / tier services (swarm or compose)                                  │
 └───────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Component ownership

| Component        | Owns                                                                                                                                    | Never does                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **CLI**          | operator entrypoint; Compose project lifecycle; transport session; local observation; upgrade sequencing; client commands; local bridge | write `node_config`; run migrations/seed/admin; found/join Swarm; schedule platform services; rewrite tracked Compose files |
| **Orchestrator** | setup run/decision; `node_config`; Docker/Swarm; in-process provisioning; handover; ingress; setup gate                                  | serve a public port; trust the relay; let the UI/CLI decide setup                                                           |
| **Relay**        | session metadata; TTL; pairing routing; ciphertext envelopes; browser cookie; tunnel credential                                         | decrypt inner payloads; see claim/E2E key; reach the node; store plaintext                                                  |
| **Setup UI**     | render; draft; submit; show events; E2E crypto                                                                                          | Docker; `node_config`; ingress; migrations; setup_done                                                                      |
| **BFF / tier**   | product API; client-mode contracts; auth; database                                                                                      | setup decisions; a second setup state machine                                                                               |
| **Registry/CDN** | signed artifacts                                                                                                                        | be trusted without digest/signature verification                                                                            |

---

## 5. Contracts and packages

### 5.1 Package map

| Package                            | Subpath      | Router                        | Wire path          | Server            | Transport                        |
| ---------------------------------- | ------------ | ----------------------------- | ------------------ | ----------------- | -------------------------------- |
| `@deployer/setup-contracts`        | `./session`  | `setupSessionContract`        | `/setup/session/*` | orchestrator      | HTTP oRPC + event iterator       |
| `@deployer/setup-contracts`        | `./relay`    | `setupRelayContract`          | `/setup/relay/*`   | relay             | HTTP oRPC + SSE                  |
| `@deployer/setup-contracts`        | `./tunnel`   | `setupTunnelContract`         | WSS `/relay/ws`    | CLI (reverse-RPC) | oRPC WebSocket                   |
| `@deployer/setup-contracts`        | `./control`  | `configuratorControlContract` | `/setup/control/*` | relay             | HTTP oRPC                        |
| `@deployer/setup-contracts`        | `./security` | `SealedEnvelope` schemas      | —                  | shared            | data inside the outer procedures |
| `@deployer/orchestrator-contracts` | `.`          | `orchestratorContract`        | `/orchestrator/*`  | orchestrator      | HTTP oRPC                        |
| `@deployer/bff-contracts`          | `.`          | `bffContract`                 | product paths      | BFF               | HTTP oRPC                        |
| `@deployer/contracts-entities`     | `.`          | shared schemas                | —                  | shared            | —                                |

`@deployer/setup-contracts` is the setup domain package. The relay imports only
the `./relay`, `./tunnel`, `./control` and `./security` subpaths; it never imports
the inner `./session` engine contract. The CLI and UI import `./session` and
`./security`.

### 5.2 Inner setup contract

```ts
// packages/contracts/setup/modules/session/setup-session.contract.ts
setupSessionContract = oc.router({
    session: {
        snapshot, // full SetupSnapshot
        update, // revisioned non-secret patch + sealed secrets
        validate, // node-dependent validation for a revision
        apply, // irreversible; operationId idempotency
        retry, // phase-aware from failedPhase
        cancel, // pre-gate only
        events, // event iterator: snapshot first, then deltas after seq
        preflight, // pure node-facts report
        probeDatabase, // SSRF-checked SELECT 1
        destination, // post-success destination
        mesh: { status, join, token },
    },
})
```

Rules:

- `revision` must equal `snapshot.revision + 1`; lower is
  `REVISION_CONFLICT`, gap is `REVISION_GAP`.
- `commandId` is the idempotency key for every mutation.
- `operationId` is the apply/retry key; a duplicate apply returns the existing
  operation.
- `session.events({ afterSequence })` returns a snapshot at head, then deltas;
  `seq` dedupes. The engine is the single sequencer.
- No secret in a snapshot, draft, event, log or journal. Sealed values are
  `missing|provided` with ciphertext only.
- Every mutation is claim/session-token gated, including `mesh.join`,
  `mesh.token` and `probeDatabase`. `mesh.token` is CLI-only.

### 5.3 Outer relay and tunnel contracts

```ts
// Outer, browser-facing, served by the relay.
setupRelayContract = oc.router({
    session: {
        describe,
        hello,
        code,
        status,
        lifecycle,
        ping,
        command, // one SealedEnvelope
        events, // event iterator of SealedEnvelope + relay control
    },
})

// Outer, CLI-served over the outbound WSS; the relay is the client.
setupTunnelContract = oc.router({
    tunnel: { info },
    pairing: { hello, code },
    session: { command, events },
})

// Outer, CLI→relay control plane.
configuratorControlContract = oc.router({
    session: { create, revoke },
})
```

`SealedEnvelope`:

```ts
type SealedEnvelope = {
    readonly sessionId: string
    readonly kind: SetupEnvelopeKind
    readonly sequence: number
    readonly expiresAt: number
    readonly nonce: string // base64url, 12 bytes
    readonly ciphertext: string
}
```

The relay validates `sessionId`, `kind` allowlist, `sequence`, `expiresAt`,
`nonce` shape, ciphertext size, auth and TTL. It never decrypts. The inner
procedure name, `commandId`, `revision` and payload live only in the ciphertext.

### 5.4 Orchestrator lifecycle contract additions

Add to `@deployer/orchestrator-contracts`:

```ts
orchestratorContract = oc.router({
    status, services, gate, boot, handover, provision, advance, managedWeb*,
    quiesce,                 // stop platform work before Compose down
    resume,                  // re-activate after stop
    upgrade: { plan, begin, apply, status, rollback },
    platformLogs,            // stream a platform service's logs
    restartPlatformService,
})
```

Mutating lifecycle procedures require `x-deployer-control` from
`DEPLOYER_CONTROL_TOKEN_FILE` (`0600`). `status`/`services`/`gate` stay open for
tier boot.

### 5.5 BFF contract additions

The CLI must not have a private API. Add to `@deployer/bff-contracts`:

- `projects.list`, `projects.get` (schemas/services exist but are unmounted).
- `services.list` (read exists but is unmounted).
- `platform.health` (restore the archived roll-up, extend with ingress/engine).
- `config.get/set/export/diff`.
- `events.stream` (typed event iterator).
- `auth.session` (whoami/verify) and `system.info`.
- `releases.list` filters `projectId` and `statuses[]`.
- `mesh.describe` (public) and `fleet.issueGuest` `scope`.

---

## 6. State machines

### 6.1 Setup run (orchestrator)

**Status:** `idle | draft | ready | applying | succeeded | failed | cancelled`

**Phase (only while applying):** `preflight | clustering | installing | booting |
handover | verifying | withdrawn`

**Durable node row:** `node_config.setupState` stays the boot projection:
`not_started | setup_in_progress | setup_done | upgrade_pending |
upgrade_in_progress | upgrade_failed`.

Rules:

- `setup_done` means “database provisioned and seeded”, not “converged”.
- `succeeded` means “ingress converged and setup withdrawn”.
- Apply is irreversible. The gate opens at `installing`/`launching` and is a
  **latch**: a later failure does not close it.
- Cancel is allowed only before the gate.
- Retry re-enters `failedPhase` (`clustering`, `installing`, `booting`,
  `handover`); `HandoverOrchestratorService.attempt()` is only the
  booting/handover branch.
- An orchestrator restart mid-apply becomes
  `failed / SETUP_ORCHESTRATOR_RESTARTED`; no silent auto-resume.
- One active run per node; one `operationId` in flight.

**P0 fixes required before the new presenter reads state:**

1. `SetupCompletionService.markDone()` must write `configuredAt` on the
   local provisioning path.
2. Apply must persist all choices (`swarmConfig`, remote `strategy`,
   `managedWeb`), not only the database.
3. `setup_in_progress` must be written at gate open.
4. `SetupPhase.isReady()` must not close the gate after `failed`.
5. `retryHandover` must be phase-aware, not always `launching`.
6. In-process provisioning must not emit `completed` before `markDone`/ingress swap.

### 6.2 Relay session (advisory)

`created → cli_connected → claim_offered → paired → active → implementing →
completed | revoked | expired`

The CLI owns the authoritative setup state. The relay mirrors a coarse state
from envelope `kind`/control calls for routing, cleanup and metrics only.

TTL defaults:

| Timer                        | Default                            |
| ---------------------------- | ---------------------------------- |
| created → CLI attach         | 5 min                              |
| cli-connected → browser pair | 10 min                             |
| idle after paired            | 5 min                              |
| absolute session             | 60 min; 120 min while implementing |
| claim                        | 60 min default, 24 h max           |
| tunnel credential            | session, max 2 h                   |
| browser cookie               | session                            |
| terminal grace               | 5 min                              |

### 6.3 Transport session (CLI)

`created → connecting → open → paired → active → implementing → complete |
closed | expired`

The CLI owns the tunnel socket, pairing, E2E key, command dedupe and last
sequence. It is not the setup run.

### 6.4 Upgrade

`idle → planned → backup_verified → orchestrator_replaced → tier_rolling →
agent_rolling → succeeded | rolled_back | failed`

- CLI resolves artifacts, takes a verified backup, records a journal, replaces
  the orchestrator image under a hold, then asks the orchestrator to roll the
  tier/agent.
- Rollback restores images/services, not the database; the verified snapshot is
  the recovery point.
- `node_config.deployerVersion`, `upgradedAtVersion`, and
  `upgrade_pending|upgrade_in_progress|upgrade_failed` are written by the
  coordinator.

---

## 7. End-to-end flows

### 7.1 Online first run (production)

```text
1. Operator runs `deployer start`.
2. CLI resolves mode=production, imageSource=registry, loads the signed manifest,
   verifies signature/digests, and ensures the Compose project/orchestrator image.
3. CLI starts `svc-orchestrator` (and setup, if local transport) from Compose.
4. CLI calls `orchestrator.boot()`; the orchestrator decides setup vs tier.
5. CLI creates a relay session via `configuratorControlContract.session.create`,
   generating sessionId, claimToken, X25519 keypair and nonces.
6. CLI dials the relay WSS and serves `setupTunnelContract` (reverse-RPC).
7. CLI prints `https://<ui>/v<ui>/#s=...&pair=...&fp=...`.
8. Browser loads the static UI, verifies `keyMac`, calls `session.hello`,
   derives the E2E key.
9. CLI verifies the claim/proof, prompts the terminal, sends `session.paired`.
10. Browser submits `session.update/validate/apply` as encrypted inner calls.
11. CLI decrypts and calls `setupSessionContract` on the orchestrator.
12. Orchestrator runs preflight → cluster → install → boot → handover → verify,
    emitting `session.events` (snapshot + deltas).
13. CLI re-encrypts and streams events; browser renders progress/logs.
14. On success, the orchestrator withdraws setup and the CLI prints the
    dashboard URL; the relay session closes.
```

### 7.2 Local first run

```text
1. `deployer start --env local` (or `DEPLOYER_ENV=local`).
2. CLI resolves imageSource=local-build, builds the production Dockerfiles with
   `:local` tags, and starts the existing Compose stack.
3. CLI calls `orchestrator.boot()`.
4. CLI starts its local bridge on 127.0.0.1:3010 (or UDS) and serves the same
   `setupSessionContract` pass-through.
5. The setup container serves the same UI artifact and points it at the bridge.
6. Browser ↔ bridge ↔ orchestrator; no relay, no hosted dependency.
7. The setup container's legacy `/setup/*` and `/api/auth/*` proxies remain for
   the transition.
```

### 7.3 Join

```text
1. `deployer join <url>` validates the target and token locally.
2. CLI opens the setup session with strategy=remote.
3. Orchestrator/node-agent redeems the token, joins mesh/Swarm, writes
   `node_config` (strategy=remote, swarmConfig).
4. CLI writes only a non-secret join record/journal.
5. The same setup run state machine applies; version check is a pre-apply
   validation issue.
```

### 7.4 Restart / reconnect

- Orchestrator restart mid-apply → `failed / SETUP_ORCHESTRATOR_RESTARTED`;
  retry is explicit.
- CLI tunnel drop → relay keeps the browser stream open, injects
  `session.state { phase: 'reconnecting' }`, creates a new per-socket `RPCLink`,
  calls `session.snapshot`, resumes `session.events({ afterSequence })`.
- Browser refresh → same snapshot-first replay; the draft is non-secret and
  local, the engine revision is authoritative.
- Relay restart → Redis persists sessions; the CLI reconnects; no apply restart.

### 7.5 Upgrade

```text
1. `deployer upgrade` resolves the target manifest/digests for the active mode.
2. CLI takes a verified backup; aborts on failure.
3. CLI records the upgrade journal and replaces the orchestrator Compose image.
4. New orchestrator rolls tier services and node agent health-gated.
5. CLI stamps deployerVersion/upgradedAtVersion and clears upgrade state.
6. On failure: rollback images/services, leave upgrade_failed, keep the backup.
```

### 7.6 Client mode login

```text
1. `deployer login --api <url>` starts Better Auth device code.
2. Browser opens `<app>/device`, signs in, approves the code.
3. CLI polls `/api/auth/device/token`, receives a bearer token/session.
4. CLI stores an origin-scoped credential (0600), not a browser cookie.
5. Client commands use `createORPCClient` + `OpenAPILink` +
   `createEffectClient` against the BFF.
```

**P0 before this works:** register Better Auth `bearer()` (or mint a scoped
`dk_` API key) and add the dashboard `/device` approval page.

---

## 8. Transport and stack rules

### 8.1 Allowed transports

| Surface                     | Transport                                       |
| --------------------------- | ----------------------------------------------- |
| Browser setup commands      | oRPC HTTP unary                                 |
| Browser setup progress/logs | oRPC event iterator (SSE)                       |
| CLI ↔ relay tunnel          | oRPC WebSocket RPC, reverse-RPC (CLI serves)    |
| CLI ↔ orchestrator          | oRPC HTTP over UDS/compose/loopback             |
| CLI ↔ BFF                   | oRPC HTTP `OpenAPILink`                         |
| CLI ↔ local UI bridge       | oRPC WebSocket RPC or HTTP over loopback/UDS    |
| Service ↔ service           | existing `ServiceClient` / `createEffectClient` |

### 8.2 Hard rules

- Commands are `nest-commander` classes in Nest modules; `CommandFactory.run`
  builds the tree. `EffectCommandRunner.run` is the only async boundary and
  calls `EffectHost.run(...)`.
- **No NestJS DI for command dependencies.** Command constructors do not inject
  domain services; all dependencies are yielded from the Effect context. The
  only bridge is `EffectCommandRuntimeBootstrap`, which installs `EffectHost`
  on `EffectCommandRunner`.
- No standalone Commander tree, no descriptor registry; no `async` command body
  beyond the single Effect runtime boundary.
- No `make*` factories; `Context.Service` + `static live`.
- CLI/relay modules use `createModuleContext`/`createGlobalModule`, pass
  `assertRequirementsMet(rootModule)` before boot, configure the boundary once,
  and add an `assertEveryProviderResolves` DI smoke test — the same discipline
  as every `apps/api/tier/*` service. No bare `@Module`.
- No custom JSON/WS frame protocol, no `socket.io`, no raw `ws.on('message')`
  switch.
- No duplicate Zod schemas; `contracts-entities` owns shared payloads.
- No stringly-typed procedure paths.
- No second setup state machine, migration runner, Docker owner or auth stack.
- No secret in a log, metric label, snapshot, draft or event.
- No production fallback to local builds/endpoints.

### 8.3 WebSocket direction

The CLI dials out, but serves the tunnel contract:

```text
CLI (TCP client, oRPC server) ──outbound WSS──► relay (oRPC client)
```

`RPCHandler.upgrade(socket)` works on a dialed `ws` socket; the relay binds an
`RPCLink` whose `connect()` returns the accepted socket. This is the same pair
the mesh uses, not a new transport.

---

## 9. Security model

### 9.1 Trust anchor

> **The browser can ask; the terminal authorizes.**

- The CLI process on the node is the trust anchor for secrets and destructive
  actions.
- The hosted UI, CDN, relay and browser extensions are untrusted for
  confidentiality.
- The relay is untrusted for mutation integrity; it routes ciphertext.

### 9.2 Pairing and E2E

1. CLI generates `sessionId` (256-bit), `claimToken` (256-bit), X25519 keypair,
   `cliNonce`, optional pairing code.
2. CLI sends `claimCommitment`, `cliPublicKey`, `cliNonce`, `keyMac` to the
   relay; never the claim token.
3. Browser gets `#s=<sessionId>&pair=<claimToken>&fp=<fingerprint>`; reads it
   once, strips it, keeps it in memory.
4. Browser verifies `keyMac` from `session.describe`; calls `session.hello` with
   its ephemeral public key/nonce and `claimProof`.
5. CLI verifies the claim/proof, prompts the terminal with the browser IP and
   fingerprint, derives the E2E key, sends `session.paired`.
6. All inner `setupSessionContract` calls/events are AEAD envelopes; the relay
   sees only metadata/ciphertext.
7. Before `session.apply`, the CLI prints a short code and revision summary hash;
   the UI must echo the code. `--yes` can waive this only with an audit event.

### 9.3 Secrets

- Default: prompt admin password, database password and join token on the CLI
  terminal.
- Fallback: seal a pasted credential to the CLI's ephemeral X25519 key using
  `x25519-hkdf-sha256-aes-256-gcm`; no libsodium/age.
- The relay never sees a plaintext secret; the UI sees only what is typed into
  it.
- `node_config` is plaintext SQLite today; treat a reader as a compromised node
  until the platform secret/DB URL are encrypted at rest.

### 9.4 Relay hardening

- Credential at the WebSocket upgrade (`Authorization: Bearer`), never a query
  parameter.
- Browser `HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-` cookie.
- Store hashes only; no plaintext tunnel credential, cookie, claim or E2E key.
- Envelope size/kind/sequence/expiry validation, rate limits, connection caps,
  keepalive, drain.
- No route to the node; no platform credential; no generic exec.
- Audit session create/pair/revoke/expiry without payloads.

### 9.5 Supply chain

- Production: signed release manifest, digest-pinned images, `production`
  refuses unsigned/floating/local-build artifacts.
- Local: builds the same production Dockerfiles with `:local`; records
  `source=local-build`; never becomes a production release.
- Registry credentials from Docker credential store/`X-Registry-Auth`, not env.

---

## 10. Versioning and release

### 10.1 Three product versions

| Version               | Example | Owner                             |
| --------------------- | ------- | --------------------------------- |
| deployment/build      | `1.4.2` | signed release manifest           |
| setup UI artifact     | `1-0`   | UI manifest + CDN path            |
| configurator protocol | `1`     | `@deployer/configurator-protocol` |

CLI/orchestrator/tier-image/schema identities are artifact/gate fields, not
replacements.

### 10.2 Release manifest

- `schema: 1`, release semver/channel/createdAt/gitSha/minCliVersion/protocol
  range/schema compatibility/previousVersion.
- `images`: closed typed map of orchestrator, setup, bff, health, identity,
  project, fleet, runtime, web, doc, nodeAgent, scannerRunner; registry images
  must have digests.
- `artifacts.setupUi`: version/url/sha256/size/protocol/entry.
- `artifacts.cli`: version/url/sha256/platforms (optional).
- `signature`: Ed25519, detached or embedded; canonical JCS bytes.
- `channelIndex`: signed list of releases, serial, yanked flag.

### 10.3 Resolver

```ts
ReleaseResolver.resolve({ imageSource, manifestUrl?, releaseVersion?, channel? })
  → { source, manifest, manifestOrigin, images, warnings }
```

- `production` defaults to `registry`; `local` defaults to `local-build`.
- Never silent fallback.
- Production fails before mutating when manifest/signature/digest/credential/
  image is missing.
- Local build uses the production Dockerfiles and `:local` tags; the resolver
  returns the image map and the Compose invocation (`build` vs `pull --no-build`).

### 10.4 Version stamps and upgrade states

- Runtime version source: `DEPLOYER_BUILD_VERSION` (build-stamped), fallback to
  package version only for dev.
- Target declared release source: a root `release.json`; until it exists, the
  BFF package version is the temporary declaration.
- `node_config.deployerVersion` = version at setup; `upgradedAtVersion` = last
  successful upgrade; `currentVersion` = what is actually running.
- `upgrade_pending|upgrade_in_progress|upgrade_failed` are written by the
  upgrade coordinator, not declared-only.
- `VersionCompatibilityService` over structured `VersionInfo` gates join, mesh
  consensus and sequential upgrade; N-1 window documented.
- `schema_version` and `cluster_migration_state` get writers and are read by
  join/upgrade.

### 10.5 Setup UI artifact

- Immutable static build at `/v<major>-<rev>/`.
- `manifest.json` with version/hash/protocol/entry.
- Hosted CDN or local setup image serves the same bytes.
- No “latest” fallback; a mismatch is a typed error.

---

## 11. Deployment modes and environment

### 11.1 Axes (never collapse)

| Axis                  | Variable                              | Values                                  | Owner                  |
| --------------------- | ------------------------------------- | --------------------------------------- | ---------------------- |
| delivery environment  | `DEPLOYER_ENV`                        | `production \| local`                   | CLI/orchestrator/setup |
| artifact source       | `DEPLOYER_IMAGE_SOURCE`               | `registry \| local-build`               | CLI/orchestrator       |
| local stack shape     | `DEPLOYER_LOCAL_STACK`                | `compose-prod \| compose-dev \| native` | CLI                    |
| orchestration runtime | `ORCHESTRATOR_MODE` / `DEPLOYER_MODE` | `swarm \| compose`                      | orchestrator           |
| setup server mode     | `SETUP_MODE`                          | `dev \| prod`                           | orchestrator (derived) |
| Node environment      | `NODE_ENV`                            | `development \| production \| test`     | every app              |

### 11.2 Core variables

| Variable                        | Production default | Local value                           | Secret? |
| ------------------------------- | ------------------ | ------------------------------------- | ------- |
| `DEPLOYER_ENV`                  | `production`       | `local`                               | no      |
| `DEPLOYER_IMAGE_SOURCE`         | `registry`         | `local-build`                         | no      |
| `DEPLOYER_RELEASE_REGISTRY`     | hosted registry    | local registry or empty               | no      |
| `DEPLOYER_RELEASE_VERSION`      | manifest version   | local build version                   | no      |
| `DEPLOYER_RELEASE_MANIFEST_URL` | hosted manifest    | local manifest file                   | no      |
| `DEPLOYER_SETUP_URL`            | hosted UI URL      | `http://setup.deployer.localhost`     | no      |
| `DEPLOYER_RELAY_URL`            | hosted relay WSS   | `ws://127.0.0.1:3021` or empty        | no      |
| `DEPLOYER_SESSION_BIND`         | n/a                | `127.0.0.1:3010` or UDS               | no      |
| `DEPLOYER_ORCHESTRATOR_URL`     | n/a (internal)     | `http://svc-orchestrator:3100`        | no      |
| `DEPLOYER_ORCHESTRATOR_SOCKET`  | n/a                | UDS path                              | no      |
| `DEPLOYER_CONTROL_TOKEN_FILE`   | n/a                | `${DEPLOYER_STATE_DIR}/control-token` | yes     |
| `DEPLOYER_API_URL`              | public API         | `http://api.deployer.localhost`       | no      |
| `DEPLOYER_TOKEN`/`_FILE`        | optional CI        | optional                              | yes     |

### 11.3 Precedence

```text
--flag > process env > saved profile > derived default/manifest
```

- `.env` is not a fifth source; production does not read it.
- `--env` is the delivery environment; `--environment` is an application
  environment. Do not abbreviate.
- The CLI never reads the server-side `DEPLOYER_API_URL` meaning; the ingress
  backend moves to `DEPLOYER_INGRESS_API_URL`.
- `DEPLOYER_REGISTRY` stays “user-built app image registry”; platform release
  images use `DEPLOYER_RELEASE_REGISTRY`.
- `SETUP_MODE` is derived, not operator-facing.

### 11.4 Compose compatibility

- `docker-compose.prod.yml`, `docker-compose.dev.yml`,
  `docker-compose.services.dev.yml` and `common/**` are not rewritten.
- No new mandatory service; the relay is optional in local mode.
- Local CLI may pass an **untracked generated override** (`-f`) that publishes
  `127.0.0.1:3100` or mounts a Unix socket; it never edits tracked files.
- Preferred upstream transports: UDS → Compose network → generated loopback
  override → native process.
- Production never publishes `3100`; the relay never reaches it.

---

## 12. CLI surface

### 12.1 Grammar

- Platform work: `deployer <resource> <verb>`.
- Node lifecycle: bare verbs (`status`, `start`, `stop`, `join`, `upgrade`,
  `doctor`, `version`).
- `logs`/`restart` take a platform service, never an app service.
- No abbreviations; deprecated aliases only `deploy`, `rollback`, `exec`,
  `mesh admissions`, removed at Gate E.

### 12.2 Command groups

| Group          | Commands                                                          |
| -------------- | ----------------------------------------------------------------- |
| lifecycle      | `status`, `start`, `stop`, `join`, `upgrade`, `doctor`, `version` |
| auth           | `login`, `logout`, `whoami`                                       |
| configurator   | `configure`, `config get/set/export/diff`                         |
| projects       | `projects list/show/logs`                                         |
| services       | `services list/redeploy`                                          |
| deployments    | `deployments list/logs/create/rollback`                           |
| nodes/users    | `nodes list`, `users list/invite`                                 |
| platform       | `health`, `events`, `logs <service>`, `restart <service>`         |
| containers/env | `containers exec`, `env list/set/unset`                           |
| mesh           | `mesh admission/retry-admission/guests/connect`                   |
| deprecated     | `deploy`, `rollback`, `exec`, `mesh admissions`                   |

### 12.3 Output and exit codes

- `--json` one document on stdout; errors as `{ error: { code, kind, message,
hint, details } }`; progress to stderr.
- `--quiet` suppresses non-error output.
- Streaming `--json` uses NDJSON.
- Exit codes: `0` success, `1` generic, `2` usage, `3` config required,
  `4` unhealthy/operation failed, `5` engine/dependency/artifact unavailable,
  `6` auth required/expired. No `7`/`8`; map tunnel/session errors to `5` or `6`.

### 12.4 Status JSON

```json
{
    "state": "healthy",
    "node": { "id": "...", "configuredAt": "..." },
    "mode": "production",
    "imageSource": "registry",
    "owner": "swarm",
    "setup": { "transport": "hosted", "phase": "ready" },
    "versions": {
        "deployment": "...",
        "cli": "...",
        "protocol": 1,
        "ui": "..."
    },
    "artifacts": [
        {
            "key": "bff",
            "ref": "...@sha256:...",
            "source": "registry",
            "present": true
        }
    ]
}
```

---

## 13. Setup engine

### 13.1 Location

`apps/api/tier/orchestrator/src/modules/setup-engine/`:

```text
setup-engine.module.ts
controllers/setup-session.controller.ts
services/setup-run.service.ts
services/setup-configuration.service.ts
services/setup-validation.service.ts
services/setup-snapshot.service.ts
services/setup-events.service.ts
repositories/setup-run.repository.ts
```

### 13.2 Journal

SQLite tables:

- `setup_run`: `run_id`, `revision`, `applied_revision`, `status`, `phase`,
  `failed_phase`, `operation_id`, `attempt`, `configuration_json`,
  `configuration_hash`, `terminal_type`, `terminal_revision`,
  `terminal_message`, `gate_opened_at`, `created_at`, `updated_at`.
- `setup_run_step`: `run_id`, `step_id`, `status`, `logs`, `duration_ms`,
  `error`, `seq`.
- `setup_run_operation`: `operation_id`, `revision`, `attempt`, `state`,
  `error`, `created_at`, `updated_at`.

The journal is not the decision source; `node_config.setupState` remains the boot
projection.

### 13.3 Apply and gate

- `SetupRunService.apply` re-validates, persists **all** choices, writes
  `setup_in_progress`, starts the run, and calls `SetupGateService.open` as the
  existing gate/converge primitive.
- Gate opens at `installing` (compose immediately; swarm after cluster active)
  and latches.
- `session.cancel` is pre-gate only.
- `session.retry` is phase-aware.

### 13.4 In-process provisioning

In-process provisioning in the orchestrator (`InstallJobService.runLocalProvisioning`
+ `ServiceDatabaseProvisioner`) is the canonical first-install executor: global
ops baseline, all five split service databases, mandatory `platform_db`, and the
identity admin seed into `identity_db`. `LocalInitializationService` is the
legacy duplicate to delete at cutover. `RemoteInitializationService` remains the
enrollment executor, but its `node_config` write moves to the orchestrator.

---

## 14. Client mode

- Better Auth RFC 8628 device grant remains the only login.
- Register `bearer()` on the BFF (or mint a scoped `dk_` API key) and add the
  dashboard `/device` approval page.
- Credentials are origin-scoped, `0600`/`0700`, atomic writes, symlink refusal.
- Precedence: `--api` > `DEPLOYER_API_URL` > saved profile > compiled online
  default; compose dev `http://api.deployer.localhost` (native `http://127.0.0.1:3007`).
- Typed oRPC client through `ServiceClientRegistry` / `createEffectClient`.
- Raw `fetch` is limited to Better Auth endpoints with no platform contract.
- `whoami`/version use `auth.session` + `system.info`.

---

## 15. Migration phases (summary)

The detailed plan is in [`17-implementation-plan.md`](./17-implementation-plan.md).

| Phase | Outcome                                                   | Gate                             |
| ----- | --------------------------------------------------------- | -------------------------------- |
| 0     | contracts, env, P0 fixes, no behavior change              | type-check + DI + existing tests |
| 1     | CLI runtime, status/version/doctor, auth foundation       | local read-only works            |
| 2     | local lifecycle start/stop/join + Compose                 | local-first milestone            |
| 3     | setup engine contract + journal + local bridge + local UI | local onboarding works           |
| 4     | hosted relay + tunnel + E2E + hosted UI                   | hosted milestone                 |
| 5     | signed manifest + registry + upgrade                      | production default               |
| 6     | client-mode commands + device flow                        | full CLI surface                 |
| 7     | deletion + compatibility close                            | Gate E                           |

---

## 16. Acceptance gates

### Gate A — architecture and contracts

- All contracts type-check; no duplicate schemas.
- DI graph/import checks pass.
- Compose config validation passes for dev/prod/services.
- No new mandatory Compose service.

### Gate B — local-first milestone

- `deployer status` correct with Docker down and platform down.
- `deployer start` from stopped reaches healthy without `install.sh`.
- `deployer stop` preserves volumes; `--purge` is idempotent and refuses
  foreign holders.
- `deployer doctor` exit codes 0/4/5.
- Local setup UI completes a first run through the 3010 bridge.
- Existing `scripts/e2e/prod-handover.sh` still passes.

### Gate C — hosted milestone

- Relay + tunnel + hosted UI completes a first run against staging.
- Browser refresh/reconnect and CLI reconnect resume from snapshot/sequence.
- An apply is never restarted by a reconnect.
- E2E: relay cannot read/forge inner payloads; claim never reaches the relay.
- Secret sealing uses the existing X25519/HKDF/AES-GCM path.
- Terminal apply code required by default.

### Gate D — registry/release milestone

- Signed manifest with digests resolves production images; production fails
  closed on missing/invalid artifacts.
- Local-build uses production Dockerfiles and `:local` tags.
- `upgrade` from previous release succeeds; bad image rolls back; `upgrade_failed`
  and `upgradedAtVersion` are correct.
- Setup/orchestrator images are in the manifest and upgrade path.
- Compose stacks still work unchanged.

### Gate E — deletion

- Old setup proxy/claim/SSE and `setupAppContract` removed.
- Old configurator command/event unions and `Channel` removed from the wire.
- Legacy CLI `api.ts`/`commands.ts` raw paths removed.
- `scripts/upgrade.sh` delegates or is deleted.
- Upgrade from the previous release and both modes pass the full acceptance
  matrix.

---

## 17. Risks and open questions

| Risk                                           | Impact                                               | Mitigation                                                                   |
| ---------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| Hosted relay/registry do not exist yet         | production mode is structurally wired but not usable | fail closed; staging first; local mode is the first milestone                |
| `3100` is not published                        | host CLI cannot reach the engine                     | UDS → compose network → generated loopback override → native; never public   |
| Setup `configuredAt` P0                        | handover times out                                   | fix in Phase 0                                                               |
| `setup_in_progress`/full choices not persisted | restart re-founds swarm / wrong strategy             | fix in Phase 0/3                                                             |
| Device bearer plugin + `/device` missing       | CLI login unusable                                   | fix in Phase 1/6                                                             |
| Contract package split (setup vs relay)        | coupling/bloat                                       | `@deployer/setup-contracts` with `./relay` subpath; relay imports only outer |
| E2E envelope vs oRPC typed relay               | relay cannot decode inner                            | outer envelope contract; inner ciphertext                                    |
| Compose override policy                        | “no Compose edits” ambiguity                         | untracked `-f` override only; tracked files untouched                        |
| Redis ops                                      | relay availability                                   | managed Redis; local in-memory store; health/readiness                       |
| Signing key custody                            | supply-chain compromise                              | offline/HSM key; detached signature; digest pinning                          |
| N-1 compatibility                              | mixed-version clusters                               | `VersionCompatibilityService`, schema gates, sequential upgrade              |

**Open decisions for the operator:**

1. Approve the signed-manifest + digest-pinned registry model.
2. Approve `@deployer/setup-contracts` with `./relay` subpath (not a separate
   relay package).
3. Approve `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or UDS) and relay port `3021`.
4. Approve the terminal-as-trust-anchor model (local prompts + apply code).
5. Approve the phase order and the deletion gates.

---

## 18. Approval checklist

- [ ] CLI runtime: `nest-commander` command classes/modules + EffectCommandRunner + Effect DI (no Nest DI for command dependencies).
- [ ] Narrow lint exception for `@Injectable()` command adapter classes only; domain services remain `Context.Service` + `static live`.
- [ ] All wire surfaces: oRPC; event iterators/SSE; WebSocket RPC.
- [ ] Reverse-RPC tunnel; relay is the oRPC client.
- [ ] Two-layer E2E envelope; relay never decodes inner setup.
- [ ] CLI-generated claim; relay sees only commitment/keyMac.
- [ ] Setup engine in orchestrator; `SetupRunService.apply`; SQLite journal.
- [ ] `@deployer/setup-contracts`; `/setup/session/*`; `/setup/relay/*`;
      tunnel `/relay/ws`.
- [ ] Engine `3100` internal; bridge `3010`/UDS; relay `3021`.
- [ ] `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE`; Compose unchanged.
- [ ] Signed manifest + digests; local-build override.
- [ ] P0 fixes: `configuredAt`, full choices, `setup_in_progress`, gate latch,
      phase-aware retry, completion ordering.
- [ ] Device bearer + `/device` page.
- [ ] Migration phases and Gate A–E.
