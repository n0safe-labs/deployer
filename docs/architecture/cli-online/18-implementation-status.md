# 18 — Implementation Status

Date: 2026-12-05
Architecture: [`16-master-architecture.md`](./16-master-architecture.md)
Plan: [`17-implementation-plan.md`](./17-implementation-plan.md)

This is the current state of the implementation. It separates what is wired end
to end from the remaining operational work.

---

## Implemented and validated

### Contracts and schema

- `@deployer/setup-contracts` — inner `setupSessionContract`, outer
  `setupRelayContract`, `setupTunnelContract`, `configuratorControlContract`,
  `SealedEnvelope`, sealed-secret schemas. Paths are relative to their OpenAPI
  prefixes (`/setup/session/*`, `/setup/relay/*`, `/setup/control/*`).
- `@deployer/setup-e2e` — the shared browser/CLI codec: X25519, HKDF-SHA256,
  AES-256-GCM, AAD binding, claim/key-MAC/fingerprint inputs, inner
  request/response/event schemas.
- `packages/nest/schema` — `setup_run`, `setup_run_step`,
  `setup_run_operation` and `upgrade_run`, with migrations `0016`/`0017`.
- `packages/config/env` — delivery mode, artifact source, release
  URL/channel/public key, endpoints, bridge/orchestrator variables, control
  token.
- `@deployer/orchestrator-contracts` — lifecycle (`quiesce`, `resume`),
  `upgradePlan/Begin/Apply/Status/Rollback`, `restartPlatformService`, and the
  streaming `platformLogs` procedure.
- `@deployer/bff-contracts` — the client surface, including the streamed
  `fleet.activityStream` iterator.

### Orchestrator

- `SetupEngineModule` with `setupSessionContract`, `SetupRunService`,
  snapshot/events services and the SQLite run repository.
- P0 fixes: `configuredAt` on completion, full choices persisted at gate,
  `setup_in_progress`, gate latch, phase-aware retry hooks.
- `UpgradeCoordinator` — persists the plan/operation in `upgrade_run`, stamps
  `node_config` (`upgrade_in_progress`/`upgrade_failed`/`setup_done` and
  `upgradedAtVersion`), verifies the replaced orchestrator's version and planned
  images, converges the Swarm tier through the provisioner, health-gates every
  tier service, rolls the node agent, and restores the previous tier on
  rollback. The CLI owns the Compose image replacement; the coordinator owns
  the durable state and verification.
- `PlatformServicesService` — node/cluster reads, real `restartPlatformService`
  (containers or Swarm force-update), and streamed `platformLogs`. Swarm tasks
  are mapped to their node agents by the `deployer.swarm-node-id` roster label;
  the orchestrator opens one bounded log stream per task over the mesh, merges
  them (tagging `node` when more than one is involved), emits one final `ended`
  with a combined failure reason, and falls back to its local engine when no
  agent answers. A dead node never blocks the others.
- macOS/Linux address discovery for Swarm (`networkInterfaces` fallback), and a
  repaired fresh-database migration (the `0001` singleton `CHECK` referenced the
  pre-rename table name).
- `bun check` ✅ 297 files; lint ✅; **452/452 tests** ✅.

### CLI

- NestJS + `nest-commander` + Effect DI, `EffectCommandRunner`,
  `createModuleContext`, `assertRequirementsMet`, boundary configured once,
  `assertEveryProviderResolves` DI smoke.
- Lifecycle: `status`, `version`, `doctor`, `start`, `stop`, `upgrade --check`,
  `configure`, `join`. `start` opens the configurator on a fresh node; in
  production it serves the hosted reverse tunnel until setup finishes.
- Client: `login`, `logout`, `whoami`, `projects`, `services`, `deployments`
  (`list/logs/create/rollback`, follow and NDJSON), `config`
  (`get/set/export/diff`), `events` (paged and `-f` stream), `containers exec`,
  `env`, `logs <platform-service>`, `restart <platform-service>`, `health`,
  `nodes`, `users`, `mesh` guests/admission/connect, and deprecated aliases.
