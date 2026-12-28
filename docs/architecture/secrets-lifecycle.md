# Secrets lifecycle — generated on first boot, shared by the nodes, managed from the web app

Status: **requirement accepted 2026-11-05, design proposed, not built.** Decisions are recorded in
[`docs/qa/secrets/lifecycle-2026-11-05.md`](../qa/secrets/lifecycle-2026-11-05.md); the work items are `SEC-100..SEC-105` in
[`roadmap/auth-security.md`](../audit-2026-10-25/roadmap/auth-security.md).

## 1. The rule this comes from

The application must be **self-deployable without configuration**. Environment variables are for development only and must
never tell the application how to behave: everything that decides behavior lives in configuration inside the application's
runtime (the node's local store, the cluster's shared config), edited from the app. This restates
`docs/db-first-configuration-shift.mdx` ("boot with minimal env, complete configuration in-app") and goes further: even the
secrets are not provided, they are made.

## 2. The secrets the platform has today

| Secret | Where it comes from now | What uses it | Target |
|---|---|---|---|
| **Platform secret** | `node_config` for system-actor claims , Better Auth sessions, column encryption and the ingress token (generated on first use); **environment variable** (`AUTH_SECRET`, optional) only for the legacy column reader and a one-time import | Better Auth session signing, the column-encryption root key (`schema-codecs`), the ingress token derivation, system-actor claims | generated on first boot, stored in `node_config`, shared with joiners (`SEC-100`) |
| **Root secret** (`DEPLOYER_ROOT_SECRET`) | **environment variable**, falls back to the platform secret | derived keys for encrypted columns | derived from the platform secret generated above; no separate variable |

`PlatformSecret` is an Effect service (`apps/api/shared/src/core/modules/auth/orpc/secrets.ts`), so the source is
one swap point. `PlatformSecret` still reads the
environment behind a `shortcut:` comment, and that is the first thing to remove.

## 3. Target model

1. **Created on first boot.** The first node of a cluster generates the platform secret with the same code that generates the
   platform secret (`local-initialization.service`) and persists it in its local `node_config`. Nothing is asked of the operator.
2. **Inferred to and from the other nodes.** A joining node receives the platform secret with the join grant, exactly like the mesh
   secret (the remote-join spec already pins "stores exactly what the fleet granted"); a node that learns of a newer version
   from a peer adopts it. No node is the source of truth: the secret replicates peer to peer through the signed roster, in line
   with the mesh-first principle.
3. **Versioned.** A secret has an id, a purpose, a version and the time it was rotated. A rotation is a new version that overlaps
   the old one for a grace window (the mesh lifecycle already rotates its credential with a grace window; this generalises it),
   so no node is cut off while the new version spreads.
4. **Observable.** Every node reports, per secret, the version it holds and when it adopted it, and which of its services use it.
5. **Managed from the web app.** A superAdmin sees the inventory, rotates a secret, and reveals one (risk tier `reveal`, with
   step-up, as `platform.secret:reveal` already is in the catalog).

### 3.1 What the web app shows

| | node A | node B | node C |
|---|---|---|---|
| platform secret, v7 | v7, adopted 10:02 | v7, adopted 10:02 | **v6, not yet updated** |
| platform secret, v3 | v3 | v3 | v3 |

Per secret: its purpose, the services that use it on each node, last rotation, who rotated it, and the nodes still on an older
version (with how long, and whether they are reachable). A rotation can be paused while any node is unreachable, or forced.

### 3.2 Where the code lives

| Piece | Location |
|---|---|
| secret metadata and per-node adoption (id, purpose, version, adoptedAt, consumers); values stay local and encrypted | `node_config` / a new local `node_secrets` table, owned by the node agent |
| first-boot generation | `local-initialization.service`  |
| hand-over to a joiner and adoption from a peer | the join grant contract and the roster gossip in the node agent |
| per-node status aggregation | fleet service, by asking each node's agent over the mesh |
| the screen | BFF screen (`secrets`), `apps/dashboard` Settings → Secrets, behind `platform.secret:read` and `:rotate` |
| the consumers | Better Auth, the column codecs, ingress token, system-actor claims read `PlatformSecret`, never `process.env` |

