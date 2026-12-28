# @deployer/e2e-runtime

Real-process end-to-end tests for the node-agent runtime door, the secret
projection, platform-secret rotation and the runtime protocol conformance
vectors.

The suite has two shapes:

| Shape           | Starts                                               | Docker |
| --------------- | ---------------------------------------------------- | ------ |
| local (default) | the real node-agent `src/main.ts` as a child process | no     |
| Docker (opt-in) | the real node-agent dev image as a container         | yes    |

Both talk to real Unix sockets, real projection files, the real secret store and
the real workload-token verifier. There are no mocks of the agent wire, the
projection writer/reader, the secret store or token verification.

## Prerequisites

- Bun (the repo's pinned version).
- One workspace install in the product root **after this app was added**:
  `bun install` (or `bun ci`). This creates `apps/e2e-runtime/node_modules`.
- A workspace build before running specs: after `bun install`, the workspace
  packages the spawned agent imports at runtime resolve their built `dist/esm`
  outputs, so a fresh checkout needs a build first
  (`bun x turbo run build --filter=@deployer/svc-node-agent...` or the repo's
  `bun run build`).
- For the Docker variant: a running Docker daemon (used only to build and run
  the container) and a locally built `deployer-svc-node-agent:dev` dev image
  (see below).

## Local suite

From the product root:

```bash
bun install                                   # once, after the workspace addition
bun x turbo run build --filter=@deployer/svc-node-agent...   # built dist/esm outputs for the spawn
bun --bun --cwd apps/e2e-runtime run test:e2e
# or
bun run e2e:runtime
```

One file:

```bash
bun --bun --cwd apps/e2e-runtime x vitest run --config vitest.config.mts src/live-rotation.spec.ts
```

Files run serially because every spec starts a real agent on the fixed TCP port
`3106`. Release that port before running the suite.

### What the local suite proves

- `src/live-rotation.spec.ts` spawns the real `apps/api/tier/node-agent/src/main.ts`
  with temp data/secrets dirs and real Unix admin/runtime/service sockets. It
  configures the node, reads the real projection (`0600`, secrets dir `0700`),
  asserts no swarm token, peer-service token or WireGuard material is serialized,
  mints a real `mintWorkloadToken` full token, checks the `whoami` scopes are all
  8 (`identity`, `discovery`, `logs.read`, `metrics.read`, `config.read`,
  `flags.read`, `jobs.read`, `jobs.run`), drives raw `node:http` requests, checks the `403`
  scope rejection, rotates to generation 2 and accepts both the old and new
  tokens, then retires generation 1: the old token becomes `401` and the new one
  stays `200`.
- `src/tier-projection.spec.ts` boots the tier's real projection consumer in a
  separate process through `NodeStateModule`, `PlatformSecret` and
  `NodeConfigSnapshot` with `NODE_CONFIG_SOURCE=projection` and
  `NODE_LOCAL_DB_ENABLED=false`. It overrides `NODE_LOCAL_DB_PATH` to
  `<agent root>/app-data/local.db` and proves no local SQLite file is created at
  the configured `NODE_LOCAL_DB_PATH` (nor its parent directory) and that a
  missing projection fails closed.
- `src/conformance.spec.ts` starts a real agent, registers the `worker`
  discovery fixture, starts the owner fixture and runs
  `scripts/runtime-conformance.ts` in real mode against the real runtime socket
  with the full production `mintFullWorkloadToken` token and the documented
  test-only limited token for both `--token-no-logs` and
  `--token-no-new-scopes`. It requires every checked-in
  `protocol/vectors/*.json` vector to pass with no skips
  (`PASS real: 40 passed, 0 skipped`; the spec count is derived from the vector
  directory). It no longer uses `--skip-vector`.
- The projection writer currently writes the legacy combined v2
  `node-secrets.json` (purpose keys under `purposes`, no raw platform root,
  `claim` purpose for tier `PlatformSecret`) and per-app v3 files at
  `apps/<app>/node-secrets.json` (`NODE_SECRETS_APP_PROJECTION_VERSION = 3`,
  same purpose-key ring shape, owner-only). Specs read the legacy combined file
  and remain v1/v2 aware. When a token must be minted after a rotation, the raw
  root is read from admin `node.state` (`config.platformSecret`), because
  v2/v3 never write it to disk.

### Owner fixtures

`src/helpers/owner-fixture.ts` (with its in-container server entrypoint
`src/helpers/owner-fixture-server.ts`) starts real `joinServiceMesh` replicas
for services `project` and `runtime` over loopback `node:http` servers using
the real `projectServiceContract` / `runtimeContract` contracts and the real
agent service socket. Replicas advertise `ws://127.0.0.1:<port>/mesh/ws`, are
reached through the node-agent `RuntimeGateway`'s real `serviceLink`/relay path,
verify the forwarded `Authorization: Bearer` workload token (HS256
signature/exp/aud/claim validation) and required scopes (`config.read`,
`flags.read`, `jobs.read`, `jobs.run`). Invalid or missing tokens answer with
real ORPC `401 UNAUTHORIZED` / `403 FORBIDDEN` JSON shapes. The fixture serves a
deterministic shape-valid config snapshot (secret value `null`), flags
evaluations, `job-1` schedule and runs, a durable `app_jobs` in-memory queue
supporting idempotent `POST /workload/jobs` enqueue and `GET /workload/jobs/{id}`
(including a seeded `job-1`), and is torn down in `afterAll`. It exposes
replica origins and recorded calls for tests.

Local agent env sets `MESH_SWARM_CIDR=127.0.0.0/8` so the agent admits loopback
replica addresses (both agent ReplicaLinks and the serviceLink grant guard).
There is no `RuntimeGateway` mocking. Owner fixture handlers currently cover the
config/flags/jobs/jobRuns reads plus durable `jobEnqueue`/`jobGet`; the
conformance spec count auto-derives from `protocol/vectors`.

`src/helpers/docker-api-fixture.ts` is an **engine fixture**, not a wire/secret
mock: it answers the Docker Engine HTTP API with empty lists so logs/metrics
vectors can run without a host daemon. The agent, mesh wire, projection, secret
store and token verifier remain real. The Docker variant starts this same
fixture inside the container; there are still no mocks of the wire, secret,
projection or token verification.

### Token note

Production `mintWorkloadToken` has a fixed full 8-scope set: `identity`,
`discovery`, `logs.read`, `metrics.read`, `config.read`, `flags.read`,
`jobs.read`, `jobs.run`. The documented test-only limited signer emits the same
header/payload format with `logs.read`, `config.read`, `flags.read`, `jobs.read`
and `jobs.run` omitted (scopes `identity`, `discovery`, `metrics.read`) and is
used for both `--token-no-logs` and `--token-no-new-scopes` in these suites.
Every accepted full token is minted by the real production minter.

## Docker suite

### Build the image

The e2e Docker variant needs the dev workspace image (it has Bun and the source
tree). The compiled production `infra/docker/builder/node-agent/Dockerfile.svc-node-agent`
image has no Bun or source and cannot run these tests. Build the dev image from
the product root (the repo root of this product), not from
`apps/e2e-runtime`:

```bash
docker build -f infra/docker/builder/app/Dockerfile.app.dev \
  --build-arg APP=@deployer/svc-node-agent \
  --build-arg APP_SRC_DIR=api/tier/node-agent \
  --build-arg APP_DEPS_MODE=baked \
  -t deployer-svc-node-agent:dev .
```

This is a full workspace build and is slow. Override the tag with
`E2E_RUNTIME_NODE_AGENT_IMAGE=<tag>`.

The spec checks that the image contains
`/app/apps/api/tier/node-agent/src/local/projection/node-secrets-projection.ts`
and fails with the build command above if missing. Rebuild before running the
Docker variant.

### Run

```bash
E2E_RUNTIME_DOCKER=1 bun --bun --cwd apps/e2e-runtime run test:e2e:docker
# or
bun run e2e:runtime:docker
```

The suite is skipped with no Docker side effects unless `E2E_RUNTIME_DOCKER=1`.

### What the Docker fixture does

- Verifies the image exists and contains the projection module.
- Creates a host temp root mounted at `/state` and mounts the product repo
  read-only at `/e2e` (the conformance runner, its vectors and the in-container
  Docker fixture live there).
- Runs the image as root with `NODE_AGENT_*` paths under `/state`, the runtime
  door enabled and a real admin/runtime/agent socket; the agent command remains
  the image's real `bun --bun src/main.ts`, wrapped only by the fixture starter.
  `MESH_SWARM_CIDR=127.0.0.0/8` is in the container env.
- Starts `docker/docker-fixture-server.ts` inside the container first, serving
  the same deterministic empty Docker Engine API fixture on `/tmp/docker.sock`
  (container-local; `/state` is a host bind mount). Unix sockets live under the
  container-local `/tmp` because Docker Desktop/Colima bind mounts reject
  `chmod` on socket files; the host state root is created under the product
  tree because macOS Docker does not share `/var/folders`. The Docker daemon is
  used only to build and run the real container/image. Logs/metrics therefore
  get the same empty engine as the local suite while everything the spec
  asserts — container process, sockets, projection, rotation and tokens — stays
  real.
- Copies `docker/probe.ts` into `/app/apps/api/tier/node-agent/` as
  `e2e-probe.ts` for bare-import resolution, and copies
  `src/helpers/owner-fixture.ts` + `src/helpers/owner-fixture-server.ts` into
  the same directory.
- Waits for the container, the sockets and an admin `node.state` answer before
  handing it to the spec.
- Starts the in-container owner fixture detached with
  `docker exec -d ... -e E2E_OWNER_SECRETS=<secret>` against
  `/tmp/agent.sock`, then polls `directory.resolve` for `project` and
  `runtime` before running conformance.
- Reads the projection with `docker exec cat` and its modes with
  `docker exec stat`; it never relies on the host being able to read the
  container-root-owned bind mount.
- Probes `state`, `configure`, `register`, `rotate` and `retire` and raw runtime
  HTTP requests over the real sockets, running the conformance script inside
  the container against `/tmp/runtime.sock` after registration and before
  rotation.

Docker conformance passes all 40 vectors with 0 skipped and passes
`--token-no-new-scopes` too. The flow covers configure, the projection read and
modes (`0600`/`0700`, no credentials), registration of `worker` with the owner
fixtures already started, conformance (all 40 vectors), rotation to generation
2 with admin state/secret and both tokens' `whoami`, and retirement of
generation 1 (`401` for the old token, `200` for the current one). Only the
Docker Engine list API fixture remains a fixture; there are no wire, secret,
projection or token-verification mocks.

### Known limits

- The local agent uses fixed TCP port `3106`; it must be free and specs run
  serially.
- Unix socket paths must stay short because of the platform's `sun_path` limit.
- Docker is an optional variant; normal local runs skip it entirely.
- There is no workload-container negative case yet (P0-4), and no full
  `svc-health` HTTP readiness app; the tier test uses the real shared
  `NodeStateModule` graph.
- The Docker dev image build is heavy; Docker is only needed to build and run
  the real container, not as a live engine inside it.
