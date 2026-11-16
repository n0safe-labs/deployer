# api — cutover history: what blocked web, and why the monolith is gone

> Compiled 2026-10-15 from 10 parallel audits (BFF, 5 services, web linkage,
> contracts, DB/schema, infra/networking, auth, tests, monolith surface, docs).
> Every claim below was verified against source at audit time. Items marked
> **UNVERIFIED** could not be confirmed without running a stack.
>
> **2026-11-16 (`DOC-013`) — this is now a history document.** The cutover is
> finished: the monolith was deleted on 2026-10-27, `apps/api-services/` was
> renamed to `apps/api/`, and the tier (`bff`, `services/*`, `shared`) is the only
> backend. Paths in sections 1-4 that say `apps/api-services/...` are git history;
> paths that say `apps/api/...` pointing at the monolith are history too. The
> current topology is `docs/qa/api/topology.md`.

## Current state (2026-11-16)

| Question | Answer |
|---|---|
| Is the backend migrated? | **Yes.** One backend at `apps/api/{bff,services/{fleet,health,identity,project,runtime},shared}`. |
| What is the ingress switch? | `DEPLOYER_API_TARGET=svc-bff`, written by setup's tier provisioner, read by the Traefik supervisor and platform self-resolver. `platformIngressApiBackend` / `DEPLOYER_INGRESS_BACKEND` were deleted; grep over `apps/` and `packages/` returns no source hits. |
| Can web link to the BFF? | **Yes** — and it does; the 18 service namespaces are still used directly by screens (the `bff.*` screen procedures are consumed sparingly). |
| Is there a production image? | **Yes**, six tier images (`build-svc-*` in `infra/docker/compose/docker-compose.prod.yml`) built and pulled by compose; nothing builds the API on the VPS. **No workflow publishes them** — `.github/workflows/ci.yml` states it never pushes images, so a release registry job is still missing. |
| Can `apps/api` be deleted? | **Done** 2026-10-27. |

Counts, with the measurement method stated (the previous document mixed these):

- **Test files** (not executed tests), re-measured 2026-11-16: 323 `*.spec.ts`
  under `apps/api`, 107 `*.spec.*`/`*.test.*` files under `apps/web/src`.
- **Type errors**: the last full recorded measurement is 2026-10-25 (§0):
  239 → 19, all in spec mocks, 0 production. The earlier "0 errors across 10
  projects" was **false** and is retracted; no full-repo re-measurement is claimed
  here. See `DOC-037` for the audit-wide reconciliation.
- **Setup tests**: 152 pass after the tier provisioner became the only path
  (`docs/audit-2026-10-25/ROADMAP.md`, 2026-10-27 entry).

## Audit-time answers (2026-10-15/16, preserved)

| Question | Answer then |
|---|---|
| Is the backend migrated? | Functionally: 360 procedures declared, 339 implemented, 1615 tests green across 7 suites (re-measured 2026-10-25). 19 spec-mock type errors. |
| Can web link to the BFF today? | Yes — done for dev. The services profile runs `web-dev` against the BFF. |
| Is there a production image for the BFF/services? | Blocker 3 was resolved: `Dockerfile.api.prod` parameterised with `PRUNE_SCOPE`/`APP_DIR`. |
| Is the ingress able to target the BFF? | Yes: setup schedules `svc-bff` and retargets the ingress. |
| Can `apps/api` be deleted? | After the operator flip; blockers 1-5, 7 resolved. |

---

## 0a. Blocker 3 — what it actually took

The doc said "no BFF/services image for prod". The real cause was three layers deep, and
each layer hid the next:

1. **`Dockerfile.api.prod` hardcoded the monolith** — `turbo prune @deployer/api`,
   `--filter=@deployer/api...`, `/app/apps/api/dist`, `--cwd=apps/api`. Parameterised with
   two build args (`PRUNE_SCOPE`, `APP_DIR`). Defaults reproduce the old behaviour exactly.
2. **The build failed on `@deployer/nest-swarm`**, which could not resolve
   `@deployer/nest-docker/services/docker.service`. Root cause: `nest-docker` **never
   emitted `dist/types`** — its bundle failed with
   `error: No matching export in "src/docker-config.ts" for import "DockerConnectionConfig"`.
   `docker-config.ts` exports those as **types only**, but three files imported them as
   values (`DockerConnectionConfig`, `ScannerConfig`). `bun build` fails, the builder
   reports `AggregateError: Bundle failed` **with exit code 0 and no output**, so every
   downstream package silently lost its types. Fixed by making the imports `import type`.
