# 12 — Local dev environment, the mode contract, and artifact resolution

> **Agent:** 12 of 15
> **Scope:** the environment contract that makes online the default and local
> development an explicit override, without forking the architecture. One
> `DEPLOYER_ENV` / `DEPLOYER_IMAGE_SOURCE` model, one precedence rule, one
> artifact resolver, and the exact local/online endpoint topology.
> **Status:** draft — design review only, no code changes.
> **Date:** 2026-12-03
> **Read first:** [`00-shared-brief.md`](./00-shared-brief.md),
> [`00-stack-alignment.md`](./00-stack-alignment.md).
> **Owns:** this report only. Report 01 owns flags/exit codes, 05 the hosted UI,
> 07 the relay, 08 the tunnel, 09 the session API, 11 the release manifest,
> 13 secrets, 14 migration, 15 acceptance. Those reports own the _behaviour_ of
> their surfaces; this report owns the _configuration contract_ they share.
> **Related:** [`01-command-surface.md`](./01-command-surface.md),
> [`02-cli-nest-effect-runtime.md`](./02-cli-nest-effect-runtime.md),
> [`03-local-lifecycle.md`](./03-local-lifecycle.md),
> [`04-client-mode-auth.md`](./04-client-mode-auth.md),
> [`05-hosted-setup-ui.md`](./05-hosted-setup-ui.md),
> [`06-configurator-protocol.md`](./06-configurator-protocol.md),
> [`07-relay-service.md`](./07-relay-service.md),
> [`08-cli-tunnel-client.md`](./08-cli-tunnel-client.md),
> [`09-orchestrator-session-api.md`](./09-orchestrator-session-api.md),
> [`10-setup-decision-engine.md`](./10-setup-decision-engine.md),
> [`11-versioning-artifacts-registry.md`](./11-versioning-artifacts-registry.md),
> [`13-security-secrets.md`](./13-security-secrets.md),
> [`14-migration-rollout.md`](./14-migration-rollout.md),
> [`15-observability-testing.md`](./15-observability-testing.md).

---

## 1. Executive summary

