# 01 — CLI Command Surface

|                  |                                                                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent**        | 01                                                                                                                                                                                                         |
| **Scope**        | Complete `deployer` command tree, local vs client mode, flags, output contracts, exit codes, UX, compatibility, dual-mode reporting                                                                        |
| **Status**       | `draft`                                                                                                                                                                                                    |
| **Date**         | 2026-12-03                                                                                                                                                                                                 |
| **Inputs**       | [`00-shared-brief.md`](./00-shared-brief.md), [`00-stack-alignment.md`](./00-stack-alignment.md), `docs/architecture/{01,02,03,08,10,11,13,15}-*.md`, current `apps/cli`, BFF/fleet/orchestrator contracts |
| **Does not own** | Nest/Effect runtime (02), local lifecycle internals (03), auth transport (04), setup engine (10), registry/manifest (11), env names (12)                                                                   |

---

## 1. Executive summary

- **Adopt one grammar.** Platform work is `deployer <resource> <verb>`; the seven node-lifecycle commands (`status`, `start`, `stop`, `join`, `upgrade`, `doctor`, `version`) stay bare verbs because they operate on _this node_, not on a collection. `logs` and `restart` are the only bare verbs that take a resource argument, and that argument is always a **platform service** (`bff`, `svc-runtime`, `db`, `traefik`), never an app service.
- **Keep two axes, never collapse them.** _Delivery environment_ (`production`/`local`) selects artifact source and setup transport. _Platform ownership_ (`swarm`/`compose`/`native`) says who owns the containers. `status` must print both: `Mode production · images registry` and `Owner swarm` (or `Owner compose`). This is the only way the dual-mode rule and the “Compose stacks keep working unchanged” rule can both be true.
- **`status` is the node, not the project list.** The current `deployer status` lists projects (`apps/cli/src/commands.ts:44-54`). That behaviour moves to `deployer projects list`; `status` becomes the derived node state from `deriveNodeState` (`apps/api/shared/src/server/node-status.ts:64-115`).
- **Local commands must answer with the platform down.** `status`, `start`, `stop`, `join`, `upgrade`, `doctor`, `version`, `logs <platform-service>`, `restart <platform-service>`, `configure`, `logout`, `mesh admission`, and `mesh retry-admission` must not require the BFF. `login`, `whoami --verify`, `config *`, all resource commands, `health`, `events`, `exec`, `env`, and `mesh guests *` may require it.
- **`configure` is local; `config *` is client.** `configure` is the configurator session (fresh node or change), owned by the CLI and the orchestrator, so it cannot require the BFF that does not exist yet. `config *` reads/writes the running platform’s effective configuration through the BFF. This corrects the client/local split in `docs/architecture/11-cli-as-a-client.md:74-91`.
- **Restore the health roll-up, do not re-invent it.** The BFF already had a public `/health/platform` probe and `platformHealthSchema` (`archive/apps/api/tier/bff/src/modules/health/platform-health.service.ts`, `platform-health.schema.ts`). Bring it back as a BFF `platform.health` procedure plus the plain HTTP route, and extend it with the ingress/engine/convergedAt facts `docs/architecture/10-developer-journeys.md:374-390` promises.
- **Several BFF gaps block documented commands.** `projects list/show` (schemas and read service exist at `packages/contracts/bff/modules/service-schemas.ts:140-166` and `apps/api/tier/bff/src/modules/projects/services/projects-read.service.ts:78-160`, but the router at `packages/contracts/bff/modules/projects.ts:126-132` does not mount them), `services list` (the read exists, the router does not mount it), `releases` filters for `projectId`/`running`, and a platform `events` stream. Add them to the BFF; do not give the CLI a private API.
- **One exit-code path.** Commander only parses. Every action runs an Effect program through `EffectHost.runUnwrapped`; the same domain-error catalog that maps to oRPC maps to exit codes. No `process.exit` inside a command, no `async` command body, no second runtime. The canonical table is `0/1/2/3/4/5/6` from `docs/architecture/11-cli-as-a-client.md:169-181` and `docs/architecture/13-readiness-and-preflight.md:229-240`.
- **Compatibility is explicit.** `deploy`, `rollback`, and `exec` become deprecated aliases for one release. `env` and `mesh` keep their namespaces. The old `logs <deploymentId>` meaning is **deleted**, not overloaded, and the error points to `deployments logs`. The old `status` meaning is deleted. No shims in `v3/`.
- **Build order is local-first.** Ship the command runtime, output/exit layer, credential store, typed client, `status`, `version`, `doctor`, `login`/`logout`/`whoami` first. Then read-only client commands. Then mutations. Then lifecycle (`start`/`stop`/`upgrade`/`join`), which needs the missing orchestrator procedures. Then the configurator and `config *`.

---

## 2. Current state

### 2.1 What exists today

**Works, and should be reused**

| Piece                   | Where                                                                                                                                                    | What it gives us                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Commander entrypoint    | `apps/cli/src/main.ts:23-30`                                                                                                                             | Program name, `--api`, `--version`; one error boundary at `main.ts:167-172`                                                        |
| Device-flow login       | `apps/cli/src/device-flow.ts:38-81`                                                                                                                      | RFC 8628 against Better Auth (`/api/auth/device/code`, `/api/auth/device/token`); no password in the CLI                           |
| Credential store        | `apps/cli/src/credentials.ts:16-64`                                                                                                                      | `$XDG_CONFIG_HOME/deployer/credentials.json`, `0600` file in a `0700` directory; mesh profile beside it                            |
| Mesh invite redemption  | `apps/cli/src/commands.ts:340-380`                                                                                                                       | Public describe → `mesh.json`; does not consume the invite on a mistyped token                                                     |
| Credential/mesh tests   | `apps/cli/src/__tests__/{credentials,device-flow,mesh}.spec.ts`                                                                                          | File permissions, polling, deny, invite preview                                                                                    |
| Derived node state      | `apps/api/shared/src/server/node-status.ts:64-115`                                                                                                       | Pure `deriveNodeState` and `exitCodeForState`; in the shared server package, ready for the CLI and the BFF roll-up (no caller yet) |
| `node_config` table     | `packages/nest/schema/src/local/node-config.ts:29-187`                                                                                                   | `setupState`, `deployerVersion`, `strategy`, `databaseUrl`, `databaseProvisioning`, `swarmConfig`, `configuredAt`                  |
| Setup preflight         | `apps/api/shared/src/core/modules/setup/setup-preflight.ts:22-55`                                                                                        | Pure Docker/ports/WireGuard/memory/disk checks; reusable by `doctor`                                                               |
| BFF contract + router   | `packages/contracts/bff/index.ts:72-95`                                                                                                                  | Screen-shaped procedures; no service namespaces leak                                                                               |
| BFF typed clients       | `apps/api/shared/src/server/service-client.ts:48-120`; `packages/service-client/src/client/base-client.ts:65-72`                                         | `createEffectClient`, `effectClientFor`, `BaseClient`                                                                              |
| Effect boundary         | `packages/nest/effect/src/requirements.ts:211`; `packages/effect/orpc/src/map-domain-error.ts:19-27`; `packages/nest/effect/src/effect-host.ts:26-33`    | `procedure(...).effect(...)`, `handle`, `catchDomainErrors`, `EffectHost.runUnwrapped`                                             |
| Platform services read  | `packages/contracts/bff/modules/fleet.ts:1267-1275`                                                                                                      | `fleet.platformServices` → orchestrator `services`; gives image tags and health                                                    |
| Archived health roll-up | `archive/apps/api/tier/bff/src/modules/health/{platform-health.schema.ts,services/platform-health.service.ts,controllers/platform-health.controller.ts}` | The exact public `/health/platform` behaviour the docs describe                                                                    |
| Configurator protocol   | `packages/configurator-protocol/src/{commands,events,version,channel}.ts`                                                                                | Commands, events, revisions, `PROTOCOL_VERSION = 1`                                                                                |

**Partial**

| Piece                      | Where                              | Why partial                                                                                                       |
| -------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `login`                    | `apps/cli/src/main.ts:32-44`       | Device flow works, but it is a raw `async` body and a raw `fetch`; no Effect, no Nest, no JSON output             |
| `whoami`                   | `apps/cli/src/main.ts:106-114`     | Prints only `apiUrl` and “token: yes/cookie”; no actor, expiry, or fingerprint                                    |
| `status`                   | `apps/cli/src/commands.ts:44-54`   | Lists projects from `/projects?limit=20`; wrong semantics, wrong API                                              |
| `logs`                     | `apps/cli/src/commands.ts:79-88`   | Takes a **deployment id**, not a platform service                                                                 |
| `deploy` / `rollback`      | `apps/cli/src/commands.ts:62-117`  | Raw `/deployments/*` routes that the current BFF does not serve                                                   |
| `exec`                     | `apps/cli/src/commands.ts:219-295` | Raw `/terminal/*` + hand-parsed SSE; no contract, no remote exit code                                             |
| `env set`                  | `apps/cli/src/commands.ts:170-210` | Project/environment scoped, read-modify-write; refuses any layer containing a secret because the API masks values |
| `mesh admission` / `retry` | `apps/cli/src/commands.ts:120-156` | Raw `/mesh/overlay-admission*`; old API                                                                           |
| `mesh admissions *`        | `apps/cli/src/commands.ts:383-440` | Raw `/mesh/admissions*`; old API                                                                                  |
| `version`                  | `apps/cli/src/main.ts:26`          | Only `--version` printing `0.1.0`; no protocol/UI/artifact versions                                               |

**Missing entirely**

`start`, `stop`, `join`, `upgrade`, `doctor`, `logout`, `configure`, `config get/set/export/diff`, `projects list/show/logs`, `services list/redeploy`, `deployments list`, `nodes list`, `users list/invite`, `health`, `restart`, `events`, `--json`, `--quiet`, `--yes`, `--config`, exit-code mapping beyond `1`.

### 2.2 The current CLI is not a client of the current BFF

`apps/cli/src/api.ts:14-21` defaults to `http://localhost:3001` and calls raw paths such as `/projects?limit=20` (`commands.ts:48`), `/deployments/trigger` (`commands.ts:69`), `/terminal/open` (`commands.ts:225`), and `/mesh/overlay-admission` (`commands.ts:124`). None of those routes exist on the current BFF in this tree: its public router is `bffContract` (`packages/contracts/bff/index.ts:72-95`), its routes are `/releases`, `/board`, `/fleet/*`, `/access/*`, `/settings/*`, etc., and its process binds `BFF_PORT ?? 3007` (`apps/api/tier/bff/src/main.ts:26`), not 3001/3005. The CLI is therefore a stale direct-HTTP client pointed at a surface this tree no longer serves, not a thin client over the platform.

`apps/cli/package.json:21-23` depends only on `commander`. It has no `@deployer/*` dependency, no Nest, no Effect, and no contract import, so it cannot currently reuse any service or contract.

### 2.3 Conflicts with the target docs

| #   | Target docs say                                                                                                                | Code says                                                                                                                                                                                                                           | Recommended resolution                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | CLI lives at `apps/api/cli/`, package `@deployer/api-cli` (`docs/architecture/11-cli-as-a-client.md:193-215`)                  | `apps/cli`, `@deployer/cli` (`apps/cli/package.json:2`)                                                                                                                                                                             | Keep `apps/cli` / `@deployer/cli`; correct doc 11.8. Moving it buys nothing and breaks the bin path.                                                                                                                                                 |
| C2  | Login exchanges at `POST /auth/cli/token` (`11-cli-as-a-client.md:36-46`)                                                      | RFC 8628 device grant via Better Auth (`apps/cli/src/device-flow.ts:38-81`; `packages/auth/src/server/plugins/securityPlugins.ts:160-190`)                                                                                          | Keep the device grant. It exists, never sees a password, and is the Better Auth-supported path. Delete the `/auth/cli/token` proposal or make it a future exchange, not a second login.                                                              |
| C3  | `deployer status` reports node state (`docs/architecture/02-cli-onboarding.md:17-57`)                                          | `status` lists projects (`apps/cli/src/commands.ts:44-54`)                                                                                                                                                                          | Repurpose `status`; move the project list to `projects list`.                                                                                                                                                                                        |
| C4  | `deployer logs <service>` tails a platform service (`02-cli-onboarding.md:207`; `08-boot-sequences.md:201`)                    | `logs <deploymentId>` (`apps/cli/src/commands.ts:79-88`)                                                                                                                                                                            | `logs` becomes platform-service only. Deployment logs move to `deployments logs <id>`. No overload.                                                                                                                                                  |
| C5  | `projects list/show/logs` (`11-cli-as-a-client.md:83`)                                                                         | BFF has the list/detail schemas and read service but does not mount them (`service-schemas.ts:140-166`; `projects-read.service.ts:78-160`; `projects.ts:126-132`)                                                                   | Add `projects.list` and `projects.get` to the BFF router/controller. The CLI adds no endpoint of its own.                                                                                                                                            |
| C6  | `deployer health` is the platform roll-up (`11-cli-as-a-client.md:150-163`; `10-developer-journeys.md:374-390`)                | No health module in the current BFF; the archived one exists (`archive/apps/api/tier/bff/src/modules/health/**`)                                                                                                                    | Restore it as a public `platform.health` procedure + `GET /health/platform`; extend with ingress/engine.                                                                                                                                             |
| C7  | `configure` is a client command (`11-cli-as-a-client.md:74-91`)                                                                | The configurator is the CLI/orchestrator session; a fresh node has no BFF                                                                                                                                                           | Make `configure` **local** (pairing/session), with optional BFF pre-fill. Correct doc 11.3.                                                                                                                                                          |
| C8  | `configure --set domain=…` (`11-cli-as-a-client.md:117-133`); wizard mock has Domain/Edge (`10-developer-journeys.md:241-256`) | The setup input has no domain/edge: `mode`, `policy`, `advertiseAddr`, `database`, `dashboard`, `account`, `token` (`apps/setup/src/lib/setup/machine.ts:30-50`; `packages/contracts/entities/src/entities/setup/index.ts:118-185`) | Do not promise `domain`/`edge` in `configure --set` until the network lane is part of the configurator input. In v1, `config set` covers node/database/dashboard keys; domain/edge are `network.*` operations (report 10 owns the schema extension). |
| C9  | `stop --purge` deletes config (`02-cli-onboarding.md:197-198`; `08-boot-sequences.md:214`)                                     | Report 10 introduces `deployer reset --purge` (`10-setup-decision-engine.md:313,504`)                                                                                                                                               | Keep `stop --purge` as the documented command. Do not add `reset` in v1; if it is added later, make `reset` the canonical destructive verb and `stop --purge` a deprecated alias.                                                                    |
| C10 | Exit codes are `0/1/2/3/4/5/6` (`11-cli-as-a-client.md:169-181`; `13-readiness-and-preflight.md:229-240`)                      | Report 12 proposes `7` for missing registry/manifest/relay (`12-local-dev-env.md:782-790`)                                                                                                                                          | Keep 0–6 as the stable contract. Either map “artifact/endpoint unresolved” to `5`, or approve `7` explicitly and update docs 11.6/13.10 plus every script. See §3.5.4.                                                                               |
| C11 | `status --json` key is `mode` (`15-observability-testing.md:1235-1255`)                                                        | Report 12’s `doctorReportSchema` uses `env` (`12-local-dev-env.md:735-770`)                                                                                                                                                         | Use `mode` in both `status --json` and `doctor --json`. Treat `env` as the variable name, not the JSON key. Report 12 should rename or emit `mode` as the canonical field.                                                                           |
| C12 | BFF examples use `:3005` (`10-developer-journeys.md:46`; `11-cli-as-a-client.md:32`)                                           | Current BFF binds `BFF_PORT ?? 3007` (`apps/api/tier/bff/src/main.ts:26`); old BFF was 3005                                                                                                                                         | The CLI must not hardcode either. Default from `DEPLOYER_API_URL`, then the credential’s `apiUrl`, then `http://api.deployer.localhost` in compose dev (`http://127.0.0.1:3007` for `native`).                                                        |
| C13 | `deployments list [--state running]` (`11-cli-as-a-client.md:85`)                                                              | Release status enum has no `running` (`packages/contracts/bff/modules/board.ts:29-38`); list accepts one `status` (`releases.ts:75-95`)                                                                                             | Add `statuses[]` (or `active`) to the BFF list input and map `running` to `queued,building,deploying`.                                                                                                                                               |
| C14 | `nodes list` includes mesh addresses (`11-cli-as-a-client.md:86`)                                                              | `fleetNodeSchema` has no mesh address (`packages/contracts/bff/modules/fleet.ts:56-103`); `fleet.membership` has `overlay`                                                                                                          | Compose `fleet.overview` + `fleet.membership` in the CLI for v1; add `meshAddress` to the node schema later if the composition is too chatty.                                                                                                        |
| C15 | `env set <projectId> <environmentId>` (`apps/cli/src/commands.ts:98-104`)                                                      | BFF variables are service-scoped (`packages/contracts/bff/modules/services.ts:92-149`); project-level env vars are not mounted                                                                                                      | Change the canonical signature to `env set <serviceId> <environmentId>`. The old project-scoped form is deleted at cutover.                                                                                                                          |
| C16 | `mesh admissions *` (`apps/cli/src/commands.ts:383-440`)                                                                       | BFF calls the same concept `fleet.issueGuest`/`revokeGuest`/`membership` (`fleet.ts:1119-1144,1281-1299`)                                                                                                                           | Keep `mesh guests` as the canonical namespace; `mesh admissions` is a deprecated alias.                                                                                                                                                              |
| C17 | Protocol version 4 in examples (`02-cli-onboarding.md:24`; `08-boot-sequences.md:4`)                                           | `PROTOCOL_VERSION = 1` (`packages/configurator-protocol/src/version.ts:1`)                                                                                                                                                          | The CLI must print the real constant, not a doc literal. The docs’ “4” is illustrative; do not hardcode it.                                                                                                                                          |
| C18 | Report 05 mentions `deployer setup link` (`05-hosted-setup-ui.md:519`)                                                         | No such command is specified in docs 02/11                                                                                                                                                                                          | Do not add a `setup` namespace. Use `deployer start --print-link` (or `configure --print-link`) to mint a fresh pairing link.                                                                                                                        |

