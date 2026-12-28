# 06 — Security and tenancy

> **Status: partially remediated (2026-12-14).** The app door is wired but
> **disabled by default**. Bounded fixes are in for P0-1 (SEC-03, redacted
> `node.statePublic`; SEC-04, relay deny on `roster`/`node`), P0-2 (SEC-04),
> P0-4 (SEC-02, manifest bind allow/deny at contract + runner), and P0-5
> (SEC-05, strict boot audit with a documented orchestrator exception). **SEC-01
> (P0-3) remains open:** the shared local `node_config` database still carries
> the platform secret and is mounted into tier apps; splitting it out is the
> next security milestone ([design](./10-p0-3-secret-projection.md)). Treat the
> page below as the audit baseline.
>
> Read-only audit, 2026-12-13. Findings marked **verified** were read in the
> code; none was executed against a live deployment. Findings marked
> **inference** are code-supported chains that were not run.

## 1. Assets and trust boundaries

| Asset                    | Why it matters                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| **Platform secret ring** | Signs system-actor claims and is the Better Auth secret version; forgery is platform-wide |
| **Swarm credential**     | Peer-door root: read the secret, mint join tokens, block members                          |
| **Global database DSN**  | Full control-plane data                                                                   |
| **Node config**          | Setup state, mesh identity, join token, peer service token                                |
| **Workload data**        | Other services' logs, files, volumes, database rows                                       |
| **Host**                 | Docker socket = root-equivalent on the node                                               |
| **Workload token** (new) | A scoped app principal; leaking it must not become node authority                         |
| **Audit chain**          | Evidence of who did what; a missing entry is a security failure                           |

Trust boundaries:

```
project member ──▶ manifest/config ──▶ workload container ──▶ host?
                                              │
                                              ├── runtime.sock (new)
                                              ├── agent.sock (service door)
                                              ├── admin.sock (0600)
                                              └── /app/data (local DB)
```

The current boundaries are **file modes and deployment labels**, not a per-call
principal. `accessRequired` is also advisory in every shipped process (§2,
P0-5), so even the route-level checks do not refuse today.

## 2. Findings

