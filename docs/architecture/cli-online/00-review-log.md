# Review Log — CLI + Online Setup

This file tracks report arrival, quality, and cross-report conflicts. It is not a
report; the synthesis will consume it.

> (Historical: superseded by in-process orchestrator provisioning; no one-shot install container.)

## Final documents

- [`16-master-architecture.md`](./16-master-architecture.md) — proposed design.
- [`17-implementation-plan.md`](./17-implementation-plan.md) — phased build.
- [`00-stack-alignment.md`](./00-stack-alignment.md) — binding stack rules.
- [`18-implementation-status.md`](./18-implementation-status.md) — current implementation state and gaps.

## Status

| #   | Report                   | Status                      | Notes                                                                                                                 |
| --- | ------------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 01  | command surface          | **landed**                  | Very detailed (1,838 lines); grammar, compatibility, contract gaps, exit codes                                        |
| 02  | CLI Nest/Effect runtime  | **landed — needs revision** | Original said “Commander outside Nest”; user requires the nest-commander command-class/module pattern. Being revised. |
| 03  | local lifecycle          | **landed**                  | Strong; orchestrator remains sole Docker/Swarm + node_config writer; CLI owns Compose lifecycle                       |
| 04  | client mode/auth         | **landed**                  | Strong; device grant kept, origin-scoped credentials, missing bearer/`/device` page found                             |
| 05  | hosted setup UI          | **landed + aligned**        | Strong; Vite/React artifact, local shim, oRPC channel; aligned to 13/09/10                                            |
| 06  | configurator protocol    | **landed**                  | Canonical two-layer E2E oRPC protocol; four routers; snapshot-first replay                                            |
| 07  | relay service            | **landed**                  | Strong; standalone `apps/relay`, outer sealed envelope, Redis store, oRPC over WS/SSE                                 |
| 08  | CLI tunnel client        | **landed + aligned**        | Reverse-RPC corrected: CLI serves `setupTunnelContract`; relay is `RPCLink` client                                    |
| 09  | orchestrator session API | **landed + aligned**        | Strong detail; aligned to final package/route/port                                                                    |
| 10  | setup decision engine    | **landed + aligned**        | Strong; P0 defects; canonical state machine; aligned to final package/route                                           |
| 11  | versioning/registry      | **landed**                  | Strong; signed digest-pinned manifest, one resolver, real upgrade states; registry-name collision                     |
| 12  | local dev env            | **landed + aligned**        | Strong; `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE`, four orchestrator transports, bridge `3010`, control token            |
| 13  | security/secrets         | **landed**                  | Strong, strict threat model; conflicts with 05 pairing, 10 sealing, 08 typed relay, bridge port                       |
| 14  | migration/rollout        | **landed**                  | Strong 8-phase plan; P0 completion fix first, registry blockers, separate CLI session credential                      |
| 15  | observability/testing    | **landed**                  | Strong; adopts oRPC adapters and dual-mode tests                                                                      |

## Report 15 — accepted points

- Three planes: product events (browser), operational telemetry (logs/metrics/
  traces), audit. Never mix.
- Correlation tuple: `trace_id`, `support_code`, `session_id`,
  `cli_instance_id`, `browser_session_id`, `command_id`, `operation_id`,
  `revision`, `event_id`/`sequence`, `request_id`, `node_id`, three versions,
  `deployment_id`.
- Keep three lifecycle vocabularies separate: `relay_state`, `setup_phase`,
  `ui_phase`. Never one `state` label.
- Fixed-cardinality `deployer_*` metrics; no ids/URLs/error text as labels.
- W3C tracing browser → relay → CLI → orchestrator; 100% setup sessions,
  10% routine commands, errors always.
- Host-only test tier first; Docker/Compose E2E nightly/on-demand; hosted
  staging gated.
- Dual mode proven as two products, one code path; Compose stacks unchanged.
- Failure matrix is executable, not prose.

## Report 11 — accepted points

- **Three product versions stay separate:** deployment/build, setup-UI artifact,
  configurator protocol. CLI/orchestrator/tier-image/schema identities are
  artifact/gate fields, not replacements.
- **One signed release manifest is the authority:** immutable
  `release-manifest.json` with every platform image by digest, setup-UI artifact
  by hash, protocol range, minimum CLI, schema compatibility, previous version,
  and a detached/embedded Ed25519 signature. Tags are discovery only; digests
  are what run.
- **One resolver, two sources:** `ReleaseResolver` chooses `registry`
  (production default) or `local-build`; never silent fallback. Keep existing
  `DEPLOYER_*_IMAGE` names.
- **Production fails before mutation** when the manifest/signature/digest/
  credential/image is missing; named error + remediation.
- **Build-stamp the CLI and every image** with
  `DEPLOYER_BUILD_VERSION`/`DEPLOYER_BUILD_SHA`/`_CHANNEL`; delete hard-coded
  `.version('0.1.0')`; expose `version.get` oRPC.
- **`node_config` becomes truthful:** one writer (orchestrator), `currentVersion`
  stamp, real `upgrade_pending|upgrade_in_progress|upgrade_failed`,
  `upgradedAtVersion` actually set.
- **`VersionCompatibilityService`** over structured `VersionInfo` for join, mesh
  consensus and sequential upgrade; documented N-1 window and schema gates.
- **Setup UI is a versioned static artifact** with `manifest.json`
  (version/hash/protocol) and immutable URL.
- **Schema tables** (`schema_version`, `cluster_migration_state`) get a writer and
  are read by join/upgrade.
- **Registry auth** uses Docker credential store/`X-Registry-Auth`, not a token
  env; tier provisioner must pass auth to `reconcile`.
- **Current release gaps:** setup/orchestrator missing from `IMAGE_VARS`;
  `upgrade.sh` is tier-only; disabled workflow is stale; no `/version`; no image
  labels; platform images not covered by the pin gate.

## Report 11 — conflicts to reconcile