- Hosted tunnel under `apps/cli/src/tunnel`: relay session creation with a
  CLI-generated claim, X25519/HKDF/AES-GCM envelopes, `setupTunnelContract`
  served by an `RPCHandler` over the dialed WebSocket, reconnect with backoff,
  fragment and short-code pairing proofs, globally monotonic outer sequences,
  request/response correlation and the sealed event stream.
- Both pairing paths complete the session: the fragment `pairing.hello` and the
  short-code `pairing.code`. The code path verifies the normalized CLI code,
  recomputes the HMAC proof (code-keyed for a code-only browser, claim-keyed
  for a client that also has the fragment), derives the E2E key from the
  browser's public key, stores the key/nonce and publishes the same sealed
  `{ type: 'paired', sessionId }`. Replays, wrong codes, consumed claims and
  expired sessions are refused without returning the claim.
- Local setup bridge on `DEPLOYER_SESSION_BIND` (default `127.0.0.1:3010`) with
  CORS and SSE passthrough; `configure` uses the bridge locally and the relay
  tunnel in hosted mode.
- `upgrade` resolves the signed release or local build with
  `@deployer/release`, takes a verified backup, records the plan, pulls/builds
  images, replaces the orchestrator, asks it to converge and health-gate the
  tier, and restores the previous images on failure. The resolved release is
  persisted in `<state-dir>/release.json` and reused by `start`.
- `status` reports `upgradedAtVersion`; `join` validates through the engine
  before applying and surfaces the terminal result.
- `bun check` ✅; lint ✅; **29/29 tests** ✅; help/JSON smoke ✅.

### Relay

- Standalone `apps/relay` with `createModuleContext`, `assertRequirementsMet`,
  boundary, EffectHost/EffectRuntime, DI smoke.
- `setupRelayContract` HTTP + SSE with `afterSequence` replay,
  `configuratorControlContract` create/revoke, and `setupTunnelContract` over
  WSS (CLI is `RPCHandler`, relay is `RPCLink`).
- In-memory and Redis session store/fanout; the Redis fanout appends a bounded
  ring and publishes, replays after a sequence, dedupes, and releases its
  subscriber on stream end.
- Hashed tunnel/cookie credentials, `__Host-` browser cookie, TTL/reaper,
  advisory lifecycle, port `3021`.
- `infra/docker/builder/relay/Dockerfile.relay` packages it as a standalone
  release artifact; the release manifest records it separately (no service in
  `docker-compose.prod.yml`).
- `bun check` ✅ 32 files; lint ✅; **8/8 tests** ✅; live session/tunnel/SSE
  smoke ✅; Redis fanout and real tunnel covered by the hosted E2E.

### Setup UI

- `apps/setup/ui` Vite/React static artifact with local oRPC HTTP and hosted
  E2E transports.
- Hosted channel: fragment pairing, relay describe/hello, key-MAC/fingerprint
  verification, sealed unary request/response correlation on a single shared
  event subscription, sealed engine events, and the full inner procedure map
  (`snapshot`, `draft`, `update`, `validate`, `apply`, `cancel`, `retry`,
  `preflight`, `probeDatabase`, `destination`, `health`, `mesh.*`).
- Pairing-code fallback: when the page has no `#s/#pair` fragment and no
  resume record, the UI reads the session id from `/s/<id>` (or asks for it),
  calls `session.describe`, submits the short code to `pairing.code` with the
  browser key/nonce and HMAC proof, then continues on the normal sealed
  channel. No plaintext path and no claim in the browser.
- Reload resume: IndexedDB records are keyed by `sessionId` (the relay origin
  stays in the record), and a per-tab `sessionStorage` pointer names the active
  session. Fragment and code pairing write their own record without deleting
  other sessions; a reload resumes the pointer or the most recent unexpired
  record; terminal states and `unpair()` clear only that session's record. Each
  record holds the non-extractable AES key, browser nonce, last outer sequence
  and expiry; the claim and pairing code are never persisted.