3. **No app had a `build` or `prod` script except the monolith.** The BFF and all five
   services declared `main: dist/main.js` but nothing produced it, so even a successful
   image shipped an empty app directory. Added
   `build: bun build src/main.ts --target=bun --outdir=dist --packages=external` and
   `prod: bun --bun dist/main.js` to all six. `--packages=external` is correct here: these
   are applications, not libraries — the pruned `node_modules` is the dependency graph.

Also fixed: `class-transformer`, an OPTIONAL PEER of `@nestjs/common`, was unresolvable.
It is not imported by any workspace source, so it is marked `external` in
`packages/nest/docker/pkg-build.config.ts` rather than added as a false runtime dependency.

---

## 0b. Blocker 4 — the ingress switch (superseded 2026-10-26)

The original plan created a second BFF, `deployer-bff`, through a `BffServiceProvisioner`
and a `provision_api` setup step, and chose the ingress backend with
`DEPLOYER_INGRESS_BACKEND=bff`. That was removed: in the microservices tier setup already
schedules `svc-bff` (`ServicesTierProvisioner`) and retargets the ingress to it, so the same
application ran twice. `deployer-bff` was also crash-looping, because its spec mounted
nothing (no Docker socket, node database volume, traefik-config volume or mesh agent socket).
Nothing dialled it: `platformIngressApiBackend` had no callers outside tests.

`svc-bff` is now the only BFF. Removed together: the step, `BffServiceProvisioner` and its
export, `PLATFORM_BFF_BASE_NAME`, `platformBffServiceName`, `platformIngressApiBackend`.

**Verified 2026-11-16 (`DOC-013`):** none of those names exists in source. A
`grep -rn "platformIngressApiBackend|DEPLOYER_INGRESS_BACKEND" apps packages`
returns no hits, and `platform-names.ts` no longer exports the backend helper.
The live switch is `DEPLOYER_API_TARGET` (`packages/config/env/src/index.ts:255`),
written as `svc-bff` by `services-tier-provisioner.service.ts:390-393` and read by
`traefik.supervisor.ts` and `platform-self-resolver.ts:27`. Setup has exactly one
topology (`docs/qa/api/topology.md`); the code/deletion half of this item is
therefore complete and there is nothing left to document beyond this note.

### The overlay attach failure — root cause found

The wizard then failed at a different step:

```
Cannot reach the platform overlay deployer-platform-overlay — this container could not be
attached within 60s. Engine said: (HTTP code 500) … context deadline exceeded
```

Two independent causes, both fixed:

**1. The swarm advertised loopback.** `swarmInitOptions()` fell back to `127.0.0.1` when
no mesh address existed, with a comment arguing that was "the right fallback, not a bug".
It is a bug for the DATA PATH: a swarm node advertises one address used for both the
control plane (2377) and VXLAN (4789), so every overlay task on that node tunnels to
loopback and the sandbox join never converges. Measured: `docker node inspect self` →
`Addr: 127.0.0.1`. Now `resolveSwarmNodeAddress()` picks the default-route interface
address (with a `DEPLOYER_SWARM_ADVERTISE_ADDR` override that refuses loopback), and
`DataPathAddr` is always set.

**2. A corrupt VXLAN datapath in dockerd.** Even with a correct address, attaches failed
with, in the manager log:

```
subnet sandbox join failed for "10.0.1.0/24": error creating vxlan interface: file exists
```

`ip link show type vxlan` → **0 devices**; no namespace held the address; no subnet
overlap. Docker believed a device existed that was unreachable through any interface, so
no amount of polling could clear it — which is why the retry loop burned its full 60s and
failed the handover. Proof it was the datapath and not the subnet: an overlay on
`10.42.0.0/24` attached fine while `10.0.1.0/24` did not, and the same subnet attached
once the stale datapath was dropped.

`connectSelfToOverlay()` now detects this class of engine error (`vxlan` / `file exists` /
`context deadline exceeded`), recreates the overlay **once**, and retries. Once only: a
freshly created network that still cannot be joined means the engine is unhealthy, and
looping would just delay an accurate error.

Verified in place: `docker run --network deployer-platform-overlay` → `ATTACH_OK`, and a
swarm service on that overlay reaches `Running`.






---

