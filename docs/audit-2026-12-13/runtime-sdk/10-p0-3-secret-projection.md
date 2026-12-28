# 10 — P0-3: secret projection out of the shared local database

> **Follow-up:** the per-purpose key milestone (root-free projection v2, HKDF keys) is implemented in
> [11-purpose-keys](./11-purpose-keys.md).

> **Status: design proposed (2026-12-14).** No code changed. This page designs
> the fix for **SEC-01/P0-3** in [06-security-and-tenancy](./06-security-and-tenancy.md):
> the shared SQLite `node_config` database is mounted read-write at `/app/data`
> into every tier app, and it carries the platform secret ring, the global
> database DSN and swarm credentials. It supersedes the one-paragraph
> "structural fix" in 06 §7 for this finding.
>
> **Method:** read-only audit plus design. Findings marked **verified** were read
> in the code; **inference** is a code-supported chain that was not executed
> against a live deployment. No database file was opened and no build/test was
> run for this page. The live contents of any `local.db`/`agent.db` are
> therefore unverified.
>
> **Scope:** the store and its readers only. Per-purpose key separation,
> non-root tier apps and workload sandboxing are explicitly deferred (§9).

## 1. Why the shared database is the finding

Two different SQLite files exist on a node and they are easy to conflate:

| Store                            | Path                                                                                                                                                                       | Owner / mode                                                                                                                                                                                                                                                 | Mounted into                                                                                                                                                                                                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Shared local DB** — `local.db` | `NODE_LOCAL_DB_PATH`, default `/app/data/local.db` (`packages/config/env/src/index.ts:196`, `apps/api/shared/src/core/modules/database/local/local-database.module.ts:90`) | the **file** is created with no `chmod`/`chown` (`packages/node-state/src/database/local-database.ts:124-127`); WAL + `busy_timeout` (`:101-110`); the prod image pre-owns the directory 1001:65533 (`infra/docker/builder/api/Dockerfile.api.prod:423-424`) | **every tier app**, read-write at `/app/data` (`services-tier-provisioner.service.ts:877-889`; compose `docker-compose.services.dev.yml:269`, `infra/docker/compose/common/api/docker-compose.config.services.yml:510,541,574,596,639,678`, `docker-compose.prod.yml:360,368`) |
| **Agent store** — `agent.db`     | `/var/lib/deployer/node-agent/agent.db` (`apps/api/tier/node-agent/src/local/agent-store/agent-store.ts:1047-1059`)                                                        | dir `0700`, file `0600`, agent only (`:1052-1059`)                                                                                                                                                                                                           | **agent only** (`infra/docker/compose/common/node-agent/docker-compose.config.yml:59,73`; `packages/node/agent-container/src/agent-container.ts:79,81`)                                                                                                                        |

The agent store is already the better shape. The problem is that tier apps
cannot use it for everything they need, so the shared file remains
load-bearing. The mounted set is `health`, `identity`, `project`, `fleet`,
`runtime` and `bff` (`services-tier-provisioner.service.ts:61-109`); the
orchestrator mounts the same volume because it is the setup writer. Every one
of those apps boots
`PlatformSecret` through `NodeStateModule`
(`apps/api/shared/src/core/modules/node-state/node-state.module.ts:57-123`),
and `NodeStateModule` is pulled in transitively by `DatabaseModule` →
`GlobalDatabaseModule` (`.../database/global/global-database.module.ts:289-292`).
`PlatformSecret` is not optional: it is the Better Auth secret root
(`apps/api/shared/src/config/auth/auth.ts:94-107`), the column-encryption root
(`apps/api/shared/src/config/drizzle/schema-codecs.ts:126-149,182-215`), the
system-actor claim key (`.../auth/orpc/middlewares/middlewares.ts:163-180`) and
the ingress token key (`.../traefik/traefik.supervisor.ts:162-167`).

`NodeConfigRepository` is already **agent-first**: it is constructed with
`agentNodeRecords({ door: 'admin' })`, which calls `node.state` over the admin
socket and falls back to the local file only when the agent is silent
(`node-state.module.ts:57-62`; `.../node-state/agent-node-records.ts:19-21`;
`.../mesh/services/node-record.client.ts:123-127,158-199`). The fallback is the
seam this design uses. It is also the reason the shared file cannot simply be
deleted today: in the provisioned Swarm path only `fleet` and `runtime` get the
admin door (`services-tier-provisioner.service.ts:41,902-913`); `identity`,
`health`, `project` and `bff` have no way to read the full record, so they fall
back to the file. (Dev compose is looser than the provisioner: it also gives
`identity` the admin volume, `docker-compose.services.dev.yml:325-328`, and the
stale `infra/docker/compose/common/api/docker-compose.config.yml:51` mounts it broadly. Do not treat
compose as the model for who may open the door.)

The agent record is not a complete replacement for the file yet either. Setup
deliberately writes the onboarding row to `local.db` only
(`apps/api/shared/src/core/modules/node-state/local-node-config.service.ts:5-19`;
`orchestrator/.../setup-wizard/wizard.module.ts:51`), and the agent can answer
with a node id while its `databaseUrl` is still null. The repository papers
over this by filling `databaseUrl`/`databaseProvisioning` from the local file
on read (`node-config.repository.ts:200-232`). Any projection must handle that
same window: the agent alone does not always know the DSN the file has.

The repo's own operating note says "The API tier is the only reader of
`node_config` during onboarding. Setup is the only writer" (`apps/api/shared/AGENTS.md`,
"Rules when touching supervisors"). That is true of the **write** model but
understates the read model: every app reads the row at boot for the secret ring
and the DSN, not only during onboarding.

## 2. Inventory: every secret at rest and who can read it

### 2.1 Shared local database (`local.db`)

All citations are the current tree (`packages/schema/src/local/`), not the
pre-refactor `packages/nest/schema/` path used in 06.

