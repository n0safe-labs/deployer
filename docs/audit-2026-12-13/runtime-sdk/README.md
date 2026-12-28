# Multi-language Runtime SDK — complete audit

> **Date:** 2026-12-13 · **Scope:** the Deployer product
> (`products/internal/deployer`) · **Method:** read-only audit by five
> workstreams (transport, capabilities, SDK/languages, security, prior art/DX),
> each with three sub-workers. No code was changed; no builds or tests were run.
>
> **Status:** architecture direction agreed; the Runtime API is implemented
> end-to-end (`runtime-app-contracts`, `effect-unix`, `runtime-sdk`, the Nest
> example), the `packages/nest/` split has been dissolved into Effect-first
> homes, and the app door is wired into the node agent **disabled by default**
> (see [IMPLEMENTATION](./IMPLEMENTATION.md)). **SEC-01 (secrets in the shared
> local DB) still blocks enabling it by default.**

## 1. Executive summary

Deployer already has the hard parts of a runtime platform:

- a per-node agent with local Unix sockets and a mesh directory;
- service discovery, a relay, container logs, metrics and health probes;
- deploy-time pod sidecars and one-shot scheduled workloads;
- managed databases, Redis, volumes, object storage and backups;
- feature flags with service → environment → project scope ranking.

It has **none of the app-facing layer**: no workload principal, no scoped door,
no public runtime contract, no runtime child-workload API. A deployed
application cannot call any of these today; it only gets its env, storage
bindings and service DNS.

The audit defined the missing layer, 37 candidate features, a TypeScript SDK
plan and a language roadmap. It also found **five P0 security issues** that must
be fixed before any app-facing socket ships. Two of them let a workload or a
project member reach the platform secret or host root **without the SDK**.

## 2. Decisions

| Decision           | Choice                                                                            | Why                                                                                                                              | Page                                                                     |
| ------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **Routing**        | app → local node agent → owning domain service's app contract                     | Web BFF is screen-shaped; apps need a local, scoped, machine API; each service owns its entities                                 | [02a](./02-routing.md)                                                   |
| **No BFF**         | The web BFF gets no SDK procedures; no second general BFF in v1                   | Wrong principal, extra hop, duplicate auth/composition; extract a `svc-runtime-api` only if composition/remote clients demand it | [02a](./02-routing.md)                                                   |
| **Wire protocol**  | **OpenAPI only** on the socket, served by oRPC's `OpenAPIHandler`                 | One contract, one handler, one spec; TS uses typed `OpenAPILink`; other languages use standard HTTP; SDK-less `curl` works       | [02](./02-transport-and-protocol.md)                                     |
| **TypeScript SDK** | `@deployer/runtime-sdk`: oRPC `OpenAPILink` + a Unix-socket `fetch`               | End-to-end types from the contract; no hand-written codec; reuses the BFF SDK's `OpenAPILink` pattern                            | [04](./04-typescript-sdk.md)                                             |
| **Socket**         | `/run/deployer-runtime/runtime.sock`, own volume, mode `0660`                     | Never beside `agent.sock` (ambient node authority); separate volume is a security property                                       | [02](./02-transport-and-protocol.md), [06](./06-security-and-tenancy.md) |
| **Identity**       | Per-workload, per-deployment token with scopes; no swarm credential in apps       | An app must be a principal, not a node                                                                                           | [06](./06-security-and-tenancy.md)                                       |
| **TS first**       | TS fully integrated; Python and Go next; Java/.NET after; Rust/PHP/Ruby on demand | TS proves the contract; Python/Go prove the spec is language-neutral                                                             | [05](./05-language-roadmap.md)                                           |
| **Backend stack**  | NestJS + Effect + oRPC; a reusable `@deployer/effect-unix` transport              | One lifecycle for bind/permissions/drain/tests; feature code stays in domain modules                                             | [02 §5](./02-transport-and-protocol.md)                                  |

## 3. Architecture at a glance