## 0. Type-check debt — measured and cleared 2026-10-25 (last full record)

The "0 errors across 10 projects" claim was **false** when re-measured. This table
is the last full-repo measurement; it has not been re-run since, so do not read
"Now 0" as a current gate result. Run `bun run check` to re-measure before
quoting it.

| Project | Errors before | Now | Notes |
|---|---|---|---|
| `bff` | **68** | **0** | |
| `shared` | 52 | 7 | all spec mocks |
| `services/runtime` | 47 | 11 | all spec mocks |
| `services/fleet` | 25 | 1 | all spec mocks |
| `services/project` | 21 | **0** | |
| `services/identity` | 13 | **0** | |
| `services/health` | 13 | **0** | |
| **Total** | **239** | **19** | **0 production** |

**The 68 in `bff` came from two defects in the `shared` copy that the monolith did not
have.** Both are now fixed:

1. `shared/src/core/orpc/context.ts` declared the oRPC context augmentation as
   `type DefaultInitialContext = {…}`. A `type` alias is a NEW declaration, so inside a
   `declare module` block it is `TS2300: Duplicate identifier` — and TypeScript then
   **discards the augmentation entirely**, leaving every `context.auth` typed against the
   unaugmented default. `interface` merges, which is the only form module augmentation
   supports. The monolith always used `interface`.
2. `publicAccess()` narrowed its context with `.$context<ORPCContextWithAuthOnly>()`. A
   middleware that only calls `next({ context })` must not constrain what it accepts: the
   declaration is enforced on the RECEIVER, so any procedure whose initial context is a
   union (what `implement()` infers in the BFF, composing setup+test+template) failed to
   accept it.

**Production errors fixed (15 → 0):**

| File | Fix |
|---|---|
| `base-mesh.service.ts` (3) | `mesh.publish` is typed to the contract's OUTPUT schema but receives a transport envelope. Added the same boundary cast `publishEntityChange` already used. **These 3 also exist in the monolith** at identical line numbers — pre-existing, now fixed in both trees' source. |
| `deployment-mesh-handler-registrar.service.ts` (1) | Built a filter literal with plain `string` for `status`/`environment`, but the contract types them as enums. Now validated with `deploymentStatusSchema` / `deploymentEnvironmentSchema`, so an unknown value is dropped instead of widening the filter type. |
| `docker-runtime-activity-projector.service.ts` (8) | `isRecord(x) ? x : {}` widened `payload` to `{}`, so every `payload.foo` access failed. Annotated the local as `Record<string, unknown>`. |
| `docker-runtime-stream-orchestrator.service.ts` (1) | `new Set(query.sources)` where `sources` excludes `"unknown"` but `event.source` includes it. Keyed the set by `string`; an `"unknown"` source simply never matches, which is the intended behaviour. |
| 3 × `TS1484` | `GlobalDatabase` / `LocalDatabase` / `IContainerLinkResolver` used as values instead of `type` imports. |

**The remaining 19 are all test-mock shape errors** — one-method objects cast to full
service interfaces (`EnvService`, `SwarmClusterService`, `DockerService`,
`AdminPermissionsPlugin`, `GlobalDatabaseService`). The monolith has identical errors in
its copies of the same specs, so this is pre-existing repo-wide test-mock strictness, not
an api regression. Each is now a documented `as unknown as X` at the single
construction site rather than an implicit mismatch.

**Nothing here was a runtime defect.** All 1615 tests pass with these errors present,
which is precisely why they accumulated: `bun check --no-script` was not gating anything, and a
stale `tsbuildinfo` made the monolith look clean while it carried the same errors.


---

## 1. Current state — measured, not claimed

### 1.1 The BFF (`apps/api/bff`)

`src/screens/**` **does not exist** despite `apps/api/ARCHITECTURE.md:63` mandating it. Screens live in `src/modules/` + `src/domains/` — the doc is stale.

| Surface | Count | State |
|---|---|---|
| `bff.*` screen procedures | 7 | REAL, composed from 5 sources |
| `console.*` management | 6 | REAL |
| `setup.*` wizard | 11 | REAL (10) / 1 stub |
| `serviceSurface()` delegations | 315 | REAL — generated 1:1 forwarders |
| **Implemented total** | **339** | |
| `test.*` declared, not implemented | 5 | **404 at runtime** |
| `template.*` declared, not implemented | 16 | **404 at runtime** |
| **Declared total** | **360** | |