- `apps/setup` remains the local Next host/shim; `build:ui` copies the artifact
  into `public/setup-ui`. The production setup image builds it through the
  setup dependency graph and copies `ui/dist` to `public/setup-ui`.
- `bun check` ✅ 116 files; lint ✅; `bun run build` ✅.
- Real-browser E2E (`packages/e2e-hosted`): fragment pairing, reload resume and
  short-code fallback all reach the wizard through the real relay + CLI tunnel,
  and a third test boots the real orchestrator setup engine natively and drives
  the same browser path through it; **3/3 tests** ✅. CI job
  `hosted-setup-e2e`.

### Release and installers

- `packages/release` — signed manifest, digest rules, Ed25519 verification,
  registry/local-build resolver, channel index, Compose mapping.
- `scripts/release-manifest.ts` builds or consumes digests, signs with Ed25519,
  and writes `release-manifest.json`, `.sig`, `release-manifest.sha256`,
  `release-artifacts.json` and `setup-ui-artifact.json`. The relay is recorded
  separately; the signed platform map contains orchestrator and setup.
- `scripts/install.sh` pulls/retags the orchestrator and setup images and keeps
  `docker compose up -d --no-build` working. `scripts/upgrade.sh` replaces the
  Compose-owned pair under the verified-backup gate, then rolls the tier, with
  rollback on failure.
- `@deployer/release` **47/47 tests** ✅; shell release-resolution suite
  **44/44** ✅; phase-1 scripts **33/33**, compose order **4/4**, firewall
  **22/22** ✅.
- `deployer upgrade` is manifest-aware; the shell installers resolve and verify
  the same manifest when `DEPLOYER_RELEASE_MANIFEST_URL` is set, else keep the
  `.env` fallback. `scripts/publish-release.ts` publishes the five release
  files and setup-UI assets to S3/CDN.

### BFF / auth / dashboard

- BFF: projects/services, deployments/releases, config, environment variables,
  platform health, auth session, system info, fleet/nodes, mesh, containers,
  volume backups, status page, release diagnosis, activity streams.
- Better Auth `bearer()` registered for device-flow bearer tokens and API keys;
  dashboard `/device` approves the CLI login. Auth **538/538 tests** and the
  dashboard **1160/1160 tests** pass.
- BFF `bun check` ✅ 493 files; lint ✅; **347/347 tests** ✅.
- Auth ✅ 116 files, **538/538 tests**, lint; dashboard ✅ 861 files,
  **1160/1160 tests**, lint.

### Compose

- `docker compose config -q` passes for prod, dev, services-dev and the optional
  relay file.
- Tracked Compose files were not rewritten; the relay file is optional and
  profile-gated.

---

## Remaining operational work

These are the known gaps. None is a silent fallback.

1. **Release publication is manual outside CI.** The disabled workflow builds
   and uploads the setup-UI artifact, but CDN/object-storage publication and the
   public manifest URL are operator configuration. `--build` mode was not run
   end to end (it needs registry credentials and buildx).
2. **Clean-VM end-to-end.** The P0 fixes and the hosted path are unit- and
   smoke-tested; a fresh-VM hosted first run, a real upgrade, and a rollback have
   not been executed in this change.
3. **Pairing-code fallback needs the session id.** The short code completes
   pairing on its own only when the link path still carries `/s/<id>`; without
   it the operator must supply the session id next to the code, because
   `session.describe` is keyed by `sessionId`. The code is single-use,
   expiry-bound and rate-limited by the relay's handshake-attempt counter; the
   CLI has no separate brute-force counter.
