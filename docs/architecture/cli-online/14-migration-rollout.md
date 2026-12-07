# 14 — Migration and Rollout

| Field          | Value                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent          | 14                                                                                                                                                      |
| Scope          | Phased migration from today's compose-hosted `apps/setup` + `/setup/*` to the CLI tunnel + hosted setup UI; dual-mode compatibility; deletion; rollback |
| Status         | `draft`                                                                                                                                                 |
| Date           | 2026-12-03                                                                                                                                              |
| Binding inputs | [`00-shared-brief.md`](./00-shared-brief.md), [`00-stack-alignment.md`](./00-stack-alignment.md), [`00-index.md`](./00-index.md)                        |
| Output         | This report only. No code, test, manifest, Dockerfile or compose edits; no builds, tests or installs were run.                                          |

Line references are from the working tree inspected on 2026-12-03. The tree had
uncommitted changes in unrelated areas; re-check line numbers before editing.

---

## 1. Executive summary

- **Decision requested: approve an eight-phase, additive-first migration.** No
  supported setup path is removed until the local milestone (Gate B), the hosted
  milestone (Gate C) and the registry milestone (Gate D) have passed, plus an
  upgrade from the previous release. The old path stays available as an explicit
  escape until Gate E; reject the doc 09 Phase 2 "delete first" table as written.
- **Do not delete `apps/setup` wholesale.** It becomes the local host: static UI
  artifact, `/api/auth/*` for local sign-in, the boot gate and a narrow
  `/setup/health`. The legacy Next wizard page and the general `/setup/*` proxy
  are deleted only after the new presenter is the default.
- **First usable milestone (Phase 2): local CLI + local UI + direct orchestrator
  adapter, no relay.** "Direct" means no BFF and no relay: the adapter calls the
  orchestrator's setup contract, using `127.0.0.1:3100` (native), the container
  IP (Linux Compose), or the existing setup proxy only as a compatibility
  fallback. It runs against the existing Compose stack with no file edits, uses
  the production Dockerfiles with local tags, and keeps the old wizard working
  via `--transport compose`.
- **Hosted milestone (Phase 4): relay + tunnel, online default for `deployer
start` on fresh production nodes (the installer follows in Phase 6).**
  Existing installs keep their current transport on upgrade unless the operator
  opts in. Production fails closed when the relay is missing; it never silently
  falls back to the local UI.
- **Registry milestone (Phase 5): release manifest + registry default, local
  build override.** Several current blockers must be fixed first: no setup
  image variable, no orchestrator image in the installer, `pull_policy: never`,
  and the `DEPLOYER_WEB_IMAGE` / `MANAGED_WEB_APP_IMAGE` mismatch.
- **One engine, one adapter, two presenters.** The orchestrator remains the only
  setup decision engine and the only `node_config` writer. The CLI session API is
  a transport adapter; the UI is a projection. No second state machine, no second
  migration runner, no second Docker/swarm owner.
- **Dual-run is time-boxed, not a permanent shim.** Both presenters call the same
  orchestrator contract. The legacy presenter is frozen (security fixes only),
  and its deletion is a release boundary with a named proof, not a flag.
- **Dual-mode is one contract with two endpoint/artifact sources.**
  `DEPLOYER_ENV=production|local` and `DEPLOYER_IMAGE_SOURCE=registry|local-build`
  select origins and images; the command surface, protocol and setup state
  machine are identical. `local` builds the same production images, not a
  reduced dev image.
- **Stack alignment is a gate, not advice.** Every new wire surface is an oRPC
  contract; servers use Nest + `procedure(...).effect(...)`; clients use
  `createORPCClient`/`createEffectClient`; the tunnel reuses the mesh
  `RPCHandler`/`RPCLink`; progress is an oRPC event iterator. No second
  transport, no hand-rolled JSON frames, no hand-written SSE in new code.
- **Biggest risks:** two presenters writing one node (mitigated by one engine and
  one run guard), the `setup_done` vs `configuredAt` P0 (fixed in Phase 1, before
  the first new presenter reads it), and the Compose stack not publishing the
  orchestrator (mitigated by the setup proxy during transition and a
  native/loopback path later).

---

## 2. Current state

### 2.1 What works and should be reused

| Capability                                                                                | Evidence                                                                                                                                                                                                | Why it matters to the migration                                                                                                                              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Orchestrator owns the gate, phase, cluster, install job, handover, ingress and withdrawal | `apps/api/tier/orchestrator/src/modules/setup-wizard/setup-gate.service.ts:141-279`; `setup-session/setup-session.service.ts:44-82`; `setup-handover/services/handover-orchestrator.service.ts:245-430` | The target engine already exists. The migration moves presentation/transport, not provisioning.                                                              |
| Install job is already the default local executor in Compose                              | `docker-compose.prod.yml:295` (`ORCHESTRATOR_RUNS_INSTALL: ${ORCHESTRATOR_RUNS_INSTALL:-1}`); `docker-compose.services.dev.yml:195`; `setup-install/install-job.config.ts:20,58-63`                     | The BFF setup module's **provisioning** path is already a fallback; its read/verification paths are still used. Deletion is later than the trigger suggests. |
| Setup app is already unprivileged and stateless                                           | `apps/setup/AGENTS.md:5-34`; `apps/setup/src/lib/server/boot.ts:21-57`                                                                                                                                  | The local host can stay as a presentation/transport shell without widening permissions.                                                                      |
| Setup surface is a typed oRPC contract                                                    | `packages/contracts/bff/modules/setup/app.contract.ts:161-381`; `wizard.controller.ts:154-536`                                                                                                          | The CLI adapter can call a real contract on day one; no scraping.                                                                                            |
| Progress stream is already a replayable, sequenced event stream                           | `packages/contracts/entities/src/entities/setup/index.ts:300-342`; `wizard-stream.service.ts`                                                                                                           | It maps cleanly to an oRPC event iterator with `afterSequence`.                                                                                              |
| Compose prod already parameterizes images                                                 | `docker-compose.prod.yml:65-180, 251-266`; `scripts/install.sh:273-317`; `scripts/install.sh:374-392`                                                                                                   | Registry mode is an extension of an existing build/pull switch, not a new scheduler.                                                                         |
| Mesh already has the hardened WebSocket RPC pattern                                       | `packages/mesh/server/src/mesh-websocket.ts:1-120`; `packages/mesh/client/src/websocket-link.ts:46-116`                                                                                                 | The relay/tunnel must reuse it; no new gateway.                                                                                                              |
| Configurator protocol exists with a version and negotiation                               | `packages/configurator-protocol/src/version.ts:1-18`; `channel.ts:4-9`; `commands.ts:8-37`                                                                                                              | The version contract exists; its transport half must be replaced by the oRPC contract.                                                                       |
| CLI already has device-flow login and credentials                                         | `apps/cli/src/main.ts:23-45`; `credentials.ts:10-60`; `device-flow.ts`                                                                                                                                  | Client mode survives the migration; local lifecycle is the missing half.                                                                                     |

### 2.2 What is missing

| Missing                                                                      | Evidence                                                                                                                                                                                                                                  | Consequence                                                                                                |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| CLI local lifecycle (`status/start/stop/doctor` over `node_config` + engine) | `apps/cli/src/main.ts:23-30` says "talks to the public API only"; `commands.ts:44-54` `status` lists projects                                                                                                                             | The first-run path still needs the Compose wizard; the CLI cannot own onboarding.                          |
| CLI Nest + Effect runtime                                                    | `apps/cli/package.json` has only `commander` at runtime; `main.ts:32-165` uses async Commander actions                                                                                                                                    | The hard stack rule is not met; adding commands now would create a second runtime.                         |
| CLI local session API / tunnel                                               | No `apps/cli/src/session` or tunnel module                                                                                                                                                                                                | There is nothing for the hosted UI to talk to.                                                             |
| Hosted UI, relay, pairing                                                    | No `apps/relay`; `docs/architecture/12-architecture-review.md:141-143` (O4) says relay deployment is out of scope                                                                                                                         | The online path is a design, not a deployable.                                                             |
| Release manifest / registry resolver                                         | `scripts/upgrade.sh:11-18` says "no release manifest or channel resolution"; `docs/runbooks/upgrade.md:62-72`                                                                                                                             | Registry mode cannot be defaulted safely.                                                                  |
| One owner for the setup contract                                             | `wizard.controller.ts:5` imports `setupAppContract` from `@deployer/bff-contracts`; `apps/setup/src/lib/setup/orpc.ts:5` does the same                                                                                                    | The orchestrator depends on the BFF's public contract package — the layering inversion the target forbids. |
| One `isConfigured` predicate                                                 | `setup-session.service.ts:73-82` uses `setup_done`; `wizard-state.service.ts:63-66` uses `configuredAt && databaseUrl`; `initialization.service.ts:50-53` uses the pair                                                                   | A row can be "configured" to the gate and "not configured" to the wizard. See §2.3.                        |
| Dual-mode e2e and mixed-version tests                                        | `scripts/e2e/prod-handover.sh` is the only prod e2e; no `cli-local`, `cli-hosted`, `cli-production` scripts                                                                                                                               | There is no proof that the two modes converge.                                                             |
| Setup/orchestrator images in the release path                                | `scripts/install.sh:273-283` omits `DEPLOYER_SVC_ORCHESTRATOR_IMAGE` and `DEPLOYER_SETUP_IMAGE`; `common/setup/docker-compose.config.prod.yml:22-31` has `build:` but no `image:`; `docker-compose.prod.yml:191` has `pull_policy: never` | A registry install cannot pull the two processes that start the install.                                   |

### 2.3 Conflicts with the target docs and with other reports

| #   | Conflict                                                                                                                                                                                                     | Evidence                                                                                                                                                             | Recommended resolution                                                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Docs 02 and 09 delete `apps/setup/**`, `SetupGateService`, `/setup/*` and the compose setup service; the new dual-mode rule keeps the setup container valid and the current app supported during transition. | `docs/architecture/02-cli-onboarding.md:216-224`; `docs/architecture/09-implementation-plan.md:51-69`; `00-shared-brief.md` "Deployment modes"                       | Mark 02 §2.7 and 09 Phase 2 as superseded by this report. Delete only after Gate E; keep the gate and `/setup/health` as long as any shipped Compose profile references them.                                                                                                    |
| C2  | Doc 12 F4 says the CLI is the sole `node_config` writer; the brief says the orchestrator is the only writer.                                                                                                 | `docs/architecture/12-architecture-review.md:78-87`; `00-shared-brief.md:80-84`                                                                                      | Brief wins: the CLI is the sole **initiator**, the orchestrator the sole **writer**. Update F4.                                                                                                                                                                                  |
| C3  | Doc 15 §15.9 says setup is presentation-only and never proxies; today `apps/setup` proxies `/setup/*` and `/api/auth/*`.                                                                                     | `docs/architecture/15-configurator.md:147-175`; `apps/setup/src/app/setup/[[...path]]/route.ts:22-35`; `apps/setup/src/app/api/auth/[...path]/route.ts:22-30`        | Treat the proxy as a legacy local-mode transport, not the target UI. Freeze it; delete the general `/setup/*` pipe at Gate E; keep `/api/auth/*` local-only.                                                                                                                     |
| C4  | Doc 12 O4 says the relay is out of scope; the new brief makes it a milestone.                                                                                                                                | `docs/architecture/12-architecture-review.md:141-143`; `00-shared-brief.md:13-20`                                                                                    | Relay is in scope for Phase 4 but remains a separate deployable, never an API service.                                                                                                                                                                                           |
| C5  | The protocol version is `4` in doc 03 examples and `1` in code.                                                                                                                                              | `docs/architecture/03-configurator-protocol.md:57-79`; `packages/configurator-protocol/src/version.ts:1`                                                             | Use `PROTOCOL_VERSION` from code; never hard-code a literal in env or URLs. The release manifest pins the pair.                                                                                                                                                                  |
| C6  | The brief's "Session API on `localhost:3100`" collides with the orchestrator's port.                                                                                                                         | `00-shared-brief.md:97`; `docs/architecture/15-configurator.md:20-23`; `apps/api/tier/orchestrator/src/main.ts:18`                                                   | Give the CLI bridge its own loopback port (`3110`, report 05 §3.4; report 09 owns the final value). `3100` stays the orchestrator.                                                                                                                                               |
| C7  | Reports 05 and 10 disagree on when `apps/setup`'s proxy is deleted: 05 keeps it as a local shim; 10 deletes it in its Phase 2.                                                                               | `05-hosted-setup-ui.md` §4.2; `10-setup-decision-engine.md` §11.2                                                                                                    | This report resolves it: keep the local shim until the installer/Compose presenter is replaced (Phase 7), because deleting it earlier breaks the unchanged Compose stack.                                                                                                        |
| C8  | Two claim authorities disagree.                                                                                                                                                                              | `apps/setup/src/lib/server/claim-runtime.ts` (env/minted token); `wizard.controller.ts:329-340` (`deriveSetupClaimToken(AUTH_SECRET)`); `scripts/install.sh:256-257` | One authority per principal: the legacy browser UI uses the installer-written claim (the orchestrator must verify that same value); the CLI uses its own local session token; hosted uses pairing. Do not ship two authorities for one principal. Report 13 owns the final flow. |
| C9  | The release scripts use `DEPLOYER_WEB_IMAGE`; Compose and the orchestrator use `MANAGED_WEB_APP_IMAGE`.                                                                                                      | `scripts/install.sh:280`; `scripts/upgrade.sh:126`; `docker-compose.prod.yml:151,261`                                                                                | Fix the scripts to `MANAGED_WEB_APP_IMAGE`; keep `DEPLOYER_WEB_IMAGE` as an installer alias for one release, then delete. Report 12 C3 and report 11 own the detail.                                                                                                             |
| C10 | Setup and orchestrator images are absent from the registry path.                                                                                                                                             | `scripts/install.sh:273-283`; `common/setup/docker-compose.config.prod.yml:22-31`; `docker-compose.prod.yml:191`                                                     | Phase 5 must add `DEPLOYER_SETUP_IMAGE`, add the orchestrator to the image map, and resolve `pull_policy` without breaking local builds.                                                                                                                                         |