Delegation is real, not mock: each generated handler is `implement(X).handler(({input}) => this.client.Y(input))` against a typed `OpenAPILink` client.

**Stubs / hardcoded values in production handlers:**

| Location | What |
|---|---|
| `bff/src/domains/setup/controllers/setup.controller.ts:321` | `listPostSetupHints` returns literal `["scanning","notifications"]` |
| `bff/src/modules/dashboard/controllers/orchestration.controller.ts:112` | `system: { available: false, cpu: null, … }` always |
| `bff/src/modules/dashboard/controllers/orchestration.controller.ts:268` | `notificationCount: 0` |
| `bff/src/modules/dashboard/controllers/orchestration.controller.ts:76,288` | `.catch(() => [])` / `.catch(() => ({…}))` — swallowed failures, unreported |
| `svc-project/src/modules/project/controllers/project.controller.ts:385` | `refreshEnvironmentStatus` throws `NotImplementedException` |

**Dead code:** `HealthClient`, `FleetClient`, `AnalyticsClient` are provided but injected nowhere; `health.client.ts:24` also constructs a registry as a module-load side effect.

### 1.2 The five services

| | identity | project | runtime | fleet | health |
|---|---|---|---|---|---|
| Domain folders | 4 | 4 | 4 | 6 | 1 |
| `@Implement` handlers | 34 | 69 | 85 | 92 | 2 |
| Unit specs | 3 | 8 | 30 | 17 | 1 |
| **E2E specs** | 1 | **0** | 2 | 1 | **0** |
| Stubs | 0 (1 dead URL) | **1** | 0 (1 aliased preview) | 1 placeholder | 1 (`supervisors: []`) |
| Own-contract-only | ✅ | ❌ 1 file | ✅ | ❌ 7 files | ✅ |
| Cross-service source import | none | none | none | none | none |

**Structure deviations (all five):** none has the mandated `src/app.config.ts`, local `src/config/`, `nest-cli.json`, `scripts/build.ts`, `scripts/entrypoint.dev.ts`, `dto/`, or `*.errors.ts`. No service has a `pkg-build.config.ts` — they run from source (`start: bun --bun src/main.ts`).

**Verified breakage:** `svc-project/src/modules/project/project.module.ts:2` and `module/service/service.module.ts:2` import `"../../core/modules/database/database.module"` — that path does not exist (`src/core/` is absent). Every sibling uses the `@/core/...` alias. **This is a live dangling import.**

### 1.3 Contracts

- Per-service contract coverage is **complete**: every controller's `@Implement` has a matching contract.
- `servicePreviewTopology` is mounted in the surface but has no web domain.
- Error declarations are **incomplete**: 26 of 30 `mesh.*` procedures declare no `.errors(...)`; whole modules omit them (`fleet/modules/nodes` 9/11, `fleet/modules/cluster` 6/15 streams, `github` 3/15, `runtime` `uploadBundle`).
- Duplicate definitions exist: `entities/setup/{state,node,initialize}.schema.ts` shadow `entities/setup/index.ts` with **different enum members** and are imported by nothing (dead + divergent).
- `scripts/check-service-surface-parity.py` exists but **is invoked by nothing** — no CI, no script, no hook. Its "fails the build if the two diverge" claim is false today.

### 1.4 Database

- One Postgres, one schema package (`@deployer/nest-schema`), **92 global tables**, 40 migrations; 6 SQLite local tables, 13 migrations.
- Ownership is real and enforced: 91 registry entries + `SHARED_TABLES` (8) + `INFRASTRUCTURE_TABLES` (1), checked by a 12-test spec **and** an ESLint rule (`deployer-schema/boundary`) that reads the registry from disk at lint time. **0 violations across all 5 services.**
- `TableOwner` includes a `"monolith"` member assigned to **zero tables** — dead union member.
- **Stale mirror to remove:** `apps/api/src/config/drizzle/global/migrations/` duplicates the package's 39 files but its journal stops at `0037` while the package has `0038`. Three call sites in `shared/` walk relative paths to it.

### 1.5 Tests

Two audit-time numbers disagreed (663 vs 671). Resolution: they counted different
suites, and neither recorded `shared`. The accounting used from 2026-10-25 onward
is the one in the header of this document — **file counts with the path stated**,
not "tests green": 323 spec files under `apps/api` and 107 under `apps/web/src`
(re-measured 2026-11-16). Executed-test totals are only quoted with the command
and profile that produced them.

