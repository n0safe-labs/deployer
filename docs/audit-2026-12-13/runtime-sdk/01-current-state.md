# 01 — Current state: what exists today

> **Scope:** the substrate a runtime SDK would sit on: local sockets, workload
> provisioning, existing client packages, and the capabilities an app can reach
> without one. Read-only audit, 2026-12-13. No code was changed.
>
> **Bottom line:** the platform has most of the primitives (a per-node agent with
> a local socket, service discovery, a relay, log streams, one-shot workloads,
> deploy-time sidecars). It has **no app-facing door, no workload identity and no
> app-scoped authorization**, so a deployed application cannot use any of them
> today.
>
> **Routing note:** the SDK will not go through the web BFF. The local node agent
> is the app gateway and calls the owning domain service directly; see
> [02a-routing](./02-routing.md).
>
> **Implementation note:** the foundation packages now exist. This page describes
> the state **at audit time**; see
> [IMPLEMENTATION](./IMPLEMENTATION.md) for what changed.

## 1. The platform in one page

```
                         ┌──────────────────────────────┐
   browser / CLI ──────▶ │ BFF (apps/api/tier/bff)      │  public HTTP, session/API key
                         └──────────────┬───────────────┘
                                        │ service-client (HTTP)
        ┌───────────────┬───────────────┼───────────────┬────────────────┐
        ▼               ▼               ▼               ▼                ▼
     identity        project          runtime          fleet          health
        │               │               │               │
        └───────────────┴───────┬───────┴───────────────┘
                                ▼
                    ┌──────────────────────────┐
                    │ node agent (per node)    │  owns mesh, Docker, node config
                    │  peer WS  /mesh/ws       │  swarm credential
                    │  service  agent.sock     │  0660, allowlisted oRPC
                    │  admin    admin.sock     │  0600, full local router
                    └────────────┬─────────────┘
                                 ▼
                    workloads (services, containers)
```

- **BFF** is the only public HTTP surface. Every procedure is screen-shaped and
  composed for the dashboard; identity is a human session or a platform/project
  API key (`packages/contracts/bff/index.ts`).
- **Domain tiers** (`identity`, `project`, `runtime`, `fleet`, `health`) own
  entities and are reached by the BFF through `@deployer/service-client`.
- **Node agent** is the only mesh owner on a node. It owns the peer websocket,
  the local unix sockets, WireGuard, Docker access and the node's config record
  (`apps/api/tier/node-agent/AGENTS.md`).
- **Relay** (`apps/relay`) is a standalone setup tunnel between a browser and a
  CLI; it routes opaque setup envelopes and has no runtime role
  (`apps/relay/AGENTS.md`).

## 2. The existing local socket fabric

| Door | Path | Mode / trust | Protocol | Who can reach it |
| --- | --- | --- | --- | --- |
| **Service** | `/run/deployer-node/agent.sock` (default `${DATA_DIR}/run/agent.sock`) | `0660`; `verify = () => true` | oRPC RPC over a WebSocket upgrade | Every **platform tier** container. Not app workloads. |
| **Admin** | `/run/deployer-node-admin/admin.sock` | `0600`; own volume | Same | Operator processes: setup, API, fleet. |
| **Peer** | `ws://<host>:3106/mesh/ws` | `Authorization: Bearer <swarm secret>`; 24 h rotation grace | oRPC over WebSocket | Mesh peers on the LAN. |
| **Docker** | `/var/run/docker.sock` | none, read-write | Docker Engine API | Agent, orchestrator, runtime, fleet, BFF. |

Evidence: `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:208-252`,
`.../transport/service-door.ts:14-44`,
`packages/contracts/node-agent/mesh/transport.ts:5,12,20`,
`packages/node/agent-container/src/agent-container.ts:26-40`.

Three properties matter for an app SDK:

1. **The service door is ambient authority.** Both unix doors pass
   `verify = () => true`; the only boundaries are the file mode and the router
   allowlist. There is no per-call identity, no `SO_PEERCRED` read and no
   authorizer. Any process that can open the socket acts as the node.
2. **The allowlist is a real allowlist.** It is 17 procedure ids, and the
   resolver fails the boot on an id that nothing serves
   (`packages/nest/mesh/src/mesh-router.resolver.ts:144-164`). But it includes
   `node.state`, `relay.call`, `probe.exec`, `logs.stream`, `directory.*`,
   `roster.check/setting/view`, `node.fleetSecrets/labels/settings/status/egress`.