| ID        | Severity | Finding                                                                                                                                                                                                                                                                                                                                                     | Evidence                                                                                                                                                                                                      | Status                                                                   |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **P0-1**  | **P0**   | `node.state` is on the service-door allowlist and returns the **unredacted** node record: `platformSecret`, `platformSecretPrevious[].value`, `databaseUrl`, `peerServiceToken`, `swarmConfig.joinToken`. The allowlist comment says it exists to prevent exactly this.                                                                                     | `transport/service-door.ts:39`; `contracts/node-agent/node/state.ts:26-32,53-92`; `node-state.service.ts:188-204`; `node-door.controller.ts:98-108`                                                           | **Verified**                                                             |
| **P0-2**  | **P0**   | `relay.call` accepts a caller-chosen `path: string[]` and forwards it over links carrying the **agent's** swarm credential; there is no path allowlist or deny list. `directory.register` also has no ownership check, so a self-registered fake replica can route a call to an agent's peer door and reach `roster.credential`.                            | `transport/service-door.ts:23`; `mesh/relay/call.ts:36`; `relay.service.ts:391-405`; `mesh.module.ts:290-295`; `observability.module.ts:68-78`; `directory.service.ts:86-110`; `roster.controller.ts:405-415` | **Verified**; the final roster hop is **inference**                      |
| **P0-3**  | **P0**   | The local SQLite `node_config` database is mounted **read-write at `/app/data` into every tier app**, and tier apps run as `user: '0:0'`. The table holds `platform_secret`, `platform_secret_previous`, `database_url`, `peer_service_token` and the swarm `join_token`. Any tier service can read them with `sqlite3`; no socket or credential is needed. | `packages/nest/schema/src/local/node-config.ts:87,113,132,141,149,179-191`; `services-tier-provisioner.service.ts:382,682-686`                                                                                | **Verified** schema+mount; live population **inference**                 |
| **P0-4**  | **P0**   | `manifestVolumeSchema.source` is `z.string().min(1)` with no validation, and the Docker/Swarm runners map it straight to `Mounts[].Source`. A project member who can edit a service manifest can bind `/var/run/docker.sock` into their workload and get host root.                                                                                         | `packages/contracts/project/modules/manifest/schemas.ts:237-244`; `docker-runtime-runner.service.ts:1028-1031`; swarm runner `:989-995`                                                                       | **Verified** schema→runner; manifest→deployment conversion **inference** |
| **P0-5**  | **P0**   | `accessRequired` **never denies** in any shipped process: `enforce` is clamped to `shadow` because no app passes `accessAudit: 'strict'`. The route-level authz is therefore advisory; only handler checks protect anything.                                                                                                                                | `packages/nest/effect/src/access/decision.ts:44,119-131`; `shared/src/core/authz/access-policy.ts:246-253`; `shared/src/server/access-audit.ts:148-156`; zero `accessAudit` call sites under `apps/api/tier`  | **Verified**                                                             |
| **P1-1**  | P1       | The admin-door app selection compares `app.name` (`svc-fleet`) with the bare `'fleet'`, so **no** provisioned app ever gets the admin door. Compose mounts the admin volume into every API service instead.                                                                                                                                                 | `services-tier-provisioner.service.ts:28,387,496,702`; `packages/config/env/src/services.ts:91-95`; `infra/docker/compose/common/api/docker-compose.config.yml:51`                                            | Verified                                                                 |
| **P1-2**  | P1       | `node.settings` on the service door returns every replicated setting verbatim, including `edge.*` connector tokens and `sealed-secret.*` ciphertext/wraps.                                                                                                                                                                                                  | `service-door.ts:38`; `node-settings.service.ts:27-43`; `roster-settings.ts:15`                                                                                                                               | Verified                                                                 |
| **P1-3**  | P1       | `roster.setting` is a cluster-wide write from the service door, authorised by the **node's** key, with a permissive default (no authority record ⇒ allow).                                                                                                                                                                                                  | `service-door.ts:32`; `roster-authority.ts:110-121`                                                                                                                                                           | Verified                                                                 |
| **P1-4**  | P1       | Workloads get no sandbox hardening: no `CapDrop`, no forced `User`, no read-only rootfs, no seccomp, no `no-new-privileges`, and **no `PidsLimit`**.                                                                                                                                                                                                        | `docker-runtime-runner.service.ts:963-1034,1120-1200`; `swarm-runtime-runner.service.ts:962-1113`; `swarm-spec.mapper.ts:50-52`                                                                               | Verified                                                                 |
| **P1-5**  | P1       | Egress defaults to **allow-all**; in standalone mode the "platform" chain contains no `DROP`, yet logs "egress enforced".                                                                                                                                                                                                                                   | `egress-rules.ts:517-523`; `docker-runtime-runner.service.ts:884,941-942,1300-1306`                                                                                                                           | Verified                                                                 |
| **P1-6**  | P1       | The terminal is a **root interactive shell** (`sh -lc`, `User: root`); the byte stream is not persisted and there is no audit. `terminal.stream` has no tenancy or role gate.                                                                                                                                                                               | `docker-terminal-session-manager.ts:94-95,118-120`; `container-runtime-helpers.ts:83`; `docker.controller.ts:352-397`; `platform-audit.mapper.ts:1075-1076`                                                   | Verified                                                                 |
| **P1-7**  | P1       | Container **list** and **logs/processes** handlers have no per-row tenancy.                                                                                                                                                                                                                                                                                 | `docker.controller.ts:38-67,140-208`                                                                                                                                                                          | Verified                                                                 |
| **P1-8**  | P1       | No `LogConfig` anywhere → unbounded log growth; disk-cleanup GC is tenant-blind.                                                                                                                                                                                                                                                                            | zero `LogConfig`; `docker-cleanup.policy.ts:272-321`                                                                                                                                                          | Verified                                                                 |
| **P1-9**  | P1       | The deploy-hook token has no TTL, no environment scope, bypasses the approval policy, and the trigger is not in the audit chain.                                                                                                                                                                                                                            | `service.repository.ts:1679-1703`; `deploy-hook.service.ts:167-224`; `approval.policy.ts:30-37`                                                                                                               | Verified                                                                 |
| **P1-10** | P1       | No registry allowlist, no digest gating at create, `cosign: 'warn'`.                                                                                                                                                                                                                                                                                        | `supply-chain.ts:20-26`; `docker-runtime-runner.service.ts:1311-1320`; `base.schema.ts:77`                                                                                                                    | Verified                                                                 |
| **P2-1**  | P2       | Actor/service claims are minted but `verifyClaim` has no caller; the key comes from a separate `ACTOR_CLAIM_SECRET` and is silently off if unset.                                                                                                                                                                                                           | `actor-claim.ts:388-436`; `service-auth-context.edge.ts:23,170-178`                                                                                                                                           | Verified                                                                 |
| **P2-2**  | P2       | The app-instance token has no claims, no TTL and authenticates one endpoint; it is not an `Actor`.                                                                                                                                                                                                                                                          | `app-instance.service.ts:84-123`; `middleware.ts:31-64`                                                                                                                                                       | Verified                                                                 |
| **P2-3**  | P2       | `secret:reveal` / `platform.secret:reveal` are declared but never checked; no reveal endpoint exists.                                                                                                                                                                                                                                                       | `definition.ts:269-274,419`                                                                                                                                                                                   | Verified                                                                 |
| **P2-4**  | P2       | The event journal is not evidentiary: best-effort, drops oldest, no hash chain, raw input/output.                                                                                                                                                                                                                                                           | `event-journal.ts:27-34,44-51,159-170,272-305`                                                                                                                                                                | Verified                                                                 |
| **P2-5**  | P2       | Door traffic (`relay.call`, `node.state`) is absent from the platform audit chain; only spans/metrics.                                                                                                                                                                                                                                                      | `relay.service.ts:162-163`; `platform-audit.service.ts:877`                                                                                                                                                   | Verified                                                                 |
| **P2-6**  | P2       | Socket ownership defaults to `0:0`; `chown` failure is warn-only.                                                                                                                                                                                                                                                                                           | `node-agent.env.ts:467-477`; `mesh-transport.service.ts:221-243`                                                                                                                                              | Verified                                                                 |