- **One mode switch, not four.** `DEPLOYER_ENV=production|local` selects where
  artifacts and endpoints come from. It is **not** `NODE_ENV`, **not**
  `ORCHESTRATOR_MODE` / `DEPLOYER_MODE` (which already mean `swarm|compose`),
  and **not** `SETUP_MODE` (which means "does setup create the API, or does
  compose own it"). The report keeps those three axes separate and documents
  the matrix.
- **Online is the default.** `DEPLOYER_ENV` defaults to `production`, and in
  that mode `DEPLOYER_IMAGE_SOURCE` defaults to `registry`. A production
  process never silently falls back to a local image or a local relay: it fails
  at the first unresolved artifact/endpoint with a message naming the variable.
- **Local is explicit, not a fork.** `DEPLOYER_ENV=local` selects
  `DEPLOYER_IMAGE_SOURCE=local-build` by default and points the CLI at the
  existing Compose stack. The command surface, protocol, setup state machine and
  contracts are identical; only origins and image references change.
- **The Compose files are not edited.** The CLI reads the compose project,
  resolves images, and passes `DEPLOYER_*_IMAGE` to the `docker compose`
  subprocess or pulls/retags them first. The current `docker-compose.prod.yml`,
  `docker-compose.dev.yml`, `docker-compose.services.dev.yml` and `common/**`
  includes keep working byte-for-byte. No new mandatory service is added.
- **The bridge and the upstream are two different transports.** The CLI's
  downstream browser bridge is `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or a
  `0600` Unix socket); the upstream to the orchestrator's internal `3100` is
  `DEPLOYER_ORCHESTRATOR_URL` or `DEPLOYER_ORCHESTRATOR_SOCKET`. The bridge
  never binds `3100`; the orchestrator is never publicly published. Four
  supported upstream transports (compose network, generated loopback override,
  Unix socket, native process) are documented in §3.5.
- **Three URLs that look alike are kept separate:** the browser-facing
  `DEPLOYER_SETUP_URL`, the CLI-facing `DEPLOYER_SETUP_CONTRACT_URL`, and the
  session surface `DEPLOYER_SESSION_URL`. Online they are not the same origin;
  conflating them is how a hosted UI reaches a node that is not listening. The
  upstream orchestrator URL/socket is a fourth, separate origin.
- **`DEPLOYER_API_URL` already has two meanings and must be split.** The API
  tier reads it as the ingress backend (`http://bff:3007`); the current CLI
  reads it as "the API I talk to" (`http://localhost:3001`). This report keeps
  `DEPLOYER_API_URL` for the CLI and recommends renaming the server-side meaning
  to `DEPLOYER_INGRESS_API_URL`, with a one-release fallback.
- **One artifact resolver, two sources.** `DEPLOYER_REGISTRY_URL` +
  `DEPLOYER_RELEASE_VERSION` + the release manifest resolve registry
  references (preferably digests); `DEPLOYER_IMAGE_SOURCE=local-build` resolves
  the production Compose build tags (`:local`). The resolver returns the image
  map _and_ the compose command (`build` vs `pull --no-build`), so there is no
  second scheduling/ownership path.
- **`deployer doctor` is the contract's proof.** It prints the active mode, the
  source of every resolved value (`flag` / `env` / `profile` / `default`),
  every endpoint with reachability, every image with presence/digest, and the
  protocol/UI compatibility. It never prints a secret.
- **All cross-process URLs are oRPC origins, not custom endpoints.** The setup
  contract, orchestrator contract, BFF contract and relay/tunnel contract are
  consumed with `OpenAPILink`, `RPCLink` over the existing
  `@orpc/client/websocket` transport, `ServiceClientRegistry`/`BaseClient`,
  `createEffectClient`, and oRPC event iterators. The env contract supplies
  origins only; it never carries a procedure path and never becomes a second
  transport.

**Recommended decision:** approve `DEPLOYER_ENV=production|local` +
`DEPLOYER_IMAGE_SOURCE=registry|local-build` as the only mode contract, keep
`DEPLOYER_MODE`/`ORCHESTRATOR_MODE` untouched, make `production` fail closed,
and implement the local topology as "Compose for the UI/API, setup proxy for
the setup contract, Docker for lifecycle" until the orchestrator is
loopback-published in the online install.

### Trade-offs accepted

| Trade-off                                                         | Why accepted                                                                                                                                          | Mitigation                                                                                                                                       |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| The host CLI cannot dial the internal `3100` without a transport. | The Compose files publish no orchestrator port; a tracked Compose edit is forbidden. The setup proxy and Docker are not enough for `/orchestrator/*`. | Four supported transports in §3.5; the generated override is loopback-only and temporary; the target install adds the one-line loopback publish. |
| `DEPLOYER_ENV` is a new name next to `DEPLOYER_MODE`.             | Overloading `DEPLOYER_MODE` would silently select `swarm` for `production\|local` (C1).                                                               | One line in `doctor`; one schema block; no command branches on the name.                                                                         |
| The setup image is pulled then retagged for Compose.              | The Compose file has `build:` and no `image:`; editing it is forbidden in this phase.                                                                 | Report 11 can add `image:` in the online Compose later; the retag is removed then.                                                               |
| The CLI does not read `.env` in production.                       | A developer's `.env` must not switch a production node to local.                                                                                      | `dev:cli` sets `local`; `--env-file` is the explicit escape; `doctor` shows `source=env-file`.                                                   |
| Local-build tags are `:local`, not digest-pinned.                 | A locally built image has no registry digest; `:local` is an exact local build and is accepted by `productionImageProblems`.                          | `local-build` is refused in production without `--allow-local-build`; `doctor` prints the tag.                                                   |
| The release manifest is not signed today.                         | The workflow attaches it to a GitHub release; the images are digest-pinned, which is the integrity that matters for a pull.                           | Report 11 can add a signature/checksum; the env contract already has `DEPLOYER_RELEASE_MANIFEST_URL` as the single fetch point.                  |

---

## 2. Current state

### 2.1 What works

| Area                  | Evidence                                                                                                                                                                                                                                                         | What is reusable                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Central validation    | `packages/config/env/src/index.ts:161-598` (`apiEnvSchema`), `:120-155` (`booleanEnv`), `packages/config/env/src/utils.ts` (`guardedUrl`, `trimTrailingSlash`)                                                                                                   | The Zod patterns, idempotent boolean parsing, URL guards, and per-app schemas.                                           |
| Effect environment    | `packages/environment/src/environment.ts:61-112` (`EnvironmentShape`, `Environment.validate`), `apps/api/shared/src/config/env/env.service.ts:21-55` (`EnvService` / `ApiEnvironment`), `apps/api/shared/src/config/env/env.module.ts:33-60`                     | One `Environment` mechanism; each app supplies its own schema.                                                           |
| Secret files          | `packages/environment/src/environment.ts:37-54` (`withSecretFiles`)                                                                                                                                                                                              | `<KEY>_FILE` for Docker secrets, resolved before schema parse.                                                           |
| Setup contract        | `apps/setup/src/lib/env.ts:26-52` (six keys, required routing URLs, claim min length), `apps/setup/src/lib/server/boot.ts:20-50` (validate → gate → log claim), `apps/setup/src/proxy.ts:24-81` (claim at the edge)                                              | A minimal presentation-only env; the pattern to copy for the CLI (small, required where it matters, no hidden defaults). |
| Setup proxy           | `apps/setup/src/app/setup/[[...path]]/route.ts` and `lib/server/forward.ts:115-150`                                                                                                                                                                              | A byte-for-byte `/setup/*` pipe to the orchestrator; a local topology can use it without a new service.                  |
| Orchestrator contract | `packages/contracts/orchestrator/modules/orchestrator/index.ts:164-271` (`/orchestrator/status`, `/gate`, `/boot`, `/handover`, `/advance`), `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts` (`setupAppContract`, `prefix: '/setup'`) | The two contract surfaces the CLI needs: `/setup/*` and `/orchestrator/*`.                                               |
| Compose prod          | `infra/docker/compose/docker-compose.prod.yml:32-53` (producer anchor), `:65-180` (build producers), `:187-315` (orchestrator env + image tags), `:349-372` (setup)                                                                                              | The image tags and topology that already exist; the resolver only has to fill them.                                      |
| Compose dev           | `infra/docker/compose/docker-compose.dev.yml:18-19` (`include`), `:27-115` (`bff`, no host port — ingress `api.deployer.localhost`), `:155-178` (`setup-dev`)                                                                                                  | The one-command dev loop and the loopback ingress.                                                                       |
| Installer/upgrade     | `scripts/install.sh:228-270` (secrets, `.env` once), `:273-296` (image vars), `:298-317` (parallel pull), `:374-392` (build vs pull), `scripts/upgrade.sh:119-150` (targets)                                                                                     | The exact pull/build split the CLI replaces; it is the behavioural reference.                                            |
| Image pinning         | `packages/config/env/src/pinned-image.ts:100-132` (`imagePinProblem`), `:176-205` (`productionImageProblems`)                                                                                                                                                    | Production refuses floating tags; `:local` is a valid build tag, `:dev`/`:latest` are not.                               |
| oRPC clients          | `apps/api/shared/src/server/service-client.ts:51-119` (`ServiceClient`), `:180-202` (`effectClientFor`), `packages/service-client/src/registry/service-client.registry.ts:25-36` (`resolveOrigin`), `:86-114` (registry)                                         | The typed client/registry the CLI must reuse instead of `fetch`.                                                         |
| WS transport          | `packages/mesh/server/src/mesh-websocket.ts:110-120` (`RPCHandler`), `packages/mesh/client/src/websocket-link.ts:91-104` (`RPCLink`)                                                                                                                             | The only WebSocket RPC shape allowed.                                                                                    |
| Streaming             | `packages/contracts/bff/modules/setup/app.contract.ts:303` (`.observable(setupStreamEventSchema)`), `packages/contracts/bff/modules/setup/index.ts:181,258`                                                                                                      | Event iterators already exist; no new SSE protocol is needed.                                                            |

### 2.2 What is missing

- **No mode contract.** There is no `DEPLOYER_ENV`, no `DEPLOYER_IMAGE_SOURCE`,
  no `DEPLOYER_LOCAL_STACK`, no `DEPLOYER_SETUP_URL`, no `DEPLOYER_RELAY_URL`,
  no `DEPLOYER_SETUP_CONTRACT_URL`, no `DEPLOYER_SESSION_URL`, no
  `DEPLOYER_TLS_INSECURE`.
- **No CLI env schema.** `apps/cli/src/api.ts:14-21` reads
  `process.env.DEPLOYER_API_URL` directly; every other CLI setting is a flag or
  a hard-coded default. There is no `EnvService` in `apps/cli`.
- **No artifact resolver.** The installer decides "all nine tags set → pull,
  otherwise build" (`scripts/install.sh:291-296,374-392`); the CLI has no
  equivalent, no digest awareness, and no setup-image handling.
- **No hosted defaults.** There is no release manifest in the env contract and
  no `DEPLOYER_SETUP_URL` / `DEPLOYER_RELAY_URL`. The release workflow exists
  but is disabled and publishes no orchestrator image (see §2.3).
- **No documented upstream transport.** The orchestrator's `3100` is internal in
  every Compose profile (`docs/architecture/15-configurator.md:20-23` says this
  explicitly). The contract must name `DEPLOYER_ORCHESTRATOR_URL` /
  `DEPLOYER_ORCHESTRATOR_SOCKET` and the four supported transports (§3.5),
  rather than assume a published port or leave a legacy placeholder.
- **No `deployer doctor`.** There is no command that reports mode, artifact
  sources, endpoint reachability, or protocol compatibility.
- **No typed client in the CLI.** `apps/cli/package.json` has only `commander`
  at runtime; `apps/cli/src/api.ts:35-93` hand-rolls HTTP + JSON + errors, which
  the stack-alignment document bans for a platform operation with a contract.
- **No `DEPLOYER_TOKEN_FILE`.** The CLI reads a token only from the credentials
  file; there is no explicit file-secret path for CI.

### 2.3 Conflicts that matter

| #   | Conflict                                                                                                           | Evidence                                                                                                                                                                                                                                                                                                                                                                             | Consequence                                                                                                                                                                                                   | Recommended resolution                                                                                                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `DEPLOYER_MODE` is already the runtime scheduler mode, not the environment.                                        | `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.module.ts:24-31` (`ORCHESTRATOR_MODE ?? DEPLOYER_MODE ?? 'swarm'`), `docs/architecture/14-orchestrator.md:164-174` ("`ORCHESTRATOR_MODE` wins over `DEPLOYER_MODE`; default `swarm`").                                                                                                                             | Reusing `DEPLOYER_MODE=production\|local` would silently change the scheduler to `swarm` (because the code lowercases and compares only `compose`), and every orchestrator would found a swarm in local mode. | Keep `DEPLOYER_MODE`/`ORCHESTRATOR_MODE` for `swarm\|compose`; introduce `DEPLOYER_ENV` for `production\|local`. Do not alias them.                                                                                                                                                                                                             |
| C2  | `DEPLOYER_API_URL` has two meanings.                                                                               | Server: `packages/config/env/src/index.ts:345` and `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config.service.ts:180-194` (ingress backend). Compose: `docker-compose.services.dev.yml:359` (`http://bff:3007`). CLI: `apps/cli/src/api.ts:18` ("the API I talk to").                                                                                         | A shared shell or a CI job that exports one value for the CLI can point the ingress at the wrong host; a value that works in the CLI can break the fleet.                                                     | CLI keeps `DEPLOYER_API_URL`; server-side reader moves to `DEPLOYER_INGRESS_API_URL` with a `DEPLOYER_API_URL` fallback for one release. The CLI never reads the server-side meaning.                                                                                                                                                           |
| C3  | `DEPLOYER_WEB_IMAGE` is used by the scripts, but Compose and the schema use `MANAGED_WEB_APP_IMAGE`.               | `scripts/install.sh:280`, `scripts/upgrade.sh:126` vs `docker-compose.prod.yml:151,261` and `packages/config/env/src/index.ts:309`.                                                                                                                                                                                                                                                  | An operator setting `DEPLOYER_WEB_IMAGE` pulls an image the Compose stack never runs.                                                                                                                         | Migrate scripts to `MANAGED_WEB_APP_IMAGE`; keep `DEPLOYER_WEB_IMAGE` as an installer-only alias for one release, then delete.                                                                                                                                                                                                                  |
| C4  | Two claim sources.                                                                                                 | Setup app: `apps/setup/src/lib/env.ts:37-40` (`SETUP_CLAIM_TOKEN`) and `lib/server/claim-runtime.ts:33-45`. Orchestrator: `wizard.controller.ts:330-340` derives the expected token from `AUTH_SECRET` (`packages/.../setup-claim.ts:39-49`).                                                                                                                                        | A random `SETUP_CLAIM_TOKEN` written by `install.sh:256-257` is not the HMAC derived from `AUTH_SECRET`; the orchestrator's `assertClaim` can refuse the very URL the installer printed.                      | One owner: the CLI mints a per-session claim and hands it to the orchestrator over the authenticated session; in local Compose the setup container's `SETUP_CLAIM_TOKEN` is the edge token and must be the same value the orchestrator verifies (or the derivation is deleted). Report 13 owns the final secret flow.                           |
| C5  | The brief and doc 02 disagree on who writes `node_config`.                                                         | Brief: "The orchestrator remains the only component that writes `node_config`" (`00-shared-brief.md:80-84`). Doc 02: "CLI ... sole writer of `node_config`" (`docs/architecture/02-cli-onboarding.md:17-20`, `docs/architecture/01-lifecycle-and-ownership.md:14,85-90`).                                                                                                            | An env contract that points the CLI at the SQLite file would re-open the second-writer problem.                                                                                                               | Brief wins: the CLI calls the orchestrator's setup contract; the orchestrator writes. The CLI reads `node_config` only for `status`/`doctor` (read-only). Report 09/10 confirm the surface.                                                                                                                                                     |
| C6  | The orchestrator is not published, but the CLI is drawn as dialing `localhost:3100`.                               | `docs/architecture/15-configurator.md:20-23` ("port `3100` is internal: compose gives it a network, not a published host port"); `docker-compose.prod.yml:316-346` and `docker-compose.services.dev.yml:217-228` publish no `3100`; `bff` publishes no host port either — the host-facing API is the loopback ingress (`api.deployer.localhost`).                                                                        | A host CLI cannot call `/orchestrator/*` in the current Compose stack; `deployer start` would fail with `ECONNREFUSED` on a healthy stack.                                                                    | Use one of the four supported upstream transports (§3.5): compose network, generated loopback override, Unix socket, native process. The downstream browser bridge is `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or a UDS, never `3100`. The target online install adds a one-line `127.0.0.1:3100:3100`; the generated override is the transition. |
| C7  | The docs' port table is stale.                                                                                     | `docs/architecture/06-networking-and-dns.md:32-72` says BFF `3005`, identity `3006`, project `3007`, configurator `3010`. Actual Compose: BFF `3007` internal (`docker-compose.dev.yml:46-49`, host access `api.deployer.localhost`), services `3101-3105` (`common/api/...:479-595`), orchestrator `3100` (`API_SERVICES` in `packages/config/env/src/services.ts:18-51`), setup `3016` (`common/setup/...dev.yml:33-57`). | A developer following the doc reaches the wrong port and concludes the CLI is broken.                                                                                                                         | This report's topology table is authoritative for the new contract; report 14 updates or deletes the stale table.                                                                                                                                                                                                                               |
| C8  | Protocol version is `4` in docs, `1` in code.                                                                      | `docs/architecture/03-configurator-protocol.md:57-79` (examples say protocol 4); `packages/configurator-protocol/src/version.ts:1` (`PROTOCOL_VERSION = 1`).                                                                                                                                                                                                                         | A default in env or a URL path derived from the docs would negotiate the wrong version.                                                                                                                       | Never put a literal in env or URLs; derive from `PROTOCOL_VERSION` and the release manifest. An override is validated by `negotiate()` (`version.ts:10-20`).                                                                                                                                                                                    |
| C9  | The release workflow has no orchestrator image and no setup image variable.                                        | `.github/workflows-disabled/deploy.yml.disabled:13-27` lists six tier images + setup/web/doc/node-agent/scanner; no `svc-orchestrator`. `common/setup/docker-compose.config.prod.yml:22-31` builds setup with `tags:` but no `image:`; no env var names it.                                                                                                                          | A `DEPLOYER_IMAGE_SOURCE=registry` install cannot pull the orchestrator or setup by tag; Compose would build setup from source.                                                                               | Add `svc-orchestrator` to the release matrix and define `DEPLOYER_SETUP_IMAGE`; the CLI pulls and retags the setup image to the Compose-resolved tag (`<project>-setup-prod:latest`), without editing Compose. Report 11 owns the workflow change.                                                                                              |
| C10 | `productionImageProblems` refuses `:dev`/`:latest`, but the dev Compose defaults to `deployer-svc-node-agent:dev`. | `packages/config/env/src/pinned-image.ts:176-205`; `docker-compose.services.dev.yml:183,433`.                                                                                                                                                                                                                                                                                        | A local-build production image built with `:dev` would be refused at boot, which is correct but surprising; a developer may think the prod image is broken.                                                   | Local-build uses `:local` tags for the production stack (`:dev` only for the dev stack, where `NODE_ENV=development`). The resolver documents the tag per stack.                                                                                                                                                                                |
| C11 | `SETUP_MODE` is a fourth mode word.                                                                                | `packages/config/env/src/index.ts:205` (`dev\|prod`), `wizard-upstream.service.ts:56-66`, `handover-orchestrator.service.ts:677-691`.                                                                                                                                                                                                                                                | An operator seeing `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`, `ORCHESTRATOR_MODE=compose`, `SETUP_MODE=prod` has four switches and no rule.                                                   | `SETUP_MODE` stays internal and is **derived**: `local`+`dev` stack → `dev`; otherwise `prod`. It is never an operator-facing mode.                                                                                                                                                                                                             |
| C12 | `.env.example` says `API_PORT=3001` while dev Compose uses `BFF_PORT=3007`.                                        | `.env.example:43-46`; `docker-compose.dev.yml:46-47,106-107`.                                                                                                                                                                                                                                                                                                                        | The CLI and the developer disagree about the API port in local dev.                                                                                                                                           | `DEPLOYER_API_URL` is the only CLI source; the sample `.env` must not be read by the CLI in production. Local defaults use the actual Compose values, not the stale `.env.example`.                                                                                                                                                             |

---

## 3. Proposed design

### 3.1 The axes, not one mode

The single biggest source of confusion is that several different "modes" already
exist. The contract keeps them separate:

| Axis                      | Variable                                       | Values                                      | Owner                    | What it decides                                                            |
| ------------------------- | ---------------------------------------------- | ------------------------------------------- | ------------------------ | -------------------------------------------------------------------------- |
| **Delivery environment**  | `DEPLOYER_ENV`                                 | `production` \| `local`                     | CLI, orchestrator, setup | Where artifacts and endpoints come from. **The new mode.**                 |
| **Artifact source**       | `DEPLOYER_IMAGE_SOURCE`                        | `registry` \| `local-build`                 | CLI, orchestrator        | How images/tools resolve. Defaults from `DEPLOYER_ENV`.                    |
| **Local stack shape**     | `DEPLOYER_LOCAL_STACK`                         | `compose-prod` \| `compose-dev` \| `native` | CLI                      | Which Compose file/service names, or a native turbo stack. Ignored online. |
| **Orchestration runtime** | `ORCHESTRATOR_MODE` (fallback `DEPLOYER_MODE`) | `swarm` \| `compose`                        | orchestrator             | How workloads are scheduled. **Unchanged.**                                |
| **Setup server mode**     | `SETUP_MODE`                                   | `dev` \| `prod`                             | orchestrator, setup      | Whether setup creates the API or Compose owns it. **Derived, internal.**   |
| **Node environment**      | `NODE_ENV`                                     | `development` \| `production` \| `test`     | every app                | Framework behaviour and image-pinning policy. **Unchanged.**               |

The valid combinations:

| `DEPLOYER_ENV` | `DEPLOYER_IMAGE_SOURCE` | `DEPLOYER_LOCAL_STACK` | `ORCHESTRATOR_MODE`  | `SETUP_MODE` | Meaning                                                                         |
| -------------- | ----------------------- | ---------------------- | -------------------- | ------------ | ------------------------------------------------------------------------------- |
| `production`   | `registry`              | —                      | `swarm`              | `prod`       | Normal online install. Pull by digest, hosted UI + relay.                       |
| `production`   | `local-build`           | —                      | `swarm`              | `prod`       | Release-candidate rehearsal on a node. **Explicit flag only**, never a default. |
| `local`        | `local-build`           | `compose-prod`         | `compose`            | `prod`       | Production images built locally, production Compose topology.                   |
| `local`        | `local-build`           | `compose-dev`          | `compose`            | `dev`        | Developer loop: dev Compose stack, source mounts, `:dev` tags.                  |
| `local`        | `local-build`           | `native`               | `swarm` or `compose` | `prod`/`dev` | `turbo dev` on the host; the CLI reaches everything on loopback.                |
| `local`        | `registry`              | `compose-prod`         | `compose`            | `prod`       | Pull a released image set into a local stack (offline verification).            |

Rules:

1. `DEPLOYER_ENV=production` + `DEPLOYER_IMAGE_SOURCE=local-build` is **refused**
   unless `--allow-local-build` is present. The escape exists for release
   rehearsals and is printed by `doctor` as a warning.
2. `DEPLOYER_ENV=production` never uses a `localhost` orchestrator URL other
   than `127.0.0.1`/`::1`; a remote orchestrator URL requires TLS and an
   explicit `--orchestrator` flag.
3. `DEPLOYER_ENV=local` never reads the hosted release manifest by default. It
   may read it only with `--image-source registry` and
   `DEPLOYER_REGISTRY_URL` set.
4. `NODE_ENV` stays `production` inside a `local-build` production image. The
   local-build tags are therefore `:local` (accepted by
   `productionImageProblems`), not `:dev`/`:latest` (refused).
5. `SETUP_MODE` is derived, not configured: `local` + `compose-dev` → `dev`;
   every other combination → `prod`. A Compose file that already sets it keeps
   winning (the operator's explicit wiring), but the CLI does not ask for it.

### 3.2 The contract's four consumers

One schema, four apps, no shared runtime token:

| Consumer                    | Schema                                                           | Service                                                                 | Reads                                                                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CLI**                     | `deployerEnvSchema` (new, `packages/config/env/src/deployer.ts`) | `DeployerEnv` (new `EnvService` for the CLI)                            | Mode, artifact source, all endpoint URLs, auth, TLS, protocol/UI versions, config dir.                                                                                                                                       |
| **Orchestrator / API tier** | `apiEnvSchema` (extended with the shared deployment-mode/artifact keys) | existing `EnvService` (`apps/api/shared/src/config/env/env.service.ts`) | `DEPLOYER_ENV`, `DEPLOYER_IMAGE_SOURCE`, `DEPLOYER_REGISTRY_URL`, `DEPLOYER_RELEASE_VERSION`, the `DEPLOYER_*_IMAGE` tags, `NODE_AGENT_IMAGE`, `MANAGED_WEB_APP_IMAGE`. **Not** the CLI endpoints. |
| **Setup UI**                | `setupEnvSchema` (extended with `DEPLOYER_ENV`)                  | `readSetupEnv()` (`apps/setup/src/lib/env.ts`)                          | `DEPLOYER_ENV` + the existing six keys. It must not read image tags (`apps/setup/AGENTS.md`).                                                                                                                                |
| **Relay**                   | `relayEnvSchema` (new, report 07 owns the shape)                 | relay bootstrap                                                         | Its own listen/public URLs, session store, signing key, UI origin. Not the platform's mode.                                                                                                                                  |

The shared subset lives in one place and is spread into both `apiEnvSchema`
and `deployerEnvSchema`:

```ts
// packages/config/env/src/deployer.ts — the single source for the mode contract.
// This block is spread into BOTH `apiEnvSchema` and `deployerEnvSchema`.
export const deployerModeEnv = {
    DEPLOYER_ENV: zod.enum(['production', 'local']).default('production'),
    DEPLOYER_IMAGE_SOURCE: zod.enum(['registry', 'local-build']).optional(),
    DEPLOYER_REGISTRY_URL: zod.string().min(1).optional(), // OCI prefix, no scheme
    DEPLOYER_RELEASE_VERSION: zod.string().min(1).optional(),
} as const

// CLI-only additions, never spread into `apiEnvSchema`:
//   DEPLOYER_LOCAL_STACK, DEPLOYER_RELEASE_MANIFEST_URL, all endpoints/auth.
```

`DEPLOYER_IMAGE_SOURCE` is optional in the schema because its default is
**conditional**: `registry` for `production`, `local-build` for `local`. A
`zod.default()` cannot express that without reading a sibling key; resolve it
in `resolveDeployerConfig` (pure function), then validate the resolved value.
This mirrors why `booleanEnv` is idempotent: a resolved value must re-parse.
`DEPLOYER_SETUP_IMAGE` and `DEPLOYER_DOC_IMAGE` are **not** in
`apiEnvSchema`: the orchestrator never schedules them (setup is a Compose
service; doc is a Compose profile). They belong to `deployerEnvSchema`, which
passes them to the Compose subprocess.

### 3.3 Precedence — one rule, four sources

```
--flag  >  process env  >  saved profile  >  derived default
```

| Rank | Source                     | Examples                                                                                                                              | Rules                                                                                                                                                                               |
| ---- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | CLI flag                   | `--env`, `--image-source`, `--api`, `--orchestrator`, `--setup-url`, `--relay`, `--registry`, `--insecure`, `--profile`, `--env-file` | Per-run only. Never written to the profile unless the command is explicitly `deployer config set`.                                                                                  |
| 2    | Process env                | `DEPLOYER_ENV=local`, `DEPLOYER_ORCHESTRATOR_URL=...`, `DEPLOYER_TOKEN=...`                                                           | What CI and the shell provide. Highest non-flag source.                                                                                                                             |
| 3    | Saved profile              | `~/.config/deployer/config.json` (`0600`, non-secret)                                                                                 | Written by `deployer config set` / `deployer env use`. Never contains a token or a password.                                                                                        |
| 4    | Derived default / manifest | `production` + `registry`, `127.0.0.1:3100`, `setup.deployer.localhost` in local mode; hosted URLs from the release manifest          | Computed **after** `DEPLOYER_ENV` is resolved. The manifest is a default provider, not a higher rank than a flag/env/profile. Never used to turn a production run into a local one. |

**Upstream transport precedence** (a separate resolution, after the values):
`DEPLOYER_ORCHESTRATOR_SOCKET` (if set) wins over
`DEPLOYER_ORCHESTRATOR_URL`; if neither is set, the resolver derives one of the
four transports in §3.5 from `DEPLOYER_LOCAL_STACK` and the detected runtime
(inside the compose network, host + compose, native). A set socket/URL that is
unreachable is a failure, never a silent fallback to another transport.

**Local control token:** read after the transport is chosen.
`DEPLOYER_CONTROL_TOKEN_FILE` (default `${DEPLOYER_STATE_DIR}/control-token`,
`0600`) wins over `DEPLOYER_CONTROL_TOKEN` (env override). The CLI sends it as
`x-deployer-control` on mutating orchestrator procedures (`quiesce`, `resume`,
`upgrade.*`); `status`/`services`/`gate` stay open. A missing token is
`DEPLOYER_CONTROL_TOKEN_MISSING`, not an anonymous retry.

**`.env` is not a fifth source.** The CLI loads it only when one of these is
true:

- `DEPLOYER_ENV=local` is already resolved from a flag or process env; or
- `--env-file <path>` is passed explicitly.

When loaded, `.env` values sit **below** existing process env (dotenv
semantics) and are reported by `doctor` as `source=env-file`. In production the
CLI does not read `.env` at all; the install's `.env` belongs to Compose, not
to the CLI. This is what prevents a developer's `.env` from silently switching
a production node to local endpoints.

**Saved profile vs credentials.** The profile is not the credential file:

| File        | Path                                                                          | Contents                                                                                     | Mode                                                   |
| ----------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Profile     | `$XDG_CONFIG_HOME/deployer/config.json` (or `~/.config/deployer/config.json`) | `env`, `imageSource`, `localStack`, endpoint URLs, `profile`, `protocolVersion`, `uiVersion` | `0600` (non-secret, but private topology)              |
| Credentials | `$XDG_CONFIG_HOME/deployer/credentials.json`                                  | `apiUrl`, `token`, `cookie`, `loggedInAt`                                                    | `0600` (existing; `apps/cli/src/credentials.ts:53-64`) |

The **state dir** is separate from the config dir: `DEPLOYER_STATE_DIR`
(default `$XDG_STATE_HOME/deployer` or `~/.local/state/deployer`, and
`/var/lib/deployer/cli` when root). It holds the control token file, the
lifecycle journal, the generated compose override, and the bridge token. None
of it is the profile; the token files are `0600`.

The existing `Credentials.apiUrl` is a **fallback for `DEPLOYER_API_URL` only**,
between the profile and the derived default: flag > env > profile > credential
`apiUrl` > default. It is never used to override an explicit
`DEPLOYER_API_URL`. `deployer login --api` writes both the profile's `apiUrl`
and the credential's, so a later `status` works without a flag.

### 3.4 The artifact resolver

One Effect service chooses between the registry and local builds. It returns
both the **image map** and the **Compose invocation**, so no other component
re-decides "build vs pull".

```ts
export type ImageKey =
    | 'orchestrator'
    | 'bff'
    | 'health'
    | 'identity'
    | 'project'
    | 'fleet'
    | 'runtime'
    | 'setup'
    | 'nodeAgent'
    | 'web'
    | 'doc'
    | 'install'
    | 'traefik'
    | 'redis'
    | 'door'
    | 'cloudflared'

export type ArtifactSource = 'registry' | 'local-build'

export type ResolvedImage = {
    readonly key: ImageKey
    /** Full reference: `ghcr.io/acme/deployer/svc-bff@sha256:…` or `deployer-svc-bff:local`. */
    readonly reference: string
    readonly source: ArtifactSource
    /** True when the reference is a digest or a version tag; false for `:local`. */
    readonly pinned: boolean
    /** `true` only after `DockerImages.exists`/`inspect` confirms it is in the daemon. */
    readonly present: boolean
}

export type ArtifactPlan = {
    readonly source: ArtifactSource
    readonly releaseVersion?: string
    readonly images: Readonly<Record<ImageKey, ResolvedImage>>
    readonly compose: {
        readonly file: string
        readonly project: string
        readonly profiles: readonly string[]
        /** `true` for local-build; `false` for registry. */
        readonly build: boolean
        /** `true` for registry; `false` for local-build. */
        readonly pull: boolean
        /** The env passed to the compose subprocess (image tags, project name, profiles). */
        readonly env: Readonly<Record<string, string>>
    }
    readonly problems: readonly ArtifactProblem[]
}
```

Resolution rules:

**Registry (`DEPLOYER_IMAGE_SOURCE=registry`)**

1. Require `DEPLOYER_REGISTRY_URL` and either `DEPLOYER_RELEASE_VERSION` or
   `DEPLOYER_RELEASE_MANIFEST_URL`; otherwise fail before any Docker call
   (`DEPLOYER_REGISTRY_MISSING` / `DEPLOYER_RELEASE_MISSING`).
2. Read the release manifest (`{ version, gitSha, images: { app: {
image, tags, digest, pinned } } }`, the shape the disabled workflow already
   writes in `.github/workflows-disabled/deploy.yml.disabled:343-370`).
3. Map each app to the env var Compose already reads:
   `svc-bff → DEPLOYER_BFF_IMAGE`, `svc-orchestrator →
DEPLOYER_SVC_ORCHESTRATOR_IMAGE`, `svc-health/identity/project/fleet/runtime
→ DEPLOYER_SVC_*_IMAGE`, `setup → DEPLOYER_SETUP_IMAGE`, `svc-node-agent →
NODE_AGENT_IMAGE`, `web → MANAGED_WEB_APP_IMAGE`, `doc →
DEPLOYER_DOC_IMAGE`. In-process provisioning needs no install image.
4. Prefer the `pinned` digest. A tag without a digest is accepted only when it
   is a version tag; `latest`/`dev` is refused by `imagePinProblem`.
5. `pull: true`, `build: false`; run `DockerImages.ensurePresent(ref, 'Always')`
   for each image (`packages/docker/src/engine/images/images.ts:198-230`), then
   `docker compose up --no-build`. Compose's `pull_policy: never` on
   `svc-orchestrator`/`build-svc-node-agent` is satisfied because the image is
   already local.
6. **Setup retag:** `setup-prod` has `build:` but no `image:` and no registry
   env var (`common/setup/docker-compose.config.prod.yml:22-31`). Pull
   `DEPLOYER_SETUP_IMAGE`, then `DockerImages.tag(ref, { repository:
'<project>-setup-prod', tag: 'latest' })` (the `tags:` entry Compose resolves
   when `image:` is absent). No Compose edit.

**Local-build (`DEPLOYER_IMAGE_SOURCE=local-build`)**

1. Resolve the tags from the stack shape:
    - `compose-prod` (production Dockerfiles): `deployer-svc-orchestrator:local`,
      `deployer-svc-bff:local`, `deployer-svc-health:local`, …, `deployer-setup:local`,
      `deployer-svc-node-agent:local`, `deployer-web:local`, `deployer-doc:local`.
    - `compose-dev` (dev Dockerfiles): `<project>-svc-orchestrator:latest`,
      `<project>-bff:latest`, `<project>-svc-health:latest`, …, `<project>-setup-dev:latest`,
      `deployer-svc-node-agent:dev`.
2. Check `DockerImages.exists` for each; a missing image is **not** an error if
   `build: true` — the resolver returns `build: true` and the exact
   `docker compose build <services>` plan.
3. `build: true`, `pull: false`; run `docker compose up -d --build`.
4. Never use `:latest`/`:dev` for the production stack (`NODE_ENV=production`
   inside those containers; `productionImageProblems` refuses them). `:local`
   is the valid local-build tag (`pinned-image.ts:26-29`).
5. If `DEPLOYER_REGISTRY_URL` is set with `local-build`, it is **ignored** for
   the platform images (it is only the runtime's deployment registry); `doctor`
   reports the divergence. The existing `DEPLOYER_REGISTRY` (no `_URL`) is the
   runtime's deployment image prefix (`apps/api/tier/runtime/.../registry-config.ts:1-27`)
   and must not be confused with the platform registry.

**Both**

- The resolver never edits a Compose file. It passes variables to the
  `docker compose` subprocess, which is ordinary Compose interpolation.
- The resolver never starts a second scheduler. The Compose stack (or the
  orchestrator, online) remains the only owner of containers.
- The resolver's plan is rendered by `deployer doctor` and used by
  `deployer start`/`upgrade`; there is no second "which image" decision in the
  command bodies.

### 3.5 Local dev topology — exact services and endpoints

Two supported local shapes. Both use the same CLI binary and the same
contracts; only origins and image tags change.

#### A. `compose-dev` — the fast loop (`bun run dev`)

`bun --bun run dev` → `compose-run --file docker-compose.dev.yml all` →
`docker compose -f infra/docker/compose/docker-compose.dev.yml up --watch`
(`package.json:236`, `node_modules/@n0safe-labs/compose-run/src/compose-run.ts`).
The file includes `docker-compose.services.dev.yml` (`:18-19`).

| Role            | Compose service      | Container port                       | Host / ingress                                      | CLI-visible URL                                                                                  |
| --------------- | -------------------- | ------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Orchestrator    | `svc-orchestrator`   | `3100` (`API_SERVICES.orchestrator`) | **not published**                                   | upstream via one of four transports (§A.1); setup contract via `http://setup.deployer.localhost` |
| BFF / API       | `bff`                | `3007` (`BFF_PORT`)                  | Traefik `api.deployer.localhost:80`                 | `http://api.deployer.localhost`                                                                  |
| Setup UI        | `setup-dev`          | `3016` (`SETUP_PORT`)                | Traefik `setup.deployer.localhost:80`               | `http://setup.deployer.localhost`                                                                |
| Console         | `dashboard-dev`      | `3100` (`DASHBOARD_PORT`)            | Traefik `web.deployer.localhost:80`                 | n/a (browser)                                                                                    |
| Ingress         | `traefik`            | `80`                                 | `127.0.0.1:80` (`MANAGED_TRAEFIK_BIND`, loopback)   | n/a                                                                                              |
| Health          | `svc-health`         | `3101`                               | internal                                            | `http://svc-health:3101` (container-only)                                                        |
| Identity        | `svc-identity`       | `3102`                               | internal                                            | `http://svc-identity:3102`                                                                       |
| Project         | `svc-project`        | `3103`                               | internal                                            | `http://svc-project:3103`                                                                        |
| Fleet           | `svc-fleet`          | `3104`                               | internal                                            | `http://svc-fleet:3104`                                                                          |
| Runtime         | `svc-runtime`        | `3105`                               | internal                                            | `http://svc-runtime:3105`                                                                        |
| Node agent      | `node-agent`         | host network, `3106`                 | host network                                        | unix socket / host                                                                               |
| Postgres        | `global-db`          | `5432`                               | internal (no host port)                             | `postgresql://…@global-db:5432/…`                                                                |
| Redis           | `redis`              | `6379`                               | internal                                            | `redis://redis:6379`                                                                             |
| Builder         | `dependency-builder` | —                                    | —                                                   | n/a                                                                                              |
| Drizzle gateway | `drizzle-gateway`    | `4983`                               | `127.0.0.1:4984`                                    | optional                                                                                         |

Every host-facing port above is loopback-only. The ingress in particular is
`MANAGED_TRAEFIK_BIND=127.0.0.1` by default; set it to `0.0.0.0` only when you
deliberately want another device on the LAN to reach the stack.

**How the CLI reaches each one (host CLI):**

- **Setup UI:** browser opens `http://setup.deployer.localhost`. The CLI prints
  that URL; it does not proxy the UI.
- **Setup contract:** `DEPLOYER_SETUP_CONTRACT_URL=http://setup.deployer.localhost`.
  `apps/setup/src/app/setup/[[...path]]/route.ts` forwards `/setup/*` to
  `ORCHESTRATOR_URL` (`http://svc-orchestrator:3100`,
  `common/setup/...dev.yml:35`). The CLI's typed `OpenAPILink` uses the
  orchestrator's `setupAppContract` (`prefix: '/setup'`,
  `app.contract.ts:161-163`) through that proxy. This is the **no-transport**
  path to the `/setup/*` surface (the orchestrator's own `/setup` is also
  reachable over the four transports, §A.1); it needs no Compose edit and no
  new service. After setup the setup container exits
  (`apps/setup/src/lib/server/boot.ts:20-50`), so this URL is **onboarding
  only**; `deployer configure` uses the BFF's setup contract at
  `DEPLOYER_API_URL` (report 04; `docs/architecture/11-cli-as-a-client.md` §11.4).
  The CLI presents `DEPLOYER_CLAIM_TOKEN` as `x-setup-claim` for the guarded
  `/setup/*` calls (`apps/setup/src/proxy.ts:24-81`). That local claim is only
  coherent once C4 is resolved: the orchestrator must verify the same value the
  setup container uses (or the `AUTH_SECRET` derivation is removed).