- **`DEPLOYER_REGISTRY` already means “where user-built app images are pushed”**
  (`runtime/.../registry-config.ts`). Do not reuse it for platform release
  images; use a distinct name (`DEPLOYER_RELEASE_REGISTRY` or
  `DEPLOYER_PLATFORM_REGISTRY`).
- **Version source:** report 11 keeps `apps/api/tier/bff/package.json` as the
  declared product version for now and build-stamps `DEPLOYER_VERSION`; the
  current `DEPLOYER_VERSION` reads `apps/api/shared/package.json`. Pick one
  release source and make all images/CLI agree.
- **Protocol version** is `1` in code, 4/5 in docs; manifest protocol range is
  the gate. Do not hardcode doc examples.
- **Setup/orchestrator images** need `DEPLOYER_SETUP_IMAGE` and
  `DEPLOYER_SVC_ORCHESTRATOR_IMAGE` in `IMAGE_VARS`/release workflow; setup may
  need retagging to the Compose-generated name until `image:` is added.
- **`upgrade.sh`** must delegate to CLI `upgrade` or be deleted; it cannot remain
  the release upgrade path.

## Report 12 — accepted points

- `DEPLOYER_ENV=production|local` is the new delivery-environment axis; keep
  `ORCHESTRATOR_MODE`/`DEPLOYER_MODE` (`swarm|compose`), `SETUP_MODE`
  (`dev|prod`), and `NODE_ENV` separate. Never overload them.
- `DEPLOYER_IMAGE_SOURCE=registry|local-build` defaults from `DEPLOYER_ENV`.
  Production fails closed; never silently falls back to local.
- `DEPLOYER_LOCAL_STACK=compose-prod|compose-dev|native` selects the local
  topology; ignored online.
- Precedence: flag > process env > saved profile > derived default/manifest.
  `.env` is not a fifth source; production does not read it.
- Compose files stay unedited; the CLI resolves images and passes
  `DEPLOYER_*_IMAGE` or pulls/retags. Setup image is pulled/retagged for now.
- Three URLs are distinct: browser setup URL, CLI setup-contract URL, session
  URL. Do not conflate them.
- Current Compose does not publish orchestrator `:3100`; local CLI must use the
  setup proxy + Docker for lifecycle until an online install publishes loopback
  `3100`. `doctor` must report which path is active.
- `deployer doctor` proves the contract: mode, value source, endpoint
  reachability, image presence/digest, protocol/UI compatibility, no secrets.
- All cross-process URLs are oRPC origins; no custom endpoints.

## Report 12 — collisions to resolve

- **C1:** `DEPLOYER_MODE` already means `swarm|compose`. Use `DEPLOYER_ENV` for
  `production|local`; do not alias.
- **C2:** `DEPLOYER_API_URL` means the ingress backend server-side and “the API
  I call” in the CLI. Keep CLI meaning; rename server-side to
  `DEPLOYER_INGRESS_API_URL` with one-release fallback.
- **C3:** `DEPLOYER_WEB_IMAGE` (scripts) vs `MANAGED_WEB_APP_IMAGE` (Compose).
  Migrate scripts; one-release alias.
- **C4:** two claim sources: setup `SETUP_CLAIM_TOKEN` vs orchestrator
  HMAC-derived from `AUTH_SECRET`. One owner; report 13 decides.
- **C5:** brief says orchestrator writes `node_config`; doc 02 says CLI is sole
  writer. Brief wins: CLI calls orchestrator; read-only for `status/doctor`.
- **C6:** orchestrator `:3100` not published; host CLI cannot dial it in current
  Compose. Use setup proxy + Docker locally; publish loopback `3100` online.
- **C7:** docs port table stale (BFF 3005 vs actual 3007, etc.). Report 14 must
  update/delete.
- **C8:** `PROTOCOL_VERSION` 1 vs docs 4/5. Derive, never hardcode.
- **C9:** release workflow has no orchestrator image and no setup image variable.
  Report 11 owns adding them.
- **C10:** `:dev`/`:latest` refused by `productionImageProblems`; local prod
  builds use `:local`.
- **C11:** `SETUP_MODE` is a fourth mode word; derive internally, never
  operator-facing.
- **C12:** `.env.example` `API_PORT=3001` vs dev Compose BFF `3007`; use actual
  Compose values.

## Report 01 — accepted points

- Grammar: `deployer <resource> <verb>` for platform work; seven node-lifecycle
  commands stay bare (`status`, `start`, `stop`, `join`, `upgrade`, `doctor`,
  `version`); `logs`/`restart` take a **platform service**, never an app service.
- Two axes: delivery environment (`production|local`) vs platform ownership
  (`swarm|compose|native`). `status` prints both, plus image source, setup
  transport, versions and artifacts.
- `status` becomes node status; old project-list behavior moves to
  `projects list`.
- `logs <deploymentId>` is deleted; deployment logs are `deployments logs <id>`.
- `configure` is **local** (fresh node has no BFF); `config *` is client.
- Compatibility: `deploy`, `rollback`, `exec` are one-release deprecated aliases;
  `env`/`mesh` keep namespaces; `mesh admissions` → `mesh guests`.
- Exit codes 0/1/2/3/4/5/6; Commander parses only; every action is an Effect
  program through `EffectHost`; no `process.exit` in commands.
- Local commands must work with the platform down; `status` uses
  `NodeConfigRepository`, `DockerEngine`, `deriveNodeState`; `doctor` uses
  `runSetupPreflight`.
- No private CLI API: missing BFF procedures must be added to the BFF contract.
- Build order: runtime/output/credentials/typed client → `status`/`version`/
  `doctor`/auth → read-only client commands → mutations → lifecycle → configurator.

## Report 01 — contract gaps to add

- BFF `projects.list` / `projects.get` exist as schemas/services but are not
  mounted.
- BFF `services.list` read exists but is not mounted.
- Public platform health roll-up exists only in `archive/`; restore as
  `platform.health` + `GET /health/platform`.