| #   | Column                                                 | Encoding at rest                                                                                                                                                      | Writer(s)                                                                                                                                                                                                                                                                                                                                                                                         | Reader(s)                                                                                                                                                                                                                                                                                                               | Blast radius                                                                                                                       |
| --- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| S1  | `node_config.platform_secret`                          | **plaintext** 64-char hex; no envelope (`packages/schema/src/local/node-config.ts:125-132`)                                                                           | `ensurePlatformSecret` (`packages/node-state/src/nodes/node-config.repository.ts:297-317`); setup `writeChoices` (`apps/api/tier/orchestrator/src/modules/setup-wizard/setup-gate/setup-gate.service.ts:489-494`); `rotatePlatformSecret` (`:325-345`); `adoptPlatformSecretRing` (`:366-389`); remote init (`.../setup/services/remote-initialization/remote-initialization.service.ts:495-502`) | `NodeStateModule` (`node-state.module.ts:76-123`); Better Auth (`auth.ts:94-107`); actor claims (`middlewares.ts:163-180`); ingress token (`traefik.supervisor.ts:162-167`); column codecs (`schema-codecs.ts:182-215`); workload-token mint/verify (`workload-token.ts`; `workload-token-verifier.service.ts:224-242`) | **Platform root.** Forgery of system actors, decryption of every sealed Postgres column, arbitrary workload tokens, ingress token. |
| S2  | `node_config.platform_secret_previous`                 | **plaintext nested JSON** `{generation:number,value:string}[]`, newest first (`node-config.ts:145-151`)                                                               | rotate (`node-config.repository.ts:338-341`), adopt merge (`:383-386`), retire filter (`:356-361`)                                                                                                                                                                                                                                                                                                | `platformSecretRingOf` (`:429-440`); `auth.ts:96-105`; `PlatformSecret.accepted()`                                                                                                                                                                                                                                      | Same as S1 for every still-accepted generation; a retired generation is only dropped by explicit operator action.                  |
| S3  | `node_config.database_url`                             | `enc:v1:` **sealed envelope** normally; **plaintext on the first setup write** and on legacy rows (`node-config.ts:79-86`; `node-config.repository.ts:62-86,239-252`) | `upsertLocal` (`:234-271`); setup `writeChoices` (`setup-gate.service.ts:502-511`); mesh controller                                                                                                                                                                                                                                                                                               | `openDatabaseUrl` (`:78-90`); `NodeConfigSnapshot`; global-DB pool resolver (`global-database.module.ts:53,289-292`)                                                                                                                                                                                                    | Control-plane Postgres: every tenant row, secrets and sessions.                                                                    |
| S4  | `node_config.peer_service_token`                       | plaintext (`node-config.ts:106-113`)                                                                                                                                  | **No active writer found**; only re-persisted (`.../mesh/controllers/mesh.controller.ts:153-172`; `setup-gate.service.ts:511`)                                                                                                                                                                                                                                                                    | Mesh version/init (`mesh-version.service.ts:183-184`; `mesh-initialization.service.ts:142-148`)                                                                                                                                                                                                                         | Remote-mesh internal calls if populated. Today inferred null.                                                                      |
| S5  | `node_config.swarm_config.joinToken`                   | **plaintext nested JSON** (`node-config.ts:176-193`)                                                                                                                  | `setup-gate.service.ts:568-578`; `local-initialization.service.ts:962-969`; `remote-initialization.service.ts:505-520`                                                                                                                                                                                                                                                                            | `packages/swarm/src/participation/swarm-participation.ts:115-131,311-329` (reached by `SwarmCoreModule` in `runtime` and `fleet`)                                                                                                                                                                                       | Swarm **manager** join token = cluster admin: add a node, then host root via privileges.                                           |
| S6  | `cluster_node.join_token_worker`, `join_token_manager` | plaintext text (`packages/schema/src/local/cluster-node.ts:65-69`)                                                                                                    | `ClusterNodeRepository.upsertFromSnapshot` (`packages/node-state/src/nodes/cluster-node.repository.ts:96-97`) but never given tokens (`swarm-participation.ts:292-295` says they are not persisted)                                                                                                                                                                                               | **No reader found**                                                                                                                                                                                                                                                                                                     | Latent: columns always NULL in this tree; drop them rather than migrate them.                                                      |
| S7  | `node_mesh_config.bootstrap_peers_encrypted`           | **plaintext comma-joined URLs** despite the name (`packages/schema/src/local/node-mesh-config.ts:16`)                                                                 | `system-mesh-config.service.ts:277-291`                                                                                                                                                                                                                                                                                                                                                           | `system-mesh-config.service.ts:30,348`                                                                                                                                                                                                                                                                                  | Peer URLs, not credentials. Included for completeness; not a secret column.                                                        |
| S8  | `platform_settings.value`                              | plaintext key/value (`packages/schema/src/local/platform-settings.ts:4-12`)                                                                                           | `PlatformIngressSettingsService`                                                                                                                                                                                                                                                                                                                                                                  | same                                                                                                                                                                                                                                                                                                                    | Documented non-secret (ingress port).                                                                                              |

Not in this table: the BFF's edge actor-claim key is a separate env-only
`ACTOR_CLAIM_SECRET` (`apps/api/tier/bff/src/clients/service-auth-context.edge.ts:31,172`),
not a `node_config` column. It is P2-1's problem, not this one.

Two corrections to the baseline page worth recording:

- `platform_secret_previous` is `{generation, value}`, **not**
  `{id, value, createdAt}`. Its order is newest-first
  (`node-config.repository.ts:338-341`).
- `database_url` is not only "sealed but legacy plaintext": the **first setup
  write is plaintext by design**, because the platform secret is created in the
  same row and the column root does not exist yet (`node-config.repository.ts:239-252`).
  Any hardening of this column must handle the first-write case, not just old rows.

**Which apps read each secret today** (all of them hold the mount, so the file
mode is the only boundary):