## 4. Open decisions

1. **Encryption at rest of the secrets in the node's local store.** The key that protects them has to come from somewhere that is
   not an environment variable: a key file the agent creates with restrictive permissions on its data volume at first boot is the
   proposal.
2. **Rotation of the platform secret** invalidates sessions and re-encrypts columns if the column root is derived from it: it needs
   a versioned key with decrypt-with-any-version, which is a larger change than the mesh secret's.
3. **Behavior switches that are env variables today** (`AUTHZ_MODE`, and any other `process.env` read that changes behavior) move to
   runtime config with the same treatment (`SEC-104`).

## 5. What already follows the rule (2026-11-05)

- The system-actor middleware (`requireSystemActor`) verifies against `PlatformSecret`, backed by the node's own `node_config`, not
  an environment variable.
- The boot audit's mode is a bootstrap option each app sets in code (`accessAudit`), not an environment variable.

## 6. Rotation of the platform secret (SEC-101), decided 2026-11-06

The platform secret becomes a **ring of generations**: one current value and the previous ones that are still accepted.
- **Generation = version.** The first secret is generation 1. A rotation generates a new value, makes it generation N+1 and moves
  the old one into `previous`. The generation number is what the key ring already calls a generation (`column:1`, `column:2`) and
  what Better Auth calls a secret `version`, so each consumer maps onto a mechanism it already has.
- **Sign with the current, verify with every accepted one.** System-actor claims, the ingress token, sealed columns and Better Auth
  sessions all open under any accepted generation and are written under the current one. Nothing is cut off while the new value
  spreads.
- **A previous generation is retired by an explicit act, not by a clock.** Sealed columns stay readable under it until the reseal
  has rewritten every row; the operator retires it from the Secrets screen once the inventory shows every node on the new
  generation and the reseal reports zero rows under the old one. (A time-based grace would silently make old rows unreadable.)
- **Nodes adopt from peers, nobody is the source of truth.** An agent that sees a peer with a higher generation pulls that peer's
  ring over the authenticated mesh and adopts it; a joiner receives the ring with the join. Adoption is visible per node (the
  inventory compares generations, not only fingerprints).
- **A consumer that cannot hot-swap says so.** Better Auth is built once at boot, so it picks a new generation up at the next
  restart; the inventory shows the node's stored generation, and the Better Auth restart is the one step an operator still does.
- **Who rotates:** `platform.secret:rotate` (new action, `platform-danger`, superAdmin). Retiring is `platform.secret:retire` under
  the same bundle. Both also need a passkey step-up: identity holds the proofs, so the fleet asks it as the system with a signed
  claim that names the caller's session, and fails closed if identity does not answer.

Delivery is in four steps, each shippable: the model, the consumers, the distribution between nodes, the operations and their screen.

## Removed: the mesh shared secret (2026-11-07)

The mesh shared secret (`node_config.mesh_shared_secret`), `requireMesh()`, the `v1.`/`v2.` mesh tokens (`@deployer/auth/mesh`) and
the "regenerate mesh secret" action are gone. Nothing signed or presented them: peer authentication between nodes is the swarm
credential (which already rotates with a grace window) and service-to-service calls carry a system-actor claim signed with the
platform secret. Cross-service approval checks moved to that claim (`ApprovalGuard`, bound to the requester), which is what made
`requireMesh` unused. The local migration `0015` drops both columns, so an upgraded node loses the stored value on purpose; the agent
record is a tolerant parse, so an old record that still carries the key decodes and is rewritten without it.