- No `config.get/set/export/diff` contract.
- No public `mesh.describe`.
- `releases.list` lacks `projectId` and `statuses[]`.
- `fleet.issueGuest` lacks `scope`.
- No `orchestrator.stop`, `upgrade`, `platformLogs`,
  `restartPlatformService`.
- BFF route defaults: do not hardcode 3001/3005; use `DEPLOYER_API_URL`, saved
  credential, then local `127.0.0.1:3007`.

## Report 01 — conflicts to reconcile

- **Exit code 7:** report 12 proposes `7` for unresolved registry/manifest/relay;
  report 01 keeps 0–6. Recommend mapping unresolved artifacts to `5` or
  explicitly approving `7` and updating docs/scripts.
- **`mode` vs `env`:** report 01 says JSON key `mode`; report 12's doctor schema
  uses `env`. Use `mode` canonically; `env` is the variable name.
- **`stop --purge` vs `reset --purge`:** report 01 keeps `stop --purge`; report
  10 introduces `reset --purge`. Keep `stop --purge` in v1; `reset` only as a
  later canonical destructive verb.
- **`deployer setup link`:** report 05 mentions it; report 01 bans a `setup`
  namespace. Use `start --print-link` / `configure --print-link`.
- **`node_config` on purge:** report 01 says the CLI deletes local DB/config as
  “sole writer”. The brief says the orchestrator is the only writer. The CLI may
  delete the local file on `--purge` only as an explicit destructive operation;
  normal setup writes stay in the orchestrator.
- **`logs` semantics:** old `logs <deploymentId>` must error and point to
  `deployments logs`, not silently overload.

## Report 05 — accepted points

- Hosted UI is a **Vite/React static artifact**, not a Next server or Next static
  export. Next stays only as the local host/shim.
- One immutable artifact, two hosts: CDN in `production`, baked into the local
  setup image in `local`.
- Runtime config document (`setup-runtime.json`) selects hosted relay vs local
  bridge; no env in the artifact, no secret.
- UI transport is a typed oRPC `setupSessionContract`; commands unary, events
  `eventIterator`; no custom frames or hand-written SSE.
- Hosted claim is session pairing, not `SETUP_CLAIM_TOKEN`; pairing secret in URL
  fragment, stripped before requests.
- `/api/auth/*` proxy stays local-only; hosted completion hands off to platform
  sign-in.
- Existing Compose setup service, image tag, build context, healthcheck and
  Dockerfile keep working. `apps/setup` becomes local host/legacy proxy, not
  deleted.
- `packages/ui/src/components/setup/**` is a stale second wizard; delete after
  confirming no consumer.

## Report 05 — conflicts to reconcile

- **Relay model:** docs 03/15 describe an opaque frame router; the stack rule
  requires typed oRPC peers. Adopt typed oRPC, update docs.
- **Port 3100 collision:** report 05 recommends `3110` for the CLI session bridge;
  report 09 puts the session API on the existing orchestrator `3100` host. Need
  one decision: same host/router vs separate loopback bridge.
- **Contract package:** report 05 uses `setupSessionContract` from
  `@deployer/bff-contracts` in its example; reports 09/10 propose
  `@deployer/orchestrator-contracts` or `@deployer/setup-contracts`. Align on one.
- **Claim authority:** local legacy still has setup-app token vs orchestrator
  HMAC derivation. Hosted pairing replaces both; local must pick one.
- **`apps/setup` deletion:** doc 02 says delete the whole app; dual-mode requires
  keeping a local shim. Keep the shim, delete hosted/Next wizard pieces.
- **`packages/ui` stale wizard:** delete only after confirming no external
  consumer.

## Report 09 — accepted points

- Dedicated session contract, not a reuse of the form-shaped `setupAppContract`.
- Hosted inside the existing orchestrator process on the existing `3100` oRPC
  host (`createInternalOrpcModule`); no sidecar, no new listener, no Compose
  service.
- Unary oRPC calls for session/update/validate/apply/cancel/retry; `streamed()`/
  event iterator for snapshot/progress/log. No hand-written SSE.
- Apply delegates to the existing gate/handover engine; the session API never
  calls `InstallJobService` or Docker directly.
- Revision = protocol revision; `operationId` is the idempotency key; duplicate
  apply returns the existing operation.
- Session ledger is a journal, not a decision source; `node_config.setupState`
  remains authoritative.
- Bearer session token from claim/bootstrap handshake; header only, no CORS,
  reject `Origin`; loopback/network boundary; relay never sees the token.
- One active configurator session per node/client; explicit `SESSION_ACTIVE`
  policy.
- `deployer configure` cannot reuse the one-shot gate; it must be read-only until
  a reconfigure engine exists.

## Report 03 — accepted points

- **Ownership resolved:** orchestrator is the single Docker/Swarm owner and the
  only writer of `node_config`; CLI owns the Compose project lifecycle, the
  configurator session, local observation, upgrade sequencing, and an explicitly
  labelled recovery teardown.
- **`status`** derives `INACTIVE|PROVISIONING|HEALTHY|DEGRADED|STOPPED|FAILED`
  from `node_config`, Docker/Swarm facts, the typed orchestrator contract, tier
  services, and artifact provenance. Works with Docker down using a
  cached/unknown confidence marker.
- **`start`** always Compose-based: bring up `svc-orchestrator` (and local
  `setup-prod` only for local transport), then call `orchestrator.boot()`. The
  orchestrator decides setup vs tier; the CLI never duplicates phase/gate/setup.
- **`stop`** is scope-aware: single-node founder removes services and leaves the
  Swarm; joined/multi-node drains locally and leaves cluster services running.
  `--purge` uses an explicit volume whitelist and refuses foreign holders.
- **`join`** uses the same setup session/apply contract with a remote strategy;
  CLI writes only a non-secret join record/journal.
- **`upgrade`** is CLI-sequenced but orchestrator-executed: manifest/digest
  resolution, mandatory verified backup, orchestrator replacement under a hold,
  orchestrator-driven tier/agent rollout, rollback without automatic DB restore,
  full `deployerVersion`/`upgradedAtVersion`/`upgrade_*` stamping.