| Secret                 | Apps with a read path                                                                           | Path                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| S1/S2 platform ring    | all 7 (`bff`, `health`, `identity`, `project`, `fleet`, `runtime`, `orchestrator`)              | `NodeStateModule` boot, Better Auth, codecs, claims, ingress, workload token  |
| S3 database URL        | all 7                                                                                           | `NodeConfigSnapshot` → `GlobalDatabaseModule` pool; startup guard             |
| S4 peer token          | any app that mounts the shared `MeshController`                                                 | `mesh-version.service.ts:183-184`; `mesh-initialization.service.ts:142-148`   |
| S5 swarm join token    | `runtime`, `fleet` (both import `SwarmCoreModule`); `orchestrator` writes/validates it at setup | `swarm-participation.ts:115-131,311-329`; `setup-validation.ts:78-88,335-360` |
| S6 cluster node tokens | none                                                                                            | no reader; columns stay NULL                                                  |
| S7 peer URLs           | any app reading `system-mesh-config`                                                            | `system-mesh-config.service.ts:30,348`                                        |

### 2.2 Agent store (`agent.db`, agent only)

| Item                                                                                                         | Storage                                                                                                                              | Encoding                                                   | Writer / reader                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full node record JSON (includes S1, S2, S3 **unsealed**, S4, S5)                                             | `node_config.config` (`agent-store.ts:980-1000`)                                                                                     | plaintext JSON                                             | `NodeState.applyPatch` / `rotatePlatformSecret` (`node-state.service.ts:149-179,229-252`); read `node-state.service.ts:210-227`; crosses to the API via `.../node-state/agent-node-records.ts:55-98`, whose `upsertLocal` returns the opened URL (`node-config.repository.ts:164-183`). The DSN may be **absent** here while `local.db` has it (see §1) |
| Swarm credential + previous                                                                                  | `credential.secret`, `previous_secret` (`agent-store.ts:446-515`)                                                                    | plaintext                                                  | admin/peer doors; the service door excludes `roster.credential` (`transport/service-door.ts:7-9`)                                                                                                                                                                                                                                                       |
| WireGuard private/public key, overlay identity, setting-signing keys, labels, roster checkpoint, revoked set | `secrets` key/value (`agent-store.ts:1002-1028`); names cited in `sealed-secrets.service.ts:100-111` and `setting-signer.service.ts` | plaintext                                                  | agent only                                                                                                                                                                                                                                                                                                                                              |
| `edge.<provider>` connector tokens and `sealed-secret.<id>` boxes                                            | `settings` key/value JSON (replicated)                                                                                               | plaintext tokens; **ciphertext envelope** for sealed boxes | `roster-settings.ts:4` (edge state carries a connector token); `sealed-secrets.service.ts:95-120`; boxes are ECIES `{ciphertext, wraps}` (`docs/architecture/secrets-lifecycle.md:140-174`)                                                                                                                                                             |

The agent store is **not** mounted into tier apps (see table in §1), so none of
this is part of the current app blast radius. The first slice must not change
that: a projection volume must never be the agent data volume, only a separate
directory containing a deliberately small file. Its `0600`/`0700` modes protect
against other **containers**, not against a compromised agent process: that
process is node-equivalent (WireGuard key, swarm credential, root record) by
design.

One adjacent surface is out of scope but worth recording: the platform-secret
ring is also fanned out to peers over the **peer** door
(`apps/api/tier/node-agent/src/modules/mesh/services/platform-secret-sync/platform-secret-sync.service.ts:69-116`;
`roster.controller.ts:222+`). That is a node-to-node trust path, not a tier-app
path, and is not changed here.

### 2.3 What a public projection must actually carry

The non-secret columns a tier app may need are `nodeId`, `strategy`,
`setupState`, `deployerVersion`, `upgradedAtVersion`, `meshUrlsSnapshot`,
`databaseProvisioning`, `configuredAt`, `updatedAt`, `scanConfig`,
`postSetupFlags` and `swarmConfig` **minus `joinToken`**
(`packages/schema/src/local/node-config.ts:29-194`). `node.statePublic` already
serves exactly the safe subset of the identity fields — `{agentId, configured,
nodeId, setupState, strategy}` (`packages/contracts/node-agent/node/state.ts:118-129`;
service-door allowlist `apps/api/tier/node-agent/src/transport/service-door.ts:33-38`;
implementation `.../node/services/node-state/node-state.service.ts:122-133`).
It does **not** carry the DSN or the ring, which is why it cannot replace the
file by itself.

## 3. Threat delta from tenant workloads on the app door

Today a customer workload does **not** receive `/app/data`: both runners build
mounts only from storage/user config plus the runtime volume
(`docker-runtime-runner.service.ts:1036-1060`;
`swarm-runtime-runner.service.ts:1014-1023`). P0-4's bind-source guard now also
refuses the local DB path, agent dirs and the Docker socket
(`packages/contracts/project/modules/manifest/schemas.ts:236-269`; 06 §7 P0-4).
So the app door does not create a new path to `local.db` for a tenant workload.

The delta is indirect but real:

1. **A compromised tier app is a platform root.** Any tier app can read S1/S2
   with any SQLite client — the runtime ships `bun:sqlite`
   (`services-tier-provisioner.service.ts:877-889`) — then sign a
   `kind:'workload'` token for any service/deployment (`mintWorkloadToken` uses
   the raw platform secret; `workload-token.ts`; 7-day TTL at `:39`). The app
   door verifies against the same secret
   (`workload-token-verifier.service.ts:224-242`). One RCE in a low-value tier
   app therefore becomes a minting authority for the new door. The workload
   token itself is scoped; the **root that mints it** is not, which is exactly
   what P0-3 leaves reachable.
2. **System-actor forgery is lateral.** `requireSystemActor` verifies with the
   same ring (`middlewares.ts:163-180`), so S1 also forges service-to-service
   authority that has nothing to do with the runtime SDK.
3. **The write mount is worse than the secret.** `/app/data` is read-write in
   every app; a compromised app can corrupt the row that the orchestrator uses
   to converge Swarm and the global DB. The finding is usually described as
   "read the secret"; the integrity half is equally important.
