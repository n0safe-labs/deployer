# B03 — Network trust boundary: integration notes

Bundle B03 (branch `rewrite-v3`). This file lists every change that could **not** be made
inside B03-owned paths because the file is shared with B01/B02 or is a generated/root file,
plus the wiring that connects the three features. Apply the snippets before shipping.

- Migration slots owned by B03: **0125, 0126, 0127 ONLY**.
- Timestamps: `20261210090000_0125_*`, `20261210091000_0126_*`, `20261210092000_0127_*`
  (strictly after B02's `20261209210000+`; lexicographic order is verified by
  `packages/nest/schema/src/__tests__/global-migrations.spec.ts`).
- No B03 edit was made to `packages/nest/schema/src/index.ts`, the
  `global/{project,runtime,platform}/index.ts` barrels, `table-ownership.ts`,
  `packages/contracts/bff/index.ts`, entity contract barrels,
  `apps/api/tier/{runtime,node-agent,fleet}/src/app.module.ts`, root
  `package.json`/`bun.lock`/`turbo.json`, or `infra/docker/**`.

---

## 1. New tables and ownership (apply after the migrations)

| Table                          | Owner     | Migration                                         | Written by                                                        |
| ------------------------------ | --------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| `workload_egress_enforcements` | `runtime` | `20261210090000_0125_workload_egress_enforcement` | `svc-runtime` runners (verified host-executor result)             |
| `ingress_lane_publications`    | `fleet`   | `20261210091000_0126_ingress_lane_publications`   | `svc-fleet` ingress publish                                       |
| `traffic_policy_reports`       | `fleet`   | `20261210092000_0127_traffic_policy_reports`      | `svc-fleet` ingress publish (report only; Traefik never reads it) |

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **runtime** section (next to the docker image tables):

```ts
    // C10/B03: what the host-network egress executor actually installed for a
    // workload boundary, per node, and why it failed. A failed row is a
    // deployment that must not be treated as deployed.
    workload_egress_enforcements: 'runtime',
```

Add to the **fleet** section:

```ts
    // B03: the compiled per-lane ingress document that is live in Traefik, not
    // the draft `ingress_routes` rows. One active row per (env, lane).
    ingress_lane_publications: 'fleet',
    // B03: the honest per-runtime answer for network.stance / network.mutualTls:
    // what the ingress can enforce and why a mutual-TLS claim was refused. A
    // report, never an enforcement input.
    traffic_policy_reports: 'fleet',
```

These lines are already applied in the integration tree (commits `cfd4a04c3` /
`cd2eb745c`); the snippet is kept here so a rebase onto B01/B02 can verify them. If the
lines are absent, `table-ownership.spec.ts` is red until they are added.

### 1.2 Schema barrel

`packages/nest/schema/src/global/fleet/index.ts` and
`packages/nest/schema/src/global/traefik/index.ts` are **not** shared and were edited by
B03 (`export * from './traffic-policy'`, `export * from './published-ingress'`).

Only the **runtime** barrel is shared. Add to
`packages/nest/schema/src/global/runtime/index.ts`:

```ts
export * from './egress-enforcement'
```

No change to `packages/nest/schema/src/index.ts` is needed: it exports codecs, migrations
and the ownership registry, **not** the table barrels. Consumers import
`@deployer/nest-schema/global/...` directly; the `global/index.ts` barrel is what the
ownership test reads. After the snippet, run `bun run build` in `packages/nest/schema`
(and `bun run build:types` where the workspace consumes dist types).

---

## 2. Dependencies requested

### 2.1 `apps/api/shared/package.json`

`apps/api/shared/src/core/modules/egress/workload-egress.ts` re-exports the one pure
plan/renderer from the node-agent contracts so runtime and agent cannot render two
different programs. Add to `dependencies`:

```json
"@deployer/node-agent-contracts": "*",
```

Then run `bun install` (this updates `bun.lock`; B03 does not own that file). Without it a
clean install cannot resolve `@deployer/node-agent-contracts/node/egress-rules` from
`apps/api/shared`.

No other dependency was added. The `packages/contracts/node-agent` contract barrel,
`apps/api/shared/src/core/modules/egress/index.ts` and the runtime provider list were
edited directly (they are B03-owned paths, not on the shared list).

---

## 3. Runtime / image prerequisites

