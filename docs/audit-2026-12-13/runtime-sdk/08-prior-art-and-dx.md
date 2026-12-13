# 08 — Prior art and developer experience

> **Status:** findings from the docs, published site and app-contract audit. The
> point of this page is to stop the initiative from re-inventing a concept the
> repo already has, and to make the app-author journey coherent.

## 1. Prior-art map

| Idea | Where | Status | Verdict |
| --- | --- | --- | --- |
| `@deployer/sdk` is the typed **BFF** client | `docs/architecture/40-typescript-sdk.md:11-20` | Shipped | **Adopt** its error/redaction/`waitFor`/SSE patterns; do not reuse the name or surface |
| CLI as a thin client over contracts | `docs/architecture/11-cli-as-a-client.md:18-24` | Shipped | **Adopt** "client, never a second implementation" |
| MCP two-phase writes | `docs/architecture/30-mcp-server.md:9-24` | Shipped | **Adopt** plan→approve for dangerous runtime calls |
| Generated public API reference | `apps/doc/content/docs/reference/api.mdx:7-13` | Shipped | **Adopt** generation + drift gate; no hand-written spec |
| Scoped API keys with a permission ceiling | `docs/RELEASE-NOTE-2026-11-18-api-keys-invites.md:5-11` | Shipped | **Adopt** the ceiling model for workload tokens |
| Service principals + actor claim | `docs/audit-2026-10-25/authz-authn-design.md:84,798-800` | Planned | **Adopt and extend** to workloads; no parallel authz model |
| OIDC workload identity (C09) | `docs/feature-wave/C00-roadmap.md:34` | Planned | **Align** the runtime token with C09 |
| Two unix doors, mode as boundary | `docs/qa/node-agent/security.md:9-17` | Shipped | **Adopt** mode + allowlist; **new volume** for the app socket |
| Agent-as-broker | `docs/qa/node-agent/api-design.md:49-63` | Shipped | **Adopt** broker shape; **retire** per-caller redirect |
| Compose service-name discovery | `docs/architecture/26-deployment-execution.md:263-273` | Shipped | **Adopt** name-based discovery as the baseline |
| `.internal` cross-node DNS plan | `docs/qa/platform-direction/mesh-data-layer.md:41-45` | Planned, stale | **Decide or retire**; code uses a different alias |
| One-shot scheduled workloads | `docs/architecture/scheduled-workloads.md:1-12` | Shipped, no BFF surface | **Adopt** the runner; an app-callable schedule API is new |
| Deploy-time sidecars (≤8) | `docs/architecture/29-real-business-capability-plan.md:134-138` | Shipped, compose-only | **Scope out of v1**; say "compose path only" |
| Storage binding env contract | `docs/feature-wave/B06-storage-notes.md:25-48` | Shipped | **Adopt** as the env-carried binding precedent |
| Flags evaluator | `docs/feature-wave/B10-flags-integration.md:223-225` | Shipped admin-only | **Adopt** evaluator; wiring to apps is new |
| `/metrics` is operator-authenticated | `docs/architecture/34-platform-metrics.md:22-32` | Shipped | **Do not widen** to workloads without a new contract |
| Per-workload egress trust boundary | `docs/architecture/30-trust-boundary.md:1-18` | Shipped | **Adopt** as the framing for what the socket may reach |
| Parent-owned child containers | `docs/mesh/mesh-orchestration-startup-model.md:58-72` | Superseded by Swarm | **Retire**; do not resurrect |

### 1.1 Duplications to resolve

- **SDK status is triple-sourced:** "publishable, 36 tests" in the December
  feature wave, `FEAT-085` still todo in the October roadmap, and the current
  code shows `@deployer/sdk` cannot publish because `@deployer/bff-contracts` is
  private and its import entry points at raw `.ts`
  (`packages/contracts/bff/package.json:4,10-16`). The audit's truth:
  **unpublishable today**.