4. **The app door raises the number of code paths, not the number of mounts.**
   Workload tokens are minted by `svc-runtime` today
   (`deployment-execution-workflow.service.ts:3167-3232`), which already holds
   the secret. The door does not widen that; but it makes the blast radius of
   _every other_ tier app matter, because any of them can mint for the door.

Residual risk after this design: all tier apps still run as root and can still
read the platform root from the projection. The design removes the **ambient,
writable, multi-secret database**; it does not remove the shared root. Closing
that requires per-purpose keys (§9).

## 4. Options

Criteria: migration cost, runtime cost, failure/rotation, local-dev ergonomics,
Compose/Swarm fit, and what the blast radius becomes.

### Option A — agent-owned projection to a `0600` file on a dedicated read-only volume

The agent already owns the authoritative record (`agent.db`) and has the
rotation path (`node-state.service.ts:149-179`). It writes a small
`node-secrets.json` `{v:1, generation, platformSecret, platformSecretPrevious,
databaseUrl, node:{…public fields}}` to a **separate** directory
(`/var/lib/deployer/node-secrets`) with `0600`, atomically (`tmp` + `rename`).
A new named volume is mounted RW only into the agent and **read-only** into
tier apps at `/run/deployer-secrets`. `NodeStateModule` reads the file instead
of opening `local.db` for the secret ring/DSN; `node.statePublic` (or the file)
serves the public fields.

- **Migration cost:** medium. One agent writer, one reader branch in
  `NodeStateModule`, one volume in the provisioner and both compose profiles,
  plus a `NODE_CONFIG_SOURCE` switch and a one-time record reconcile (§6.2,
  because the agent record can lack the DSN the file has). No contract or DB
  migration in slice 1.
- **Runtime cost:** near zero. Synchronous file read at boot; cache by
  `mtime`+generation, so a request path does not open a SQLite handle. Better
  than today's per-`get()` agent call (`node-state.module.ts:107-120` calls
  `ring()` on every `get()`).
- **Failure/rotation:** agent must write atomically; a crash between rotate and
  rename leaves apps on the previous generation (fail-closed verification for
  new signatures, but old tokens still verify). Rotation ordering is explicit
  (§6.5). A missing/unreadable file must fail readiness, never mint a new
  secret (no write path in the reader).
- **Local dev:** easy. The compose dev agent already has a data volume; add the
  projection volume and a fallback for `bun dev` outside containers.
- **Compose/Swarm:** both support RO named-volume mounts; the provisioner
  already builds `mounts` (`services-tier-provisioner.service.ts:877-931`) and
  Swarm specs accept `ReadOnly`. Per-node volume is correct: each node's agent
  projects its own record; cluster-wide values are identical.
- **Blast radius after:** no join token, no peer token, no agent credential on
  any app-visible volume; the DB is no longer app-writable. Root in a tier app
  can still read the platform root and DSN from the file.

### Option B — inject the secret into each app at create, then purge the DB columns

The provisioner adds `DEPLOYER_PLATFORM_SECRET`/`DEPLOYER_DATABASE_URL` to the
service env (`appEnvironment`, `services-tier-provisioner.service.ts:536-867`);
apps read `process.env` in `NodeStateModule`; the SQLite columns are dropped
after a release.

- **Migration cost:** low code, high operational risk. Every recreate must
  re-inject; the orchestrator must still read the DB to know the value, so the
  DB is not actually purgeable until the orchestrator also changes.
- **Runtime cost:** zero.
- **Failure/rotation:** rotation means recreating every service; a failed
  rollout can leave half the tier on the old secret. No atomic switch.
- **Local dev:** env literals reappear, which the repo explicitly avoids
  (`docs/runbooks/secrets-encryption.md:21-24`).
- **Compose/Swarm:** `docker service inspect` exposes env to anyone with manager
  access; Swarm secrets are files, not env. Env is the worst of the file-shaped
  options for a platform root.
- **Blast radius after:** unchanged for a compromised app (env is readable);
  worse for operators and backups. **Reject as the primary mechanism.**

### Option C — OS credential / external provider / per-app sealed box

Three variants of "the app never holds the root":

1. **Docker/Swarm secret**: the value is a file mounted at `/run/secrets/...`,
   `0444` inside the container, delivered by the orchestrator at create. It is
   an OS/platform primitive, but it is still readable by every process in the
   container and is not per-purpose.
2. **External provider (Vault/KMS/cloud secret manager)**: removes the value
   from the node, but adds a network dependency to boot and a new credential to
   reach the provider. Unacceptable for a self-hosted, offline-first install
   (`docs/architecture/secrets-lifecycle.md:9-13`).
3. **Per-app sealed box**: reuse the existing ECIES box
   (`apps/api/shared/src/core/modules/secrets/sealed-box.ts`;
   `docs/architecture/secrets-lifecycle.md:140-174`) and give each app a wrap
   for a **purpose key**, with the app's private key in its own store. This is
   the only variant that changes the trust boundary, and it needs per-purpose
   keys first. **Cost caveat:** the box has no production producer today —
   `sealBox` is called only from specs and tests (`sealed-box.ts`;
   `docs/architecture/secrets-lifecycle.md:161-168` describes the intended
   publish path, but no shipped API path seeds a box). Choosing this option
   includes building the producer, not just the consumer.

- **Migration cost:** high for (3): new key purposes, new wraps, a new
  per-app identity, a rotation workflow, and a boot-time unseal. (1) is cheap
  but is just Option A with a different file source.
- **Runtime cost:** (1) zero, (2) network RTT + failure mode, (3) one unseal at
  boot.
- **Failure/rotation:** (3) is the best long-term (revoke one wrap); (1)
  rotates with the service; (2) depends on the provider.
- **Local dev:** (1) fine; (2) needs a fake; (3) needs key files.
- **Compose/Swarm:** (1) native; (2) egress; (3) volume for the key.
- **Blast radius after:** (1) unchanged (root can read the file); (3) actually
  reduced per app.

### Option D — keep the shared DB, make it read-only and run apps non-root (rejected)