---

## 3. Proposed design

### 3.1 Naming grammar

**Rule 1 — Platform work is `<resource> <verb>`.**

```
deployer <resource> <verb> [positional...] [flags]
```

- Resources are plural nouns: `projects`, `services`, `deployments`, `nodes`, `users`, `config`, `env`, `mesh`, `containers`.
- Verbs are the same word the contract uses: `list`, `show`, `logs`, `create`, `redeploy`, `rollback`, `invite`, `get`, `set`, `export`, `diff`, `connect`, `issue`, `revoke`, `exec`.
- A hidden singular alias is allowed on the resource group (`project`, `service`, `deployment`, `node`, `user`). It is a convenience, not a second command; it must not appear in `--help`.

**Rule 2 — Node lifecycle is a bare verb.**

`status`, `start`, `stop`, `join`, `upgrade`, `doctor`, `version` operate on _this node_, not on a collection. They are the documented exception (`docs/architecture/02-cli-onboarding.md:200-211`; `11-cli-as-a-client.md:62-72`). They must not be nested under a `node` resource: `deployer node status` reads like the fleet’s node, which is a different thing.

**Rule 3 — `logs` and `restart` are bare verbs with a platform-service argument.**

```console
deployer logs <platform-service> [-f] [--tail 100]
deployer restart <platform-service>
```

The argument is resolved against the platform service catalogue (`bff`, `svc-health`, `svc-identity`, `svc-project`, `svc-fleet`, `svc-runtime`, `svc-orchestrator`, `db`, `redis`, `traefik`, `web`, `node-agent`, `setup`). It is **not** an app service. App logs are `deployer deployments logs <release-id>`; app actions are `deployer services redeploy <service-id>`. This removes the current ambiguity where `logs` takes a deployment id.

**Rule 4 — No abbreviations, no clever aliases.**

Allowed aliases only:

| Alias                                              | Canonical                                   | Why                                                                    | Lifetime                      |
| -------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------- |
| `deploy <serviceId>`                               | `deployments create <serviceId>`            | Existing command; muscle memory                                        | Deprecated, removed at Gate E |
| `rollback <id> [target]`                           | `deployments rollback <id> [target]`        | Existing command                                                       | Deprecated, removed at Gate E |
| `exec <containerId> -- <cmd...>`                   | `containers exec <containerId> -- <cmd...>` | Existing command                                                       | Deprecated, removed at Gate E |
| `mesh admissions *`                                | `mesh guests *`                             | Existing command; “admissions” collides with fleet capacity admissions | Deprecated, removed at Gate E |
| `project`, `service`, `deployment`, `node`, `user` | plural resource                             | Typing convenience                                                     | Hidden, permanent             |

No `ls`, `rm`, `ps`, `up`, `down`, `apply`, `plan`. `apply` is reserved for the future config-as-code namespace; `up`/`down` would collide with Compose muscle memory and obscure the two-axis model.

**Rule 5 — Flags are global or command-local, never positional JSON.**

Global flags (accepted before or after the subcommand via `optsWithGlobals()`):