3. **The protocol is oRPC over WebSocket, not HTTP.** The agent's HTTP handler
   answers `404`; the only served protocol is the WS upgrade. The wire is
   `@orpc`'s RPC framing (`packages/mesh/server/src/mesh-websocket.ts:1,125`).
   There is no protocol version field and no subprotocol negotiation.

The allowlist comment says the split exists so a compromised service cannot read
the swarm secret or the platform secret
(`apps/api/tier/node-agent/src/transport/service-door.ts:3-13`). The current
output shapes defeat that intent; see
[06-security-and-tenancy](./06-security-and-tenancy.md).

## 3. What a deployed app actually gets

A workload container created by the runtime runner receives:

- the user's environment variables and secret references;
- storage bindings (named volume, bind mount, NFS) and user-declared mounts;
- deployment labels and the service's network;
- the image's default user — **not** a platform-managed uid.

It does **not** receive:

- a mount of `/run/deployer-node` or `/run/deployer-node-admin`;
- `NODE_AGENT_SOCKET`, `NODE_AGENT_ADMIN_SOCKET` or a runtime socket variable;
- a workload credential, service token or deployment claim;
- a group membership that would let a non-1001 image user open the `0660`
  socket.

Evidence: `apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts:963-1034,1113-1148`
(mounts and env built only from storage and user config),
`.../swarm/swarm-runtime-runner.service.ts:962-991`,
`packages/node/agent-container/src/agent-container.ts:105-106,189-190`.

Two caveats:

- **The mount is a default, not an invariant.** A service's user config can
  request an arbitrary bind source, including `/var/run/docker.sock` or
  `/run/deployer-node`; the runner has no allow-list
  (`apps/api/tier/runtime/src/modules/runners/docker/runtime-runner-options.schema.ts:207-218`).
  That is a configuration hole, not platform injection; it is P0 SEC-02 in
  [06-security-and-tenancy](./06-security-and-tenancy.md).
- **The tier and the app are not the same trust level.** Platform tier apps run
  as root and receive the local `node_config` database read-write
  (`services-tier-provisioner.service.ts:382,682-686`). Customer app workloads do
  not receive that mount, but the tier leak is P0 SEC-01 and must be fixed before
  the app socket adds another principal.
- **Route-level authorization is advisory today.** `accessRequired` is clamped
  to `shadow` in every shipped process, so it records but never denies
  (`packages/nest/effect/src/access/decision.ts:44,119-131`). The app door must
  not rely on it until it enforces (P0-5).
- **The admin door is mis-wired in the provisioned path.** The provisioner
  compares `app.name` (`svc-fleet`) against the bare `'fleet'`, so provisioned
  tier apps may never receive the admin volume; compose mounts it into every API
  service instead
  (`apps/api/tier/orchestrator/src/modules/provisioning/services-tier-provisioner.service.ts:28,387,496,702`,
  `packages/config/env/src/services.ts:91-95`). This is adjacent to the SDK, but
  it matters because the new app door must not copy the same mount-selection
  bug.

## 4. Capabilities an app can already use without an SDK

| Capability | How it works today | App-facing? |
| --- | --- | --- |
| **Managed database / Redis** | A real swarm service per database, internal DNS alias, `DATABASE_URL` snippet; credentials injected at deploy | Yes, over the network if the app was configured with the URL |
| **Volumes** | Stable named/bind/NFS mounts resolved at deploy time | Yes, as ordinary filesystem |
| **Object storage** | Managed bucket; the workload gets endpoint, bucket, access key id and a **credential ref** | Partial: presign is operator-only; no resolver for the ref was found |
| **Config / secrets** | Per-environment variables and secret refs injected as env/files at deploy | Read-only at runtime; change requires redeploy |
| **Service DNS** | Swarm service-name alias on the workload network | Yes, by convention |
| **Logs / metrics** | The app can **emit** stdout and expose `/metrics`; the platform collects both | Emit-only; the app cannot query its own history |
| **Health** | The platform probes the app; the app cannot report richer state | One-way |
| **Feature flags** | Server-side evaluation with service → env → project → platform scope | Semantics fit, but there is no workload identity to evaluate for |
| **Schedules** | Cron/interval one-shot containers of the last successful image | Operator/project write only; no app enqueue door |
| **Sidecars** | Up to 8 prebuilt sidecars + config files, **deploy-time only**, compose runner only | Declared in service config, not managed at runtime |

Evidence: `packages/contracts/entities/src/entities/service/pod.schema.ts:3-66`,
`.../entities/configuration/service-volume.schema.ts`,
`docs/architecture/scheduled-workloads.md`,
`apps/api/tier/runtime/src/modules/runners/base/pod-guard.ts:1-20`,
`apps/api/tier/runtime/src/modules/deployment/storage/buckets/storage-binding-env.ts:20-40,116`,
`packages/contracts/bff/modules/flags.ts:186-191`.

