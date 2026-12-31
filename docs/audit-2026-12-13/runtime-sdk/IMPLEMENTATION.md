# Implementation status — foundation slice

> **Date:** 2026-12-13. **Scope:** the first working slice of the Runtime API:
> contract, NestJS Unix transport, TypeScript SDK, and an SDK-less example.
>
> This is the reusable foundation the app door mounts. The app door is wired
> into the node agent (`RuntimeTransportModule`) and remains **opt-in**
> (`NODE_AGENT_RUNTIME_ENABLED=true`): the five P0 security findings in
> [06-security-and-tenancy](./06-security-and-tenancy.md) still say no-go for
> the app socket (P0-3, P0-4, P0-5 remain open), so the door is not enabled by
> default. The workload-token verifier checks HS256 against the platform secret
> ring and the node-local credential projection synced over the admin socket
> (the retired registry-file verifier is gone).

## What was built

| Package | Path | What it is |
| --- | --- | --- |
| `@deployer/runtime-app-contracts` | `packages/contracts/runtime-app` | The app-facing oRPC contract: `meta.info`, `meta.whoami`, `discovery.resolve`, `discovery.list` |
| `@deployer/effect-unix` | `packages/effect/unix` | Framework-free Effect Unix transport (`Context.Service` + `static live`): `OpenAPIHandler`, workload auth port before the handler, per-request context port, body limit, request id, health, optional spec, bind/stale-socket/chown/chmod/drain/unlink. Its Nest binding lives in the consuming app. |
| `@deployer/runtime-sdk` | `packages/runtime-sdk` | Typed TypeScript client: oRPC `OpenAPILink` over a Unix-socket `fetch`, `whoami`, `info`, `discovery`, normalized errors, token redaction, `isAvailable()`, `close()` |

Also:

- `examples/runtime-raw-protocol/` — the SDK-less example: `whoami.ts` with
  `node:http` + `socketPath`, and `curl.sh`. No SDK import.
- An end-to-end test in `packages/effect/unix/src/runtime-sdk.spec.ts`: the real
  transport serves the real contract to the real SDK over a real Unix socket.

## Design as implemented

- **One protocol on the socket:** oRPC's `OpenAPIHandler` at `/api`.
- **TypeScript still uses oRPC:** `OpenAPILink` with a custom `fetch`
  (`node:http` + `socketPath`), typed by the contract. No RPC handler.
- **No BFF:** the transport is a local agent module; the SDK never calls the
  web BFF.
- **Auth is mandatory:** the core has no allow-all default; the
  `UnixAuthProvider` tag's `verify` port runs before the handler, and apps
  provide its implementation.
- **The socket lives at the path the host configures**, with the documented
  default `/run/deployer-runtime/runtime.sock` on the app door. The package
  itself has no hardcoded path.
- **Lifecycle is fail-closed:** a live socket is never unlinked, chown failure
  is fatal, the ready marker is written after permissions, and `close()` drains
  then unlinks idempotently.

## Validation

All commands were run in the package directory, one workspace at a time.

| Package | `type-check` | Tests | `lint` | `build` | `format:check` |
| --- | --- | --- | --- | --- | --- |
| `runtime-app-contracts` | pass | **13** pass | pass | pass | pass |
| `effect-unix` | pass | **27** pass | pass | pass | pass |
| `runtime-sdk` | pass | **43** pass | pass | pass | pass |
| `schema` (moved) | pass | **135** pass | pass | pass | pass |
| `mesh-router` (moved) | pass | **14** pass | pass | pass | pass |
| `svc-node-agent` (binding) | pass (Turbo) | **651** pass (Turbo) | pass | (via Turbo) | — |

The effect-unix 22 include the cross-package end-to-end test. The expected
error line in the test log is the "unknown provider failure" fixture; it does
not indicate a failing test.

### Framework-boundary refactor (same day)

`packages/nest/` previously held three packages that violated the operator
rule (nothing Nest-related in `packages/*`; packages are Effect-first).
`packages/nest/effect` (`@deployer/nest-effect`) is the sanctioned bridge and
is untouched. The other three were dissolved, each deleted in the same change
that moved its last consumer — no shims remain:

1. **`@deployer/nest-schema` → `@deployer/schema`** (`packages/schema`).
   Verbatim move; 62 self-referencing imports converted to relative; the sole
   Nest import (a `Logger` in `codecs/codec-registry.ts`) replaced by a
   `SchemaCodecLogger` port on the existing `configureSchemaCodecs` registry
   (default `console.error`; apps may wire structured logging). All 9 consumer
   workspaces swept. Commit: `feat(schema): move nest/schema to
   framework-free @deployer/schema with codec logger port`.
2. **`@deployer/nest-mesh` → `@deployer/mesh-router`** (`packages/mesh/router`)
   plus an app-owned Nest binding in the node agent (`mesh-discovery.ts`,
   rewritten `mesh-transport.module.ts` with `declareModule` claims; the
   options token and intervals moved app-local). `MeshController`/
   `declareProcedures` and the pure `buildMeshRouters` are framework-free;
   `MeshRouterResolver` is a `Context.Service` class with `static live` and a
   deferred entries thunk.