- `apps/api/shared` (79 spec files at audit time) has no recorded executed count in any doc.
- No skipped tests at audit time — nothing hidden behind `.skip`.
- The e2e gap was the real weakness: 5 e2e files total, almost none exercising a
  procedure over HTTP. The 2026-10-27 port added the `project`/`health` boot e2e,
  the BFF `module-contract-surfaces` e2e and the mesh unit specs
  (`docs/audit-2026-10-25/e2e-port-plan.md`).

### 1.6 Documentation contradictions

| # | Contradiction | Resolution |
|---|---|---|
| C-3 | Plan says services "not done"; another doc counts all 6 built | Plan checkboxes were never updated |
| C-5 | Ports: docs say 3006–3009; code uses **3101–3105** | Code wins |
| C-8 | Doc says `apps/setup` deleted; it exists on disk | Doc is wrong |
| C-9 | Doc says `apps/api/src` emptied; it is intact (766 files) | Doc states a goal as done |
| C-7 | Test totals 671 vs 663 | Resolved 2026-11-16: they counted different suites; neither included `shared`. See §1.5 for the counting rule |

---

## 2. When can web link to the BFF?

### 2.1 The surprising part: **web source is already done**

- `apps/web` has **zero** imports of `@deployer/contracts-api` (the package does not exist).
- `@deployer/bff-contracts` is already a dependency (`apps/web/package.json:50`).
- `apps/web/src/lib/orpc/app-contract.ts` already mounts `bff`, `console`, `setup`, `test`, `template` + `serviceSurface()`.
- Only one origin changes: `apps/web/src/lib/orpc/index.ts:72-78` reads `API_URL` (SSR) / `NEXT_PUBLIC_API_URL` (browser).

**No web source rewrite is required.** The 18 service namespaces survive because the BFF serves the same paths.

### 2.2 Important caveat — screens are still composed in the browser

`apps/web/src/lib/orpc/app-contract.ts:19` documents the target: *"A screen asks for a screen (`orpc.bff.projectDetail`)"*. Reality:

```
orpc.bff.* / orpc.console.* call sites in apps/web/src: 1  (a comment)
orpc.project.* 42   orpc.docker.* 36   orpc.providers.* 31   orpc.mesh.* 27
```

The BFF's 7 orchestration procedures are **contracted and implemented but unconsumed**. The front still does its own fan-out and joining across the 18 service namespaces. Linking web to the BFF therefore works *immediately* but delivers **no architectural benefit yet** — the screens still know service topology. Adopting `orpc.bff.*` per screen is separate, incremental work.

### 2.3 The four deployment changes

| # | Change | File |
|---|---|---|
| 1 | Add a `web` service + include | `infra/docker/compose/docker-compose.services.dev.yml` (currently has **no** web include) |
| 2 | Point `API_URL` at `http://bff:3005` | `infra/docker/compose/common/web/docker-compose.config.dev.yml:31,38` |
| 3 | Set `NEXT_PUBLIC_API_URL` / port to the BFF and **rebuild** (`NEXT_PUBLIC_*` is inlined at build) | `.env`, prod compose |
| 4 | Add `NEXT_PUBLIC_APP_URL` / `APP_URL` to the `bff` service so Better Auth trusts the web origin | `common/api/docker-compose.config.services.yml` |

Plus one fix: `apps/web/package.json:15` hardcodes a `wait-port api:3001` fallback.

### 2.4 Auth — will it just work?

**Yes.** The BFF is already the sole session authority; `apps/api/shared/src/auth.ts` is the same Better Auth factory the monolith uses (diff: 2 import lines). Same cookie name (`better-auth.session_token`), same `/api/auth` base path, same plugin set.

Two conditions: `AUTH_SECRET`/`BETTER_AUTH_SECRET` must match between web and BFF (web decrypts the cookie locally via `getCookieCache`), and `TRUSTED_ORIGINS` must include the web origin (currently defaults to `http://localhost:3000`).

**Auth tables are owned by `identity`** in the registry (`table-ownership.ts:88-105`) even though the BFF writes them — a documented deliberate exception, but the registry does not model it.

---

## 3. When could `apps/api` be deleted? (it was — 2026-10-27)

Kept as history: this section listed the blockers as they stood on 2026-10-15.
The monolith and the conditions below are gone; blockers 1-3 and 5-7 were
resolved during the cutover.