So the platform is rich at **deploy time** and **operator time**, and empty at
**runtime, app-scoped time**.

## 5. Existing client packages (and why none is the runtime SDK)

| Package | What it is | Reusable for an app runtime SDK? |
| --- | --- | --- |
| `@deployer/sdk` (`packages/sdk`) | Typed **BFF HTTP** client: oRPC OpenAPI link, errors, pagination, SSE, `waitForRelease`. It is explicitly "no service-direct calls" (`docs/architecture/40-typescript-sdk.md:11-17,397-411`). | Only its **patterns**: error taxonomy, redaction, pagination, `waitFor`, doc generator. Its transport is HTTP/fetch and 0% UDS. |
| `@deployer/service-client` | BFF → service HTTP client (oRPC `OpenAPILink`, Effect). | No: HTTP-only, BFF error shapes, Effect-bound. |
| `@deployer/mesh-client` | Platform-service mesh caller: pooled links over WS or UDS, grants, retries. | Not as a package: Node-only, `ws`, host-agent contracts, swarm/grant semantics. Its `link-pool`/`pooled-link` are useful design references. |
| `@deployer/orpc-utils` (`packages/transport/orpc`) | Contract builder utilities (`standard`, route/schema builders, hooks). | Yes, for defining the **internal** contract, not for the cross-language wire. |

There was **no** `@deployer/runtime-sdk`, no app socket and no app contract at
audit time. The foundation packages created after the audit are listed in
[IMPLEMENTATION](./IMPLEMENTATION.md).
existing `@deployer/sdk` is also currently unpublishable: it depends on the
private `@deployer/bff-contracts` package whose `import` entry points at raw
`.ts` (`packages/contracts/bff/package.json:4,10-16`, `packages/sdk/package.json:52`).
That is a separate release blocker, but it is why a new package must be
self-contained rather than inheriting the BFF SDK's graph.

## 6. What is missing for the initiative

| Missing piece | Why it matters | Where it belongs |
| --- | --- | --- |
| **App-only socket door** | Reusing `agent.sock` hands apps `node.state`, `relay.call` and `probe.exec`; the app socket must be its own volume (`/run/deployer-runtime`) with `runtime.sock` inside | `apps/api/tier/node-agent/src/transport/` + `@deployer/effect-unix` |
| **Workload identity** | No per-service/deployment credential exists; the agent cannot tell one app from another | Minted by orchestrator/runtime at deploy; verified by the agent |
| **App-scoped authorization** | No scopes, ownership, quotas or rate limits for app calls | New policy layer on the app door; reuse `@deployer/auth` primitives |
| **Public app contract** | All current contracts are internal or screen-shaped; `node.*` output shapes carry secrets | New `@deployer/runtime-app-contracts` (oRPC) + generated OpenAPI |
| **Runtime child-workload API** | Sidecars are deploy-time and compose-only; no create/stop/list/logs for app-owned children | Agent/runtime supervisor + Docker engine primitives |
| **App job/event door** | Schedules and the event journal exist, but mutations need a human/session or system actor | Agent facade over runtime schedules/events |
| **Protocol spec + conformance** | No versioned wire spec; the app socket must serve one OpenAPI contract | `@deployer/runtime-protocol` + golden vectors |
| **TS runtime SDK** | No package, no UDS transport, no app namespaces | New `packages/runtime-sdk` |

The **enabling** feature is identity + discovery. The **differentiator** is
supervised child workloads. Telemetry, live config and jobs are the fastest v1
wins. The detailed catalogue is in
[03-capability-catalogue](./03-capability-catalogue.md).

## 7. Evidence index

- Agent doors: `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts`,
  `.../transport/service-door.ts`, `.../src/boot/`,
  `packages/nest/mesh/src/mesh-router.resolver.ts`.
- Contracts: `packages/contracts/node-agent/**`, `packages/contracts/bff/**`.
- Workload provisioning: `apps/api/tier/orchestrator/src/modules/provisioning/**`,
  `apps/api/tier/runtime/src/modules/runners/**`, `packages/docker/src/provisioning/**`.
- Existing clients: `packages/sdk/**`, `packages/service-client/**`,
  `packages/mesh/client/**`, `packages/transport/orpc/**`.
- Capabilities: `packages/contracts/entities/src/entities/**`,
  `apps/api/tier/runtime/src/modules/**`, `packages/supervision/**`.
- Security findings: [06-security-and-tenancy](./06-security-and-tenancy.md).
