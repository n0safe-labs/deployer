# The node agent service

Status: **built and live, not yet production-ready** (updated 2026-10-31; readiness verdict and open blockers in
[`node-agent-production-readiness.md`](node-agent-production-readiness.md)). The new service is the node's only mesh agent: `apps/mesh-agent`,
`packages/infrastructure/mesh-network` and the shared `mesh-agent` module are deleted. The design was written 2026-10-29;
the service, its client, the relay with grants, roster/join and gossip, the overlay, the runtime node router and fleet's
dashboard view are in code and tested (`apps/api/tier/node-agent`, `packages/mesh/{client,server,service}`,
`packages/node/agent-container`, `packages/contracts/{node-agent,runtime}`, fleet's `mesh-view`). The decisions it rests
on are in `docs/qa/node-agent/`.

**The transport is a module, and a procedure is data on the class.** `@deployer/nest-mesh` reads classes that extend
`MeshController`: each entry of their `static procedures` map (`{ door, group, contract }`) names a method, and
`MeshRouterResolver` builds `{ peer, node, admin }` from them, validating that every contract procedure is reachable (`peer` = every group except
`node`, `node` = the service door's allowlist, `admin` = the full local router). A `group: "node"` entry is the node
door. The four procedure classes (`AccessController`, `DirectoryController`, `RelayController`,
`RosterController`) and `NodeDoorController` are **controllers without routes** — `@Controller()`, a `static procedures`
map and no `@Implement`, so the requirement gate audits them and the agent's HTTP surface stays health only. The transport
itself (`MeshTransportService`) is a module provider: Nest's bootstrap binds the peer websocket and the unix socket and
starts the gossip/doors/wireguard/eviction loops, and `app.close()` stops everything. The intervals are environment
settings (`MESH_GOSSIP_INTERVAL_MS`, `MESH_DOORS_INTERVAL_MS`, `MESH_WIREGUARD_INTERVAL_MS`, `MESH_EVICTION_INTERVAL_MS`;
defaults 5 s / 5 s / 5 s / 30 s), so a test boots a fast node without passing options to a function. The model is in
[`node-agent-transport-module.md`](node-agent-transport-module.md).

**Slices landed (2026-10-30): migration step 1.** The WireGuard driver and its wire formats moved into the service
(`src/network/`, `node-agent/WireguardDriver` over the `HostCommands` and `WireguardPaths` ports): create/replace the
address, `wg syncconf` (0600 file), parse `wg show dump`, kernel + observe-only. Then the **doors**
(`src/network/doors/`): the plan/config/container-spec are pure, `node-agent/DockerEngine` is a port over the engine's
unix socket, and `node-agent/DoorConverger` keeps the old rules (hash-based recreate, port-holder wait, foreign
container reported not removed, network-missing `absent`, disabled lane removed). 18 new tests, no process spawned.

The agent now reads `node.doors` from its local store (`AgentStore.setting`, a new schema step) and converges on a 5 s
tick started with the transport: `DoorsTick.convergeOnce` validates the setting, warns on a malformed one and leaves the
node untouched, and calls `DoorConverger` with the door addresses. Those are read per pass: the private door binds the
overlay address this node published (`overlay.self`), the LAN door the first non-Docker IPv4 interface
(`network/host-addresses.ts`, the old agent's ignore list). Before the overlay identity exists the private address is
null and only the lanes that do not need it converge.

**The overlay.** The agent generates a WireGuard key pair on its first pass (`wg genkey`/`wg pubkey` through
`HostCommands`), keeps both halves in its store (`secrets` table, schema step 5) and derives its overlay address from
its node id and a salt (`network/overlay.ts`): `10.88.0.0/16`, host `1..65534`, FNV-1a of `nodeId#salt`. Two nodes can
land on the same address; the rule is total and needs no coordinator — a node keeps its address only if no known peer
with a LOWER node id holds it, otherwise it moves to the next salt and persists it. Each node advertises
`{wireguardKey, meshAddress, endpoint, listenPort}` in the roster (`AgentInfo.overlay`), so the rest of the swarm can
plan against it. `WireguardTick.convergeOnce` then persists its own identity, `ensureInterface(address, /16)` and
`wg syncconf`s a config of every peer (allowed IP `/32`, keepalive 25 s), and reports `interfaceUp`/handshakes through
`node.status`. The pass is **opt-in** (`MESH_AGENT_DATAPLANE`, set by the container spec because it writes the host
kernel); the port is `MESH_WIREGUARD_PORT` (51820). Production **requires** `MESH_AGENT_DATAPLANE=wireguard` and fails
boot on `observe` (or on unset): an agent that answers but carries no overlay is a silent no-mesh node. Outside
production the default is `observe`, and the boot log says so loudly — a developer who wants the overlay sets
`MESH_AGENT_DATAPLANE=wireguard` (NET-044).

**The service door answers what the old control API did.** `node.status` (interface state, mesh address, peers and their
last handshake), `node.settings` (the replicated settings, read-only) and `node.state` are served on the `0660` service
socket; `roster.setting` remains the write path. `node.configure` is not on that socket — it is admin-only
(`0600`). The API's `NodeDoorClient` reads through `NODE_AGENT_SOCKET`, the same socket the services' relay link uses.

**Join tokens are revocable.** A token now carries a `jti` (two tokens issued in the same millisecond differ), and
`roster.revoke` stores the token in the agent's local store; `roster.check` and `roster.join` refuse it from then on,
before its expiry. The check fails closed if the revocation list cannot be read. Tokens issued before the `jti` existed
decode as malformed; their TTL is at most 24 h, so the window is short.

**Settings are replicated.** The roster view now carries `settings` (key, value, `updatedAt`) and `absorb` merges them
newest-wins per key; `roster.setting` writes one into the agent's store, so one push spreads to the swarm through the
gossip already running. A local store failure during gossip is logged and skipped — the loop must never stop for it.

**The socket is the deployment's mount point.** The agent binds `NODE_AGENT_SOCKET` when set, otherwise the fixed name
inside `NODE_AGENT_DATA_DIR`; the services' relay link and the API's node door dial the same socket, so there is one agent to
talk to and no second path to keep in step.

**The doors producer writes through the node door.** The traefik supervisor publishes `node.doors` with
`ClusterSettings.write` (`roster.setting`); gossip carries it to the other agents, and the local one converges its doors
from its store. A failed publish is logged and never fails the supervisor.

The new agent has an **image and a compose producer**. The dev stack builds it from
`infra/docker/builder/app/Dockerfile.app.dev` (`APP=@deployer/svc-node-agent`, `APP_DEPS_MODE=baked`), so it shares
the workspace install and bake with every other dev app; the prod host-container image uses
`infra/docker/builder/node-agent/Dockerfile.svc-node-agent` (pruned workspace). Both are source-run with
`wireguard-tools` + `iproute2`, built by `build-svc-node-agent` and tagged `NODE_AGENT_IMAGE`; the agent boots
(routes mapped, local socket created).

**One agent, one image, one socket.** Setup's launcher and the API's boot ensure the agent's container
(`ensureNodeAgentContainer` in `@deployer/node-agent-container`), and both read the node's state from `node.status`
(`interfaceUp`, `meshAddress`) through the shared `NodeDoorClient` (`NODE_AGENT_SOCKET`, the same socket the services'
relay link uses). The old agent, its image and its package are deleted; there is no second implementation to switch to.

**The agent is a swarm service by default; a compose (managed) stack opts out.** `NODE_AGENT_SWARM_MODE` defaults to `true`
and a compose stack sets `NODE_AGENT_SWARM_MODE=false` explicitly (every compose file in `infra/docker/compose` does), which makes
its launcher create the agent as a plain host container instead. With it on, it registers
`node-agent-swarm` (package `@deployer/platform-supervisors`, one GLOBAL task per node, scope `node-local`):
the same image, host network, `NET_ADMIN`, the same data/run volumes and `docker.sock`, and the env from
`nodeAgentContainerEnv` — so the two shapes cannot drift into two different agents. Taking over is ordered:
the supervisor converges the service FIRST, stops a platform-managed `deployer-node-agent` container it is
replacing (the stop releases the agent's port, and a stopped container is still recoverable), waits until
this node's task runs, and only then REMOVES the container — a node whose predecessor was deleted before its
replacement existed had no agent at all. If the task does not come up within the budget the container is
restarted, so the node keeps an agent and the next pass retries. The reverse is not automatic: **turn the flag
off only after `docker service rm deployer-node-agent-swarm`**, or the launcher will start a container beside the
running task.

The host container remains the DEFAULT, and the two are mutually exclusive — one owner of the run volume's
socket and of the `deployer-mesh` interface. The reason is ordering: the agent must exist before Swarm, which
advertises and listens on the address the agent creates. With the flag on, setup's launcher and
`NodeAgentBootstrapService` create nothing (each logs once and only reads the node door), so on a fresh node
the swarm is founded without the mesh address — set the flag on a node whose mesh already exists.

`MESH_ADVERTISE_URL` is resolved by the container spec (`ws://<host's LAN IP or hostname>:3106/mesh/ws`), never inside the
container: a host-network container still has its own UTS namespace, so `hostname()` in there is the container id.
The SWARM service is the exception: one GLOBAL spec hands the same env to every node's task, so the variable is
OMITTED there and each task resolves its own LAN address at start (`resolveAdvertisedAddress`). Baking the
reconciler's host would make every peer dial the wrong machine. The swarm task is health-checked on
`http://127.0.0.1:3106/health` (task liveness, not mesh health) and updates `start-first` with
`failureAction: rollback`, so a bad image leaves the previous task in place instead of an agent-less node.

**Enrollment is token-only on the default path.** The joiner (`remote-initialization`) calls `roster.join` with the token it
was given, through the new door; the fleet's enrollment asks its own agent's `roster.check` whether a presented token is
valid. The token carries no secret (F-10): it is signed with the swarm's credential, short-lived, bound to the node when
the issuer knows it, and single-use. The joiner exchanges it for the credential over one plain-HTTP route on the issuing
agent (`POST /mesh/join`, authenticated by the token itself), because a node with no credential cannot open the peer
websocket. `MeshAdmissionService` delegates `redeem` and `adopt` onto the token flow, and `createJoinRequest` mints no signed
entry once a token covers the join. `admit` cannot hand back the token it issues: the joiner receives
`meshAdmission: { roster }` and nothing else, so a `{ token }` variant of that field is the contract change that removes
`/v1/join-request` / `/v1/admissions` for good.

**The endpoint is discovered, not assumed.** The WireGuard endpoint comes from, in order: the advertised websocket host
(`MESH_ADVERTISE_URL`, a deployment choice), the first address in `MESH_DECLARED_ADDRESSES`, the first non-Docker LAN
address, then a STUN reflexive address (`MESH_STUN_SERVERS`, unset by default so a LAN-only node never waits). It is
recomputed per pass with a 2 s STUN timeout and the last answer cached, so one failed lookup does not drop the endpoint.

`MESH_DECLARED_ADDRESSES` is written by the API from the operator's `node_network_config.publicAddress` (an `ip` row;
a hostname is not a WireGuard endpoint) and reaches the agent through its container env. The pass compares the env, so
writing or clearing the address replaces the agent. A declared address is checked before it is advertised: one that is
neither on an interface nor the address STUN reports for this node is refused, the node falls back to its LAN/reflexive
candidate, and `node.status` reports `declaredAddresses` with `declaredAddressInUse: false` so the mismatch is visible
(NET-057).

**The old agent is gone.** `apps/mesh-agent` and `packages/infrastructure/mesh-network` are deleted, and so is the
shared `mesh-agent` module (`MeshAgentClient`, `MeshAdmissionService`, `MeshEnrollmentService`, `ClusterSettingsService`,
the bootstrap). What replaced each of its last duties:

| Old duty                             | Now                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `/v1/status`, `/v1/settings`         | `node.status` / `node.settings` on the node door, read through `NodeDoorClient`                   |
| `/v1/settings` writes                | `roster.setting` on the node door                                                                 |
| `/v1/join-request`, `/v1/admissions` | join tokens: `roster.token` on a member, `roster.join` on the joiner, `roster.check` on the fleet |
| member labels                        | `node.labels` (`deployer.node-id` written by the API at boot)                                     |
| member revocation                    | `roster.block` / `roster.unblock` (a blocklist the gossip never re-learns)                        |
| container creation                   | `packages/node/agent-container` (`NODE_AGENT_IMAGE`, the default)                                 |
| cluster settings service             | `ClusterSettings` in `apps/api/shared/.../mesh-node/`, over the node door                         |

The one thing the old agent still taught us: its wire formats (STUN, WireGuard) were copied into the service before the
deletion, and the overlay's address scheme is its own (deterministic, no signed roster).

Still missing: the **onboarding agent** (a node that has never been in a swarm is already useful, but the wizard flow
around it is not finished) and byte accounting from the transport.

## Why

The mesh is hosted by services that should not host it: the BFF mounts the mesh agent module, runtime hosts the
docker mesh services and the handler registrar, fleet hosts a mesh namespace, and `apps/api/shared` carries about
15,000 lines of topic, topology and discovery code every service imports. The operator's rule: the mesh lives in one
dedicated service, `node-agent`, running on every node; everyone else is a client.

## Two primitives

|              | **Node mesh**                                                                                      | **Global mesh**                                                                                                                                                                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Addressed by | a node id (or "all nodes")                                                                         | a service name, optionally a resource key                                                                                                                                                                                                             |
| Path         | caller -> its local node-agent -> (bridges) -> the target node's agent -> the service on that node | caller -> its local node-agent (which resolves the replica through the service directory) -> the target replica, brokered by the agent's pooled links; a **direct lease** replaces the brokered hop only for load, streams and direct resource access |
| Answered by  | the services on that node                                                                          | any replica, or the one replica that holds the resource                                                                                                                                                                                               |
| Typical use  | per-node docker ops (containers, logs, files, terminals), node usage, inventory, ingress doors     | streaming and requests not tied to a node (deployment streams, resource discovery), and work that needs the replica holding some in-memory state                                                                                                      |

Both are **oRPC**, and every client is built with `createEffectClient` (from `@orpc/effect`) over the link, so a call
is an Effect and can use Effect features (retry, timeout, tracing, interruption, typed errors). A service declares an
ordinary contract and implements it; a caller builds the client over a mesh link:

```ts
const nodes = createEffectClient(
    createORPCClient(nodeMeshLink({ node: 'node-b' }))
)
const runtime = createEffectClient(
    createORPCClient(serviceMeshLink({ service: 'runtime' }))
)
const owner = createEffectClient(
    createORPCClient(serviceMeshLink({ service: 'runtime', key: deploymentId }))
)
```

Callers never see topics, correlation ids, replicas or connections.

### Cross-node container logs

`logs.stream` is the node-mesh procedure for a container's output. Its input names a Swarm/compose **service** or an
exact **container**, a bounded `tail` (0–5000), and optional `follow`/`since`; its output is an oRPC event iterator of
`line` events (`container`, `stdout|stderr`, text) followed by `ended`. It is served on the peer door and allowlisted on
the service door, so a service only ever dials its own agent: it passes the target's **agent** id in `node`, and that
agent forwards the same call over its pooled link (with the swarm credential) to the target agent, which reads its own
Docker engine. The target never leaves its node, and the caller never mounts another node's engine.

A Swarm task names its node by the **engine** id, while a mesh member is named by the id its agent generated. The agent
therefore publishes its engine id as the `deployer.swarm-node-id` roster label (`SWARM_NODE_ID_LABEL`), refreshed as it
joins or leaves a Swarm. The orchestrator's `platformLogs` reads `roster.view` once, maps each task's `NodeID` to the
agent that published it, and opens one stream per task container. With more than one node in play each line carries the
node's hostname. A node with no agent, or one that does not answer the bounded open window, is named in the single final
`ended` reason while the other nodes keep streaming; without a swarm, a task, or an answering agent, the orchestrator
keeps its original local-engine path.

### The agent brokers every request

Every request starts at the local node-agent, at least for discovery. A service process holds **one persistent RPC
link to its local agent** and nothing else; the agent owns the links used for inter-service access (pooled, see
below). A service never opens a connection to another service on its own initiative. By default the agent brokers the
call end to end: it resolves the target in the service directory, uses its pooled link to the target replica (or to
the target node's agent, which uses its own pooled link to the replica), and relays the answer.

The one exception is the **direct lease**. When brokering would put too much on the agent (large payloads, long
streams, a hot resource), or the caller asks for it (`{ mode: "direct" }`, typical for a resource it will keep
using), the agent does not relay. It answers with a dedicated error code, `MESH_DIRECT`, carrying
`{ replica, address, token, ttl }`: a short-lived, agent-signed grant for a direct link to that exact replica. Like
`MESH_REDIRECT`, it is caught by the caller's oRPC interceptor (the only interceptor a caller needs), which opens (or reuses) a pooled RPC link to the
replica and replays the call there. The replica checks the token, the lease expires or is revoked when the replica
dies, and a refused or expired lease falls back to the brokered path. A lease is still an oRPC RPC link, never
OpenAPI, and still built with `createEffectClient`.

**Pools live inside the RPC link.** The link implementation owns a bounded pool of websocket connections per target
(the local agent, or a leased replica): multiplexed calls and streams over a few connections, a size cap, idle
close, reconnect with backoff, and health eviction. Callers and handlers never see the pool; there is no connection
per service pair.

### Global mesh: directory, redirects and replica peers

The global mesh is a small framework (an Effect library, `@deployer/service-mesh`) with three parts.

1. **Service directory.** Each replica registers itself (service, replica id, address on the overlay network, load)
   and the resource keys it currently holds in memory (a deployment, a terminal session, a stream). The directory is
   replicated through the node-agents' roster gossip, so every node can answer
   `resolve(service, { key? })` locally (the agent answers every discovery, whether it then brokers or leases). The
   order is: the replica holding `key`; else **a replica on the agent's own node** (locality: a service replicated on
   this node is served from this node and never crosses to another one); else a replica chosen by affinity hash;
   else the least loaded.
2. **Redirects, answered by the node-agent.** A caller may address only the service. When the replica that receives
   a call does not hold the resource, it fails with a dedicated oRPC error code, `MESH_REDIRECT`, whose data is
   `{ replica, reason }` (a handler throws it through a helper such as `redirectTo(replica)`). The call reached the
   replica through an agent, so the **agent** is the one that receives this error: it resolves the named replica,
   replays the call there over its pooled links (through the target node's agent when it is on another node), up to a
   hop limit with a loop guard, and returns the final result to the caller. The caller never sees the redirect, and
   the agent remembers `key -> replica` for a short TTL so the next call goes straight there. The error code is
   declared once in a shared error map that every contract spreads in, so it is typed and testable. A replica reached
   over a direct lease may also answer `MESH_REDIRECT`; the caller's link does not chase replicas itself, it hands the
   error to its local agent, which resolves again. The only code the caller's interceptor acts on is `MESH_DIRECT`.
3. **Replica peers.** A service can ask its own other replicas: `peers.ask(procedure, input, { first | all })` to find
   which one holds a resource (the replicas reach each other through their local agent too; then redirect the caller to it), or `peers.forward(replica, procedure, input)` to
   fetch it on the caller's behalf when a redirect is not wanted (for example the caller cannot reach that replica).
   Redirect or forward is the handler's choice.

Brokered calls and leased direct links are normal oRPC over RPC links; the directory only decides _where_, and the
agent decides _how_ (broker or lease). Links are created on first use and closed when idle.

## Contract routers and visibility

A service that takes part in the mesh keeps three kinds of contract in three separate routers, never mixed:

| Router     | Called by                                            | Contains                                                                            |
| ---------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `external` | other services and the BFF (through the global mesh) | the service's ordinary mesh-facing procedures                                       |
| `peer`     | the service's own other replicas                     | resource lookup, state handover, forwarded requests (`peers.ask` / `peers.forward`) |
| `node`     | the local node-agent, over the node mesh             | per-node operations (containers, logs, files, usage, inventory)                     |

Mesh contracts are **not public**: they are not part of the public API contract and are never exposed to the web
client or the generated docs. They live in a dedicated `mesh/` folder of the owning contract package, for example
`packages/contracts/runtime/mesh/{external,peer,node}/`, assembled into `meshContract = { external, peer, node }` and
exported only from a `./mesh` entry that server-side code imports. The public contract index never re-exports it.
Each router is served on its own link, so a replica can refuse `peer` calls from anything but its own service, and
`node` calls from anything but the local agent. The `MESH_REDIRECT` error map is shared by `external` and `peer`.

## Load and failure

The agent is a per-node relay, not one gate: each agent carries only its own node's services, and locality keeps most
calls on one node. It still must not become the data path for everything.

- **Relay frames, do not re-parse them.** The agent routes on the procedure and headers only and forwards the payload
  untouched, with backpressure and per-caller fair queuing, so a slow stream cannot stall the others.
- **Proactive leases.** Contract procedures marked `heavy` (streams, uploads, big reads) get a direct lease by default.
- **Reactive leases.** The agent also grants a lease when a caller/target pair crosses a call-rate threshold, or when
  its own event-loop lag, bytes per second or open streams pass a limit. The agent then stays the control plane
  (discovery, locality, redirects, admission) and carries only low-volume traffic.
- **Agent restarts.** Callers keep their last directory snapshot and their active leases, retry idempotent calls on
  reconnect and fall back to the brokered path, so a restart drops in-flight calls on that node and nothing else.
- **Measure first.** The thresholds are defaults to be set by an early load test of the relay, not by estimates.

## Service anatomy

`apps/api/tier/node-agent` is a standard API service, the same shape as `health`: `main.ts` boots through
`bootstrapApiServer` on the port the shared catalog gives it (`apiServicePort("node-agent")`, 3106), `app.module.ts` is
imports only, and the `mesh` domain module owns the controller and the providers. Every service is a constant
registered under its Effect tag (`{ provide: MeshDirectory, useValue: MeshDirectory.live }`), dependencies are yielded
from the Effect context, and the controller only maps results to the contract.

```
modules/mesh/
  controllers/   mesh-directory.controller.ts      thin, .effect() handlers
  services/      directory, broker, key-hints, node-identity, mesh-clock
  repositories/  directory.repository.ts           the in-memory directory
  rules/         resolve-replica, lease-policy, lease-token   pure functions
  (the pooled RPC link and its connection pool live in packages/mesh/client: @deployer/mesh-client)
  testing/       mesh.fixtures.ts
```

Two deliberate differences from the other services, both because an agent runs on every node, before the swarm and
its database exist:

- **No database and no Better Auth.** The service imports neither `DatabaseModule` nor `AuthModule`, and declares no
  preflight dependency.
- **Mesh credential instead of a session.** `createMeshOrpcModule()` is `createOrpcModule()` with the same transport
  policy (interceptors, compression, coercion, the Effect context), but a request is authenticated by the
  `x-mesh-credential` header, verified against `NODE_AGENT_SECRET` in constant time, before any handler runs.
  `context.auth` is permanently anonymous, and the caller acts as the `mesh-peer` system actor.

Its boot spec runs beside the unit specs instead of in `src/e2e`: the e2e project provisions a Postgres container.

## The relay, as built

Every call between services is one oRPC procedure on the local agent, `relay.call` (contract in
`@deployer/node-agent-contracts`, `mesh/relay/`). The caller names a target, `{ service, key?, node?, direct?, heavy? }`,
plus the procedure `path` and `input`; `relayLink` in `@deployer/mesh-client` turns every procedure of a client into
such a call, and `grantFollowingLink` replays it on a replica when the agent answers `MESH_DIRECT`.

The answer is an oRPC event iterator: one `value` event for a unary result, or a `stream` event then one `item` per
element. It is a plain iterator and not the builder's `observable`, deliberately: an iterator is pulled, so a slow
caller slows the stream at its source instead of an unbounded buffer growing on the agent, and the builder's
observable output is wrapped in a detailed `{ status, body }` structure that the RPC protocol cannot validate.

`MeshRelay` (in the service) decides, in order: forward to another node's agent when the call is pinned to a node that
is not this one; grant a direct link when `leaseReason` says so; otherwise broker through `MeshBroker`, which resolves
the replica (key, locality, load), calls it over the pooled link, answers `MESH_REDIRECT` itself and returns the final
result. The target's own errors reach the caller with their code and data.

Built and tested over real oRPC RPC peers (in-memory ports): unary, streams, redirects, errors, node pinning and grants.

## Mesh DNS, as built

The private lane has names now. Every agent can serve a small authoritative resolver for the overlay: `MeshDns`
(`modules/mesh/services/mesh-dns.service.ts`) builds one plan and `dns.records` (a replicated, signed setting) supplies
the names the API knows.

- **Members.** `<label>.mesh` resolves to the member's overlay address from the roster; the label is
  `deployer.node-id` when published, else the agent id, and the node id is an alias. Two members that derive the same
  label are disambiguated deterministically: the lowest node id keeps the bare label, the other gets
  `<label>-<hash(nodeId)>`, so every agent makes the same choice. A member with no overlay is not published.
- **Lanes and services.** `dns.records` carries `domains` (the names the platform serves over the mesh, including a
  public lane domain that members should reach privately), optional `wildcard` door addresses and exact `hosts`
  (one per service). The agent derives none of them, so a partitioned member keeps answering from the last value.
- **Split horizon.** Exact record, then the most specific wildcard. A name inside a served domain with no record is
  NXDOMAIN, and a name outside every domain is REFUSED. The agent holds no public record and never forwards, so a member
  cannot get a public answer through it.
- **The listener.** `MESH_DNS_ADDRESSES` (comma separated IPv4, unset = off) plus `MESH_DNS_PORT` (default 53) turn on
  the UDP stub (`network/dns/`). It answers A/IN only: no EDNS, no recursion. The host resolver wiring
  (`resolvectl dns/domain`, Docker `--dns`) is an operator step, not done by the agent.

## The transport and the roster, as built

- **Websocket.** `@deployer/mesh-server` serves an oRPC router over a persistent websocket on the service's own HTTP
  port, at `MESH_WEBSOCKET_PATH` (`/mesh/ws`). The mesh credential travels in the `Authorization: Bearer` upgrade header
  — never in the URL — and is checked at the upgrade, so an unauthenticated peer never holds a socket. A `401` carries
  `WWW-Authenticate: Bearer realm="mesh"` and nothing about why. Silent peers are pinged and dropped, and the oRPC
  context is read per call, not per connection. The agent serves its directory, relay and roster procedures on it with
  the same controllers that serve HTTP, so the two surfaces cannot drift.
- **Shutdown drains.** A stopping agent stops its loops, refuses new websocket upgrades (`503` at the upgrade, whatever
  the credential proves) and lets the calls and streams already open finish, bounded by `NODE_AGENT_DRAIN_TIMEOUT_MS`
  (default 10 s); whatever is still running then is cut and the gateways close. `/health/ready` answers `503
{"status":"draining"}` for the whole window instead of `ready`, and `main.ts` awaits the same stop promise as Nest's
  shutdown hook, so the process outlives its last in-flight call.
- **Client links.** `@deployer/mesh-client` opens those websockets (`openWebSocketConnection`), pools them
  (`pooledLink`), follows grants (`grantFollowingLink`), relays (`relayLink`), builds Effect clients
  (`createMeshClient`) and keeps a replica registered (`replicaHeartbeat`). A refused handshake counts as a failed
  attempt and fails the waiting calls after a bounded number of tries. A gossiped replica address is dialled only when
  its host is inside `MESH_SWARM_CIDR` (the `10.88.0.0/16` overlay by default); an address outside it, or one whose
  link just failed, sits in a negative cache with the reason (`address-outside-swarm-cidr`, `link-failed`) so the next
  call fails fast instead of dialling a stranger or paying the same connect timeout again.
- **Roster gossip.** Agents exchange what they know every few seconds (`roster.exchange`): the replicas and the agents
  each one can reach. One reachable seed (`MESH_SEEDS`) is enough, because an exchange also carries the agents the peer
  knows of, so a fresh agent finds the whole mesh through it. A node's own replicas are never taken from gossip, only
  from registration, and expiry ages out a node that stopped being gossiped. Records expire on the clock of the agent
  that stamped them, so agents' clocks must be kept in sync (NTP) to within a fraction of the registration TTL.
- **Proven over real sockets.** `src/boot/mesh-cluster.spec.ts` boots two real agents and one real replica: the replica
  registers with agent A, agent B learns it by gossip alone, a call to B reaches the replica through B's relay, a heavy
  call is granted and followed directly, an unauthenticated call is refused, and a call pinned to another node is
  forwarded to that node's agent.

Every API service joins its node's mesh (`joinServiceMeshOnNode` in `main.ts`), and the runtime announces every container
id it holds as a key. Terminal session ids are announced the same way: the runtime's `DockerTerminalSessions` exposes
`sessionIds()`, the join feeds them into `keys`, and a terminal call now names the session id so the relay reaches the
replica that opened it instead of every node.

**Links are lazy, gossip is bounded.** Learning an agent records its address and overlay only; a connection is opened
when a call or a gossip round actually needs it (`NodeAgents.linkTo`). Each round talks to at most `MESH_GOSSIP_FANOUT`
known agents (default 8; 0 = everyone), walking a sorted list in windows that rotate every round, so a large fleet is not
one socket per node and every agent is still reached within a few rounds. A call always opens a direct link to the target
it resolved; a multi-hop relay for fleets too large to link at all is not built.

**Every service has a peer surface.** `joinServiceMeshOnNode` serves `peers/info` (service, replica id, node id, load,
keys) next to the service's contracts, so the router split is uniform: the service's contracts are its `external`
surface, the `peers` router is its `peer` surface, and a `node` surface exists only where there are node-local
operations (the runtime). The transport is still one credential-guarded websocket; the classes are router visibility,
not separate listeners. `nodeId` and `load` come from the agent's own `node.status` (its identity and the sample its
lease policy reads), so they are null only while the agent is restarting or absent.

**Onboarding is in the wizard.** The setup app answers `getMeshStatus`, `joinMesh` and `issueMeshToken` on its own
contract (`setup/mesh/*`), and the wizard renders a mesh card on the mode step: standalone/swarm, interface state, peers
with handshakes, join-with-token, and an invite token shown once. A node in no swarm can therefore join the overlay
before any platform exists; the calls go to the node door, and no handshake or WireGuard code is duplicated in setup.
A successful join reports the swarm id from the agent (`node.status.swarmId`), not an invented one.

**Multi-hop relay is built.** A pinned call that cannot open a direct link is forwarded through another agent
(`relay.call` with `via: {visited, ttl}`), preferring agents that taught this one about the target, bounded by
`MESH_RELAY_MAX_HOPS` (default 2, 0 disables) and `MESH_RELAY_NEXT_HOP_ATTEMPTS`, with a 30 s negative cache on failed
direct links. Forwarded calls are always brokered (never leased, since the caller cannot reach the replica directly); a
peer's `ORPCError` is never retried elsewhere; loops are refused by `visited`. Counters are on
`node.status.relay`. Design and deviations: [`mesh-multihop-relay.md`](mesh-multihop-relay.md). Non-runtime services
announce no keys, by design: keys are per-resource affinity (a deployment, a terminal
session), and project/fleet/identity/health hold no such resource; their `peers/info` reports an empty list rather than a
fabricated one.

The transport's bytes are accounted on the socket itself: `attachMeshWebSocket` counts every frame in both directions
and the agent feeds the count into `AgentLoad.bytesMoved`, which is the lease policy's bytes-per-second input.

**Calls are bounded, and memory with them.** Every agent-to-agent `link.call` — the relay's direct hop, a gossip
exchange, the `roster.credential` fetch during a rotation — is bounded by `NODE_AGENT_CALL_TIMEOUT_MS` (default 5000).
A call that outlives it is a transport failure, never an answer: the relay forwards or answers `MeshNoRoute`, gossip skips
the peer and logs it once per peer per minute. Idle links are closed on a 30 s pass (`ReplicaLinks.evictIdle` plus the
agent link factory), and the in-memory windows are capped: 10 000 samples in `AgentLoad` (bytes and per-pair calls) and
10 000 `KeyHints` entries, oldest dropped first.

**The node's own state and the doors are pinned.** The store opens in WAL with `busy_timeout=5000` and
`synchronous=NORMAL`, its file is `0600` in a `0700` directory, and the local socket is chowned to
`NODE_AGENT_SOCKET_UID`/`NODE_AGENT_SOCKET_GID` (default root) and kept `0660`: its permissions are the trust boundary. A
`node.doors` setting may only name the image the deployment pinned (`NODE_AGENT_DOOR_IMAGE`, default
`nginx:1.27-alpine`, passed by the host container from `DEPLOYER_DOOR_IMAGE`); a setting naming another image — or the
same repository with another (or a dropped) digest — is refused and logged once per distinct image, and nothing
converges. Production refuses a floating image tag at the API's boot parse (`productionImageProblems`), and the agent
logs the pins it runs with (`pinned images: agent=… door=…`); `NODE_AGENT_ALLOW_FLOATING_IMAGES` is the
development-only escape hatch and is itself refused in production. `MESH_ADVERTISE_URL` stays authoritative; without it the agent advertises this
host's primary LAN address (`primaryLanAddress()`), falling back to `hostname()` only on a node with no LAN interface.
STUN answers are accepted only from the server that was asked.

## Plug and play: alone first, swarm later

A node is never created from environment variables. An agent starts empty, on a node that is in no swarm, and works at
once; it is configured later, by joining a swarm.

**First boot.** The agent owns the node's local store, a SQLite file in its data directory (`NODE_AGENT_DATA_DIR`, a mount
point, default `/var/lib/deployer/node-agent`; owner-only permissions). On the first boot it creates the file, applies its
schema steps and generates two things: the node's id (`node-<uuid>`) and a standalone credential of its own. Every later boot
reads them back, so a node is the same node after a restart. Nothing is read from the environment, and nothing
reaches the agent until someone holds its credential.

**Everything else is in memory** and rebuilt by registration and gossip: the directory, the key hints, the pooled links
and the load counters. Two runtimes on one node register with their local agent and are resolved by key, locality and load,
redirected between each other and relayed, exactly as in a cluster; there is simply nobody else to gossip with.

**Joining.** An agent that is already in a swarm, or a standalone one (which becomes the first node of a new swarm,
under a fresh swarm id, by issuing a token), issues a join token with `roster.token`. The new node redeems it with
`roster.join { token }`. The token is a grant, not a secret (F-10): it carries the address of an agent of the swarm, the
swarm id, the node it is bound to when the issuer knows it, and an expiry (15 min by default, an hour at most); it is
signed with the swarm's credential, so any member can verify it and no one can read a secret out of it. Redeeming it:

1. decodes it and checks the shape and expiry locally;
2. refuses a node-bound token presented by another node, and a token its local refusal list already knows;
3. exchanges it over `POST /mesh/join` on the agent it names — the one unauthenticated route, authenticated by the token
   itself — which verifies the signature, refuses a replay (it records the `jti` as `used` before answering), and returns
   the credential in force;
4. installs that credential in the store first, then in force, so the very first connection already carries it;
5. remembers the seed in the store, so a restarted node rejoins by itself;
6. gossips with the seed at once: everything the agent already holds is sent, everything the swarm knows comes back.

The seed is retried every round until it answers, so the swarm does not have to be up once the credential has been
handed over. A node's own replicas are only ever taken from registration, never from a peer, so joining cannot overwrite
what the agent knows first-hand. A refusal is typed (`MeshJoinRejected` with `expired`, `used`, `wrong-node`, `revoked`,
`bad-signature`, `wrong-swarm`, `unreachable`), never a message to parse.

**Rotating the swarm credential.** The swarm's secret can be replaced without dropping the swarm. `roster.rotate`
with no secret mints a new one (32 random bytes) and an epoch, broadcasts `{secret, validUntil, epoch}` to every agent
this one knows over its existing link (the receiver adopts that epoch, so a duplicate from gossip is a no-op),
and only then installs it locally: `CredentialRotation` holds the minted secret so the local install is the same value,
never a second one. The store keeps the secret a rotation replaces in `previous_secret` / `previous_valid_until`, and
the transport verifier accepts it until that deadline (**24 h**, `ROTATION_GRACE_MS`), matching in constant time
against the current secret or the previous one inside its window. A peer that did not answer the broadcast converges
during that window: its view reports `credentialEpoch` (the stored `installed_at`), and when a peer's epoch is ahead it
fetches `roster.credential` from that peer and adopts `{secret, validUntil, epoch}`; an epoch at or below the one in
force is stale and changes nothing, so a late duplicate is idempotent. Join tokens are signed, not encrypted: a token
minted before a rotation still verifies during the window (`roster.check` and the admission route try the previous
secret while its grace lasts) and is refused once it closes. The credential itself never travels in a token, so there is
nothing in an old token to expire.

**The environment is dev-only.** `MESH_NODE_ID`, `NODE_AGENT_SECRET`, `MESH_SEEDS` and `MESH_ADVERTISE_URL` exist so a
developer or a test can pin a value or form a stack without a token; a node that is plug and play sets none of them.
`MESH_NODE_ID` is a **seed**, not an override: it names a node that does not exist yet (a first boot in dev), and once
the store holds an identity the store wins — removing the variable later does not turn the node into another node. A
future CLI will drive the same `roster.token` and `roster.join` procedures.

**Who owns the node-local database.** The agent, because it is the only service on every node. It holds the node's
identity, credential and seeds, the replicated settings and the refused join-token ids — and, since 2026-10-30, the node's
own record: `node.state` and `node.configure` are served only on a local unix socket and never on the peer door, so a
peer agent can neither read nor write another node's configuration. They are split by socket: `node.state` is on the
service door (readable by the node's own services), `node.configure` is admin-only — it is absent from
`SERVICE_DOOR_PROCEDURES` and reachable only through the `0600` admin socket (`service-door.ts:6`,
`mesh-transport.service.ts:106`). The record lives in `agent.db` in a `node_config` table;
a fresh node has **no row** and reports `configured: false`, and it is created by writing that row (setup, the API, a
future CLI), never by an environment variable. `node.configure` is a patch: it stamps `configuredAt` on the first
write, moves `updatedAt` on every write, and leaves unnamed fields alone.

The record carries **two ids**. `agentId` is the agent's own identity on the mesh (`node-<uuid>`, generated on its first
boot); `config.nodeId` is the platform node id — a UUID that the fleet service database's `cluster_nodes` row is keyed by — and
it exists only once the node is configured. Setup (or a CLI) writes it through `node.configure`; nothing invents it.

The API no longer invents a placeholder `node_config` row at boot, and no longer reads `MESH_NODE_ID`: at boot it asks
its agent for the record (`readNodeRecord`, 1 s timeout) and takes the platform id from it when the record is
configured; otherwise it falls back to the local row setup writes today, and an unconfigured node simply has no id
(`getNodeId() === ""`, and the `cluster_nodes` enrollment is skipped). The same record supplies the bootstrap peer
snapshot.

The record carries the whole `node_config` row, so it replaces it: the API's node-config repository is
agent-first (`makeAgentFirstNodeConfigRepository` in `@deployer/node-state`, wired with `agentNodeRecords()`), so
`find` answers from the record while the agent answers and `upsert` writes it; only a silent agent (absent, too old,
or a timeout) leaves the local SQLite file as the source and the destination. Because the record carries the row, it
also carries the mesh shared secret; the unix sockets' file permissions (`0660` to read, `0600` to configure) are what
protect it, exactly as they protect the SQLite file.

The readers that used to run the repository synchronously (`runSyncUnwrapped`) now await it
(`runPromiseUnwrapped`): asking the agent is I/O. `node_mesh_config` has not moved: it is still written locally and
its mesh section is mirrored into the record at boot.

The node id must outlive the join. It is generated once and stored, so a join does not change it.

## How a service reaches its agent without the credential

The agent listens on three surfaces, at three trust levels. The **peer door** (the service's HTTP port, `/mesh/ws`) is
for other agents and is guarded by the swarm's credential; it never serves the `node` router. The **service door** is a
unix socket, `run/agent.sock` in the agent's data directory (`NODE_AGENT_SOCKET`), mode `0660`, for the services of its
own node — but it is an **allowlist** (`SERVICE_DOOR_PROCEDURES`), not the whole local router. The **admin door** is a
second unix socket, `run/agent.admin.sock` (`NODE_AGENT_ADMIN_SOCKET`), mode `0600`, mounted only into the
operator-facing processes, and it serves everything. So a service can read `node.state`/`node.status`/`node.settings`
and write `node.labels`, but `node.configure`, `roster.token`/`join`/`rotate`/`block` and the platform-secret operations
exist only on the admin door (`service-door.ts:6`, `mesh-transport.service.ts:106`, `mesh-transport.service.ts:186`).
The socket's file permissions are the only credential there, so a service never holds the swarm's secret and there is
nothing in it to leak or to rotate, and the node's configuration is not addressable from the network at all.

The routers are **declared, not hand-assembled**. A procedure class extends `MeshController` and lists its methods in a
`static procedures` map (`{ door, group, contract }` per method); each named method returns
`procedure(contract).effect(...)`. `@deployer/nest-mesh`'s `MeshRouterResolver` discovers them as **controllers** through Nest's `DiscoveryService`
(declared in `controllers` so `assertRequirementsMet` audits every method's `R`, but without `@Implement`, so no HTTP
route exists), builds `{ peer, node, admin }` from that map and validates the peer and admin routers against the
contract at boot. `node` is the **service door**: only the ids listed in `serviceProcedures` (register, resolve, relay,
verify, settings, view, node status/labels/state), so a service cannot rotate the swarm credential, issue a join token,
join a swarm, cut a member off or reconfigure the node; those live on `admin`, bound to a second socket (mode 0600, its
own volume, mounted only into setup, the API and `fleet`). A
marked class registered as a provider is a boot error: it would escape the requirement gate. The agent's HTTP surface is
health only. Provider shapes are audited for every `createModuleContext` module, so the `R` of every service (what the
services themselves yield) is checked too, not only the controllers'; `Ambient` (`CurrentActor`/`Correlation`) is
subtracted because it is provided per request, not by a module. The `nodeDoor` context guard
remains as a second lock. The two sockets, the peer websocket and every loop are owned by `MeshTransportService`, a Nest
provider started in `onApplicationBootstrap` and stopped by `onModuleDestroy` (destroy runs before Nest closes the HTTP
server, so the gateways' connections are already terminated) — there is no `startMeshTransport`
call in `main.ts`. The full model is [`node-agent-transport-module.md`](node-agent-transport-module.md).

A service takes part in the mesh with `joinMesh` from `@deployer/mesh-service`, and the only thing it needs is the path of
that socket:

- it registers with its agent over the socket, every few seconds, with its address, load and the keys it holds;
- it serves its own mesh router on its websocket, and when a peer connects it asks the agent whether to trust it
  (`access.verify`), because the agent alone holds the credential. The peer presents either the swarm's credential (an
  agent relaying a call) or a direct grant's token (a caller the agent sent), and the agent checks both. An answer is
  remembered for 30 seconds, and an agent that cannot be reached refuses the peer: unknown is not trusted.

Known limits, stated plainly: rotating the swarm credential is implemented (`roster.rotate`, with a 24 h grace on the
previous secret), a join token is signed with the credential in force, short-lived (15 min by default, at most an hour),
spent by its first redemption and revocable before it expires (`roster.revoke` records its `jti` as revoked, gossip
carries the refusal to the rest of the swarm, and `roster.check`/`admission` refuse it), and the advertised address is
resolved from `MESH_ADVERTISE_URL`, then the declared addresses, then the primary LAN address (`hostname()` only on a node
with no LAN interface). What remains limited: revoking the swarm credential of a node the platform no longer trusts is a
roster operation with its own authorization quorum, the token exchange crosses plaintext HTTP until F-04's transport
encryption lands, and no surface measures link latency, jitter or loss.

## Runtime on the mesh

The runtime is the first real service on the mesh. Its node router lives in `@deployer/runtime-contracts` under `mesh/`
(reached as `@deployer/runtime-contracts/mesh/index`, never composed into the public BFF router): `containers`
(list, inspect, catalog), `runtime` (logs, processes, process logs, files, read, write, delete, rename, create directory,
terminal open, events, input, close) and `images` (inspect). Each procedure takes the old topic payload's query or body
as its input and answers its snapshot or acknowledgement as its output, with no envelope, correlation id or responder:
the mesh pins the call to the node that owns the container, so the answer needs no signature to say whose it is.

At boot, after its port is bound and its dependencies are proven, the runtime looks for the agent of its node (the socket
`/var/lib/deployer/node-agent/run/agent.sock`, or `NODE_AGENT_SOCKET`). Without one it runs exactly as before. With
one it takes part through `joinMesh`: it registers every few seconds, announcing every container id on the node as a key,
so a call about a container reaches the node that owns it, and it serves the node router on its websocket. It holds no
credential: its agent vouches for the peers that connect.

The runtime's docker callers (container resolution, container access, the runtime catalog) ask the other nodes through
`DockerNodeMesh`, which replaced the topic-based docker mesh services and their registrar, now deleted. It keeps the old
methods' names, arguments and result shapes, so the code that merges lists, dedupes by responder and falls back to the node
that owns a container did not change; what changed is how a node is reached. It asks through the runtime's link to its own
agent: a question about a container goes first to the node that announced that container id (the directory's key holder),
and to every other node if that fails or nobody announced it; a question with no owner (a list, a catalog, a terminal
session, which is not announced as a key) goes to every other node. Each node answers from its own engine only. A runtime
with no agent, or with nobody to ask, gets no responses, which is what a lone node always meant.

Runtime events are pulled, not broadcast. The node router has an `events.stream` procedure that serves this node's own
events (the engine's, plus what the node adds by hand, such as a scan announcing itself). `DockerRuntimeMeshRelayService`
merges its own events with a stream it follows on every other node: one loop per node that reconnects after a pause when
the stream breaks, with the set of nodes re-read every few seconds, so a node that is slow or gone costs only its own
stream and nothing is buffered for it. Every event carries the id of the node it happened on. The deployment mesh no
longer exists: a deployment's streams are served from the node that runs it.

## Container hardening (F-05 / F-31)

The agent is the node's most privileged long-running process, so it is also the one whose compromise must cost the least.
Both shapes — the host container (`nodeAgentContainerSpec`) and the opt-in swarm GLOBAL task (`nodeAgentSwarmSpec`) — are
built from the same constants and carry the same posture:

| Control              | Value                                                                                                                                                                 | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User                 | `0` (`NODE_AGENT_USER`)                                                                                                                                               | Not a preference: Docker's `CapAdd` only fills the BOUNDING set, and a process started with a non-zero uid gets empty permitted/effective sets, so `NET_ADMIN` is decoration and the WireGuard interface is never created (`EPERM`). The two alternatives were measured and rejected: file capabilities on `iproute2`'s `ip` are dropped by the binary at startup (the same caps on `busybox ip` work), and ambient capabilities need a root entrypoint that raises them and drops uid — a wrapper script, plus a container Docker reports as `User=0` anyway. The uid is not the boundary: `NET_ADMIN` governs the whole host network namespace and the mounted socket is host-root-equivalent. Ownership did not move: the door sockets are still handed to `1001`. |
| Docker socket access | supplementary group = the socket inode's gid                                                                                                                          | Kept from the non-root shape and harmless: the process is root, so it opens a `root:docker 0660` socket as the inode's owner. The group is read from the inode at spec-build time (`dockerSocketGroupId`), so a deployment that overrides `user` still works.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Capabilities         | `CapDrop: ['ALL']`, then `CapAdd: ['NET_ADMIN','NET_BIND_SERVICE','DAC_OVERRIDE','CHOWN','FOWNER']`                                                                   | `NET_ADMIN` only because WireGuard is `wg`/`ip` in the host namespace, and only when the overlay is on (`MESH_AGENT_DATAPLANE=wireguard`). `NET_BIND_SERVICE` so the mesh DNS stub can bind `:53`. `DAC_OVERRIDE` because the volumes were written by a uid-1001 agent (every node that ran `nonroot-v1`, and a fresh image path): root without it cannot read a 0600 SQLite file it does not own. `CHOWN` + `FOWNER` because the door socket is created by this process and then chowned to `NODE_AGENT_SOCKET_UID` and chmodded.                                                                                                                                                                                                                                    |
| Rootfs               | read-only, `/tmp` a tmpfs (`noexec,nosuid,nodev,size=64m`)                                                                                                            | The running code cannot be rewritten by the running process. `HOME=/tmp`, so `~` resolves into the writable filesystem.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Seccomp              | `seccomp=default` + `no-new-privileges=true` (host container)                                                                                                         | The daemon's default profile stays on, explicitly, and no setuid binary can lift the process.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Limits               | 512 MiB memory (swap pinned to the same), 1 CPU, 256 pids                                                                                                             | A relay leak or a fork storm costs the node a container, not the node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Healthcheck          | `wget` on `/health` at the node's own address every 15 s, 3 retries (the peer door binds the LAN address, never loopback, so the probe walks the host's global IPv4s) | Liveness of the task, not of the mesh: a node whose peer or overlay is down must still be reported running. Readiness is the door's `node.status`, which a probe cannot gate on without a cycle.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Two deliberate asymmetries, stated rather than hidden:

- **Seccomp is not pinnable on a swarm task.** Docker's service `ContainerSpec` has no `SecurityOpt`, so the swarm shape
  gets the daemon's default profile (the same filter `seccomp=default` names) and cannot be told to keep it if the daemon
  is ever run with a relaxed default. The host container — the default shape — pins it.
- **`NET_ADMIN` is still host-wide.** Host networking is not optional (Swarm advertises the interface the agent
  creates), so the capability governs the whole host network namespace, not a container one. A compromise can therefore
  change host routes and interfaces; the mitigation is the narrowed Docker surface below, not a namespace boundary that
  the design does not have.

### Who owns the container

Three shapes, one owner each:

| Shape                | Owner                                                | How it is created                                                                                                        |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| host container       | setup or the API (`ensureNodeAgentContainer`)        | `nodeAgentContainerSpec`                                                                                                 |
| swarm GLOBAL service | the supervisor (`NODE_AGENT_SWARM_MODE=true`)        | `nodeAgentSwarmSpec`                                                                                                     |
| compose service      | **the compose file** (the compose-managed dev stack) | the `node-agent` service in `common/node-agent/docker-compose.config.yml`, included by `docker-compose.services.dev.yml` |

The compose shape is recognised by the container's own `com.docker.compose.project` label: `ensureNodeAgentContainer`
adopts such a container (starts it if stopped) and never replaces it, because the compose file is the source of its image
and env and `docker compose up` applies a change. A replacement there would delete a container compose still tracks, and
the next `up` would fail on the name. `currentNodeAgentImage` reports `null` for it, so the rollout leaves image upgrades
to compose as well. Supervision is unchanged: the owner still reads the door, labels the roster and restarts a hung agent.

**Upgrading an existing node.** The image creates `/var/lib/deployer/node-agent`, `/run/deployer-node` and
`/run/deployer-node-admin` owned by 1001, and Docker seeds a FRESH named volume from that path — ownership included. The
boot order defeats that for the run/admin volumes (compose creates them, root-owned, before any agent exists), so
`ensureNodeAgentContainer` chowns the three paths recursively before creating the container: setup runs as root and mounts
them, which makes a fresh install and an upgrade self-healing; the API's own call is a no-op on its files. If setup never
runs, fix them by hand:

```bash
docker run --rm -v deployer-node-agent-data:/d -v deployer-node-agent-run:/r \
  -v deployer-node-agent-admin:/a alpine \
  chown -R 1001:1001 /d /r /a
```

A node whose volumes are still root-owned fails visibly — no SQLite write, no socket, no `/health` — instead of running
with a partial door.

The posture is stamped on the container (`NODE_AGENT_SANDBOX`), because a container is replaced only when its image or
env differs: without that marker a node started as root would keep its root container forever. In `NODE_AGENT_SWARM_MODE`
the same env change makes the service update, and the start-first update cannot bind the host's `3106` while the old task
runs — the engine rolls it back (see the CEILING note in `nodeAgentSwarmSpec`). A swarm-mode node adopts the hardened task
after the old one is released, which is the drain step F-17 still owes.

### The Docker API surface that still needs the socket

The agent talks to the engine through dockerode over `/var/run/docker.sock` (`NODE_AGENT_DOCKER_SOCKET`). The full
surface it uses is eight endpoints, all for the **doors** (`src/network/doors/docker-engine.ts`):

| Method + path                           | Used for                                                  |
| --------------------------------------- | --------------------------------------------------------- |
| `GET /containers/{name}/json`           | inspect a door (image, labels, networks, published ports) |
| `GET /containers/json`                  | find the container holding a door's `address:port`        |
| `POST /containers/create`               | create a door with the pinned image                       |
| `POST /containers/{id}/start`           | start it                                                  |
| `DELETE /containers/{id}?force=1`       | remove a replaced or disabled door                        |
| `GET /images/{name}/json`               | is the pinned door image present                          |
| `POST /images/create?fromImage=…&tag=…` | pull it                                                   |
| `GET /networks/{name}`                  | is the door's network there                               |

Nothing else: no exec, no build, no volumes, no swarm, no system calls. That list is the whole reason a proxy is
feasible, and it is the contract the proxy must be limited to.

**The socket is still equivalent to root on the host.** The mounts and the group above narrow _who_ can open it, not
_what_ an opened socket can do. The upgrade path, in order of value:

1. **A filtering Docker API proxy** (e.g. `tecnativa/docker-socket-proxy`) in front of the socket, with only
   `CONTAINERS`, `IMAGES`, `NETWORKS`, `POST` and `DELETE` enabled (read-only inspection plus create/start/remove) and
   `EXEC`, `BUILD`, `SWARM`, `SYSTEM`, `VOLUMES`, `SECRETS` off. The agent points `NODE_AGENT_DOCKER_SOCKET` at the
   proxy's socket (`/run/docker-proxy/docker.sock`, a shared volume) and its mount of the real socket disappears:

    ```yaml
    docker-proxy:
        image: tecnativa/docker-socket-proxy
        environment:
            CONTAINERS: 1
            IMAGES: 1
            NETWORKS: 1
            POST: 1
            DELETE: 1
        volumes:
            - /var/run/docker.sock:/var/run/docker.sock:ro
            - deployer-docker-proxy:/run/docker-proxy
    ```

    This removes the root-equivalent socket from the agent's mount namespace. It does **not** constrain parameters: a
    `POST /containers/create` through the proxy can still ask for `Privileged: true` or a different image. The door image
    is pinned in the agent's own settings (F-01) and the _proxy_ cannot enforce it.

2. **A brokered, per-operation API** (the real fix): a small service that exposes `door.ensure(plan)` and
   `door.remove(name)`, validates the image against the pin and the HostConfig against a template, and owns the socket
   itself. The agent then holds no Docker access at all, only that API's socket, and F-05's "narrow Docker API proxy"
   ends where the parameter surface ends.

Until (2), the honest statement is: non-root, `CapDrop ALL`, read-only rootfs and limits shrink the blast radius of a
compromised _process_, and the socket remains a full-host escalation path for a compromised _agent logic_.

## The dashboard's view of the mesh

Fleet serves the mesh surface the dashboard reads (`meshContract`, delegated by the BFF), and it reads it from the agent
of its node rather than keeping a picture of its own. `MeshViewService` asks `roster.view` (this agent's node and the
agents it knows of) and `directory.snapshot` (every replica), and the procedures answer with schemas that hold only what
the agents report: `getLocalNode` and `listPeers` give nodes (id, address, whether it is this one), `membershipSnapshot`
gives nodes plus replicas (service, node, load, announced keys), `streamTopology` sends a snapshot again whenever it
differs, `lookupResource` is `directory.resolve` (which replica a call about a key would reach, and why), and
`issueJoinToken` is `roster.token`. A node without an agent is a swarm of one: it lists itself, has no replicas, and
cannot issue a token, because it holds no swarm credential.

Dropped, because the agent has nothing to answer them with: the trust keyring and strict mode (the agent generates and
verifies its own credential), manual peer connect/disconnect/heartbeat and membership reconcile (agents connect to every
agent they learn of), the resource index and the route and queue-partition planners (the directory resolves), and the
control-envelope and session-stream transport of the old mesh. No link latency, jitter or loss is shown: nothing
measures them. Still served by the old controller: the ping, the node's metrics, the node configuration procedures and the
event-stream procedures.

## Enrollment: how a node joins a fleet

The operator brings one thing: a join token. On a node of the fleet, the dashboard issues it (`issueJoinToken`, which is
`roster.token`); it carries where to find the swarm and an expiry, is signed, and is spent by its first redemption, so it
is shown once. On the new
node's setup wizard the operator pastes it, and nothing else is typed: no address, no account.

1. **`agent_join`**: the setup flow gives the token to this node's own agent (`roster.join`). The agent exchanges it for the
   swarm's credential at the agent the token names, remembers the seed so it rejoins by itself after a restart, and gossips;
   this node's id is the one its agent generated on first boot.
2. **`mesh_handshake`**: the node asks the fleet to describe itself through the mesh (`enrollment.describe`, a mesh-only
   contract fleet serves next to its own). The agent finds a fleet replica as gossip teaches it where they are, so the
   flow waits for that rather than failing at once. The answer is the fleet's version and the WireGuard mesh the
   node's entry must name.
3. **`version_check`**: a node behind the fleet's version is refused; one ahead may join.
4. **`register_node`**: `enrollment.enroll` records the node in the fleet's registry and answers the global ops database URL,
   the swarm role the fleet decides (a node can neither promote itself nor found a rival swarm) and the WireGuard roster
   that admits the node's signed entry. Then `finalize` persists the node config and the swarm join converges.

The token is the only authorization, and it is checked by the agent: the fleet holds no swarm credential, so before it
answers it asks its own agent `roster.check`, which says whether the token is the swarm's and still good, and never
returns the credential. A node with no agent enrolls no one. The old exchange (a Better Auth sign-in on the remote node,
a one-time grant, a shared secret and a peer service token handed back) and the setup probes that served it
(`probeMesh`, `remoteAuth`) are gone. Revoking a token before it expires is not built: tokens are as short as the
operator makes them.

## What was removed, and what is not the same thing

The old control plane is gone from `@deployer/shared`: the topology service (peer sessions, membership, health, the trust
keyring and strict mode, stream routing, queue replication, control envelopes), the topic bus and its registry, the
resource dispatcher and its catch-all `/mesh/:entityKey/:methodName` route, the query executor, the ownership resolver,
the stream manager and the orchestration service. `MeshCoreModule` is now small: the node's identity and configuration
(`SystemMeshConfigService`), the registry of the fleet's nodes (`SystemMeshClusterRepository`), the ping, metrics,
event-stream and node-configuration procedures, and the ping client the setup flow uses to read a version. The runtime no
longer imports it at all: the deployment queue no longer replicates its transitions over a topic (nothing read them), the
docker controller no longer honours a local-only header (the node router never fans out), and the image auto-scan
listener names its node by the id its agent generated.

The WireGuard network is a different system from routing, and it now lives in the agent too: the key pair and address
are in the agent's store, the peer config is applied with `wg syncconf` by
`apps/api/tier/node-agent/src/network/wireguard.service.ts`, and the interface state is reported through `node.status`.
Edge, ingress, the Traefik supervisor and the swarm join consume that state; they do not run their own WireGuard
implementation. `@deployer/mesh-network`, `apps/mesh-agent` and the shared `mesh-agent` module do not exist any more
(removed 2026-10-30), and the old `requireMesh()` gate is gone with them.

## Services and their clients on the mesh

Every service (health, identity, project, fleet, runtime) joins the mesh of its node at boot, after its port is bound and its
dependencies are proven, if the node has an agent (`NODE_AGENT_SOCKET`, default
`/var/lib/deployer/node-agent/run/agent.sock`). Without one it runs exactly as before and is reached directly. With one it
registers with its agent and serves its contracts over the mesh websocket (`joinServiceMeshOnNode`).

**How a service serves its contracts without rebuilding them.** Its contracts are already implemented once, in its
controllers, behind the pipeline that makes it what it is: Better Auth resolving the session, the guards, the interceptors, the
Effect context and the error mapping. A second implementation for a second transport would be a second place for that to
drift. So the mesh endpoint is a loopback router: each procedure of each contract is mounted under the contract's id
(`contractId`, a fingerprint of the contract's procedures, derived the same way by the caller and the service, because a
service answers several contracts whose paths are relative to their own root), and a call to it becomes the same call on
the service's own HTTP surface on `127.0.0.1`, carrying the caller's own headers. The persistent link is the mesh's (agent to
replica, one websocket); the hop to the controller is in-process. What comes back is what the service answered: typed errors
keep their code and data, dates are revived by the contract's output schema, and an event stream stays a stream.

**How a client reaches a service.** `ServiceClientRegistry` (the BFF's) takes an optional link factory. With an agent, every
call is a relayed call: `relayLink` sends `{ service, path: [contractId, ...path], input, headers }` to the local agent, which picks the replica
(key, then locality, then load), answers any redirect itself, and carries the answer back; when it would rather not carry
the bytes it answers with a grant that the link follows. The caller's credentials (cookie, authorization) ride on each call as
`headers`, and arrive as the headers of the call at the service, so the service authenticates the caller exactly as if it
had been called directly: one connection serves many callers, each with their own. Without an agent the registry calls each
service's origin directly, as a node does alone. `BaseClient` and every client class are unchanged.

**What the runtime adds.** It also answers its node router under `mesh.node` (see "Runtime on the mesh"), and announces its
container ids as keys.

## Agents

- **node-agent** (global-mode Swarm service, one task per node): owns the node's WireGuard identity and link, the
  roster and its gossip, the node's doors, and the routing above. Built as an Effect service on the shared API code.
- **onboarding agent** (not persisted): a short-lived container for a node that is not in a swarm yet. It performs
  the join and admission handshake and brings the WireGuard link up, hands the identity to the node's persistent
  volume, then exits; the Swarm-managed node-agent takes over.

## What is removed

- `apps/mesh-agent` (the bun-compiled agent) and `infra/docker/builder/mesh-agent`'s binary build.
- `packages/infrastructure/mesh-network`: its protocol, WireGuard driver, roster and gossip move into the service.
- `apps/api/shared/src/core/modules/mesh-agent` and `MeshAgentModule` in the BFF.
- `apps/api/shared/src/core/modules/mesh` (topics, topology, resource discovery) once its users are on the links.
- The docker mesh services and handler registrar in runtime, and fleet's mesh namespace.

## oRPC clients

**Server-side clients use the RPC link, never the OpenAPI link.** Every service-to-service and service-to-agent client
is built on the oRPC RPC protocol over a persistent websocket (`@orpc/client/websocket`), not the OpenAPI/fetch link.
The websocket is opened once and reused, so calls, streams and redirects share one long-lived connection instead of
paying a connection setup per request, and server-to-client streams (event iterators) work natively. The OpenAPI
link stays for the public surface only (browsers, third parties). Connections are per peer, not per service pair, are
opened on first use and reconnect with backoff; the grant interceptor (`MESH_DIRECT`) and `createEffectClient` sit on top of that
link unchanged.

Every server-side oRPC client (the service-client registry, the shared `service-client`, the mesh links, the
initialization service) is built with `createEffectClient`, so callers get Effects instead of Promises. Today these
call `createORPCClient` directly: `packages/service-client` (registry), `apps/api/shared/src/server/service-client.ts`,
the shared e2e harness client and `mesh-initialization.service.ts`. The browser clients (`apps/dashboard`, `apps/setup`,
the BFF views) are covered by the open question below.

## Migration order

1. **Scaffold** `apps/api/tier/node-agent` from the health service anatomy; port roster, gossip and the WireGuard
   driver to Effect behind ports, with their tests.
2. **Node mesh link** (built with `createEffectClient`) and the agent's local socket server; per-node routing for the
   small-mesh topology. Move the existing server-side clients onto `createEffectClient`.
3. Move runtime's per-node docker operations behind node-mesh contracts; delete the docker mesh services.
4. Move fleet's mesh use (cluster, reachability) behind node-mesh contracts.
5. **Global mesh**: the `@deployer/service-mesh` framework (directory, redirects, replica peers), then the bridge
   topology for large node meshes.
6. **Onboarding agent**, then remove `apps/mesh-agent`, `@deployer/mesh-network` and the shared mesh modules.

## Things to verify before building

- A Swarm service can run with host networking and `NET_ADMIN` on the engines the platform targets (WireGuard needs
  both); otherwise the agent needs another placement.
- Where a global-mode task keeps its identity across restarts (a bind mount on the node), and what happens on a node
  that is drained and rejoins.
- The roster size at which cells become worthwhile (the default threshold above is a guess).
- Whether the browser clients (`apps/dashboard`, `apps/setup`, BFF views) should also use `createEffectClient`, or only the
  server-side ones and the mesh links.
- The hop limit and `key -> replica` hint TTL for redirects (proposed: 3 hops, 5 s).

## Where the explanation lives

How the mesh works today (concepts, how a call travels, joining a fleet, what the dashboard shows) is the canonical page
`apps/doc/content/docs/architecture/mesh-agent.mdx`. This file is the design and build log behind it.