| Flag                                     | Meaning                                                                | Applies to                                                                                                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--json`                                 | Machine output (see §3.4)                                              | Every command                                                                                                                                                                       |
| `--quiet`                                | Suppress progress and success output; exit code only                   | Every command                                                                                                                                                                       |
| `--yes`                                  | Skip confirmation prompts; required in non-TTY for destructive actions | `stop --purge`, `configure --set`, `config set`, `services redeploy`, `deployments create/rollback`, `users invite`, `env set/unset`, `containers exec`, `mesh guests issue/revoke` |
| `--api <url>`                            | BFF base URL for this run                                              | Client/auth/public commands                                                                                                                                                         |
| `--config <dir>`                         | Config/profile directory (credentials, mesh profile, saved profile)    | Every command                                                                                                                                                                       |
| `--env <production\|local>`              | Delivery environment for this run; overrides `DEPLOYER_ENV`            | Local lifecycle, `status`, `doctor`, `version`, `configure`                                                                                                                         |
| `--image-source <registry\|local-build>` | Artifact source for this run; overrides `DEPLOYER_IMAGE_SOURCE`        | `start`, `upgrade`, `doctor`, `version`                                                                                                                                             |
| `--no-color`                             | Disable ANSI colour (also honours `NO_COLOR`)                          | Every command                                                                                                                                                                       |

Command-local flags are listed in §3.3.

**Rule 6 — `--env` vs `--environment`.**

`--env` is the delivery environment (`production`/`local`). `--environment` is an application environment (`production`, `staging`, a project environment id/name). The collision is real. Mitigation:

- `--env` takes exactly `production|local`; anything else is exit 2.
- `--environment` is never abbreviated to `-e` on new commands. Keep `-e` only on the deprecated `deploy` alias.
- Help text for both states the difference in one line.

### 3.2 Command tree

```text
deployer
├── status                         # node state; never needs the platform
├── start                          # boot existing, or first-run configurator
├── stop [--purge]                 # stop; --purge also deletes config (prompts)
├── join <url>                     # join a cluster (configurator + swarm join)
├── upgrade [--check]              # migrate this node to a new build
├── doctor                         # local diagnostics + mode/artifact report
├── version                        # CLI, protocol, UI, artifact versions
├── logs <platform-service> [-f] [--tail]
├── restart <platform-service>
├── login                          # device flow; stores credential
├── logout [--all]
├── whoami [--verify]
├── configure [--set k=v...] [--yes] [--no-wait]
├── config
│   ├── get <key>
│   ├── set <key> <value>
│   ├── export [--out <file>]
│   └── diff
├── projects
│   ├── list [--limit] [--offset] [--filter <q>]
│   ├── show <id>
│   └── logs <id> [-f] [--service <id>] [--tail]
├── services
│   ├── list [--project <id>] [--limit] [--offset]
│   └── redeploy <id> [--environment <name>]
├── deployments
│   ├── list [--state <state>] [--service <id>] [--project <id>] [--limit]
│   ├── logs <id> [-f] [--tail] [--level] [--phase]
│   ├── create <serviceId> [--environment <name>] [--branch|--commit|--tag]
│   └── rollback <id> [targetId]
├── nodes
│   └── list
├── users
│   ├── list
│   └── invite <email> [--role <role>]
├── health
├── events [-f] [--type <type>] [--since <duration>]
├── containers
│   └── exec <containerId> -- <command...>
├── env
│   ├── list <serviceId> <environmentId>
│   ├── set <serviceId> <environmentId> <KEY=VALUE...> [--secret <KEY>]
│   └── unset <serviceId> <environmentId> <KEY...>
├── mesh
│   ├── admission
│   ├── retry-admission
│   ├── guests
│   │   ├── list
│   │   ├── issue [--ttl <hours>] [--scope <resource...>] [--node <id>]
│   │   └── revoke <nodeId>
│   └── connect <token>
├── deploy <serviceId>             # deprecated alias of deployments create
├── rollback <id> [target]         # deprecated alias of deployments rollback
├── exec <containerId> -- <cmd...> # deprecated alias of containers exec
│
│   ── documented elsewhere, not implemented by this design ──
├── traefik dynamic                # docs/architecture/21a-impact-test-vectors.md
├── extensions *                   # docs/architecture/23-plugin-platform.md
├── authz *                        # docs/audit-2026-10-25/*
├── approvals *                    # docs/architecture/23b-marketplace-ops.md
├── releases *                     # future alias of deployments; do not add now
└── canary-status                  # docs/architecture/23a-extension-examples.md
```

The reserved namespaces are listed so the command tree is exhaustive. They are **not** part of the v1 surface; adding them without their owning design would create commands with no contract and no security model. The synthesis should either schedule them behind their owning reports or leave them undocumented until implemented.

### 3.3 Command reference

Legend: **Mode** `L` = local (platform may be down), `C` = client (BFF required), `P` = public endpoint (no session), `H` = hybrid (local first, BFF enrich). **Auth** `—` = none, `✓` = required, `opt` = optional. **Today** `yes` / `partial` / `missing`.

Global flags from §3.1 (`--json`, `--quiet`, `--api`, `--config`, `--yes`, `--env`, `--image-source`, `--no-color`) apply to every row and are not repeated in the Flags column. The Flags column lists only command-local flags.

#### 3.3.1 Local lifecycle

| Command             | Mode          | Auth | Data source / contract                                                                                                                                                                                   | Flags                                                 | Output                        | Exit    | Today                      |
| ------------------- | ------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------- | ------- | -------------------------- |
| `status`            | L (+C enrich) | —    | `NodeConfigRepository` / `LocalNodeConfig`; `DockerEngine`; `deriveNodeState`; public `platform.health` when reachable                                                                                   | `--json --quiet`                                      | `StatusView`                  | 0/3/4/5 | partial (lists projects)   |
| `start`             | L             | —    | `OrchestratorClient` (`orchestrator.boot`, `handover`, `provision`); `ConfiguratorSession`; `ArtifactResolver`. If `status` is already `HEALTHY`, print “already running” and exit 0 without restarting. | `--env --image-source --yes --no-wait --json --quiet` | `StartView` or session object | 0/1/2/5 | missing                    |
| `stop`              | L             | —    | `OrchestratorClient.stop` (new); on `--purge`, CLI deletes local DB/config (sole writer of `node_config`). If `status` is already `STOPPED`, exit 0 without calling the orchestrator.                    | `--purge --yes --json --quiet`                        | `StopView`                    | 0/1/5   | missing                    |
| `join <url>`        | L             | —    | `ConfiguratorSession` (remote); `orchestrator.handover`/`provision`; swarm join                                                                                                                          | `--token-file <path> --env --yes --json --quiet`      | `JoinView`                    | 0/1/2/5 | missing                    |
| `upgrade`           | L             | —    | `OrchestratorClient.upgrade` (new); `ArtifactResolver`; `node_config.deployerVersion`                                                                                                                    | `--check --yes --env --image-source --json --quiet`   | `UpgradeView`                 | 0/1/4/5 | missing                    |
| `doctor`            | L             | —    | `runSetupPreflight`; engine/DB/swarm/BFF/orchestrator probes; `ArtifactResolver`                                                                                                                         | `--json --quiet`                                      | `DoctorReport`                | 0/4/5   | missing                    |
| `version`           | L             | —    | Package version; `PROTOCOL_VERSION`; `ArtifactResolver`; optional `fleet.platformServices`                                                                                                               | `--json --quiet`                                      | `VersionView`                 | 0       | partial (`--version` only) |
| `logs <service>`    | L             | —    | `OrchestratorClient.platformLogs` (new) or engine log stream; platform-service resolver                                                                                                                  | `-f/--follow --tail <n> --since <dur> --json --quiet` | text / NDJSON                 | 0/1/2/5 | partial (deployment id)    |
| `restart <service>` | L             | —    | `OrchestratorClient.restartPlatformService` (new)                                                                                                                                                        | `--yes --json --quiet`                                | `RestartView`                 | 0/1/2/5 | missing                    |

#### 3.3.2 Auth and session

| Command     | Mode | Auth | Data source / contract                                                                | Flags                                                 | Output                 | Exit    | Today     |
| ----------- | ---- | ---- | ------------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------- | ------- | --------- |
| `login`     | C    | —    | Better Auth device grant (`/api/auth/device/code`, `/device/token`); credential store | `--api <url> --no-browser --json --quiet`             | `LoginView` (no token) | 0/1/2/5 | yes (raw) |
| `logout`    | L    | opt  | Credential store; `--all` also removes `mesh.json`                                    | `--all --json --quiet`                                | `LogoutView`           | 0       | missing   |
| `whoami`    | H    | opt  | Credential store; `settings.account` when `--verify` and reachable                    | `--verify --json --quiet`                             | `WhoamiView`           | 0/5/6   | partial   |
| `configure` | L    | —    | `ConfiguratorSession`; `orchestrator.handover`/`provision`; optional BFF pre-fill     | `--set <k=v...> --yes --no-wait --env --json --quiet` | `ConfigureView`        | 0/1/2/5 | missing   |

#### 3.3.3 Configuration

| Command                    | Mode | Auth | Data source / contract                                                               | Flags                 | Output                           | Exit      | Today   |
| -------------------------- | ---- | ---- | ------------------------------------------------------------------------------------ | --------------------- | -------------------------------- | --------- | ------- |
| `config get <key>`         | C    | ✓    | BFF `config.get` (new)                                                               | `--json`              | `ConfigValue`                    | 0/1/2/5/6 | missing |
| `config set <key> <value>` | C    | ✓    | BFF `config.set`/`config.apply` (new; delegates to the configurator validator/apply) | `--yes --json`        | `ConfigApply`                    | 0/1/2/5/6 | missing |
| `config export`            | C    | ✓    | BFF `config.effective` (new)                                                         | `--out <file> --json` | config document or `{out,bytes}` | 0/1/5/6   | missing |
| `config diff`              | C    | ✓    | BFF `config.diff` (new)                                                              | `--json`              | `ConfigDiff`                     | 0/1/5/6   | missing |

#### 3.3.4 Resources

| Command                              | Mode       | Auth | Data source / contract                                                      | Flags                                                | Output                 | Exit    | Today                      |
| ------------------------------------ | ---------- | ---- | --------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------- | ------- | -------------------------- |
| `projects list`                      | C          | ✓    | BFF `projects.list` (new; schema/service exist)                             | `--limit --offset --filter --json`                   | `ProjectListView`      | 0/1/5/6 | missing                    |
| `projects show <id>`                 | C          | ✓    | BFF `projects.get` (new)                                                    | `--json`                                             | `ProjectDetailView`    | 0/1/5/6 | missing                    |
| `projects logs <id>`                 | C          | ✓    | `releases.list` with `projectId` (new filter) + `releases.logs`/`logStream` | `-f --service --tail --json`                         | logs                   | 0/1/5/6 | missing                    |
| `services list`                      | C          | ✓    | BFF `services.list` (new; read exists) or `groups.tree`                     | `--project --limit --offset --json`                  | `{items,total}`        | 0/1/5/6 | missing                    |
| `services redeploy <id>`             | C          | ✓    | `releases.trigger` (`serviceId`)                                            | `--environment --yes --json`                         | `ReleaseTriggerResult` | 0/1/5/6 | missing                    |
| `deployments list`                   | C          | ✓    | `releases.list` (+ `projectId`, `statuses[]`)                               | `--state --service --project --limit --json`         | `ReleaseList`          | 0/1/5/6 | missing                    |
| `deployments logs <id>`              | C          | ✓    | `releases.logs` / `logStream`                                               | `-f --tail --level --phase --json`                   | logs                   | 0/1/5/6 | partial (top-level `logs`) |
| `deployments create <serviceId>`     | C          | ✓    | `releases.trigger`                                                          | `--environment --branch --commit --tag --yes --json` | `ReleaseTriggerResult` | 0/1/5/6 | partial (`deploy`)         |
| `deployments rollback <id> [target]` | C          | ✓    | `releases.rollback`                                                         | `--yes --json`                                       | `ReleaseStarted`       | 0/1/5/6 | partial (`rollback`)       |
| `nodes list`                         | C          | ✓    | `fleet.overview` + `fleet.membership`                                       | `--json`                                             | `NodeListView`         | 0/1/5/6 | missing                    |
| `users list`                         | C          | ✓    | `access.users.list`                                                         | `--json`                                             | `AccessUsers`          | 0/1/5/6 | missing                    |
| `users invite <email>`               | C          | ✓    | `access.invitations.create`                                                 | `--role --json`                                      | `{invitation,token}`   | 0/1/5/6 | missing                    |
| `health`                             | C (public) | —    | BFF `platform.health` (restored public)                                     | `--json --quiet`                                     | `PlatformHealthView`   | 0/4/5   | missing                    |
| `events`                             | C          | ✓    | `fleet.activity` (engine activity) + `events.stream` (new)                  | `-f --type --since --json`                           | page / NDJSON          | 0/1/5/6 | missing                    |

#### 3.3.5 Operations, environment, mesh, and legacy

| Command                                          | Mode | Auth | Data source / contract                                           | Flags                         | Output              | Exit      | Today                            |
| ------------------------------------------------ | ---- | ---- | ---------------------------------------------------------------- | ----------------------------- | ------------------- | --------- | -------------------------------- |
| `containers exec <containerId> -- <cmd...>`      | C    | ✓    | `containers.terminalOpen/Input/Stream/Close`                     | `--yes --json`                | `ExecView`          | 0/1/2/5/6 | partial (`exec`)                 |
| `env list <serviceId> <environmentId>`           | C    | ✓    | `services.variables`                                             | `--json`                      | variables view      | 0/1/5/6   | missing                          |
| `env set <serviceId> <environmentId> <K=V...>`   | C    | ✓    | `services.variables` + per-key `createVariable`/`updateVariable` | `--secret <KEY> --yes --json` | `{created,updated}` | 0/1/2/5/6 | partial (project scope)          |
| `env unset <serviceId> <environmentId> <KEY...>` | C    | ✓    | `services.removeVariable`                                        | `--yes --json`                | `{removed}`         | 0/1/5/6   | missing                          |
| `mesh admission`                                 | H    | —    | `fleet.membership.overlay` or local node agent                   | `--json`                      | `MeshAdmission`     | 0/1/5     | partial                          |
| `mesh retry-admission`                           | H    | —    | `fleet.retryOverlay` + re-read membership, or local agent        | `--json`                      | `MeshAdmission`     | 0/1/5     | partial                          |
| `mesh guests list`                               | C    | ✓    | `fleet.membership` (`guests`, `guestEvents`)                     | `--json`                      | list                | 0/1/5/6   | partial (`mesh admissions list`) |
| `mesh guests issue`                              | C    | ✓    | `fleet.issueGuest` (+ `scope` field)                             | `--ttl --scope --node --json` | `{token,expiresAt}` | 0/1/2/5/6 | partial                          |
| `mesh guests revoke <nodeId>`                    | C    | ✓    | `fleet.revokeGuest`                                              | `--yes --json`                | `{ok}`              | 0/1/5/6   | partial                          |
| `mesh connect <token>`                           | P    | —    | Public `mesh.describe` (new BFF)                                 | `--api --profile --json`      | profile             | 0/1/2/5   | yes                              |
| `deploy <serviceId>`                             | C    | ✓    | Alias of `deployments create`                                    | `-e/--environment`            | same                | 0/1/5/6   | yes (raw)                        |
| `rollback <id> [target]`                         | C    | ✓    | Alias of `deployments rollback`                                  | `--yes`                       | same                | 0/1/5/6   | yes (raw)                        |
| `logs <deploymentId>`                            | C    | ✓    | **Deleted**; error points to `deployments logs <id>`             | —                             | —                   | 2         | yes (conflict)                   |

### 3.4 Output contracts

#### 3.4.1 General rules

1. **`--json` prints one JSON document on stdout.** For non-streaming commands it is the command’s documented payload at the **top level**, not wrapped in `data`/`result`. This preserves the documented `jq` paths (`deployer health --json | jq '.services[]'`, `docs/architecture/11-cli-as-a-client.md:160-163`).
2. **Errors are JSON on stdout when `--json`, and human text on stderr.** The error object is `{ "error": { "code", "kind", "message", "hint", "details" } }`. Exit code is non-zero. `--json` never emits a partial success document.
3. **Human success output goes to stdout; progress goes to stderr.** This makes `deployer start > log` clean and lets a TTY show progress without polluting a pipe.
4. **`--quiet` suppresses progress and success output.** It does not change the exit code. A fatal error still goes to stderr unless `--json` is also set, in which case the JSON error is the only output.
5. **`--json --quiet`** is the CI form: no progress, one JSON document (or NDJSON stream) and the exit code.
6. **Streaming commands use NDJSON with `--json`.** `logs -f --json` and `events -f --json` print one JSON object per line, not an array. Non-follow forms print one document with a `lines`/`items` array.
7. **Stable keys.** No id, URL, or version is used as a key. `notChecked` / `denied` follow the BFF convention: a source that failed is named, never drawn as an empty zero.
8. **No secrets.** `status`, `version`, `doctor`, `whoami`, and `config export` never print a token, password, platform secret, or unmasked database URL. `config export` redacts by default; there is no `--include-secrets`.
9. **Colour is opt-out.** ANSI is used only when stdout is a TTY and `NO_COLOR` is unset. `--no-color` wins.

#### 3.4.2 `status --json`

```json
{
    "state": "healthy",
    "detail": "Every service is healthy.",
    "node": {
        "id": "a3f1c9e2-7d4b-4c1a-9e2f-1b2c3d4e5f60",
        "local": true,
        "configuredAt": "2026-10-07T09:14:02Z"
    },
    "mode": "production",
    "imageSource": "registry",
    "stack": "swarm",
    "setup": { "transport": "hosted-relay", "uiVersion": "34-1" },
    "versions": { "build": "34.2.7", "ui": "34-1", "protocol": 1 },
    "engine": {
        "docker": "27.3.1",
        "swarm": "active",
        "managers": 1,
        "nodes": 3
    },
    "ingress": {
        "public": {
            "url": "https://app.example.com",
            "edge": "cloudflare-tunnel"
        },
        "private": { "url": "http://10.42.0.7:8080" }
    },
    "services": [
        {
            "name": "bff",
            "healthy": true,
            "reason": null,
            "image": "ghcr.io/acme/deployer-svc-bff:34.2.7",
            "source": "registry",
            "version": "34.2.7"
        },
        {
            "name": "svc-runtime",
            "healthy": true,
            "reason": null,
            "image": "ghcr.io/acme/deployer-svc-runtime:34.2.7",
            "source": "registry",
            "version": "34.2.7"
        }
    ],
    "platform": { "reachable": true, "generatedAt": "2026-12-03T10:15:00Z" },
    "relay": {
        "configured": true,
        "reachable": true,
        "url": "wss://config.example.com"
    },
    "artifacts": [
        {
            "name": "svc-bff",
            "reference": "ghcr.io/acme/deployer-svc-bff:34.2.7",
            "source": "registry",
            "version": "34.2.7",
            "digest": "sha256:…",
            "present": true,
            "pinned": true
        }
    ]
}
```

`state` is lowercase in JSON (`inactive|provisioning|healthy|degraded|stopped|failed`), matching `NodeState` (`node-status.ts:39-46`). Human output uppercases it. `mode`, `imageSource`, `stack`, `setup`, `versions`, `relay`, and `artifacts` are the dual-mode fields required by the brief; `stack` is the ownership axis (`swarm|compose|native`).

#### 3.4.3 `health --json`

```json
{
    "state": "degraded",
    "convergedAt": "2026-10-09T14:02:11Z",
    "services": [
        {
            "name": "svc-identity",
            "healthy": true,
            "url": "http://svc-identity:3102"
        },
        {
            "name": "svc-runtime",
            "healthy": false,
            "url": "http://svc-runtime:3105",
            "reason": "exit 137 (OOM), restarting",
            "attempt": 3
        },
        { "name": "bff", "healthy": true, "url": "http://svc-bff:3007" }
    ],
    "ingress": {
        "public": {
            "url": "https://app.example.com",
            "edge": "cloudflare-tunnel"
        },
        "private": { "url": "http://10.42.0.7:8080" }
    },
    "engine": {
        "docker": "27.3.1",
        "swarm": "active",
        "managers": 1,
        "nodes": 3
    },
    "mode": "production",
    "generatedAt": "2026-12-03T10:15:00Z"
}
```

This matches `docs/architecture/10-developer-journeys.md:374-390` and the archived `platformHealthSchema` (`archive/apps/api/tier/bff/src/modules/health/platform-health.schema.ts:1-35`), with `ingress`, `engine`, `convergedAt`, `mode`, and `attempt` added. `state` is `healthy|degraded|unreachable`; `unreachable` is exit 5, `degraded` exit 4.

#### 3.4.4 `doctor --json`

```json
{
    "mode": "production",
    "imageSource": "registry",
    "stack": "swarm",
    "release": { "version": "34.2.7", "gitSha": "…" },
    "endpoints": [
        {
            "name": "api",
            "url": "https://api.example.com",
            "source": "env",
            "reachable": true,
            "detail": null
        }
    ],
    "artifacts": [
        {
            "name": "svc-bff",
            "reference": "ghcr.io/acme/deployer-svc-bff:34.2.7",
            "source": "registry",
            "version": "34.2.7",
            "digest": "sha256:…",
            "present": true,
            "pinned": true
        }
    ],
    "protocol": { "cli": 1, "ui": "34-1", "compatible": true },
    "checks": [
        {
            "id": "docker",
            "label": "Docker Engine ≥ 24",
            "outcome": "ok",
            "detail": "Docker Engine 27.3.1",
            "fix": null,
            "required": true
        },
        {
            "id": "swarm",
            "label": "Swarm state",
            "outcome": "failed",
            "detail": "engine reports inactive but configuration says active",
            "fix": "Run `deployer start` to re-converge.",
            "required": true
        }
    ],
    "problems": [
        {
            "code": "SWARM_INACTIVE",
            "variable": null,
            "message": "The engine is not in a swarm, but node_config says it should be.",
            "hint": "Run `deployer start`."
        }
    ],
    "actions": [
        {
            "command": "deployer start",
            "reason": "re-converge swarm and services"
        }
    ]
}
```

This is report 12’s `doctorReportSchema` (`12-local-dev-env.md:735-770`) with `env` renamed to `mode`, plus the `checks`/`actions` arrays that make the human output a projection. Report 12 owns the mode/artifact fields; report 03 owns the check ids. The v1 check ids are `config`, `docker`, `ports`, `data-dir`, `swarm`, `database`, `bff`, `orchestrator`, `registry` (production) or `local-build` (local), and `protocol`. `runSetupPreflight` supplies `docker`/`ports`/`wireguard`/`memory`/`disk`; `doctor` adds the rest.

#### 3.4.5 `version --json`

```json
{
    "cli": "34.2.7",
    "protocol": 1,
    "mode": "production",
    "imageSource": "registry",
    "versions": { "build": "34.2.7", "ui": "34-1", "protocol": 1 },
    "configurator": {
        "version": "34-1",
        "source": "hosted",
        "digest": "sha256:…"
    },
    "artifacts": [
        {
            "name": "svc-bff",
            "reference": "ghcr.io/acme/deployer-svc-bff:34.2.7",
            "source": "registry",
            "version": "34.2.7",
            "digest": "sha256:…",
            "present": true,
            "pinned": true
        }
    ]
}
```

When the platform is down, `configurator` and `artifacts` are `null`/empty with a `notChecked: ["artifacts"]` field; the command still exits 0. `deployer --version` remains the one-line form.

`configurator.source` is `hosted` (the CDN/relay artifact) or `image` (the local setup image); `artifacts[].source` is `registry` or `local-build`. Do not conflate the UI artifact source with the tier image source.

#### 3.4.6 `projects list --json`

```json
{
    "items": [
        {
            "id": "0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60",
            "name": "Storefront",
            "description": "Customer-facing shop",
            "baseDomain": "shop.example.com",
            "archived": false,
            "ownerId": "user_…",
            "services": 4,
            "environments": 2,
            "members": 3,
            "latestRelease": null,
            "createdAt": "2026-11-01T09:00:00Z",
            "updatedAt": "2026-12-02T18:20:00Z"
        }
    ],
    "total": 1
}
```

Use the existing `projectListViewSchema` (`packages/contracts/bff/modules/service-schemas.ts:140-145`), not a CLI-only shape.

#### 3.4.7 `deployments list --json`

Use `releaseListSchema` unchanged (`packages/contracts/bff/modules/releases.ts:98-118`). The example is abridged for readability; `releaseRowSchema` (`releases.ts:33-73`) is the contract and every field it declares is present.

```json
{
    "items": [
        {
            "id": "rel_…",
            "name": "storefront-web-1",
            "serviceId": "…",
            "serviceName": "storefront-web",
            "projectId": "…",
            "projectName": "Storefront",
            "environment": "production",
            "status": "deploying",
            "source": "github",
            "branch": "main",
            "commit": "…",
            "image": null,
            "domainUrl": null,
            "createdAt": "2026-12-03T10:00:00Z",
            "finishedAt": null,
            "durationMs": null,
            "inFlight": true,
            "canCancel": true,
            "canRetry": false
        }
    ],
    "total": 1,
    "service": null,
    "notChecked": [],
    "generatedAt": "2026-12-03T10:15:00Z"
}
```

The CLI’s noun is **deployments**; the BFF’s noun is **releases**. The bridge is documented, not renamed. A future `releases` alias is reserved but not added.

#### 3.4.8 `deployments logs --json`

```json
{
    "releaseId": "rel_…",
    "lines": [
        {
            "id": "log_…",
            "at": "2026-12-03T10:00:01Z",
            "level": "info",
            "phase": "build",
            "step": "install",
            "text": "bun install --frozen-lockfile"
        }
    ],
    "total": 42,
    "hasOlder": true,
    "phases": ["build", "deploy"],
    "generatedAt": "2026-12-03T10:15:00Z"
}
```

`-f --json` emits one `releaseLogLineSchema` object per line, with `afterId`/`Last-Event-ID` resume.

#### 3.4.9 Error JSON

```json
{
    "error": {
        "code": "CLI_PLATFORM_UNREACHABLE",
        "kind": "dependency_missing",
        "message": "The platform API at https://api.example.com did not answer within 15s.",
        "hint": "Run `deployer start`, or pass `--api <url>`.",
        "details": { "url": "https://api.example.com", "timeoutMs": 15000 }
    }
}
```

Stable `code` values:

| Code                        | Meaning                                                                           | Exit                 |
| --------------------------- | --------------------------------------------------------------------------------- | -------------------- |
| `CLI_USAGE`                 | Unknown command, missing argument, bad flag value                                 | 2                    |
| `CLI_CONFIRMATION_REQUIRED` | Destructive action in a non-TTY without `--yes`                                   | 2                    |
| `CLI_AUTH_REQUIRED`         | No credential file, or `whoami` with none                                         | 6                    |
| `CLI_AUTH_EXPIRED`          | 401 from the BFF, expired token                                                   | 6                    |
| `CLI_NOT_CONFIGURED`        | `node_config` is missing/`not_started` for a command that needs a configured node | 3                    |
| `CLI_PLATFORM_UNHEALTHY`    | `health`/`status` verdict is degraded or failed                                   | 4                    |
| `CLI_PLATFORM_UNREACHABLE`  | BFF/orchestrator unreachable or timed out                                         | 5                    |
| `CLI_ENGINE_UNAVAILABLE`    | Docker daemon/swarm unavailable                                                   | 5                    |
| `CLI_ARTIFACT_UNRESOLVED`   | Registry/manifest/local build cannot resolve a required artifact                  | 5 (or 7, see §3.5.4) |
| `CLI_VERSION_MISMATCH`      | Protocol/UI/build incompatible                                                    | 1                    |
| `CLI_INTERRUPTED`           | SIGINT/SIGTERM                                                                    | 130                  |
| Domain tags                 | `AccessDenied`, `NotFound`, `Conflict`, `Unauthenticated`, …                      | mapped by kind       |

### 3.5 Exit codes and Effect plumbing

#### 3.5.1 Canonical table

| Code  | Meaning                                                                                                                                                          | Produced by                                       |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `0`   | Success. Also `PROVISIONING` (in flight is not a failure) and idempotent no-ops (`logout` when already logged out, `stop` when already stopped)                  | Any command                                       |
| `1`   | Generic failure or a typed refusal that is not one of the categories below (forbidden, conflict, not found, remote validation)                                   | Any command                                       |
| `2`   | Invalid usage: Commander parse error, unknown command, missing argument, invalid flag value, local validation, confirmation required                             | Commander boundary / input validation             |
| `3`   | Configuration required: `INACTIVE`; run `start`                                                                                                                  | `status`, client commands on an unconfigured node |
| `4`   | Platform unhealthy: `DEGRADED` or `FAILED`                                                                                                                       | `status`, `health`, `doctor`                      |
| `5`   | Engine or platform unavailable: Docker/swarm unreachable, orchestrator unreachable, BFF unreachable, `STOPPED`, dependency preflight failed, artifact unresolved | Local/client commands                             |
| `6`   | Authentication required or expired: no credential, 401, expired token                                                                                            | Client commands, `whoami --verify`                |
| `130` | Interrupted (SIGINT). Conventional, outside the 0–6 contract                                                                                                     | Any command                                       |

The source of truth for state-derived codes is `exitCodeForState` (`apps/api/shared/src/server/node-status.ts:118-140`): `healthy→0`, `inactive→3`, `degraded/failed→4`, `stopped→5`, `provisioning→0`. The CLI must call it, not re-state the table.

#### 3.5.2 Domain error → exit code

The API’s `ErrorKind` catalog is `not_found | validation | conflict | unauthorized | forbidden | dependency_missing | bad_gateway` (`packages/effect/orpc/src/map-domain-error.ts:19-27`). Map it once:

```ts
export type ExitCode = 0 | 1 | 2 | 3 | 4 | 5 | 6