- **Discovery is claimed both shipped and unimplemented.** The code uses the
  compose alias `deployer-<serviceId[:12]>-<env[:12]>`
  (`swarm-runner.helpers.ts:56-84`), while the docs describe a reversed
  `.internal` name. Decide one and publish it.
- **The architecture index is stale:** `docs/architecture/README.md:13-48` lists
  ~28 of 98 files and omits `40-typescript-sdk.md` and
  `26-deployment-execution.md`. A new SDK page added without fixing the index is
  undiscoverable.

## 2. The app-author journey today

| Topic | Documented | What the docs say | What the code does | Gap |
| --- | --- | --- | --- | --- |
| Injected env | Partial | A binding injects one variable "under the name you chose" | Workload env = stored env + storage bindings only; no `PORT`, no `NODE_ENV`, no platform identity | Nothing tells an app what the platform injects by itself |
| Service DNS | Partial | "provider's path reversed … `orders.partners.northwind.internal`" | Swarm alias `deployer-<svc12>-<env12>` | Docs contradict code; no client snippet |
| Config/secrets | Partial | Secrets are plain readable variables; managers "Planned" | Secret refs mount as env/files at deploy | No file-vs-env format; no rotation story |
| Logs/telemetry | Partial | Per-service logs and probe history; streams via the **BFF SDK** | App can emit stdout and `/metrics`; cannot read its own history | No stdout contract, levels or trace propagation |
| Health/restart | Model only | Probe kinds; crashes restart "according to its restart setting" | Defaults `/health`, 30s interval, 10s timeout, 3 retries, start 0 | The required `/health` contract is undocumented |
| Build/run | Partial | Ports "declared or detected" | No `PORT` is injected; the probe uses the saved port | The flagship sample assumes `PORT ?? 3000` and has no `/health` |

**Concrete trap:** `samples/api-sample` reads `process.env.PORT ?? 3000` and has
no `/health` route (`samples/api-sample/src/main.ts:6`; zero matches for
`/health`). Deployer injects no `PORT` and probes `/health` on the saved port.
The sample would deploy and fail its probe. The runtime SDK docs must prevent
this class of bug, not just document the API.

## 3. Operational contract for SDK-less use

The platform must inject an explicit, stable environment. Proposed additions:

| Variable | Purpose | Notes |
| --- | --- | --- |
| `DEPLOYER_PLATFORM=deployer` | Presence sentinel | Cheap, greppable |
| `DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock` | Socket path | **Presence of this var is the contract**; do not hardcode the path in client code |
| `DEPLOYER_RUNTIME_TOKEN` | Bearer for raw calls | v1; token-file upgrade path later |
| `DEPLOYER_SERVICE_ID` / `DEPLOYER_PROJECT_ID` / `DEPLOYER_ENVIRONMENT` | Identity without a call | Makes `whoami` optional and log correlation possible |
| `DEPLOYER_RUNTIME_PROTOCOL=1` | Declared major | Assert before dialling |

Detection rule to document verbatim: *if `DEPLOYER_RUNTIME_SOCKET` is set, the
platform is present; dial that path. If it is unset, you are not on Deployer.*

### 3.1 Socket placement

Do **not** put the runtime socket in `/run/deployer-node`. That is the agent's
own volume (`deployer-node-agent-run`), containing `agent.sock` mode `0660` with
`verify = () => true` and an allowlisted router
(`packages/node/agent-container/src/agent-container.ts:24-40`). Use a separate
volume and directory:

```
deployer-node-runtime  →  /run/deployer-runtime
                            └── runtime.sock  (0660)
```

- The runtime token is the primary credential; file mode is the second boundary.
- Named volumes are node-local, so a swarm task can land on a node without the
  volume. Provision per node, and make the SDK distinguish "socket missing"
  (`RUNTIME_UNAVAILABLE`) from `EACCES`/`ECONNREFUSED`.