Read-only still exposes every secret (06 §7 says this explicitly), and
`bff`/`fleet`/`runtime` need the Docker socket, which is why the tier is root
today (`services-tier-provisioner.service.ts:446-462` documents both reasons,
including WAL `-wal`/`-shm` writes). It is a defensive improvement, not a fix.

### Comparison

|                         | A projection file   | B env injection     | C1 Docker/Swarm secret | C3 per-app sealed box |
| ----------------------- | ------------------- | ------------------- | ---------------------- | --------------------- |
| Migration cost          | medium              | low code / high ops | low                    | high                  |
| Runtime cost            | ~0 (file cache)     | 0                   | 0                      | boot unseal           |
| Rotation                | atomic file rewrite | recreate all apps   | service update         | rewrap per app        |
| Local dev               | good                | env literals return | good                   | key files             |
| Compose/Swarm           | RO volume, native   | env, inspect leak   | native secret          | volume + wraps        |
| Removes app-writable DB | **yes**             | yes                 | yes                    | yes                   |
| Removes shared root     | no                  | no                  | no                     | **yes**               |

## 5. Recommendation and first slice

**Recommend Option A**, with C1's file shape as an implementation detail (the
projection is a file; whether the volume is a platform volume or a Swarm
secret is secondary). It is the smallest change that satisfies the P0-3 bar —
"secret columns not reachable from any app-writable volume" (06 §8) — without
inventing a new identity system before the runtime one is proven.

**Do not claim it removes the platform root.** The honest statement is:

> After this change, no tenant workload and no app-visible **database** can read
> the platform secret, the DSN, the swarm join token, the peer token or the
> agent credential. A compromised **tier app** can still read the platform root
> from its projection file, exactly as it can today from the DB. Per-purpose
> keys are the next milestone.

This is also why the projection is **not** the "non-secret projection" 06 §7
imagines. That shape works for config (`node.statePublic`) but not for
`PlatformSecret`: `identity` needs the root for Better Auth, every app needs it
for the column codecs, and no per-purpose key exists yet. A file that omitted
the root would boot `identity` unable to sign sessions or open sealed columns.
The first slice is therefore a **smaller secret projection**, and the
non-secret end state is the per-purpose-key milestone.

A valid variant of Option A is to serve the same payload over the agent's
service door instead of a file. The trust is the same (any service on the node
can ask), it adds an auditable per-call path and avoids a second on-disk copy,
but it costs a socket round trip at boot and a new allowlisted procedure — which
reopens the P0-1/P0-2 door design. The file is the smaller first step; the door
is the direction if the projection has to grow.

### First slice (bounded, shippable in one release)

1. **Agent writer.** New pure module
   `apps/api/tier/node-agent/src/local/projection/node-secrets-projection.ts`:
   build `node-secrets.json` v1 from `AgentStore.nodeConfig()`; write to
   `${NODE_AGENT_SECRETS_DIR}/node-secrets.json.tmp`, `fchmod 0600`, `fsync`,
   `rename`. Call it from the `NodeState` boot path and after
   `configure`/`rotatePlatformSecret`/`adoptPlatformSecretRing`
   (`node-state.service.ts:149-252`). Never include `swarmConfig.joinToken`,
   `peerServiceToken`, `cluster_node.*` tokens or `edge.*` credentials.
2. **One-time backfill.** The agent record can answer with a node id and no
   `databaseUrl` while setup's row is still only in `local.db`
   (`node-config.repository.ts:200-232`). Before a projection is required, the
   orchestrator (which has both) pushes the missing fields to the agent once via
   the admin-only `node.configure` patch — the input is
   `meshNodeConfigSchema.omit({configuredAt, updatedAt}).partial()`, so it
   accepts every config field including `platformSecret`/`databaseUrl`
   (`packages/contracts/node-agent/node/configure.ts:12-18`). Fill **only**
   fields the agent cannot answer, and never overwrite a higher
   `platformSecretGeneration` with the older local value; a boot after a
   rotation must keep the agent's ring. The orchestrator already receives the
   admin socket in prod compose (`docker-compose.prod.yml:324,374`); the
   provisioned-Swarm spec must keep that mount for this step to work. No new
   door and no local DB mount in the agent.
3. **Volume.** New named volume `deployer-node-secrets`:
   RW into the agent at `/var/lib/deployer/node-secrets`, **RO** into the
   projection-enabled tier apps at `/run/deployer-secrets`. Do **not** reuse
   `deployer-node-agent-data`; that volume holds `agent.db` and the WireGuard
   key. Add it to all three agent launch paths — compose
   (`infra/docker/compose/common/node-agent/docker-compose.config.yml`), the plain-container builder
   (`packages/node/agent-container/src/agent-container.ts:440-446,602-614`) and
   the Swarm spec (`packages/platform-supervisors/src/node-agent/node-agent-swarm-spec.ts:100-136`,
   which today also omits the runtime volume) — and chown the directory to the
   agent's uid/gid there.
4. **Reader.** In `NodeStateModule`, add a projection-backed
   `NodeConfigRecordStore` and a projection-backed `PlatformSecret`; select it
   when `NODE_CONFIG_SOURCE=projection` (`prefer` = file → agent → local,
   `off` = today). The projection provider has **no write path**: a missing or
   unreadable file fails readiness, it never calls `ensurePlatformSecret`.
   `NodeConfigSnapshot` reads the same file so the global-DB pool gets
   `databaseUrl` without SQLite (`node-config.snapshot.ts:24-70` refreshes
   through `NodeConfigRepository.find` every 30 s, so the record store must be
   the projection store).
   With projection as the source, `LocalDatabaseModule` must not create a fresh
   SQLite/migrate into the container layer: add `NODE_LOCAL_DB_ENABLED=false`
   (and make `LocalNodeConfig`/`NodeStateClusterLayer` optional or no-op in that
   mode). Otherwise every restart writes an empty `/app/data/local.db`, and a
   future read silently returns an unconfigured row.