- **`doctor`** reuses `runSetupPreflight`; **`version`** reports CLI/deployment/
  protocol/UI separately.
- **Stack alignment:** Effect services, `DockerEngine`/`SwarmCluster`/
  `NodeStateReader`, typed `orchestratorContract` via `OpenAPILink` +
  `createEffectClient`; only subprocess is `docker compose` isolated in
  `ComposeStack`.
- **Local control auth:** mutating lifecycle procedures (`quiesce`, `resume`,
  `upgrade.*`) require `x-deployer-control` from a `0600` token; read-only
  `status`/`services`/`gate` stay open for tier boot.
- **Migration:** phased flags (`DEPLOYER_CLI_LOCAL`, `_ONBOARD`, `_UPGRADE`,
  `_DUAL_MODE`) then delete installer/upgrade script bodies.

## Report 03 — conflicts to reconcile

- **Compose edit:** report 03 proposes a CLI-generated Compose override that adds
  `127.0.0.1:3100:3100` to `svc-orchestrator`; the brief says Compose files are
  not edited and no new mandatory service. Decide whether a generated override
  is acceptable or the CLI uses a Unix socket / container IP instead.
- **Orchestrator reachability:** default `DEPLOYER_ORCHESTRATOR_URL=
http://127.0.0.1:3100` conflicts with report 12/13’s “3100 is internal” until a
  loopback publish exists.
- **Local control token** is a new credential; report 13 must include it in the
  threat model and report 12 in the env contract.
- **`status` host read:** prod stores `node_config` in a named volume, not the
  documented `/var/lib/deployer/local.db`; needs a reader fallback or bind mount.
- **Exit code table** in report 03 shows 0–5; report 01 canonical includes 6.
  Align.

## Report 04 — accepted points

- **Keep the Better Auth RFC 8628 device grant** as the only login flow. Do not add
  a second `/auth/cli/token` issuer.
- **Current device flow is not usable end-to-end:** `/device/token` returns a raw
  session token with no `Set-Cookie`, and the BFF has no `bearer()` plugin, so the
  token is not accepted. Register `bearer()` (or mint a scoped `dk_` API key) and
  add the missing dashboard `/device` approval page.
- **Credentials become origin-scoped profiles** in a version-2
  `$XDG_CONFIG_HOME/deployer/credentials.json`, `0600`/`0700`, atomic writes,
  symlink refusal.
- **Origin precedence:** `--api` > `DEPLOYER_API_URL` > saved profile > compiled
  online default; local dev uses `http://localhost:3007`, never `localhost:3001`.
- **Typed client:** `createORPCClient` + `OpenAPILink` through
  `ServiceClientRegistry`, `createEffectClient` via `bindEffect`; raw `fetch` only
  for Better Auth endpoints with no platform contract.
- **`whoami`/version:** add `auth.session` and `system.info` handshakes.
- **Auth/exit mapping:** `401`/step-up → `6`; `403`/approval → `1`; transport/
  `5xx` → `4`; `--json` emits raw contract output; `--quiet` suppresses stdout.
- **Never delete credentials on a `401`**; only `logout` does.

## Report 04 — conflicts / gaps

- **Bearer plugin missing** on the BFF; without it, device login cannot authorize
  client commands. P0 for the CLI milestone.
- **`/device` approval page missing** from `apps/dashboard`; login cannot be
  completed in a browser.
- **Exit-code mapping** differs from report 01: report 04 maps `5xx` → `4`;
  report 01 maps transport → `5` and unhealthy platform → `4`. Reconcile in the
  canonical table.
- **`whoami` contract** does not exist; add `auth.session` (or compose existing
  `access.overview` + `settings.accountGet`).
- **Raw fetch exception** is limited to Better Auth endpoints; document it so it
  does not become a precedent.

## Final decision — CLI runtime (supersedes report 02’s first draft)

The CLI uses **`nest-commander`**:

- `CommandFactory.run(CliModule)` bootstraps the Nest application context.
- Every command is an `@Injectable()` class extending `EffectCommandRunner`,
  with `@Command` metadata and `@Option` methods, listed in a module’s
  `providers`.
- Command groups are Nest modules (`LocalCommandsModule`,
  `ClientCommandsModule`, `SetupCommandsModule`); `CliModule` imports them.
- **Effect DI only for command dependencies.** Command constructors do not
  inject domain services; `execute()` is an `Effect.gen` yielding
  `Context.Service`s. The only bridge is `EffectCommandRuntimeBootstrap`, which
  installs `EffectHost` on `EffectCommandRunner`.
- `EffectCommandRunner.run(args, options)` is the only async boundary; it calls
  `EffectHost.run(execute(...))` and sets `process.exitCode`.
- No standalone Commander tree, no pure descriptor registry, no
  `COMMAND_BINDINGS`, no second DI container, no Nest constructor injection of
  domain services.
- Shell reference: `tooling/dependency-builder/src/main.ts` and
  `build.command.ts`; `archive/apps/api/tier/bff/src/cli.ts`. The adapter
  overrides their constructor-injection style with Effect DI.
- **Module/runtime parity:** every CLI/relay module is `createModuleContext`/
  `createGlobalModule`; the root passes `assertRequirementsMet`; the boundary is
  configured once; an `assertEveryProviderResolves` smoke test is required. No
  bare `@Module`.

## Report 02 — original draft (superseded on the runtime shape)

- **`NestFactory.createApplicationContext` per invocation**, never an HTTP
  application. Same DI container, lifecycle, `EffectRuntime`/`EffectHost`.
- **Commander lives outside Nest.** `src/program.ts` builds the tree from pure
  descriptors; `--help`/`--version` never boot the graph. Nest is dynamically
  imported only when an action runs.
- **Explicit `COMMAND_BINDINGS`** descriptor → handler tag → command module; no
  `DiscoveryService`, no decorator discovery.
- **Every command is a `Context.Service`** with `static live`; `run` is an
  `Effect.gen`; collaborators yielded in the method; no `make*`/`Ports`.