- `egress=none` workloads are kept off the platform overlay
  (`swarm-runtime-runner.service.ts:826-829`), so a **volume-mounted socket is
  the only control plane that reaches them**. Say so; it is a selling point.

### 3.2 Local development

- If `DEPLOYER_RUNTIME_SOCKET` is unset, `client.isAvailable()` is `false` and
  `connect()` throws `PlatformAbsentError`. Never silently no-op.
- Ship the fake agent for tests and for `deployer dev`; the same fake agent
  serves the conformance vectors.
- A developer should be able to run the quickstart locally with the fake agent
  and the same code path as production.

### 3.3 Failure modes to document

- Missing env is not validated at deploy and can crash-loop
  (`release-diagnosis.ts:532-545`).
- An unresolvable `secret://` fails the deploy; it never substitutes empty
  (`deployment.service.ts:7263-7276`).
- A wrong sibling name is an app-local `ENOTFOUND` while the platform reports
  `route_failed` (`release-diagnosis.ts:767`).
- No hot reload: env/config edits need a redeploy
  (`deployment-redeploy-status.service.ts:58-76`).
- The filesystem outside `deployer-storage-<serviceId>` is ephemeral
  (`swarm-runner.helpers.ts:250-270`).

## 4. Docs set and conventions

Published docs live in `apps/doc/content/docs/`; the full page list is in
[04-typescript-sdk §11](./04-typescript-sdk.md). Conventions:

- front-matter is exactly `title` / `description` / `order`;
- nav is a per-directory `meta.json` with an explicit `pages` array;
- kebab-case filenames, no numeric prefixes;
- second person, present tense;
- `<DocCallout tone="warning" title="Planned">` for unshipped work;
- absolute `/docs/...` cross-links, no relative links;
- pages end with a `## Next` list;
- reference pages are tables; concepts explain; guides walk through.

**Component constraint:** the docs app has `DocCallout`, `DocCard/Grid`,
`DocStepFlow`, `DocChecklist`, `Mermaid`, `DocChart` — **no Tabs, Steps or
Accordion**. Do not design tabbed multi-language code blocks; use per-language
pages or sequential headings.

**Do not rename `guides/sdk.mdx` yet.** `apps/doc/next.config.ts` has no
`redirects()`; only trailing-slash redirects exist (`apps/doc/serve.ts:33-52`).
Retitle in place now; land redirect infrastructure before any move.

`llms-full.txt` is generated at build (`apps/doc/src/app/llms-full.txt/route.ts:8-15`)
and will pick up new pages automatically; titles matter.

## 5. Examples

| # | Path | Shape | Proves |
| --- | --- | --- | --- |
| 1 | `examples/runtime-quickstart` | Bun, no framework, ~40 lines | install → `whoami` → `config.all` → `logs.stream` → `close()` |
| 2 | `examples/express-web` | Node 20 + Express + Dockerfile | serves `/health`, no `PORT` assumption, requests identity |
| 3 | `examples/bun-worker` | Bun worker, no HTTP | `jobs.enqueue`, `schedules.list`, idempotency, retry |
| 4 | `examples/raw-protocol` | zero deps: `node:http` + `socketPath`, plus `curl` | **the SDK-less promise**; runs in CI with no SDK import |
| 5 | `examples/peer-discovery` | any TS | `resolve`, `waitFor`, retry against a flapping peer |
| 6 | adapt `samples/api-sample` | NestJS + oRPC + OTel | realistic app; **must gain `/health` and drop `process.env.PORT ?? 3000`** |

Example 4 should be the same fixture the raw-protocol CI job runs, so the docs
example cannot rot.

## 6. Naming and positioning