- **Orchestrator full contract (`/orchestrator/*`):** the internal `3100` is
  not published in the tracked Compose file. The CLI reaches it through one of
  the four transports in §A.1; `deployer status`/`start`/`stop`/`upgrade` use
  the typed `orchestratorContract` for status/lifecycle decisions and the
  Compose stack for up/down, not raw `fetch` or ad-hoc Docker calls. If none is
  reachable, `doctor` reports `orchestratorTransport: unavailable` and lists
  the four ways.
- **API:** `DEPLOYER_API_URL=http://api.deployer.localhost` (the ingress). The
  BFF has no direct host port; the CLI uses the same origin the browser does,
  which keeps one routing path for every host client.
- **Relay:** none. `DEPLOYER_RELAY_URL` is unset; the CLI hosts the downstream
  browser bridge on `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or
  `DEPLOYER_LOCAL_SESSION_SOCKET` (the same UI port the docs already use for
  the configurator, `docs/architecture/10-developer-journeys.md:48-49,230`).
- **Node agent:** not a CLI endpoint. `doctor` may probe the socket for
  diagnostics only.

#### A.1 Four supported ways to reach the internal orchestrator (no tracked Compose edit)

The orchestrator listens on `3100` inside the compose network. The CLI never
publishes that port in the tracked files, never binds it as the downstream
bridge, and never exposes it beyond loopback. One of these four transports is
selected; `doctor` prints which one and why:

| #   | Transport              | CLI setting                                                                      | Mechanism                                                                                                                                                                                                                         | Use when                                                             | Security / limits                                                                                                                   |
| --- | ---------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Compose network**    | `DEPLOYER_ORCHESTRATOR_URL=http://svc-orchestrator:3100`                         | The CLI runs in the compose network (e.g. a one-off `docker run`/`compose run` on `<project>_deployer_platform`) and resolves `svc-orchestrator` by DNS.                                                                          | CI or a containerized CLI that is already on the network.            | No host port. The CLI must be inside the project network; not the default host-CLI path.                                            |
| 2   | **Generated override** | `DEPLOYER_ORCHESTRATOR_URL=http://127.0.0.1:${DEPLOYER_ORCHESTRATOR_PORT:-3100}` | The CLI writes an **additive, untracked** Compose override (`services.svc-orchestrator.ports: ["127.0.0.1:${DEPLOYER_ORCHESTRATOR_PORT:-3100}:3100"]`), runs `docker compose -f <tracked> -f <override>`, and deletes it on exit. | Host CLI against `compose-prod`/`compose-dev` during the transition. | Loopback only; temporary; never committed. This is the **only** transport that creates a port, and it is removed after the command. |
| 3   | **Unix socket**        | `DEPLOYER_ORCHESTRATOR_SOCKET=$XDG_RUNTIME_DIR/deployer/orchestrator.sock`       | The orchestrator (or a host-side agent) binds a `0600` UDS. The CLI uses `OpenAPILink` with a UDS dispatcher, or `openWebSocketConnection({ socketPath })` for WS.                                                                | Hardened local mode; same UID; no TCP listener.                      | `0600`, peer UID check; wins over `DEPLOYER_ORCHESTRATOR_URL`; no port.                                                             |
| 4   | **Native process**     | `DEPLOYER_ORCHESTRATOR_URL=http://127.0.0.1:3100`                                | `turbo dev` / `dev:local` runs the orchestrator as a host process on loopback.                                                                                                                                                    | Debugger / fastest restart.                                          | Only the native process owns `3100`; do not run the Compose orchestrator at the same time.                                          |

Rules:

- `DEPLOYER_ORCHESTRATOR_SOCKET` wins over `DEPLOYER_ORCHESTRATOR_URL`; a set
  value that is unreachable is an error, not a fallback.
- The generated override is **not** a tracked Compose edit and is not a public
  publish. It is the transition; the target online install adds the one-line
  `127.0.0.1:3100:3100` to the prod Compose.
- Every transport carries the **local control token** on mutating procedures:
  `x-deployer-control`, read from `DEPLOYER_CONTROL_TOKEN_FILE`
  (`${DEPLOYER_STATE_DIR}/control-token`, `0600`) or `DEPLOYER_CONTROL_TOKEN`.
  `status`/`services`/`gate` remain open because the tier needs them before
  auth exists. The bridge token (`DEPLOYER_LOCAL_SESSION_TOKEN_FILE`) is a
  **different** secret for the downstream browser bridge.
- The downstream bridge is `3010` or a UDS; the upstream is `3100` via one of
  the four transports. No legacy bridge port is part of the contract.

#### B. `compose-prod` — production-image fidelity (`DEPLOYER_IMAGE_SOURCE=local-build`)

`docker compose -f infra/docker/compose/docker-compose.prod.yml --profile all up -d --build`
with the `:local` tags from §3.4. The orchestrator schedules the tier as swarm
services (`ORCHESTRATOR_MODE=swarm`), setup creates the API, and the ingress is
promoted after handover.

| Role         | Compose service                            | Container port                  | Host / ingress                        | CLI-visible URL                                               |
| ------------ | ------------------------------------------ | ------------------------------- | ------------------------------------- | ------------------------------------------------------------- |
| Orchestrator | `svc-orchestrator`                         | `3100`                          | **not published**                     | one of four (§A.1); generated override is the usual host path |
| Setup UI     | `setup-prod`                               | `3016`                          | Traefik `setup.deployer.localhost:80` | `http://setup.deployer.localhost`                             |
| BFF / API    | `svc-bff` (swarm)                          | `3005` (`SETUP_API_PORT`)       | Traefik `api.deployer.localhost:80`   | `http://api.deployer.localhost`                               |
| Tier         | `svc-health` … `svc-runtime` (swarm)       | `3101-3105`                     | internal                              | `http://svc-*:310x`                                           |
| Console      | `deployer-managed-web` (swarm)             | `3000` (`NEXT_PUBLIC_APP_PORT`) | Traefik `web.deployer.localhost:80`   | n/a                                                           |
| Ingress      | `deployer-traefik` (swarm)                 | `80`                            | host                                  | n/a                                                           |
| Postgres     | `deployer-postgres` (swarm) or operator DB | `5432`                          | internal                              | `postgresql://…`                                              |
| Redis        | `deployer-redis` (swarm)                   | `6379`                          | internal                              | `redis://…`                                                   |

**How the CLI reaches each one:**

- Setup contract: `http://setup.deployer.localhost` (the same proxy; in
  `SETUP_MODE=prod` the orchestrator forwards to `SETUP_API_URL=http://svc-bff:3005`,
  `api-address.ts:44-81`).
- API: `http://api.deployer.localhost` after handover; before handover the BFF
  does not exist, which is why onboarding uses the setup contract.
- Orchestrator full contract: one of four (§A.1). For `compose-prod`, the
  generated override is the usual host-CLI path; the compose network, a Unix
  socket, and native are the other three.
- Relay: unset; direct session on `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or
  `DEPLOYER_LOCAL_SESSION_SOCKET`.
- **Loopback publish is the target, not this phase.** For the online install,
  `svc-orchestrator` adds the one-line `127.0.0.1:3100:3100`; until then the
  generated override is the transition. The tracked Compose file is not edited
  by the CLI.

#### C. `native` — debugger loop (`bun run dev:local`)

`bun --bun run dev:local` = `turbo dev` (`package.json:246`; docs
`10-developer-journeys.md:170-185`). The orchestrator, BFF and setup run as
host processes; `DEPLOYER_ORCHESTRATOR_URL=http://127.0.0.1:3100`,
`DEPLOYER_API_URL=http://127.0.0.1:3007`, `DEPLOYER_SETUP_URL=http://127.0.0.1:3016`.
The backing Postgres/Redis/ingress must be reachable from the host. The Compose
services publish no `5432`/`6379` host ports, so the native loop needs its own
Postgres/Redis (or a Compose override that publishes them). Native is the
simplest of the four upstream transports because `3100` is already a host
loopback; the other three exist for the Compose shapes.

> **Stale doc warning:** `docs/architecture/10-developer-journeys.md:183-185`
> says the native loop can use the Compose Redis/DB by name. The Compose files
> publish no `5432`/`6379` host ports (`common/database/global/...:44-46`;
> `common/redis/...:1-14`). A native app therefore needs a local Postgres/Redis
> or a Compose override that publishes them. The report does not change those
> files; it records the dependency so the local-dev runbook is honest.

#### The one-command dev loop

The command surface (report 01) should expose a single wrapper. The recommended
shape, with no Compose edits:

```bash
# Fast loop: Compose dev stack, then the CLI through the setup proxy.
bun run dev                 # terminal 1: docker compose ... up --watch
bun run dev:cli -- start    # terminal 2: DEPLOYER_ENV=local, stack=compose-dev,
                            #   setup contract=http://setup.deployer.localhost,
                            #   orchestrator=http://127.0.0.1:3100 via generated override,
                            #   bridge=127.0.0.1:3010, API=http://api.deployer.localhost, no relay

# Production-image fidelity: build and run the prod stack with :local tags.
DEPLOYER_ENV=local DEPLOYER_IMAGE_SOURCE=local-build \
  DEPLOYER_LOCAL_STACK=compose-prod bun run dev:cli -- start

# Debugger loop: native processes.
bun run dev:local
DEPLOYER_ENV=local DEPLOYER_LOCAL_STACK=native bun run dev:cli -- status
```

`bun run dev:cli` is a thin script that sets `DEPLOYER_ENV=local` and
`DEPLOYER_LOCAL_STACK=compose-dev` and runs the CLI; it does not start a second
stack. If the stack is not up, `deployer start` may start it (report 03 decides
whether the CLI owns Compose; this report only defines the env it uses). For a
strict one-command loop, report 03's `deployer dev` ensures the stack and then
runs `start`; if the CLI does not own Compose, the two-terminal loop above is
the supported shape and `doctor` prints `stack: not running` with the exact
`bun run dev` command. The one command that must work end to end is:

```bash
DEPLOYER_ENV=local bun run dev:cli -- start
```

which resolves the endpoints, waits for `svc-orchestrator` health and
`setup-dev` to be **running** (not healthy: `setup-dev`'s healthcheck is the
setup gate and stays 503 until onboarding completes), opens the setup UI URL,
and enters the same setup contract the hosted UI uses.

### 3.6 Online topology — what is hosted, what is pulled, what the operator configures

```text
browser ──HTTPS──► hosted setup UI (immutable, per UI version)
        └─WSS───► hosted relay ──outbound WSS──► CLI on the node
                                                   │
                                                   ├─ http://127.0.0.1:3100  orchestrator (/setup, /orchestrator)
                                                   ├─ Docker / swarm / node_config
                                                   ├─ https://api.<node-domain>  BFF (client mode, after setup)
                                                   └─ ghcr.io/<registry>        pulls by digest
```

| Piece                   | Where it runs          | URL                                                                       | Protocol / contract                                | Owner         |
| ----------------------- | ---------------------- | ------------------------------------------------------------------------- | -------------------------------------------------- | ------------- |
| Setup UI                | Hosted static artifact | `manifest.setupUrl` (e.g. `https://v<ui>.setup.<hosted>`)                 | HTTPS, no API; loads the UI bundle                 | Report 05     |
| Relay                   | Hosted session service | `manifest.relayUrl` (e.g. `wss://relay.<hosted>`)                         | oRPC WS (`RPCHandler`/`RPCLink`), session contract | Report 07     |
| Release manifest        | Hosted                 | `DEPLOYER_RELEASE_MANIFEST_URL`                                           | HTTPS JSON, digest-pinned images                   | Report 11     |
| Registry                | GHCR / OCI             | `DEPLOYER_REGISTRY_URL` (`ghcr.io/<owner>/<repo>`)                        | OCI pull by digest                                 | Report 11     |
| Orchestrator            | Node, loopback or UDS  | `http://127.0.0.1:3100` or `DEPLOYER_ORCHESTRATOR_SOCKET`                 | `/setup/*` and `/orchestrator/*` oRPC HTTP + SSE   | Reports 09/10 |
| CLI bridge (downstream) | Node, loopback or UDS  | `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET` | Session contract; browser/local UI only            | Reports 09/13 |
| API / BFF               | Node                   | `https://api.<node-domain>` (compose: `http://api.deployer.localhost`; native: `http://127.0.0.1:3007`) | composed BFF contract, OpenAPI                     | Report 04     |
| Node agent              | Node                   | unix socket / `:3106`                                                     | node-agent contract over WS/unix                   | Existing      |
| Claim / pairing         | Relay + CLI            | per-session URL fragment `#pair=…`                                        | No env; minted per session                         | Report 13     |

**What the CLI dials online:**

1. `DEPLOYER_RELAY_URL` (outbound WSS, `RPCLink`), authenticated with the
   per-session tunnel credential from the relay's session contract.