**Credited mitigations that must survive the fixes:** the service door is a
genuine boot-validated allowlist (unknown id fails boot,
`mesh-router.resolver.ts:156-160`); `node.fleetSecrets` returns HMAC
fingerprints only; `sealedSecret`/`revokeSealedSecret` are admin-door-only;
swarm workloads use real swarm secrets, not env; egress apply is fail-closed
with agent-side read-back; orphan GC is narrowly label-gated; `ContainerTenancy`
is a real org gate applied before the role bypass; platform audit is
hash-chained with allowlisted metadata and query strings stripped; the seal ring
is per-node, generationed, with no env fallback.

## 3. Go/no-go

**No-go for the app socket until P0-1 through P0-5 are fixed.**

- P0-3 and P0-4 already let a workload or a project member reach the platform
  secret or host root **without the SDK**. Adding a socket on top would be
  security theatre.
- P0-1 and P0-2 mean the service door is not a safe template. The app door must
  be a new surface with a new allowlist and a per-call principal; copying the
  service door copies the leaks.
- P0-5 means every `accessRequired` added to the new surface would silently be
  advisory. Fix the enforcement mode before relying on it.

**Constrained MVP is possible after the six-item bar in §8.** Child workloads
remain no-go until §6 passes and a security review signs off.

## 4. Threat model for the app socket

**Assets:** A1 platform secret/seal ring; A2 Postgres DSN; A3 swarm join
token/roster keys; A4 peer/remote-mesh tokens; A5 other tenants' data and
containers; A6 host root; A7 audit integrity; A8 node availability.

**Actors:** untrusted app code (A-APP); compromised platform service (A-SVC);
project member with manifest write (A-MEM); node-local non-root process
(A-LOCAL); remote peer agent (A-PEER); operator (A-OPS).

**Boundaries:** B1 app↔socket; B2 service↔agent (`0660` UDS); B3 agent↔agent
(swarm credential); B4 replica↔service HTTP; B5 container↔host kernel;
B6 org↔org.