```
┌──────────────────────────────┐
│ deployed app                 │
│  @deployer/runtime-sdk       │  TS: oRPC OpenAPILink + UDS fetch
│  or any HTTP client          │  other: standard fetch + OpenAPI
└──────────────┬───────────────┘
               │ /run/deployer-runtime/runtime.sock
               │ Authorization: Bearer <workload token>
               ▼
┌──────────────────────────────────────────────────────────────┐
│ node agent (local app gateway, Nest + Effect)                │
│  OpenAPIHandler(router) at /api, /openapi.json, /health       │
│  ├── workload token verification, scopes, quotas, audit      │
│  ├── local: whoami, discovery, logs, metrics, health,        │
│  │          child processes/containers, local events         │
│  └── domain: OpenAPILink (service-client) + delegated token  │
└──────────────────────────────┬───────────────────────────────┘
                               ▼
                project, runtime, fleet, identity
                (owning service's app contract)

web BFF ── dashboard only ──▶ the same services (unchanged)
```

The **contract is the source of truth**. `@deployer/runtime-app-contracts` defines the
procedures; `@deployer/runtime-protocol` publishes the generated OpenAPI, JSON
Schema and golden vectors; the agent serves one `OpenAPIHandler`; the SDKs
consume it.

## 4. Feature catalogue

37 features across seven domains; the full table with substrate, gap, risk and
phase is in [03-capability-catalogue](./03-capability-catalogue.md).

| Domain                           | Features                                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Identity & discovery**         | workload identity, peer resolve, wait-for-dependency, deployment metadata, own URLs, peer auth, own access log                |
| **Config, secrets, flags**       | config snapshot, config watch, scoped secret read/rotate, flag evaluation                                                     |
| **Telemetry**                    | structured log emit, query own logs, stream own logs, metrics exposure, health report, trace propagation                      |
| **Child processes & containers** | spawn supervised child, list/stop/restart, child logs, one-off task, runtime sidecar, quotas, port allocation, exec-into-self |
| **Jobs, schedules, events**      | durable job enqueue, schedule CRUD + run-now, publish app events, subscribe lifecycle events                                  |
| **Storage & data**               | volume paths, presigned upload/download, bucket credential redemption, DB connect/rotate, ephemeral DB branch                 |
| **Edge & networking**            | CDN purge, public webhook route                                                                                               |

**MVP (first shippable slice):** identity, discovery, deployment metadata,
config snapshot, flags, structured log emit, own log query/stream, volume paths,
presigned upload/download. **No high-risk feature is in the MVP.**

**Signature features:**

1. Workload identity + zero-config discovery.
2. Supervised child processes/containers with limits, logs and no Docker socket.
3. Telemetry that closes the loop (emit, query, tail, metrics).
4. Live config, flags and scoped secret rotation.
5. Durable jobs and schedules on the existing one-shot runner.

**Deliberately excluded from v1:** operator CRUD, terminal/exec, dynamic
sidecars, destructive data operations, human/product features, self-deploy /
self-scale, secrets bulk read.

## 5. TypeScript SDK (first, fully integrated)

- **Package:** `@deployer/runtime-sdk`; contract `@deployer/runtime-app-contracts`;
  protocol/vectors `@deployer/runtime-protocol`.
- **Transport:** `OpenAPILink` from `@orpc/openapi/fetch` with a
  `unixSocketFetch` adapter (`node:http` + `socketPath`). The only custom
  transport code.
- **Namespaces:** `meta`, `discovery`, `config`, `flags`, `logs`, `metrics`,
  `health`, `processes`, `jobs`, `schedules`, `events`, `storage`.
- **Ergonomics:** `isAvailable()`, typed errors (`PlatformAbsentError`,
  `RuntimeProtocolError`), bounded retries for reads, idempotency for mutations,
  `AsyncIterable` streams with cursor resume, `close()`/`asyncDispose()`.