### 3.1 Blockers, ordered

| # | Blocker | Evidence | Severity |
|---|---|---|---|
| **1** | **`mesh.*` + `meshResource.*` are delegated to `svc-fleet`, which does not host them.** Both delegation files call `clients.for("fleet", …)`. `MeshCoreModule` (which declares both controllers) is imported by `svc-runtime` and `shared` modules — **zero references in `svc-fleet`**. Every mesh call through the BFF 404s. | `mesh.delegation.ts:43`, `meshResource.delegation.ts:43`; grep `MeshCoreModule` in `services/fleet/` → none | **Critical** |
| **2** | **The BFF does not serve `/health/ready`** yet compose probes it for all six apps. `ServiceHealthModule` is imported by all five services and **not** by `BffModule`. The BFF stays unhealthy forever → any `depends_on: bff: service_healthy` is unsatisfiable. | `bff.module.ts` imports; `docker-compose.config.services.yml:82` | **Critical** |
| **3** | **No BFF/services image for prod.** Every image is `Dockerfile.app.dev` (dev-only). `Dockerfile.api.prod` hardcodes `turbo prune api`. In prod, setup schedules the **monolith** image. | `infra/docker/builder/api/Dockerfile.api.prod:39,57` | **Critical** |
| **4** | **No ingress → BFF.** Traefik's backend is `deployer-api` (`platform-names.ts`). Nothing in the shared ingress code references `bff` or `svc-*`. | `supervisors/platform/traefik-supervisor.service.ts` | High |
| **5** | **Boot coordination unwired.** `BootstrapModule` (migrations + seed + admin) and `SwarmInventoryModule` are imported by **nothing** in `api`. | grep → only own definitions | **RESOLVED** — both wired |
| **6** | **SSR not wired in the BFF.** `views/**` exists but no `RenderModule`, no `vite.config`, no `build:client`. `SsrAuthGuardMiddleware` is registered by **no module** → `/manage/*` would be unguarded once it renders. | grep `RenderModule` in api → 0 | High |
| **7** | **No OpenAPI/Scalar.** Monolith owns `openapi.ts`, `generate-openapi.ts`, `/openapi.json`, `/reference`. Absent in api. Breaks the devtools iframe. | grep → 0 hits | **RESOLVED** — `DocsModule` serves both |
| **8** | **Zero e2e for project/health**; the BFF contract test (Phase 8) never written — the one that would have caught blocker 1. | `phase-report.md:143` | Medium |
| **9** | **`configurator` service absent** though `ARCHITECTURE.md:22` lists it. | `services/` listing | Medium |
| **10** | Stale migration mirror + 3 relative-path walks in `shared/` that only work because `apps/api` exists. | `apps/api/src/config/drizzle/global/migrations/` | Medium |

### 3.2 Live references to delete/redirect

- `scripts/verify-mesh-master-decision.ts:12` — a real **code import** of `../apps/api/src/core/modules/swarm/services/swarm-join-grant.service`.
- `tooling/vitest/src/service.ts` borrows `apps/api/vitest.{global-setup,setup}.e2e.ts` as the e2e hooks for every service.
- `tooling/dependency-builder`, `scripts/check-di-graph.ts:21`, `analyze-cycle-cost.py`, `scripts/sync-api-vitest-aliases.py:37`, `knip.config.ts`, `.github/dependabot.yml:47`, `.github/workflows/deploy.yml:57`.
- Compose: `docker-compose.dev.yml`, `mesh-6.dev.yml` (×7 includes), `*.prod.yml`, `*.dev-supervised.yml`, `builder/api/*`.

### 3.3 Monolith size (what deletion actually removes)

| Area | Files (`.ts`/`.tsx`) |
|---|---|
| `core/**` | 402 |
| `modules/**` | 296 |
| `e2e/**` | 30 |
| root + cli + config + views | 38 |
| **Total** | **766** |

`api/shared/src/core/**` is **402 files** — the monolith's `core/` copied verbatim. The shared packages both trees import (`packages/**`) all survive.

---

## 4. Recommended sequence

**Phase A — unblock (blockers 1–3).** Point mesh delegation at a service that hosts `MeshCoreModule` (or import it into fleet); import `ServiceHealthModule` into `BffModule`; add a prod Dockerfile parameterised like `Dockerfile.app.dev`. *After this the split is deployable.*