| #   | STRIDE | Threat                                                              | Today                                  | Required                                                                                        |
| --- | ------ | ------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| T1  | I      | App reads `node.state`/`node.settings` for the platform secret      | **Wide open** if the app ever gets B2  | App door allowlist disjoint from the node door; no secret-bearing procedure                     |
| T2  | E      | App calls `relay.call` to reach mesh-only routers                   | Open to any service-door caller (P0-2) | No `relay.call` on the app door; if needed, contract-id-pinned, non-recursive, no `node` target |
| T3  | S/E    | App forges `directory.register` to hijack routing                   | No ownership check                     | App door must not expose `directory.*`; the peer layer must authenticate registration           |
| T4  | I      | App reads a peer's swarm credential                                 | Via P0-2 chain                         | Apps never hold the swarm credential; separate credential type and verifier                     |
| T5  | E      | App escalates via `roster.setting` / `node.labels` / `node.egress`  | Cluster-wide, permissive default       | Not on the app door; egress derived from labels, never caller policy                            |
| T6  | E      | App bind-mounts `docker.sock` / `/run/deployer-node` via a manifest | **No allowlist** (P0-4)                | Deny-list + allowlist on bind sources; reject host paths for app workloads                      |
| T7  | D      | A fork bomb starves the node                                        | **No `PidsLimit`**                     | Pids + memory + CPU + per-node aggregate budget                                                 |
| T8  | E      | App reaches the Internet / DNS-exfiltrates                          | Default allow-all (P1-5)               | Default-deny egress lane; DNS pinned to the platform resolver                                   |
| T9  | S      | A child spoofs `deployer.*` labels/names                            | Reserved-label refusal exists          | Reuse; plus a per-workload name prefix and an ownership label bound to the credential           |
| T10 | I/D    | App enumerates/logs other tenants                                   | List + logs tenant-blind (P1-7)        | Tenant filter server-side from the credential, never from the query                             |
| T11 | R      | App denies it called the door (no audit)                            | Door traffic unaudited (P2-5)          | Every app-door call audited with workload id + decision; hash-chained                           |
| T12 | E      | App's credential is replayed by another app                         | No workload credential exists          | Audience-bound, short-lived, per-workload, revocable                                            |

The proposed "third door + per-workload credential + app-scoped allowlist + no
swarm credential" is **sound in shape but not sufficient alone**. It does not
address P0-3, P0-4, P0-5 or P1-4, all reachable without touching the new door.

## 5. Workload identity

**Recommendation: an opaque bearer token, hashed at rest, exchanged at the door
for a short-lived signed claim bound to the workload's audience.**

| Option                        | Distribution     | Revocation            | Claims          | Verdict                                      |
| ----------------------------- | ---------------- | --------------------- | --------------- | -------------------------------------------- |
| File trust (socket mode only) | mount            | none                  | none            | **Rejected** — this is the current defect    |
| mTLS                          | cert issue       | CRL/expiry            | cert SAN        | Overkill for MVP; no CA in the repo          |
| Swarm credential in app       | mount/env        | rotate cluster-wide   | node-wide       | **Rejected** — violates the core requirement |
| API key (`dk_`)               | env              | instant               | user role+scope | **Rejected** — user-owned, wrong principal   |
| **Opaque + signed claim**     | socket handshake | DB status per request | per-workload    | **Chosen**                                   |

Minimum viable credential:

- **Mint** at workload create: 32 random bytes base64url, store **SHA-256 only**
  plus `id, workload_id, project_id, environment_id, service_id, kind, status,
expires_at, created_by`. Copy `AppInstanceService.create`
  (`app-instance.service.ts:84-104`) — zero new crypto surface.
- **Claims**: `v:1, kind:'workload', sub:workload_id, project, environment,
service, permissions:[...], aud:<door>, iat, exp:60s, jti`; signed
  HMAC-SHA256 under the platform secret, reusing `signActorClaim`/`verifyClaim`
  (`actor-claim.ts:277-436`) with `aud` pinned and a `jti` replay guard.
- **TTL**: the opaque token is long-lived but status-checked (instant revoke);
  the exchanged claim is 60 s.
- **Verify** at the app door only. Add `'workload'` to `PrincipalKind` and a
  `workload_token` `CredentialKind` (`actor.ts:14-33`), and carry a
  `CredentialConstraint` that reaches the permission decision through
  `effectiveCredentialPermissions` (`actor.ts:175-186`). Do **not** reuse
  `'service'` or `service_account`.
- **Rotate/revoke**: a status column checked per request; rotate = new row +
  old revoked, overlap ≤ 72 h (mirrors API-key rotation).
- **Audience**: the app door identity, so a token is useless against the admin
  door or any HTTP service.

Why this is safe: the secret never leaves the workload; the door learns identity
from the presented token, not from a file mode or a uid; one compromised
workload yields one revocable identity; no swarm or platform credential is in
the app trust zone.

## 6. Child workloads: security checklist

A child container is code execution with the platform's Docker daemon behind
it. Ship it only when all of these are true:

- [ ] **No Docker socket** in the app or child; the agent creates the container.
- [ ] **Hardened create spec** based on `agent-container.ts:388-448` (the only
      complete hardened spec in the repo): `CapDrop: ['ALL']`,
      `no-new-privileges`, read-only rootfs + tmpfs, non-root user.