Left for a separate step: `peerServiceToken` (stored and forwarded by the legacy join flow, verified by nothing now), and the
mixed-version window in which an old agent still answers the secret inventory with a `mesh` entry (its answer no longer parses, so the
fleet cannot show that node's secrets until its agent upgrades).

## 7. Delivering a bootstrap secret as a file (SEC-020)

A variable that is still needed before the platform secret exists (a managed database password, a provider credential) can be
delivered as a **Docker secret**: set `<KEY>_FILE` to the mounted path and the app reads the file instead of the variable. Each
app's `ConfigModule` validator resolves it (`withSecretFiles` in `@deployer/environment`) before the schema runs, so the value
never appears in `docker service inspect`, `/proc/<pid>/environ` or a process command line. A declared but unreadable file is a
boot failure, not an empty password. One trailing newline from `echo`/`printf` is stripped.

There is **no default credential in code**: `MANAGED_GLOBAL_DB_PASSWORD` and `MANAGED_DATABASE_PASSWORD` have no fallback (the
URL and provisioning builders refuse and name the variable), and managed web refuses to start without the node's platform
secret instead of signing sessions with a literal. Dev compose still injects a literal dev password; it must not be copied to a
production stack.

## 8. Signing with the ring (SEC-019)

The ring derives an HMAC-SHA256 key per `kid` next to the AES key, from the same root and purpose (`Signer` in
`@deployer/effect-infra`). A signed token is `<kid>.<base64url payload>.<base64url mac>`: the verifier picks the key by id, so a
retired generation fails as `UnknownKeyId` instead of a generic mismatch, and the MAC covers the id so swapping it cannot
validate. Verification is `crypto.subtle.verify`, the only comparison point. Rotation and retirement are the platform secret's
(`§6`): sign with `current`, verify every `accepted`.

## 8. Node-scoped sealed secrets (NET-077 / IDEA-027), implemented 2026-11-17

Some values must be readable on SOME nodes and nowhere else — the Cloudflare tunnel token is the reference case: it used
to sit in `roster.json` in plaintext on every member (`NET-007`).

**Why ECIES and not `SecretBox`.** `SecretBox` is *at-rest* encryption: one symmetric key derived from the platform
root, so every holder of that root opens every value. That is the wrong shape for a recipient boundary — the roster
setting is gossiped to every member, and the question is not "is this stored encrypted?" but "may THIS node read it?".
A sealed box answers the second question: the body is encrypted under a random data key, and that key is wrapped once
per entitled node with ECIES (ephemeral X25519 → HKDF-SHA256 → AES-256-GCM). A node without a wrap cannot derive the
data key at all, even with the roster, the platform secret and the database.

**One crypto path, not two.** The X25519 imports, key agreement and HKDF→AES derivation live in
`packages/effect/infra/src/crypto/x25519.ts` — the same HKDF-SHA256/AES-256-GCM primitives `key-ring.ts` uses, with
the caller supplying the purpose-bound salt/info. The envelope itself is
`apps/api/shared/src/core/modules/secrets/sealed-box.ts` (pure, no services).

**Where the keys live.**

| Key | Lives in | Published how |
|---|---|---|
| Recipient public key (X25519) | the node's WireGuard key pair, already in the agent's store (`wireguard.public-key`) | the roster: `agentInfo.overlay.wireguardKey` |
| Recipient private key | the node's own store (`wireguard.private-key`, file `0600`) | never |
| Data key | nowhere: generated per seal, wrapped, dropped | inside each wrap |

**Lifecycle.**
- **Publish:** the API seals for the allowed node ids; the box `{ciphertext, wraps}` is written as the roster setting
  `sealed-secret.<id>` and gossiped like any setting. The plaintext never enters the roster, any platform database or the log.
- **Read:** `node.sealedSecret` on the agent's ADMIN door (`0600` unix socket) opens the wrap for its own node and
  returns the value; a node with no wrap answers `entitled: false` with `value: null`.
- **Revoke:** `node.revokeSealedSecret` has an entitled holder re-seal under a NEW data key for the remaining nodes
  (the revoked id is excluded and blocked nodes are excluded). Dropping a wrap alone is not enough — whoever kept the
  old box could still open it. The replacement is published as the same setting; gossip carries it to the swarm.
  Rotation of a provider token itself is `NET-007`'s "rotate on revoke".
- **Blast radius:** a revoked node can still read the values it already saw; only re-sealing new values helps. The
  workflow is revoke → re-seal (this) → rotate the provider credential (`NET-007`).

**Proof.** `sealed-box.spec.ts` (allowed node opens, stranger/revoked fails, tamper fails, rewrap under a new key) and
`src/boot/sealed-secrets.spec.ts` (three real agents: two entitled, one not; revoke on a holder; the revoked node cannot
open the replacement). The agent-store schema needed no migration: the box is an ordinary replicated setting.