- **Commander action is the only async boundary**; Zod validates the parsed
  input; then `EffectHost.run(commandProgram(...))`.
- **Command boundary reuses `provideRequest` + `handle`** from
  `@deployer/effect-orpc`; domain errors become `ORPCError`, defects are hidden
  behind a correlation id, interruption is preserved. Only the final mapping is
  `ORPCError.code` → CLI exit code.
- **Typed clients** via `createORPCClient` + `OpenAPILink`/`RPCLink` +
  `createEffectClient`; `ServiceClientRegistry`/`BaseClient` conventions.
- **Two roots**: local module (node_config/Docker/compose) and client module
  (BFF client); the descriptor scope selects one, so a local command cannot
  accidentally yield the BFF client.
- **`DeploymentMode` is a value in Effect context**, resolved once at bootstrap;
  `ArtifactResolver`/`PlatformLifecycle` are the only mode seams.
- **Output contract:** `--json` writes one envelope to stdout; progress/
  diagnostics/`implementation.log` go to stderr or the event iterator; `--quiet`
  suppresses non-error output.
- **Testing:** command services as Effects with fake ports; Commander bridge with
  a fake `run`; Nest wiring with `Test.createTestingModule` +
  `assertEveryProviderResolves`; exit codes table-driven.

## Report 02 — notes

- Uses `EffectHost.run` (not `runUnwrapped`); report 01 says `runUnwrapped` for
  matching on failure. The runtime report owns the exact method; align in
  synthesis.
- Per-invocation Nest boot has startup cost; the report accepts it for isolation
  and help speed. Measure before optimizing.

## Report 13 — accepted points

- **Terminal is the trust anchor; browser is presentation.** The relay is untrusted
  for confidentiality and mutation integrity.
- **One E2E session key at pairing** using the repo’s existing
  X25519 + HKDF-SHA256 + AES-256-GCM path
  (`packages/effect/infra/src/crypto/x25519.ts`,
  `apps/api/shared/src/core/modules/secrets/sealed-box.ts`). No libsodium/age
  second crypto stack.
- **Claim token is per-run, random, single-use, terminal-generated**, in the URL
  fragment, never a query string. The relay sees at most a hash/commitment, never
  the value.
- **Terminal confirmation gates `implementation.start`**: CLI prints a short code
  and revision summary hash; the UI must echo it. This survives a compromised
  hosted UI, relay, stolen claim, or browser extension.
- **Tunnel credential** at the oRPC WebSocket upgrade as `Authorization: Bearer`,
  never a query param. Browser uses an HttpOnly `__Host-` cookie, not a URL token.
- **Local session API** is a Unix socket `0600` by default, or loopback with a
  per-process 256-bit token from a `0600` file, exact Host/Origin checks, custom
  header, no `0.0.0.0`. `3100` belongs to the orchestrator; the CLI bridge uses
  its own port.
- **Production trusts only digest-pinned, signed images** from the release
  manifest; refuses floating tags, unsigned images, local builds, loopback
  registry/relay, and `DEPLOYER_TLS_INSECURE`.
- **Local mode** may build the same production images but records
  `source=local-build`; provenance never becomes a production release.
- **Gate every mutating procedure** in the hosted edge, including `joinMesh`,
  `issueMeshToken`, `probeDatabase`; `issueMeshToken` must never be exposed to a
  hosted UI.

## Final decision — session surfaces

Reports 09 and 10 reversed each other's reconciliation. The binding decision is
now in `00-stack-alignment.md` §6b:

- package **`@deployer/setup-contracts`**
- router **`setupSessionContract`**, logical `session.*`
- paths **`/setup/session/*`**
- engine **orchestrator `3100`**, internal only
- local browser bridge **`127.0.0.1:3010`** (or Unix socket),
  `DEPLOYER_SESSION_BIND`
- journal **SQLite `setup_run`/`setup_run_step`**
- apply **`SetupRunService.apply`**, gate at `installing`/`launching`
- retry **phase-aware**
- three sessions: setup run / local API session / transport session
- relay outer envelope **`setupRelayContract`**, inner contract ciphertext

This supersedes the contradictory reconciliation sections in 09/10.

Agent 09 has aligned its port section to the binding decision (engine `3100`,
bridge `3010`/UDS, typed pass-through). Agent 12 is aligned too: four upstream
transports (compose network, generated loopback override, Unix socket, native),
`DEPLOYER_SESSION_BIND=127.0.0.1:3010` for the downstream bridge, and a separate
`DEPLOYER_CONTROL_TOKEN_FILE` / `x-deployer-control` for mutating orchestrator
procedures. Agent 10 is now aligned: `@deployer/setup-contracts`, `setupSessionContract`,
`/setup/session/*`, SQLite `setup_run`, `SetupRunService.apply`, phase-aware
retry, bridge `3010`, outer relay envelope, and the report 13 security rules.

## Report 13 — reconciled by agent 13

Agent 13 added a cross-report section and resolved:

- **Pairing:** CLI generates the 256-bit claim/pair secret and puts it in
  `#pair=...`; the relay receives only a commitment, `cliPublicKey`, `cliNonce`,
  `keyMac`. Report 05’s relay-issued `pairSecret` and relay-side `session.pair`
  are replaced by CLI-verified `session.describe` / `session.hello` /
  `session.code`. Report 08’s relay-generated `pairingCode` is removed by default.
- **Sealed secrets:** only `x25519-hkdf-sha256-aes-256-gcm` using
  `packages/effect/infra/src/crypto/x25519.ts` + `sealed-box.ts`, plus
  `cli-prompt`. Report 10 drops `x25519-xsalsa20-poly1305`, `age`, libsodium.
- **E2E vs oRPC:** two-layer contract — outer `setupRelayContract` carries
  `session.command({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })`
  and sealed `session.events`; inner `setupSessionContract` travels only as
  ciphertext. Report 08’s relay-decoded design is replaced.