- [ ] **`PidsLimit`**, memory, CPU and disk limits; a fork bomb is a limit, not
      a hope.
- [ ] **No host mounts/network/pid/ipc**; only a platform-allocated volume or
      tmpfs; children join the workload network.
- [ ] **Default-deny egress** lane; DNS pinned to the platform resolver.
- [ ] **Image policy**: registry allowlist, `repo@sha256` digest, cosign
      `enforce` (not `warn`), pull policy.
- [ ] **No host ports** by default; a port lease table if v2 needs them.
- [ ] **Ownership labels** (`deployer.workload_id`, `project_id`, `service_id`,
      `environment`, `deployer.child`) bound to the credential, not caller
      supplied; reserved labels refused.
- [ ] **Orphan GC** keyed on those labels; do not reuse the tenant-blind
      `docker-cleanup.policy.ts` selector.
- [ ] **Logs** bounded with `LogConfig` and streamed with redaction.
- [ ] **Audit** create/stop/exec with workload, image digest, command digest,
      result and request id.
- [ ] **Quotas**: max children per workload, total CPU/memory per node, a rate
      limit on create.
- [ ] **Kill switch** per node/service.

Reuse: `reserved-labels.ts`, `orphan-resource.policy.ts`, the schedule
executor's `Effect.ensuring` removal, the egress policy data plane, and
`ContainerTenancy`.

## 7. Remediation plan

### P0-1 — `node.state`

- **Smallest fix (hours):** remove `node.state`, `node.settings` and
  `roster.setting` from `SERVICE_DOOR_PROCEDURES`. Add a redacted
  `node.statePublic` returning `{ agentId, configured, nodeId, setupState,
strategy }`; migrate the two consumers (`node-record.client.ts`,
  `agent-node-records.ts`).
- **Structural fix:** split the node record into public and secret projections;
  never `parse`-and-return the full config. Add a boot assertion that every
  service-door id is declared `secretFree: true` in its contract metadata.
- **Tests:** a schema-walk test that fails if a service-door output has a field
  matching `secret|token|password|url|key`; a golden test over the whole
  allowlist for `platformSecret`, `joinToken`, `databaseUrl`,
  `peerServiceToken`, `edge.`.

### P0-2 — `relay.call`

- **Smallest fix:** remove `relay.call` from the service door. A service should
  call peers through a typed, allowlisted facade.
- **Structural fix:** if it must stay, pin a path allowlist per target contract,
  deny `roster.*`/`node.*`/`access.*`, and never forward the agent's credential
  for a caller-supplied path. Forward the caller's credential and fail closed.
- **Tests:** a service cannot reach `roster.credential`; an unknown path fails
  the contract; a normal service-to-service call still works.

### P0-3 — local database exposure

**Design:** [10 — P0-3: secret projection out of the shared local database](./10-p0-3-secret-projection.md)
(inventory, options, the agent-owned `0600` projection, phased migration and
the honest limit: a compromised tier app still reads the platform root until
per-purpose keys land).

- **Smallest fix:** do not mount `NODE_LOCAL_DB_VOLUME` into tier apps. Tier
  apps read node config through the agent or a non-secret projection.
- **Structural fix:** move secret material out of `node_config` into a sealed
  store only the agent can open; keep a public projection for apps. Running tier
  apps as non-root and making the volume read-only is defensive, not sufficient
  — read-only still exposes the secret.
- **Tests:** a tier app cannot open `/app/data/local.db`; no secret column is
  readable; `sqlite3` finds no platform secret.

### P0-4 — manifest bind source

- **Smallest fix:** validate `source` against an allowlist (platform-created
  named volumes, storage bindings, explicitly allowed host paths) and a deny
  list (`/var/run`, `/proc`, `/sys`, `/dev`, the agent/admin dirs, `..`).
- **Structural fix:** the manifest names a volume id or storage binding, not a
  host path; the runner resolves it.
- **Tests:** `source: /var/run/docker.sock` is rejected at validation and at the
  runner; a named volume still works; traversal is rejected.

### P0-5 — authorization gate

- **Smallest fix:** pass `accessAudit: 'strict'` in the app door's bootstrap (and
  in the platform tiers that rely on `accessRequired`), then run the existing
  shadow log to find the routes that would break before enforcing.
- **Structural fix:** remove the shadow default from the production bootstrap;
  make shadow an explicit dev/test mode only.
