# 07 — Delivery plan

> **Status:** planning estimate, not a commitment. Person-weeks are rough and
> assume the current team plus one security reviewer. The critical path is
> security → identity → app door → protocol → TS SDK.

## 1. Workstreams

| Workstream | Owns | Primary outputs |
| --- | --- | --- |
| **W0 — Security remediation** | node-agent, auth, runtime | close the two door-leak findings; workload token model; audit/quotas |
| **W1 — App door and gateway** | node-agent transport | `runtime.sock`, OpenAPI (oRPC) + SSE, token verification, routing, local capabilities |
| **W2 — Domain app contracts** | project, runtime, fleet | app-facing procedures for config, flags, jobs, schedules, storage, DB, metadata |
| **W3 — Protocol and conformance** | platform/SDK | normative spec, OpenAPI/JSON Schema, vectors, raw-protocol CI |
| **W4 — TypeScript SDK** | SDK | `@deployer/runtime-sdk`, namespaces, transport, tests, docs |
| **W5 — Developer experience** | docs/DevRel | quickstarts, 3-4 samples, API reference, troubleshooting |
| **W6 — Other languages** | SDK/community | Python and Go first, then Java/.NET |

## 2. Phases

### Phase 0 — Foundations (3-4 weeks)

| Item | Workstream | Exit criteria |
| --- | --- | --- |
| Close `node.state` secret exposure and `relay.call` escalation | W0 | service door no longer returns secrets; relay path/credential checked; regression tests |
| Close the local `node_config` database mount and arbitrary manifest bind sources | W0 | tier apps cannot read the platform secret/DB DSN; a manifest cannot bind `/var/run/docker.sock`; tests |
| Make `accessRequired` enforce in the app door's process | W0 | a denied permission returns `403`; shadow is dev-only |
| Workload token v0 (mint at deploy, verify at agent) | W0 | a test workload authenticates; a wrong/expired token is refused |
| Protocol gate spike | W3 | TS + Python + Go call `meta` and `logs/stream` over UDS; decision recorded |
| App door skeleton | W1 | `runtime.sock` binds, `GET /api/v1/meta` works, stale socket cleanup, graceful drain |
| TS SDK M0 | W4 | package + transport + `meta/whoami`; fake agent; Node and Bun tests |
| Contract fragments v0 | W2 | `meta`, `whoami`, `discovery.resolve` defined and generated into the spec |
| Docs skeleton | W5 | protocol page, TS quickstart, capability overview |

**Phase 0 gate:** security fixes merged; a deployed sample app can call
`whoami` and `resolve` through the SDK and via `curl`; no BFF route.

### Phase 1 — MVP (6-8 weeks)

| Item | Workstream | Exit criteria |
| --- | --- | --- |
| Identity + discovery + deployment metadata | W1/W2 | SDK-01..04 work end-to-end; scopes enforced |
| Config snapshot + flags evaluation | W2 | SDK-08/11; flags re-homed from the BFF to the owning service |
| Logs query + stream + structured emit | W1/W2 | SDK-12..14; SSE resume; bounded buffers |
| Volume paths + presign | W2 | SDK-30/31; no bucket secret in the app |
| TS SDK M1 alpha | W4 | examples, API reference, error taxonomy, retries, `close()` |
| Conformance suite v1 | W3 | vectors for unary, errors, auth, pagination, SSE, version |
| Raw-protocol CI | W3 | `node:http` + `curl` job passes without the SDK |
| 3 samples | W5 | Node, Bun, child/worker |

**Phase 1 gate:** a developer can add the package, read the injected env, call
`whoami`, resolve a peer, tail logs and evaluate a flag in under five minutes.
No operator/BFF procedure is part of the app contract.

### Phase 2 — v1 (8-12 weeks)

| Item | Workstream | Exit criteria |
| --- | --- | --- |
| Child workloads: spawn/list/stop/logs/quotas | W0/W1 | security bar met; ownership labels; quotas; orphan GC; audit |
| One-off task in own image | W1/W2 | exit code/output; TTL; no host port |
| Jobs enqueue + schedules CRUD/run-now | W2 | idempotency; app-scoped mutation door |
| Metrics + health report | W1/W2 | SDK-15/16; read own series |
| Bucket credential redemption + DB connect/rotate | W2 | SDK-32/34 |
| Own URLs | W2 | SDK-05 |
| TS SDK M2 beta → 1.0 | W4 | protocol v1 frozen; nightly e2e; publish dry run |
| Python and Go SDKs | W6 | both pass the full conformance suite |
| Docs: per-language quickstarts, migration, troubleshooting | W5 | published |

**Phase 2 gate:** child workloads pass the security checklist in
[06-security-and-tenancy](./06-security-and-tenancy.md); TS 1.0 is published;
Python and Go pass the vectors.

### Phase 3 — v2 (after production feedback)

Events publish/subscribe, peer identity/auth, own access log, scoped secret
read/rotate, volume backup, DB branch, dynamic sidecars, port allocation,
exec-into-self, CDN purge, public webhook route. Each requires its own security
review; none is on the critical path to the MVP.

## 3. Critical path