- **Docs:** published `apps/doc/content/docs/runtime/**`; 5-minute quickstart,
  concept page, per-language pages, normative protocol, SDK-less `curl`,
  feature pages, versioning, troubleshooting.
- **Examples:** quickstart, Express web app, Bun worker, raw protocol (no SDK),
  peer discovery; adapt `samples/api-sample` (it currently assumes `PORT` and
  lacks `/health`).

## 6. Other languages

Same OpenAPI contract, standard HTTP over UDS. Details in
[05-language-roadmap](./05-language-roadmap.md).

| Phase | Languages         | Why                                                                        |
| ----- | ----------------- | -------------------------------------------------------------------------- |
| P0    | TypeScript        | First, fully integrated                                                    |
| P1    | Python, Go        | Cheapest proof that the spec is language-neutral; both have good UDS + SSE |
| P2    | Java/Kotlin, .NET | Enterprise; both can do UDS HTTP with a custom connector                   |
| P3    | Rust              | Shared-core candidate for long-tail SDKs                                   |
| P4    | PHP, Ruby         | On named demand; UDS HTTP is more work                                     |

Shared artifacts before SDK #2: normative protocol spec, generated OpenAPI +
JSON Schema, error taxonomy, version negotiation, auth handshake, conformance
vectors + runner, raw-protocol CI, limits/lifecycle, package naming.

## 7. Security: findings and remediation status

Full threat model, scopes and child-workload checklist in
[06-security-and-tenancy](./06-security-and-tenancy.md).

| ID         | Severity | Finding                                                                                                                                                                                        | Status                                                                                |
| ---------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **SEC-01** | **P0**   | The local SQLite `node_config` DB is mounted read-write into every tier app, and tier apps run as root. It contains the platform secret ring, DB DSN, peer service token and swarm join token. | **Open** (needs the secret-projection milestone)                                      |
| **SEC-02** | **P0**   | `manifestVolumeSchema.source` is an unvalidated string mapped to Docker `Mounts.Source`; a project member can bind `/var/run/docker.sock` and get host root.                                   | **Bounded fix in**: contract allow/deny list + runner guard; verify in review         |
| **SEC-03** | **P0**   | `node.state` is on the service-door allowlist and returns the full node config with platform secret, DB DSN, peer token and join token.                                                        | **Bounded fix in**: redacted `node.statePublic`; full state is admin-only             |
| **SEC-04** | **P0**   | `relay.call` is on the service door and forwards a caller-supplied path to another node using the agent's swarm credential; `roster.credential` is reachable.                                  | **Bounded fix in**: service-door relay refuses `roster`/`node` (incl. prefixed paths) |
| **SEC-05** | **P0**   | `accessRequired` is clamped to `shadow` in every shipped process, so route-level authorization never denies; only handler checks protect anything.                                             | **Bounded fix in**: strict default; orchestrator has a documented `report` exception  |

**Go/no-go:** the app door stays **disabled by default** until SEC-01 is fixed
and the delegation layer lands. SEC-02..05 are safety-net fixed; the
orchestrator exception and fleet enrollment declarations need owner review.
Child workloads remain no-go until the full checklist passes. The minimum MVP
bar is in 06 §8.

## 8. Delivery plan

Phases, workstreams, effort and acceptance criteria are in
[07-delivery-plan](./07-delivery-plan.md).

| Phase               | Focus                                                                                     | Rough size     |
| ------------------- | ----------------------------------------------------------------------------------------- | -------------- |
| **0 — Foundations** | security fixes, workload token v0, app door skeleton, TS M0, protocol artifacts           | 3-4 weeks      |
| **1 — MVP**         | identity, discovery, config, flags, logs, volume/presign, TS alpha, docs, raw-protocol CI | 6-8 weeks      |
| **2 — v1**          | child workloads, jobs/schedules, metrics/health, storage/DB, TS 1.0, Python/Go            | 8-12 weeks     |
| **3 — v2**          | events, secrets, sidecars, exec, DB branch, edge/networking                               | after feedback |