**Phase B — link web.** The four compose/env changes from §2.3. Web links with no source rewrite. *After this web runs against the BFF.*

**Phase C — verify.** Write the Phase 8 BFF contract test (samples delegated procedures over HTTP) and an e2e each for `project` and `health`. This is what proves Phase A worked.

**Phase D — wire the rest.** Ingress → BFF (4), `BootstrapModule` + `SwarmInventoryModule` (5), SSR/`SsrAuthGuardMiddleware` (6), OpenAPI (7), the stale migration mirror (10).

**Phase E — delete.** Compose profiles, tooling references, then `apps/api/**`. Note it deletes 766 files while removing ~0 shared code — `packages/**` is untouched.

> **Do not skip Phase C.** Every blocker in §3.1 is invisible to the current test suite. Blocker 1 is a routing mismatch between two hand-maintained lists; the parity script that could catch that class of bug exists and is invoked by nothing.

---

## 5. Change log — 2026-10-16

### Blockers closed

| Blocker | Fix | Verified by |
|---|---|---|
| **1. mesh 404** — `mesh`/`meshResource` delegated to `svc-fleet`, but `MeshCoreModule` (which declares those controllers) was imported only by `runtime` and `shared`. | `MeshCoreModule` added to `FleetServiceModule`. Fleet owns `meshContract`, so fleet is where the delegation target must resolve. | fleet suite boots and passes 142/142 (the e2e boots the whole app graph, so DI resolution is proven, not inferred). |
| **2. BFF `/health/ready` 404** — `PreflightModule` bound `SERVICE_READINESS` but nothing served the route, while compose probes that exact path for all six apps. | `ServiceHealthModule` imported into `BffModule`. | BFF type-checks; route now has an owner. |
| **Web not in the services profile** — the profile proved the BFF served but never that the browser path worked. | `web-dev` added, `API_URL: http://bff:3005`, gated on `bff: service_healthy`. | compose YAML parses; 13 services, 0 duplicate keys. |
| **`@/` broken imports in `contracts-entities`** — 33 imports across 3 files pointed at `@/entities/...`, which resolves to nothing in a package. Fleet's suite failed at collection. | Rewritten to the package-absolute form. | fleet suite collects and passes. |

### Entities first — the domain layer

`svc-project` had **no domain layer at all**; its access policy was stated as a role list at **32 call sites**, and those lists named `"admin"` and `"developer"` — roles the permission builder does **not** define. The real vocabulary is `owner`/`maintainer`/`deployer`/`viewer`, so `allowedRoles.includes(role)` never matched:

> **Every non-owner collaborator was denied everything.** A `maintainer` could not read a project they had been invited to. The repository already mapped legacy rows to canonical names, so the stored data was right — only the comparison was wrong.

Now:

- `src/modules/project/domain/project.entity.ts` — a pure entity (no Nest, no Drizzle, no HTTP) exporting `projectRules`, the role vocabulary **derived from the contract schema** (`Collaborator["role"]`, so an undefined role cannot be written), and an access-LEVEL API (`"read" | "deploy" | "manage" | "admin"`) replacing the repeated role lists.
- `assertProjectAccess` takes a level and delegates; the 32 call sites became 13 `"read"` + 19 `"admin"`.
- Ownership rules moved in with it: deleting is the owner's alone (`maintainer` is defined as management *without* deletion, so it cannot be folded into an admin level), and the owner's membership cannot be edited, removed, or granted through the collaborator API.
- `project.entity.spec.ts` — 12 tests pinning the regression (including a test asserting `admin`/`developer` are *not* roles) plus the full access matrix.

### Two enabling fixes

Without these the entity could not throw, which is why the service layer had been throwing NestJS exceptions instead (a layering violation the architecture forbids):

1. **`AppError` now carries `httpStatus` and `orpcCode`**, derived from its `code` via one table. A domain error previously had nowhere to say "this is 404".
2. **The oRPC error interceptor maps `AppError`** alongside the NestJS and mesh branches, emitting the identical payload shape so clients still receive *defined* errors.

### Also fixed