### 2.4 Observable defects that block a cutover

These are not migration inventions; they are in the current tree. The
`configuredAt`/single-predicate P0 must be fixed before Phase 2 (the first
presenter that reads it); the remaining P1s can land in Phase 3.

1. **`configuredAt` is not written on the install-job path.** `setup-completion.service.ts:42-73`
   writes only `setupState = setup_done`; `local-initialization.service.ts:1176-1196`
   is the only writer of `configuredAt`. A successful install job can leave
   `setup_done + databaseUrl + configuredAt = null`, which `wizard-state.service.ts:63-66`
   and `initialization.service.ts:50-53` read as "not configured". Report 10 §2.2
   calls this P0.
2. **Three "configured" predicates.** `setup-gate.service.ts:150`,
   `setup-session.service.ts:73-82` and `wizard-state.service.ts:63-66` do not agree.
   A single predicate must exist before two presenters read it.
3. **Two proxies and two contracts.** Browser → `apps/setup` `/setup/*` →
   orchestrator → BFF `/setup/*` for probes, hints, destination and verification.
   See `apps/setup/src/app/setup/[[...path]]/route.ts:22-35`,
   `wizard.controller.ts:550-600`, `apps/api/tier/bff/src/modules/setup/README.md:27-37`.
   This is the duplication the migration removes.
4. **The setup claim is checked in two places with two derivations.** See C8.
5. **`setup-prod` has no `image:` and `svc-orchestrator` has `pull_policy: never`.**
   See C10. A registry install starts by building from source, which is the
   opposite of the registry milestone.

---

## 3. Proposed migration architecture

### 3.1 The seam: one adapter, one engine, two presenters

```text
                 ┌──────────────────────────────┐
 hosted browser ─┤  hosted UI artifact (static)  │
                 └──────────────┬───────────────┘
                                │ oRPC HTTP + event-iterator SSE
                 ┌──────────────▼───────────────┐
                 │  relay (oRPC peer)           │
                 └──────────────┬───────────────┘
                                │ outbound oRPC WebSocket (CLI dials)
                 ┌──────────────▼───────────────┐
                 │  CLI session adapter         │  ← the only new process surface
                 │  setupSessionContract        │
                 └──────────────┬───────────────┘
                                │ oRPC HTTP (existing setup contract)
                 ┌──────────────▼───────────────┐
                 │  orchestrator setup engine   │
                 │  gate / cluster / install /  │
                 │  handover / ingress          │
                 └──────────────────────────────┘

 legacy local browser ── /setup/* proxy ──► orchestrator (frozen during migration)
```

Terminology: **session API**, **session server** and **local bridge** all mean the
same process — the CLI-hosted oRPC server that serves `setupSessionContract` and
adapts it to the orchestrator. The **relay session** is a different thing: the
hosted transport session between the browser and the CLI tunnel.

The CLI adapter is the migration's central component:

```ts
// Shape only; report 09 owns the exact file.
interface SetupTransportAdapter {
    readonly snapshot: () => Promise<SetupSessionSnapshot>
    readonly events: (
        afterSequence?: number
    ) => AsyncIterable<SetupSessionEvent>
    readonly update: (input: SetupConfigurationUpdate) => Promise<CommandAck>
    readonly validate: (revision: number) => Promise<SetupValidationResult>
    readonly apply: (revision: number, operationId: string) => Promise<ApplyAck>
    readonly cancel: (operationId: string) => Promise<void>
    readonly retry: () => Promise<void>
}
```

Two implementations, one contract:

| Implementation        | When           | Target                                                                             |
| --------------------- | -------------- | ---------------------------------------------------------------------------------- |
| `LegacySetupAdapter`  | Phases 1–6     | Existing `setupAppContract` (`/setup/state`, `/setup/trigger`, `/setup/stream`, …) |
| `SessionSetupAdapter` | Phase 3 onward | New `setupSessionContract` served by the orchestrator (report 10)                  |

The adapter interface does not change when the target changes. That is the
migration's no-divergence rule: the UI and the CLI see one contract; only the
adapter's upstream moves.

### 3.2 State ownership during migration

| State                                                         | Owner                        | Not the owner            |
| ------------------------------------------------------------- | ---------------------------- | ------------------------ |
| `node_config`, `setupState`, `setup_done`, `configuredAt`     | orchestrator (single writer) | CLI, UI, setup container |
| Setup run / phase / gate / install journal                    | orchestrator                 | CLI, UI                  |
| Transport session (relay session, pairing, tunnel credential) | CLI + relay                  | orchestrator             |
| Presentation draft, current screen, field-level shape checks  | UI                           | orchestrator             |
| Image/tool resolution and mode                                | CLI                          | UI, orchestrator         |
| Docker/swarm/ingress/migrations                               | orchestrator                 | CLI, UI                  |

This resolves the brief's "CLI owns the setup session" ambiguity: the CLI owns
the **transport** session; the orchestrator owns the **setup run**.

**Current exception, removed at Phase 7:** `InitializationService` /
`LocalInitializationService` in `apps/api/shared` still write `node_config` on
the legacy provisioning path (remote join, or `ORCHESTRATOR_RUNS_INSTALL=0`).
During the compatibility window there are therefore two writers, but never on
the same run: the install-job path is the orchestrator's, the legacy path is the
API's. Phase 7 removes the API writer; the target has one writer.

### 3.3 The first usable milestone (Phase 2)

Command:

```console
$ deployer start --env local --image-source local-build --transport cli-local
```

What it does, in order:

1. Resolve `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`,
   `DEPLOYER_SETUP_TRANSPORT=cli-local`.
2. Run the existing production Compose file with `--build` and local `:local`
   tags. No compose file is edited; no service is added.
3. Resolve the orchestrator setup contract in this order:
   `DEPLOYER_SETUP_CONTRACT_URL` if set; `http://127.0.0.1:3100` for a native
   dev orchestrator; the orchestrator container's first platform-network IP via
   Docker inspect (Linux; direct, no published port); finally the existing
   Compose setup proxy (`http://setup.deployer.localhost` or the service alias)
   as a compatibility fallback for hosts that cannot reach a container IP
   (Docker Desktop). The CLI never publishes a new host port and never rewrites
   Compose.
   **CLI authentication to the legacy surface.** The legacy `/setup/*`
   mutations are claim-guarded (`wizard.controller.ts:291, 330-358`); the
   browser claim is not available to the CLI and must not be reused. Phase 1
   adds a separate local CLI session credential — a `0600` file generated by the
   CLI and verified by the orchestrator, scoped to the setup surface and accepted
   only on loopback/the platform network. The old browser claim remains for the
   legacy UI; the two principals never cross-accept. The new session contract
   uses the same CLI credential in Phase 3. If the setup proxy is the only
   reachable endpoint, Phase 1 must teach the proxy to pass the CLI token as an
   alternative to the claim (and the orchestrator to verify it), or the CLI must
   use a direct endpoint for `apply`. The CLI never sends the browser claim.
4. Only when a **direct** endpoint was resolved may the CLI scale the setup
   service to zero (or `docker compose stop setup-prod` after `up`) — a runtime
   action, not a file change — to leave one visible presenter. When the setup
   proxy is the only endpoint, the setup service must stay up; the old UI remains
   available but the CLI URL is the recommended one. Scaling setup to 0 also makes the
   `setup.<host>` bookmark answer 502 until the run completes; that is an
   accepted local-mode trade-off, not a hosted behavior.
5. Start the CLI's Nest application context and the local session server on
   `127.0.0.1:3110` (report 05 §3.4; report 09 owns the final port). Serve the
   static UI artifact and the session contract from the same loopback origin
   where possible.
6. Print `http://127.0.0.1:3110/#s=<session>&pair=<secret>` (fragment, not
   query). A QR code is shown only when the URL is reachable from the scanning
   device; a loopback URL is not. The pairing secret is single-use and
   short-lived.
7. The UI calls `session.snapshot`, then `configuration.update`/`validate`;
   the CLI adapter calls the existing orchestrator `/setup/*` contract.
8. `implementation.start` → CLI calls `POST /setup/trigger` (or the new
   `session.apply`) with the same payload. The orchestrator persists
   `node_config`, opens the gate, founds the swarm (prod) or releases compose
   (dev), and runs the install job.
9. The CLI subscribes to the orchestrator progress stream and maps
   `SetupStreamEvent` to `implementation.*` events. The UI renders only what the
   stream reports.
10. On completion the CLI calls the post-setup verification, prints the dashboard
    URL, and exits `0`. A configured node's old setup container still exits `0`
    through the existing gate (`apps/setup/src/lib/server/boot.ts:30-43`).

**Validation is intentionally partial in Phase 2.** The legacy contract exposes
preflight and the database probe but not a node-dependent `validate` for an
arbitrary draft. The adapter may shape-check and call `getPreflight` /
`probeDatabase`; it must not invent deployability. The authoritative
`configuration.validate` arrives with the orchestrator session contract in
Phase 3. The UI renders "not yet validated" rather than a green check it did not
receive.

What this milestone proves: a fresh node can be configured without the BFF
**provisioning** path (the install job runs in the orchestrator), without a
relay, and without editing Compose. The BFF setup module remains for the
legacy adapter's probe/verification reads until Phase 7; the old presenter still
works when selected.

### 3.4 The hosted milestone (Phase 4)

1. CLI resolves the UI version and protocol version from the embedded
   UI/protocol pair (the full release manifest arrives in Phase 5) and calls
   `session.create` on the relay (report 07).
2. Relay returns `sessionId`, `browserUrl`, `tunnelUrl`, `tunnelCredential`,
   `pairSecret`, `expiresAt`.
3. CLI prints the browser URL with the pair secret in the fragment and opens an
   **outbound** oRPC WebSocket to the relay using the mesh
   `RPCHandler`/`RPCLink` pattern (`packages/mesh/server/src/mesh-websocket.ts`;
   `packages/mesh/client/src/websocket-link.ts`).
4. Browser loads the immutable hosted artifact, strips the fragment, calls
   `session.pair`, and receives a session-scoped browser token.
5. Browser commands are unary oRPC over HTTPS; progress is an event iterator
   (SSE). The relay routes the same contract to the CLI tunnel. There is no
   inbound connection to the node.
6. The CLI adapter is unchanged: it still calls the orchestrator's setup
   contract. Only the browser↔CLI transport changed.

Online default at the end of Phase 4: fresh `DEPLOYER_ENV=production` installs
use `relay`; `compose` remains a documented escape for one minor release.
Existing installs keep `compose` on upgrade unless the operator opts in.

### 3.5 The registry milestone (Phase 5)

One resolver returns both the image map and the Compose action:

```ts
type ImageResolution = {
    source: 'registry' | 'local-build'
    images: Record<string, string> // DEPLOYER_*_IMAGE / MANAGED_WEB_APP_IMAGE / NODE_AGENT_IMAGE
    composeAction: 'pull' | 'build'
    digests: Record<string, string>
}
```

- `production` + `registry`: read the signed release manifest, pull by digest,
  run `docker compose up --no-build`.
- `local` + `local-build`: build the production Dockerfiles with `:local` tags,
  run `docker compose up --build`.
- No silent fallback: a registry failure is `IMAGE_SOURCE_UNAVAILABLE`; a local
  build failure is `LOCAL_BUILD_FAILED`. The operator must pass the other
  `--image-source` explicitly.

Phase 5 preconditions (all current blockers):

1. Add `DEPLOYER_SETUP_IMAGE` and an `image:` to the setup service (or retag the
   built image to the Compose-generated name) without changing the Compose
   contract.
2. Add `DEPLOYER_SVC_ORCHESTRATOR_IMAGE` to the installer's image map and make
   `pull_policy: never` work after an explicit pull.
3. Resolve `DEPLOYER_INSTALL_IMAGE` to the identity image ref (or make Compose
   default it from `DEPLOYER_SVC_IDENTITY_IMAGE`).
4. Fix `DEPLOYER_WEB_IMAGE` → `MANAGED_WEB_APP_IMAGE`.
5. Include the setup UI artifact hash and `uiVersion` in the release manifest
   (report 05 §3.5, report 11).

---

## 4. Contracts and schemas

### 4.1 Ownership moves