```
security fixes ──▶ workload token ──▶ app door ──▶ protocol spec
                                             │
                                             ├─▶ TS SDK M0 ──▶ M1 ──▶ 1.0
                                             │
                                             └─▶ domain contracts ──▶ samples/docs
```

Anything that does not feed one of these is not Phase 0/1 work.

## 4. Rough effort

| Item | Person-weeks |
| --- | --- |
| Security remediation + tests | 2-4 |
| Workload token lifecycle (mint, verify, rotate, revoke) | 3-5 |
| App door + HTTP/SSE + routing + local capabilities | 6-10 |
| Protocol spec + OpenAPI/JSON Schema + vectors + CI | 3-5 |
| Domain app contracts (config, flags, jobs, schedules, storage, DB, metadata) | 10-15 |
| TS SDK (M0 → 1.0) | 8-12 |
| Child workload supervisor (create, quota, logs, GC, audit) | 8-12 |
| Docs + samples | 4-6 |
| Python SDK | 3-5 |
| Go SDK | 3-5 |
| **MVP (Phase 0-1)** | **~20-28** |
| **v1 (Phase 2)** | **~35-45** |

These are not additive to a fixed team; they are a sizing aid. The child
supervisor is the item most likely to double.

## 5. Staffing and ownership

| Role | Responsibility |
| --- | --- |
| Platform security | W0: threat model, token model, review of every mutating scope |
| Node-agent engineer | W1: door, transport, local capabilities, routing |
| Domain-service engineers (project/runtime/fleet) | W2: app contracts, workload/delegated token middleware |
| SDK engineer | W3/W4: spec, TS SDK, conformance |
| Docs/DevRel | W5: quickstarts, samples, reference |
| Security reviewer (independent) | Sign-off on child workloads and secret scopes |

No single person should own both the app door and the SDK; the protocol is the
contract between them, and it needs two readers.

## 6. Acceptance criteria (MVP)

- [ ] A deployed app calls `whoami`, `resolve`, `config.all`, `flags.evaluate`,
      `logs.stream` with the injected token and no other configuration.
- [ ] The same calls work with `curl --unix-socket` and no SDK import.
- [ ] The web BFF has no SDK route and its contract is unchanged.
- [ ] The app never receives the swarm credential, the admin socket, the Docker
      socket or a secret it was not already given.
- [ ] A missing/expired/wrong-deployment token returns a typed error; a missing
      scope returns `PERMISSION_DENIED` with the scope name.
- [ ] Logs resume after a dropped connection with `Last-Event-ID` and lose no
      row in the integration test.
- [ ] Every mutation has an audit entry with `actor=workload`, `deployment`,
      `scope`, `result` and a request id.
- [ ] The conformance suite passes in TS; the raw-protocol job passes.
- [ ] A sample app in the repo is deployed in staging and uses the SDK.

## 7. Acceptance criteria (v1)

- [ ] Child workloads: create/list/stop/logs, quotas enforced, orphan GC on
      parent stop/redeploy, no host port, no Docker socket.
- [ ] Jobs: idempotent enqueue, await, cancel; schedules CRUD + run-now.
- [ ] Metrics/health: app can read its own series and report component health.
- [ ] Python and Go pass all vectors.
- [ ] Protocol v1 is frozen; breaking changes require v2.
- [ ] A published TS 1.0 with provenance and a migration page.

## 8. Risks to the plan

| Risk | Impact | Mitigation |
| --- | --- | --- |
| The security fixes uncover more door leaks | Phase 0 slips | Treat as P0; do not start the app door until the service door is clean and the platform-secret mounts are fixed |
| Domain services resist app contracts | W2 bottleneck | Start with the agent-only MVP (identity/discovery/logs); add domain contracts one by one |
| OpenAPI/spec drift | Multi-language SDKs diverge | Generated spec + diff gate + conformance vectors before TS M1 |
| Child workloads are under-estimated | v1 slips | Ship processes behind a feature flag; keep v1 without them if needed |
| Flags stay in the BFF | SDK cannot expose them | Re-home first; do not add a BFF exception |
| Token rotation/expiry breaks long-running apps | Production incidents | Long-lived per-deployment token + rotation on redeploy; document restart behavior |
| Docs drift from the spec | Support load | Generated reference + `--check` in CI; one normative protocol page |

## 9. Decision log

| Date | Decision | Status |
| --- | --- | --- |
| 2026-12-13 | No web BFF for the SDK; agent routes directly to owning service app contracts | Accepted |
| 2026-12-13 | Runtime socket in its own volume (`/run/deployer-runtime`), never beside `agent.sock` | Accepted |
| 2026-12-13 | The app-facing work is blocked on the five P0 security findings in 06 | Accepted |
| 2026-12-13 | OpenAPI-only socket served by oRPC `OpenAPIHandler`; TS uses typed `OpenAPILink` + UDS fetch; no RPC handler, no Connect | Accepted |
| 2026-12-13 | New `@deployer/runtime-sdk` package, not a subpath of `@deployer/sdk` | Proposed |
| 2026-12-13 | Per-workload token, per-deployment, scoped; no swarm credential in apps | Proposed; security review |
| 2026-12-13 | TS first; Python and Go are the first non-TS SDKs | Proposed |