- `svc-project` **could not boot**: `ProjectDomainModule` was never `export`ed (the class existed, so it type-checked in isolation but the root module's import failed), `ServiceModule` was not named `ServiceDomainModule`, and two module files imported `../../core/...`, a path that does not exist.
- `project-event.service.ts` declared its own `role` enum listing `admin`/`developer`, so the emitted event failed its own schema on every invite. Now uses `projectRoleSchema`.
- `database.module.spec.ts` stubbed the *package* module without `forRootAsync`, while its subject imports the app-local *wrapper* that calls it. The suite failed at **collection** with 927 tests never running — and vitest reported the file, not a test, so it looked like nothing was wrong. Every api suite is green now.
- The e2e fixture's enum columns (`builderId`, `providerId`) widened to `string`; `as const` restores the inference.

### Type-check: 41 → 0 in `apps/web`, 19 → 0 in `svc-runtime`

Most lingering type errors were **stale `dist`** in the contract packages, not real defects — rebuilding what they consume was the fix. That is a workflow hazard worth noting: `pkg-build` output is git-ignored, so a consumer can type-check against types that no longer match the source it just changed.

### Current verified state

| Suite | Files | Tests |
|---|---|---|
| `shared` | 79 | 932 |
| `bff` | 5 | 36 |
| `svc-identity` | 4 | 64 |
| `svc-project` | 9 | 139 |
| `svc-runtime` | 32 | 288 |
| `svc-fleet` | 18 | 142 |
| `svc-health` | 1 | 6 |
| **Total** | **148** | **1607** |

Type-check: **0 errors across 10 projects at that measurement (2026-10-16), retracted 2026-10-25 — see §0 for the real numbers.**

### Still outstanding

- Prod image for the BFF/services (blocker 3) and ingress → BFF (blocker 4).
- `BootstrapModule` + `SwarmInventoryModule` imported by nothing (blocker 5).
- SSR/`SsrAuthGuardMiddleware` unwired in the BFF (blocker 6).
- `scripts/check-service-surface-parity.py` is still invoked by nothing, which is why blocker 1 existed undetected.
- No domain layer yet in `svc-fleet`, `svc-runtime` or `svc-identity` beyond the two existing entities.

### Frontend — the same entity-first pass

The service side had the access policy restated at 32 call sites (and checking two roles that did not exist). The **frontend had the identical defect**:

| Duplication | Where |
|---|---|
| `role === 'admin' \|\| role === 'superAdmin'` written out | 5 call sites — two of them (`useCanManageNetwork`, `useIsPlatformAdmin`) byte-identical apart from a doc comment |
| Front-end policy modules | `use-is-admin.ts`, `use-can-manage-network.ts` — no shared access layer existed |

**Fixed:** `apps/web/src/lib/access/platform-role.rules.ts` (pure, no React/auth, unit-testable) + `platform-role.ts` (hooks). The five sites now call one rule.

**And a second inversion**, this one in `RequirePlatformRole`:

```ts
roles.indexOf(role) >= roles.indexOf(minimumRole)
```

`PLATFORM_ROLES` is ordered by **declaration** — `['superAdmin','admin','operator','viewer']`, most privileged **first**. So a higher index meant *less* privilege while the comparison claimed "at least": `isAtLeast('superAdmin')` returned `true` for a **viewer**. The exported `usePlatformRole().isAtLeast` carried it to any caller. The rank table is now stated, not derived, so reordering the builder cannot change what access means — and the test asserts the array order, so a reorder fails loudly instead of inverting the policy.

**Front-end composition.** All seven `bff.*` screen procedures were implemented, contracted and called by **nothing**: every web domain exposed a *service* namespace, so the landing page fanned out across **six domains** and joined them in the browser. `apps/web/src/domains/bff` now exposes the join explicitly, alongside the resource namespaces.

**The dashboard was lying about its own metrics.** `bff.dashboardOverview` hardcoded `system: { available: false, cpu: null, … }` under a comment claiming they were "deliberately reported as unavailable rather than faked from the deployment counts". The reasoning was about the wrong source — they are read from the host by `svc-identity` (`systeminformation`, `dataSource: "docker"`), and `AnalyticsReadService` was **already fetching that snapshot for this very handler and discarding it**. The landing page reported "no data source" on a machine reporting its CPU, disagreeing with the analytics screen beside it.

### Updated totals

| | Count |
|---|---|
| api suites | 7 green · **1607 tests** (2026-10-16 record; see §1.5 for the counting rule) |
| `apps/web` unit | 48 files · **253 tests** |
| new platform-role tests | 10 |
| type-check | **0 errors at the 2026-10-16 measurement; retracted 2026-10-25 (§0)** |
| package build | **37/37** |