### 3.1 Node-agent image must ship `iptables`

`infra/docker/builder/node-agent/Dockerfile.svc-node-agent` currently installs:

```dockerfile
RUN apk add --no-cache wireguard-tools iproute2 libc6-compat ca-certificates
```

Change it to:

```dockerfile
RUN apk add --no-cache wireguard-tools iproute2 iptables libc6-compat ca-certificates
```

`NET_ADMIN` is already granted by `nodeAgentCapabilitiesAdd` (`packages/node/agent-container`),
and the agent already runs root in the host network namespace. The API image needs **no**
iptables: `svc-runtime` no longer installs host rules.

The agent's rootfs is read-only and only `/tmp` is a writable tmpfs. iptables' default
lock (`/run/xtables.lock`) cannot be created there, so `runIptables` sets
`XTABLES_LOCKFILE=/tmp/xtables.lock` before spawning (the same value `iptables-restore`
inherits). If a deployment instead mounts a writable `/run`, that env can be provided to
the agent container; do **not** remove it while the rootfs stays read-only.

### 3.2 Compose env / capabilities: no change

The dev compose agent already runs `network_mode: host`, `user: "0"`,
`cap_drop: [ALL]` + `cap_add: [NET_ADMIN, NET_BIND_SERVICE, DAC_OVERRIDE, CHOWN,
FOWNER]`, mounts the Docker socket and the run/admin volumes, and sets
`NODE_AGENT_SWARM_MODE=false` in the services profile. The executor needs no new
environment variable: it reuses `NODE_AGENT_DOCKER_SOCKET`, the agent's Docker client
and a fixed 15 s reconcile interval. Production (host container and swarm GLOBAL spec)
already sets `User = NODE_AGENT_USER ('0')` and `capabilitiesAdd` includes `NET_ADMIN`
(`packages/node/agent-container/src/agent-container.ts` and
`packages/platform-supervisors/src/node-agent/node-agent-swarm-spec.ts`). No compose or
capability snippet is required; only the `iptables` binary in the image.

### 3.3 No `app.module.ts` change

- The node-agent executor is registered in `MeshDomainModule`
  (`apps/api/tier/node-agent/src/modules/mesh/mesh.module.ts`) with
  `serviceLifecycle(EgressExecutor)`; `node.egress` is allow-listed in
  `src/transport/service-door.ts`.
- The runtime provider (`WorkloadEgress`, `NodeAgentLink`,
  `WorkloadEgressEnforcementRepository`) is registered in
  `apps/api/tier/runtime/src/modules/runners/runners.module.ts`, which now imports
  `DockerContainersModule` for the existing `NODE_AGENT` holder.
- The shared `PublishedIngressStore` is registered in `TraefikCoreModule`.
- The fleet publish uses the existing `IngressModule`; no new module.

---

## 4. Feature 1 — Swarm egress + lateral isolation

Implemented in B03-owned paths:

- Pure plan/render + label parser: `packages/contracts/node-agent/node/egress-rules.ts`
  (one source for the runtime and the agent).
- RPC: `packages/contracts/node-agent/node/egress.ts`, added to `meshNodeContract`
  (`node/index.ts`), served only on the local service door.
- Host executor: `apps/api/tier/node-agent/src/network/egress/` (`iptables` via
  `HostCommands`, capability probe, semaphore, per-task `DOCKER-USER` jumps, 15 s label
  reconcile, kernel read-back).
- Runtime client: `apps/api/tier/runtime/src/modules/runners/egress/`; the swarm and
  docker runners label the workload, drop the old `docker.networks.applyEgressRules`
  call, and fail the deployment with `RuntimeInvalid` when the agent is absent, iptables
  is unusable, or the kernel does not confirm the chain.
- `none` no longer attaches to the platform overlay; the chain ends in a real `DROP`.
- `static` allows established/boundary/DNS/destinations and drops the rest; per-task
  source IPs are preferred, boundary-subnet fallback is reported as `scope: 'boundary'`.
- Every mode drops NEW connections to the shared platform subnet after the
  established/boundary returns, which is the cross-project isolation on the shared overlay.
- Enforcement evidence: `workload_egress_enforcements` (0125), written by
  `WorkloadEgressEnforcementRepository`.

Integration snippets for this feature are §1.1 (ownership), §1.2 (runtime barrel),
§2.1 (dependency) and §3.1 (iptables image).