export function exitCodeForError(error: {
    readonly kind: ErrorKind
}): ExitCode {
    switch (error.kind) {
        case 'unauthorized':
            return 6
        case 'validation':
            return 2
        case 'dependency_missing':
        case 'bad_gateway':
            return 5
        case 'forbidden':
        case 'conflict':
        case 'not_found':
        default:
            return 1
    }
}
```

oRPC errors that did not originate as a `DomainError` are mapped by their oRPC code: `UNAUTHORIZED→6`, `BAD_REQUEST→2`, `FORBIDDEN/NOT_FOUND/CONFLICT→1`, `FAILED_DEPENDENCY/BAD_GATEWAY/GATEWAY_TIMEOUT→5`, `INTERNAL_SERVER_ERROR→1`. Transport errors (`ServiceUnreachable`, `ServiceTimeout`) are `5`.

#### 3.5.3 How a Commander action returns the code through Effect

Commander is the parser and the help renderer. It must not contain business logic, retries, or a second async runtime.

```ts
// apps/cli/src/main.ts — the only Promise boundary
const app = await NestFactory.createApplicationContext(CliModule, {
    logger: false,
})
const host = app.get(EffectHost)

const program = buildProgram({
    run: (command) => runCommand(host, command),
})

try {
    await program.parseAsync(process.argv)
} catch (error) {
    // Commander's exitOverride() throws for usage errors and --help/--version.
    process.exitCode = commanderExitCode(error)
} finally {
    await app.close()
}
```

```ts
// apps/cli/src/commands/run-command.ts
export async function runCommand<A>(
    host: EffectHostShape,
    command: Command<A>
): Promise<void> {
    // Effect.exit captures the typed failure/interruption inside the HOST runtime,
    // so the command still runs on the app's ManagedRuntime and its services.
    const exit = await host.run(Effect.exit(command.run()))

    if (Exit.isSuccess(exit)) {
        renderSuccess(command, exit.value)
        process.exitCode = 0
        return
    }

    if (Cause.hasInterrupts(exit.cause)) {
        process.exitCode = 130
        return
    }

    const failure = Cause.findErrorOption(exit.cause)
    if (failure._tag === 'Some') {
        renderFailure(command, failure.value)
        process.exitCode = exitCodeFor(failure.value)
        return
    }

    renderDefect(exit.cause)
    process.exitCode = 1
}
```

Key properties:

- `command.run()` is an `Effect.Effect<CommandResult<A>, CommandError, Requirements>`; the requirements are yielded in the method that needs them, exactly like an oRPC `.effect()` handler (`packages/nest/effect/src/requirements.ts:211-260`).
- `EffectHost.runUnwrapped` is used when the command wants to match on the typed failure; `runCommand` above uses `host.run(Effect.exit(...))` so it can render and map without throwing. Both go through the same runtime.
- No `process.exit()` anywhere. `process.exitCode` is set once; `app.close()` runs finalizers.
- `Effect.log`/spans are the logging path. `--json` output is rendered once, after the Effect completes; progress/log events go to stderr.
- Ctrl-C interrupts the fiber, which aborts in-flight oRPC calls through `createEffectClient`; the boundary reports 130.
- Commander `exitOverride()` maps usage errors to 2 and `--help`/`--version` to 0. Unknown commands get a “did you mean” suggestion from Commander, not a hand-rolled parser.

#### 3.5.4 Proposed extension: exit 7 (artifact/endpoint resolution)

Report 12 proposes a seventh code for “production cannot resolve its registry/manifest/relay” (`12-local-dev-env.md:782-790`). This report keeps **0–6** as the published contract because `docs/architecture/11-cli-as-a-client.md:169-181` and `docs/architecture/13-readiness-and-preflight.md:229-240` already define it, and scripts branch on it.

The trade-off:

| Option                                | Pro                                                                | Con                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Map artifact/endpoint failures to `5` | No table change; 5 already means “required dependency unavailable” | A script cannot distinguish “Docker is down” from “the registry URL is missing” without parsing the error code |
| Add `7`                               | Distinct, actionable; report 12 already uses it                    | Breaks the published 0–6 table; every SDK/script must learn it; docs 11.6/13.10 must change                    |

**Recommendation:** keep `5` in v1 and expose the distinction in the JSON `error.code` (`CLI_ARTIFACT_UNRESOLVED`, `DEPLOYER_REGISTRY_MISSING`, `DEPLOYER_RELEASE_MISSING`, `DEPLOYER_RELAY_MISSING`). If the operator wants a distinct exit, approve `7` **before** v1 and update the two canonical tables in the same change. Do not ship an undocumented 7.

### 3.6 Which commands must work with the platform down

| Command                                                           | Platform down?          | Why                                                                                                                                 |
| ----------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `status`                                                          | **Must**                | Reads `node_config` + engine; the whole point is to answer when nothing runs (`docs/architecture/10-developer-journeys.md:397-399`) |
| `start`                                                           | **Must**                | Boots or configures; the platform does not exist yet                                                                                |
| `stop`                                                            | **Must**                | Stops what `start` started; needs engine/orchestrator, not BFF                                                                      |
| `join <url>`                                                      | **Must** (local side)   | The _remote_ cluster must be up; this node’s platform is not                                                                        |
| `upgrade`                                                         | **Must**                | Local version + local DB + engine; registry may be remote                                                                           |
| `doctor`                                                          | **Must**                | Diagnoses the machine; must answer when broken                                                                                      |
| `version`                                                         | **Must**                | Reads the binary/manifest; artifacts may be unresolved                                                                              |
| `logs <platform-service>`                                         | **Must**                | The failure you are diagnosing usually killed the BFF                                                                               |
| `restart <platform-service>`                                      | **Must**                | The recovery action for a dead service                                                                                              |
| `configure`                                                       | **Must**                | Fresh node / BFF down; configurator is local or relayed                                                                             |
| `logout`                                                          | **Must**                | Local file delete                                                                                                                   |
| `whoami` (cached)                                                 | **Must**                | Prints the stored login; `--verify` may fail 5                                                                                      |
| `mesh admission` / `retry-admission`                              | **Should** (node agent) | The agent can answer without the BFF; fall back to BFF if needed                                                                    |
| `mesh connect`                                                    | **Must** (local side)   | The remote public API must be up; the local platform is irrelevant                                                                  |
| `login`                                                           | **No**                  | Needs the BFF’s Better Auth surface                                                                                                 |
| `whoami --verify`                                                 | **No**                  | Needs `settings.account`                                                                                                            |
| `config *`                                                        | **No**                  | Client mode by definition; `status`/`doctor` carry the offline config summary                                                       |
| `projects *`, `services *`, `deployments *`, `nodes *`, `users *` | **No**                  | Platform data                                                                                                                       |
| `health`, `events`                                                | **No**                  | Platform roll-up/stream                                                                                                             |
| `containers exec`, `env *`                                        | **No**                  | Runtime/project service                                                                                                             |
| `mesh guests *`                                                   | **No**                  | Fleet/agent via BFF                                                                                                                 |
| `deploy`, `rollback` (aliases)                                    | **No**                  | Platform mutations                                                                                                                  |

The client commands fail **5** when the BFF is unreachable and **6** when it answers 401. They never fail 3 just because the BFF is down; 3 is reserved for a readable `node_config` that says `INACTIVE`.

### 3.7 Compatibility decisions

| Old command                           | Decision                                                                                                                                                            | New canonical                                         | Removal                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `status` (lists projects)             | **Delete semantics.** The name is too valuable to keep for a project list.                                                                                          | `status` = node state; `projects list` = the old list | At the first v2 release. Since `apps/cli` is private and `0.1.0`, there are no external users.                                    |
| `logs <deploymentId>`                 | **Delete.** Overloading `logs` would make the argument’s meaning depend on a lookup.                                                                                | `deployments logs <id>`; `logs <platform-service>`    | At the first v2 release. The error for a UUID-looking argument says: “Deployment logs moved to `deployer deployments logs <id>`.” |
| `deploy <serviceId>`                  | **Deprecated alias.** Keep for one release; print a stderr warning.                                                                                                 | `deployments create <serviceId>`                      | Gate E (after the v2 command surface is proven)                                                                                   |
| `rollback <id> [target]`              | **Deprecated alias.**                                                                                                                                               | `deployments rollback <id> [target]`                  | Gate E                                                                                                                            |
| `exec <containerId> <cmd...>`         | **Deprecated alias.**                                                                                                                                               | `containers exec <containerId> -- <cmd...>`           | Gate E                                                                                                                            |
| `env set <projectId> <environmentId>` | **Signature change.** The BFF is service-scoped; a project-scoped read-modify-write is the wrong model and loses secrets.                                           | `env set <serviceId> <environmentId> <K=V...>`        | At the first v2 release                                                                                                           |
| `mesh admission` / `retry-admission`  | **Keep names.** They are node-local facts.                                                                                                                          | same                                                  | —                                                                                                                                 |
| `mesh admissions list/issue/revoke`   | **Rename to `mesh guests`; keep `mesh admissions` as a deprecated alias.** “Admissions” collides with fleet capacity admissions (`fleet.admissions` is CPU/memory). | `mesh guests *`                                       | Gate E                                                                                                                            |
| `mesh connect <token>`                | **Keep.** Public, no auth, writes the profile.                                                                                                                      | same                                                  | —                                                                                                                                 |
| `whoami`                              | **Keep, enrich.**                                                                                                                                                   | same                                                  | —                                                                                                                                 |
| `login`                               | **Keep mechanism, rewrite plumbing.** Device flow is correct; raw fetch/async body is not.                                                                          | same                                                  | —                                                                                                                                 |
| `.version('0.1.0')`                   | **Keep `--version` as the one-line form; add `version` for the full report.**                                                                                       | `version`                                             | —                                                                                                                                 |

**What is deleted, when, and what proves the replacement**

| Deleted                                         | When                          | Proof                                                                                                            |
| ----------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `apps/cli/src/api.ts` raw `fetch` transport     | Phase 1 (client reads)        | Every client command goes through the typed oRPC client; a lint rule bans `fetch(` in `apps/cli/src/commands/**` |
| `apps/cli/src/commands.ts` async command bodies | Phase 1–3, command by command | Each command has an Effect spec; `rg "export async function (status                                              | deploy | logs | rollback | exec | setEnv)"` returns nothing |
| `apps/cli/src/device-flow.ts` raw polling loop  | Phase 2                       | `DeviceFlow` is a `Context.Service`; the spec fakes the fetch and asserts the Effect failure channel             |
| Old `status`/`logs` semantics                   | First v2 release              | Command specs assert `status` reads `node_config` and `logs` resolves a platform service                         |
| `deploy`/`rollback`/`exec` aliases              | Gate E                        | `deployer --help` no longer lists them; a test asserts the aliases print a deprecation warning                   |

### 3.8 Prioritized build order

| Phase                        | Commands                                                                                                    | Why first                                                                                                                                   | Acceptance                                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 — foundation**          | `status`, `version`, `doctor`, `login`, `logout`, `whoami`                                                  | Proves the Nest+Effect+Commander runtime, output renderer, exit mapping, credential store, and typed client. `status`/`doctor` need no BFF. | `status` answers on an empty config dir with no platform; `status --json` matches the schema; `doctor` exits 4/5 correctly; `login` stores `0600`; `whoami` never prints a token |
| **P1 — read-only client**    | `health`, `projects list/show`, `services list`, `deployments list/logs`, `nodes list`, `users list`        | Read-only, low risk; proves every contract mapping and `notChecked` rendering                                                               | Each command returns the BFF shape unchanged; `--json` round-trips; a 401 exits 6 and a down BFF exits 5                                                                         |
| **P2 — mutations**           | `services redeploy`, `deployments create/rollback`, `users invite`, `env list/set/unset`, `containers exec` | Confirmation/`--yes`, one-shot tokens, idempotency                                                                                          | Non-TTY without `--yes` exits 2; `--yes` succeeds; `users invite` prints the one-time token; `env set` preserves secrets                                                         |
| **P3 — lifecycle**           | `start`, `stop`, `join`, `upgrade`, `logs <platform-service>`, `restart <platform-service>`                 | Needs the missing orchestrator `stop`/`upgrade`/`platformLogs`/`restartPlatformService` procedures (report 03/09).                          | Fresh node → `start` → HEALTHY; `stop` → STOPPED; `start` resumes; `upgrade --check` reports the path; `logs bff` works with the BFF down                                        |
| **P4 — configurator/config** | `configure`, `config get/set/export/diff`, `events -f`                                                      | Needs the configurator session integration (06/09) and the config contract (this report)                                                    | `configure --set` uses the same validation/apply as the UI; `config export` redacts; `events -f` resumes after a drop                                                            |
| **P5 — legacy cleanup**      | `deploy`, `rollback`, `exec`, `mesh admissions` aliases                                                     | Only after the canonical commands are proven                                                                                                | Aliases warn; Gate E removes them                                                                                                                                                |

Do **not** build `start` first. It is the most complex command and depends on the orchestrator contracts and the configurator transport. Build the read-only local/client surface first; it proves the runtime and gives the operator value immediately.

### 3.9 Delete/keep table for current `apps/cli`

| Current item                          | File:line                | Action                                     | Replacement                                              |
| ------------------------------------- | ------------------------ | ------------------------------------------ | -------------------------------------------------------- |
| `program.version('0.1.0')`            | `main.ts:26`             | **Keep** `--version`; add `version`        | `version` command                                        |
| `login` action                        | `main.ts:32-44`          | **Rewrite**                                | `LoginCommand` Effect + `DeviceFlow` service             |
| `status` action                       | `main.ts:46-51`          | **Delete semantics**                       | `status` = node state; `projects list`                   |
| `deploy` action                       | `main.ts:53-59`          | **Keep as deprecated alias**               | `deployments create`                                     |
| `logs` action                         | `main.ts:61-67`          | **Delete semantics**                       | `deployments logs`; `logs <platform-service>`            |
| `rollback` action                     | `main.ts:69-74`          | **Keep as deprecated alias**               | `deployments rollback`                                   |
| `exec` action                         | `main.ts:76-81`          | **Keep as deprecated alias**               | `containers exec`                                        |
| `mesh admission`                      | `main.ts:86-90`          | **Keep**                                   | `mesh admission` (local/BFF)                             |
| `mesh retry-admission`                | `main.ts:91-95`          | **Keep**                                   | `mesh retry-admission`                                   |
| `env set`                             | `main.ts:97-104`         | **Keep namespace, change signature**       | `env set <serviceId> <environmentId>`                    |
| `whoami`                              | `main.ts:106-114`        | **Keep, enrich**                           | `whoami --json`                                          |
| `mesh connect`                        | `main.ts:116-121`        | **Keep**                                   | `mesh connect` (public describe)                         |
| `mesh admissions list`                | `main.ts:123-132`        | **Rename**                                 | `mesh guests list`                                       |
| `mesh admissions issue`               | `main.ts:134-158`        | **Rename**                                 | `mesh guests issue`                                      |
| `mesh admissions revoke`              | `main.ts:160-165`        | **Rename**                                 | `mesh guests revoke`                                     |
| `status()` project list               | `commands.ts:44-54`      | **Delete**                                 | `projects.list`                                          |
| `deploy()` raw `/deployments/trigger` | `commands.ts:62-73`      | **Delete**                                 | `releases.trigger`                                       |
| `logs()` raw `/deployments/:id/logs`  | `commands.ts:79-88`      | **Delete**                                 | `releases.logs`                                          |
| `rollback()` raw                      | `commands.ts:90-117`     | **Delete**                                 | `releases.rollback`                                      |
| `meshAdmission()` raw                 | `commands.ts:120-132`    | **Delete**                                 | `fleet.membership.overlay` / node agent                  |
| `retryMeshAdmission()` raw            | `commands.ts:146-156`    | **Delete**                                 | `fleet.retryOverlay` / node agent                        |
| `setEnv()` read-modify-write          | `commands.ts:170-210`    | **Delete**                                 | per-key `services.variables`                             |
| `exec()` raw terminal SSE             | `commands.ts:219-295`    | **Delete**                                 | `containers.terminal*`                                   |
| `meshConnect()` raw public fetch      | `commands.ts:340-380`    | **Keep behaviour, rewrite transport**      | public `mesh.describe`                                   |
| `meshIssueAdmission()` raw            | `commands.ts:383-406`    | **Delete**                                 | `fleet.issueGuest`                                       |
| `meshListAdmissions()` raw            | `commands.ts:409-429`    | **Delete**                                 | `fleet.membership`                                       |
| `meshRevokeAdmission()` raw           | `commands.ts:432-440`    | **Delete**                                 | `fleet.revokeGuest`                                      |
| `api.ts` raw fetch                    | `api.ts:35-93`           | **Delete**                                 | `PlatformClient` typed oRPC                              |
| `apiBase()` default 3001              | `api.ts:14-21`           | **Delete**                                 | `DEPLOYER_API_URL` → credential `apiUrl` → local default |
| `device-flow.ts` raw polling          | `device-flow.ts:38-165`  | **Keep algorithm, wrap in Effect service** | `DeviceFlow`                                             |
| `credentials.ts` file store           | `credentials.ts:16-64`   | **Keep**                                   | `CredentialStore` service                                |
| `__tests__/*`                         | `apps/cli/src/__tests__` | **Keep and extend**                        | Add command/exit-code specs                              |

---

## 4. Dual-mode impact

### 4.1 Two axes, not one mode

| Axis                     | Values                                          | Env                                                                | Owner           | Reported as                                  |
| ------------------------ | ----------------------------------------------- | ------------------------------------------------------------------ | --------------- | -------------------------------------------- |
| **Delivery environment** | `production` (default), `local`                 | `DEPLOYER_ENV`                                                     | report 12       | `status.mode`, `version.mode`, `doctor.mode` |
| **Artifact source**      | `registry`, `local-build`                       | `DEPLOYER_IMAGE_SOURCE` (defaults from `DEPLOYER_ENV`)             | report 11/12    | `status.imageSource`, `artifacts[].source`   |
| **Platform ownership**   | `swarm`, `compose`, `native`                    | `ORCHESTRATOR_MODE` / `DEPLOYER_MODE` (existing, not the CLI mode) | report 03/09    | `status.stack`, `doctor.stack`               |
| **Setup transport**      | `hosted-relay`, `local-compose`, `local-direct` | `DEPLOYER_RELAY_URL`, `DEPLOYER_SETUP_UI_URL`                      | report 05/07/12 | `status.setup.transport`                     |

`production` + `local-build` is not a fourth mode; it is a per-run artifact override for testing the production images locally. Report 12 recommends refusing it unless `--allow-local-build` is explicit; this report follows that.

### 4.2 Commands that expose or select the mode

| Command            | Exposes                                                                                   | Selects                              | Behaviour                                                                                                                                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `status`           | `mode`, `imageSource`, `stack`, `setup.transport`, `versions`, `artifacts`, `relay`       | —                                    | Always reports the resolved mode/source, even when the platform is down. In `production` with unresolved artifacts, `artifacts` is empty and `notChecked: ["artifacts"]`; state still answers.                                                               |
| `start`            | `mode`, `imageSource`, `setup.transport`, `session`                                       | `--env`, `--image-source`            | Resolves the artifact plan first. In `production` with no registry/manifest, fails **before** doing anything, exit 5 (or 7, see §3.5.4), message names the missing variable. In `local`, builds/uses the local production images; never silently falls back. |
| `stop`             | `mode`, `stack`                                                                           | `--env`                              | Stops only what this mode owns. In `compose`, refuses (exit 1) and prints the Compose command; it never stops a Compose-owned stack.                                                                                                                         |
| `upgrade`          | `mode`, `imageSource`, `from`, `to`                                                       | `--env`, `--image-source`, `--check` | `--check` only compares versions and prints the path; no mutation. In `compose`, refuses (exit 1). In `production`, requires the release manifest.                                                                                                           |
| `join`             | `mode`, `setup.transport`                                                                 | `--env`                              | `production` joins with the hosted relay; `local` joins with the local setup transport. The join token is the same.                                                                                                                                          |
| `doctor`           | `mode`, `imageSource`, `stack`, `release`, `endpoints`, `artifacts`, `protocol`, `checks` | `--env`, `--image-source`            | In `production`, checks registry/manifest reachability and digest pinning; in `local`, checks the prod Dockerfiles/build context and local image presence.                                                                                                   |
| `version`          | `mode`, `imageSource`, `versions`, `configurator`, `artifacts`                            | `--env`, `--image-source`            | Prints the CLI/protocol always; UI/artifact versions only when resolvable.                                                                                                                                                                                   |
| `configure`        | `mode`, `setup.transport`, `session`                                                      | `--env`                              | `production` opens the hosted UI/relay; `local` opens the local compose UI/direct session. The same protocol and the same apply pipeline.                                                                                                                    |
| `logs` / `restart` | —                                                                                         | —                                    | Act on whatever is running; `status` tells the operator which mode it is.                                                                                                                                                                                    |
| `health`           | `mode`, `artifacts`                                                                       | —                                    | The BFF roll-up includes the image references it read from the orchestrator.                                                                                                                                                                                 |

### 4.3 `status` and `start` reporting

Human `status` (both modes):

```console
$ deployer status
Deployer 34.2.7 (protocol 1)
Mode     production · images registry
Node     a3f1c9e2-…  (this machine)

State    HEALTHY
         Every service is healthy.

Owner    swarm · 1 manager, 3 nodes
Engine   docker 27.3.1
Ingress  public  https://app.example.com (cloudflare-tunnel)
         private http://10.42.0.7:8080 (mesh)
UI       34-1 (hosted)

Services
  bff             healthy  registry 34.2.7
  svc-identity    healthy  registry 34.2.7
  svc-runtime     healthy  registry 34.2.7
```

Local mode replaces the first lines:

```console
Mode     local · images local-build
Owner    compose (compose-prod)
UI       34-1 (image, sha256:…)
Engine   docker 27.3.1
```

`start` prints the same mode/source/owner block before progress, and its final summary repeats them. `start --json` includes `mode`, `imageSource`, `stack`, `setup`, `versions`, `session` (when a configurator session was opened), `durationMs`, and the final `status` payload.

### 4.4 Artifact provenance

The CLI must not infer provenance from a tag suffix. `ArtifactResolver` returns a typed plan; the command prints it. Every artifact carries:

```ts
export type ArtifactRef = {
    readonly name: string
    readonly reference: string // image ref or local tag
    readonly source: 'registry' | 'local-build'
    readonly version: string
    readonly digest: string | null
    readonly present: boolean
    readonly pinned: boolean
}
```

The Zod shape used by `--json` (and by `platform.health`) is the same fields:

```ts
export const artifactRefSchema = z.object({
    name: z.string(),
    reference: z.string(),
    source: z.enum(['registry', 'local-build']),
    version: z.string(),
    digest: z.string().nullable(),
    present: z.boolean(),
    pinned: z.boolean(),
})
```

`status`/`version`/`doctor` read the same `ArtifactRef[]`. In `production`, `pinned` must be true for a release; a floating tag is a `doctor` failure (`DEPLOYER_ARTIFACT_UNPINNED`). In `local`, `present` is the local image existence check; `pinned` is not required.

### 4.5 Keeping the Compose workflow usable

The hard rule is: **the CLI never edits, rewrites, or makes mandatory any Compose file.** The existing stacks (`docker-compose.prod.yml`, `docker-compose.dev.yml`, `docker-compose.services.dev.yml`, `common/**`) must keep working unchanged.

| Situation                                                                                      | CLI behaviour                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compose owns the platform (`ORCHESTRATOR_MODE=compose`, `status.stack=compose`)                | `status` reports `Owner compose` and exits 0/4/5 from the derived state. `start` prints “Compose owns this stack; start it with `bun --bun run dev` (or the prod compose command)” and does **not** found a swarm or schedule services. It exits 0 if the stack is healthy, 5 if not. `stop`/`restart`/`upgrade` refuse with exit 1 and print the Compose command; they do not stop containers they do not own. |
| Local mode, `compose-prod` profile (`DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`) | `start` builds the production images from the existing prod Dockerfiles and runs the existing prod Compose file with the `:local` tags. It passes env/argv; it never writes a Compose file. The orchestrator runs inside the stack and owns the swarm.                                                                                                                                                          |
| Local mode, `compose-dev` profile                                                              | The CLI targets the loopback ingress (`http://api.deployer.localhost`) and the setup UI (`http://setup.deployer.localhost` or `127.0.0.1:3016`). The orchestrator’s full contract is not published; `status`/`doctor` read `node_config`/engine directly and report `orchestrator: not published (compose-dev)` with the alternatives.                                                                                     |
| Production                                                                                     | `start` pulls/schedules the registry images; no Compose is involved.                                                                                                                                                                                                                                                                                                                                            |
| Any mode                                                                                       | The CLI never adds a service to a Compose file, never requires a new Compose service, and never rewrites a file at runtime. `doctor` checks that the Compose file the local stack names is present and readable; it never writes one.                                                                                                                                                                           |

This is the only way “online is the default” and “the Compose stacks keep working” can coexist without two owners of the same containers.

### 4.6 Mode failure behaviour

| Failure                                                    | Command              | Exit     | Message                                                                                                                                                          |
| ---------------------------------------------------------- | -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `production` + no `DEPLOYER_REGISTRY_URL`/manifest         | `start`, `upgrade`   | 5 (or 7) | “Production requires a release manifest/registry. Set `DEPLOYER_REGISTRY_URL`/`DEPLOYER_RELEASE_VERSION`, or run with `--env local --image-source local-build`.” |
| `production` + `local-build` without `--allow-local-build` | `start`, `upgrade`   | 2        | “`production` + `local-build` is refused; pass `--allow-local-build` only for a production-image test.”                                                          |
| `local` + no local image/build context                     | `start`              | 5        | “Local mode needs the production Dockerfiles/build context; the resolver found neither a local image nor a buildable context.”                                   |
| `compose` owner + `stop`                                   | `stop`               | 1        | “Compose owns this stack; run `docker compose … stop` (or `bun --bun run dev:down`).”                                                                            |
| Protocol/UI mismatch                                       | `start`, `configure` | 1        | `CLI_VERSION_MISMATCH` with both versions and the required update direction.                                                                                     |

The key rule: **`production` may be non-functional before the registry/hosted side exists, but it fails clearly and never silently falls back to local artifacts.**

---

## 5. Stack alignment

### 5.1 The one execution path

```text
Commander action
  → typed Command provider (Nest)
  → Effect.Effect<CommandResult, CommandError, Requirements>
  → EffectHost.run(Effect.exit(...)) / runUnwrapped (one boundary)
  → exit-code mapping + output renderer
```

Rules, all binding:

- **Commander only parses and renders help.** No business logic, no retries, no `fetch`, no `await` except the one boundary call.
- **Every command body is `Effect.gen(function* () { … })`.** Requirements are yielded in the method that needs them, not captured in a constructor closure.
- **Services are `Context.Service` tags with `static readonly live`.** No `make*`, `serviceOver`, `Ports`, `implOverPorts`.
- **The CLI is a NestJS application context.** `NestFactory.createApplicationContext(CliModule)`; the same `EffectHost`/`EffectRuntime`/`procedure` primitives the API uses. No second DI container, no second runtime.
- **`Effect.log`/spans are the logging path.** `--json` is rendered once after the Effect completes; progress/log events go to stderr or the event stream, never mixed into the JSON document.
- **Interruption is honored.** Ctrl-C interrupts the fiber; `createEffectClient` aborts the in-flight RPC; the boundary maps to 130.

### 5.2 Client commands use typed oRPC clients, not raw fetch

Every client command calls a procedure on `bffContract` through a typed client:

```ts
// apps/cli/src/client/platform-client.ts
import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createEffectClient } from '@orpc/effect'
import { StreamLinkPlugin } from '@deployer/orpc-utils'
import { bffContract } from '@deployer/bff-contracts'

export type PlatformClientShape = {
    readonly effect: EffectClient<ContractRouterClient<typeof bffContract>>
}

export class PlatformClient extends Context.Service<
    PlatformClient,
    PlatformClientShape
>()('cli/PlatformClient') {
    static readonly live = class implements PlatformClientShape {
        constructor(private readonly credentials: Credentials) {}

        private link() {
            return withLinkPlugins(
                new OpenAPILink(bffContract, {
                    origin: this.credentials.apiUrl,
                    headers: authHeaders(this.credentials),
                }),
                [new StreamLinkPlugin(bffContract)]
            )
        }

        get effect() {
            return createEffectClient(
                createORPCClient<ContractRouterClient<typeof bffContract>>(
                    this.link()
                )
            )
        }
    }
}
```

- `OpenAPILink` is the BFF’s transport (the dashboard uses the same: `apps/dashboard/src/lib/orpc/index.ts:24-36`).
- `StreamLinkPlugin` reconciles the contract’s stream outputs for Effect callers; the dashboard uses `ObservableLinkPlugin` for browser callers. Do not add a second SSE parser.
- `ServiceClient`/`effectClientFor` are for **service-to-service** calls (`apps/api/shared/src/server/service-client.ts:48-120`). The CLI is an external client; it uses `createORPCClient` + `OpenAPILink` + `createEffectClient`, which is the documented external pattern (`00-stack-alignment.md:62-83`).
- No raw `fetch` for a platform operation that has a contract. The only allowed non-oRPC HTTP surfaces are Better Auth’s device endpoints and a public health probe; both are wrapped in an Effect service.

### 5.3 Local commands reuse the existing Effect services

Local commands must not re-implement Docker, SQLite, swarm, or preflight:

| Need                           | Reuse                                               | Where                                                                                                                                     |
| ------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Read `node_config`             | `NodeConfigRepository` / `LocalNodeConfig`          | `packages/node-state/src/nodes/node-config.repository.ts:342`; `apps/api/shared/src/core/modules/node-state/local-node-config.service.ts` |
| Derive state                   | `deriveNodeState`                                   | `apps/api/shared/src/server/node-status.ts:64-115`                                                                                        |
| Docker/swarm facts             | `DockerEngine` / `SwarmParticipation`               | `packages/docker/src/engine/docker-engine.ts`; `apps/api/shared/src/core/modules/swarm/**`                                                |
| Preflight checks               | `runSetupPreflight`                                 | `apps/api/shared/src/core/modules/setup/setup-preflight.ts:22-55`                                                                         |
| Boot/stop/upgrade/logs/restart | `OrchestratorClient` over the orchestrator contract | `packages/contracts/orchestrator/modules/orchestrator/index.ts:260-271`                                                                   |
| Artifact resolution            | `ArtifactResolver`                                  | report 12 (`apps/cli/src/artifacts/resolver.ts`)                                                                                          |

The CLI may read the engine directly for `status`/`doctor` (observation), but it must not become a second Docker/swarm **owner**. Mutating lifecycle actions (`stop`, `upgrade`, `restart`, platform logs) go through the orchestrator contract. That is why §6 adds `orchestrator.stop`, `orchestrator.upgrade`, `orchestrator.platformLogs`, and `orchestrator.restartPlatformService`.

### 5.4 Outputs and exit codes map from the same domain errors

- Commands return typed `CommandResult` values, not preformatted strings. The renderer owns human/JSON formatting.
- Domain failures stay in the Effect error channel. The boundary maps them once, using `ErrorKind` (the same catalog the oRPC boundary uses: `packages/effect/orpc/src/map-domain-error.ts:19-27`).
- A command never throws a `CliError` for a domain refusal; it fails with the domain error, and `runCommand` maps it. This keeps the CLI and the API agreeing on `unauthorized`/`forbidden`/`not_found`/`conflict`.
- `--json` errors are a projection of the same error object; there is no second error vocabulary.

### 5.5 What is explicitly not re-implemented

| Not built                      | Reused instead                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------- |
| A second HTTP/JSON client      | `createORPCClient` + `OpenAPILink` + `createEffectClient`                         |
| A second retry/deadline layer  | `ServiceClient`/`service-fetch.ts` conventions; `createEffectClient` interruption |
| A second error normalizer      | `catchDomainErrors`/`mapDomainError` + the CLI exit mapper                        |
| A second setup state machine   | orchestrator `setupState` + `deriveNodeState`                                     |
| A second Docker/swarm owner    | orchestrator procedures + `DockerEngine` for reads                                |
| A second SSE/WebSocket framing | oRPC event iterators / `StreamLinkPlugin`                                         |
| A second config validator      | the configurator’s `configuration.validate` + `implementation.start`              |
| A second credential store      | `credentials.ts` file format, wrapped in a service                                |

---

## 6. Contracts and schemas

This section names what the command surface needs. Implementation ownership: BFF additions are BFF work; orchestrator additions are report 03/09; configurator/registry are reports 06/11.

### 6.1 BFF additions (required)

#### 6.1.1 `projects.list` / `projects.get`

The schemas and read service already exist but are not mounted:

- `projectListViewSchema`, `projectDetailViewSchema`: `packages/contracts/bff/modules/service-schemas.ts:140-166`
- `ProjectsReadService.list/detail`: `apps/api/tier/bff/src/modules/projects/services/projects-read.service.ts:78-160`
- Missing from `projectsContract`: `packages/contracts/bff/modules/projects.ts:126-132`

Add:

```ts
export const projectListContract = projectListOps
    .list()
    .path('/projects')
    .input((b) => b.query(projectListQuerySchema))
    .output(projectListViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectGetContract = projectDetailOps
    .read({ idFieldName: 'projectId', idSchema: z.string() })
    .input((b) => b.params((p) => p`/projects/${p('projectId', z.string())}`))
    .output(projectDetailViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectsContract = oc.router({
    list: projectListContract,
    get: projectGetContract,
    create: projectCreateContract,
    addDomain: projectAddDomainContract,
    verifyDomain: projectVerifyDomainContract,
    removeDomain: projectRemoveDomainContract,
    resourceConfig: resourceConfigContract,
})
```

Controller methods use `procedure(...).use(requireAuth()).use(accessDelegated(...)).effect(...)` exactly like the existing `create` (`apps/api/tier/bff/src/modules/projects/controllers/projects.controller.ts:21-40`). No business logic in the BFF.

#### 6.1.2 `services.list`

The project service’s `service.crud.list` already supports `projectId`, pagination, and sorting (`packages/contracts/runtime/modules/deployment/list.ts` has the same filter pattern; the project service list is `packages/contracts/project/modules/service/list.ts:50-70`). Add:

```ts
export const serviceListContract = serviceOps
    .list(serviceListConfigSchemas)
    .path('/services')
    .output(
        z.object({
            data: z.array(projectServiceRowSchema),
            meta: listMetaSchema,
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
```

The BFF controller delegates to `ScreenReadService.listServices(query)` (`apps/api/tier/bff/src/modules/shared/services/screen-read.service.ts:120-125`), which already exists.

#### 6.1.3 `releases.list` filters

Add to `releaseListInputSchema` (`packages/contracts/bff/modules/releases.ts:75-95`):

```ts
projectId: z.uuid().optional(),
statuses: z.array(releaseStatusSchema).min(1).max(8).optional(),
```

Map `--state running` to `statuses: ['queued','building','deploying']`. Keep `status` for one-value filters. The runtime deployment list already supports `projectId` (`packages/contracts/runtime/modules/deployment/list.ts:35-40`), so the BFF passes it through.

#### 6.1.4 `platform.health`

Restore the archived service and schema (`archive/apps/api/tier/bff/src/modules/health/platform-health.schema.ts`, `services/platform-health.service.ts`) and extend:

```ts
export const platformHealthViewSchema = z.object({
    state: z.enum(['healthy', 'degraded', 'unreachable']),
    convergedAt: z.string().nullable(),
    services: z.array(
        serviceHealthSchema.extend({
            attempt: z.number().int().nonnegative().optional(),
        })
    ),
    ingress: z
        .object({
            public: z.object({
                url: z.string().nullable(),
                edge: z.string().nullable(),
            }),
            private: z.object({ url: z.string().nullable() }),
        })
        .nullable(),
    engine: z
        .object({
            docker: z.string().nullable(),
            swarm: z.string().nullable(),
            managers: z.number().int().nonnegative().nullable(),
            nodes: z.number().int().nonnegative().nullable(),
        })
        .nullable(),
    mode: z.enum(['production', 'local']),
    artifacts: z.array(artifactRefSchema),
    generatedAt: z.string(),
})
```

Expose it as a **public** procedure (no `requireAuth()`) and as `GET /health/platform` for probes. The archived controller is explicit about why: a readiness endpoint that requires a session always fails for Compose/ingress probes (`archive/.../platform-health.controller.ts:20-35`). `health` therefore never exits 6; it exits 0/4/5.

#### 6.1.5 `events`

`fleet.activity` is a paged read (`packages/contracts/bff/modules/fleet.ts:971-987`); it has no `since`/`after` and no stream. **It is engine activity (container/image/network/service events), not a domain event bus.** The docs’ “platform event stream” (`11-cli-as-a-client.md:91`) has no contract today; if the operator means releases, invitations, and incidents, that is a different composition and must be designed as one. Do not silently label engine events as platform events. For v1, `events` reads engine activity and says so in the help text. Add:

```ts
export const fleetActivityStreamContract = standard
    .zod(fleetEngineEventSchema, 'fleetActivityStream')
    .list()
    .path('/fleet/activity/stream')
    .input((b) =>
        b.query(
            z.object({
                afterId: z.string().optional(),
                sources: z
                    .array(fleetEngineEventSourceSchema)
                    .max(12)
                    .optional(),
            })
        )
    )
    .output((b) => b.observable(fleetEngineEventSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
```

For Effect callers, provide a `streamed`/`eventIterator` variant in the same module if `createEffectClient` cannot consume the observable; do not add a second endpoint. Report 06 owns the streaming reconciliation.

#### 6.1.6 `config` facade

Add a small BFF router that composes the existing node/network/settings reads and delegates writes to the configurator apply pipeline:

```ts
export const effectiveConfigSchema = z.object({
    node: z.object({
        id: z.string(),
        strategy: z.enum(['local', 'remote']),
        version: z.string().nullable(),
        configuredAt: z.string().nullable(),
    }),
    database: z.object({
        provisioning: z.enum(['local', 'external']),
        urlMasked: z.string().nullable(),
    }),
    network: z.object({
        publicDomain: z.string().nullable(),
        privateDomain: z.string(),
        consoleVisibility: z.enum(['private', 'public']),
        edge: z.string().nullable(),
        publicLane: z.enum([
            'serving',
            'off',
            'paused',
            'notConfigured',
            'unverified',
        ]),
    }),
    dashboard: z.object({
        managed: z.boolean(),
        origin: z.string().nullable(),
    }),
    swarm: z.object({
        mode: z.enum(['create', 'join']),
        policy: z.enum(['auto', 'manager', 'worker']),
    }),
})
```

`deployment.mode`/`imageSource` are **not** part of the BFF payload: they are CLI-resolved facts (`DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE`) and the BFF runs inside the platform, not on the operator’s laptop. The CLI merges them into `config export`/`config get deployment.*` from its own `ArtifactResolver`; it must not ask the BFF to echo a client-side mode.

```ts
export const configContract = oc.router({
    effective: configEffectiveContract, // read; redacted
    get: configGetContract, // read one dotted key
    set: configSetContract, // validate + apply one key
    export: configExportContract, // effective, redacted, optional file is client-side
    diff: configDiffContract, // current vs defaults
})
```

`config.set` must call the **same** validation/apply path as `configure --set` and the UI. It is not a second config writer. If the change needs an interactive choice, the procedure returns `{ applied: false, needsInteraction: true, session }` and the CLI opens the configurator; it never guesses.

**Important:** `domain`/`edge` are not in the current setup input (`packages/contracts/entities/src/entities/setup/index.ts:118-185`; `apps/setup/src/lib/setup/machine.ts:30-50`). Until the configurator collects them, `config set domain=…` must be implemented as a `network.prepareDomain`/`network.servePublicLane` operation, not as a `node_config` write. The CLI key can exist, but the BFF `config.set` must route it to the network contract.

#### 6.1.7 `fleet.issueGuest` scope

`fleetIssueGuestInputSchema` is `{ttlHours?, nodeId?}` (`packages/contracts/bff/modules/fleet.ts:1088-1095`), but the fleet service’s `meshIssueAdmissionInput` supports `scope` (`packages/contracts/fleet/modules/mesh/admissions.ts:45-61`) and `fleetGuestSchema` reports `scope` (`fleet.ts:234-243`). Add:

```ts
scope: z.array(z.string().max(128)).max(32).optional(),
```

and pass it through. Without this, `mesh guests issue --scope` is a lie.

#### 6.1.8 Public `mesh.describe`

`mesh connect <token>` needs a session-less “what would this token admit?” answer. The fleet contract has `meshDescribeAdmissionContract` (`packages/contracts/fleet/modules/mesh/admissions.ts:147-155`), but the BFF does not expose it. Add a **public** BFF procedure:

```ts
export const meshDescribeContract = meshDescribeOps
    .create()
    .path('/mesh/describe')
    .input((b) => b.body(meshDescribeAdmissionInput))
    .output(meshDescribeAdmissionOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
```

No `requireAuth()` on this route. The token is the only key; nothing is consumed. If the BFF is down, `mesh connect` exits 5; that is correct, because the invite lives on the remote platform.

### 6.2 Orchestrator additions (required for lifecycle)

The orchestrator contract currently has `status`, `services`, `gate`, `boot`, `handover`, `provision`, `advance`, `managedWebSupervisor`, `managedWebSupervisorConverge` (`packages/contracts/orchestrator/modules/orchestrator/index.ts:260-271`). It has no `stop`, `upgrade`, `platformLogs`, or `restartPlatformService`. The CLI must not become a second Docker/swarm owner, so add:

```ts
export const platformLogLineSchema = z.object({
    at: z.string(),
    stream: z.enum(['stdout', 'stderr']),
    text: z.string(),
})

const platformLogLineOps = standard.zod(
    platformLogLineSchema,
    'platformLogLine'
)

export const orchestratorStopContract = statusOps
    .create()
    .path('/orchestrator/stop')
    .input(z.object({ purge: z.boolean().default(false) }))
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorUpgradeContract = statusOps
    .create()
    .path('/orchestrator/upgrade')
    .input(
        z.object({
            check: z.boolean().default(false),
            targetVersion: z.string().optional(),
        })
    )
    .output(orchestratorUpgradeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorPlatformLogsContract = platformLogLineOps
    .list()
    .path('/orchestrator/platform/:service/logs')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/orchestrator/platform/${p('service', z.string())}/logs`
            )
            .query(
                z.object({
                    follow: z.boolean().default(false),
                    tail: z.number().int().min(1).max(5000).default(200),
                })
            )
    )
    .output((b) => b.observable(platformLogLineSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorRestartPlatformServiceContract = statusOps
    .create()
    .path('/orchestrator/platform/:service/restart')
    .input((b) =>
        b.params(
            (p) => p`/orchestrator/platform/${p('service', z.string())}/restart`
        )
    )
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
```

`stop --purge`: the orchestrator stops the platform; the CLI then deletes the local DB/config, because the CLI is the sole writer of `node_config` (`docs/architecture/01-lifecycle-and-ownership.md:24-33`). Do not let the orchestrator delete `node_config`.

`upgrade` result:

```ts
export const orchestratorUpgradeResultSchema = z.object({
    from: z.string(),
    to: z.string(),
    check: z.boolean(),
    applied: z.boolean(),
    migrations: z.number().int().nonnegative(),
    state: orchestratorStatusSchema,
})
```

### 6.3 CLI-local schemas (not wire contracts)

These are command outputs, not cross-process surfaces. They still use Zod so `--json` is typed and tested:

- `statusViewSchema` — §3.4.2.
- `doctorReportSchema` — §3.4.4 (report 12 owns the mode/artifact fields; this report adds `checks`/`actions`).
- `versionViewSchema` — §3.4.5.
- `startViewSchema` / `configureViewSchema` — session + final state.
- `loginViewSchema` / `whoamiViewSchema` — never contain a token.
- `artifactRefSchema` — §4.4.

Place them under `apps/cli/src/schemas/` (report 02 may move them to a shared package if a second consumer appears). Do not add them to `packages/contracts/**` unless a browser or another service needs the same shape.

### 6.4 Error codes added

| Code                           | Where              | HTTP/exit                                     |
| ------------------------------ | ------------------ | --------------------------------------------- |
| `CLI_PLATFORM_UNREACHABLE`     | CLI transport      | exit 5                                        |
| `CLI_ENGINE_UNAVAILABLE`       | CLI local          | exit 5                                        |
| `CLI_ARTIFACT_UNRESOLVED`      | resolver           | exit 5 (or 7)                                 |
| `CLI_CONFIRMATION_REQUIRED`    | CLI input          | exit 2                                        |
| `CLI_VERSION_MISMATCH`         | configurator/relay | exit 1                                        |
| `SETUP_PROTOCOL_MISMATCH`      | relay/session      | 409 (already in `05-hosted-setup-ui.md:1000`) |
| `SETUP_UI_VERSION_UNAVAILABLE` | resolver/session   | 404/409                                       |
| `DEPLOYER_MODE_CONFLICT`       | mode resolver      | exit 2 (report 12)                            |
| `DEPLOYER_REGISTRY_MISSING`    | resolver           | exit 5/7 (report 12)                          |

The CLI error object carries both `code` (CLI/domain code) and `kind` (the domain `ErrorKind`). Scripts should branch on `code` for CLI-specific cases and on `kind` for API refusals.

---

## 7. Module/file layout

Report 02 owns the Nest module and runtime layout. This is the command-surface slice it must accommodate.

```text
apps/cli/
  src/
    main.ts                         # bin: CommandFactory.run(CliModule)
    cli.module.ts                   # CliModule (report 02)
    commands/
      run-command.ts                # EffectHost boundary + render + exit code
      local/
        status.command.ts
        start.command.ts
        stop.command.ts
        join.command.ts
        upgrade.command.ts
        doctor.command.ts
        version.command.ts
        logs.command.ts
        restart.command.ts
      auth/
        login.command.ts
        logout.command.ts
        whoami.command.ts
      config/
        configure.command.ts
        config-get.command.ts
        config-set.command.ts
        config-export.command.ts
        config-diff.command.ts
      resources/
        projects.command.ts
        services.command.ts
        deployments.command.ts
        nodes.command.ts
        users.command.ts
        health.command.ts
        events.command.ts
      ops/
        containers-exec.command.ts
        env.command.ts
        mesh.command.ts
      legacy/
        deploy.command.ts
        rollback.command.ts
    client/
      platform-client.ts            # typed oRPC over BFF (OpenAPILink + StreamLinkPlugin)
      orchestrator-client.ts        # typed oRPC over orchestrator
      device-flow.ts                # Better Auth device grant, Effect service
    output/
      render.ts                     # human/json dispatch
      json.ts                       # stable JSON + NDJSON
      table.ts                      # aligned tables, TTY colour
      progress.ts                   # stderr progress/spinner
    exit/
      exit-code.ts                  # ErrorKind/ORPC code → ExitCode
      errors.ts                     # CLI error catalog + JSON shape
    services/
      command-runner.service.ts     # Context.Service wrapping EffectHost
      credential-store.service.ts   # wraps credentials.ts, 0600/0700
      config-store.service.ts       # profile/env resolution (report 12)
      artifact-resolver.service.ts  # report 12
      platform-service-resolver.ts  # name → engine service / container
    schemas/
      status.view.ts
      doctor.view.ts
      version.view.ts
      artifact.view.ts
    __tests__/
      commands/*.spec.ts
      exit/*.spec.ts
      output/*.spec.ts
```

Deleted at the end of the migration: `apps/cli/src/api.ts`, `apps/cli/src/commands.ts` (replaced by `commands/**`), the raw polling loop in `apps/cli/src/device-flow.ts`. `apps/cli/src/credentials.ts` survives as the file-format implementation behind `CredentialStore`.

The bin stays `deployer` (`apps/cli/package.json:7-9`). Do not move the app to `apps/api/cli` (see C1).

**Other paths this surface requires (owned elsewhere)**

| Area              | Path                                                                                                                                              | Change                                                                                                        | Owner           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------- |
| BFF projects      | `packages/contracts/bff/modules/projects.ts`; `apps/api/tier/bff/src/modules/projects/{controllers,services}/**`                                  | Mount `list`/`get`; controllers delegate to the existing read service                                         | BFF / report 04 |
| BFF services      | `packages/contracts/bff/modules/services.ts`; `apps/api/tier/bff/src/modules/services/**`                                                         | Mount `list`; delegate to `ScreenReadService.listServices`                                                    | BFF             |
| BFF releases      | `packages/contracts/bff/modules/releases.ts`; `apps/api/tier/bff/src/modules/releases/**`                                                         | Add `projectId`/`statuses[]` filters                                                                          | BFF             |
| BFF health        | `packages/contracts/bff/modules/health/**` (new); `apps/api/tier/bff/src/modules/health/**` (restore)                                             | `platform.health` + `GET /health/platform`                                                                    | BFF / report 15 |
| BFF config        | `packages/contracts/bff/modules/config.ts` (new); `apps/api/tier/bff/src/modules/config/**` (new)                                                 | Effective config/get/set/export/diff; delegate writes to the configurator apply                               | BFF / report 10 |
| BFF mesh describe | `packages/contracts/bff/modules/mesh.ts` (new) or `fleet.ts`; `apps/api/tier/bff/src/modules/fleet/**`                                            | Public `mesh.describe`; `fleet.issueGuest.scope`                                                              | BFF / report 04 |
| BFF events        | `packages/contracts/bff/modules/fleet.ts`; `apps/api/tier/bff/src/modules/fleet/**`                                                               | `fleet.activity` stream + `afterId`                                                                           | BFF / report 15 |
| Orchestrator      | `packages/contracts/orchestrator/modules/orchestrator/index.ts`; `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.controller.ts` | `stop`, `upgrade`, `platformLogs`, `restartPlatformService`                                                   | report 03/09    |
| Setup UI          | `apps/setup/src/**`                                                                                                                               | No command-surface change; local mode uses the existing `setup` container. `configure` uses the same session. | report 05       |
| Compose           | `infra/docker/compose/**`                                                                                                                         | **No edits.** The CLI passes env/argv and never rewrites a file.                                              | report 12       |
| Artifact resolver | `apps/cli/src/artifacts/resolver.ts`; `packages/config/env/src/deployer.ts`                                                                       | Mode/artifact resolution, `ArtifactRef`                                                                       | report 12       |
| Protocol          | `packages/configurator-protocol/src/**`                                                                                                           | `configure`/`start` session messages; no CLI-private frames                                                   | report 06       |

`apps/setup` is **not** given a new command or a new role by this report. It remains the local presentation host; the CLI opens the session, and the UI speaks the protocol (report 05/06).

---

## 8. Configuration/env

Report 12 owns the complete schema and precedence. This is the command-surface subset.

| Variable                        | Production default               | Local default                                        | Used by                                                                        | Precedence                                           |
| ------------------------------- | -------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `DEPLOYER_ENV`                  | `production`                     | `local` (explicit)                                   | `status`, `start`, `stop`, `upgrade`, `join`, `doctor`, `version`, `configure` | `--env` > env > profile > `production`               |
| `DEPLOYER_IMAGE_SOURCE`         | `registry`                       | `local-build`                                        | `start`, `upgrade`, `doctor`, `version`                                        | `--image-source` > env > derived from `DEPLOYER_ENV` |
| `DEPLOYER_API_URL`              | hosted BFF URL                   | `http://api.deployer.localhost`                      | client/auth/public commands                                                    | `--api` > env > credential `apiUrl` > local default  |
| `DEPLOYER_CONFIG_DIR`           | `$XDG_CONFIG_HOME/deployer`      | same                                                 | every command                                                                  | `--config` > env > XDG default                       |
| `DEPLOYER_TOKEN`                | unset                            | unset                                                | `login` (one-shot)                                                             | env > prompt; never printed                          |
| `DEPLOYER_ORCHESTRATOR_URL`     | `http://127.0.0.1:3100` (native) | compose network URL                                  | `start`, `stop`, `upgrade`, `logs`, `restart`, `configure`                     | flag > env > default                                 |
| `DEPLOYER_SETUP_UI_URL`         | hosted UI URL                    | `http://setup.deployer.localhost` / `127.0.0.1:3016` | `start`, `configure`                                                           | flag > env > default                                 |
| `DEPLOYER_RELAY_URL`            | hosted relay WSS                 | unset (local-direct)                                 | `start`, `configure`                                                           | flag > env > default                                 |
| `DEPLOYER_REGISTRY_URL`         | required in registry mode        | optional                                             | `start`, `upgrade`, `doctor`                                                   | flag > env > manifest                                |
| `DEPLOYER_RELEASE_VERSION`      | required in registry mode        | optional                                             | `start`, `upgrade`, `doctor`                                                   | flag > env > manifest                                |
| `DEPLOYER_RELEASE_MANIFEST_URL` | required in registry mode        | optional                                             | `start`, `upgrade`, `doctor`                                                   | flag > env > default                                 |
| `NO_COLOR`                      | unset                            | unset                                                | output                                                                         | env > default                                        |
| `CI`                            | unset                            | unset                                                | confirmation/`--yes` policy                                                    | env > default                                        |

Rules:

1. **`--flag > process env > saved profile > derived default`.** Report 12 owns the full table (`12-local-dev-env.md:232-270`).
2. **`.env` is not a CLI source in production.** It is read only when `DEPLOYER_ENV=local` is already resolved, or `--env-file` is explicit. This prevents a developer `.env` from switching a production node to local endpoints.
3. **`DEPLOYER_API_URL` has a server-side meaning too.** The CLI keeps it; the server-side ingress reader should move to `DEPLOYER_INGRESS_API_URL` (report 12, C2). The CLI never reads the server-side meaning.
4. **The CLI never writes `node_config` from `config set`.** `node_config` is written by the configurator/orchestrator; `config set` applies through that pipeline.
5. **No secrets in the profile.** `config.json` is non-secret topology; `credentials.json` is `0600` and separate (`12-local-dev-env.md:252-265`).

---

## 9. End-to-end flows

### 9.1 First run, production (or local)

```text
1. operator: deployer start
2. CLI: resolve mode/imageSource (flag > env > profile > production/registry)
3. CLI: read node_config (NodeConfigRepository)
4. node_config missing/not_started -> INACTIVE
5. CLI: resolve artifacts (ArtifactResolver)
   - production: manifest/registry; fail 5 if unavailable, no local fallback
   - local: local-build plan from the prod Dockerfiles/tags
6. CLI: ensure the orchestrator is reachable (native or compose)
7. CLI: open a configurator session (hosted relay or local-direct)
8. CLI: print URL + pairing code; `--no-wait` returns the session object
9. browser: configuration.update / validate / implementation.start
10. CLI: validate locally; apply through the orchestrator; stream progress
11. orchestrator: writes node_config setup_in_progress -> setup_done
12. CLI: boot existing (orchestrator.boot); wait for healthchecks
13. CLI: print dashboard URL + `status` summary; exit 0
```

Command-surface contract: step 8 prints `session` in `--json`; step 13 prints `StatusView`. If the operator cancels, exit 130 and `setupState` remains `not_started` or `setup_in_progress` (the next `status` reports it honestly).

### 9.2 Join

```text
1. operator: deployer join https://app.example.com
2. CLI: validate URL (https; warn on plain http except localhost)
3. CLI: open configurator in remote mode (hosted relay or local-direct)
4. browser: operator pastes/accepts the join token, chooses role
5. CLI: orchestrator.handover/provision with strategy=remote
6. orchestrator: docker swarm join; mesh address; register node
7. CLI: print "joined; no local database was created"; exit 0
```

If the join token is invalid/expired, exit 1 with the remote reason; if the local engine is unavailable, exit 5.

### 9.3 Restart an existing node

```text
1. operator: deployer status -> STOPPED (setup_done, platform unreachable)
2. operator: deployer start
3. CLI: mode/artifacts resolved; orchestrator.boot
4. orchestrator: converge swarm, start db/redis/traefik, schedule tier, wait health
5. CLI: print dashboard URL; exit 0
```

The wizard is never shown; `setupState=setup_done` selects the boot path (`docs/architecture/02-cli-onboarding.md:92-125`).

### 9.4 Upgrade

```text
1. operator: deployer upgrade --check
2. CLI: read node_config.deployerVersion, compare with the release manifest
3. CLI: print from -> to, migrations count; exit 0 (no mutation)
4. operator: deployer upgrade --yes
5. CLI: orchestrator.upgrade; drain, migrate, restart
6. orchestrator: setupState upgrade_in_progress -> setup_done (or upgrade_failed)
7. CLI: print status; exit 0 on success, 4 on upgrade_failed, 5 on engine/orchestrator failure
```

`--check` must not drain or migrate. `upgrade_failed` is `FAILED` → exit 4 (`deriveNodeState`, `node-status.ts:99-105`).

### 9.5 Reconnect (CLI stream, browser refresh, interrupted apply)

```text
1. CLI logs -f / events -f: stream drops
2. CLI: reconnect with afterId / Last-Event-ID; resume, do not duplicate
3. browser refresh: session.snapshot first, then events; UI drops duplicate sequence
4. CLI start interrupted: next `status` shows PROVISIONING; next `start` reads session.snapshot and attaches; it does not start a second apply
5. implementation events are idempotent by (operationId, revision); a stale failure is history, not current state
```

Command-surface contract: `logs -f`/`events -f` use oRPC event iterators, not a hand-rolled SSE parser. If resume is unsupported, exit 5 with “stream cannot resume; re-run without -f”.

### 9.6 Local development

```text
1. operator: DEPLOYER_ENV=local DEPLOYER_IMAGE_SOURCE=local-build deployer status
2. CLI: mode=local, imageSource=local-build, stack=compose-prod|compose-dev
3. operator: deployer start
4. CLI: build/use the local production images (existing prod Dockerfiles); run the existing Compose file with :local tags
5. CLI: setup transport = local-compose (setup container) or local-direct
6. CLI: no hosted relay, no registry, no hosted UI
7. operator: deployer status -> HEALTHY; `deployer doctor` reports mode/source/endpoints
```

The CLI never edits the Compose file. In `compose-dev`, the orchestrator’s full contract is not published; `status`/`doctor` use `node_config` + engine and report the limitation with the supported alternatives (report 12, §B).

---

## 10. Failure modes

| Failure                                                   | Command                    | Exit                     | Behaviour                                                                                                                                                                                |
| --------------------------------------------------------- | -------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform down (BFF unreachable)                           | `status`                   | 5 (STOPPED)              | Local state still answers; `platform.reachable=false`; no stack trace                                                                                                                    |
| Platform down (BFF unreachable)                           | client commands            | 5                        | `CLI_PLATFORM_UNREACHABLE`, hint `deployer start` / `--api`                                                                                                                              |
| BFF answers 401                                           | client commands            | 6                        | `CLI_AUTH_EXPIRED`, hint `deployer login`                                                                                                                                                |
| BFF answers 403                                           | client commands            | 1                        | The domain `Forbidden` message is shown unchanged                                                                                                                                        |
| `node_config` missing                                     | `status`                   | 3                        | `INACTIVE`, hint `deployer start`                                                                                                                                                        |
| `node_config` corrupt (`setup_done`, empty `databaseUrl`) | `status`                   | 4                        | `FAILED`, hint `deployer doctor`                                                                                                                                                         |
| Docker daemon unreachable                                 | `status`/`doctor`/`start`  | 5                        | `CLI_ENGINE_UNAVAILABLE`, the check names the socket/permission                                                                                                                          |
| Orchestrator unreachable                                  | `start`/`stop`/`upgrade`   | 5                        | `CLI_PLATFORM_UNREACHABLE` (orchestrator), hint `deployer start`/compose                                                                                                                 |
| Registry/manifest missing in production                   | `start`/`upgrade`          | 5 (or 7)                 | `CLI_ARTIFACT_UNRESOLVED`; no local fallback                                                                                                                                             |
| Protocol/UI mismatch                                      | `start`/`configure`        | 1                        | `CLI_VERSION_MISMATCH`, both versions, update direction                                                                                                                                  |
| `stop --purge` in non-TTY without `--yes`                 | `stop`                     | 2                        | `CLI_CONFIRMATION_REQUIRED`; nothing deleted                                                                                                                                             |
| Compose owns the stack                                    | `stop`/`restart`/`upgrade` | 1                        | Refuse, print the Compose command, never fight the owner                                                                                                                                 |
| Stream drop                                               | `logs -f`/`events -f`      | 5 if unrecoverable       | Resume with `afterId`; if the server cannot resume, say so                                                                                                                               |
| Relay loss during `start`/`configure`                     | `start`/`configure`        | 1 if the session expires | Keep the local session; reconnect the outbound WSS with backoff. The browser shows “reconnecting”; no new apply starts. In local mode, fall back to the local-direct session (no relay). |
| Browser refresh                                           | `start`/`configure`        | —                        | The UI reconnects and receives `session.snapshot`; the CLI does not restart the implementation. A stale browser is not a second operator.                                                |
| Ingress swap                                              | `start`/`status`           | 4 if still degraded      | `start` waits for the post-setup verification before printing the dashboard URL; `status`/`health` report `DEGRADED` if the new ingress is not serving; `doctor` names the ingress/edge. |
| Ctrl-C during `start`                                     | `start`                    | 130                      | Interrupt the fiber; state remains `setup_in_progress`; next `status` reports PROVISIONING                                                                                               |
| Ctrl-C during `upgrade`                                   | `upgrade`                  | 130                      | State remains `upgrade_in_progress`; next `status` reports PROVISIONING; `doctor` offers recovery                                                                                        |
| Duplicate apply                                           | `start`/`configure`        | 0/1                      | The orchestrator serializes implementation; the CLI attaches to the existing run, never starts a second                                                                                  |
| `--json` interrupted                                      | any                        | 130                      | No partial JSON document on stdout; the error/progress is on stderr                                                                                                                      |
| Unknown command                                           | any                        | 2                        | Commander suggestion; no stack trace                                                                                                                                                     |
| `--json --quiet` and failure                              | any                        | non-zero                 | JSON error only; no progress                                                                                                                                                             |

---

## 11. Security

### 11.1 Credentials

- The credential file is `0600` in a `0700` directory (`apps/cli/src/credentials.ts:53-64`). Keep the format; wrap it in `CredentialStore`.
- **No token on the command line.** `login` prompts or reads `DEPLOYER_TOKEN`; there is no `--token <value>`. CI uses the env var. `--api` is a URL, not a secret.
- `whoami` prints the API URL, actor, credential kind, and a fingerprint (`sha256` prefix), never the token/cookie.
- `logout` removes the file; `--all` also removes `mesh.json`. It works offline.
- `config export` redacts secrets by default. There is no `--include-secrets`; a database URL is masked (`settings.node.config.databaseUrlMasked`, `packages/contracts/bff/modules/settings.ts:178-190`).
- `status`, `version`, `doctor` never print `databaseUrl`, `platformSecret`, `peerServiceToken`, or any credential.

### 11.2 Setup session and pairing

- `start`/`configure` print a browser URL and pairing code. That URL contains a single-use secret in the fragment. Treat the `--json` session object as sensitive: do not log it in CI, and do not put it in shell history. The CLI should print a one-line warning when `--json` includes a `session`.
- The CLI credential is scoped to one session and grants no platform API access (`docs/architecture/15-configurator.md:72-80`). The relay never sees plaintext secrets; secret fields are sealed to the CLI key (report 13).
- The relay can see session metadata (ids, timings, versions, phases) but not configuration values or credentials. The CLI never sends a platform token through the relay.

### 11.3 Command-specific safety

| Command                                    | Control                                                                                                                                                                           |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stop --purge`                             | Prompt with the exact paths to be deleted; `--yes` required in non-TTY; never deletes a remote cluster’s database                                                                 |
| `config set`                               | Validate first; show a diff; `--yes` for non-interactive; never write a secret to the profile                                                                                     |
| `services redeploy` / `deployments create` | Show the service, environment, source/ref; `--yes` in non-TTY                                                                                                                     |
| `deployments rollback`                     | Show the target release; `--yes` in non-TTY                                                                                                                                       |
| `users invite`                             | Print the one-time invitation token once; never store it                                                                                                                          |
| `env set --secret KEY`                     | Prompt for the value; never accept it as an argv value; never echo it                                                                                                             |
| `join <url>`                               | Read the join token from `--token-file` or `DEPLOYER_JOIN_TOKEN`; the normal path is the browser configurator. Never accept a join token as an argv value.                        |
| `mesh connect <token>`                     | The positional form is the documented one; add `--token-file`/`DEPLOYER_MESH_TOKEN` and recommend it in CI. The token is single-use and time-boxed, but it is still a credential. |
| `containers exec`                          | Show the container and argv; prompt in TTY; `--yes` in non-TTY; pass argv as an array, never a shell string                                                                       |
| `mesh guests issue`                        | Print the token once; it is the guest’s only key                                                                                                                                  |
| `mesh connect`                             | Does not consume the invite on a mistyped token; writes `0600` profile without the token                                                                                          |

### 11.4 Transport

- HTTPS for the BFF in production; `--insecure` is only valid for `localhost`/`127.0.0.1` and must be refused otherwise (report 12).
- TLS verification is never disabled globally; no `NODE_TLS_REJECT_UNAUTHORIZED=0`.
- Authorization headers are never logged; the typed client must not include them in error details.
- The CLI does not open an inbound port. `configure`/`start` dial out (relay) or bind loopback only (local-direct).

### 11.5 Threat model

| Threat                                | Surface                               | Mitigation                                                                                                                                     |
| ------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Stolen credential file                | `~/.config/deployer/credentials.json` | `0600` file in `0700` dir; short-lived token; `logout` revokes; `whoami` shows a fingerprint, not the token                                    |
| Token in shell history / process list | `login`, `join`, `mesh connect`       | No token argv; `DEPLOYER_TOKEN`/`--token-file`/prompt; `mesh connect` positional is documented but the safe form is recommended                |
| Pairing-code brute force              | Hosted setup UI/relay                 | Single-use, short-lived, rate-limited; high-entropy session id; fragment secret never in query/logs (report 13)                                |
| Relay compromise                      | CLI↔relay tunnel                      | Relay routes opaque protocol frames; no platform credential, no Docker socket, no `/orchestrator/*`; secrets sealed to the CLI key (report 13) |
| Secret in logs                        | `start`/`configure`/`doctor`          | Secret fields are never echoed; `--json` redacts; `implementation.log` lines are scrubbed by the CLI before sending                            |
| Malicious registry image              | `production` start/upgrade            | Digest pinning; `doctor` fails an unpinned release; no silent fallback to local builds                                                         |
| `exec` abuse                          | `containers exec`                     | Auth + capability; explicit confirmation; argv array (no shell string); audit log; no default shell                                            |
| Local file tampering                  | `node_config`/credentials             | `0600`/`0700`; the CLI reports corrupt config as `FAILED` rather than guessing; no secret in the file                                          |
| DNS/ingress hijack                    | `configure`/`config set domain`       | Domain/edge changes go through the network contract, not a blind `node_config` write; certificate re-issue is verified                         |

### 11.6 What the relay can see

The relay sees **session metadata and opaque protocol frames**: session id, timing, versions, phases, command/event type, revision, and payload size. It does **not** see:

- the platform bearer token or any service credential;
- the database URL/password, admin password, API keys, or platform secret;
- Docker/swarm credentials or the node’s filesystem;
- a route to `/orchestrator/*` or the BFF.

The browser and the CLI share a pairing secret; the relay routes frames but does not need to interpret configuration values. Secret fields are sealed to the CLI’s ephemeral key, so even a relay that logs frames sees ciphertext (report 13). The CLI must not put a secret in a log line, an error message, or the `--json` session object.

---

## 12. Migration/rollout

### 12.1 Phases

| Phase  | What ships                                                                                                                            | What is deleted                                                                                               | Gate                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **P0** | Nest+Effect command runtime; `run-command`; output/exit; credential store; `status`, `version`, `doctor`, `login`, `logout`, `whoami` | Old `status` project-list semantics                                                                           | `status` on empty config with no platform; `status --json` schema; `doctor` 4/5; `login` 0600 |
| **P1** | Typed BFF client; `health`; `projects list/show`; `services list`; `deployments list/logs`; `nodes list`; `users list`                | `api.ts` raw fetch for read commands                                                                          | Every read maps to a contract; 401→6, down→5; `--json` round-trip                             |
| **P2** | `services redeploy`; `deployments create/rollback`; `users invite`; `env list/set/unset`; `containers exec`                           | Old `deploy`/`rollback`/`exec` bodies (aliases remain)                                                        | Non-TTY without `--yes`→2; `--yes` succeeds; secrets preserved                                |
| **P3** | `start`, `stop`, `join`, `upgrade`, `logs <platform-service>`, `restart <platform-service>`                                           | Old `api.ts` entirely; old `logs <deploymentId>` (replaced by `deployments logs` + `logs <platform-service>`) | Fresh node→HEALTHY; STOPPED→start; upgrade check/apply; logs with BFF down                    |
| **P4** | `configure`, `config *`, `events -f`                                                                                                  | —                                                                                                             | Same validation/apply as UI; redacted export; stream resume                                   |
| **P5** | Remove `deploy`/`rollback`/`exec`/`mesh admissions` aliases                                                                           | All legacy aliases                                                                                            | `--help` clean; no deprecation warnings                                                       |

### 12.2 Feature flags

Because `apps/cli` is private and versioned `0.1.0`, no user-facing legacy flag is needed. The rollout is release-gated:

- `DEPLOYER_CLI_V2` is **not** introduced; it would create a second command surface.
- Experimental commands (`config *`, `events -f`) may ship behind a build-time flag in the first release, but the flag must not change the command name or output schema.
- The old `apps/cli` can be replaced wholesale at P0 because it has no external users. The only compatibility promise is the deprecated aliases above.

### 12.3 What proves the replacement

| Claim                            | Proof                                                                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `status` works with no platform  | e2e: empty config dir, no BFF, `deployer status --json` returns `state=inactive`, exit 3                                                      |
| `status` is honest when degraded | e2e: kill `svc-runtime`, `status --json` returns `state=degraded`, exit 4                                                                     |
| `start` works on a fresh node    | e2e: fresh node → configurator → HEALTHY; `node_config.setupState=setup_done`                                                                 |
| `start` resumes a stopped node   | e2e: stop → status STOPPED → start → HEALTHY                                                                                                  |
| `upgrade` is gated               | e2e: version mismatch → `upgrade --check` no mutation → `upgrade --yes` → HEALTHY; failed upgrade → FAILED/4                                  |
| Client commands use contracts    | type-check: no `fetch(` in `commands/**`; every command imports a contract type                                                               |
| Exit codes are stable            | table-driven spec over the 0/1/2/3/4/5/6 matrix, including 401/403/404/409/5xx/transport                                                      |
| `--json` is stable               | schema snapshot tests for `status`, `doctor`, `version`, `health`, `projects list`, `deployments list`, `deployments logs`                    |
| Compose still works              | `docker compose config -q` on all three files; no CLI writes to them; compose-owner `start`/`stop` behaviour tested                           |
| No secrets leak                  | grep/spec: `status`/`version`/`doctor`/`whoami`/`config export` never contain `token`, `password`, `platformSecret`, `databaseUrl` (unmasked) |
| `exec` is safe                   | spec: argv is passed as an array; non-TTY without `--yes` exits 2; the command is echoed before it runs                                       |

### 12.4 What is deleted, and when

- **At P0:** old `status` semantics.
- **At P1:** `api.ts` raw fetch for reads.
- **At P2:** old `deploy`/`rollback`/`exec` implementations (aliases delegate to the new commands).
- **At P3:** `api.ts` entirely; old `commands.ts` lifecycle bodies; old `logs <deploymentId>` semantics.
- **At P5:** the aliases themselves.
- **Never:** `credentials.ts` file format (keep), `device-flow.ts` device-grant algorithm (keep, wrap), `apps/cli` package name/bin (keep).

No compatibility shims in `v3/`: the aliases are a one-release deprecation, not a permanent second surface.

---

## 13. Open questions

| #   | Question                                                                    | Recommendation                                                                                                                                    | Why                                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Is `configure` local or client?                                             | **Local** (configurator session + orchestrator), with optional BFF pre-fill                                                                       | A fresh node has no BFF; the configurator is the CLI’s job (`docs/architecture/02-cli-onboarding.md:133-172`). Correct doc 11.3.                                                            |
| Q2  | What does `config` mean?                                                    | **Effective platform configuration** through the BFF; `configure` is the node/configurator path                                                   | Docs 11.3 puts `config *` under client. Keep that split; do not make `config` a second node writer.                                                                                         |
| Q3  | Can `config set domain=…` work?                                             | **Not in v1 as a node_config write.** Route it to `network.prepareDomain`/`servePublicLane`, or defer until the configurator collects domain/edge | The setup input has no domain/edge (`packages/contracts/entities/src/entities/setup/index.ts:118-185`; `apps/setup/src/lib/setup/machine.ts:30-50`).                                        |
| Q4  | `mode` or `env` in `--json`?                                                | **`mode`** in both `status` and `doctor`; `env` is the variable name                                                                              | Report 15’s acceptance tests use `mode`; report 12’s `env` should be renamed or aliased.                                                                                                    |
| Q5  | Is exit 7 allowed?                                                          | **Keep 0–6** unless the operator explicitly approves 7 for artifact/endpoint resolution; if approved, update docs 11.6/13.10 and every script     | Report 12 uses 7; the canonical docs do not. A silent 7 breaks the published table.                                                                                                         |
| Q6  | `stop --purge` or `reset --purge`?                                          | **`stop --purge`** in v1; no `reset`                                                                                                              | Docs 02/08 promise `stop --purge`; report 10’s `reset` is a new verb without a documented surface.                                                                                          |
| Q7  | Is `logs` platform-only?                                                    | **Yes.** App logs are `deployments logs`; app actions are `services redeploy`                                                                     | The docs’ examples use `svc-runtime` (`02-cli-onboarding.md:207`; `10-developer-journeys.md:348-349`), which is a platform service.                                                         |
| Q8  | `projects` or `groups`?                                                     | **`projects` for v1**, with `groups` reserved; add `groups` only when the tree is the public noun                                                 | The product is migrating to groups (`packages/contracts/project/modules/group/index.ts`), but docs 11 and the existing CLI use projects. A rename now would break every documented command. |
| Q9  | `deployments` or `releases`?                                                | **`deployments` in the CLI**, `releases` in the BFF; document the bridge                                                                          | Docs 11 use deployments; the BFF uses releases (`packages/contracts/bff/modules/releases.ts:1-20`). A CLI-only `releases` alias is reserved, not added.                                     |
| Q10 | `--env` vs `--mode`?                                                        | **`--env`** to match `DEPLOYER_ENV` and report 12; never abbreviate `--environment` to `-e` on new commands                                       | Cross-report consistency wins; the help text must disambiguate.                                                                                                                             |
| Q11 | Should `health` be public?                                                  | **Yes.** No auth; exit 0/4/5 only                                                                                                                 | The archived endpoint was public by design (`archive/.../platform-health.controller.ts:20-35`); a health probe that requires a session fails exactly when needed.                           |
| Q12 | `nodes list` mesh addresses                                                 | **Compose `fleet.overview` + `fleet.membership`** for v1; add `meshAddress` to `fleetNodeSchema` later if needed                                  | `fleet.overview` has health/role; `fleet.membership` has the overlay. One extra read is acceptable.                                                                                         |
| Q13 | `env set` scope                                                             | **Service-scoped** (`serviceId`, `environmentId`)                                                                                                 | The BFF variables are service-scoped (`packages/contracts/bff/modules/services.ts:92-149`). The project-scoped form is the old API’s shape.                                                 |
| Q14 | `mesh admissions` or `mesh guests`?                                         | **`mesh guests` canonical**, `mesh admissions` deprecated alias                                                                                   | “Admissions” collides with fleet capacity admissions (`fleet.admissions`).                                                                                                                  |
| Q15 | `exec` exit code                                                            | **Exit 0 on stream completion, 1 on session failure; do not claim the container command’s exit code**                                             | The terminal contract has no exit status. Add one to the runtime contract before promising it.                                                                                              |
| Q16 | BFF default port                                                            | **`DEPLOYER_API_URL` only**; compose-dev default `http://api.deployer.localhost`, native `127.0.0.1:3007`; never hardcode 3001/3005               | Current BFF is 3007 inside the network (`apps/api/tier/bff/src/main.ts:26`); host clients use the ingress. One env source removes the drift.                                                |
| Q17 | `deployer setup link`?                                                      | **No.** Use `start --print-link` / `configure --print-link`                                                                                       | Report 05 proposes it; a new `setup` namespace is not in docs 02/11.                                                                                                                        |
| Q18 | `deployer traefik`/`extensions`/`authz`/`approvals`?                        | **Reserved, not v1**                                                                                                                              | They have their own design docs and no BFF contracts. Do not ship names with no implementation.                                                                                             |
| Q19 | Can `stop`/`restart` fall back to the engine when the orchestrator is down? | **Allow an explicit `--force-engine` for `stop`/`restart` only**, never for provisioning; report 03 owns the decision                             | Otherwise a dead orchestrator leaves the operator unable to stop the platform with the CLI. The fallback must be opt-in so the normal path keeps one owner.                                 |

---

## 14. References

### Docs

- `docs/architecture/01-lifecycle-and-ownership.md` — node states, ownership, `node_config`.
- `docs/architecture/02-cli-onboarding.md` — `status`, `start`, `stop`, first-run, command surface.
- `docs/architecture/03-configurator-protocol.md` — session, commands/events, revisions.
- `docs/architecture/08-boot-sequences.md` — first run, restart, join, degraded, broken, upgrade, stop.
- `docs/architecture/10-developer-journeys.md` — operator journeys, `health` shape.
- `docs/architecture/11-cli-as-a-client.md` — modes, auth, command reference, exit codes.
- `docs/architecture/13-readiness-and-preflight.md` — exit codes, preflight reuse.
- `docs/architecture/15-configurator.md` — hosted UI, relay, versions.
- `docs/architecture/cli-online/00-shared-brief.md` — mission, dual-mode, stack alignment.
- `docs/architecture/cli-online/00-stack-alignment.md` — binding stack contract.
- `docs/architecture/cli-online/12-local-dev-env.md` — mode/env contract, artifact resolver.
- `docs/architecture/cli-online/15-observability-testing.md` — `status --json` mode fields, acceptance.
- `docs/architecture/21a-impact-test-vectors.md` — `deployer traefik dynamic` (reserved).
- `docs/architecture/23-plugin-platform.md` — `deployer extensions` (reserved).
- `docs/audit-2026-10-25/*` — `deployer authz` (reserved).

### Code

- `apps/cli/src/{main,commands,api,device-flow,credentials}.ts` — current CLI.
- `apps/cli/package.json` — bin, deps.
- `packages/contracts/bff/index.ts` — public BFF router.
- `packages/contracts/bff/modules/{projects,services,releases,fleet,access,settings,network,setup,board}.ts` — current procedures.
- `packages/contracts/fleet/modules/{nodes,mesh/admissions,events}.ts` — fleet/mesh primitives.
- `packages/contracts/orchestrator/modules/orchestrator/index.ts` — orchestrator procedures.
- `packages/contracts/health/modules/health/{check,detailed}.ts` — service health.
- `packages/contracts/entities/src/entities/setup/index.ts` — setup input/status.
- `packages/nest/schema/src/local/node-config.ts` — `node_config` columns.
- `packages/node-state/src/nodes/node-config.repository.ts` — node config reads/writes.
- `apps/api/shared/src/server/node-status.ts` — `deriveNodeState`, `exitCodeForState`.
- `apps/api/shared/src/core/modules/setup/setup-preflight.ts` — preflight checks.
- `apps/api/shared/src/server/service-client.ts` — `ServiceClient`/`effectClientFor`.
- `packages/service-client/src/client/base-client.ts` — `BaseClient.effect`.
- `packages/nest/effect/src/{requirements,effect-host,effect-runtime}.ts` — `procedure`, `EffectHost`, `EffectRuntime`.
- `packages/effect/orpc/src/{handle,map-domain-error}.ts` — domain-error boundary.
- `packages/configurator-protocol/src/{commands,events,version,channel}.ts` — protocol.
- `apps/api/tier/bff/src/main.ts` — BFF port.
- `apps/api/tier/bff/src/modules/projects/{controllers,services}/*.ts` — project read/write.
- `apps/api/tier/bff/src/modules/fleet/services/fleet.service.ts` — platform services.
- `apps/dashboard/src/lib/orpc/index.ts` — `OpenAPILink` + `ObservableLinkPlugin` reference.
- `archive/apps/api/tier/bff/src/modules/health/**` — archived `/health/platform`.
- `infra/docker/compose/{docker-compose.prod.yml,docker-compose.dev.yml,docker-compose.services.dev.yml,common/**}` — Compose ownership.
- `packages/config/env/src/services.ts` — service ports/names.
- `packages/contracts/bff/modules/service-schemas.ts` — project list/detail schemas (unmounted).