| Contract / schema                                                                                                | Today                                                          | Target                                                                | Phase                            |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------- |
| `setupAppContract` (orchestrator's wizard surface)                                                               | `packages/contracts/bff/modules/setup/app.contract.ts:161-381` | `@deployer/setup-contracts` (report 10 §3.1)                          | 1                                |
| `setupPreflightReportSchema`                                                                                     | `packages/contracts/bff/modules/setup/preflight.schema.ts`     | `@deployer/contracts-entities` (shared by legacy and new)             | 1                                |
| `setupContract` (BFF's `/setup/*` backend)                                                                       | `packages/contracts/bff/modules/setup/index.ts:83-261`         | Delete with the BFF setup module                                      | 7                                |
| `setupSessionContract` (new browser↔CLI contract)                                                                | does not exist                                                 | `packages/contracts/setup/modules/session/**`                         | 1 (define), 2 (serve), 4 (relay) |
| `ConfiguratorCommand` / `ConfiguratorEvent`                                                                      | `packages/configurator-protocol/src/commands.ts`, `events.ts`  | Payload schemas imported by `setupSessionContract`; `Channel` deleted | 7                                |
| `PROTOCOL_VERSION` / `negotiate`                                                                                 | `packages/configurator-protocol/src/version.ts:1-18`           | Keep as version metadata (or move into the contract package)          | 7                                |
| Setup entity schemas (`SetupStateSnapshot`, `SetupInitializeInput`, `SetupStreamEvent`, probe/status/post-setup) | `packages/contracts/entities/src/entities/setup/**`            | Keep; both contracts import them                                      | 1–7                              |

**No duplicate Zod schemas.** The legacy contract and the new contract must import
the same entity schemas. A new schema is added once, in
`packages/contracts/entities`, and both surfaces use it. This is what makes the
parity test in Phase 3 meaningful.

### 4.2 New session contract (shape)

The exact procedure names are owned by reports 06 and 10. The migration requires
these semantics:

```ts
// packages/contracts/setup/modules/session — shape only.
export const setupSessionContract = oc.router({
    snapshot: standard
        .zod(snapshotSchema, 'setupSnapshot')
        .list()
        .path('/snapshot'),
    events: standard
        .zod(sessionEventSchema, 'setupEvent')
        .list()
        .path('/events')
        .output((b) => b.observable(sessionEventSchema)), // or eventIterator
    update: standard
        .zod(updateSchema, 'setupUpdate')
        .create()
        .path('/configuration'),
    validate: standard
        .zod(validateSchema, 'setupValidate')
        .create()
        .path('/validate'),
    apply: standard
        .zod(applySchema, 'setupApply')
        .create()
        .path('/implementation'),
    cancel: standard
        .zod(cancelSchema, 'setupCancel')
        .create()
        .path('/implementation/cancel'),
    retry: standard.zod(retrySchema, 'setupRetry').create().path('/retry'),
    preflight: standard
        .zod(preflightSchema, 'setupPreflight')
        .list()
        .path('/preflight'),
    probeDatabase: standard
        .zod(probeSchema, 'setupProbe')
        .create()
        .path('/probe/database'),
})
```

Rules:

- The first `events` item is always `snapshot`; deltas carry a monotonic
  `sequence`. Reconnect resumes from `afterSequence`.
- `apply` is idempotent by `operationId`; a second apply while one is in flight
  is `SETUP_RUN_IN_FLIGHT`.
- A stale revision is `REVISION_CONFLICT`, not a silent overwrite.
- Secrets are not part of `update`; they use `session.provideSecret` or a local
  CLI prompt (report 13).
- The legacy adapter maps `setupAppContract` to these semantics server-side; the
  new UI never sees `step_detail`/`snapshot`/`heartbeat`.

### 4.3 Error codes

Reuse `standardDomainErrorContracts` and the existing domain error boundary. The
migration adds only these typed codes (names may be adjusted by reports 06/10,
but the categories must exist):

| Code                       | Meaning                                          | HTTP/exit                                                      |
| -------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| `SETUP_ALREADY_COMPLETE`   | node is `setup_done`; no mutation allowed        | 409 / exit 0 for `status`; 1 for `start --force` without purge |
| `SETUP_RUN_IN_FLIGHT`      | another apply is running                         | 409                                                            |
| `REVISION_CONFLICT`        | stale revision                                   | 409                                                            |
| `SETUP_NOT_CANCELLABLE`    | cancel after the gate                            | 409                                                            |
| `ORCHESTRATOR_UNAVAILABLE` | CLI cannot reach the setup contract              | 503                                                            |
| `ORCHESTRATOR_TOO_OLD`     | the orchestrator has no compatible setup surface | 426                                                            |
| `SESSION_EXPIRED`          | relay session TTL                                | 410                                                            |
| `PAIRING_FAILED`           | bad/used pair secret                             | 401                                                            |
| `PROTOCOL_MISMATCH`        | UI/CLI/relay protocol mismatch                   | 426                                                            |
| `RELAY_UNAVAILABLE`        | production has no relay                          | 503                                                            |
| `IMAGE_SOURCE_UNAVAILABLE` | registry/manifest missing                        | 503                                                            |
| `UI_ARTIFACT_UNAVAILABLE`  | local artifact missing                           | 503                                                            |
| `LOCAL_BUILD_FAILED`       | local production build failed                    | 500                                                            |

No string matching in the UI or CLI; the code is the contract.

### 4.4 Version negotiation

Three versions stay separate:

| Version          | Example            | Source of truth                                       | Migration rule                                                                  |
| ---------------- | ------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| Deployment/build | `34.2.7`           | release manifest / `DEPLOYER_VERSION`                 | stamped into `node_config.deployerVersion`; never used for wire compatibility   |
| UI artifact      | `34-1`             | hosted artifact path / local `setup/ui-manifest.json` | immutable; never "latest"                                                       |
| Protocol         | `PROTOCOL_VERSION` | `packages/configurator-protocol/src/version.ts`       | relay rejects a session whose major does not match; UI shows `deployer upgrade` |

The docs' `protocol 4` examples are stale; the code says `1`. The migration uses
the code value and a release-manifest pair, never a literal in env or a URL.

### 4.5 What is not duplicated

- No second setup state machine: `SetupPhase` / `SetupRun` remain the only one.
- No second migration runner: the install job remains the only one.
- No second Docker/swarm owner: the orchestrator remains the only one.
- No second validation engine: the orchestrator's `session.validate` /
  `setupTriggerRefusal` is authoritative; the UI may shape-check only.
- No second schema for a payload: both contracts import the same entity schema.
- No second wire format: the session contract is oRPC; `Channel` is a UI-side
  port, not a frame codec.

---

## 5. Module/file layout

### 5.1 New or changed

| Path                                                                                         | What                                                                                                                                       | Phase         |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `packages/contracts/setup/**` (`@deployer/setup-contracts`)                                  | `setupAppContract` moves here in Phase 1; `setupSessionContract` is added here                                                             | 1–2           |
| `packages/contracts/entities/src/entities/setup/**`                                          | Shared schemas; add `session.schema.ts`; move `preflight.schema.ts` here                                                                   | 1             |
| `apps/cli/src/main.ts`                                                                       | Nest application context + Commander registry + `EffectHost`                                                                               | 1             |
| `apps/cli/src/commands/**`                                                                   | `status`, `start`, `stop`, `version`, `doctor` in Phase 2; `upgrade`, `join`, `configure` later                                            | 1–2, then 4–6 |
| `apps/cli/src/mode/**`                                                                       | `DEPLOYER_ENV` / `DEPLOYER_IMAGE_SOURCE` resolver (report 12)                                                                              | 1             |
| `apps/cli/src/session/**`                                                                    | oRPC session server (HTTP + event iterator, optional loopback WS)                                                                          | 2             |
| `apps/cli/src/setup/**`                                                                      | `SetupTransportAdapter`, legacy and session implementations                                                                                | 2–3           |
| `apps/cli/src/orchestrator/**`                                                               | Typed client for the orchestrator setup contract                                                                                           | 2             |
| `apps/cli/src/tunnel/**`                                                                     | Outbound oRPC WebSocket to the relay (report 08)                                                                                           | 4             |
| `apps/setup/ui/**`                                                                           | Vite/React static UI build (report 05)                                                                                                     | 2             |
| `apps/setup/src/app/setup/[[...path]]/route.ts`                                              | Legacy `/setup/*` pipe; frozen, deleted in Phase 7                                                                                         | 0–7           |
| `apps/setup/src/lib/setup/orpc.ts`                                                           | Repoint from `bff-contracts` to `setup-contracts` in Phase 1; the legacy client stays until Phase 7; the new UI has its own session client | 1, 7          |
| `apps/api/tier/orchestrator/src/modules/setup-session/**`                                    | Existing session starter; add the new `setup-session.controller.ts` beside the legacy controller (report 10)                               | 1–2           |
| `apps/api/tier/orchestrator/src/modules/setup-wizard/**`                                     | Legacy controller; frozen, deleted when `setupAppContract` is deleted                                                                      | 0–7           |
| `apps/relay/**` (or report 07's chosen location)                                             | Hosted relay; oRPC peer, not a platform service                                                                                            | 4             |
| `packages/release-manifest/**` (report 11)                                                   | Manifest schema + resolver                                                                                                                 | 5             |
| `scripts/e2e/cli-local.sh`, `cli-hosted.sh`, `cli-production.sh`, `cli-local-prod-images.sh` | New dual-mode e2e (report 15 owns the matrix)                                                                                              | 2, 4, 5       |

### 5.2 Removed or moved (by phase)

| Path                                                                                                                                                                               | When      | Replaced by                                                                                                                                                                                  | Proof required                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/tier/bff/src/modules/setup/**` (`SetupModule`, `SetupController`, `SetupDoneController`, services, README)                                                               | 7         | CLI adapter + orchestrator session contract; `/setup/done` served by the orchestrator/setup artifact                                                                                         | Remote join + local install e2e without the BFF setup controller (a separate BFF enrollment service may remain); `NON_CONTRACT_ROUTES` empty of setup |
| `packages/contracts/bff/modules/setup/index.ts` (`setupContract`)                                                                                                                  | 7         | `@deployer/setup-contracts`                                                                                                                                                                  | `rg` shows no `setupContract`; `bun check` green                                                                                                      |
| `packages/contracts/bff/modules/setup/app.contract.ts`                                                                                                                             | 1 (moved) | `@deployer/setup-contracts`                                                                                                                                                                  | `rg` shows no `setupAppContract` in bff-contracts                                                                                                     |
| `apps/api/shared/src/core/modules/setup/services/{initialization,local-initialization}.service.ts`                                                                                 | 7         | Orchestrator session contract + install job; keep `RemoteInitializationService` (and the shared tracker/event utilities it needs) as the enrollment executor without the `node_config` write | Remote join e2e; no `node_config` write from the API; `rg` no `LocalInitializationService`                                                            |
| `apps/api/shared/src/core/modules/setup/{initialization.module.ts,setup-claim.ts}`                                                                                                 | 7         | Keep only what remote enrollment needs; the claim belongs to the legacy local edge                                                                                                           | `rg` no `CoreInitializationModule` in BFF setup; claim path gone                                                                                      |
| `apps/api/shared/src/core/orpc/app-contract.ts:16,58` (`setup` entry)                                                                                                              | 7         | Nothing; the surface is no longer part of the shared app contract                                                                                                                            | Type-check + e2e harness updated                                                                                                                      |
| `apps/api/shared/src/e2e-harness/shared-api-runtime.ts:155-158` (`createSharedSetupOrpcClient`)                                                                                    | 7         | Session client                                                                                                                                                                               | `rg` shows no `createSharedSetupOrpcClient`                                                                                                           |
| `apps/setup/src/app/setup/[[...path]]/route.ts` (general pipe)                                                                                                                     | 7         | CLI session adapter                                                                                                                                                                          | New UI e2e; old path disabled                                                                                                                         |
| `apps/setup/src/proxy.ts`, `src/lib/server/{claim,claim-runtime,origin}.ts`                                                                                                        | 7         | Pairing + session token; local `/api/auth/*` stays                                                                                                                                           | Hosted + local pairing e2e; no claim header in new calls                                                                                              |
| `apps/setup/src/lib/server/forward.ts`                                                                                                                                             | 7         | Keep a minimal auth-only forwarder for `/api/auth/*`; delete the claim-injection and `/setup/*` branches                                                                                     | `/api/auth/*` still signs in on the setup origin; no `/setup/*` caller                                                                                |
| `apps/setup/src/lib/setup/{orpc,use-setup-stream,sse,claim}.ts`                                                                                                                    | 7         | Session client + event iterator                                                                                                                                                              | No hand-written SSE parser in new code                                                                                                                |
| `apps/setup/src/lib/server/boot.ts` (claim logging)                                                                                                                                | 7         | Keep the gate ask/exit-0; drop the claim URL log and `SETUP_CLAIM_TOKEN` read                                                                                                                | The local host still withdraws on `already-configured`; no claim token in the image                                                                   |
| `apps/setup/src/lib/env.ts` (claim keys)                                                                                                                                           | 7         | Keep the local host keys (`ORCHESTRATOR_URL`, `SETUP_API_URL`, `SETUP_PORT`, `NODE_ENV`, `DEPLOYER_PREFIX`); drop `SETUP_CLAIM_TOKEN` if the legacy claim is removed                         | Env contract test; no secret key in the local host                                                                                                    |
| `packages/configurator-protocol/src/{commands,events,channel}.ts`                                                                                                                  | 7         | `setupSessionContract` + entity schemas                                                                                                                                                      | `rg` shows no `ConfiguratorCommand`/`ConfiguratorEvent`                                                                                               |
| `apps/api/tier/bff/src/orpc/http-surface.spec.ts:31-55` setup entries                                                                                                              | 7         | Nothing                                                                                                                                                                                      | Spec updated                                                                                                                                          |
| Stale docs: `docs/setup-app-refactor-plan.md`, `docs/setup-lifecycle-complete.md`, `docs/setup-unification-plan.md`, `docs/setup-v2-proposal.md`, `docs/startup-flow-explained.md` | 7         | This report + updated `14-orchestrator.md` / `15-configurator.md`                                                                                                                            | Docs index has no live link                                                                                                                           |

### 5.3 Kept (not deleted)

- `SetupGateService` (the gate is still the engine), `setup-phase.service.ts`
  (health projection), `SetupSessionService` (starter), `ClusterOrchestratorService`,
  `SwarmBootstrapService`, `HandoverOrchestratorService`, `IngressHandoverService`,
  `BootstrapIngressService`, `InstallJobService`, `SetupCompletionService`.
- `apps/setup` as a local host: static UI serving, `setup-runtime.json`,
  `/api/auth/*` (local-only), boot gate, narrow `/setup/health`.
- `setupContract`'s **entity schemas** (they are the shared vocabulary); only the
  BFF procedure surface is deleted.
- The existing Compose files; only additive optional keys may appear.

---

## 6. Configuration/env

Report 12 owns the full contract and precedence. This table records the
migration-specific additions and the values each phase expects.

| Variable                            | Default                                                             | `production`                             | `local`                                   | Introduced                            | Removed                                     |
| ----------------------------------- | ------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------- | ------------------------------------- | ------------------------------------------- |
| `DEPLOYER_ENV`                      | `production`                                                        | `production`                             | `local`                                   | 1                                     | never                                       |
| `DEPLOYER_IMAGE_SOURCE`             | conditional: `registry` in production, `local-build` in local       | `registry` (fails clearly until Phase 5) | `local-build`                             | 1 (resolved); 5 (registry functional) | never                                       |
| `DEPLOYER_SETUP_TRANSPORT`          | `compose` until Phase 4 exit; then `relay` for fresh production     | `relay` (Phase 4 exit+)                  | `cli-local`                               | 2                                     | 8                                           |
| `DEPLOYER_LOCAL_STACK`              | `compose-prod`                                                      | —                                        | `compose-prod` / `compose-dev` / `native` | 1                                     | never                                       |
| `DEPLOYER_SETUP_CONTRACT_URL`       | setup proxy/container IP in compose; `http://127.0.0.1:3100` native | —                                        | set by resolver                           | 2                                     | 8 (renamed to the orchestrator session URL) |
| `DEPLOYER_SESSION_PORT`             | `3110`                                                              | loopback only                            | `3110`                                    | 2                                     | never                                       |
| `DEPLOYER_SESSION_URL`              | derived                                                             | —                                        | `http://127.0.0.1:3110`                   | 2                                     | never                                       |
| `DEPLOYER_LOCAL_SESSION_TOKEN_FILE` | `<config-dir>/setup-session.token` (`0600`)                         | —                                        | set by the CLI                            | 1                                     | never                                       |
| `DEPLOYER_SETUP_URL`                | derived from release manifest                                       | hosted artifact origin                   | local UI origin                           | 4                                     | never                                       |
| `DEPLOYER_RELAY_URL`                | unset                                                               | required in Phase 4+ for relay           | unset/optional                            | 4                                     | never                                       |
| `DEPLOYER_REGISTRY_URL`             | unset                                                               | required in Phase 5+ for registry        | optional                                  | 5                                     | never                                       |
| `DEPLOYER_RELEASE_VERSION`          | unset                                                               | required in Phase 5+ for registry        | optional                                  | 5                                     | never                                       |
| `DEPLOYER_SETUP_IMAGE`              | local build tag                                                     | registry digest                          | local build tag                           | 5                                     | never                                       |
| `DEPLOYER_SVC_ORCHESTRATOR_IMAGE`   | `deployer-svc-orchestrator:local`                                   | registry digest                          | local build tag                           | 5                                     | never                                       |
| `DEPLOYER_INSTALL_IMAGE`            | identity image ref                                                  | same as identity digest                  | local identity tag                        | 5                                     | never                                       |
| `MANAGED_WEB_APP_IMAGE`             | `deployer-web:local`                                                | registry digest                          | local build tag                           | 5 (scripts fixed)                     | never                                       |
| `ORCHESTRATOR_RUNS_INSTALL`         | `1` in Compose                                                      | `1`                                      | `1`                                       | existing                              | 8 (or keep as internal)                     |
| `SETUP_CLAIM_TOKEN`                 | generated by installer                                              | legacy only                              | legacy only                               | existing                              | 8                                           |
| `SETUP_MODE`                        | derived (`dev`/`prod`)                                              | `prod`                                   | `dev` for compose-dev                     | existing                              | never                                       |
| `SETUP_API_URL`                     | Compose BFF                                                         | legacy BFF forward                       | legacy BFF forward                        | existing                              | 8 in prod; keep for local `/api/auth/*`     |

Precedence (report 12 §3.3): `--flag` > process env > saved profile > derived
default. `.env` is read only when `DEPLOYER_ENV=local` is already resolved or
`--env-file` is explicit. In production the CLI does not read `.env`; that file
belongs to Compose.

**Online default is a phase exit, not a Phase 1 default.** Until the hosted side
exists, `DEPLOYER_ENV=production` + `DEPLOYER_SETUP_TRANSPORT=relay` fails with
`RELAY_UNAVAILABLE`; it does not fall back. The default flips only at the end of
Phase 4 (setup transport) and Phase 5 (image source), and only for fresh
installs. Existing installs keep their current behavior.

---

## 7. End-to-end flows

### 7.1 First run, local (Phase 2)

```text
operator            CLI                         compose/orchestrator              browser
  │                  │                                  │                            │
  ├ deployer start ──►│ resolve local/local-build        │                            │
  │                  ├ docker compose up --build ──────►│ (existing files)           │
  │                  ├ resolve setup contract ─────────►│ 3100 / container IP /      │
  │                  │                                  │ setup proxy (fallback)     │
  │                  ├ start session :3110 ────────────►│                            │
  │                  │ print URL + pair secret ─────────────────────────────────────►│
  │                  │                                  │◄── session.snapshot ───────┤
  │                  │◄── configuration.update/validate ──────────────────────────────┤
  │                  ├ GET /setup/state, /preflight ───►│                            │
  │                  │◄── issues/snapshot ──────────────┤                            │
  │                  │◄── implementation.start ──────────────────────────────────────┤
  │                  ├ POST /setup/trigger ────────────►│ gate + swarm + install job │
  │                  ├ GET /setup/stream (event iter) ─►│                            │
  │                  │── implementation.progress/log ────────────────────────────────►│
  │                  │                                  │ handover + setup_done      │
  │                  │◄── completed + verification ─────┤                            │
  │                  │ print dashboard URL; exit 0      │                            │
```

### 7.2 First run, hosted (Phase 4)

```text
CLI → relay: session.create { deploymentVersion, uiVersion, protocolVersion }
relay → CLI: { sessionId, browserUrl, tunnelUrl, tunnelCredential, pairSecret }
CLI → relay: outbound oRPC WSS (tunnelCredential)
operator → browserUrl#pair=…
browser → relay: session.pair { pairSecret, uiVersion, protocolVersion }
relay → browser: browser token
browser → relay: session.snapshot / update / validate / apply (oRPC HTTP)
relay → CLI: same procedures over the tunnel
CLI → orchestrator: legacy setup contract (unchanged)
orchestrator → CLI: events; CLI → relay: event iterator; relay → browser: SSE
```

No inbound connection to the node; the relay has no route to `/orchestrator/*`.

### 7.3 Reconnect and refresh

1. Browser refresh: the UI reads the browser token from `sessionStorage`, calls
   `session.snapshot`, and subscribes to `session.events` with `afterSequence`.
2. CLI tunnel drop: the relay keeps the session until idle expiry; the browser
   shows "reconnecting to node"; the CLI reconnects with the same tunnel
   credential and re-reads the orchestrator phase.
3. CLI restart mid-apply: the orchestrator owns the install job; the CLI reads
   `session.snapshot` and either resumes rendering or reports
   `SETUP_ORCHESTRATOR_RESTARTED` if the run was lost. It never starts a second
   install because a socket reconnected.
4. Ingress swap: the event stream drops; the same `setup.<host>` URL answers
   after the swap; the UI reconnects and de-duplicates by `sequence`.

### 7.4 Restart of a configured node

1. `deployer status` reads `node_config`/orchestrator status and reports
   `HEALTHY`/`STOPPED` without starting a wizard.
2. `deployer start` converges the tier (`setup_done` path); it does not open a
   session.
3. The old setup container, if still in the Compose file, asks the gate, gets
   `already-configured`, logs and exits `0` (`apps/setup/src/lib/server/boot.ts:30-43`).
4. `setup.<host>` answers the done page/redirect; it is rewritten, never deleted.

### 7.5 Upgrade of an existing install

1. `scripts/upgrade.sh` or `deployer upgrade` takes a verified backup
   (`scripts/upgrade.sh:153-165`), replaces the swarm tier images only
   (`scripts/upgrade.sh:119-127`), and leaves `svc-orchestrator`/`setup-prod`
   compose-owned (`docs/runbooks/upgrade.md:62-72`).
2. The new release keeps `/setup/*`, `/setup/health` and the legacy claim for the
   compatibility window.
3. `DEPLOYER_SETUP_TRANSPORT` and `DEPLOYER_IMAGE_SOURCE` are absent in an old
   `.env`; the resolver treats that as the previous behavior (`compose`, and the
   existing pinned tags), not the new online default. The "existing install"
   signal is an existing `.env`/`node_config`; a fresh install gets the new
   defaults. `deployer status` reports `imageSource=pinned (upgrade)` for this
   case. This is a migration-only rule layered over report 12's fresh-install
   default.
4. `deployer status` reports the mode and source; `deployer doctor` explains how
   to opt into relay/registry.
5. A failed tier update rolls back the services it touched; the database
   recovery point is the verified snapshot.

### 7.6 Join an existing cluster

1. Old path (must keep working until Gate E): wizard `strategy: remote` →
   `POST /setup/trigger` → BFF `RemoteInitializationService` → join grant →
   orchestrator converges the swarm.
2. New path (Phase 4+): the session contract's `apply` carries the remote
   payload; the orchestrator persists the choices and asks the BFF/fleet for the
   enrollment facts (report 10 §6.4). The CLI never talks to the remote fleet
   directly.
3. The join is not cut over until the remote e2e passes on the new path; the BFF
   setup module cannot be deleted before that.

### 7.7 Local development loop

1. `bun run dev` starts the dev Compose stack (unchanged).
2. The CLI runs with `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`,
   `DEPLOYER_LOCAL_STACK=compose-dev`, `DEPLOYER_SETUP_CONTRACT_URL` pointing at
   the setup proxy or `http://127.0.0.1:3100` for a native orchestrator.
3. `deployer start` uses the local session server; no relay, no registry, no CDN.
4. A source change rebuilds through Compose watch/sync; no Compose edit is
   required.

### 7.8 Rollback rehearsal

1. Set `DEPLOYER_SETUP_TRANSPORT=compose` and
   `DEPLOYER_IMAGE_SOURCE=local-build` (or pin the previous tags).
2. Re-run the previous release's `install.sh`/`upgrade.sh`; `.env`, `AUTH_SECRET`
   and `node_config` are preserved.
3. The previous setup container and the previous BFF setup module still serve the
   old path.
4. After Gate E, rollback means redeploying the previous release archive; code
   deletion is not flag-reversible. Rehearse this before deleting.

---

## 8. Failure modes

| Failure                                                | Where            | Expected behavior                                                                                                                                                                                  | Migration rule                                     |
| ------------------------------------------------------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Relay unreachable in production                        | `session.create` | `RELAY_UNAVAILABLE`, prints the endpoint and the explicit `--transport cli-local` escape; no silent local fallback                                                                                 | Production fails closed                            |
| Relay drops the CLI tunnel                             | relay/CLI        | session stays until idle expiry; browser shows reconnecting; CLI reconnects with the same credential; no second apply                                                                              | Same session, same operation                       |
| CLI dies mid-apply                                     | CLI              | orchestrator continues the install job; on restart the CLI reads the snapshot; a lost run is `SETUP_ORCHESTRATOR_RESTARTED`, not auto-resumed                                                      | Engine owns the run                                |
| Browser refresh mid-apply                              | browser          | `session.snapshot` + `afterSequence` replay; no duplicate trigger                                                                                                                                  | Event iterator is replayable                       |
| Duplicate apply (two tabs, old+new UI)                 | orchestrator     | `SETUP_RUN_IN_FLIGHT` / `SETUP_ALREADY_COMPLETE`; no second `node_config` write                                                                                                                    | One engine, one run guard                          |
| Ingress swap                                           | setup UI/CLI     | stream drops; reconnect to the same host; final verification is authoritative                                                                                                                      | Do not render success before verification          |
| Protocol mismatch                                      | relay/CLI        | `PROTOCOL_MISMATCH`; UI says `deployer upgrade`; no session                                                                                                                                        | Version negotiation at create                      |
| Registry image missing                                 | install          | `IMAGE_SOURCE_UNAVAILABLE` before `compose up`; no partial stack; `doctor` names the image                                                                                                         | Fail before mutation                               |
| Local build fails                                      | install          | `LOCAL_BUILD_FAILED`; no registry fallback                                                                                                                                                         | Explicit source only                               |
| Orchestrator unreachable                               | CLI adapter      | `ORCHESTRATOR_UNAVAILABLE`; UI shows "node not reachable"; retry                                                                                                                                   | No second orchestrator                             |
| Setup container runs beside the CLI UI                 | Compose          | both call the same engine; the second trigger is refused; the CLI UI is the recommended URL; scaling the setup service to zero avoids the second presenter only when the CLI has a direct endpoint | One run, two views                                 |
| Setup service scaled to 0 while the CLI uses its proxy | Compose          | the CLI loses its only orchestrator endpoint; `setup.<host>` 502s. The resolver must not scale in this case; `doctor` reports `endpoint=setup-proxy` and refuses the scale                         | Resolve the endpoint before choosing the presenter |
| Legacy claim expired                                   | old UI           | 410; installer reprints a claim; the new path is unaffected                                                                                                                                        | Separate auth paths                                |
| `setup_done` but `configuredAt` null                   | engine           | **P0**: wizard says not configured, gate says configured. Must be fixed in Phase 3; not a migration fallback                                                                                       | Single predicate                                   |
| Old installer runs against a new release               | installer        | It must still work: same service names/profiles, `/setup/health` answers, claim token accepted in compose mode                                                                                     | Backward-compatible Compose contract               |

---

## 9. Security

| Concern                       | Migration rule                                                                                                                                                                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two public entry points       | The old `setup.<host>` (claim) and the new hosted UI/relay (pairing) are separate trust paths. The orchestrator `/setup/*` is never published on the host; it is reached only from the setup container network or loopback.                                                                |
| Claim vs CLI token vs pairing | Do not reuse `SETUP_CLAIM_TOKEN` as a tunnel or CLI credential. The legacy claim guards only the legacy `/setup/*`; the CLI uses a `0600` local session token; the hosted session uses a single-use pair secret and a session-scoped browser token. Three principals, no cross-acceptance. |
| Secrets in the new path       | The admin password, database password and join token never travel in a clear `configuration.update` or event. Prompt locally on the CLI or seal to an ephemeral CLI key (report 13). The relay sees ciphertext only.                                                                       |
| Relay compromise              | The relay has no platform credential, no route to the node, and no generic exec. It routes the closed setup contract.                                                                                                                                                                      |
| CLI session API               | Bind `127.0.0.1` only; check `Origin`; require the session token; no generic shell/exec/filesystem API.                                                                                                                                                                                    |
| Docker socket                 | The CLI/orchestrator holds root-equivalent access. The migration must not expose the socket through the session API or a new published port.                                                                                                                                               |
| Old claim after cutover       | Stop logging the claim token once the new path is default; keep it only for the legacy escape; remove it in Phase 8.                                                                                                                                                                       |
| Legacy proxies                | `/api/auth/*` is a local-only same-origin proxy; the hosted UI never proxies auth (report 05 §3.8).                                                                                                                                                                                        |
| Audit                         | Record `sessionId`, `operationId`, mode, image source and protocol version in logs; never record secrets. The old claim token is not an audit identity.                                                                                                                                    |

---

## 10. Migration/rollout

### 10.1 Principles

1. **Additive until Gate D, deleting only at Gate E.** No phase removes a path the
   previous release still supports.
2. **One engine, one writer.** The orchestrator writes `node_config`; the CLI
   initiates; the UI renders.
3. **One contract per payload.** The legacy and new surfaces import the same
   entity schemas; a parity test proves the projections agree.
4. **Compose is read-only to the CLI.** No file edits, no new mandatory service,
   no runtime rewrite. A runtime scale/stop is allowed; a file write is not.
5. **Online and local are one code path.** Only origins and artifact sources
   differ; `production` fails closed, `local` is explicit.
6. **A deletion is a release, not a flag.** The previous release archive is the
   rollback.

### 10.2 Phase table

Phase numbers here are migration-local; report 10's engine phases and report 15's
test phases use different numbering. The shared gates are B (local), C (hosted),
D (registry) and E (deletion), as defined in `00-index.md`.

| Phase | Goal                                              | Feature flag                                                             | Ships                                                                                                                           | Deletes                                                                                     | Exit gate                                 |
| ----- | ------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1     | Ownership seams + CLI runtime + P0 completion fix | none                                                                     | `@deployer/setup-contracts`, CLI Nest/Effect shell, `doctor`/`version`/`mode`, mode resolver, single predicate + `configuredAt` | Moves `setupAppContract` out of `bff-contracts`; no path deleted                            | `bun check` green; old e2e green; P0 test |
| 2     | Local-first usable milestone                      | `DEPLOYER_SETUP_TRANSPORT=cli-local` (opt-in)                            | CLI `start`/`status`/`stop`, session API, local UI, legacy adapter                                                              | none                                                                                        | Gate B                                    |
| 3     | Dual-run parity + remaining P1 fixes              | same flag                                                                | parity suite, full-choice persistence, `setup_in_progress`, gate latch, race tests                                              | none                                                                                        | parity + P1 fixes                         |
| 4     | Hosted relay + tunnel                             | `DEPLOYER_SETUP_TRANSPORT=relay` (opt-in, then fresh production default) | relay, hosted artifact, tunnel, pairing                                                                                         | none                                                                                        | Gate C                                    |
| 5     | Registry + release manifest                       | `DEPLOYER_IMAGE_SOURCE=registry` (opt-in, then fresh production default) | manifest, resolver, installer/upgrade integration, image blockers fixed                                                         | `DEPLOYER_*_IMAGE`-only default (kept as override)                                          | Gate D                                    |
| 6     | Installer/CLI default + presenter replacement     | defaults flipped; `compose`/`local-build` escapes                        | installer installs CLI; setup container serves static UI; fresh installs use relay/registry                                     | none (escape still present)                                                                 | fresh install + upgrade + rollback        |
| 7     | Delete replaced paths                             | none; release boundary                                                   | —                                                                                                                               | BFF setup stack, `setupContract`, legacy proxy/claim/wizard, duplicate protocol, stale docs | Gate E                                    |
| 8     | Final cleanup                                     | flags removed                                                            | —                                                                                                                               | `DEPLOYER_SETUP_TRANSPORT=compose`, claim, old env/docs, `/setup/*` leftovers               | final matrix                              |

### 10.3 Phase details

#### Phase 1 — Ownership seams, CLI runtime, and the completion fix (no new setup path)

- **Goal:** remove the orchestrator → `bff-contracts` inversion, make the CLI a
  real Nest + Effect application, and fix the completion predicate the first new
  presenter will read.
- **Scope:**
    - Create `packages/contracts/setup` (`@deployer/setup-contracts`); move
      `setupAppContract` and `setupPreflightReportSchema` there; import entity
      schemas from `@deployer/contracts-entities`. Update
      `wizard.controller.ts:5`, `apps/setup/src/lib/setup/orpc.ts:5`, and
      `apps/setup/src/components/setup/preflight.tsx`.
    - Add the CLI Nest application context, `EffectHost`/`EffectRuntime`, and
      `Context.Service` command providers. Add `version`, `mode`, `doctor` only.
    - Add the mode resolver (`DEPLOYER_ENV`, `DEPLOYER_IMAGE_SOURCE`,
      `DEPLOYER_LOCAL_STACK`) per report 12.
    - Fix the P0 completion defect: one `isConfigured` predicate, and
      `SetupCompletionService.markDone` writes `configuredAt` (or the single
      predicate is used by the gate, session and wizard). This is required before
      Phase 2 reads `getState` after an install-job run.
    - Add the local CLI session credential: a `0600` token file generated by the
      CLI, verified by the orchestrator for the setup surface on loopback/the
      platform network, separate from the browser claim and `AUTH_SECRET`. Without
      it the CLI cannot call the claim-guarded `triggerInitialize`.
    - Define `setupSessionContract` beside `setupAppContract`; do not serve it yet.
- **Feature flag:** none. Purely additive; the old path keeps working.
- **Ships:** packages, CLI runtime, `doctor` output, contract skeleton, P0 fix,
  local CLI session credential.
- **Deletes:** the `setupAppContract` export from `bff-contracts` (moved, no
  re-export/shim).
- **Exit criteria:** all importers compile; `bun check` green; the old setup e2e
  passes; the P0 test proves `setup_done + configuredAt + databaseUrl` agree
  after an install-job run; `deployer doctor` reports the resolved mode/source
  (before Phase 5 a production source resolves to `registry` and fails clearly if
  no manifest exists) and the endpoint it would use; no new user-facing setup
  path (the completion fix is the only intended behavior change).
- **Rollback:** revert the commit. The P0 fix is backward-compatible; if a
  consumer depended on the old predicate, fix the consumer rather than keeping
  two predicates.

#### Phase 2 — Local-first usable milestone (Gate B)

- **Goal:** `deployer start` configures a fresh node through the CLI + local UI +
  orchestrator adapter, with no relay and no BFF **provisioning** path. The BFF
  setup module may still serve probe/verification reads through the orchestrator.
- **Scope:**
    - CLI local lifecycle subset: `start` (first-run and boot-existing), `status`,
      `stop`, `version`, `doctor`. `start` branches on the orchestrator's
      `setupState`.
    - Local session server on `127.0.0.1:3110` serving `setupSessionContract` over
      HTTP + event iterator (and/or the oRPC WebSocket link, per report 05/09).
    - Local UI artifact (Vite build, report 05) served by the CLI on loopback or by
      the existing setup container. The browser talks to the session server.
    - `LegacySetupAdapter` calling `setupAppContract` through the resolver order in
      §3.3 (explicit URL → native `127.0.0.1:3100` → container IP → setup proxy
      fallback).
    - Local mode runs the existing Compose stack with `--build` and `:local` tags;
      no file edits; scaling the setup service to zero is allowed only when a
      direct endpoint was resolved.
- **Feature flag:** `DEPLOYER_SETUP_TRANSPORT=cli-local` (opt-in); default
  `compose`.
- **Ships:** CLI local start, session API, local UI, adapter, docs, e2e
  `scripts/e2e/cli-local.sh`.
- **Deletes:** nothing.
- **Exit criteria (Gate B):**
    - AC-2 (first-run local with production images + local Compose setup, no
      hosted calls), AC-4 (restart no wizard), AC-8 (existing Compose stacks boot
      unchanged).
    - `scripts/e2e/prod-handover.sh --build` still passes with
      `--transport compose`.
    - `deployer status --json` reports `mode=local`, `imageSource=local-build`,
      `setup.transport=cli-local`, `orchestrator=<source>`.
    - No `git diff` under `infra/docker/compose/**`; no new mandatory service; no
      new host port except the loopback session API.
- **Rollback:** `--transport compose` (or unset the flag); stop the CLI; the old
  setup container still works.

#### Phase 3 — Dual-run parity and engine hardening

- **Goal:** prove the old and new presenters are interchangeable and cannot
  diverge; fix the P0/P1 engine defects before the new presenter becomes the
  default.
- **Scope:**
    - Regression-test the Phase 1 completion predicate everywhere; fix the
      remaining P1s: the gate/install job persists the full choice set
      (`swarmConfig`, `strategy`, and `managedWeb` in `app_config`),
      `setup_in_progress` is written at apply, and the gate is a latch
      (report 10 §2.2, §4.2.5).
    - Contract parity suite: for fixtures (`not_started`, `in_progress`, `done`,
      failed), `setupSessionContract.snapshot` and `setupAppContract.getState/getNodeStatus`
      agree; `SetupStreamEvent` maps to `session.events` deterministically.
    - Two-presenter tests: old + new tab, duplicate apply, claim vs session auth,
      refresh/reconnect.
    - Freeze the legacy app: add an import boundary/lint so new code cannot import
      `apps/setup/src/lib/server/*` or the legacy `orpc.ts`.
- **Feature flag:** same `cli-local`; the legacy UI remains the default.
- **Ships:** parity suite, engine fixes, race tests.
- **Deletes:** nothing.
- **Exit criteria:** parity suite green; the Phase 1 P0 regression remains green;
  both UIs produce an identical `node_config` fingerprint on the same fixture;
  the old path still completes.
- **Rollback:** `--transport compose`; the engine fixes are backward-compatible
  (they make the existing predicates agree).

#### Phase 4 — Hosted relay + tunnel (Gate C)

- **Goal:** hosted UI + relay + CLI tunnel; online default for fresh production
  installs; local override.
- **Scope:**
    - Relay service (report 07), hosted static artifact (report 05), CLI tunnel
      (report 08). The relay is an oRPC peer over the mesh `RPCHandler`/`RPCLink`
      pattern; it validates the contract, never interprets domain fields.
    - Pairing, session tokens, expiry, protocol/UI negotiation, reconnect.
    - The CLI adapter is unchanged; the tunnel routes `setupSessionContract`
      calls to the local session server.
    - `DEPLOYER_SETUP_TRANSPORT=relay` opt-in; at exit, `deployer start` on a
      fresh `DEPLOYER_ENV=production` node defaults to `relay`; `compose` escape.
      The installer still starts the Compose wizard until Phase 6, so "online
      default" here means the CLI default, not the installer default.
- **Feature flag:** `DEPLOYER_SETUP_TRANSPORT` (`compose|cli-local|relay`).
- **Ships:** relay, hosted artifact, tunnel, pairing, e2e
  `scripts/e2e/cli-hosted.sh`.
- **Deletes:** nothing.
- **Exit criteria (Gate C):** AC-1 (staging), AC-3 (join), AC-6 (reconnect),
  AC-7 (sealed secrets); relay unreachable fails closed; no inbound connection;
  the old Compose path still passes.
- **Rollback:** `--transport compose`; relay sessions expire; no node data
  changes.

#### Phase 5 — Registry + release manifest (Gate D)

- **Goal:** production images from the online registry by default; local build
  override; installer/upgrade integration.
- **Scope:**
    - Signed release manifest (report 11): deployment version, UI version,
      protocol version, digests for tier, orchestrator, setup, node agent, install
      job, web/doc.
    - Resolver returns the image map and the Compose action; `production` fails
      closed on a missing/mismatched digest. As in Phase 4, "default" here means
      `deployer start`; the installer follows in Phase 6.
    - Fix the Phase 5 preconditions in §3.5 (setup image, orchestrator image,
      install image, web image alias).
    - `install.sh`/`upgrade.sh` use the resolver; `--build`/`--images` remain.
- **Feature flag:** `DEPLOYER_IMAGE_SOURCE` (`registry|local-build`).
- **Ships:** manifest, resolver, installer/upgrade integration, registry e2e
  `scripts/e2e/cli-production.sh`, local prod-image e2e.
- **Deletes:** the `DEPLOYER_*_IMAGE`-only **default** (kept as an override).
- **Exit criteria (Gate D):** AC-1 (production registry), AC-5 (upgrade),
  AC-9 (registry failure, no fallback); local build still works; the old tags
  still work.
- **Rollback:** `--image-source local-build` or pin the previous tags; use the
  `upgrade.sh` verified backup/rollback.

#### Phase 6 — Installer/CLI default and presenter replacement

- **Goal:** new installs use the CLI + hosted setup + registry by default; the
  Compose setup service serves the new static UI/local bridge; existing installs
  keep working.
- **Scope:**
    - `install.sh`/`bootstrap.sh` install or launch the CLI from the release
      archive; `--transport compose` and `--image-source local-build` escapes;
      fallback to the old flow only when explicitly selected.
    - Production defaults: `relay` + `registry` for fresh installs. Existing
      installs without the new env keep `compose`/pinned tags.
    - `apps/setup` serves the Vite artifact + `setup-runtime.json`; the general
      `/setup/*` proxy remains only as the legacy escape; the claim remains for
      that escape.
    - `deployer configure` opens the same session contract on a configured node
      (hosted in production, CLI-served static UI in local).
- **Feature flag:** defaults flipped; the two escapes remain.
- **Ships:** installer changes, setup image, default flip, upgrade docs.
- **Deletes:** nothing yet.
- **Exit criteria:** fresh install on a clean node with no checkout and no
  Compose edits; upgrade from the previous release; rollback to the previous
  release; both modes.
- **Rollback:** `--transport compose --image-source local-build`; previous
  release archive.

#### Phase 7 — Delete replaced paths (Gate E)

- **Goal:** remove the BFF setup stack, duplicate contracts and the legacy
  presenter/proxy after Gate D and an upgrade from the previous release.
- **Scope:** the deletion table in §5.2. Keep `apps/setup` as the local host
  (static UI, `/api/auth/*`, boot gate, narrow `/setup/health`).
- **Feature flag:** none; this is a release boundary.
- **Ships:** the deletion release; updated docs and `AGENTS.md`.
- **Deletes:** see §5.2.
- **Exit criteria (Gate E):** the full AC matrix passes on the new path with the
  old path disabled; upgrade from the previous release; no references to deleted
  symbols; Compose still boots; the old installer from the previous archive still
  works.
- **Rollback:** redeploy the previous release archive. Code deletion is not
  flag-reversible; rehearse this before merging.

#### Phase 8 — Final cleanup and compatibility window close

- **Goal:** remove transitional flags/env and stale compatibility surface after
  one minor release/90 days.
- **Scope:** remove `DEPLOYER_SETUP_TRANSPORT=compose`, `SETUP_CLAIM_TOKEN`
  generation/reading, `SETUP_API_URL` in prod, the legacy `/setup/*` surface, the
  old CLI REST helpers, and the superseded docs. Keep `SETUP_MODE` (derived,
  internal) and the health projection.
- **Feature flag:** none; final.
- **Ships:** the cleanup release; final docs.
- **Deletes:** the transitional flags/env and the last legacy surface (see
  §5.2/§10.5).
- **Exit criteria:** `rg` shows no removed symbol; the final matrix passes; the
  docs index has no live link to a deleted page.
- **Rollback:** previous release archive.

### 10.4 Dual-run rules (how `apps/setup` and `/setup/*` keep working)

1. **One run per node.** Both presenters call the same `triggerInitialize` /
   `session.apply`; the orchestrator's `isRunInFlight` and `assertSetupOpen`
   refuse a second run (`wizard.controller.ts:291-310, 351-358`). The second tab
   attaches as a watcher, never starts a second install.
2. **One writer.** Neither presenter writes `node_config`; the orchestrator does.
   The CLI reads it only for `status`/`doctor`.
3. **One payload schema.** Both contracts import `@deployer/contracts-entities`;
   no fork of the setup schemas. A schema change updates both in the same PR.
4. **One decision engine.** The legacy UI's `machine.ts` is a **form step
   reducer**, not the install state machine; it may remain in the UI. The
   authoritative `setupTriggerRefusal`, preflight, probe, gate, cluster, install
   and handover stay in the orchestrator.
5. **One gate.** Both paths ask the same orchestrator gate; the old setup
   container's boot gate stays. Do not add a second "is setup allowed" check in
   the CLI.
6. **One active presenter is recommended.** When the CLI local UI is used and a
   **direct** orchestrator endpoint is resolved, scale the Compose setup service
   to zero (or stop it after `up`); if the setup proxy is the only endpoint,
   keep it up and treat the old UI as a watcher. This is a runtime choice, not a
   file change.
7. **Legacy auth is separate.** The browser claim guards only the legacy
   `/setup/*`; the CLI uses its own local session credential; the hosted session
   uses pairing/session tokens. No cross-acceptance between the three.
8. **Freeze the legacy app.** `apps/setup` gets security fixes and
   contract-compatible changes only; all new features go to the new UI. Add an
   import boundary so new code cannot import the legacy proxy/SSE modules.
9. **Mirror the operational vocabulary.** The adapter maps the same phase names,
   step IDs and error codes; the new UI does not invent a second timeline.
10. **Every contract change is mirrored in the adapter in the same PR.** A parity
    test asserts `setupAppContract.getState/getNodeStatus` and
    `setupSessionContract.snapshot` agree on the same fixtures.

### 10.5 Deletion plan for replaced paths

| Path                                                                                                                                                       | When                                   | What proves the replacement                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/tier/bff/src/modules/setup/**` (`SetupModule`, controllers, services, README)                                                                    | Phase 7                                | Fresh local install with the install job; remote join e2e without BFF setup; `rg` no `SetupModule`; `NON_CONTRACT_ROUTES` has no setup route                                        |
| `packages/contracts/bff/modules/setup/index.ts` (`setupContract`)                                                                                          | Phase 7                                | `rg` no `setupContract`; `bun check`; the e2e harness uses the session client                                                                                                       |
| `packages/contracts/bff/modules/setup/app.contract.ts`                                                                                                     | Phase 1 (moved out; no Phase 7 action) | `rg` no `setupAppContract` in `bff-contracts`; orchestrator imports `@deployer/setup-contracts`                                                                                     |
| `apps/api/shared/src/core/modules/setup/services/{initialization,local-initialization}.service.ts`                                                         | Phase 7                                | Remote join + install-job e2e; no `node_config` write from the API; `rg` no `LocalInitializationService`; keep `RemoteInitializationService` and its shared tracker/event utilities |
| `apps/api/shared/src/core/orpc/app-contract.ts:16,58` (`setup` entry)                                                                                      | Phase 7                                | Type-check + no `setup` in the shared app contract                                                                                                                                  |
| `apps/api/shared/src/e2e-harness/shared-api-runtime.ts:155-158`                                                                                            | Phase 7                                | `rg` no `createSharedSetupOrpcClient`                                                                                                                                               |
| `apps/setup/src/app/setup/[[...path]]/route.ts` (general pipe)                                                                                             | Phase 7                                | New UI e2e; the legacy escape is gone; `/setup/health` remains narrow                                                                                                               |
| `apps/setup/src/proxy.ts`, `src/lib/server/{claim,claim-runtime,origin}.ts`                                                                                | Phase 7                                | Hosted + local pairing e2e; no claim header in new calls                                                                                                                            |
| `apps/setup/src/lib/server/forward.ts` (claim and `/setup/*` branches)                                                                                     | Phase 7                                | Keep the minimal auth-only pipe for `/api/auth/*`; `/api/auth/*` still signs in on the setup origin                                                                                 |
| `apps/setup/src/lib/setup/{orpc,use-setup-stream,sse,claim}.ts`                                                                                            | Phase 7                                | New session client + event iterator; no hand-written SSE parser                                                                                                                     |
| `packages/configurator-protocol/src/{commands,events,channel}.ts`                                                                                          | Phase 7                                | `rg` no `ConfiguratorCommand`/`ConfiguratorEvent`; version metadata remains                                                                                                         |
| `apps/api/tier/bff/src/orpc/http-surface.spec.ts:31-55` setup entries                                                                                      | Phase 7                                | Spec updated; no non-contract setup route                                                                                                                                           |
| Stale docs (`setup-app-refactor-plan.md`, `setup-lifecycle-complete.md`, `setup-unification-plan.md`, `setup-v2-proposal.md`, `startup-flow-explained.md`) | Phase 7                                | Docs index has no live link; the current docs point to this report                                                                                                                  |
| `DEPLOYER_SETUP_TRANSPORT=compose`, `SETUP_CLAIM_TOKEN`, `SETUP_API_URL` in prod                                                                           | Phase 8                                | Final matrix; `rg` no removed key; old release archive still available                                                                                                              |

**Do not delete:** `SetupGateService`, `setup-phase.service.ts` (health
projection), `SetupSessionService`, `ClusterOrchestratorService`,
`SwarmBootstrapService`, `HandoverOrchestratorService`, `IngressHandoverService`,
`BootstrapIngressService`, `InstallJobService`, `SetupCompletionService`. These
are the engine, not the presenter.

### 10.6 Compatibility guarantees

| Guarantee        | Rule                                                                                                                                                                              | Proof                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Old installer    | The previous release archive remains installable; the new release's installer can upgrade it. Same service names, profiles and `/setup/health`; checksum gate unchanged           | Install the previous archive on a clean node; upgrade it with the new release; `docker compose config -q` |
| Existing nodes   | A `setup_done` node never reopens a wizard; `upgrade.sh` updates only the swarm tier; `svc-orchestrator`/`setup-prod` remain compose-owned                                        | Restart e2e; upgrade e2e; row counts                                                                      |
| Upgrade path     | `.env`, `AUTH_SECRET`, `SETUP_CLAIM_TOKEN` and `node_config` are preserved; new env vars are optional; existing installs keep `compose`/pinned tags                               | Upgrade from previous release; no secret rotation                                                         |
| Upgrade defaults | A missing `DEPLOYER_SETUP_TRANSPORT`/`DEPLOYER_IMAGE_SOURCE` on an existing install resolves to `compose`/`pinned`, never `relay`/`registry`; fresh installs get the new defaults | Upgrade e2e; `status` reports `source=pinned (upgrade)`                                                   |
| Mixed versions   | New CLI + old orchestrator: legacy adapter; old UI + new orchestrator: `/setup/*` unchanged; new UI + old CLI: `PROTOCOL_MISMATCH`; relay + old CLI: session create rejected      | Mixed-version matrix (report 15)                                                                          |
| Node config      | No schema change; if a column is added it is additive; old readers ignore it                                                                                                      | Migration/rollback e2e                                                                                    |
| Public API       | `setupContract` and `/setup/done` remain until Phase 7; old clients keep working                                                                                                  | `NON_CONTRACT_ROUTES` spec; old UI e2e                                                                    |
| Ports            | No new mandatory host port; the session API is loopback-only                                                                                                                      | `docker compose config` snapshot; `lsof` check                                                            |
| Claims           | Old claim remains until Phase 8; CLI token and hosted pairing are separate principals                                                                                             | Claim e2e; CLI-token e2e; pairing e2e                                                                     |
| Rollback         | Each phase has a flag/escape; Phase 7+ requires the previous release archive                                                                                                      | Rollback rehearsal                                                                                        |

### 10.7 Risks and mitigations

| #   | Risk                                                                   | Likelihood / impact | Mitigation                                                                                                                                                                                                              | Proof before deletion                         |
| --- | ---------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| R1  | Two presenters write different choices or start two runs               | Medium / high       | One engine, one run guard, one payload schema; recommend one active presenter                                                                                                                                           | Two-presenter race test                       |
| R2  | `setup_done` vs `configuredAt` divergence                              | High / high (P0)    | Phase 1 single predicate + `markDone` writes `configuredAt`; Phase 3 regression-tests every fixture                                                                                                                     | `configuredAt` e2e; `/health/ready` green     |
| R3  | BFF setup deletion breaks remote join or `ORCHESTRATOR_RUNS_INSTALL=0` | Medium / high       | Keep BFF until remote join has a new path and the install job is default everywhere; gate deletion on both                                                                                                              | Remote join e2e; install-job e2e              |
| R4  | CLI cannot reach the orchestrator in the unchanged Compose stack       | High / medium       | Resolve direct `127.0.0.1:3100` (native) or the container IP (Linux) first; use the setup proxy only as a fallback; `DEPLOYER_SETUP_CONTRACT_URL` overrides; `doctor` reports the source; target loopback publish later | Local e2e on a clean VM; `doctor`             |
| R5  | Compose files drift or the CLI rewrites them                           | Medium / high       | Read-only Compose contract test; no write API; runtime scale/stop only; normalized snapshot                                                                                                                             | `git diff` empty; mtime/hash test             |
| R6  | Registry install cannot pull setup/orchestrator/install image          | High / high         | Phase 5 preconditions §3.5; add manifest entries; explicit digest failures                                                                                                                                              | Registry e2e from a clean node                |
| R7  | Secrets cross the relay or logs                                        | Medium / critical   | Prompt/seal; no clear `configuration.update`; canary scan; relay cannot execute                                                                                                                                         | Sealing e2e (AC-7)                            |
| R8  | Version skew (UI/CLI/relay/deployment)                                 | Medium / high       | Three versions, `PROTOCOL_VERSION`, manifest pair, typed rejection; mixed-version matrix                                                                                                                                | Mixed-version e2e                             |
| R9  | Ingress swap strands the UI/CLI                                        | Medium / medium     | Reconnect to the same host; snapshot + `afterSequence`; final verification                                                                                                                                              | Reconnect e2e                                 |
| R10 | Operator confusion (two URLs, four mode words)                         | High / medium       | `status`/`doctor` print mode/source/transport; installer prints one primary URL and one escape; docs                                                                                                                    | UX review; `doctor` snapshot                  |
| R11 | Deleting `/setup/health` breaks old Compose healthchecks               | Medium / high       | Keep it as a narrow health projection until no shipped Compose references it; Phase 8 only                                                                                                                              | `rg '/setup/health' infra scripts` empty      |
| R12 | Report 05 vs 10 deletion timing causes a broken local shim             | Medium / high       | This report's Phase 7 boundary; keep the shim until the installer/presenter is replaced                                                                                                                                 | Local + hosted e2e with the old path disabled |

### 10.8 Acceptance tests per phase

Report 15 owns the full matrix (AC-1…AC-10, failure injection, observability).
The migration gate uses these:

| Phase | Test                                      | Assertion                                                                                                                                                        |
| ----- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `contract-ownership.test.ts`              | No `setupAppContract` in `bff-contracts`; both contracts import the same entity schemas; old UI compiles                                                         |
| 1     | `cli-runtime.test.ts`                     | Commander actions run through `EffectHost`; `version`/`mode`/`doctor` exit 0; no `make*` service                                                                 |
| 1     | `configured-predicate.spec.ts`            | Install-job run writes `setup_done` + `configuredAt` + `databaseUrl`; gate/session/wizard agree; `/health/ready` green                                           |
| 1     | `local-session-auth.spec.ts`              | The CLI token authorizes the setup surface on loopback; the browser claim does not authorize CLI calls; the CLI token does not authorize the browser claim paths |
| 2     | `scripts/e2e/cli-local.sh`                | Fresh local install via CLI + local UI + orchestrator; `status --json` mode/source/transport; no relay/registry call                                             |
| 2     | `scripts/e2e/prod-handover.sh --build`    | The old Compose wizard still completes; `/setup/health` 200; setup exits 0                                                                                       |
| 2     | `compose-contract.test.sh`                | No service/profile/port/healthcheck change; no CLI write to `infra/docker/compose/**`                                                                            |
| 3     | `setup-parity.test.ts`                    | `setupSessionContract.snapshot` ≡ `setupAppContract.getState/getNodeStatus` for `not_started`/`in_progress`/`done`/failed                                        |
| 3     | `configured-predicate.regression.spec.ts` | The Phase 1 predicate stays green across restart/retry; no consumer re-derives "configured"                                                                      |
| 3     | `two-presenter.spec.ts`                   | Two tabs / old+new; one apply; second gets `SETUP_RUN_IN_FLIGHT`; one `node_config` fingerprint                                                                  |
| 4     | `scripts/e2e/cli-hosted.sh`               | Hosted UI + relay + tunnel completes; no inbound; relay down fails closed; local override works                                                                  |
| 4     | `reconnect.spec.ts`                       | Browser refresh + CLI tunnel drop + ingress swap; one completion; `afterSequence` replay                                                                         |
| 4     | `sealing.spec.ts`                         | Canary secret never appears in relay/logs/SSE; pairing single-use; protocol mismatch rejected                                                                    |
| 5     | `scripts/e2e/cli-production.sh`           | Registry install from a clean node; digest pinned; no local build; `status` reports registry                                                                     |
| 5     | `registry-failure.spec.ts`                | Missing/mismatched digest → `IMAGE_SOURCE_UNAVAILABLE`; no local fallback; stack not started                                                                     |
| 5     | `cli-local-prod-images.sh`                | Local build of production Dockerfiles with `:local` tags; same UI/protocol; no registry                                                                          |
| 6     | `installer-default.sh`                    | Fresh install with no checkout; CLI installed; relay/registry defaults; old `--transport compose` escape works                                                   |
| 6     | `upgrade-from-previous.sh`                | Previous release → new release; data preserved; no wizard; tier healthy; rollback works                                                                          |
| 7     | `deletion-grep.sh`                        | No references to deleted symbols/routes; `bun check` green; Compose config still valid                                                                           |
| 7     | full AC matrix with the old path disabled | AC-1…AC-10 pass on the new path; old installer from the previous archive still works                                                                             |
| 8     | final matrix + docs link check            | No removed flags/env; no live link to a deleted doc; rollback archive available                                                                                  |

### 10.9 Go/no-go checklist

- [ ] **Gate A (architecture):** reports 01–15 read; conflicts resolved in the
      synthesis; no open question blocks Phase 1.
- [ ] **Gate B (local):** AC-2, AC-4, AC-8 pass; `cli-local` works on a clean
      Linux VM; the old Compose path still works; no Compose file diff.
- [ ] **Gate C (hosted):** AC-1 (staging), AC-3, AC-6, AC-7 pass; relay failure
      fails closed; no inbound connection; local override works.
- [ ] **Gate D (registry):** AC-1, AC-5, AC-9 pass; setup/orchestrator/install
      images resolve from the manifest; local build override works.
- [ ] **Gate E (deletion):** full AC matrix with the old path disabled; upgrade
      from the previous release; deletion grep; rollback rehearsal.
- [ ] The P0 `configuredAt`/single-predicate test passes on the install-job path.
- [ ] Remote join passes on the new path, or the BFF setup module is explicitly
      retained for it.
- [ ] `docker compose config -q` passes for prod, dev and services-dev; the
      normalized Compose snapshot is unchanged.
- [ ] No secret appears in logs, relay frames, SSE, `sessionStorage` or support
      bundles (canary scan).
- [ ] The previous release archive installs/upgrades against the new release
      (backward compatibility).
- [ ] `deployer status`/`doctor` report mode, image source, setup transport,
      orchestrator endpoint and protocol/UI versions.
- [ ] Operator sign-off on the mode defaults and the deletion date.

---

## 11. Dual-mode impact

### 11.1 Mode matrix

| Concern            | `production` (default)                                                       | `local`                                                                       |
| ------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Image/tool source  | online registry + signed release manifest, digest-pinned                     | locally built **production** Dockerfiles, `:local` tags                       |
| Setup transport    | hosted UI + hosted relay + CLI tunnel                                        | local UI + CLI session API; Compose setup container is the local host/proxy   |
| Compose stack      | shipped `docker-compose.prod.yml` (+ includes), unchanged                    | same files; `--build`; `compose-prod` or `compose-dev`                        |
| Relay              | required by default after Phase 4; fails closed                              | absent or optional local relay                                                |
| Registry           | required by default after Phase 5; fails closed                              | absent; local build                                                           |
| Browser ↔ CLI      | HTTPS + SSE via relay; CLI dials out                                         | loopback HTTP + SSE (or oRPC WSS) direct to the CLI bridge                    |
| Auth hand-off      | hosted UI hands off to the platform login                                    | local `/api/auth/*` proxy + auto sign-in                                      |
| Setup container    | not used by the new path; may still exist for the legacy escape              | valid Compose service; serves the static UI/runtime config                    |
| Hosted side absent | `RELAY_UNAVAILABLE` / `IMAGE_SOURCE_UNAVAILABLE`; no fallback                | works fully offline                                                           |
| `status` output    | `Mode production`, `Images registry`, `Setup relay`, `UI <version> (hosted)` | `Mode local`, `Images local-build`, `Setup cli-local`, `UI <version> (image)` |

Every lifecycle command (`status`, `start`, `stop`, `upgrade`, `doctor`) reports
`mode`, `imageSource`, `setupTransport` and the source of each artifact
(registry digest, local tag, or pinned tag); `--json` carries the same fields.

### 11.2 When each mode becomes real

| Phase | `production`                                                                                      | `local`                                                                        |
| ----- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 2     | Not usable for setup yet; `relay`/`registry` fail closed                                          | Functional: local-build + cli-local + local UI, no hosted calls                |
| 4     | Hosted UI + relay + tunnel functional on staging; images still `local-build`/pinned until Phase 5 | Unchanged; the local path remains the offline proof                            |
| 5     | Registry + manifest functional; production first-run passes                                       | Local build remains the explicit override                                      |
| 6     | Defaults: relay + registry for fresh installs; existing installs keep `compose`/pinned            | Default remains local-build + cli-local; the setup container is the local host |
| 7+    | Old setup path deleted only after D1–D10                                                          | Same deletion gate; the local host survives                                    |

### 11.3 Compose stacks keep working unchanged

The hard rule is that the CLI must not require edits to
`docker-compose.prod.yml`, `docker-compose.dev.yml`,
`docker-compose.services.dev.yml` or `common/**`, must not make a new service
mandatory, and must not rewrite them at runtime. The migration meets it by:

1. **Reading, not writing.** The CLI invokes `docker compose` with the existing
   `-f`, `--profile`, `--env-file` and `--project-name`; it never opens a Compose
   file for writing. A test asserts the file hash/mtime is unchanged after
   `deployer start`.
2. **No new mandatory service.** The relay profile is additive and optional; the
   setup service stays the only long-running service in prod. A local run
   without a relay uses the CLI bridge.
3. **No new mandatory host port.** The session API binds `127.0.0.1:3110` only.
   The orchestrator stays internal in Compose; the CLI reaches it through a
   native `127.0.0.1:3100` in dev, the container IP on Linux, or the setup proxy
   as a fallback during transition (report 12 §2.3 C6).
4. **Runtime scale/stop, not file edit.** Scaling the setup service to zero (or
   `docker compose stop setup-prod` / `setup-dev`) avoids two presenters without
   removing the service from the file, but only when the CLI has a direct
   orchestrator endpoint; when it depends on the setup proxy, the service stays
   up.
5. **Image selection through env.** The resolver passes `DEPLOYER_*_IMAGE`,
   `MANAGED_WEB_APP_IMAGE`, `NODE_AGENT_IMAGE`, `DEPLOYER_SETUP_IMAGE` and
   `DEPLOYER_INSTALL_IMAGE` to the Compose subprocess; it does not patch the
   Compose file. The production Dockerfiles are the same in both modes.
6. **The setup container remains valid.** Same service name, aliases, port
   `3016`, `/setup/health` and image recipe; only what it serves changes (static
   UI + local shim).

### 11.4 First milestone must keep the existing stacks working

Phase 2's exit gate includes:

- `scripts/install.sh --check` passes on a clean checkout.
- `docker compose -f infra/docker/compose/docker-compose.prod.yml --profile all config -q`
  passes.
- `docker compose -f infra/docker/compose/docker-compose.dev.yml --profile all config -q`
  passes.
- `scripts/e2e/prod-handover.sh --build` passes with
  `DEPLOYER_SETUP_TRANSPORT=compose` (the old wizard).
- The normalized Compose snapshot (services, profiles, images, ports, volumes,
  healthchecks, `depends_on`) is identical to the pre-migration fixture.
- No CLI-only service and no CLI-written file.

### 11.5 Gate proving both modes before deleting the old setup path

Gate E is not "the new UI looks good". It is a matrix:

| #   | Scenario                                 | Production                                                                                    | Local                              |
| --- | ---------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------- |
| D1  | Fresh install, no previous node          | registry + relay + hosted UI                                                                  | local-build + cli-local + local UI |
| D2  | Fresh install, no network to hosted side | must fail `RELAY_UNAVAILABLE`/`IMAGE_SOURCE_UNAVAILABLE`; no fallback                         | must complete offline              |
| D3  | Restart a configured node                | no wizard; tier healthy                                                                       | no wizard; tier healthy            |
| D4  | Upgrade from the previous release        | data preserved; old path still works during the window                                        | same                               |
| D5  | Mixed versions                           | new CLI + old orchestrator uses the legacy adapter; old UI + new orchestrator uses `/setup/*` | same                               |
| D6  | Remote join                              | one token, one node, no second admin                                                          | same                               |
| D7  | Reconnect/refresh/ingress swap           | one completion; no duplicate                                                                  | same                               |
| D8  | Secret canary                            | never in clear at relay/logs/SSE                                                              | same                               |
| D9  | Compose unchanged                        | `git diff` empty; config snapshot identical                                                   | same                               |
| D10 | Rollback                                 | previous archive works                                                                        | same                               |

Only when D1–D10 pass may Phase 7 delete the old path.

---

## 12. Stack alignment

### 12.1 Contracts and clients

- Every new wire surface is an **oRPC contract** under `packages/contracts/**`,
  built with `@deployer/orpc-utils` (`standard`, `route`, `eventIterator`,
  `observable`, `streamed`, `standardDomainErrorContracts`).
- Servers implement with `@deployer/nest-effect` `procedure(...).effect(...)` and
  `@Implement`; no new `.handler()` Promise surface. The existing legacy
  `wizard.controller.ts` `.handler()` calls are frozen and deleted with the
  contract; new code uses `.effect()`.
- Clients are typed: `createORPCClient` with `RPCLink`/`OpenAPILink`; inside
  Effect, `createEffectClient`; service-to-service, `ServiceClient` /
  `effectClientFor` / `BaseClient`. No new bare `fetch` for a platform operation.
- The CLI's current `apps/cli/src/api.ts:35-93` bare-fetch client is pre-target.
  Client-mode parity (report 04) replaces it with typed clients; no new command
  may add another hand-rolled HTTP helper in the meantime.
- The UI's `Channel` is a typed port over the contract, not a JSON frame codec.
  The legacy `packages/configurator-protocol/src/channel.ts` `AsyncIterable` +
  `send()` shape is not the production transport.

### 12.2 WebSocket and streaming

- The relay/CLI tunnel is **oRPC RPC over one persistent WebSocket**, reusing
  `RPCHandler` (`packages/mesh/server/src/mesh-websocket.ts`) and `RPCLink`
  (`packages/mesh/client/src/websocket-link.ts`). If a generic gateway is needed,
  extract `attachOrpcWebSocket` from `attachMeshWebSocket` and keep the mesh
  wrapper working; do not write a second gateway.
- Browser setup commands are unary oRPC HTTP; progress/logs are an oRPC
  **event iterator** (SSE over HTTP) or the oRPC WebSocket link where the session
  is genuinely bidirectional. Both are the same contract; there is no
  "two-way SSE" and no custom frame envelope.
- Reconnect/replay is the contract's job: `snapshot` first, then deltas with a
  monotonic `sequence`; the client resumes from the last sequence.
- The legacy `apps/setup` hand-written SSE parser
  (`apps/setup/src/lib/setup/sse.ts`, `use-setup-stream.ts`) is frozen for the
  legacy escape and deleted at Phase 7. New code never imports it.

### 12.3 CLI command execution

- Commander is the argument/UX layer only. Every action runs an Effect program
  through the existing `EffectHost`/`EffectRuntime` (or `runPromiseUnwrapped`
  when the command matches on the failure), with the same boundary, logging,
  domain-error mapping and interruption semantics as an oRPC endpoint.
- Services are `Context.Service` tags with `static readonly live`; no `make*`
  factories, no `Ports` record, no second DI container.
- `--json` output is rendered once after the Effect completes; progress/logs go
  to stderr or the event stream, not stdout.

### 12.4 Migration-specific alignment rules

| Phase | New wire surface                     | Transport                                                               |
| ----- | ------------------------------------ | ----------------------------------------------------------------------- |
| 1     | none (contracts only)                | —                                                                       |
| 2     | UI ↔ CLI session server              | oRPC HTTP unary + event iterator (SSE), or oRPC WS for the local bridge |
| 2     | CLI ↔ orchestrator                   | Existing `setupAppContract` over HTTP                                   |
| 3     | UI ↔ orchestrator session controller | Same oRPC contract; CLI adapter switches upstream                       |
| 4     | Browser ↔ relay; relay ↔ CLI         | oRPC HTTP + event iterator (SSE); oRPC WebSocket RPC                    |
| 5     | none (release manifest)              | —                                                                       |
| 6     | same as Phase 4                      | same                                                                    |
| 7–8   | none; legacy removed                 | —                                                                       |

1. **One contract per hop.** UI ↔ relay: `setupSessionContract`; relay ↔ CLI:
   the same contract over WS; CLI ↔ orchestrator: `setupAppContract` then
   `setupSessionContract`; CLI ↔ BFF: no new hop.
2. **One schema set.** `@deployer/contracts-entities` owns the setup payloads;
   the new contract and the legacy contract import them. No duplicate Zod.
3. **One error boundary.** `standardDomainErrorContracts` + `@deployer/effect-orpc`
   (`handle`, `catchDomainErrors`); the CLI maps the same codes to exit codes.
4. **No new transport for the migration.** The legacy `/setup/*` proxy is an
   HTTP pass-through, not a new protocol; the new path is oRPC. Do not add a
   third "transition" frame format.
5. **The old app is an island.** New code must not import
   `apps/setup/src/lib/server/*`, the legacy `orpc.ts` or the legacy SSE parser.
   Add an import-boundary check in Phase 3.

### 12.5 Banned patterns

- `socket.io`, raw `ws.on('message')` JSON switches, custom frame envelopes.
- A second setup state machine, migration runner or Docker/swarm owner.
- Duplicate `eventIterator`/setup payload schemas in `apps/setup` and `apps/cli`.
- A CLI-only service container or a second DI/runtime.
- A new public port for the orchestrator or session API.
- "Two-way SSE" as a named protocol.

---

## 13. Open questions

| #   | Question                                                                                                         | Recommendation                                                                                                                                                                                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Is the setup contract `@deployer/setup-contracts` (report 10) or a module in `@deployer/orchestrator-contracts`? | New package. Setup is a domain; the orchestrator's internal contract stays small; the UI/CLI/relay import only setup. The invariant is one package, no duplicate schemas.                                                                                                                   |
| 2   | Does the CLI reach the orchestrator through the setup proxy or a loopback publish in local Compose?              | Phase 2 resolves explicit URL → native `127.0.0.1:3100` → container IP (Linux) → setup proxy fallback. A loopback publish is a later target change; do not require a Compose edit in the first milestone.                                                                                   |
| 3   | Is the local session bridge HTTP+SSE or WebSocket?                                                               | Either is the same oRPC contract. Report 05 recommends a loopback WSS to avoid CORS/container-to-host; report 09 owns the final value. The migration must not add a third transport.                                                                                                        |
| 4   | Does `apps/setup` survive?                                                                                       | Yes, as the local host (static UI, `/api/auth/*`, boot gate, narrow `/setup/health`). The legacy Next wizard page and general `/setup/*` proxy are deleted at Phase 7.                                                                                                                      |
| 5   | When is `relay` the default?                                                                                     | End of Phase 4, fresh `DEPLOYER_ENV=production` installs only. Existing installs keep `compose` on upgrade.                                                                                                                                                                                 |
| 6   | When is `registry` the default?                                                                                  | End of Phase 5, fresh production installs only. Existing installs keep their pinned tags/`local-build`; an existing `.env` is the signal. Report 12's "production implies registry" default must not silently rewrite an upgrade.                                                           |
| 7   | What is the compatibility window for old CLI/UI?                                                                 | One minor release / 90 days after Phase 7; protocol major mismatch is rejected immediately.                                                                                                                                                                                                 |
| 8   | Do we keep `/setup/health`?                                                                                      | Yes, as a narrow health projection until no shipped Compose file references it. Do not delete it with the general `/setup/*` surface.                                                                                                                                                       |
| 9   | Do we keep the BFF setup module for remote join?                                                                 | Yes, until remote join has a non-BFF path and passes e2e. Do not delete it at Phase 4.                                                                                                                                                                                                      |
| 10  | Does the orchestrator image come from the registry?                                                              | Yes; add `DEPLOYER_SVC_ORCHESTRATOR_IMAGE` to the manifest and installer. The orchestrator remains the process that pulls.                                                                                                                                                                  |
| 11  | Can a new CLI drive an old orchestrator?                                                                         | Yes, through the legacy adapter for one minor; otherwise `ORCHESTRATOR_TOO_OLD`.                                                                                                                                                                                                            |
| 12  | Who owns the single `isConfigured` predicate?                                                                    | `SetupCompletionService`/node-state, used by the gate, session and wizard. The migration blocks on this before Phase 4; the fix lands in Phase 3.                                                                                                                                           |
| 13  | What is the rollback for Phase 7?                                                                                | The previous release archive. Rehearse it before deletion; code deletion is not flag-reversible.                                                                                                                                                                                            |
| 14  | Does the CLI read `node_config` directly?                                                                        | Only for `status`/`doctor`; the setup path always goes through the orchestrator. The orchestrator is the only writer.                                                                                                                                                                       |
| 15  | Does local mode support a browser on another machine?                                                            | Not in Phase 2. The loopback session API is same-machine only; a remote local browser uses the setup container as a proxy or an SSH tunnel. Do not expose `3110` publicly to make it work.                                                                                                  |
| 16  | Where does the CLI's local session credential live?                                                              | A `0600` file generated by the CLI (or the installer) and verified by the orchestrator, scoped to the setup surface and accepted only on loopback/the platform network. Not the browser claim, not `AUTH_SECRET`, not a new long-lived platform credential. Report 13 owns the final shape. |

---

## 14. References

### Docs inspected

- [`00-shared-brief.md`](./00-shared-brief.md) — mission, deployment modes, stack reuse, report format.
- [`00-stack-alignment.md`](./00-stack-alignment.md) — binding oRPC/Nest/Effect/WebSocket rules.
- [`00-index.md`](./00-index.md) — Gates A–E and report assignments.
- [`05-hosted-setup-ui.md`](./05-hosted-setup-ui.md) — Vite artifact, local host, runtime config.
- [`10-setup-decision-engine.md`](./10-setup-decision-engine.md) — engine contract, P0 defects, deletion plan.
- [`12-local-dev-env.md`](./12-local-dev-env.md) — `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE`, precedence, Compose reachability.
- [`15-observability-testing.md`](./15-observability-testing.md) — AC matrix, failure injection, dual-mode tests.
- `docs/architecture/02-cli-onboarding.md` — first-run flow; §2.7 deletion table (superseded here).
- `docs/architecture/03-configurator-protocol.md` — revisions, snapshots, reconnect.
- `docs/architecture/09-implementation-plan.md` — Phase 2 deletion plan (superseded here).
- `docs/architecture/12-architecture-review.md` — F1/F4, O2/O4, protocol/port conflicts.
- `docs/architecture/14-orchestrator.md` — boot authority, gate, phases, compose/swarm modes.
- `docs/architecture/15-configurator.md` — hosted UI/orchestrator split, versions, secrets.
- `docs/runbooks/install.md`, `docs/runbooks/upgrade.md` — installer/upgrade ceiling.
- `docs/setup-v2-proposal.md` — read; phases A–D and the one-shot install job.
- `docs/setup-app-refactor-plan.md`, `docs/setup-lifecycle-complete.md`, `docs/setup-unification-plan.md`, `docs/startup-flow-explained.md` — existence/status confirmed; listed for deletion, not read in full.

### Code inspected

- `apps/setup/**` — `AGENTS.md`, `README.md`, `src/app/page.tsx`, `src/app/setup/[[...path]]/route.ts`, `src/app/api/auth/[...path]/route.ts`, `src/proxy.ts`, `src/instrumentation.ts`, `src/lib/env.ts`, `src/lib/server/{boot,forward,claim,claim-runtime,origin}.ts`, `src/lib/setup/{orpc,machine,validation,surface,tasks,draft,sse,use-setup-stream,verification}.ts`, `next.config.ts`, `package.json`.
- `apps/cli/src/{main,commands,api,credentials,device-flow}.ts`, `apps/cli/package.json`.
- `apps/api/tier/orchestrator/src/{main,app.module}.ts`; `modules/setup-{wizard,cluster,install,progress,handover,ingress,health,session}/**`; `modules/orchestrator/setup-completion.service.ts`; `modules/provisioning/**`.
- `apps/api/tier/bff/src/modules/setup/**`; `apps/api/tier/bff/src/bff.module.ts`; `apps/api/tier/bff/src/orpc/http-surface.spec.ts`.
- `apps/api/shared/src/core/modules/setup/**`; `apps/api/shared/src/core/orpc/app-contract.ts`; `apps/api/shared/src/e2e-harness/shared-api-runtime.ts`.
- `packages/contracts/bff/modules/setup/{index,app.contract,preflight.schema}.ts`; `packages/contracts/bff/index.ts`; `packages/contracts/entities/src/entities/setup/**`; `packages/contracts/orchestrator/modules/orchestrator/index.ts`.
- `packages/configurator-protocol/src/{version,channel,commands,events}.ts`.
- `packages/mesh/server/src/mesh-websocket.ts`; `packages/mesh/client/src/websocket-link.ts`; `packages/service-client/src/**`; `packages/transport/orpc/src/**`.
- `packages/config/env/src/index.ts:196-208` (setup/orchestrator env); `pinned-image.ts` was cited via report 12, not read directly.
- `infra/docker/compose/docker-compose.prod.yml`, `docker-compose.dev.yml`, `docker-compose.services.dev.yml`, `common/setup/docker-compose.config.{dev,prod}.yml`.
- `scripts/install.sh`, `scripts/upgrade.sh`, `scripts/bootstrap.sh`, `scripts/e2e/prod-handover.sh`, `scripts/__tests__/{compose-start-order,phase1-scripts}.test.sh`.
- Tests: `apps/api/tier/orchestrator/src/modules/setup-wizard/*.spec.ts`, `setup-session/*.spec.ts`, `setup-health/*.spec.ts`, `setup-handover/*.spec.ts`, `setup-install/*.spec.ts`; `apps/setup/src/lib/**/*.spec.ts`; `apps/api/tier/bff/src/modules/setup/**/*.spec.ts`.