Critical path: **security → workload token → app door → protocol spec → TS SDK**.
Anything else is not Phase 0/1 work.

## 9. Prior art and DX

- `@deployer/sdk` is the **BFF** client, not the runtime SDK; it is currently
  unpublishable because it depends on the private `@deployer/bff-contracts`.
- The docs promise a DNS name the platform does not generate; the real swarm
  alias is `deployer-<svc12>-<env12>`.
- The required `/health` contract and the absence of an injected `PORT` are
  undocumented; `samples/api-sample` would fail its probe.
- The docs app has no Tabs/Steps; use per-language pages, not tabbed blocks.
- Do not rename `guides/sdk.mdx` until redirects exist; retitle in place.
- Naming: product "Runtime API"; package `@deployer/runtime-sdk`; avoid
  "capability" (taken by `@deployer/capabilities`), "door" (five meanings) and
  "supervision" (platform infrastructure).

Full map: [08-prior-art-and-dx](./08-prior-art-and-dx.md).

## 10. Documents

| #   | Document                                                 | Answers                                                                                    |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 01  | [Current state](./01-current-state.md)                   | What exists today, what an app gets, what is missing                                       |
| 02  | [Transport and protocol](./02-transport-and-protocol.md) | OpenAPI-only socket, `OpenAPILink`, `@deployer/effect-unix`, lifecycle                     |
| 02a | [Routing](./02-routing.md)                               | Why no BFF, agent-as-gateway, direct-to-service decision                                   |
| 03  | [Capability catalogue](./03-capability-catalogue.md)     | 37 features, gaps, risks, phases                                                           |
| 04  | [TypeScript SDK](./04-typescript-sdk.md)                 | Package, API, transport, tests, docs, milestones                                           |
| 05  | [Language roadmap](./05-language-roadmap.md)             | Language matrix, conformance, shared artifacts                                             |
| 06  | [Security and tenancy](./06-security-and-tenancy.md)     | P0s, threat model, token, child-workload checklist                                         |
| 07  | [Delivery plan](./07-delivery-plan.md)                   | Phases, effort, acceptance criteria, risks                                                 |
| 08  | [Prior art and DX](./08-prior-art-and-dx.md)             | Existing plans, docs gaps, naming, examples                                                |
| 09  | [`@deployer/effect-unix`](./09-nest-unix-transport.md)   | Unix transport design: superseded Nest placement, Effect-first as built                    |
| 10  | [P0-3 secret projection](./10-p0-3-secret-projection.md) | Shared `node_config` secrets: inventory, options, agent-owned `0600` projection, migration |
| 11  | [P0-3 per-purpose keys](./11-purpose-keys.md)            | HKDF purpose keys, root-free projection v2, consumer mapping, compatibility and limits     |
| 12  | [Implementation status](./IMPLEMENTATION.md)             | What was built, what passes, what is intentionally not done                                |

## 11. What is not in scope

- Implementing the SDK or the app door (this is an audit).
- Browser clients (no UDS; a later gateway).
- Windows named pipes.
- Remote/non-node clients (a future HTTPS gateway).
- Operator/dashboard features.
- Replacing the web BFF or the existing service mesh.

## 12. First two weeks (recommended)

1. Fix SEC-01 and SEC-02 (smallest correct fix + regression tests).
2. Fix SEC-03 and SEC-04 (remove or project `node.state`; remove or allowlist
   `relay.call`).
3. Freeze the runtime contract skeleton (`meta`, `whoami`,
   `discovery.resolve`) and generate the OpenAPI document.
4. Spike `unixSocketFetch` + `OpenAPILink` from Node and Bun against a temp UDS
   `OpenAPIHandler`; record bytes and SSE frames.
5. Write the normative protocol page and the raw `curl` fixture.
6. Draft the workload-token model with the security reviewer.

If step 1 uncovers more secret-bearing mounts, stop and expand the remediation
before touching the app door.
