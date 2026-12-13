# 02a — Routing and service boundaries: no BFF for the SDK

> **Decision (2026-12-13):** the runtime SDK does **not** call the web BFF, and
> it does **not** get a second general-purpose BFF. The socket terminates at the
> local node agent, which is a thin app gateway: it authenticates the workload,
> enforces scopes/quotas, serves local capabilities itself, and routes everything
> else **directly to the owning domain service's app-facing contract**.
>
> The web BFF stays dedicated to the dashboard's screen-shaped API. A dedicated
> runtime API service is a fallback, not the starting point.

## 1. The constraint

The BFF is not a generic API gateway. It composes screen-shaped payloads for the
dashboard, authenticates a human session or a platform/project API key, and
exists so the UI does not call five services. Its contracts say so:
`packages/contracts/bff/index.ts` mounts 55 namespaces for screens, and every
procedure assumes a user/operator principal.

A deployed application is a different principal with a different surface:

- it is machine-to-machine, not a screen;
- it is scoped to **one service and deployment**, not a user's role;
- it runs on a node, next to the agent, not behind the public ingress;
- it needs streams and local operations (logs, children) that the BFF does not
  own;
- it must keep working when the dashboard/BFF is down.

Putting the SDK through the BFF would widen the BFF's auth model, add a public
hop, and recreate the "screen-shaped payload" problem for a machine API.
Putting a second BFF in front of the services would duplicate composition and
authorization, and still need the agent for local operations.

## 2. The options

| Option | Path | Verdict |
| --- | --- | --- |
| **A. Web BFF** | app → BFF → services | **Reject.** Wrong principal, screen-shaped, public hop, BFF becomes a runtime API. |
| **B. Dedicated runtime BFF** | app → `svc-runtime-api` → services | **Fallback.** Clean separation, but a second composer/auth surface and an extra hop; still needs the agent for local ops. Extract later only if composition or remote clients demand it. |
| **C. Local agent as thin gateway** | app → agent → owning service's app contract | **Recommended.** Local, authenticated, scoped, no composer, no public hop; each service owns its app-facing procedures. |
| **D. App → service direct** | app → service mesh | **Reject.** Requires giving apps mesh addresses and a swarm/workload credential, exposes internal contracts, and makes multi-node routing the app's problem. |

Option D is what "the socket talks directly to services" sounds like, but the
app would have to join the mesh. That reverses the trust model: the agent exists
so workloads never hold the swarm credential and never address peers directly.
The safe version of "direct to services" is **app → agent → owning service**:
the agent is the local mesh participant, the app is not.

## 3. The recommended shape

```
┌──────────────────────────────┐
│ deployed app (workload)      │
│  @deployer/runtime-sdk       │
└──────────────┬───────────────┘
               │ UDS: /run/deployer-runtime/runtime.sock
               │ Authorization: Bearer <workload token>
               ▼
┌──────────────────────────────────────────────────────────────┐
│ node agent (local app gateway)                               │
│                                                              │
│  1. verify workload token (service/deployment/scopes/exp)    │
│  2. enforce quota, rate limit, audit the call                │
│  3. local capabilities ──────────────────────────────┐       │
│       whoami, discovery, logs, metrics, health,      │       │
│       child processes/containers, local events       │       │
│                                                      │       │
│  4. domain calls ────────────────────────────────────┼──┐    │
│       config, flags, jobs, schedules, storage,       │  │    │
│       databases, release metadata                    │  │    │
└──────────────────────────────────────────────────────┼──┼────┘
                                                       │  │
                       internal network / mesh relay   │  │
                                                       ▼  ▼
                         ┌─────────────────────────────────────┐
                         │ owning domain services              │
                         │  project, runtime, fleet, identity  │
                         │  (each serves its app contract)     │
                         └─────────────────────────────────────┘

  web BFF ── dashboard only ──▶ the same services (unchanged)
```

The agent is a **gateway**, not a composer:

- It owns the public app contract (the generated OpenAPI document and its SSE
  streams), the token check, the scope check, quotas, audit and local
  capabilities.
- It does **not** reshape domain payloads for a screen. Each domain service
  serves the app-facing procedure with the shape the app needs.
- It does **not** reach into another service's tables. It calls the service that
  owns the data.
- It does **not** expose the internal `node.*` router. The app contract is a new
  surface; the node router stays internal.

## 4. Who owns what

| Capability | Served by | Why |
| --- | --- | --- |
| `whoami`, token/version handshake | agent | The agent holds the workload registration |
| Service discovery (`resolve`, `snapshot`) | agent (mesh directory) | The directory is local; no service hop needed |
| Own logs (live + history) | agent for live; runtime for history | Live Docker logs are local; history is the runtime's store |
| Own metrics | agent/runtime | Docker/system metrics are local; the series store is runtime |
| Health/readiness | agent | Probes are local |
| Child processes/containers | agent + runtime supervisor | Docker is local; ownership/quota policy is runtime |
| Config snapshot/watch | project (app contract) | Config is project/service-owned |
| Flags | the flag owner (project or a dedicated service) | Evaluation is not a screen concern; if it lives in the BFF today, extract it |
| Jobs enqueue, schedules | runtime (app contract) | The runtime owns one-shot workloads |
| Storage presign, bucket credentials | runtime (app contract) | The runtime owns bucket bindings |
| Managed DB connect/rotate | runtime (app contract) | The runtime owns managed databases |
| Events publish/subscribe | agent + event journal/runtime | The agent can stream locally; durability is the journal's |
| Release/deployment metadata | runtime/project (app contract) | The deployment row is runtime-owned |