5. **Canary app.** `svc-health` first (read-only, no Docker socket in prod
   compose). Remove `/app/data` from its mounts in the provisioner
   (`LOCAL_DB_APPS` exception set) and from the dev/prod compose service; keep
   the volume declared for the other apps.
6. **No column purge.** Keep S1–S6 in `node_config` and the agent mirror. The
   old path stays a rollback.

Why this is safe: `health` needs `PlatformSecret` for `requireSystemActor` and
the DSN for its database reads; it has no product write path to `node_config`
(only `bff`'s setup controller and the orchestrator's setup gate do —
`setup.controller.ts:185`, `setup-gate.service.ts:482`; the shared mesh
controller's `peerServiceToken` re-persist, `mesh.controller.ts:153-172`, is
not called on this path). If the projection file is wrong, health fails
readiness, not the platform.

**P0-3 is not closed by slice 1 alone.** It proves the projection path on one
read-only app; the finding stays open until every app that reads S1/S3 has left
the mount (phases 2–3). Do not enable the app door by default on the strength of
the canary.

**Explicit deferrals:** `bff` (writes post-setup hints), `runtime` and `fleet`
(both import `SwarmCoreModule`, which reads `ClusterNodeRepository` and the
join token — `swarm.module.ts:55-86`), and `orchestrator` (the setup writer).
They keep the DB mount until their local reads are migrated (§6.3).

## 6. Migration plan

### 6.1 Versioning and file contract

- File `node-secrets.json`, `v:1`, `generation` (mirrors
  `platform_secret_generation`), `writtenAt`, `nodeId`.
- Fields: `platformSecret`, `platformSecretPrevious[]` (same shape as the
  column), `databaseUrl`, `node` (the public subset from §2.3). No other keys.
- Reader validates `v`, `nodeId` against the agent's `NodeIdentity`, and
  `generation >=` its cached generation; unknown versions fail closed.
- The file is not a database: no WAL, no `-shm`, single atomic replace. A
  corrupt/missing file is a readiness failure, never a regeneration.

### 6.2 Dual-read and backfill

- Order: **projection file → agent `node.state` (admin) → local SQLite**. The
  first two are the same data; the last is the migration fallback.
- Agent boot: if `agent.db` has a record, project it. If the record is missing
  fields that only `local.db` has — the setup window the repository already
  documents at `node-config.repository.ts:200-232` — the orchestrator pushes
  the completed row to the agent once with `node.configure` (§5 step 2). The
  agent never mounts or reads `local.db`; it has no local-database dependency
  today (verified: `apps/api/tier/node-agent/src` contains no `LocalDatabase` /
  `node_config` reference, and `app.module.ts` imports no `DatabaseModule`).
- Backfill is idempotent: projection is derived state; re-running it always
  produces the same bytes for the same record.
- After the cutover, `local.db` is frozen for writes: once the agent answers,
  `NodeConfigRepository` writes only the agent record and reads the local copy
  solely to fill fields the agent lacks (`node-config.repository.ts:185-232,273-287`).
  That is why S1–S6 can be dropped only after the orchestrator stops using its
  own local row.

### 6.3 Deploy order

1. **Agent release** with the writer, projection disabled by default
   (`NODE_CONFIG_SOURCE=off`). Old apps are unaffected; the file is written but
   unread.