3. **`@deployer/nest-unix` → `@deployer/effect-unix`** (`packages/effect/unix`).
   Effect-first core: `UnixTransport` tag + named `UnixTransportImpl` class
   (`Effect.gen({ self: this }, …)`), with collaborators as yielded services —
   `UnixAuthProvider` and `UnixContextBuilder` tags, plus `SocketProbe` and
   `SocketFiles` tags whose live impls wrap the `node:net`/`node:fs` helpers;
   `Clock` drives ready-file timestamps and the drain timeout (`Deferred`
   idle-wait); `bind`/`close`/pipeline are Effect programs and the `run`
   bridge survives only at the `node:http` callback boundary. Explicit
   `bind`/`close` plus `onApplicationBootstrap`/`onModuleDestroy` aliases (no
   `run` loop member). `Layer.effect` + finalizer (installed Effect v4 has no
   `Layer.scoped`). Five fake-port unit tests cover bind failure paths
   (live-socket refusal, permission failure cleanup), typed auth rejection,
   and fixed-clock timestamps without real sockets. The Nest binding lives in
   the node-agent app (`RuntimeTransportModule`) beside the workload-token
   verifier.

Validation notes: `packages/schema/tsconfig.json` now extends `base.json`
with ES2022 target/lib (mirroring only the lib settings, not Nest).
Pre-existing failures **unrelated** to this refactor remain in the dirty tree
and were left untouched: `@deployer/swarm` (Effect Logger API), `svc-project`
(untracked declarative WIP), `svc-fleet` (untracked previews WIP), `svc-runtime`
(schedules/storage/database WIP), `@deployer/bff` (`ai/` + schedules WIP).
Zero schema/mesh/unix module-resolution errors occurred in any consumer.
Repo guards passing: `check:contract-errors` (1,587 procedures),
`check:package-subpath-imports`, `check:repo-scope`, `check:self-contained`.
`packages/nest/` now contains only `effect`.

## Integration milestone (same day, after the foundation slice)

The app door is wired into the node agent, **disabled by default** (explicit
opt-in with `NODE_AGENT_RUNTIME_ENABLED=true`), and the bounded door-security
fixes that must precede any exposure are in:

- **P0-1 (bounded):** `node.state`/`node.settings`/`roster.setting` removed from
  the service-door allowlist; new redacted `node.statePublic`
  (`{agentId, configured, nodeId, setupState, strategy}`) on the service door;
  full-state consumers migrated to the admin door in shared wiring.
- **P0-2 (bounded):** door identity (`service`/`admin`/`peer`) in transport
  context; service-door relay to `roster`/`node` groups refused — including
  the contract-id-prefixed production path form.
- **P1-1:** admin-door app matching fixed to `bareName` in the provisioner
  (fleet actually receives the admin volume in the provisioned tier).
- **App door:** `RuntimeTransportModule` binding in the node agent (own
  `effectHostProvider()`, `useClass` tag providers, `serviceLifecycle`),
  `RuntimeService` over the mesh directory, declarative controller with
  discovery-scope enforcement, and a workload-token verifier that checks the
  HS256 signature against the node's platform secret ring and the
  credential against the node-local projection synced from the runtime over
  the admin socket (retired registry-file verifier). Opt-in: enable with
  `NODE_AGENT_RUNTIME_ENABLED=true`; otherwise a no-op disabled transport
  binds nothing.
- **Example:** `apps/examples/nest-runtime` demonstrates the same binding in
  a standalone Nest app (7 e2e tests against the real SDK).

Validation: `svc-node-agent` Turbo type-check + tests pass (681 tests;
`plug-and-play` is timing-sensitive under full-suite load and passes
standalone), node-agent lint/format pass, shared + orchestrator type-check
pass, `check:contract-errors` (1,604), `check:package-subpath-imports`,
`check:repo-scope`, `check:module-claims`, `check:self-contained` pass.

**Deployment blocker (next milestone):** admin-socket mounts/env are still
only provisioned into `fleet`, so migrated full-state/settings consumers in
orchestrator/runtime/bff degrade gracefully (null fallbacks;
`ClusterSettings.write` unavailable) until mounts widen. P0-3 (local DB
mount), P0-4 (manifest bind validation) and P0-5 (access gate enforcement)
remain open, as do the remaining domain contracts
(config/flags/logs/processes/jobs).

## What is intentionally not done

- **Domain features beyond identity/discovery.** Config, flags, logs,
  metrics, jobs, schedules, processes and storage are contract/catalogue
  items, not implemented procedures yet.
- **Security P0-3/P0-4/P0-5.** Unchanged (see 06). Do not expose this socket
  to workloads beyond the disabled-by-default door until they are fixed; the
  door stays opt-in (`NODE_AGENT_RUNTIME_ENABLED=true`).
- **Publishing.** Both new packages are `private` at `0.0.0`. The TS SDK is
  consumed as a workspace dependency until the release workflow is set up.
- **Docs site.** The published `apps/doc/content/docs/runtime/**` pages are not
  written yet; the package READMEs and
  [04-typescript-sdk](./04-typescript-sdk.md) are the current docs.
- **Python/Go SDKs.** Not started, as agreed.

## Next step

1. Widen admin-socket mounts to the migrated consumers; fix P0-3/P0-4/P0-5.
2. Deploy `examples/runtime-raw-protocol` and the TS SDK sample against a
   real node; exercise the raw `curl` path in CI.
3. Add config/flags/logs contracts and their owning-service app procedures.

## Commands

```bash
cd packages/contracts/runtime-app && bun run type-check && bun run test && bun run lint && bun run build
cd packages/effect/unix && bun run type-check && bun run test && bun run lint && bun run build
cd packages/runtime-sdk && bun run type-check && bun run test && bun run lint && bun run build
cd apps/examples/nest-runtime && bun run type-check && bun run test && bun run lint && bun run build
bun x turbo run type-check test --filter=@deployer/svc-node-agent
```