4. **Browser resume is per profile, with a per-tab pointer.** Records are keyed
   by `sessionId`, so two tabs no longer overwrite each other; a new tab with no
   `sessionStorage` pointer falls back to the most recent unexpired record for
   the relay origin. Resuming still rotates the relay routing cookie, so two
   tabs cannot both hold the same live subscription; events persist their outer
   sequence with a short debounce.
5. **Remote log mapping needs one gossip interval.** A node's Swarm id reaches
   the local roster through gossip; tasks on a node that has not published it
   yet report `no agent published Swarm node …` until the next interval. The
   local node is immediate.
6. **A Compose-owned dev stack refuses `deployer upgrade`** (exit 1) by design:
   it is not Compose’s release stack. `compose-prod` runs Swarm internally and
   is supported; the operator updates a dev stack with its own Compose command.
7. **Relay fanout is at-most-once for live delivery.** Redis PUBLISH is
   best-effort; the bounded list is the replay path. Cross-replica `close`
   broadcasts are not implemented.

---

## Pre-existing repository guard failures

Two repository-wide guards fail in this checkout **and at `HEAD`**, so they are
not regressions from this change:

- `check:service-surface-parity` expects
  `apps/web/src/lib/orpc/service-surface.ts`; this product snapshot has no
  `apps/web` tree.
- `check:contract-implementations` starts from a duplicate-constant report at
  `HEAD`. The BFF contract names were scoped in this change to remove the
  duplicates, but the guard’s derived parser still disagrees with several
  pre-existing controller aliases (project group settings, service deploy
  hooks) and reports false negatives for contracts that are declared (setup
  `cancel`, orchestrator `upgradePlan`). No runtime surface is affected.

`bun check` at the repo root still includes the node-agent real-socket/mesh
suite, whose 30 environmental socket failures pre-date this change; the
feature-specific node-agent log tests pass.

---

## Validation summary

| Check                             | Result                                 |
| --------------------------------- | -------------------------------------- |
| `packages/contracts/setup`        | ✅                                     |
| `packages/contracts/orchestrator` | ✅                                     |
| `packages/contracts/bff`          | ✅                                     |
| `packages/nest/schema`            | ✅ 82 files                            |
| `packages/config/env`             | ✅                                     |
| `packages/release`                | ✅ 47/47 tests                         |
| `packages/setup/e2e`              | ✅ 5/5 tests                           |
| `scripts/release-manifest.ts`     | ✅ type-check; signed-manifest smoke   |
| `apps/api/tier/orchestrator`      | ✅ 297 files; 452/452 tests; lint      |
| `apps/api/tier/bff`               | ✅ 493 files; 347/347 tests; lint      |
| `apps/cli`                        | ✅ 154 files; 29/29 tests; lint; build |
| `apps/relay`                      | ✅ 32 files; 8/8 tests; lint           |
| `apps/setup`                      | ✅ 133 files; lint                     |
| `apps/setup/ui`                   | ✅ 116 files; lint; build              |
| `packages/e2e-hosted`             | ✅ 3/3 real-browser + real-engine E2E  |
| `apps/api/tier/fleet`             | ✅ 653/653 tests; lint                 |
| `apps/api/tier/runtime`           | ✅ 1466/1466 tests; lint               |
| `packages/utils/provider-schema`  | ✅ 7/7 tests; lint                     |
| `packages/nest/effect`            | ✅ type-check; lint                    |
| `packages/auth`                   | ✅ 116 files; 538/538 tests; lint      |
| `apps/dashboard`                  | ✅ 861 files; 1160/1160 tests; lint    |
| DI graph / DI imports             | ✅ PASS                                |
| Compose config                    | ✅ prod/dev/services/relay             |
| `bun install --frozen-lockfile`   | ✅                                     |
| `check:quality-ratchet`           | ✅ no new failures (2 known-red)       |
| `check:module-claims`             | ✅                                     |
| `check:self-contained`            | ✅                                     |
| `check:contract-errors`           | ✅ 940/940 procedures                  |
| `check:effect-runtime`            | ✅ documented exemptions only          |