2. **App release** with the reader. Default `prefer`; `health` flips to
   `projection` first, then `identity` and `project` once the canary has run,
   each only after its agent file exists (preflight on the file, not on the
   app's own volume).
3. **Provisioner release** that omits `/app/data` for the projection-enabled
   apps. This is a service update, so a failed health check rolls back to the
   previous spec (`updateConfig.order: 'start-first'`,
   `services-tier-provisioner.service.ts:493-498`).
4. **Compose release** mirrors the same mount sets for dev/prod.
5. **Later release** removes the SQLite fallback and the columns that are no
   longer needed (§6.6; S1/S3 may stay only for the orchestrator exception).

Never invert 1 and 2: an app on `projection` with an old agent has no file and
must fail readiness rather than silently mint a new secret.

**Phase map** (each row is independently releasable and rollbackable):

| Phase | Apps off `/app/data`                          | Precondition                                                                                                                                           |
| ----- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0     | none — agent writes the file, nobody reads it | agent release                                                                                                                                          |
| 1     | `health` (canary)                             | file exists on every node; reader tested                                                                                                               |
| 2     | `identity`, `project`                         | phase 1 holds for one release; both are read-only                                                                                                      |
| 3     | `bff`; then `fleet`/`runtime`                 | move BFF's post-setup-hint write to the orchestrator (or `node.configure`); migrate fleet/runtime local cluster reads (engine/agent or the admin door) |
| 4     | `orchestrator` (optional)                     | only if setup's synchronous write moves off `LocalNodeConfig`; otherwise it stays the one documented exception                                         |

Phase 4 is not required to close SEC-01 for **tenant-facing** apps: the
orchestrator is the setup writer, holds the Docker socket by design, and is the
one process that must have the row. The bar is that no _other_ app mounts it.

### 6.4 Rollback

- App-only rollback: set `NODE_CONFIG_SOURCE=prefer` (or `off`) and restart.
  The DB row is still there and still serves the fallback path.
- Mount rollback: re-add `NODE_LOCAL_DB_VOLUME` in the provisioner/compose for
  the affected apps. No data was deleted, so this is a configuration revert.
- Agent rollback: stop writing the file; readers on `prefer` fall back. A
  reader on `projection` fails readiness, which is the intended signal.
- **Point of no return:** dropping S1–S6 or removing the fallback. Do not do
  either until the new path has run for one full release and a rotation has
  been exercised (§7).

### 6.5 Interaction with the runtime token secret

The runtime door mints with the **current** platform secret
(`deployment-execution-workflow.service.ts:3167-3232`; TTL 7 days,
`workload-token.ts:39`) and the agent verifies with the **current** secret only
(`workload-token-verifier.service.ts:224-242` does not consult
`platformSecretPrevious`). The door is still off by default
(`NODE_AGENT_RUNTIME_ENABLED`, `node-agent.env.ts:49,460-466`), so this is a
prerequisite for enabling it, not a live incident. Consequences to design for:

- A projection that is stale by one generation makes mint and verify disagree:
  workloads get 401 after a rotation until the file catches up. Write the file
  **before** the agent switches its verifier to the new generation, and have
  the reader cache by `generation`, not by time alone.
- The verifier should try the full accepted ring (S2), like
  `requireSystemActor` does (`middlewares.ts:172-175`). Otherwise a rotation is
  a hard cut for every live 7-day token. This is a **precondition** for using
  rotation as the cutover test in §7, and is tracked here because the same
  secret is involved; it is not a reason to block the mount removal.
- The agent's `NodeState` already exposes the ring internally; the projection
  is the API-side mirror. Keep one writer (the agent) and one generation.
- The workload token is not stored anywhere: the workload receives it in env
  (`DEPLOYER_RUNTIME_TOKEN`) and the agent verifies it. Purging `node_config`
  does not invalidate it; **rotating the root does**, which is why the ring and
  the file generation must move together.

### 6.6 Column removal (after fallback removal)

- Drop S2 only after every verifier uses `accepted` and the reseal has no rows
  under previous generations. Dropping it earlier makes old sealed rows
  unreadable (`docs/architecture/secrets-lifecycle.md:86-89`).
- Drop S6 (`cluster_node.join_token_*`) as a standalone one-line local
  migration: no writer, no reader. It needs no projection and can ship
  independently of this milestone.
- Keep S1/S3 until the orchestrator itself stops writing `local.db`; setup still
  writes the first row there (`setup-gate.service.ts:482-529`). That is the
  last app on the old path.

### 6.7 Post-cutover negative verification

Run these on a cut-over node (names are illustrative; use the app's service
name):

```bash
# 1. The app has no database file and cannot open one.
docker exec <tier-task> sh -c 'test ! -e /app/data/local.db'
docker exec <tier-task> sh -c 'sqlite3 /app/data/local.db "select platform_secret from node_config"'  # must fail: no file (or open with bun:sqlite if the CLI is absent)
# 2. The projection is a single file, read-only mount, owner-only.
docker exec <tier-task> stat -c '%a %U:%G %n' /run/deployer-secrets/node-secrets.json  # 600, owner = agent uid
docker exec <tier-task> sh -c 'mount | grep deployer-node-secrets'                       # ... ro
# 3. The projection carries no swarm/peer credential.
docker exec <tier-task> sh -c 'grep -E "joinToken|peerServiceToken|wireguard" /run/deployer-secrets/node-secrets.json'  # no output
# 4. A workload gets neither the DB nor the projection.
docker exec <workload-task> sh -c 'test ! -e /app/data/local.db && test ! -e /run/deployer-secrets'
# 5. No secret in the service spec.
docker service inspect <tier-service> --format '{{json .Spec.TaskTemplate.ContainerSpec.Env}}' | grep -E 'SECRET|TOKEN|DATABASE_URL'  # no platform secret
```

A rotation is the second negative check: rotate, then assert the file's
`generation`/`writtenAt` changed before a new workload is deployed, and that a
workload deployed afterwards verifies. If the file is stale, health fails
readiness rather than serving a mixed generation.

## 7. Tests

### Unit

- **Projection writer**: atomic replace (no partial file on crash), mode `0600`,
  dir `0700`, `v:1` round-trip, previous ring order preserved, refuses to write
  a symlink, excludes `joinToken`/`peerServiceToken`/`edge.*`.
- **Projection reader**: prefers the file over agent/SQLite; falls back on
  `ENOENT`/agent timeout; fails closed on bad `v`, wrong `nodeId`, lower
  generation; never logs values; mode-check warns or refuses.
- **Rotation**: `rotatePlatformSecret` writes generation N+1 and the reader
  observes it without a process restart.

### Integration

- `services-tier-provisioner.service.spec.ts`: projection-enabled apps have
  **no** `{target:'/app/data'}` mount and **do** have the RO projection mount;
  `bff`/`runtime`/`fleet`/`orchestrator` still have the DB mount. The existing
  spec asserts only the admin mount (`:533-609`), so add the negative here.
- `compose-start-order.test.sh` (or a new `scripts/check-tier-mounts.ts`):
  fail if a projection-enabled compose service lists `api_local_db_data_*`.
- `NodeStateModule` boot spec: with no `NODE_LOCAL_DB_PATH` and a valid
  projection file, `PlatformSecret.get()`/`accepted()` work and the global-DB
  snapshot resolves; with a missing file and `NODE_CONFIG_SOURCE=projection`,
  readiness fails and no secret is generated.
- Node-agent boot spec: projection written before the runtime transport starts
  (ordering, §6.5).

### E2E

- **Tier app without the DB**: start `svc-health` with the projection volume
  only (no `/app/data`); assert it serves `/health/ready`, signs/verifies a
  system-actor claim, and `sqlite3 /app/data/local.db` fails (ENOENT).
- **Workload cannot read**: deploy a workload through the real runner; assert
  `/app/data/local.db` and `/run/deployer-secrets` are both ENOENT, while its
  `DEPLOYER_RUNTIME_TOKEN` still works at the door. This is the P0-3 negative
  the security bar asks for.
- **Rotation**: rotate on the agent; a new workload deployment verifies under
  the new generation. If Q4 lands (verifier tries `accepted`), an old token
  keeps working until its generation is retired or its TTL expires; without Q4
  an old token fails immediately, which is the current documented behaviour and
  the reason Q4 is called out.
- **Upgrade**: install with a populated `local.db` and empty `agent.db`, upgrade,
  assert the projection is backfilled and health boots with the DB unmounted.

### Cheap repo guard

Add one assertion to the provisioner spec (`not.toContainEqual` on
`/app/data`) and one textual grep guard beside the existing compose test
(`scripts/__tests__/compose-start-order.test.sh` is bash + `grep`, not wired to
a root script; either wire it or add `check:tier-mounts`). No new framework.

## 8. Open questions

| #   | Question                                                                                                                                                                                                                                | Owner                                   | Why it blocks                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Does Security accept "no app-writable secret store, but a compromised tier app can still read the root" as closing SEC-01, with per-purpose keys as a separate milestone — and is the orchestrator's setup volume an allowed exception? | Security reviewer                       | The recommendation is explicitly a partial blast-radius reduction; sign-off decides whether the door can default-on afterwards and whether the setup writer may keep the DB. |
| Q2  | Is `databaseUrl` allowed inside the projection, or must the DSN move to a per-purpose file/secret?                                                                                                                                      | Platform core (`NodeStateModule` owner) | The DSN is A2 in 06 §4; putting it in the same file as the root keeps the control-plane DB in the tier blast radius.                                                         |
| Q3  | Is the one-time `node.configure` push from the orchestrator (the agent never reads `local.db`) acceptable, or should the agent import the file itself?                                                                                  | Node-agent owner                        | The agent currently has no local-DB dependency; keeping it that way needs a backfill step, and this chooses which process does it.                                           |
| Q4  | Should the runtime-token verifier try `platformSecretPrevious` before the door is enabled by default?                                                                                                                                   | Runtime/agent owner                     | Rotation currently invalidates live 7-day tokens; §6.5 calls this a precondition for the rotation test, not for P0-3.                                                        |
| Q5  | Which app set is in slice 1: `health` only, or `health`+`identity`+`project`?                                                                                                                                                           | Platform manager                        | All three are read-only; a wider set proves more but increases rollout surface. The doc assumes `health` then the other two.                                                 |
| Q6  | Is a per-node projection volume acceptable, or must the projection be replicated?                                                                                                                                                       | Infra/Compose owner                     | Multi-node semantics were not executed; per-node is correct only if every app schedules on a node with a current agent.                                                      |
| Q7  | Do we drop `cluster_node.join_token_*` and `peer_service_token` now or keep them one release?                                                                                                                                           | Swarm/fleet owner                       | No writer exists; dropping is safe but is a schema change that should be deliberate.                                                                                         |

No product decision is invented here. Q1 and Q2 are the two that must be
answered before implementation starts.

## 9. Out of scope

- **Per-purpose key separation** (Better Auth key vs column root vs actor-claim
  key vs workload-token key). This is the only change that removes the shared
  root from a compromised app; it is the follow-up milestone, not this one.
- **Non-root tier apps.** `bff`/`fleet`/`runtime` need the Docker socket and
  Swarm has no `GroupAdd` (`services-tier-provisioner.service.ts:446-462`).
- **Workload sandboxing** (P1-4: `CapDrop`, `PidsLimit`, read-only rootfs).
- **Widening the admin door** to every app. The projection avoids this on
  purpose; `node.state` stays admin-only.
- **Removing `node.state`/`node.settings` from the service door** — done in the
  P0-1 bounded fix; not reopened here.
- **Code changes.** This page is the design; the implementation is the slice in
  §5.

## 10. Evidence index

- Shared schema: `packages/schema/src/local/node-config.ts:29-194`;
  `cluster-node.ts:65-69`; `node-mesh-config.ts:16`;
  `platform-settings.ts:4-12`.
- Shared DB open/migrate: `packages/node-state/src/database/local-database.ts:71-127`;
  `apps/api/shared/src/core/modules/database/local/local-database.module.ts:66-92`;
  `packages/config/env/src/index.ts:196`.
- Repository / sealing: `packages/node-state/src/nodes/node-config.repository.ts:45-90,234-271,297-389,429-440`.
- Agent store: `apps/api/tier/node-agent/src/config/node-agent.env.ts:185,252-256`;
  `apps/api/tier/node-agent/src/local/agent-store/agent-store.ts:446-515,980-1059`;
  `apps/api/tier/node-agent/src/modules/node/services/node-state/node-state.service.ts:122-252`.
- Agent has no local-DB dependency: `apps/api/tier/node-agent/src/app.module.ts:21-46`
  (no `DatabaseModule`); no `LocalDatabase`/`node_config` reference under
  `apps/api/tier/node-agent/src` (ripgrep).
- Backfill / configure acceptance: `packages/node-state/src/nodes/node-config.repository.ts:200-232`;
  `packages/contracts/node-agent/node/configure.ts:12-18`; `node-state.service.ts:204-252`.
- Agent-first seam: `apps/api/shared/src/core/modules/node-state/agent-node-records.ts:19-98`;
  `.../mesh/services/node-record.client.ts:80-199`;
  `.../node-state/node-state.module.ts:57-151`.
- Secret consumers: `apps/api/shared/src/config/auth/auth.ts:94-107`;
  `.../config/drizzle/schema-codecs.ts:126-149,182-215`;
  `.../auth/orpc/middlewares/middlewares.ts:163-180`;
  `.../traefik/traefik.supervisor.ts:162-167`.
- Workload token: `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.ts:39`;
  `apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow/deployment-execution-workflow.service.ts:3167-3232`;
  `apps/api/tier/node-agent/src/modules/runtime/services/workload-token-verifier.service.ts:224-242`.
- Mounts: `services-tier-provisioner.service.ts:41,446-462,877-931,939-943`;
  `infra/docker/compose/docker-compose.prod.yml:360,368,457-458`;
  `infra/docker/compose/docker-compose.services.dev.yml:237,269`;
  `infra/docker/compose/common/api/docker-compose.config.services.yml:510,541,574,596,639,678`;
  `infra/docker/compose/common/node-agent/docker-compose.config.yml:59,73`.
- Seal machinery: `apps/api/shared/src/core/modules/secrets/sealed-box.ts`;
  `docs/architecture/secrets-lifecycle.md:135-174`;
  `apps/api/tier/node-agent/src/modules/node/services/sealed-secrets.service.ts:95-120`.
- Baseline finding: `docs/audit-2026-12-13/runtime-sdk/06-security-and-tenancy.md:5-10,46-69,229-239,281-283`.