- **Bridge port:** `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or Unix socket) is the
  CLI’s downstream browser bridge; `DEPLOYER_ORCHESTRATOR_URL`/
  `DEPLOYER_ORCHESTRATOR_SOCKET` is the CLI’s upstream client to the
  orchestrator’s internal `3100`. Report 05’s `3110` and report 08’s `3100` bridge
  are corrected.

## Report 13 — original conflicts

- **Report 05’s relay-issued `pairSecret`** is incompatible with a malicious-relay
  threat model. The CLI must generate the claim/pair secret; the relay may only
  receive a hash/commitment. Report 05 must change.
- **Report 10’s `SealedSecret` algorithms** (`x25519-xsalsa20-poly1305`, `age`)
  conflict with the repo’s existing X25519/HKDF/AES-GCM path. Use the existing
  primitives only.
- **Two claim authorities** (setup `SETUP_CLAIM_TOKEN` vs orchestrator HMAC from
  `AUTH_SECRET`) must become one. Hosted: CLI-generated per-run claim; legacy
  compose: edge and orchestrator verify the same value.
- **Current claim URLs use `?claim=`**, not a fragment; the setup UI stores the
  claim in `sessionStorage` and proxies `/api/auth/*`, which cannot work hosted.
- **Typed oRPC relay vs opaque E2E envelopes:** report 08’s reverse-RPC relay
  decodes `setupSessionContract`; report 13 requires the relay to see only
  ciphertext. Resolve with an outer oRPC envelope contract (`session.envelope`,
  ciphertext + nonce + kind) carrying the inner E2E session contract, or accept a
  documented trust downgrade. This is a synthesis-level decision.
- **Bridge port:** report 13 says `DEPLOYER_SESSION_BIND` (report 12 suggests
  `127.0.0.1:3010`), report 05/09 say `3110`. Pick one.
- **`joinMesh`/`issueMeshToken` are not claim-gated** in the orchestrator; fix
  before the hosted edge.

## Report 14 — accepted points

- **8 phases**, each with goal, scope, flag, ships, deletions, exit criteria,
  rollback:
    1. contract ownership + CLI Nest/Effect runtime + P0 completion fix;
    2. local-first milestone (Gate B);
    3. dual-run parity + P1 engine fixes;
    4. hosted relay + tunnel (Gate C);
    5. registry + release manifest (Gate D);
    6. installer/CLI default + presenter replacement;
    7. deletion of replaced paths (Gate E);
    8. final cleanup / compatibility-window close.
- **Dual-run rules** for `apps/setup` and `/setup/*`: one engine, one run guard,
  one schema set, frozen legacy presenter, separate browser-claim / CLI-token /
  hosted-pairing principals.
- **P0 `setup_done` vs `configuredAt`** is Phase 1, before any new presenter reads
  `getState`.
- **Registry blockers:** missing `DEPLOYER_SETUP_IMAGE` / orchestrator image,
  `pull_policy: never`, `DEPLOYER_INSTALL_IMAGE`, and
  `DEPLOYER_WEB_IMAGE`/`MANAGED_WEB_APP_IMAGE` mismatch.
- **CLI cannot reuse the browser claim**; add a separate local CLI session
  credential and the proxy/orchestrator change.
- **Compose does not publish orchestrator:** Phase 2 resolves a direct endpoint
  where possible (native `:3100` or container IP) and uses the setup proxy only
  as a compatibility fallback.
- **Deletion only after Gate E**, with an upgrade from the previous release and
  Compose stacks still booting.

## Report 06 — accepted points

- **Wire is oRPC, not frames.** Commands are unary procedures; progress/logs are
  event iterators (`eventIterator`/`streamed`/`observable`) over SSE or the oRPC
  WebSocket transport. No `ConfiguratorCommand`/`ConfiguratorEvent`/`Channel` on
  the wire.
- **Two layers, four routers** in `@deployer/setup-contracts`:
    - outer `setupRelayContract` (browser ↔ relay): `session.describe/hello/code/
status/lifecycle/ping/command/events`;
    - outer `setupTunnelContract` (CLI-served, relay client): `tunnel.info`,
      `pairing.*`, `session.command`, `session.events`;
    - inner `setupSessionContract` (CLI/UI, encrypted): `session.snapshot/update/
validate/apply/retry/cancel/events/preflight/probeDatabase/destination/mesh`;
    - control `configuratorControlContract` (CLI→relay session create/revoke).
- **Outer `SealedEnvelope`:** `{ sessionId, kind, sequence, expiresAt, nonce,
ciphertext }`; relay validates only those + size, never plaintext.
- **Inner revisions:** `revision = snapshot.revision + 1`; lower →
  `REVISION_CONFLICT`, gap → `REVISION_GAP`; `commandId` is idempotency key;
  `operationId` is apply/retry key; events name their revision.
- **Snapshot-first replay:** `session.events({ afterSequence })` (or SSE
  `Last-Event-ID`) returns a snapshot at head, then deltas; `seq` dedupes; the
  relay never buffers/replays setup state.
- **Reverse-RPC tunnel:** CLI is the oRPC server on the outbound WebSocket; relay
  is the `RPCLink` client. Socket direction and RPC role are independent.
- **Versioning:** exact protocol major match; `PROTOCOL_VERSION = 1`; UI/deployment
  versions are metadata + compatibility answers.
- **Mapping:** docs `configuration.*`/`implementation.*` → `session.*`;
  `configuration.accepted`/`validation` are unary returns, not events.
- **Delete:** old command/event unions, manual SSE parser, relay-issued
  `pairSecret`/`pairingCode`, typed inner proxy.
- **Security:** X25519 + HKDF-SHA256 + AES-256-GCM, AAD, nonce rules, fingerprint;
  CLI-generated claim; `commandId` required; separate outer/inner error tables.

## Report 07 — accepted points

- **Standalone artifact `apps/relay`**, own image and Redis; not in `apps/api/tier`,
  not scheduled by the orchestrator, no Docker socket, no `node_config`, no
  platform DB/credential.
- **One oRPC contract, two transports:** `setupRelayContract`; CLI uses
  `RPCLink` over one persistent WebSocket; browser uses oRPC HTTP + event
  iterator SSE. No custom frame switch.
- **Opaque router:** validates outer `SetupRelayEnvelope`
  (`sessionId`, `kind`, `sequence`, `expiresAt`, `nonce`, `ciphertext`),
  kind allowlist, size, sequence; never decodes the inner
  `setupSessionContract`.
- **CLI mints claim/pair secret**; relay gets only `claimCommitment`,
  `cliPublicKey`, `cliNonce`, `keyMac`; never issues `pairSecret`/`pairingCode`.
- **Credentials:** tunnel credential at WS upgrade as `Authorization: Bearer`;
  browser HttpOnly `Secure` `SameSite=Lax` `__Host-` cookie; store hashes only.
- **Redis is the only session store:** TTL, CAS, pub/sub fanout, restart
  survival; no Postgres, no sticky sessions required.
- **Relay lifecycle is advisory:** CLI owns authoritative setup state; relay
  mirrors coarse state for routing/cleanup/metrics only.
- **Stack:** thin NestJS shell + oRPC router + Effect services + `ws`; no
  `bootstrapApiServer`; `procedure(...).effect(...)`, `EffectHost`/`EffectRuntime`.
- **Port:** relay `3021` (`RELAY_PORT`), not in the platform port catalog.
- **Dual mode:** production hosted relay; local optional in-memory relay or
  direct session bridge; existing Compose stacks unchanged.

## Report 07 — conflicts to reconcile

- **Contract package:** report 07 says `packages/contracts/relay/`
  (`setupRelayContract`), while 09/10 use `@deployer/setup-contracts` for the
  inner contract. Decide whether the outer relay contract lives in a dedicated
  `@deployer/relay-contracts` or a `relay` submodule of `setup-contracts`.
- **Port 3021 vs docs 3020:** docs assign 3020 to configurator, but the repo uses
  3020 for docs. Relay 3021 is fine; update the port table.
- **Relay Nest shell:** it uses Nest for DI/lifecycle/health but no product
  controllers; ensure this does not become a second framework. Keep the router
  transport-agnostic.
- **Redis dependency:** local relay needs an in-memory store; production needs
  managed Redis. Add to env/ops.
- **Reverse-RPC vs relay-as-client:** report 08 has the CLI serve the inner
  contract and the relay call it; report 07 has the relay expose the outer
  envelope procedures and the CLI call/stream them. These are compatible only if
  the outer envelope contract is the tunnel wire and the inner contract is
  E2E-encrypted inside it. State that explicitly in the synthesis.

## Report 08 — accepted points

- **Reverse-RPC tunnel:** CLI dials out (TCP client) but serves
  `setupSessionContract` via `RPCHandler`; the relay is the oRPC client via
  `RPCLink` on the accepted socket. Same mesh primitives, no custom frames.
- **One contract, two hops:** browser↔relay and relay↔CLI share
  `setupSessionContract`; CLI forwards engine procedures to
  `setupEngineContract` and handles `provideSecret` locally.
- Session creation is unary `setupRelay.createSession` with UI/protocol/
  deployment versions + idempotency key; returns session ID, browser URL,
  tunnel URL, credential, pairing code, expiry.
- Reconnect: CLI reopens socket; relay discards the old per-socket link, creates
  a new one, calls `session.snapshot`, resumes `session.events({ afterSequence })`.
  Browser stream stays open; apply is never restarted.
- Backpressure is the oRPC iterator pull chain + `ws.bufferedAmount` watermark.
- Idempotency is owned by the orchestrator (`commandId` TTL, durable
  `operationId`).
- Local transport: `/setup/session` contract over loopback with a `0600` bearer
  token (not the legacy `/setup/*`).
- Security: TLS-only, credential at upgrade, `Redacted`, pairing single-use,
  loopback-only local session, relay sees non-secret config + sealed ciphertext.

## Report 08 — conflicts to reconcile

- **RPC direction wording:** stack alignment now documents reverse-RPC (CLI
  serves, relay client). Reports 07/05 must use that, not “relay serves CLI”.
- **Exit code 8:** report 08 uses `8` for session/tunnel errors; report 01
  canonical is 0–6. Map tunnel errors to `5` or explicitly approve `8` and
  update docs/scripts.
- **Local engine reachability:** report 08 assumes `127.0.0.1:3100` with a bearer
  token; report 09 says engine stays internal on `3100` and the UI reaches a CLI
  bridge on `3110`; report 12 says `3100` is not published. Resolve: CLI runs in
  the compose network / uses a Unix socket, or a loopback publish is added; do
  not assume an unpublished port.
- **Bridge vs engine:** report 09’s `3110` bridge is for the UI; report 08’s
  `3100` client is for the CLI. They can coexist only if the CLI can reach the
  engine. State the transport explicitly.
- **`commandId` missing** in `packages/configurator-protocol`; report 06 must
  add it before the tunnel can dedupe.
- **`@nestjs/websockets` is banned by lint**; use `ws` +
  `@orpc/server/websocket` as the mesh does.

## Report 09 vs 10 — reconciled by agent 09

Agent 09 added §13 and accepted:

- contract package: `@deployer/setup-contracts` (report 10);
- namespace: `session.*` under `/setup/session/*` (report 10);
- durable journal: SQLite `setup_run` / `setup_run_step` (report 10);
- apply: `SetupRunService.apply` (re-validate, persist all choices,
  `setup_in_progress`, start run; gate at `installing`/`launching`);
- retry: phase-aware from `failedPhase`; `HandoverOrchestratorService.attempt()`
  only the booting/handover branch;
- ownership: orchestrator owns run, CLI owns transport session + per-run token,
  relay owns its session;
- engine API stays on orchestrator `3100` (internal); CLI-hosted loopback bridge
  on `3110` is the UI's typed oRPC pass-through.

## Report 09 vs 10 — original conflict

| Topic             | Report 09                                  | Report 10                                                     |
| ----------------- | ------------------------------------------ | ------------------------------------------------------------- |
| Contract package  | `@deployer/orchestrator-contracts`         | new `@deployer/setup-contracts`                               |
| Route             | `/orchestrator/session/*`                  | `session.*` under the setup engine contract                   |
| Durable journal   | JSON ledger (`SESSION_LEDGER_PATH`)        | SQLite `setup_run` table                                      |
| Apply             | `SetupGateService.open()` + armed handover | re-validate → persist → start run; gate opens at `installing` |
| Retry             | `HandoverOrchestratorService.attempt()`    | re-enter the failed phase                                     |
| Session ownership | one active session per node/client         | transport session in CLI, setup run in orchestrator           |

Recommendation to resolve: use the **domain-specific `@deployer/setup-contracts`**
package from report 10, keep report 09's detailed session/token/revision design,
use the SQLite `setup_run` journal from report 10 (not a JSON side file), and
make retry phase-aware per report 10. The CLI still owns the transport session.

## Report 10 — accepted points

- Orchestrator is the **only setup decision engine**: validation, persistence,
  provisioning, phases, done, withdrawal.
- CLI owns the **transport session** (relay session, pairing, tunnel, secret
  prompt/seal); the orchestrator owns the **setup run/decision session**.
- New `@deployer/setup-contracts` package with `session.snapshot/update/
validate/apply/cancel/retry/events/preflight/probeDatabase/mesh.*/destination`.
  `session.events` is an oRPC event iterator: snapshot first, then deltas after
  `afterSequence`.
- Canonical state machine: run status (`idle|draft|ready|applying|succeeded|
failed|cancelled`) + apply phase (`preflight|clustering|installing|booting|
handover|verifying|withdrawn`) + durable `node_config.setupState`. Publish
  mapping tables; do not collapse.
- Apply is the irreversible point. Gate opens at `installing`/`launching`; no
  cancel after gate; one operation at a time with `operationId`; retry re-enters
  the failed phase.
- Durable `setup_run` journal in the orchestrator (SQLite); install job is a
  one-shot child. Orchestrator restart mid-apply becomes
  `failed / SETUP_ORCHESTRATOR_RESTARTED`; no silent auto-resume.
- Install job is the canonical first-install executor. `LocalInitializationService`
  is the legacy duplicate and is deleted at cutover. `RemoteInitializationService`
  remains the enrollment executor, but its `node_config` write moves to the
  orchestrator.
- `setupAppContract`, the setup proxy, the SSE parser, and the
  `ConfiguratorCommand`/`ConfiguratorEvent` unions are deleted at cutover.
- The BFF must not proxy `/setup/*` in the target; the setup engine contract is
  internal and reached through the CLI bridge/relay.

## Report 10 — P0/P1 defects to fix regardless

- **P0:** `SetupCompletionService.markDone()` does not write `configuredAt` on the
  install-job path. `setup_done + databaseUrl` then reads as "not configured" to
  `WizardStateService`/`InitializationService`; handover times out.
- **P0:** `SetupGateService.writeChoices()` persists only the database choice.
  `swarmConfig`, remote `strategy`, and `managedWeb` are not durable at gate
  time; a restart re-founds a swarm or keeps `strategy=local` for a remote node.
- **P1:** `setup_in_progress` is never written at gate open.
- **P1:** `SetupPhase.isReady()` can close the gate again after `failed`.
- **P1:** `managedWeb` is read from the in-memory payload, not persisted.
- **P1:** `retryHandover` always resets to `launching`, so a cluster failure
  retries the handover instead of the cluster.
- **P1:** install job emits `completed` before `markDone`/ingress swap; the UI
  can say "done" while the API is still being retargeted.
- **Layering:** orchestrator imports `@deployer/bff-contracts` for
  `setupAppContract`; target should own `@deployer/setup-contracts`.

## Conflicts / decisions to resolve in synthesis

1. **`commandId` missing** from `packages/configurator-protocol/src/commands.ts`
   but required by doc 03 §3.5/§3.7 for at-most-once dedupe. Report 06 must add
   it (or explicitly supersede the doc).
2. **Three lifecycle vocabularies** (`relay_state`, `setup_phase`, `ui_phase`)
   must stay separate in contracts, logs, and UI. Do not collapse.
3. **Claim in query string vs fragment**: current setup uses `/?claim=`, target
   doc 15 requires `#pair`/fragment. Report 13 must decide the hosted model and
   the migration.
4. **Access log records `originalUrl`**: must become path + redacted query before
   a hosted relay/orchestrator carries claim/pairing secrets.
5. **Two stream models**: `SetupStreamEvent` (step timeline, `seq`/`ts`) vs
   `ConfiguratorEvent` (revision/operation/event id). Report 06/09 must define
   the adapter and prove stale-revision rendering is correct.
6. **`completed.result.databaseUrl` can be schema-legal**: redaction must be
   enforced at the sink/contract boundary, not only producer-local.
7. **`apps/setup` is Next server/proxy**, not the target static artifact.
   Report 05 must decide static export vs SPA and how tests survive the swap.
8. **CLI tests stub `fetch`**, not oRPC adapters. New tests must use
   `RPCLink`/`RPCHandler` and event iterators; REST device flow may stay stubbed.
9. **`PROTOCOL_VERSION = 1`** while docs use 4/5 examples. The constant is the
   authority; docs examples are illustrative.
10. **Existing E2E harness is Postgres/Testcontainers-based**; CLI integration
    needs a separate host-only project/suffix so `bun run test` stays host-only.
11. **No browser/component test for setup UI**; Playwright acceptance needed for
    refresh/reconnect/sealing.
12. **Report 15 recommends `local`, not `dev`**, as the single product mode;
    `dev` stays a Compose profile/runtime detail. Report 12 must confirm.

## Synthesis inputs

- `00-shared-brief.md` — mission, modes, stack reuse.
- `00-stack-alignment.md` — oRPC/Effect/Nest/WebSocket/SSE rules.
- `00-index.md` — decision gates.
- This log — conflicts and accepted points.