| Name | Decision | Why |
| --- | --- | --- |
| **Product / section** | **Runtime API** | "Runtime" is unused for app-facing things |
| **Client package** | `@deployer/runtime-sdk` | Unambiguous against `@deployer/sdk`; "app-sdk" is vaguer |
| **Contract package** | `@deployer/runtime-app-contracts` | The oRPC router contract shared by agent and SDK |
| **Protocol package** | `@deployer/runtime-protocol` | OpenAPI/JSON Schema/vectors; the SDK-less promise needs a spec outside the SDK |
| **Transport package** | `@deployer/effect-unix` | Reusable NestJS Unix transport |
| `@deployer/sdk` | Keep; retitle its docs page "BFF client" | It is the operator/control-plane HTTP client |
| `@deployer/orpc-utils` | Leave internal; never mention in app docs | Contract builder, not a client |
| `@deployer/capabilities` | **Do not use "capability" for app features** | It is the platform settings vocabulary; "capability" also means a lane model |
| `@deployer/supervision` | Reserve for platform infrastructure | App process control is "processes", not "supervision" |
| "door" | Avoid in app docs | Five prior meanings (agent service/admin, ingress lane, firewall, mesh, edge) |

One-line positioning: *"`@deployer/sdk` drives Deployer.
`@deployer/runtime-sdk` is how the app you deployed talks back."*

## 7. Top DX risks

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | Two packages, one word "SDK"; developers install the BFF client on the server | Retitle the BFF page in place, add a decision table to both pages, say "not for control-plane work" first |
| R2 | "Capability" collides with `@deployer/capabilities` | Ban it in app docs; use "runtime feature"; glossary disambiguation |
| R3 | Runtime socket placed in `/run/deployer-node` exposes `agent.sock` | Separate volume + directory; document as a security property |
| R4 | Bearer token in env leaks via `docker inspect`, crash dumps, child processes | Ship env in v1, token file in v1.1; redact every error/log |
| R5 | Node-local volume + multi-node swarm → app lands where the socket isn't | Per-node provisioning; typed `RUNTIME_UNAVAILABLE`; troubleshooting page |
| R6 | Undocumented `/health` + no-`PORT` contract breaks first deploys | Add an "app contract" page; fix `samples/api-sample` before promoting it |
| R7 | Docs promise DNS names the platform does not generate | Publish the actual alias map; mark the stale `.internal` plan superseded or implement it |
| R8 | "SDK-less works too" rots | One raw fixture reused as doc example and CI job; normative protocol page |
| R9 | Local dev cliff — SDK hard-fails off-platform and devs wrap it in `try/catch` | `isAvailable()` + fake agent + `deployer dev`; name the env var in the error |
| R10 | Two sources of truth (`docs/*.md` vs published pages) diverge | Published page normative for app authors; `docs/architecture/*` for internals; cross-link both ways; fix the stale index |

## 8. Evidence index

- BFF SDK: `docs/architecture/40-typescript-sdk.md:11-20,404`.
- SDK publish blocker: `packages/contracts/bff/package.json:4,10-16`.
- Agent run volume: `packages/node/agent-container/src/agent-container.ts:24-40`.
- Tier mounts: `apps/api/tier/orchestrator/src/modules/provisioning/services-tier-provisioner.service.ts:690-699`.
- Workload env: `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts:963-971`.
- Storage env names: `.../deployment/storage/buckets/storage-binding-env.ts:25-34`.
- Swarm alias: `.../runners/swarm/swarm-runner.helpers.ts:56-84`.
- Health defaults: `.../deployment/services/deployment-execution-workflow.service.ts:110-118`.
- No hot reload: `.../deployment/deployment-redeploy-status.service.ts:58-76`.
- `egress=none` off-overlay: `.../runners/swarm/swarm-runtime-runner.service.ts:826-829`.
- Samples: `samples/api-sample/src/main.ts:6`.
- Docs conventions: `apps/doc/content/docs/meta.json`,
  `apps/doc/src/mdx-components.tsx:87-110`, `apps/doc/serve.ts:33-52`.
- Stale architecture index: `docs/architecture/README.md:13-48`.