- **Tests:** a route with a denied permission returns `403` in a real app
  bootstrap; a shadow-mode test asserts the decision log still records.

### P1 items before child workloads

- P1-4 hardened create spec + `PidsLimit`.
- P1-5 default-deny egress.
- P1-6 terminal: no root shell, tenancy + audit on every terminal procedure.
- P1-7 list/logs: server-side tenant filter.
- P1-9 deploy-hook: TTL, environment scope, approval parity, audit.
- P1-10 image provenance: registry allowlist + digest + cosign enforce.
- P1-2/P1-3: keep `node.settings` and `roster.setting` off the app door.

### P2 items

- P2-5: the app door needs its own hash-chained audit writer (the BFF is the
  only allowed platform-audit writer today); do not use the event journal as
  evidence.
- P2-6: make `chown` fail closed and use a dedicated group, not `0:0`.

## 8. Minimum security bar for the TS MVP

- [ ] P0-1 and P0-2 fixed: secret-bearing procedures off the service door; a
      boot assertion; `relay.call` removed or pinned.
- [ ] P0-3 fixed: secret columns not reachable from any app-writable volume.
- [ ] P0-4 fixed: bind-source allowlist/deny list; `/var/run/docker.sock`
      refused.
- [ ] P0-5 fixed: `accessRequired` actually denies in the app door's process.
- [ ] App socket in its own volume, mode `0660`, no sibling `agent.sock`.
- [ ] Workload token scoped, per-deployment, verified per call, revoked on
      redeploy; no swarm credential in the app.
- [ ] Default read-only scopes; mutating scopes opt-in.
- [ ] Per-service rate limits and quotas.
- [ ] App-door audit trail with workload id, permission, decision, target,
      request id; hash-chained.
- [ ] No secret, token, DSN or raw env in any response, error or stream.
- [ ] No BFF route.

## 9. Evidence index

- Service door: `apps/api/tier/node-agent/src/transport/service-door.ts:14-44`.
- Node state: `.../modules/node/node-door.controller.ts:98-108`;
  `.../services/node-state.service.ts:188-204`;
  `packages/contracts/node-agent/node/state.ts:26-32,53-92`.
- Node settings: `.../modules/node/services/node-settings.service.ts:27-43`;
  `.../modules/mesh/roster-settings.ts:15`.
- Relay: `packages/contracts/node-agent/mesh/relay/call.ts:36`;
  `.../modules/mesh/services/relay.service.ts:391-405`;
  `.../modules/mesh/mesh.module.ts:290-295`;
  `.../modules/observability/observability.module.ts:68-78`;
  `.../modules/mesh/controllers/roster.controller.ts:405-415`.
- Directory: `packages/contracts/node-agent/mesh/directory/**`;
  `.../modules/mesh/services/directory.service.ts:86-110`.
- Local DB: `packages/nest/schema/src/local/node-config.ts:87,113,132,141,149,179-191`;
  `services-tier-provisioner.service.ts:382,682-686`.
- Manifest: `packages/contracts/project/modules/manifest/schemas.ts:237-244`;
  `docker-runtime-runner.service.ts:1028-1031`;
  `swarm-runtime-runner.service.ts:989-995`.
- Access gate: `packages/nest/effect/src/access/decision.ts:44,119-131`;
  `shared/src/core/authz/access-policy.ts:246-253`;
  `shared/src/server/access-audit.ts:148-156`.
- Runtime hardening: `docker-runtime-runner.service.ts:963-1034,1120-1200`;
  `swarm-runtime-runner.service.ts:962-1113`;
  `packages/node/agent-container/src/agent-container.ts:130,388-448`.
- Egress: `packages/docker/src/engine/networking/egress-rules.ts:517-523`;
  `docker-runtime-runner.service.ts:884,941-942,1300-1306`.
- Terminal/tenancy: `docker-terminal-session-manager.ts:94-95,118-120`;
  `docker.controller.ts:38-67,140-208,352-397`; `container-tenancy.ts:89-230`.
- Deploy hook: `service.repository.ts:1679-1703`; `deploy-hook.service.ts:167-224`.
- Supply chain: `packages/docker/src/engine/images/supply-chain.ts:20-26`.
- Audit/event journal: `platform-audit.service.ts:877`;
  `packages/events/src/journal/event-journal.ts:27-51,159-170,272-305`.
- Socket lifecycle: `.../transport/mesh-transport.service.ts:208-252`;
  `.../config/node-agent.env.ts:467-477`.