---

## 5. Feature 2 — ingress policy publishing + edge rate limits

Implemented in B03-owned paths:

- `packages/capabilities/src/ingress.ts`: fixed lane list, lane entrypoints and
  `publishLanesForVisibility`; `timeout` chain entries compile to
  `http.serversTransports` instead of `http.middlewares`.
- `svc-fleet` publish compiles **one document per lane** (`local`, `private`, `public`),
  stores the active document per `(env, lane)` in `ingress_lane_publications` and keeps
  `ingress_config_snapshots` as the audit trail (the lane documents and the snapshot are
  written in one transaction).
- `apps/api/shared/src/core/modules/traefik/services/published-ingress.ts` merges the
  active documents behind the static platform routes: `pub-` namespace, reserved hosts and
  static-claimed hosts denied, priorities clamped to `<= 999`, public routers remapped to
  `public-tls` + ACME when the edge terminates TLS itself, weighted members and
  `serversTransport` definitions copied, UDP routers refused with a warning.
- `TraefikIngressConfigServiceImpl.buildDynamicConfig()` reads the active lane documents
  (`production` wins, else the newest active environment), merges them and logs one
  warning per dropped router. A missing table/DB outage serves the static platform routes.
- Dashboard `network/routes` now derives `Live`/`Draft`/`Not published` from
  `ingress.compiled` and has a real Publish action (environment + reason). The enabled
  switch is labelled "Include in next publish".

Integration snippets: §1.1 (`ingress_lane_publications` ownership). The traefik and
fleet schema barrels are B03-owned and already edited. No BFF contract change was needed
(`ingress.compiled` / `ingress.publish` / `ingress.snapshots` already existed).

---

## 6. Feature 3 — workload mTLS + traffic policy

Implemented in B03-owned paths:

- `packages/capabilities/src/middleware.ts`: `circuitBreaker` (Traefik expression grammar
  validation, `traefikMin: 3.3`) and a service-placement `timeout` kind with
  `renderServiceTransport` / `serviceTransportName`; `renderMiddleware` refuses service
  placements and the preview shows them correctly.
- `packages/capabilities/src/ingress.ts` + the Traefik merge: timeout is a
  `http.serversTransport` (singular in the final Traefik document), attached to the
  route's load balancer (and to each weighted member when a split is used).
- `apps/api/shared/src/core/modules/platform-ingress/services/workload-traffic-policy.ts`:
  pure capability planner. Edge mTLS is enforceable only with a mounted client CA;
  workload mTLS is enforceable only on Kubernetes with workload cert material; Docker,
  Swarm, Nomad and Compose report it **unsupported**; `assertTrafficPolicyClaimable`
  returns the refusal a caller must surface.
- `traffic-policy-report.ts` + `traffic_policy_reports` (0127): the honest per-scope,
  per-runtime report.
- Fleet publish resolves the service group's effective `network.stance` and
  `network.mutualTls` (lineage + env + enforced, mirroring the runtime resolver), writes
  the reports first, and **refuses the publish** when a mutual-TLS claim cannot be
  enforced. `network.stance = deny-all` is reported as the ingress-wide default deny;
  `allow-inside` is never claimed as mTLS/east-west isolation.
- Dashboard middleware forms are schema-driven from `configSchema`, so `timeout` and
  `circuitBreaker` appear without a page edit.

Integration snippets: §1.1 (`traffic_policy_reports` ownership). The fleet schema barrel
is B03-owned and already edited.

**Honest limitation:** no provisioning plane here mounts a client CA into Traefik or
injects workload certificates, so `mutualTls = true` currently refuses publication on
Docker/Swarm (and on Kubernetes without material) rather than silently allowing
unauthenticated traffic. When such material exists, `traefikTrafficPolicyDocument` is the
pure fragment emitter a future provisioning plane can call; today it has no production
caller, and the enforced behaviour is the **refusal + report**. A settings change to
`network.mutualTls` takes effect on the next publish or rollback: an already-live lane
document is not revoked by the settings write itself (that hook belongs to the project
settings service, outside B03).

---

## 7. Validation commands (targeted; no repo-wide gates)