2. `DEPLOYER_SETUP_CONTRACT_URL` = `http://127.0.0.1:3100` (the local
   orchestrator's `/setup` contract), or the setup proxy in the legacy Compose
   path. The hosted UI never reaches this; the relay carries commands and
   events, and the CLI executes commands locally.
3. `DEPLOYER_ORCHESTRATOR_URL` / `DEPLOYER_ORCHESTRATOR_SOCKET` for the full
   `/orchestrator/*` contract, with `x-deployer-control` from
   `DEPLOYER_CONTROL_TOKEN_FILE` on mutating procedures.
4. `DEPLOYER_API_URL` for client mode after setup. It is **not** used during
   onboarding; the API does not exist yet.
5. `DEPLOYER_REGISTRY_URL` only through Docker pulls; the CLI does not proxy
   registry traffic.

The downstream browser bridge (`DEPLOYER_SESSION_BIND=127.0.0.1:3010` or
`DEPLOYER_LOCAL_SESSION_SOCKET`) is **not** dialed by the hosted UI; the hosted
UI uses the relay. The bridge exists for a local UI/fallback and for the
CLI-served static UI.

**What is pulled online:** the release manifest names every image by digest.
The CLI resolves the refs, calls `DockerImages.ensurePresent(..., 'Always')`,
and starts the stack with `--no-build`. The setup image is pulled and retagged
to the Compose default name (§3.4). No source build, no `bun install`, no
`turbo`.

**What the operator configures online:** the node's public domain/prefix, the
database (external URL or platform-provisioned), the first admin, the edge
provider/tunnel, TLS, and registry credentials (`docker login`). None of these
belong in `DEPLOYER_*` env; they are wizard inputs (report 10) or Docker
credential-store state.

**What the operator does not configure:** the relay URL, the UI URL, the
registry, the image tags, the protocol version, or the orchestrator URL. Those
come from the release manifest and the CLI's defaults. Overriding them is an
explicit flag/env for staging, and `doctor` shows the override source.

### 3.7 Session/UI/orchestrator URL separation

| Variable                       | Who opens it         | Online                                                        | `compose-dev`                     | `compose-prod`                    | `native`                |
| ------------------------------ | -------------------- | ------------------------------------------------------------- | --------------------------------- | --------------------------------- | ----------------------- |
| `DEPLOYER_SETUP_URL`           | Browser              | hosted UI (`manifest.setupUrl`)                               | `http://setup.deployer.localhost` | `http://setup.deployer.localhost` | `http://127.0.0.1:3016` |
| `DEPLOYER_SETUP_CONTRACT_URL`  | CLI                  | `http://127.0.0.1:3100`                                       | `http://setup.deployer.localhost` | `http://setup.deployer.localhost` | `http://127.0.0.1:3100` |
| `DEPLOYER_SESSION_URL`         | CLI (browser bridge) | `http://127.0.0.1:3010` or `unset` (hosted UI uses the relay) | `http://127.0.0.1:3010`           | `http://127.0.0.1:3010`           | `http://127.0.0.1:3010` |
| `DEPLOYER_SESSION_BIND`        | CLI (browser bridge) | `127.0.0.1:3010` or a UDS                                     | same                              | same                              | same                    |
| `DEPLOYER_ORCHESTRATOR_URL`    | CLI (upstream)       | `http://127.0.0.1:3100`                                       | one of four (§A.1)                | one of four (§A.1)                | `http://127.0.0.1:3100` |
| `DEPLOYER_ORCHESTRATOR_SOCKET` | CLI (upstream)       | unset (URL)                                                   | optional UDS                      | optional UDS                      | optional UDS            |
| `DEPLOYER_API_URL`             | CLI                  | `https://api.<node-domain>` (post-setup)                      | `http://api.deployer.localhost`   | `http://api.deployer.localhost`   | `http://127.0.0.1:3007` |
| `DEPLOYER_RELAY_URL`           | CLI                  | `manifest.relayUrl` (`wss`)                                   | unset (direct)                    | unset (direct)                    | unset (direct)          |

The rule: **the browser URL, the downstream bridge and the upstream
orchestrator are three different things.** The hosted UI is a static origin;
the setup contract is the local orchestrator (or the setup proxy in Compose);
the downstream bridge is `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or a UDS; the
upstream is `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET` on the internal `3100`. A
single `DEPLOYER_SETUP_URL` used for all of them would make the CLI dial the
CDN and fail with a 404 on `/setup/state` — the exact class of bug
`api-address.ts:10-28` documents for `SETUP_API_URL`. A bridge on `3100` would
collide with the orchestrator; the bridge is `3010` or a UDS.

---

## 4. Contracts and schemas

### 4.1 `deployerEnvSchema` (CLI)

```ts
import zod from 'zod/v4'
import { booleanEnv } from './primitives'

/** OCI prefix, not a URL: `ghcr.io/acme/deployer`. A scheme is rejected. */
const ociPrefix = zod
    .string()
    .min(1)
    .refine((v) => !v.includes('://'), 'must be an OCI prefix, not a URL')

export const deployerEnvSchema = zod.object({
    // ── Mode / artifacts (same definitions as deployerModeEnv) ───────────
    DEPLOYER_ENV: zod.enum(['production', 'local']).default('production'),
    DEPLOYER_IMAGE_SOURCE: zod.enum(['registry', 'local-build']).optional(),
    DEPLOYER_LOCAL_STACK: zod
        .enum(['compose-prod', 'compose-dev', 'native'])
        .optional(),
    DEPLOYER_REGISTRY_URL: ociPrefix.optional(),
    DEPLOYER_RELEASE_VERSION: zod.string().min(1).optional(),
    DEPLOYER_RELEASE_MANIFEST_URL: zod.url().optional(),

    // ── Third-party pins the resolver must also know ─────────────────────
    DEPLOYER_TRAEFIK_IMAGE: zod.string().min(1).default('traefik:v3.6.10'),
    DEPLOYER_REDIS_IMAGE: zod.string().min(1).default('redis:7-alpine'),
    DEPLOYER_DOOR_IMAGE: zod.string().min(1).default('nginx:1.27-alpine'),
    DEPLOYER_CLOUDFLARED_IMAGE: zod
        .string()
        .min(1)
        .default('cloudflare/cloudflared:2025.10.0'),

    // ── Endpoints (CLI only) ─────────────────────────────────────────────
    DEPLOYER_ORCHESTRATOR_URL: zod.url().optional(),
    /** Wins over the URL when set. A 0600 Unix socket path. */
    DEPLOYER_ORCHESTRATOR_SOCKET: zod.string().min(1).optional(),
    /** Loopback port for the generated override; never a public bind. */
    DEPLOYER_ORCHESTRATOR_PORT: zod.coerce
        .number()
        .int()
        .min(1)
        .max(65535)
        .default(3100),
    DEPLOYER_SETUP_CONTRACT_URL: zod.url().optional(),
    DEPLOYER_SETUP_URL: zod.url().optional(),
    /** The downstream browser bridge, never the upstream orchestrator. */
    DEPLOYER_SESSION_URL: zod.url().optional(),
    DEPLOYER_SESSION_BIND: zod
        .string()
        .default('127.0.0.1:3010')
        .refine(
            (v) => !v.startsWith('0.0.0.0') && !v.endsWith(':3100'),
            'must be loopback or a Unix socket; never 0.0.0.0 or 3100'
        ),
    /** Optional UDS form of the downstream bridge; preferred over TCP. */
    DEPLOYER_LOCAL_SESSION_SOCKET: zod.string().min(1).optional(),
    DEPLOYER_API_URL: zod.url().optional(),
    DEPLOYER_RELAY_URL: zod
        .string()
        .regex(/^wss?:\/\//, 'must be a ws:// or wss:// URL')
        .optional(),

    // ── Auth / TLS ───────────────────────────────────────────────────────
    DEPLOYER_TOKEN: zod.string().min(1).optional(),
    DEPLOYER_TOKEN_FILE: zod.string().min(1).optional(),
    /** Local setup only: the claim the CLI presents as x-setup-claim. */
    DEPLOYER_CLAIM_TOKEN: zod.string().min(16).optional(),
    /** Upstream control auth: sent as x-deployer-control on mutations. */
    DEPLOYER_CONTROL_TOKEN: zod.string().min(1).optional(),
    DEPLOYER_CONTROL_TOKEN_FILE: zod.string().min(1).optional(),
    /** Downstream bridge auth; a different secret from the control token. */
    DEPLOYER_LOCAL_SESSION_TOKEN_FILE: zod.string().min(1).optional(),
    DEPLOYER_TLS_INSECURE: booleanEnv().default(false),
    DEPLOYER_CA_FILE: zod.string().min(1).optional(),

    // ── Version negotiation ──────────────────────────────────────────────
    DEPLOYER_PROTOCOL_VERSION: zod.coerce.number().int().positive().optional(),
    DEPLOYER_UI_VERSION: zod.string().min(1).optional(),

    // ── Local / UX ───────────────────────────────────────────────────────
    DEPLOYER_PROFILE: zod.string().default('default'),
    DEPLOYER_CONFIG_DIR: zod.string().optional(),
    /** Holds the control token, journal, generated override and bridge token. */
    DEPLOYER_STATE_DIR: zod.string().optional(),
    DEPLOYER_LOG_LEVEL: zod
        .enum(['debug', 'info', 'warn', 'error'])
        .default('info'),
    DEPLOYER_COMPOSE_PROJECT: zod.string().min(1).optional(),
    DEPLOYER_COMPOSE_FILE: zod.string().min(1).optional(),
})

export type DeployerEnv = zod.infer<typeof deployerEnvSchema>
```

In the implementation the four mode keys are spread from `deployerModeEnv`
rather than retyped; they are repeated above so the CLI-only additions are
visible. The per-image overrides are one shared `platformImageEnv` block (the
`DEPLOYER_*_IMAGE`/`NODE_AGENT_IMAGE`/`MANAGED_WEB_APP_IMAGE` keys
`apiEnvSchema` already has, plus `DEPLOYER_SETUP_IMAGE`/`DEPLOYER_DOC_IMAGE`),
spread into both schemas; they are not retyped in the CLI block above. Move
`booleanEnv`/`emptyableString` from `index.ts` into
`packages/config/env/src/primitives.ts` and re-export them, so `deployer.ts`
can use them without importing the barrel that spreads `deployer.ts` (a
cycle).

`DEPLOYER_TOKEN` is a **CLI-only** secret. It is read before the credentials
file and is never written to the profile. `DEPLOYER_TOKEN_FILE` follows the
existing `withSecretFiles` convention (`packages/environment/src/environment.ts:37-54`)
so a CI job can mount a file instead of exporting a token. The CLI must **not**
read `AUTH_SECRET`, `MANAGED_GLOBAL_DB_PASSWORD`, or `DEFAULT_ADMIN_PASSWORD`;
those never belong to the CLI's environment.

`DEPLOYER_CONTROL_TOKEN_FILE` is the **upstream** control secret: the CLI sends
it as `x-deployer-control` on mutating orchestrator procedures. It defaults to
`${DEPLOYER_STATE_DIR}/control-token`, is `0600`, and is rotated per CLI
process (report 03 §4.3/§19). The orchestrator must learn the expected value
from the same `0600` file (read-only mount) or from the session handshake; it
is **not** a second env secret and never goes in `.env`.
`DEPLOYER_LOCAL_SESSION_TOKEN_FILE` is the **downstream** bridge secret: a
per-process token a browser/local UI presents to the CLI bridge (report 13
§4.8). They are intentionally different secrets; never reuse one for the
other, and never put either in `.env` or the profile.

### 4.2 `apiEnvSchema` extension (orchestrator/tier)

Add only the shared subset and the image vars the orchestrator already
schedules:

```ts
// packages/config/env/src/index.ts — spread the same mode block.
export const apiEnvSchema = zod.object({
    ...deployerModeEnv,

    // Existing image keys stay the Compose-facing overrides.
    DEPLOYER_BFF_IMAGE: zod.string().optional(),
    DEPLOYER_SVC_ORCHESTRATOR_IMAGE: zod.string().optional(),
    DEPLOYER_SVC_HEALTH_IMAGE: zod.string().optional(),
    DEPLOYER_SVC_IDENTITY_IMAGE: zod.string().optional(),
    DEPLOYER_SVC_PROJECT_IMAGE: zod.string().optional(),
    DEPLOYER_SVC_FLEET_IMAGE: zod.string().optional(),
    DEPLOYER_SVC_RUNTIME_IMAGE: zod.string().optional(),
    NODE_AGENT_IMAGE: zod.string().optional(), // existing
    MANAGED_WEB_APP_IMAGE: zod.string().optional(), // existing

    // ... the rest of the current apiEnvSchema unchanged
})
```

**Do not add** `DEPLOYER_SETUP_URL`, `DEPLOYER_SETUP_CONTRACT_URL`,
`DEPLOYER_RELAY_URL`, `DEPLOYER_API_URL` (CLI meaning), `DEPLOYER_TOKEN`,
`DEPLOYER_SETUP_IMAGE`, `DEPLOYER_DOC_IMAGE`, or any CLI endpoint to
`apiEnvSchema`. The API tier has no reason to know the relay or the hosted UI;
adding them would make a server restart sensitive to a developer's shell. The
orchestrator reads the image tags the CLI resolved, not the manifest.

`DEPLOYER_IMAGE_SOURCE` is optional in `apiEnvSchema` on purpose: the
orchestrator consumes the resolved tags and does not re-resolve. If a future
server path must resolve artifacts, it calls the same shared resolver; it must
not add a second `registry`/`local-build` default in the schema.

### 4.3 `setupEnvSchema` extension

```ts
export const setupEnvSchema = z.object({
    DEPLOYER_ENV: z.enum(['production', 'local']).optional(),
    ORCHESTRATOR_URL: z.url(), // existing, required
    SETUP_API_URL: z.url(), // existing, required
    SETUP_CLAIM_TOKEN: z.preprocess(
        blankAsUndefined,
        z.string().min(16).optional()
    ),
    SETUP_PORT: z.preprocess(
        blankAsUndefined,
        z.coerce.number().int().min(1).max(65535).default(3016)
    ),
    NODE_ENV: z.enum(['development', 'production', 'test']),
    DEPLOYER_PREFIX: z.preprocess(blankAsUndefined, z.string().optional()),
})
```

`DEPLOYER_ENV=local` tells the setup app it is the local presentation (it may
show the "local stack" banner and must not print a hosted URL). It must not
read image tags (`apps/setup/AGENTS.md`).

Because the Compose files must not be edited, the setup app derives
`DEPLOYER_ENV` from `NODE_ENV` when it is absent:
`NODE_ENV === 'production' ? 'production' : 'local'`. The dev stack's
`NODE_ENV=development` yields `local`; the prod stack's `NODE_ENV=production`
yields `production`. In-container `DEPLOYER_ENV` is a **report label**, not the
artifact authority: the CLI resolves the images and passes the tags, so a
`compose-prod` stack built locally still runs the `:local` tags even though the
container reports `NODE_ENV=production`.

### 4.4 Resolved configuration types

```ts
export type ConfigSource =
    'flag' | 'env' | 'env-file' | 'profile' | 'manifest' | 'default'

export type OrchestratorTransport =
    'compose-network' | 'generated-override' | 'unix-socket' | 'native'

export type ResolvedDeployerConfig = {
    readonly env: 'production' | 'local'
    readonly imageSource: 'registry' | 'local-build'
    readonly localStack?: 'compose-prod' | 'compose-dev' | 'native'
    /** Which of the four upstream transports was selected, and why. */
    readonly orchestratorTransport: OrchestratorTransport
    readonly endpoints: {
        readonly orchestrator?: string
        readonly orchestratorSocket?: string
        readonly setupContract?: string
        readonly setupUi?: string
        /** The downstream browser bridge bind; never the upstream. */
        readonly sessionBind: string
        readonly sessionUrl?: string
        readonly api?: string
        readonly relay?: string
    }
    readonly security: {
        /** 0600 file; sent as x-deployer-control on mutating orchestrator calls. */
        readonly controlTokenFile?: string
        /** 0600 file; the downstream bridge token, a different secret. */
        readonly sessionTokenFile?: string
    }
    readonly protocol: { readonly cli: number; readonly ui?: string }
    readonly sources: Readonly<Record<string, ConfigSource>>
    readonly warnings: readonly ConfigWarning[]
}
```

`ResolvedDeployerConfig` is the input to every command. No command reads
`process.env` directly; the `DeployerEnv` service is yielded in the Effect
body, exactly like `EnvService` in the tier (`env.service.ts:21-55`).

### 4.5 `deployer doctor` report schema

```ts
export const doctorReportSchema = z.object({
    env: z.enum(['production', 'local']),
    imageSource: z.enum(['registry', 'local-build']),
    localStack: z.enum(['compose-prod', 'compose-dev', 'native']).optional(),
    orchestratorTransport: z
        .enum([
            'compose-network',
            'generated-override',
            'unix-socket',
            'native',
        ])
        .nullable(),
    controlToken: z.object({
        file: z.string(),
        present: z.boolean(),
    }),
    sessionBridge: z.object({
        bind: z.string(),
        socket: z.string().nullable(),
        tokenFile: z.string().nullable(),
    }),
    release: z
        .object({ version: z.string(), gitSha: z.string().optional() })
        .optional(),
    endpoints: z.array(
        z.object({
            name: z.string(),
            url: z.string(),
            source: z.enum([
                'flag',
                'env',
                'env-file',
                'profile',
                'manifest',
                'default',
            ]),
            reachable: z.boolean().nullable(),
            detail: z.string().optional(),
        })
    ),
    artifacts: z.array(
        z.object({
            key: z.string(),
            reference: z.string(),
            source: z.enum(['registry', 'local-build']),
            present: z.boolean(),
            pinned: z.boolean(),
        })
    ),
    protocol: z.object({
        cli: z.number(),
        ui: z.string().nullable(),
        compatible: z.boolean().nullable(),
    }),
    problems: z.array(
        z.object({
            code: z.string(),
            variable: z.string().optional(),
            message: z.string(),
            hint: z.string().optional(),
        })
    ),
})
```

`doctor --json` emits this shape; the text renderer is a projection of it.
The schema is local (not an oRPC contract): it describes a command output, not
a cross-process surface. It still uses Zod so `--json` is typed and tested.

### 4.6 Error codes

| Code                                          | Variable(s)                                                 | When                                                                                      | Exit |
| --------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---- |
| `DEPLOYER_ENV_INVALID`                        | `DEPLOYER_ENV`                                              | Not `production`/`local`                                                                  | 2    |
| `DEPLOYER_IMAGE_SOURCE_INVALID`               | `DEPLOYER_IMAGE_SOURCE`                                     | Not `registry`/`local-build`                                                              | 2    |
| `DEPLOYER_MODE_CONFLICT`                      | `DEPLOYER_ENV`, `DEPLOYER_IMAGE_SOURCE`                     | `production` + `local-build` without `--allow-local-build`                                | 2    |
| `DEPLOYER_REGISTRY_MISSING`                   | `DEPLOYER_REGISTRY_URL`                                     | `registry` source, no registry                                                            | 7    |
| `DEPLOYER_RELEASE_MISSING`                    | `DEPLOYER_RELEASE_VERSION`, `DEPLOYER_RELEASE_MANIFEST_URL` | `registry` source, no version/manifest                                                    | 7    |
| `DEPLOYER_RELAY_MISSING`                      | `DEPLOYER_RELAY_URL`                                        | `production` + online session, no relay                                                   | 7    |
| `DEPLOYER_SETUP_CONTRACT_MISSING`             | `DEPLOYER_SETUP_CONTRACT_URL`                               | Onboarding with no setup surface                                                          | 3    |
| `DEPLOYER_API_MISSING`                        | `DEPLOYER_API_URL`                                          | Client command, no flag/env/profile/credential                                            | 3    |
| `DEPLOYER_ORCHESTRATOR_UNREACHABLE`           | `DEPLOYER_ORCHESTRATOR_URL`, `DEPLOYER_ORCHESTRATOR_SOCKET` | The selected upstream transport does not answer                                           | 5    |
| `DEPLOYER_ORCHESTRATOR_TRANSPORT_UNAVAILABLE` | all four                                                    | No transport can be selected (not in compose network, no override, no socket, not native) | 5    |
| `DEPLOYER_CONTROL_TOKEN_MISSING`              | `DEPLOYER_CONTROL_TOKEN_FILE`                               | A mutating orchestrator procedure is called without `x-deployer-control`                  | 6    |
| `DEPLOYER_CONTROL_TOKEN_INVALID`              | `DEPLOYER_CONTROL_TOKEN_FILE`                               | The orchestrator rejects the control token                                                | 6    |
| `DEPLOYER_SESSION_BIND_INVALID`               | `DEPLOYER_SESSION_BIND`                                     | `0.0.0.0` or `3100`; the bridge must be loopback/UDS                                      | 2    |
| `DEPLOYER_SESSION_SOCKET_INSECURE`            | `DEPLOYER_LOCAL_SESSION_SOCKET`                             | Socket is not `0600`/owned by the operator                                                | 2    |
| `DEPLOYER_SETUP_UNREACHABLE`                  | `DEPLOYER_SETUP_CONTRACT_URL`                               | Setup proxy/orchestrator not answering                                                    | 5    |
| `DEPLOYER_PROTOCOL_MISMATCH`                  | `DEPLOYER_PROTOCOL_VERSION`, `DEPLOYER_UI_VERSION`          | `negotiate()` fails                                                                       | 7    |
| `DEPLOYER_TLS_INSECURE_REFUSED`               | `DEPLOYER_TLS_INSECURE`                                     | `production` + `true`                                                                     | 2    |
| `DEPLOYER_IMAGE_MISSING`                      | image ref                                                   | `local-build` or `registry`, image absent and build/pull not allowed                      | 7    |
| `DEPLOYER_ENV_FILE_REFUSED`                   | `DEPLOYER_ENV`                                              | `.env` load attempted in `production` without `--env-file`                                | 2    |
| `DEPLOYER_CLAIM_REQUIRED`                     | `SETUP_CLAIM_TOKEN`                                         | Local setup mutation without a claim                                                      | 6    |

Use the existing `DomainError` catalog for the CLI commands (report 02 owns the
exact class); these codes are the `code` values the host maps to exit codes.
`EnvironmentInvalid` (`packages/environment/src/errors.ts:1-16`) remains the
schema-parse error for boot; these are the _resolved_ configuration errors.

---

## 5. Stack alignment — every URL is an oRPC origin

This section implements the binding contract in
[`00-stack-alignment.md`](./00-stack-alignment.md). The env contract does not
introduce a transport; it only supplies origins.

### 5.1 URL → contract → client

| Env variable                                                 | Contract package                                                                                                                                           | Server                                               | Client                                                                                                                                        | Streaming                                                                                                                        |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_SETUP_CONTRACT_URL`                                | `@deployer/bff-contracts` / `setupAppContract` (`packages/contracts/bff/modules/setup/app.contract.ts:161-163`, `prefix: '/setup'`)                        | Orchestrator `:3100` (or the setup proxy in Compose) | `createORPCClient` + `OpenAPILink`; `createEffectClient` inside commands                                                                      | `getInitializeStream` is `.observable(setupStreamEventSchema)` (`:303`); consume with `StreamLinkPlugin`/`ObservableLinkPlugin`. |
| `DEPLOYER_ORCHESTRATOR_URL` / `DEPLOYER_ORCHESTRATOR_SOCKET` | `@deployer/orchestrator-contracts` / `orchestratorContract` (`index.ts:164-271`)                                                                           | Orchestrator `:3100` (HTTP or `0600` UDS)            | `OpenAPILink` (HTTP) or a UDS `fetch` dispatcher + `createEffectClient`; `x-deployer-control` from `DEPLOYER_CONTROL_TOKEN_FILE` on mutations | `status`/`services` are unary; no custom stream.                                                                                 |
| `DEPLOYER_API_URL`                                           | Composed BFF contract (`@deployer/bff-contracts` + service contracts; report 04 owns the map)                                                              | BFF `:3007` / `:3005`                                | `ServiceClientRegistry`/`BaseClient` with `resolveOrigin`, or `OpenAPILink`                                                                   | `observable()` procedures already exist (e.g. `packages/contracts/bff/modules/service-observability.ts:180-204`).                |
| `DEPLOYER_RELAY_URL`                                         | New configurator/tunnel contract under `packages/contracts/<domain>` (report 06/07/08 owns the name), built from `@deployer/configurator-protocol` schemas | Relay (hosted)                                       | `RPCLink` from `@orpc/client/websocket`, `createEffectClient`                                                                                 | Commands are unary; events are oRPC event iterators over the WS RPC link.                                                        |
| `DEPLOYER_SETUP_URL`                                         | None — static UI                                                                                                                                           | Hosted CDN                                           | Browser `fetch` for assets only                                                                                                               | n/a                                                                                                                              |

**No procedure paths in env.** The URL is an origin; the contract owns the
path (`/setup/state`, `/orchestrator/gate`). A config value like
`DEPLOYER_SETUP_CONTRACT_URL=https://host/setup/state` is rejected: a trailing
path on a contract origin is the same class of bug `api-address.ts:44-81` fixes
for `SETUP_API_URL`. A socket path (`DEPLOYER_ORCHESTRATOR_SOCKET`) is passed to
the link's `connect` function, never appended to a URL.

`DEPLOYER_SESSION_BIND` / `DEPLOYER_LOCAL_SESSION_SOCKET` is the CLI's **own
downstream bridge**, not a platform contract origin; the CLI serves the session
contract there. It is not a row in this table because the CLI is the server,
not the client. The hosted UI never calls it.

### 5.2 What the CLI must reuse

| Concern           | Reuse                                                                                                                                 | Do not                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| HTTP unary        | `createORPCClient` + `OpenAPILink`; `ServiceClient.effectClientFor` (`service-client.ts:180-202`)                                     | Hand-rolled `fetch` + `JSON.parse` (current `apps/cli/src/api.ts:35-93`).                            |
| Deadlines/retries | `ServiceClientRegistry` + `makeServiceFetch`/`withServiceDeadline` (`packages/service-client/src/transport/*`)                        | A new retry loop or `AbortSignal.timeout` in each command.                                           |
| WebSocket         | `RPCHandler` (`mesh-websocket.ts:110-120`) / `RPCLink` (`websocket-link.ts:91-104`), `openWebSocketConnection`, `attachMeshWebSocket` | `new WebSocket` + `onmessage` switch; `socket.io`; custom JSON frames.                               |
| Streaming         | `eventIterator`/`observable()`/`streamed()` + `StreamLinkPlugin`/`ObservableLinkPlugin` (`packages/transport/orpc/src/observable/**`) | A second SSE parser (the current `apps/setup` SSE parser is to be deleted at cutover, report 05/14). |
| Errors            | `standardDomainErrorContracts`, `catchDomainErrors`, `domainErrorInterceptor`                                                         | Stringly-typed `{ error: "..." }` responses.                                                         |
| Command execution | `EffectHost.runPromise` + `Effect.gen` (`00-stack-alignment.md:32-60`)                                                                | An `async` command body, a second DI container, a `make*` factory.                                   |

### 5.3 The relay and the tunnel

The stack-alignment document is explicit: the relay and CLI tunnel are
**oRPC RPC peers over one persistent WebSocket**, not custom frames
(`00-stack-alignment.md:85-121`). The env contract therefore exposes exactly
one origin, `DEPLOYER_RELAY_URL`, and no frame format, session path, or
credential. The relay's contract is a separate router (report 07), built from
the same `@deployer/configurator-protocol` payloads (`ConfiguratorCommand`,
`ConfiguratorEvent`, `PROTOCOL_VERSION`) so the browser UI, the CLI and the
relay do not duplicate Zod schemas.

The security constraint "the relay routes opaque frames" is implemented by the
contract shape, not by a second transport: the relay's session procedure takes
an **opaque payload** (the serialized configurator frame) and routes it by
session; it does not interpret `configuration.*`. That satisfies both the
oRPC-peers rule and the relay-can't-read-secrets rule. Report 07 owns the
procedure names; this report owns only the origin and the no-new-transport
rule.

### 5.4 What the env contract must not do

- It must not encode a procedure path, a session ID, a claim token, or a
  tunnel credential.
- It must not become a second API client: `DEPLOYER_API_URL` is passed to
  `resolveOrigin`, not used to build a URL string in a command.
- It must not select a transport. `https`/`wss` are validated for the role,
  but the link is chosen by the contract (HTTP vs WS), not by an env flag.
- It must not add a transport library. There is no `socket.io`, no `graphql-ws`,
  no raw `ws` switch, no `EventSource` wrapper.

---

## 6. Module and file layout

| Path                                                                                       | What                                                                                                                                                                                                                                                       | Phase |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `packages/config/env/src/deployer.ts`                                                      | `deployerModeEnv` + `deployerEnvSchema` + `DeployerEnv` type. The single source of the mode/artifact keys.                                                                                                                                                 | 1     |
| `packages/config/env/src/index.ts`                                                         | Spread `...deployerModeEnv` into `apiEnvSchema`; export `deployerEnvSchema`; `DEPLOYER_SETUP_IMAGE`/`DEPLOYER_DOC_IMAGE` stay in `deployerEnvSchema`. In-process provisioning needs no install image. | 1     |
| `packages/config/env/src/relay.ts`                                                         | `relayEnvSchema` (report 07 owns the keys).                                                                                                                                                                                                                | 2     |
| `apps/cli/src/config/env.ts`                                                               | `DeployerEnvService` (`Context.Service` with `static readonly live`), `Environment.validate(deployerEnvSchema, source)`; no direct `process.env` elsewhere.                                                                                                | 1     |
| `apps/cli/src/config/profile.ts`                                                           | Read/write `$XDG_CONFIG_HOME/deployer/config.json` (`0600`); no secrets.                                                                                                                                                                                   | 1     |
| `apps/cli/src/config/resolve.ts`                                                           | Pure `resolveDeployerConfig({ flags, env, profile, cwd, hostname })`; implements flag > env > profile > default; returns `sources`.                                                                                                                        | 1     |
| `apps/cli/src/artifacts/resolver.ts`                                                       | `ArtifactResolver` `Context.Service`; registry vs local-build; returns `ArtifactPlan`.                                                                                                                                                                     | 1     |
| `apps/cli/src/artifacts/compose.ts`                                                        | Builds the `docker compose` argv/env from `ArtifactPlan`; never writes a Compose file.                                                                                                                                                                     | 1     |
| `apps/cli/src/artifacts/images.ts`                                                         | `DockerImages.ensurePresent`/`exists`/`tag` wrappers (`@deployer/docker`); no raw `docker` for images.                                                                                                                                                     | 1     |
| `apps/cli/src/clients/registry.ts`                                                         | `ServiceClientRegistry` with `resolveOrigin` from `ResolvedDeployerConfig`.                                                                                                                                                                                | 1     |
| `apps/cli/src/clients/setup.client.ts`                                                     | `BaseClient<typeof setupAppContract>`; origin = `DEPLOYER_SETUP_CONTRACT_URL`.                                                                                                                                                                             | 1     |
| `apps/cli/src/clients/orchestrator.client.ts`                                              | `BaseClient<typeof orchestratorContract>`; origin = `DEPLOYER_ORCHESTRATOR_URL` or the UDS from `DEPLOYER_ORCHESTRATOR_SOCKET`; sends `x-deployer-control` on mutations.                                                                                   | 1     |
| `apps/cli/src/orchestrator/transport.ts`                                                   | `OrchestratorTransport` `Context.Service`; selects socket > URL > compose network > generated override > native; returns `{ transport, url?, socket? }`.                                                                                                   | 1     |
| `apps/cli/src/orchestrator/control-token.ts`                                               | Reads `DEPLOYER_CONTROL_TOKEN_FILE` (`0600`) or `DEPLOYER_CONTROL_TOKEN`; never logs it; attaches `x-deployer-control`.                                                                                                                                    | 1     |
| `apps/cli/src/compose/override.ts`                                                         | Writes the **additive, untracked** loopback override for the generated-override transport; deletes it on exit; never edits the tracked file.                                                                                                               | 1     |
| `apps/cli/src/clients/api.client.ts`                                                       | `BaseClient<typeof bffContract>` (or the composed router); origin = `DEPLOYER_API_URL`.                                                                                                                                                                    | 1     |
| `apps/cli/src/session/bridge.ts`                                                           | Downstream browser bridge (report 09 owns the `Channel`); binds `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET`; never `3100`.                                                                                                   | 2     |
| `apps/cli/src/session/token.ts`                                                            | Per-process bridge token (`DEPLOYER_LOCAL_SESSION_TOKEN_FILE`, `0600`); a different secret from the control token.                                                                                                                                         | 2     |
| `apps/cli/src/doctor/checks/env.ts`                                                        | Mode/artifact/endpoint/protocol checks; renders `doctorReportSchema`.                                                                                                                                                                                      | 1     |
| `apps/cli/src/doctor/render.ts`                                                            | Text renderer; never prints secrets; `--json` emits the schema.                                                                                                                                                                                            | 1     |
| `apps/setup/src/lib/env.ts`                                                                | Add `DEPLOYER_ENV`; keep the six keys; no image tags.                                                                                                                                                                                                      | 1     |
| `apps/setup/src/lib/server/boot.ts`                                                        | Print the local/hosted label from `DEPLOYER_ENV`; do not print a hosted URL in local mode.                                                                                                                                                                 | 1     |
| `apps/api/tier/orchestrator/src/modules/provisioning/services-tier-provisioner.service.ts` | Read the resolved image keys from `EnvService`; no new resolver in the orchestrator.                                                                                                                                                                       | 2     |
| `infra/docker/compose/docker-compose.prod.yml`                                             | **No edit in this phase.** Future (online): publish `127.0.0.1:3100:3100` on `svc-orchestrator`; add `image:` to the setup service.                                                                                                                        | 4     |
| `.env.example` / `.env.prod.example` / `.env.template`                                     | **No edit in this phase.** Future: add `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE` comments only; the CLI does not use these files.                                                                                                                             | 4     |
| `scripts/install.sh` / `scripts/upgrade.sh`                                                | **No edit in this phase.** Future: delegate to `deployer start`/`upgrade`; migrate `DEPLOYER_WEB_IMAGE` to `MANAGED_WEB_APP_IMAGE`.                                                                                                                        | 4     |

**Naming rule:** the CLI's environment service is `DeployerEnv`, not
`EnvService`. `EnvService` is the API tier's token
(`apps/api/shared/src/config/env/env.service.ts:21-23`); reusing the token in a
different Nest context would be the same class of mistake as importing a
contract twice. The schema is shared; the token is per app.

---

## 7. Configuration/env — the complete table

### 7.1 Core mode and artifact variables

Legend: **owner** `CLI` / `API` (orchestrator+tier) / `SETUP` / `RELAY` /
`COMPOSE`; **req** `yes` = must resolve to a value, `yes*` = default exists,
`no` = optional; **secret** = never printed/stored in the profile.

| Variable                          | Default (online)                               | Local dev value                                            | Owner                      | Req                    | Secret | Mapped to                                             |
| --------------------------------- | ---------------------------------------------- | ---------------------------------------------------------- | -------------------------- | ---------------------- | ------ | ----------------------------------------------------- |
| `DEPLOYER_ENV`                    | `production`                                   | `local`                                                    | CLI + API + SETUP          | yes*                   | no     | `deployerEnvSchema`, `apiEnvSchema`, `setupEnvSchema` |
| `DEPLOYER_IMAGE_SOURCE`           | `registry` (derived)                           | `local-build` (derived)                                    | CLI + API                  | yes*                   | no     | `deployerEnvSchema`, `apiEnvSchema`                   |
| `DEPLOYER_LOCAL_STACK`            | — (ignored)                                    | `compose-dev` (`dev:cli`) / `compose-prod` / `native`      | CLI                        | no                     | no     | `deployerEnvSchema`                                   |
| `DEPLOYER_REGISTRY_URL`           | `ghcr.io/<owner>/<repo>` (manifest `registry`) | unset (local-build) or `ghcr.io/...` (registry-into-local) | CLI + API                  | yes (registry)         | no     | `deployerEnvSchema`, `apiEnvSchema`                   |
| `DEPLOYER_RELEASE_VERSION`        | manifest `version`                             | `local` (not used)                                         | CLI + API                  | yes (registry)         | no     | `deployerEnvSchema`, `apiEnvSchema`                   |
| `DEPLOYER_RELEASE_MANIFEST_URL`   | hosted manifest URL                            | unset                                                      | CLI                        | no (default URL)       | no     | `deployerEnvSchema`                                   |
| `DEPLOYER_PROTOCOL_VERSION`       | `PROTOCOL_VERSION` (`1` today)                 | same                                                       | CLI + RELAY                | no                     | no     | `deployerEnvSchema`                                   |
| `DEPLOYER_UI_VERSION`             | manifest `uiVersion`                           | `local`                                                    | CLI                        | no                     | no     | `deployerEnvSchema`                                   |
| `DEPLOYER_BFF_IMAGE`              | `<registry>/svc-bff@sha256:…`                  | `deployer-svc-bff:local`                                   | API (schedules)            | yes                    | no     | `apiEnvSchema`                                        |
| `DEPLOYER_SVC_ORCHESTRATOR_IMAGE` | `<registry>/svc-orchestrator@sha256:…`         | `deployer-svc-orchestrator:local`                          | API (schedules)            | yes                    | no     | `apiEnvSchema`                                        |
| `DEPLOYER_SVC_HEALTH_IMAGE`       | `<registry>/svc-health@sha256:…`               | `deployer-svc-health:local`                                | API                        | yes                    | no     | `apiEnvSchema`                                        |
| `DEPLOYER_SVC_IDENTITY_IMAGE`     | `<registry>/svc-identity@sha256:…`             | `deployer-svc-identity:local`                              | API                        | yes                    | no     | `apiEnvSchema`                                        |
| `DEPLOYER_SVC_PROJECT_IMAGE`      | `<registry>/svc-project@sha256:…`              | `deployer-svc-project:local`                               | API                        | yes                    | no     | `apiEnvSchema`                                        |
| `DEPLOYER_SVC_FLEET_IMAGE`        | `<registry>/svc-fleet@sha256:…`                | `deployer-svc-fleet:local`                                 | API                        | yes                    | no     | `apiEnvSchema`                                        |
| `DEPLOYER_SVC_RUNTIME_IMAGE`      | `<registry>/svc-runtime@sha256:…`              | `deployer-svc-runtime:local`                               | API                        | yes                    | no     | `apiEnvSchema`                                        |
| `DEPLOYER_SETUP_IMAGE`            | `<registry>/setup@sha256:…`                    | `deployer-setup:local`                                     | CLI/installer (pull/retag) | yes (registry)         | no     | `deployerEnvSchema` only                              |
| `NODE_AGENT_IMAGE`                | `<registry>/svc-node-agent@sha256:…`           | `deployer-svc-node-agent:local`                            | API/agent                  | yes                    | no     | `apiEnvSchema`                                        |
| `MANAGED_WEB_APP_IMAGE`           | `<registry>/web@sha256:…`                      | `deployer-web:local`                                       | API                        | no                     | no     | `apiEnvSchema`                                        |
| `DEPLOYER_DOC_IMAGE`              | `<registry>/doc@sha256:…`                      | `deployer-doc:local`                                       | COMPOSE                    | no                     | no     | `deployerEnvSchema` + Compose                         |
| `DEPLOYER_TRAEFIK_IMAGE`          | `traefik:v3.6.10`                              | same                                                       | API                        | no*                    | no     | `deployerEnvSchema` + `apiEnvSchema`                  |
| `DEPLOYER_REDIS_IMAGE`            | `redis:7-alpine`                               | same                                                       | API                        | no*                    | no     | `deployerEnvSchema` + `apiEnvSchema`                  |
| `DEPLOYER_DOOR_IMAGE`             | `nginx:1.27-alpine`                            | same                                                       | API/agent                  | no*                    | no     | `deployerEnvSchema` + `apiEnvSchema`                  |
| `DEPLOYER_CLOUDFLARED_IMAGE`      | `cloudflare/cloudflared:2025.10.0`             | same                                                       | API/fleet                  | no*                    | no     | `deployerEnvSchema` + `apiEnvSchema`                  |

### 7.2 CLI endpoint, auth, and UX variables

| Variable                            | Default (online)                                            | Local dev value                                                                                                                 | Owner     | Req             | Secret  | Mapped to                         |
| ----------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------- | --------------- | ------- | --------------------------------- |
| `DEPLOYER_ORCHESTRATOR_URL`         | `http://127.0.0.1:3100`                                     | one of four (§A.1): compose network, generated override, or native loopback                                                     | CLI       | yes*            | no      | `deployerEnvSchema`               |
| `DEPLOYER_ORCHESTRATOR_SOCKET`      | unset (URL)                                                 | optional `0600` UDS; wins over the URL                                                                                          | CLI       | no              | no      | `deployerEnvSchema`               |
| `DEPLOYER_ORCHESTRATOR_PORT`        | `3100`                                                      | `3100` (generated override loopback port)                                                                                       | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_SETUP_CONTRACT_URL`       | `http://127.0.0.1:3100`                                     | `http://setup.deployer.localhost` (`compose-*`) / `http://127.0.0.1:3100` (`native`)                                            | CLI       | yes             | no      | `deployerEnvSchema`               |
| `DEPLOYER_SETUP_URL`                | manifest `setupUrl` (hosted)                                | `http://setup.deployer.localhost` / `http://127.0.0.1:3016`                                                                     | CLI       | yes             | no      | `deployerEnvSchema`               |
| `DEPLOYER_SESSION_URL`              | `http://127.0.0.1:3010` or unset (hosted UI uses the relay) | `http://127.0.0.1:3010` (downstream bridge)                                                                                     | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_SESSION_BIND`             | `127.0.0.1:3010` (or UDS)                                   | same; the downstream browser bridge                                                                                             | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_LOCAL_SESSION_SOCKET`     | unset                                                       | optional `0600` UDS; preferred over TCP                                                                                         | CLI       | no              | no      | `deployerEnvSchema`               |
| `DEPLOYER_LOCAL_SESSION_TOKEN_FILE` | unset                                                       | `$XDG_RUNTIME_DIR/deployer/session.token` (`0600`)                                                                              | CLI       | no              | **yes** | `deployerEnvSchema`               |
| `DEPLOYER_CONTROL_TOKEN`            | unset                                                       | unset (prefer the file)                                                                                                         | CLI       | no              | **yes** | `deployerEnvSchema`               |
| `DEPLOYER_CONTROL_TOKEN_FILE`       | `${DEPLOYER_STATE_DIR}/control-token`                       | same (`0600`)                                                                                                                   | CLI       | yes (mutations) | **yes** | `deployerEnvSchema`               |
| `DEPLOYER_API_URL`                  | unset → credentials `apiUrl` → `https://api.<node-domain>`  | `http://api.deployer.localhost` (`compose-dev`/`compose-prod`) / `http://127.0.0.1:3007` (`native`)                              | CLI       | no              | no      | `deployerEnvSchema` (CLI meaning) |
| `DEPLOYER_RELAY_URL`                | manifest `relayUrl` (`wss`)                                 | unset (direct) / `ws://127.0.0.1:8787` (optional local relay)                                                                   | CLI       | yes (online)    | no      | `deployerEnvSchema`               |
| `DEPLOYER_TOKEN`                    | unset (device flow)                                         | unset                                                                                                                           | CLI       | no              | **yes** | `deployerEnvSchema`               |
| `DEPLOYER_TOKEN_FILE`               | unset                                                       | unset                                                                                                                           | CLI       | no              | **yes** | `deployerEnvSchema`               |
| `DEPLOYER_CLAIM_TOKEN`              | unset (per-session claim)                                   | same value as `SETUP_CLAIM_TOKEN`                                                                                               | CLI/SETUP | no              | **yes** | `deployerEnvSchema`               |
| `DEPLOYER_TLS_INSECURE`             | `false`                                                     | `false` (true only for a self-signed local cert)                                                                                | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_CA_FILE`                  | unset                                                       | optional local CA                                                                                                               | CLI       | no              | no      | `deployerEnvSchema`               |
| `DEPLOYER_PROFILE`                  | `default`                                                   | `local`                                                                                                                         | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_CONFIG_DIR`               | `$XDG_CONFIG_HOME/deployer`                                 | same                                                                                                                            | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_STATE_DIR`                | `$XDG_STATE_HOME/deployer` or `~/.local/state/deployer`     | same                                                                                                                            | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_LOG_LEVEL`                | `info`                                                      | `debug`                                                                                                                         | CLI       | no*             | no      | `deployerEnvSchema`               |
| `DEPLOYER_COMPOSE_PROJECT`          | unset                                                       | `nextjs-nestjs` (from `.env`)                                                                                                   | CLI       | no              | no      | `deployerEnvSchema`               |
| `DEPLOYER_COMPOSE_FILE`             | unset                                                       | `infra/docker/compose/docker-compose.dev.yml`                                                                                   | CLI       | no              | no      | `deployerEnvSchema`               |

The `https://api.<node-domain>` value is derived from the node's configured
public identity (`node_config` / `DEPLOYER_PREFIX` + `AUTH_BASE_DOMAIN`), not
from a hardcoded domain and not from `DEPLOYER_API_URL` itself. The CLI never
invents the node's domain; it reads it or fails with `DEPLOYER_API_MISSING`.

### 7.3 Existing server/Compose wiring (unchanged; not CLI)

These keep their current names and meanings. They are listed so nobody
"migrates" them into the CLI contract by mistake.

| Variable                                         | Online                                | Local dev                                          | Owner              | Why it is not the CLI's                                                                                                                                                                                                   |
| ------------------------------------------------ | ------------------------------------- | -------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORCHESTRATOR_URL`                               | `http://svc-orchestrator:3100`        | same (`common/api/...:270-272`)                    | COMPOSE/tier       | It is the **in-container gate URL** (`waitForGate`). The CLI uses `DEPLOYER_ORCHESTRATOR_URL`/`DEPLOYER_ORCHESTRATOR_SOCKET`. Do not alias them; one is DNS inside the network, the other is a host-reachable URL/socket. |
| `SETUP_API_URL`                                  | `http://svc-bff:3005`                 | `http://bff:3007` (`common/setup/...dev.yml:37`)   | SETUP/orchestrator | It is where the **orchestrator forwards** `/setup/*`, not the CLI's API.                                                                                                                                                  |
| `SETUP_MODE`                                     | `prod`                                | `dev` (`docker-compose.services.dev.yml:149`)      | SETUP/orchestrator | Derived from the stack; not an operator mode.                                                                                                                                                                             |
| `SETUP_CLAIM_TOKEN`                              | unset (CLI session claim)             | generated in `.env` (`scripts/install.sh:256-257`) | SETUP              | Local edge token only. Online the CLI mints a per-session claim.                                                                                                                                                          |
| `SETUP_DATABASE_URL`                             | optional (unattended)                 | optional                                           | API/orchestrator   | Bootstrap secret; wizard owns the normal path.                                                                                                                                                                            |
| `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` | optional                              | optional                                           | API/orchestrator   | Bootstrap; password is a secret.                                                                                                                                                                                          |
| `AUTH_SECRET`                                    | generated by installer                | dev literal                                        | all                | Secret; never the CLI's.                                                                                                                                                                                                  |
| `MANAGED_GLOBAL_DB_PASSWORD`                     | generated                             | `deployer` (dev)                                   | API/DB             | Secret; `_FILE` supported.                                                                                                                                                                                                |
| `DEPLOYER_PREFIX`                                | `''`                                  | `''`                                               | all                | Public identity, not a mode.                                                                                                                                                                                              |
| `AUTH_BASE_DOMAIN`                               | `.deployer.example.com`               | `.deployer.localhost`                              | all                | Public identity.                                                                                                                                                                                                          |
| `NODE_AGENT_SOCKET`                              | `/run/deployer-node/agent.sock`       | same                                               | API/agent          | Mount contract.                                                                                                                                                                                                           |
| `NODE_AGENT_ADMIN_SOCKET`                        | `/run/deployer-node-admin/admin.sock` | same                                               | API/agent          | Mount contract.                                                                                                                                                                                                           |
| `NODE_AGENT_SWARM_MODE`                          | `true`                                | `false` (Compose)                                  | API/agent          | Owner of the agent container.                                                                                                                                                                                             |
| `NODE_AGENT_ALLOW_FLOATING_IMAGES`               | `false`                               | `true` (dev only)                                  | API/agent          | Development override; refused in production.                                                                                                                                                                              |
| `PREFLIGHT_WAIT_MS`                              | `60000`                               | `1800000` (`common/api/...:116`)                   | tier               | Readiness budget; not a mode.                                                                                                                                                                                             |
| `COMPOSE_PROJECT_NAME`                           | `deployer`                            | `nextjs-nestjs`                                    | COMPOSE            | Compose naming; the CLI reads it for `compose` commands.                                                                                                                                                                  |
| `COMPOSE_PROFILES`                               | `all`                                 | `all`                                              | COMPOSE            | Compose profile selection.                                                                                                                                                                                                |

### 7.4 `.env` vs process env vs config file vs Docker secrets

| Mechanism                        | Where it lives                            | Who reads it                                  | Precedence                  | Secrets allowed                                                  | Rules                                                                                                                                                                                                                                                            |
| -------------------------------- | ----------------------------------------- | --------------------------------------------- | --------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CLI flag**                     | command line                              | CLI                                           | 1 (highest)                 | `--token`? **No**                                                | Per-run only; never persisted; `--token` is discouraged (use `DEPLOYER_TOKEN_FILE`).                                                                                                                                                                             |
| **Process env**                  | shell/CI/container                        | CLI, apps                                     | 2                           | `DEPLOYER_TOKEN`, `AUTH_SECRET`, DB password                     | In a container, Compose injects it; on the host, the shell.                                                                                                                                                                                                      |
| **`.env`**                       | repo root / `--env-file`                  | Compose always; CLI only in local or explicit | 2b (below process env)      | `AUTH_SECRET`, `MANAGED_GLOBAL_DB_PASSWORD`, `SETUP_CLAIM_TOKEN` | `install.sh` creates it `0600` and never rewrites it (`scripts/install.sh:228-270`); gitignored (`.gitignore:64`). The CLI refuses it in production unless `--env-file` is explicit.                                                                             |
| **Profile**                      | `~/.config/deployer/config.json`          | CLI                                           | 3                           | **No**                                                           | Non-secret endpoints/mode; `0600` because topology is sensitive.                                                                                                                                                                                                 |
| **Credentials**                  | `~/.config/deployer/credentials.json`     | CLI                                           | 3 (API URL/token)           | **Yes** (token/cookie)                                           | `0600` (existing, `credentials.ts:53-64`); never copied into the profile.                                                                                                                                                                                        |
| **CLI file secret (upstream)**   | `${DEPLOYER_STATE_DIR}/control-token`     | CLI → orchestrator                            | auth (not value precedence) | **Yes**                                                          | `0600`; sent as `x-deployer-control` on mutating procedures; rotated per process; never `.env`/profile. Missing = `DEPLOYER_CONTROL_TOKEN_MISSING`.                                                                                                              |
| **CLI file secret (downstream)** | `$XDG_RUNTIME_DIR/deployer/session.token` | browser/local UI → CLI bridge                 | auth                        | **Yes**                                                          | `0600`; a per-process bridge token, **not** the control token; `Authorization`/cookie, no query string; never `.env`.                                                                                                                                            |
| **Docker secret**                | `/run/secrets/<name>`                     | container app via `withSecretFiles`           | 2 (replaces the env value)  | **Yes**                                                          | `<KEY>_FILE` (e.g. `AUTH_SECRET_FILE`, `MANAGED_GLOBAL_DB_PASSWORD_FILE`); a missing file throws at boot (`environment.ts:37-54`). The CLI never reads `_FILE` except `DEPLOYER_TOKEN_FILE`, `DEPLOYER_CONTROL_TOKEN_FILE`, `DEPLOYER_LOCAL_SESSION_TOKEN_FILE`. |

**Why not a single `.env` for everything:** the install's `.env` is a Compose
interpolation file and a bootstrap secret store. The CLI's profile is a user
preference with no secrets. Mixing them is how a `docker compose` variable
(`SETUP_API_URL`) gets mistaken for a CLI endpoint, which is exactly C2.

---

## 8. End-to-end flows

### 8.1 Online first run (`DEPLOYER_ENV=production`)

1. Operator installs the CLI (or runs the install script that places it).
2. `deployer start` resolves `DEPLOYER_ENV=production` (source `default`),
   `DEPLOYER_IMAGE_SOURCE=registry`, and the release manifest.
3. `ArtifactResolver` validates `DEPLOYER_REGISTRY_URL` + manifest, pulls every
   image by digest (`DockerImages.ensurePresent`), retags the setup image to
   the Compose name, and starts `docker-compose.prod.yml` with `--no-build`.
4. `svc-orchestrator` boots on `:3100`; setup boots on `:3016`; the gate opens.
5. The CLI selects an upstream transport (§3.5): `DEPLOYER_ORCHESTRATOR_SOCKET`
   if set, else `DEPLOYER_ORCHESTRATOR_URL` (loopback publish or native), else
   the generated override or the compose network. It reads
   `/setup/state`/`/setup/node-status` and sends `x-deployer-control` from
   `DEPLOYER_CONTROL_TOKEN_FILE` on mutating procedures.
6. The CLI creates a relay session through the relay contract, gets
   `browserUrl` + `cliTunnelUrl` + a per-session credential, dials the relay
   outbound with `RPCLink`, and prints `DEPLOYER_SETUP_URL` + the session path.
7. The browser opens the hosted UI, pairs, and sends `configuration.update`.
8. The CLI validates locally against the engine and returns
   `configuration.validation`; `implementation.start` calls the orchestrator's
   existing install/handover (no second state machine).
9. Progress is an oRPC event iterator; the CLI forwards it to the relay; the UI
   renders it. No custom SSE framing.
10. The orchestrator writes `node_config`, hands over, and withdraws setup; the
    CLI prints `DEPLOYER_API_URL` / the dashboard URL. `deployer status` reads
    `node_config` and reports `HEALTHY`.

### 8.2 Local dev first run (`DEPLOYER_ENV=local`, `compose-dev`)

1. `bun run dev` starts the Compose dev stack (watch).
2. `bun run dev:cli -- start` resolves `local` + `local-build` +
   `compose-dev`.
3. Endpoints: setup UI `http://setup.deployer.localhost`, setup contract the
   same origin, API `http://api.deployer.localhost`, no relay.
4. The CLI selects an upstream transport (§3.5): for a host CLI on
   `compose-dev` it uses the generated loopback override or a UDS; inside the
   compose network it dials `svc-orchestrator:3100`; native uses
   `127.0.0.1:3100`. It checks `svc-orchestrator` health and `setup-dev` is
   **running** (not healthy: its healthcheck is the setup gate). The downstream
   bridge is `127.0.0.1:3010`/UDS, never `3100`.
5. The CLI prints the setup URL. The browser opens the local setup UI (or the
   CLI-served UI on `127.0.0.1:3010` with `DEPLOYER_SESSION_URL`).
6. The setup app proxies `/setup/*` to `svc-orchestrator:3100`; the orchestrator
   forwards the heavy calls to `bff:3007` (`SETUP_API_URL`).
7. The same contracts, the same validation, the same implementation as online.
8. After setup, the CLI uses the typed orchestrator contract over the selected
   transport for `status`/lifecycle, plus `node_config` (read-only); no hosted
   relay is involved.

### 8.3 Restart of a configured node

1. `deployer status` reads `node_config` (read-only) and the Docker engine;
   reports mode, artifacts, and health.
2. `deployer start` resolves the same mode/artifacts; verifies images exist
   (pulls/builds only if the plan says so); starts the stack; waits for the
   gate/health.
3. If the image source changed (e.g. a new release manifest), the resolver
   prints the old → new digest and requires `deployer upgrade` (no silent image
   swap on a plain `start`).

### 8.4 Upgrade

1. `deployer upgrade` resolves the new manifest/tag set.
2. It prints the target images and the mode (`production` / `local-build`).
3. It runs the existing backup gate (`scripts/backup.sh` semantics, report 03)
   before replacing anything.
4. It pulls by digest (registry) or builds the `:local` tags (local-build).
5. It updates the compose stack / swarm services in the existing order
   (`scripts/upgrade.sh:119-150`), health-gated, with rollback.
6. `doctor` reports the new version and confirms the protocol/UI pair.

### 8.5 Reconnect (relay loss)

1. The relay link drops; `RPCLink` reconnects with the existing
   `reconnect` policy (`websocket-link.ts:98-103`), not a new retry loop.
2. The CLI re-attaches to the same session while valid; it does **not** restart
   an implementation.
3. The session contract sends a snapshot (`revision`, last `sequence`) before
   deltas; the UI resumes from the last sequence.
4. If the session expired, the CLI prints a new session URL; it does not
   silently switch to local mode.

### 8.6 Join

1. `deployer join <url>` resolves `production` (or `local` with
   `--env local`), opens a session, and uses the same setup contract with the
   remote strategy.
2. The orchestrator joins the swarm/mesh; no local database is created
   (`docs/architecture/08-boot-sequences.md:128-153`).
3. The CLI prints the join result; `status`/`doctor` report the remote cluster.

---

## 9. Failure modes and validation

### 9.1 Validation order (fail before side effects)

1. **Schema parse** (`deployerEnvSchema.safeParse`) → `EnvironmentInvalid` with
   every bad key. This catches a malformed URL, a bad enum, a non-boolean flag.
2. **Mode resolution** (pure) → `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE`/
   `DEPLOYER_LOCAL_STACK`; reject invalid combinations before Docker.
3. **Artifact resolution** → registry/manifest or local tags; fail before any
   pull/build if a required value is missing.
4. **Endpoint resolution** → URLs, schemes, and the downstream bridge bind
   (loopback/UDS, never `0.0.0.0`/`3100`); fail before opening a socket.
5. **Upstream transport selection** → `DEPLOYER_ORCHESTRATOR_SOCKET` > URL >
   compose network > generated override > native. A set but unreachable value
   fails; it never falls back to a different transport.
6. **Control token** → read `DEPLOYER_CONTROL_TOKEN_FILE` (`0600`) or the env
   override before the first mutating call; `status`/`services`/`gate` do not
   require it.
7. **Reachability** → only after the plan is valid; `doctor` reports, commands
   fail with the specific endpoint.
8. **Protocol negotiation** → `negotiate(uiProtocol)` before a session is
   created; never after the operator has filled the form.

### 9.2 Failure messages (examples)

| Situation                 | Message                                                                                                                                                                                                                                             | Exit |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Bad mode                  | `DEPLOYER_ENV must be "production" or "local" (received "staging").`                                                                                                                                                                                | 2    |
| Production + local images | `DEPLOYER_ENV=production cannot use DEPLOYER_IMAGE_SOURCE=local-build. Use --env local, or pass --allow-local-build for a release rehearsal.`                                                                                                       | 2    |
| Registry missing          | `DEPLOYER_IMAGE_SOURCE=registry requires DEPLOYER_REGISTRY_URL (for example ghcr.io/acme/deployer).`                                                                                                                                                | 7    |
| Manifest missing          | `No release manifest: set DEPLOYER_RELEASE_VERSION or DEPLOYER_RELEASE_MANIFEST_URL. The CLI will not guess a tag.`                                                                                                                                 | 7    |
| Local image missing       | `Image deployer-svc-bff:local is not present. Run: docker compose -f infra/docker/compose/docker-compose.prod.yml build build-svc-bff`                                                                                                              | 7    |
| Relay missing             | `DEPLOYER_ENV=production requires DEPLOYER_RELAY_URL (wss://…). Refusing to create an online session without a relay; use --env local for an offline run.`                                                                                          | 7    |
| API missing               | `Not logged in and DEPLOYER_API_URL is unset. Run deployer login --api <url>.`                                                                                                                                                                      | 3    |
| Orchestrator unreachable  | `No orchestrator transport reached. Tried: http://127.0.0.1:3100 (generated override), http://svc-orchestrator:3100 (compose network), <socket> (UDS). Set DEPLOYER_ORCHESTRATOR_URL or DEPLOYER_ORCHESTRATOR_SOCKET, or run --local-stack native.` | 5    |
| No upstream transport     | `No way to reach the orchestrator: not in the compose network, no generated override, no DEPLOYER_ORCHESTRATOR_SOCKET, and not native.`                                                                                                             | 5    |
| Control token missing     | `A mutating orchestrator call requires x-deployer-control. Set DEPLOYER_CONTROL_TOKEN_FILE (0600) or DEPLOYER_CONTROL_TOKEN.`                                                                                                                       | 6    |
| Control token rejected    | `The orchestrator rejected x-deployer-control. Re-run deployer start to rotate the local control token.`                                                                                                                                            | 6    |
| Bridge bind invalid       | `DEPLOYER_SESSION_BIND must be loopback (127.0.0.1:3010) or a Unix socket; 0.0.0.0 and 3100 are refused.`                                                                                                                                           | 2    |
| Bridge socket insecure    | `DEPLOYER_LOCAL_SESSION_SOCKET must be 0600 and owned by the operator.`                                                                                                                                                                             | 2    |
| Setup unreachable         | `The setup surface at http://setup.deployer.localhost did not answer. Check docker compose ps setup-dev and the setup logs.`                                                                                                                        | 5    |
| TLS insecure              | `DEPLOYER_TLS_INSECURE=true is refused in production. Use a trusted certificate, or --env local for a self-signed stack.`                                                                                                                           | 2    |
| Protocol mismatch         | `UI protocol 2 is incompatible with CLI protocol 1. Use the UI version from the same release manifest.`                                                                                                                                             | 7    |
| Claim refused             | `The setup claim is missing or expired. Open the URL printed by deployer start (it carries a fresh claim).`                                                                                                                                         | 6    |
| `.env` refused            | `The CLI does not read .env in production. Pass --env-file explicitly, or use --env local.`                                                                                                                                                         | 2    |

### 9.3 `deployer doctor` env checks

`doctor` is the acceptance surface for this report. It prints the full report;
`status`, `start`, `stop` and `upgrade` print the same `mode` /
`artifactSource` / `source` lines at the top, so the requirement is not
satisfied by `doctor` alone. The full text is:

```text
Deployer 34.2.7 (protocol 1)
Mode      production        (source: default)
Artifacts registry          (source: default)
Transport generated-override (127.0.0.1:3100, untracked)
Release   34.2.7            (manifest: https://…/release-manifest.json)

Endpoints
  setup UI        https://v34-1.setup.deployer.app    (manifest)   reachable
  relay           wss://relay.deployer.app            (manifest)   reachable
  setup contract  http://127.0.0.1:3100               (default)    reachable
  api             https://api.node.example.com        (profile)    reachable
  orchestrator    http://127.0.0.1:3100               (generated override) reachable
  bridge          http://127.0.0.1:3010               (downstream) reachable

Control   /home/op/.local/state/deployer/control-token   0600  present
Bridge    /run/user/1000/deployer/session.token         0600  present (or TCP bridge)

Artifacts
  orchestrator    ghcr.io/acme/deployer/svc-orchestrator@sha256:…   present
  bff             ghcr.io/acme/deployer/svc-bff@sha256:…            present
  setup           ghcr.io/acme/deployer/setup@sha256:…              present (retagged)
  node agent      ghcr.io/acme/deployer/svc-node-agent@sha256:…     present
  …

Protocol  1 (CLI) / 34-1 (UI)   compatible
Secrets   AUTH_SECRET_FILE mounted; MANAGED_GLOBAL_DB_PASSWORD_FILE not used
```

Checks, in order:

1. **Mode**: active `DEPLOYER_ENV`, `DEPLOYER_IMAGE_SOURCE`,
   `DEPLOYER_LOCAL_STACK`, and the source of each. A conflict is a `problem`.
2. **Artifacts**: for every `ImageKey`, the resolved reference, source,
   `present` (via `DockerImages.exists`), `pinned`. A missing image in
   `registry` mode is a problem; in `local-build` it is a "will build" note
   unless `--check` says no.
3. **Registry auth**: `docker login` state is inferred from a failed pull
   (`401/403`); `doctor` never prints a credential. It suggests
   `docker login <registry>`.
4. **Endpoints**: DNS/TCP/HTTP reachability for each URL, with the resolved
   source. It distinguishes "not configured" (valid) from "configured but
   unreachable" (problem). It never follows a redirect to a different host
   without saying so.
5. **Protocol/UI**: `PROTOCOL_VERSION` vs `DEPLOYER_PROTOCOL_VERSION` vs
   `DEPLOYER_UI_VERSION`; `negotiate()`; a mismatch is a problem before any
   session.
6. **TLS**: `DEPLOYER_TLS_INSECURE` is printed as a warning; refused in
   production.
7. **`.env`**: whether it was loaded (`source=env-file`) and whether it is
   ignored (production). It never prints values.
8. **Secrets**: which `<KEY>_FILE` mounts exist (`stat` only), never contents.
   A missing file that a container requires is reported as "will fail at boot",
   not as a value.
9. **Compose**: project name, file, profiles, and a `docker compose ps` summary
   (service / state / health). It does not run `up` or edit the file.
10. **Mode/stack coherence**: `DEPLOYER_ENV=production` + `NODE_ENV=development`
    in a container is a problem; `local` + `:dev` tags in the prod stack is a
    problem; `ORCHESTRATOR_MODE=swarm` + `compose-dev` is a problem.
11. **Upstream transport**: which of the four was selected, the URL/socket it
    resolves to, and whether it answers. A set but unreachable
    `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET` is a problem; no fallback is reported
    as success. `generated-override` also reports the temporary override path.
12. **Control token**: `DEPLOYER_CONTROL_TOKEN_FILE` path, `0600` mode, present;
    the value is never printed. A missing token is reported as "mutations will
    fail" even when `status` works.
13. **Downstream bridge**: `DEPLOYER_SESSION_BIND` is loopback or a UDS, never
    `0.0.0.0`/`3100`; `DEPLOYER_LOCAL_SESSION_SOCKET` is `0600`; the bridge
    token file is `0600` and is **not** the control token.

`doctor --json` emits §4.5; the text output is a renderer over the same object,
so a script can assert the same facts.

---

## 10. Security

| Threat                                                                | Control                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A production node silently uses a local image                         | `DEPLOYER_ENV=production` + `local-build` is refused unless `--allow-local-build`; `productionImageProblems` refuses `:dev`/`:latest`; `doctor` prints the source of every reference.                                                                                                           |
| A `.env` in the repo switches a production run to local endpoints     | The CLI loads `.env` only in `local` or with `--env-file`; production refuses the implicit load (`DEPLOYER_ENV_FILE_REFUSED`).                                                                                                                                                                  |
| A developer's `DEPLOYER_API_URL` points the ingress at the wrong host | The CLI owns `DEPLOYER_API_URL`; the server reads `DEPLOYER_INGRESS_API_URL` (fallback for one release). The CLI never sets environment variables for a container.                                                                                                                              |
| `DEPLOYER_TOKEN` leaks through `ps`/CI logs                           | Prefer the credentials file (`0600`) or `DEPLOYER_TOKEN_FILE`; a token in the process env is accepted but `doctor` warns. Never write it to the profile.                                                                                                                                        |
| `DEPLOYER_TLS_INSECURE=true` disables verification globally           | It is CLI-only, refused in production, and implemented by a custom `https.Agent`/fetch option for the CLI's own clients; never set `NODE_TLS_REJECT_UNAUTHORIZED=0` (it affects every library in the process).                                                                                  |
| Registry credentials in env                                           | Forbidden: use `docker login`/the Docker credential store. `DEPLOYER_REGISTRY_TOKEN` is not part of the contract.                                                                                                                                                                               |
| Claim/tunnel credentials in env or URLs                               | The CLI mints them per session and keeps them in memory; the browser gets a fragment `#pair=…`; the relay never logs a query token (`00-stack-alignment.md`, report 13). `SETUP_CLAIM_TOKEN` is local-edge only.                                                                                |
| Hosted UI/relay URLs point at an attacker's host                      | In production, `DEPLOYER_SETUP_URL`/`DEPLOYER_RELAY_URL` come from the release manifest; an env/flag override is shown by `doctor` as `source=env\|flag` and requires an explicit value. The CLI refuses `http://` for the relay in production and `ws://` outside loopback.                    |
| `DEPLOYER_ORCHESTRATOR_URL` is a remote host                          | Production allows loopback only by default; a remote origin requires TLS and `--orchestrator` explicit. `DEPLOYER_ORCHESTRATOR_SOCKET` must be a `0600` UDS. The relay never reaches `/orchestrator/*`.                                                                                         |
| Another local user mutates the orchestrator                           | The upstream control token is a per-process 256-bit value in `DEPLOYER_CONTROL_TOKEN_FILE` (`0600`), sent as `x-deployer-control`; the orchestrator compares timing-safe and refuses mutations without it. `status`/`services`/`gate` stay open because the tier needs them before auth exists. |
| Another local process calls the CLI bridge                            | The downstream bridge is loopback or a `0600` UDS, with a per-process bridge token (`DEPLOYER_LOCAL_SESSION_TOKEN_FILE`, `0600`), exact `Host`/`Origin`, and no `0.0.0.0`. The bridge token is not the control token.                                                                           |
| The bridge or a legacy bridge port is exposed                         | `DEPLOYER_SESSION_BIND` refuses `0.0.0.0`/`3100`; the bridge is `3010` or a UDS. The orchestrator's `3100` stays unpublished; the four upstream transports are the only way to reach it.                                                                                                        |
| A local `.env` contains the DB/admin password                         | `install.sh` creates it `0600`; the CLI never reads those keys; Docker secrets are the preferred production path. `doctor` reports only "mounted/not mounted".                                                                                                                                  |
| `DEPLOYER_ENV` used as an authorization boundary                      | It is not: the server never trusts it for access. It selects artifacts/endpoints only; the actor/auth path is unchanged (report 04/13).                                                                                                                                                         |

**What the relay can see:** the env contract gives the relay a URL, not a
platform secret. The relay sees the configurator frames it routes; per report
13, secrets are prompted locally or sealed to the CLI's ephemeral key, so the
relay sees ciphertext. `DEPLOYER_TOKEN` is never sent to the relay.

---

## 11. Migration and rollout

### 11.1 Current variable → new model

| Current                                                                                                     | New                                                                                                                          | Compatibility                                                                                                                      | Delete when                                                                     |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `DEPLOYER_MODE` (`swarm\|compose`)                                                                          | **unchanged**                                                                                                                | Keep; `DEPLOYER_ENV` is a new axis.                                                                                                | Never; it is the runtime mode.                                                  |
| `ORCHESTRATOR_URL`                                                                                          | `DEPLOYER_ORCHESTRATOR_URL` / `DEPLOYER_ORCHESTRATOR_SOCKET` for the CLI; `ORCHESTRATOR_URL` stays the in-container gate URL | Both exist with different meanings; the CLI never reads `ORCHESTRATOR_URL` and selects one of the four upstream transports (§3.5). | When the CLI-first install no longer uses the Compose gate.                     |
| (none)                                                                                                      | `DEPLOYER_ORCHESTRATOR_URL` / `DEPLOYER_ORCHESTRATOR_SOCKET`                                                                 | The four upstream transports (§3.5); socket wins over URL. The tracked Compose file is not edited.                                 | Never; this is the new contract.                                                |
| (none)                                                                                                      | `DEPLOYER_ORCHESTRATOR_PORT`                                                                                                 | Loopback port for the generated override; `3100` default.                                                                          | Never; it is the override's port.                                               |
| (none)                                                                                                      | `DEPLOYER_SESSION_BIND` / `DEPLOYER_LOCAL_SESSION_SOCKET`                                                                    | The **downstream** browser bridge; `127.0.0.1:3010` or a `0600` UDS. Never `3100`.                                                 | Never; this is the new contract.                                                |
| (none)                                                                                                      | `DEPLOYER_CONTROL_TOKEN_FILE` / `DEPLOYER_CONTROL_TOKEN`                                                                     | `0600` local control token, sent as `x-deployer-control`; per process; report 03 §19.                                              | Never; this is the new contract.                                                |
| (none)                                                                                                      | `DEPLOYER_LOCAL_SESSION_TOKEN_FILE`                                                                                          | `0600` downstream bridge token; a different secret from the control token.                                                         | Never; this is the new contract.                                                |
| (none)                                                                                                      | `DEPLOYER_STATE_DIR`                                                                                                         | Shell state dir for the control token, journal, override, bridge token.                                                            | Never; this is the new contract.                                                |
| Legacy bridge placeholder                                                                                   | **deleted**                                                                                                                  | No code or doc in this contract uses it; the bridge is `3010`/UDS.                                                                 | Already absent; a `rg` check for the old port is an acceptance gate.            |
| `SETUP_API_URL`                                                                                             | unchanged (orchestrator → API forward)                                                                                       | Keep.                                                                                                                              | When setup stops proxying and the orchestrator calls the BFF directly.          |
| `SETUP_CLAIM_TOKEN`                                                                                         | `DEPLOYER_CLAIM_TOKEN` (local only) / CLI per-session claim (online)                                                         | Setup reads the local token; online the CLI mints.                                                                                 | After the setup app's claim edge is replaced by the CLI session (report 13/14). |
| `SETUP_MODE`                                                                                                | derived (`local`+`compose-dev` → `dev`; else `prod`)                                                                         | Keep as an internal override; do not expose.                                                                                       | After the Compose profiles encode the stack shape.                              |
| `DEPLOYER_*_IMAGE`                                                                                          | same names, resolved by the artifact resolver                                                                                | Compose reads them; the resolver passes them to the subprocess.                                                                    | Never; they remain the per-image overrides.                                     |
| `DEPLOYER_BFF_IMAGE` etc.                                                                                   | same                                                                                                                         | Keep.                                                                                                                              | Never.                                                                          |
| `DEPLOYER_WEB_IMAGE`                                                                                        | `MANAGED_WEB_APP_IMAGE`                                                                                                      | Installer alias for one release.                                                                                                   | After `install.sh`/`upgrade.sh` migrate (report 14).                            |
| `DEPLOYER_API_URL` (server meaning)                                                                         | `DEPLOYER_INGRESS_API_URL`                                                                                                   | Server reads both for one release.                                                                                                 | After the Compose `svc-fleet` env is updated (report 14).                       |
| `NODE_AGENT_IMAGE`                                                                                          | resolved by the artifact resolver (registry/local)                                                                           | Keep the name.                                                                                                                     | Never.                                                                          |
| `NODE_AGENT_SOCKET`, `NODE_AGENT_ADMIN_SOCKET`, `NODE_AGENT_SWARM_MODE`, `NODE_AGENT_ALLOW_FLOATING_IMAGES` | unchanged                                                                                                                    | Keep.                                                                                                                              | Never; server/agent only.                                                       |
| `DEPLOYER_REGISTRY` (runtime deployment images)                                                             | unchanged                                                                                                                    | Keep; **not** `DEPLOYER_REGISTRY_URL`.                                                                                             | Never; different purpose.                                                       |
| `COMPOSE_PROJECT_NAME` / `COMPOSE_PROFILES`                                                                 | unchanged                                                                                                                    | Keep; the CLI reads them for Compose.                                                                                              | Never.                                                                          |

### 11.2 Phases

| Phase                      | Change                                                                                                                                                                                                                                                                                       | Proof                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0 — contract only**      | Add `deployerModeEnv`/`deployerEnvSchema`; spread the shared subset into `apiEnvSchema`; no install-job image variable is needed (provisioning runs in-process). No behaviour change: existing Compose still works, `DEPLOYER_*_IMAGE` still wins.                                                                                     | `bun check` on `packages/config/env`; `apiEnvSchema.safeParse` with the existing `.env.example` still passes; no command reads an env var outside the schema.                                                                                |
| **1 — CLI env + resolver** | `DeployerEnv`, `resolveDeployerConfig`, `ArtifactResolver`, `doctor`, the four upstream transports, the control token, and the downstream bridge (`3010`/UDS). `deployer start` uses the plan; `local`/`production` are explicit.                                                            | `deployer doctor` in both modes; `deployer start --env local --local-stack compose-dev` reaches the setup UI and the orchestrator over one of the four transports; `deployer start --env production` fails cleanly without a registry/relay. |
| **2 — registry online**    | Release workflow adds `svc-orchestrator` + `DEPLOYER_SETUP_IMAGE`; CLI pulls by digest, retags setup, starts `--no-build`.                                                                                                                                                                   | A clean host with only Docker + the manifest boots the prod stack with no source build; `docker image inspect` shows the digest.                                                                                                             |
| **3 — hosted relay/UI**    | Hosted UI/relay URLs come from the manifest; `DEPLOYER_RELAY_URL` required in production; local remains direct.                                                                                                                                                                              | First-run online through the hosted UI; relay loss/reconnect; no secret in relay logs.                                                                                                                                                       |
| **4 — cleanup**            | Remove `DEPLOYER_WEB_IMAGE` from scripts; rename the server-side `DEPLOYER_API_URL`; remove the `SETUP_CLAIM_TOKEN` online path; delete the old setup proxy/SSE parser at cutover; add the one-line `127.0.0.1:3100:3100` to the prod Compose so the generated override is no longer needed. | `rg "DEPLOYER_WEB_IMAGE\|SETUP_CLAIM_TOKEN" scripts apps` returns only the approved local path; `docker compose config` on all three profiles; Gate E in `00-index.md`.                                                                      |

### 11.3 Acceptance gates for this report

- **G1 — no compose edits:** `git diff -- infra/docker/compose` is empty after
  the local/online flows; `docker compose config -q` passes on the three
  profiles.
- **G2 — mode matrix:** the six combinations in §3.1 either work or fail with
  the documented code; no combination silently uses the wrong artifact source.
- **G3 — one resolver:** `rg "DEPLOYER_.*_IMAGE" apps/cli` only finds the
  resolver/doctor, not command bodies.
- **G4 — one env read:** `rg "process.env" apps/cli` finds only the loader
  (`config/env.ts`) and the existing credential path; no command reads
  `process.env` directly.
- **G5 — contract origins:** every cross-process call in the CLI uses an oRPC
  client from a contract; `rg "fetch\\(" apps/cli` only finds the link setup,
  not hand-built JSON.
- **G6 — doctor:** `deployer doctor --json` validates against
  `doctorReportSchema` in both modes, and a deliberately broken registry/relay
  produces the expected `problems[]`.
- **G7 — production fails closed:** with no registry/manifest, `production`
  exits `7` before any Docker pull; with no relay, it exits `7` before creating
  a session; it never prints a local URL.
- **G8 — four upstream transports:** compose network, generated override,
  Unix socket, and native each reach `orchestratorContract`; `_SOCKET` wins over
  `_URL`; the downstream bridge is `3010`/UDS and never `3100`.
- **G9 — control token:** `status`/`services`/`gate` answer without
  `x-deployer-control`; `quiesce`/`resume`/`upgrade.*` refuse without it; the
  token file is `0600`, rotated per process, and never printed by `doctor`.

---

## 12. Open questions

**Resolved by report 13 (not open):** the downstream browser bridge is
`DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET`; the
upstream is `DEPLOYER_ORCHESTRATOR_URL`/`DEPLOYER_ORCHESTRATOR_SOCKET` on the
internal `3100`; `3100` is never the bridge and no legacy bridge port exists.
The four upstream transports are in §3.5.

| #   | Question                                                                            | Recommendation                                                                                                                                                                                                            | Why                                                                                                                                                                                                                                                                       |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Is `DEPLOYER_ENV` the right name, given `DEPLOYER_MODE` already exists?             | **Yes.** Keep `DEPLOYER_MODE`/`ORCHESTRATOR_MODE` for `swarm\|compose`; `DEPLOYER_ENV` is the delivery environment.                                                                                                       | The code already lowercases `DEPLOYER_MODE` and treats anything but `compose` as `swarm` (`orchestrator.module.ts:24-31`). Overloading it is a silent production incident.                                                                                                |
| Q2  | Should the local CLI run on the host or in the Compose network?                     | **Host by default**, with one of the four upstream transports (§3.5): generated override for compose, UDS for hardened, compose network when containerized, native for the debugger. The downstream bridge is `3010`/UDS. | The hard requirement forbids tracked Compose edits; the generated override is untracked and loopback-only; the setup proxy remains the `/setup/*` path. A long-lived CLI-only service container would be a second execution path (banned by `00-stack-alignment.md:183`). |
| Q3  | Should `DEPLOYER_API_URL` stay the CLI's variable or be renamed?                    | **CLI keeps it.** Rename the server-side meaning to `DEPLOYER_INGRESS_API_URL` with a one-release fallback.                                                                                                               | The CLI's usage is the natural one; the server's is the confusing one. The fallback keeps the current `svc-fleet` Compose env working.                                                                                                                                    |
| Q4  | Where do the online defaults come from — hardcoded domains or the release manifest? | **Release manifest.** No hardcoded hosted domain in the CLI; `DEPLOYER_SETUP_URL`/`DEPLOYER_RELAY_URL` default to the manifest's values.                                                                                  | Production may be structurally wired before the hosted side exists; a manifest lets the same binary point at staging/prod and fail closed when absent.                                                                                                                    |
| Q5  | Should `DEPLOYER_SETUP_URL` and `DEPLOYER_SETUP_CONTRACT_URL` be one variable?      | **No.** Browser origin vs CLI contract origin.                                                                                                                                                                            | Online they differ (hosted CDN vs local orchestrator). One variable is the exact `SETUP_API_URL` confusion documented in `api-address.ts:10-28`.                                                                                                                          |
| Q6  | What is the default `DEPLOYER_LOCAL_STACK`?                                         | **`compose-prod`** for `deployer start --env local` (fidelity); **`compose-dev`** when invoked through `dev:cli`/`bun run dev`; **`native`** only with `dev:local`.                                                       | The brief requires local to build/run production images, not a reduced dev image; the fast loop still needs the dev stack.                                                                                                                                                |
| Q7  | Should `SETUP_CLAIM_TOKEN` remain in the online env?                                | **No.** The CLI mints a per-session claim; `SETUP_CLAIM_TOKEN` is local-edge only.                                                                                                                                        | Two sources already exist (C4); carrying the token in `.env` is a static secret where a per-session one is possible. Report 13 owns the final flow.                                                                                                                       |
| Q8  | Should the relay be an opaque frame pipe or an oRPC router?                         | **An oRPC router with an opaque payload procedure.** The relay routes by session and does not interpret `configuration.*`.                                                                                                | Satisfies `00-stack-alignment.md` (oRPC peers) and the brief ("relay routes opaque frames") without a second transport. Report 07 owns the procedure shape.                                                                                                               |
| Q9  | Should the CLI read `.env` at all?                                                  | **Only in `local` or with `--env-file`.** Production never.                                                                                                                                                               | A developer's `.env` must not switch a production node to local. The install's `.env` is Compose's, not the CLI's.                                                                                                                                                        |
| Q10 | Is `:local` a safe production tag?                                                  | **Yes for local-build**, because `:local` names an exact build on this host and `productionImageProblems` accepts it; `:dev`/`:latest` remain refused.                                                                    | `pinned-image.ts:26-29` explicitly excludes `local` from floating tags; `:dev` is the dev-stack tag with `NODE_ENV=development`.                                                                                                                                          |
| Q11 | Should the online Compose add the one-line `127.0.0.1:3100:3100`?                   | **Yes, in the target install** (phase 4), not in this local phase. Until then, the generated override is the transition; the tracked file is not edited by the CLI.                                                       | The CLI-first model needs a stable upstream; the four transports cover local, and the target install removes the generated override.                                                                                                                                      |

---

## 13. References

### Docs

- [`00-shared-brief.md`](./00-shared-brief.md) — mission, hard constraints, deployment modes, stack reuse.
- [`00-stack-alignment.md`](./00-stack-alignment.md) — binding oRPC/Nest/Effect contract.
- [`00-index.md`](./00-index.md) — report assignments and review gates.
- `docs/architecture/02-cli-onboarding.md` — CLI-first onboarding and the commands that must work without a server.
- [`03-local-lifecycle.md`](./03-local-lifecycle.md) — typed orchestrator client, the generated override, and the `x-deployer-control` token.
- [`08-cli-tunnel-client.md`](./08-cli-tunnel-client.md) — `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET` and the downstream bridge.
- [`13-security-secrets.md`](./13-security-secrets.md) — bridge/token security, the local control token, and the env keys the schema must include.
- `docs/architecture/03-configurator-protocol.md` — sessions, messages, revisions, versions.
- `docs/architecture/11-cli-as-a-client.md` — client mode, credentials, exit codes.
- `docs/architecture/14-orchestrator.md` — phases, gate, `ORCHESTRATOR_MODE` vs `DEPLOYER_MODE`.
- `docs/architecture/15-configurator.md` — hosted UI + local orchestrator; `3100` is internal.
- `docs/architecture/06-networking-and-dns.md` — dev/prod networking (port table is stale; see C7).
- `docs/architecture/10-developer-journeys.md` — dev journeys and the `3010` configurator port.
- `docs/architecture/13-readiness-and-preflight.md` — readiness, exit 5, preflight.
- `docs/runbooks/install.md` — installer secrets, claim URL, image pull/build.
- `docs/architecture/environment-variables.md` — product environment variables (a different concept from process env; do not confuse the two).

### Code

- `packages/config/env/src/index.ts` — `apiEnvSchema`, `booleanEnv`, `emptyableString`, image vars, `SETUP_MODE`, `SETUP_API_URL`, `DEPLOYER_API_URL`, `NODE_AGENT_*`, `MANAGED_*`.
- `packages/config/env/src/services.ts` — `API_SERVICES` ports (`orchestrator:3100`, `health:3101`, …, `node-agent:3106`).
- `packages/config/env/src/pinned-image.ts` — `imagePinProblem`, `productionImageProblems`, `:local` vs `:dev`/`:latest`.
- `packages/config/env/src/utils.ts` — `guardedUrl`, `trimTrailingSlash`.
- `packages/config/env/src/validate.ts` — safe/throwing validators.
- `packages/environment/src/environment.ts` — `Environment.validate`, `withSecretFiles`, `EnvironmentShape`.
- `apps/api/shared/src/config/env/env.module.ts` — ConfigModule `.env` paths + `productionImageProblems`.
- `apps/api/shared/src/config/env/env.service.ts` — `EnvService`, `ApiEnvironment`.
- `apps/setup/src/lib/env.ts` — six-key setup schema.
- `apps/setup/src/lib/server/boot.ts` — validate → gate → claim URL.
- `apps/setup/src/lib/server/forward.ts` — byte-for-byte proxy.
- `apps/setup/src/proxy.ts` — claim edge.
- `apps/cli/src/api.ts` — current direct fetch; to be replaced by typed clients.
- `apps/cli/src/credentials.ts` — `0600` credentials file.
- `apps/cli/src/orchestrator/transport.ts` — the four upstream transports and the socket-over-URL precedence (target).
- `apps/cli/src/orchestrator/control-token.ts` — `x-deployer-control` from a `0600` file (target).
- `apps/cli/src/compose/override.ts` — the untracked loopback override (target).
- `apps/cli/src/session/bridge.ts` — the downstream bridge on `3010`/UDS (target).
- `docs/architecture/cli-online/03-local-lifecycle.md:300-326` — orchestrator client and the control token.
- `docs/architecture/cli-online/08-cli-tunnel-client.md:520,859` — `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET`.
- `docs/architecture/cli-online/13-security-secrets.md:1477-1500` — bridge/control-token env and security rules.
- `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.module.ts` — `ORCHESTRATOR_MODE`/`DEPLOYER_MODE` resolution.
- `apps/api/tier/orchestrator/src/modules/setup-wizard/api-address.ts` — `SETUP_API_URL` host/port resolution.
- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard-upstream.service.ts` — upstream forwarding and 503 semantics.
- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts` — `setupAppContract`, claim check.
- `apps/api/tier/orchestrator/src/modules/setup-handover/services/handover-orchestrator.service.ts` — `SETUP_MODE=prod` vs `dev` API backend.
- `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config.service.ts` — `DEPLOYER_API_URL` server meaning.
- `packages/contracts/orchestrator/modules/orchestrator/index.ts` — `/orchestrator/*` contract.
- `packages/contracts/bff/modules/setup/app.contract.ts` — `setupAppContract` with `prefix: '/setup'`, `observable` stream.
- `packages/configurator-protocol/src/version.ts` — `PROTOCOL_VERSION = 1`.
- `packages/mesh/client/src/websocket-link.ts` — `RPCLink` + reconnect.
- `packages/mesh/server/src/mesh-websocket.ts` — `RPCHandler` + upgrade auth.
- `apps/api/shared/src/server/service-client.ts` — `ServiceClient`, `effectClientFor`.
- `packages/service-client/src/registry/service-client.registry.ts` — `resolveOrigin`, `ServiceClientRegistry`.
- `packages/docker/src/engine/images/images.ts` — `ensurePresent`, `exists`, `tag`, `pull`.
- `infra/docker/compose/docker-compose.prod.yml` — prod topology, image tags, setup.
- `infra/docker/compose/docker-compose.dev.yml` — dev topology, BFF `:3007`, setup.
- `infra/docker/compose/docker-compose.services.dev.yml` — orchestrator, managed DB, in-process provisioning, `DEPLOYER_API_URL`.
- `infra/docker/compose/common/**` — service definitions, Traefik, setup, node agent.
- `scripts/install.sh` — secrets, image pull/build, claim URL.
- `scripts/upgrade.sh` — target image list, backup gate, rollout.
- `.github/workflows-disabled/deploy.yml.disabled` — image matrix and release manifest shape.
- `.env.example`, `.env.prod.example`, `.env.template` — current bootstrap examples (stale in places; see C12).

---

## 14. R1.5 configuration contract notes (2026-12-18)

The R1.5 compose/env contract resolves DL-053, DL-055, DL-058 and DL-059 (watch-path
portion) without changing the image or source topology:

- **Canonical ports.**
  - **Dev:** `BFF_PORT=3007` is the single source. `bff` sets
    `APP_PORT=${BFF_PORT:-3007}`, `BFF_PORT=${BFF_PORT:-3007}` and
    `API_PORT=${BFF_PORT:-3007}`; `dashboard-dev` uses `http://bff:${BFF_PORT:-3007}`
    for `API_URL`; `setup-dev` uses
    `SETUP_API_URL=http://${DEPLOYER_SETUP_API_HOST:-bff}:${DEPLOYER_SETUP_API_PORT:-${BFF_PORT:-3007}}`;
    `svc-orchestrator` uses the same `BFF_PORT` derivation for `SETUP_API_URL`,
    `SETUP_API_PORT` and `API_PORT`; `svc-fleet` uses
    `DEPLOYER_API_URL=${DEPLOYER_API_URL:-http://bff:${BFF_PORT:-3007}}`.
    Overriding `BFF_PORT` (e.g. `BFF_PORT=3009`) moves all of those together.
  - **Prod:** `API_PORT=3005` (and `SETUP_API_PORT=${SETUP_API_PORT:-${API_PORT:-3005}}`)
    is the single prod contract. `build-svc-bff` builds with
    `APP_PORT=${API_PORT:-3005}`; `svc-orchestrator` sets matching
    `SETUP_API_URL`, `SETUP_API_PORT` and `API_PORT`; `setup-prod` derives
    `SETUP_API_URL` from the same `SETUP_API_PORT`/`API_PORT` fallback. With no
    `.env`, prod still renders 3005, matching `Dockerfile.api.prod`'
    `EXPOSE ${APP_PORT}`/healthcheck environment.
- **Required manual `.env` edit (not committed):** the existing local `.env` line
  44 still has `API_PORT=3001`; change it to `API_PORT=3005` (or remove the line)
  so prod-parity runs do not override the 3005 default. Dev compose ignores
  `API_PORT` in favor of `BFF_PORT=3007`. After editing, recreate the affected
  containers (e.g. `docker compose ... up -d --force-recreate svc-orchestrator setup-prod`
  for prod, or `up -d --force-recreate` for dev). `.env.example` and
  `.env.prod.example` now carry `API_PORT=3005`; `.env.example` also documents
  the dev dashboard port `NEXT_PUBLIC_APP_PORT=3100`.
- **Dev dashboard mode (`dashboard-dev`):** production-build standalone mode, no
  HMR. `NODE_ENV=production` for both build and runtime; the container always runs
  declarative routing + `next build`, copies `.next/static` and `public` into
  `.next/standalone/apps/dashboard/` (mirroring `Dockerfile.dashboard.prod`), and
  starts `bun .next/standalone/apps/dashboard/server.js` with
  `HOSTNAME=0.0.0.0` and `PORT=${DASHBOARD_PORT:-3100}`. It uses
  `restart: on-failure`. Source edits are synced into the container but are not
  hot-reloaded: restart `dashboard-dev` to rerun the build
  (`docker compose -f infra/docker/compose/docker-compose.dev.yml restart dashboard-dev`).
  There is no Turbopack/Webpack dev-server or HMR env in this mode.
- **`DEPLOYER_WEB_TARGET` default:** the shared API anchor and the dev
  orchestrator/fleet overrides all use `${DEPLOYER_WEB_TARGET-dashboard-dev}`
  (hyphen, no colon): unset resolves to the existing `dashboard-dev` service;
  an explicit empty value stays empty and disables the `web.<host>` route. No
  container renders `DEPLOYER_WEB_TARGET=web-dev`.
- **Watch hygiene:** API tier and BFF contract sync rules use
  `initial_sync: false` (the image already carries workspace source) and ignore
  generated/dependency output (`dist`, `build`, `.turbo`, `*.tsbuildinfo`,
  `dep-output`, `coverage`, `.next`, `*.log`) while still syncing source and
  contract source. The nonexistent `docker-compose.dashboard.dev.yml` restart
  watch include was replaced by the real `docker-compose.dev.yml` in the dashboard
  and setup dev configs.