**Finding:** flags and several read models currently live in the BFF. They cannot
be served from the BFF to the SDK under this decision. The app-facing parts must
move to the owning service (or a small dedicated service), and the BFF keeps its
screen composition calling the same service. This is a refactor, not a copy.

## 5. Authentication and delegation

The app presents one token to the agent. The agent does not become a superuser on
the app's behalf:

1. The agent verifies the workload token: signature/opaque lookup, `exp`,
   audience, deployment still current on this node, scopes.
2. For a local capability, the agent acts with the workload principal and
   writes an audit entry (`actor: workload:<service>/<deployment>`,
   `scope`, `result`).
3. For a domain call, the agent mints a **short-lived delegated token**
   (for example 60 s) with:
   - `sub`: the workload's service,
   - `deployment`, `project`, `environment`,
   - `act`: the agent (so the service can see the delegation),
   - `aud`: the target service,
   - `scopes`: the subset the procedure needs,
   - `jti`: the request/correlation id.
4. The domain service verifies the delegated token with the platform's public
   key, checks `aud` and scopes, and applies its own domain rules and audit.
5. The agent forwards the `X-Request-Id` and `traceparent`; the service's audit
   row links back to the agent's entry.

Why delegated tokens instead of a header:

- A header (`x-deployer-workload: svc_123`) is only as trustworthy as the network
  path; a signed token is verifiable by every service.
- It lets each service enforce scopes without calling the agent back.
- It keeps the blast radius of one leaked token to one workload and a short
  window.
- It gives the audit trail a real actor at both ends.

The internal service credential (the existing `peerServiceToken` / service
client) stays for platform-to-platform calls. It is **not** given to apps.

## 6. Why not a dedicated runtime BFF now

A dedicated `svc-runtime-api` would be a legitimate design: one service owns the
public app contract, translates workload tokens, composes domain reads, and
keeps the web BFF untouched. It is the right answer if:

- more than three capabilities need cross-service composition per call;
- non-node clients (CI, external services) must call the same API over HTTPS;
- the app contract needs a public ingress, rate limits and WAF separate from the
  dashboard;
- the team cannot add app-facing procedures to each domain service.

It is not the right **starting** answer because:

- every capability would pay an extra network hop and a second auth check;
- local operations (logs, processes, health) would still go through the agent,
  so the SDK would have two backends;
- it duplicates the "who owns the entity" question the repo already answers:
  the service owns the entity, so the service owns the app procedure;
- it is another public surface to secure and version before the first customer.

**Extraction trigger:** if the agent starts composing more than a thin route
(joining two services' payloads, caching, aggregating), extract the composition
into `svc-runtime-api` and let the agent proxy to it. Do not let the agent become
a BFF by accretion.

## 7. Failure modes

| Failure | Behavior |
| --- | --- |
| A domain service is down | The agent returns `UNAVAILABLE` for that capability; local capabilities (logs, discovery, whoami) keep working |
| The agent is down | The SDK cannot reach the platform; the app must degrade as it would without the platform |
| The web BFF is down | The SDK is unaffected — this is the point of the separation |
| The workload token expired | `UNAUTHENTICATED`; the app restarts or re-reads the token file |
| The deployment was replaced | The agent rejects the old token; the new deployment has a new one |
| A service is on another node | The agent routes through the mesh relay; the app never sees the hop |
| The app is compromised | It can use only its scoped capabilities on its own node; it cannot read another workload's logs or hold the swarm credential |

## 8. Contract layout

Each owning service gets an **app-facing module** in its own contract package,
not in `@deployer/bff-contracts`:

```
packages/contracts/project/app/config.ts        # project owns config
packages/contracts/runtime/app/jobs.ts           # runtime owns jobs
packages/contracts/runtime/app/schedules.ts
packages/contracts/runtime/app/storage.ts
packages/contracts/node-agent/app/...            # agent-owned local capabilities
```

The public OpenAPI document is **generated at build time** from these fragments
plus the agent's local contract. That is a build artifact and a spec, not a
runtime composer. The web BFF's contract stays separate; it may call the same
services but never mounts the app modules.

Rules:

- No app procedure imports a BFF contract.
- No app procedure returns a screen-shaped payload or a secret.
- The app contract is versioned independently (`deployer.runtime.v1`).
- A service that cannot own its app procedure reports it; the alternative is a
  dedicated runtime service, not a BFF exception.

## 9. Decision record

- **Status:** accepted for the audit.
- **Decision:** app → local agent → owning service's app contract; no web BFF;
  no second BFF in v1.
- **Consequences:**
  - The agent grows a real router, auth, quotas and audit; it must stay thin.
  - Each domain service adds an app-facing contract and a workload/delegated
    token middleware; that is cross-cutting work.
  - Flags and BFF-only read models must be re-homed before the SDK can expose
    them.
  - The public spec is generated from per-service fragments; drift is a CI
    concern.
- **Revisit when:** composition exceeds a thin route, remote clients need the
  API, or the app contract needs public ingress. Then extract `svc-runtime-api`.

## 10. Evidence

- BFF is screen-shaped: `packages/contracts/bff/index.ts` (55 namespaces),
  `apps/api/AGENTS.md` ("The BFF owns screens").
- Services own entities: `apps/api/AGENTS.md` ("A service owns entities").
- Agent owns local Docker/mesh: `apps/api/tier/node-agent/AGENTS.md`,
  `apps/api/tier/node-agent/src/transport/**`.
- Existing service client: `packages/service-client/**`.
- Mesh routing: `packages/mesh/{client,server,service}/**`,
  `packages/contracts/node-agent/mesh/relay/**`.
- Contracts rule: `packages/contracts/AGENTS.md` (one contract package per
  service; the BFF composes).