```bash
# Schema order + types
cd packages/nest/schema && bun --bun vitest run src/__tests__/global-migrations.spec.ts
cd packages/nest/schema && bun run type-check        # ownership spec passes once §1.1 is applied

# Feature 1
cd apps/api/tier/node-agent && bun --bun vitest run src/network/egress src/modules/mesh/controllers/egress.controller.spec.ts
cd apps/api/tier/runtime && bun --bun vitest run src/modules/runners
cd apps/api/shared && bun --bun vitest run src/core/modules/egress
cd packages/docker && bun --bun vitest run src/engine/networking
cd packages/contracts/node-agent && bun run type-check

# Feature 2
cd packages/capabilities && bun --bun vitest run src/ingress.spec.ts
cd apps/api/tier/fleet && bun --bun vitest run src/modules/ingress
cd apps/api/shared && bun --bun vitest run src/core/modules/traefik

# Feature 3
cd packages/capabilities && bun --bun vitest run src/middleware.spec.ts
cd apps/api/shared && bun --bun vitest run src/core/modules/platform-ingress/services/workload-traffic-policy.spec.ts src/core/modules/platform-ingress/services/traffic-policy-report.spec.ts
```

## 8. What is enforced per runtime (honest matrix)

| Concern                                     | Docker (standalone)                                                                                                                                                       | Swarm                                                                                                | Kubernetes / Nomad / Compose                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `none`                                      | internal bridge + no platform attachment + real DROP chain                                                                                                                | internal overlay + no platform attachment + real DROP chain                                          | **refused by the runtime-runner registry** (`static`/`none` cannot be honoured)                   |
| `static`                                    | per-task `DOCKER-USER` jumps on the workload's own bridge; allow established/boundary/DNS/destinations; DROP rest (no project-wide sibling boundary on standalone Docker) | per-task jumps on the shared project overlay; allow established/boundary/DNS/destinations; DROP rest | **refused by the runtime-runner registry**                                                        |
| `platform`                                  | NAT egress only (single-host install has no shared project overlay to cross-isolate)                                                                                      | NAT egress + NEW connections to the shared platform subnet dropped (cross-project isolation)         | `platform` deploys, but no host firewall is installed (documented, not claimed)                   |
| fail closed                                 | no agent/iptables/EPERM/pending → deployment fails                                                                                                                        | same                                                                                                 | `static`/`none` refused before the runner starts                                                  |
| edge rate limit/retry/timeout/IP allow-list | rendered through published chains → Traefik                                                                                                                               | same                                                                                                 | same (same Traefik dataplane)                                                                     |
| public ingress                              | merged lane documents, static routes win                                                                                                                                  | same                                                                                                 | same                                                                                              |
| `mutualTls`                                 | **unsupported** → publish refused + report                                                                                                                                | **unsupported** → publish refused + report                                                           | workload mTLS only with workload cert material (not provisioned here); otherwise refused + report |
| `stance = deny-all`                         | reported as Traefik default deny; unmatched ingress is refused                                                                                                            | same                                                                                                 | same                                                                                              |
| UDP ingress                                 | unsupported by the lane dataplane; published UDP routers are dropped with a warning                                                                                       | same                                                                                                 | same                                                                                              |

## 9. Remaining follow-ups (not B03-owned files)

- **Settings-change hook for mTLS:** writing `network.mutualTls=true` on a live boundary
  must deactivate the affected env's `ingress_lane_publications` (or force a republish).
  B03 enforces the setting at publish time and records the refusal; the settings service
  is outside B03 ownership.
- **Read surface for `traffic_policy_reports`:** the table is written, but no API/dashboard
  screen reads it yet. Add a fleet read when the network screen lands.
- **`docs/ORPC-TYPE-CONTRACTS.md`:** add the new `node.egress` procedure when the contract
  documentation is next regenerated.
- **Retention:** old `ingress_lane_publications` (inactive) and
  `workload_egress_enforcements` rows have no pruning job yet.
- **Operational note — `none` on an existing project overlay:** switching a project that
  already has a non-internal `deployer-<projectId>` overlay to `none` is refused by
  `ensureOverlay` until the old network is removed. This is fail-closed and intentional;
  the operator must delete the old overlay (no workloads attached) before switching.
- **Dashboard "Live" vs merged:** `compiled` reports the active snapshot's routers; a
  router the merge drops later (reserved host, static-route overlap, disabled entrypoint)
  is not distinguished. The merge warnings are logged; a future `compiled` response should
  include the effective router set.
