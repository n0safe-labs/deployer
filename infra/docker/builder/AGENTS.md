# Docker Builder AGENTS — Multi-Stage Build Architecture

This file documents the multi-stage Docker build architecture for this monorepo, designed to maximize layer caching and minimize rebuild times.

## Goals

1. **Maximize cache hits**: Source code changes should NOT invalidate `node_modules` installation
2. **Fast rebuilds**: Code-only changes should rebuild in ~10-20 seconds
3. **Preserve symlinks**: Bun/npm workspaces use symlinked `node_modules`
4. **Support postinstall**: Some packages (fumadocs) need config files during `bun install`

## Architecture Overview

There are two architectures, and they no longer share a recipe:

```text
DEV:    BASE -> WORKSPACE -> APP        (all applications share the workspace layers)
                     \----> BUILDER    (the dependency-builder target)

PROD:   BASE -> PRUNER-JSON -> PRUNER-FULL -> INSTALLER -> BUILDER -> RUNNER
```

The production path is the six-stage prune/install described from **Stage Details**
onward. The dev path is one shared workspace stage. Keeping them separate is the
point: production wants the smallest possible per-application tree, dev wants the
same installed tree for every application so nine containers do not store nine
copies of it.

```mermaid
flowchart TB
    subgraph DEV["Dev images — one rootfs"]
        DBASE["shared-dev-base<br/>alpine + toolchain + node 22"]
        WS["workspace<br/>COPY manifests -> bun ci -> COPY sources<br/>strip apps -> git baseline -> turbo bake"]
        APP["app (default target)<br/>entrypoint + APP/APP_SRC_DIR metadata"]
        BUILDER["builder target<br/>dependency-builder CMD"]
        DBASE --> WS
        WS --> APP
        WS --> BUILDER
    end

    subgraph PROD["Production images — pruned per application"]
        PBASE["shared-prod-base"]
        PJ["pruner-json"]
        PF["pruner-full"]
        PI["installer"]
        PB["builder"]
        PR["runner"]
        PBASE --> PJ
        PBASE --> PF
        PBASE --> PI
        PJ --> PF
        PJ --> PI
        PF --> PI
        PI --> PB
        PB --> PR
    end
```

> **Note**: the `source-copier` stage is gone; the pruner already produces the exact
> pruned source in `out/full/`. The production runner/builder copies directly from
> there (local image-to-image COPY, no build-context transfer).

## The build context is the PRODUCT root

Every compose `build:` in `infra/docker/compose/` sets `context:` to the product root (`products/internal/deployer`) — `../../..` from `compose/`, `../../../../..` from `compose/common/<service>/`. Three consequences, all load-bearing:

1. **The install inputs are the product's own.** `package.json` (its `workspaces` + `catalogs`), `bun.lock`, `turbo.json` and `patches/` are the files at the context root. The superproject root is *not* a valid context: its manifest has no `catalogs`, does not list the product's workspaces, and installing there dies with `catalog "build" is not defined in the root package.json`.
2. **The product's `.dockerignore` applies.** It lives at the context root, so the context is ~37 MB; a superproject-root context transferred 5.8 GB (`.claude/worktrees`, `node_modules`, `.git`).
3. **`vendor/` is part of the context and of the workspaces.** The `@n0safe-labs/*` packages the product's manifests resolve by name are *copies* synced by `scripts/product.ts` (`bun run ws link on <product>`, or any `bun run product <product> …` on a linked product). A stale `vendor/` fails the build with `@n0safe-labs/… failed to resolve`, so sync before building.

The product's committed `bun.lock` is the registry-mode one (`scripts/product.ts` installs with `--no-save`); with `vendor/` present it must still describe the tree. Every installer runs strict `bun ci` — there is deliberately no `|| bun install` fallback — so a stale lockfile or vendor mismatch fails the build instead of silently re-resolving inside the image. Run `bun install` at the product root, commit `bun.lock`, and rebuild.

## Shared stages (`Dockerfile.base` + `sync-base.ts`)

A Dockerfile cannot include another, and BuildKit keys a layer on the text of its
instruction, so images share layers only if that text is identical.
`Dockerfile.base` is the single source of three blocks:

| Block | Used by | Holds |
|---|---|---|
| `shared-prod-base` | api, setup, doc, dashboard, node-agent prod files | alpine, nodejs, docker/buildpack CLIs |
| `shared-dev-base` | `app/Dockerfile.app.dev` | alpine, dev toolchain, nodejs compat, global turbo |
| `shared-dev-workspace` | `app/Dockerfile.app.dev` | ONE `bun ci`, full source, package bake |

`app/Dockerfile.app.dev` carries **two** blocks, in this order: the dev base, then
the workspace. The workspace block begins `FROM shared-dev-base AS workspace`, so
the second stage inherits the first.

- Edit a base in `Dockerfile.base`, then run `bun infra/docker/builder/sync-base.ts`
  (`--check` fails on drift).
- Never put a build arg or anything app-specific inside a shared block: it would
  make the layer per-application and share nothing.
- Prod and dev stay separate bases: a union would ship git/python/g++/node 22 in
  every production runner.

## The dev workspace: one install, one source tree, one bake

`shared-dev-workspace` is the whole dev architecture. It runs, in order:

1. `COPY` root manifests (`package.json`, `bun.lock`, `turbo.json`, `bunfig.toml`,
   `.gitignore`) and every workspace `package.json`.
2. `COPY` the three non-manifest install inputs: the root `scripts/` postinstall,
   `apps/doc/source.config.ts` (fumadocs-mdx's postinstall), and
   `vendor/tooling/bin-pkg-build/bin` (Bun only links a bin whose target exists).
3. `bun ci` with one shared download cache, then `bun prune --omit=peer`
   and a re-run of the root self-link script. The prune drops the optional
   peer tree `better-auth` pulls in (Next + `@next/swc`, ~367 MB measured
   on `svc-health`) and wrong-platform native packages, while keeping
   devDependencies. It also removes the self-links, hence the re-link.
   `DEV_OMIT_PEERS=1` additionally drops optional peers; it is opt-in because
   the shared store serves Next apps and API services at once. The default
   plain `bun prune` still drops wrong-platform native packages.
4. `strip-applications.ts /app`, using the exact function the runtime uses.
5. `COPY apps packages tooling vendor` — the full source tree, last.
6. `git init && git add -A && git commit` — a baseline so Turbo hashes only what
   git tracks, not per-process temp files.
7. `turbo run build --filter='!./apps/**'` with `PKG_BUILD_KEEP_DIST=1`, writing
   the cache to a BuildKit cache mount and copying it to `/opt/turbo-cache`.

Every dev application image and the dependency-builder inherit this stage with
`FROM workspace`. BuildKit stores its layers once and every tag references them;
the per-application stages add only image config (`WORKDIR`, `ENV`, `ENTRYPOINT`,
`CMD`) and an optional production prune. There is no `turbo prune`, no
per-application `bun ci`, and no per-application `node_modules` in dev.

### Why the dev image is not pruned

A pruned install is the right shape for a production runner and the wrong shape
for a dev image. Nine dev applications, all changing while the stack runs, each
produced a different `node_modules` layer, so nothing below the shared base could
be reused. The full workspace is one layer set for all of them, and the pruned
path still exists where it belongs: `Dockerfile.api.prod`, `setup`, `doc`,
`dashboard` and `node-agent`.

The dependency-builder still computes the runtime union and publishes only the
packages the enabled applications need to `/app/dep-output`. Applications link
those dists over the image's baked ones in **volume** mode, so the image remains a
cache, not a second source of truth.

### `ARG APP` is late, and per-application only

`APP` / `APP_SRC_DIR` / `APP_DEPS_MODE` / `APP_INSTALL_PRODUCTION` are declared in
the final `app` stage, after every shared layer. An instruction's cache key
includes the build args in scope; declaring them in `workspace` would make the
install, sources and bake per-application and share nothing.

`APP` is the workspace **package name** (`@deployer/svc-health`), because that is
what `turbo prune` and `turbo run --filter` accept. `APP_SRC_DIR` is the source
**directory** (`api/tier/health`), because that is what the runner `WORKDIR`s
into. They coincided for the original four apps and stopped agreeing when services
arrived; deriving one from the other produces `/app/apps/@deployer/svc-health`, a
directory that never exists.

### The two dependency modes

| Mode | Used by | Source of internal packages |
|---|---|---|
| `volume` | compose dev | `dep-output` volume, written by the dependency-builder |
| `baked` | `prod`, swarm | the image's baked `dist/` trees |

`app/entrypoint-app.sh` implements the volume half: it points each union package's
`dist/` at `/app/dep-output/packages/<npm-name>/dist`, waits for the builder's
stamp, then `exec`s the image's `CMD`. The volume path is keyed by NPM name
(`@n0safe-labs/logger`), not directory name (`logger`).

The baked half needs no entrypoint work: the workspace bake built every internal
package, so the app's closure is already in the image. `APP_INSTALL_PRODUCTION=1`
(only deployment targets set it) removes dev-only toolchain directories after the
build; that adds whiteouts to the container view, not duplicate bytes to the
image, because the install layer is shared.

### One download cache, one bake cache

- `/root/.bun/install/cache`, `id=deployer-bun-downloads`, `sharing=shared` — one
  cache for every dev image. Never mount `/root/.bun` itself: the global bin
  symlinks point into `/root/.bun/install/global`, and a mount there is not
  committed to the image (see "One bun download cache" below).
- `/root/.turbo-bake`, `id=deployer-turbo-bake`, `sharing=locked` — the bake's
  Turbo cache. `--cache-dir` is not part of a task hash, so the mount can move
  without invalidating entries; the copy to `/opt/turbo-cache` keeps the path
  `cacheDirFor()` reads.

### What a change invalidates

| Change | Dev effect |
|---|---|
| source under `apps/` or `packages/` | workspace source COPY + bake replay; `bun ci` stays cached |
| `package.json` / `bun.lock` in the workspace | `bun ci` + bake re-run once; every app image reuses the result |
| per-app `APP` / `APP_SRC_DIR` | metadata-only layer; shared layers reused |
| Dockerfile / base | rebuild, but the install and bake caches still apply |

## The `dev-dependency-builder` profile's two targets

The `dev-dependency-builder` profile builds from **one file** with two targets:

| Target | File | Carries | Builds internal packages |
|--------|------|---------|--------------------------|
| `app` (default) | `app/Dockerfile.app.dev` | the full shared workspace + entrypoint | no — consumes `dep-output` in volume mode |
| `builder` | `app/Dockerfile.app.dev` (`target: builder`) | the same shared workspace | yes — the union, once (baked at image time) |

The builder image is NOT pruned: it computes the union of the enabled
applications' packages AT RUNTIME from the manifests on disk, so pruning to any
one application would remove exactly the manifests it reads. It learns which
applications are enabled from its own environment; the applications' sources are
not mounted into it.

The runtime side of the cache guarantee — which files `develop.watch` must NOT
bring into `/app` — is documented in
[`tooling/dependency-builder/AGENTS.md`](../../../tooling/dependency-builder/AGENTS.md):
`$TURBO_DEFAULT$` hashes every file in a workspace, so the sync ignore list has
to mirror `.dockerignore`.

## Stage Details (production)

> The stages below describe the **production** Dockerfiles. The dev images no longer use the pruner or the
> installer: they inherit `shared-dev-workspace` (see above). Read this section when changing `Dockerfile.api.prod`,
> `Dockerfile.setup.prod`, the doc/dashboard prod files, or the node-agent image.

### Stage 1: BASE

Common system dependencies for all subsequent stages.

```dockerfile
FROM oven/bun:1.4.4-alpine AS base
RUN apk add --no-cache libc6-compat curl bash python3 make g++ gcc musl-dev tar
RUN --mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared \
    bun install -g turbo@^2
WORKDIR /app
```

**Caching**: ✅ Rarely invalidates (only on base image or system deps change)

---

### Stage 2a: PRUNER-JSON — manifests only (very stable cache)

Determines the pruned workspace list from manifest files only. This stage is
deliberately decoupled from source files so the cache survives unrelated
edits.

```dockerfile
FROM base AS pruner-json
WORKDIR /app

# Root manifests (rarely change)
COPY turbo.json package.json ./
# bun.lock may be text or binary; copy whatever exists
COPY bun.lock* ./
# All package.json files across the monorepo (preserves directory structure)
COPY --parents **/package.json ./

# Produce the pruned dependency graph from manifests only
# `{app}` is the WORKSPACE PACKAGE NAME (`@deployer/bff`), not the directory.
RUN --mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared \
    bun x turbo prune {app} --docker
```

**Input**: only manifest files (turbo.json, package.json, bun.lock, **/package.json).
**Output**: `/app/out/json/` — pruned package.json structure.
**Caching**: ✅ **Super stable.** Invalidates ONLY when a manifest or lockfile changes.
Source code edits in any app or package have **zero impact** on this stage's cache.

**Why `--parents **/package.json`?** The `1-labs` syntax allows glob patterns
in `COPY --parents`. We copy every `package.json` in the monorepo while
preserving the directory structure (`apps/api/bff/package.json`, `packages/ui/package.json`, …).
This is enough for `turbo prune` to compute the dependency graph.

---

### Stage 2b: PRUNER-FULL — sources via bind mount

Re-runs `turbo prune` with the actual source files (provided by a bind mount
on the build context) so `out/full/` contains real source code, not just
manifests. Crucially, **the bind mount does NOT participate in the layer's
cache key**, so source-only changes in unrelated apps do not invalidate this stage.

```dockerfile
FROM base AS pruner-full
WORKDIR /app

# Take the pruned package.json structure (cache key: pruner-json output)
COPY --from=pruner-json /app/out/json/ ./

# Bind-mount the build context to access source files at build time.
# The bind mount does NOT participate in cache key calculation, so source
# changes in unrelated apps don't invalidate this stage.
# We copy the source files into the current directory so turbo prune can
# find them — turbo prune reads from the CWD, not from the bind-mount path.
# (turbo prune will then filter to only the workspaces needed for the target app)
RUN --mount=type=bind,target=/src \
    --mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared \
    cp /src/turbo.json . && \
    cp /src/bun.lock* . 2>/dev/null || true ; \
    tar -C /src -cf - apps packages 2>/dev/null | tar -xf - 2>/dev/null || true ; \
    bun x turbo prune {app} --docker
```

**Input**: `out/json/` from `pruner-json` + bind-mounted build context (sources).
**Output**:
```
/app/out/
├── json/           # Pruned package.json structure (also from pruner-json)
│   ├── package.json
│   ├── apps/web/package.json
│   └── packages/ui/package.json
├── full/           # Pruned source files (turbo's source globs)
│   ├── apps/web/src/...
│   ├── apps/web/source.config.ts (if applicable)
│   └── packages/ui/src/...
├── bun.lock        # ⚠️ BUGGY - DO NOT USE (turborepo#10783)
├── turbo.json      # Original (from bind mount)
└── bun.lock*       # Original (from bind mount)
```

**Caching**: ⚠️ Cache key = `pruner-json` output + RUN command. Source code
edits do NOT appear in the cache key (bind mount is excluded). This means
**source changes within the target app do not auto-invalidate this stage** —
a known trade-off. To force a rebuild, use `docker build --no-cache` or wipe
the cache. In practice, you only need to do this when iterating on source
code inside a service; cross-service edits in unrelated apps still hit the
cache (which is the main win).

**Why copy the source files into CWD before `turbo prune`?** `turbo prune`
reads source files relative to the **current working directory** (`/app`),
not the bind mount path (`/src`). The `tar | tar` pipe materializes the
workspaces into CWD so `turbo prune` can find them and emit a correct
`out/full/`. The intermediate `apps/` and `packages/` directories are not
shipped in the final image (the runner only copies from `out/full/`).

**Why `cp /src/bun.lock* . 2>/dev/null || true`?** The build context may
contain `bun.lock`, `bun.lockb`, or no lockfile. The glob + fallback
handles all three cases without breaking the build.

### The prune scope is the WORKSPACE PACKAGE NAME, not the directory

`turbo prune` takes a package name. Every application in this repository is
scoped (`@deployer/bff`), so the bare directory name fails outright:

```text
$ turbo prune api --docker
x Invalid scope. Package with name api in `package.json` not found.
```

Every prod pruner used the directory name — `api`, `web`, `setup`, `doc`,
`mesh-agent`, and `api web` for the unified image — so **no prod image could
build**. The dev images (`Dockerfile.app.dev`) were already correct because
compose passes `APP=@deployer/<name>` as a build arg; the prod files had the
name hardcoded and had drifted.

| Correct scope | Rejected scope |
|---|---|
| `@deployer/bff` | `bff` |
| `@deployer/dashboard` | `dashboard` |
| `@deployer/setup` | `setup` |
| `@deployer/doc` | `doc` |
| `@deployer/mesh-agent` | `mesh-agent` |
| `@deployer/bff @deployer/dashboard` | `bff dashboard` |

`turbo prune` accepts several scopes in one invocation, which is what the
unified `Dockerfile.prod` relies on.

### The node-agent image

| Image | File | Runs |
|---|---|---|
| dev | `app/Dockerfile.app.dev` (`APP=@deployer/svc-node-agent`, `APP_DEPS_MODE=baked`) | the same shared workspace as every dev app, plus `wireguard-tools`/`iproute2` |
| prod | `node-agent/Dockerfile.svc-node-agent` | the pruned host-container image the orchestrator starts before Swarm |

`build-svc-node-agent` is the dev producer and uses the app Dockerfile, so the
agent shares the workspace layers, the bake and the entrypoint with every other dev
application. The prod producer keeps the dedicated node-agent Dockerfile because
that image is a self-contained host container, not a compose service. In dev the
running container is the shared `node-agent` service in
`common/node-agent/docker-compose.config.yml`; in prod the orchestrator starts the
image as a host container before founding the swarm. (A multi-node swarm uses the
`NODE_AGENT_SWARM_MODE=true` GLOBAL service instead.)

**Why it runs source, not `dist`:** it is a normal workspace service, so it
resolves `@deployer/*` through `node_modules`; only the workspace packages it
imports are built (`turbo run build --filter=@deployer/svc-node-agent... --filter=!@deployer/svc-node-agent`).
Its installer uses a FULL `bun ci` — `@deployer/mesh-service` and
`@deployer/service-client` are devDependencies today, so `--production` would
delete packages the agent imports at startup.

Setup and the API launch `NODE_AGENT_IMAGE` and read its node door; it is the only agent (see
`docs/architecture/node-agent-service.md`).

**The image can also be run as a swarm service, not only as a container.** `NODE_AGENT_SWARM_MODE=true`
(default false) registers a GLOBAL swarm service (one task per node) from the same image, with host
networking, `NET_ADMIN` and the same volumes; setup's launcher and the API's bootstrap then create no
container and only read the door. The container stays the default because the agent must exist BEFORE Swarm,
and the two shapes are mutually exclusive — never set the flag on a node that still runs the host container
(the supervisor removes a platform-managed one; going back to the container needs
`docker service rm deployer-node-agent-swarm` first).

### The root `scripts/` directory must be copied into every installer

`bun ci` runs the root `postinstall`,
`scripts/link-workspace-self-references.ts`, which creates the
`node_modules/<own-name> -> ../..` self-link that `bun install` never makes (see
that file's header for what breaks without it). A root script is not a
dependency of anything, so `turbo prune` drops it, and the install dies with:

```text
error: Module not found "scripts/link-workspace-self-references.ts"
error: postinstall script from "deployer" exited with 1
```

The error names the script but not the pruning decision behind its absence.
**Every installer stage needs `COPY scripts ./scripts`** — the dev images had
it, the prod ones did not.

### The pruning turbo writes the `turbo.json` the build parses

`turbo prune` does not copy `turbo.json` — it **re-serialises** it, filling in a
`futureFlags` snapshot taken from the version doing the pruning. Two different
turbo versions therefore write two different files from the same input:

| Written by | `futureFlags` contains |
|---|---|
| `turbo@2.11.9` (the `turbo@^2` global install in `base`) | `experimentalSetup`, … |
| `turbo@2.11.7` (the version `bun.lock` pins, used for the build) | no `experimentalSetup` |

A file written by 2.11.9 and parsed by 2.11.7 fails:

```text
x Failed to parse turbo.json.
`->   x Found an unknown key `experimentalSetup`.
```

This is the same class as the lockfile problem: **two turbo versions, one
artifact, and the prune runs the wrong one.** The pruner stages install
`turbo@^2` globally while the builds run the lockfile-pinned turbo from
`node_modules`, so the version that writes the config is not the version that
reads it. A prune NEWER than the pin also drops `remoteCache` that
`--remote-only` needs.

Every `pruner-full` therefore restores the repository's own file after pruning:

```dockerfile
turbo prune <pkg> --docker && \
cp /app/turbo.json /app/out/full/turbo.json
```

`/app/turbo.json` at that point is a verbatim copy of the bind-mounted source
(`cp /src/turbo.json .` at the top of the same `RUN`), so this makes the prune
binary's version irrelevant instead of relying on which turbo happens to win.

### Discover `node_modules` with `find`, never a glob list

The runner/builder copies `node_modules` from the installer. That path list used
to be enumerated by hand:

```dockerfile
apps/*/node_modules packages/*/node_modules packages/*/*/node_modules \
tooling/*/node_modules tooling/*/*/node_modules
```

**A hand-written glob list cannot stay correct.** It silently misses any
workspace deeper than its last pattern, and the failure does not name the
missing COPY. Measured: the workspace at `tooling/eslint/plugins/progress`
(one level past `tooling/*/*/`) was skipped, and the build died with

```text
@n0safe-labs/config-eslint-plugins-progress:build: error TS2307:
  Cannot find module 'nanospinner'
```

— which reads like a missing dependency, not a missing copy, since the package
was installed the whole time in the installer stage.

Use a depth-agnostic discovery instead:

```dockerfile
PATHS="node_modules $(find apps packages tooling -type d -name node_modules -prune -print | tr '\n' ' ')"
```

`-prune` stops `find` descending INTO a matched `node_modules` (so nested
`node_modules` inside packages are not listed separately) while still finding
every workspace depth. Measured: 37 directories, against 36 for the glob list,
with the missing one being exactly the workspace above.

### Prune devDependencies in the BUILDER, with `bun prune --production`

The prod images drop devDependencies (type defs, build tools, test runners) so
the runtime ships only what it uses. Where that runs is not a style choice.

**In the runner it cannot work at all.** The runner receives each workspace's
`node_modules` by having it COPIED out of the builder, and it never receives the
three things `bun install` reads first:

| Needed by the install | In the runner? |
|---|---|
| `bun.lock` | no — only the builder/installer get it |
| `tooling/*/package.json` (the root manifest lists them as workspaces) | no — only `apps/` and `packages/` are materialised |
| `scripts/link-workspace-self-references.ts` (the root postinstall) | no |

so the step died on the first:

```text
error: Workspace not found "tooling/eslint"      (x7, measured)
```

**And it is not even a no-op when it does run.** `bun install --production` on
an already-populated tree removes nothing, because it treats the existing tree
as already resolved:

| Tree | Before | After `--production` |
|---|---|---|
| populated (the old runner step) | 1855 pkgs / 1777 MB | **1855 pkgs / 1777 MB** |
| clean (`rm -rf node_modules` first) | — | **1271 pkgs / 1463 MB** |

The old runner step was therefore **both broken and pointless**: it could not
run, and if it had, it would have changed nothing.

So the prune belongs in the builder, immediately after the build, where
`bun.lock`, every manifest, and the source are all present.

**Use `bun prune --production`, not `rm -rf node_modules && bun install --production`.**
Both reach the same tree (1462 MB, verified), but the two differ by 20x in time
because prune deletes what `bun.lock` does not need instead of re-resolving the
whole graph:

| Strategy | Time | Size | Self-links |
|---|---|---|---|
| `rm -rf node_modules && bun install --production` | 18s | 1462 MB | present |
| `bun prune --production` | **0.9s** | 1462 MB | **removed** |
| `bun prune --production` + re-link | 1s | 1462 MB | present |

Prune is also purely local — verified to run with `--network=none`. Note the
command is **top-level `bun prune`**; `bun pm prune` does not exist (it is not
in the `bun pm` command list).

**The re-link is not optional.** `bun prune` DELETES the self-links, because
`node_modules/<own-name> -> ../..` is not an entry in `bun.lock`. Measured: the
link is present before the prune and ABSENT after. Without it, node fails to
load any dist barrel that re-imports its own package by name:

```text
node -e 'require("./dist/cjs/index.js")'   # FAIL: Cannot find module
                                           # '@deployer/contracts-common/…'
```

bun resolves a package's own name through `exports` natively, so it is OK either
way — node is not. Hence:

```dockerfile
COPY scripts ./scripts
RUN bun prune --production && \
    bun --bun run scripts/link-workspace-self-references.ts
```

Both halves need `scripts/`, and for **two different reasons**: the installer's
`bun ci` needs it for the install-time postinstall, and this builder step needs
it because prune removes the links that postinstall created. `turbo prune`
brings neither, because a root script is not a dependency of any workspace.

No cache mount is needed: prune never resolves, so there is nothing to fetch.

Verified safe for the `api` runtime after pruning: `pg`, `drizzle-orm`,
`drizzle-kit`, `@nestjs/core`, `reflect-metadata`, `@n0safe-labs/logger` and
`drizzle-orm/node-postgres/migrator` all still resolve, `dist/main` is present,
and the image has **0 dangling symlinks**. Resolution parity with the
`rm -rf` + install arm was checked for both `node` and `bun`.

The unified `Dockerfile.prod` (api + web in one image) had the same two
problems in its runner, plus a third:

1. `bun --bun install` in the runner — same `Workspace not found` failure.
2. `node_modules` copied from the ROOT ONLY. Under the isolated linker a
   workspace does not resolve through the root tree, so this was fatal on its
   own:
   ```text
   error: Cannot find module '@nestjs/core' from '/app/apps/api/bff'
   ```
3. The hand-enumerated `node_modules/*/` glob list, missing deeper workspaces.

Its runner now copies `find`-discovered paths for every workspace, and the prune
runs in the builder like the others.

---

### Stage 3: INSTALLER

Installs dependencies using ONLY the pruned `package.json` structure from
`pruner-json`.

```dockerfile
FROM base AS installer
WORKDIR /app

# Copy ONLY the pruned package.json structure (not all workspaces)
COPY --from=pruner-json /app/out/json/ .
# Restore the ORIGINAL root manifest: turbo prune rewrites `workspaces` and
# empties `patchedDependencies`, so the original bun.lock no longer matches it.
COPY --from=pruner-json /app/package.json ./package.json
# The root postinstall script is NOT a dependency of anything, so prune drops it.
COPY scripts ./scripts
# Use the ORIGINAL bun.lock from pruner-full (not the corrupted out/bun.lock
# produced by turbo prune — see turborepo#10783, #11074).
COPY --from=pruner-full /app/bun.lock ./bun.lock

RUN --mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared \
    --mount=type=cache,target=/root/.cache \
    bun ci
```

**Key insight**: This stage only depends on `pruner-json`'s output. Source
code changes don't affect this stage's cache at all.

**Caching**: ✅ Only invalidates when a manifest or lockfile changes.

**Known bug workaround**: `turbo prune` generates a slightly corrupted
`out/json/bun.lock` (see [turborepo#10783](https://github.com/vercel/turborepo/issues/10783),
[#11074](https://github.com/vercel/turborepo/issues/11074)) — the lockfile
may not be perfectly consistent with the pruned `package.json`. The fix is
**use the ORIGINAL lockfile and the ORIGINAL root `package.json`** (restored
with `COPY --from=pruner-json /app/package.json ./package.json`). Do **not** add a
`|| bun install` fallback: `bun ci` must fail when the lockfile is genuinely
stale, so the drift is fixed in the repository instead of silently re-resolved
inside the image. All installer stages use `bun ci`.

**Doc app special case**: `apps/doc/source.config.ts` is needed at install
time for the fumadocs postinstall script. The dev installer copies it
**directly from the build context** (`COPY apps/doc/source.config.ts ...`)
instead of from `pruner-full`'s `out/full/`. The `COPY --from=pruner-full`
path was hitting a BuildKit snapshot race during parallel builds; the
direct COPY from the build context sidesteps that entirely. Trade-off:
this COPY invalidates the installer's cache when `source.config.ts`
changes — acceptable because the postinstall must rerun anyway when
the source changes. Prod installers skip postinstall
(`bun install --production`) so they don't need it.

---

### Stage 4: BUILDER (production)

Combines source code + `node_modules` and either runs the dev server or
builds the production artifacts.

```dockerfile
FROM base AS runner
WORKDIR /app

# Pruned source from pruner-full (out/full/) — local image-to-image COPY,
# no build context transfer.
COPY --from=pruner-full /app/out/full/ .

# Root config files needed for turbo workspace resolution at dev time.
# Use the ORIGINAL bun.lock (not the corrupted out/bun.lock).
COPY --from=pruner-full /app/bun.lock ./bun.lock
COPY --from=pruner-full /app/package.json ./package.json
COPY --from=pruner-full /app/turbo.json ./turbo.json

# Copy node_modules via tar to preserve symlinks
# IMPORTANT: `cd /mnt/installer` MUST happen BEFORE the globs are expanded.
# The globs `apps/*/node_modules` etc. are expanded by the shell relative to
# the current working directory. If they run from /app (the runner's dir), they
# only match node_modules dirs that already exist in the pruned source — and
# apps/<app>/node_modules is NOT part of the source, so it would be silently
# skipped and never copied, breaking module resolution at runtime.
RUN --mount=type=bind,from=installer,source=/app,target=/mnt/installer \
    cd /mnt/installer && \
    PATHS="node_modules"; \
    for d in apps/*/node_modules packages/*/node_modules packages/*/*/node_modules; do \
        [ -d "$d" ] && PATHS="$PATHS $d"; \
    done && \
    tar -cf - --exclude='*.map' --exclude='.cache' --exclude='.turbo' $PATHS | \
    tar -xf - -C /app --owner=root --group=root
```

**Why tar?** Bun workspaces use symlinks in `node_modules`. Regular `COPY`
or `cp` breaks them.

**Caching**: ⚠️ Invalidates when `pruner-full` changes (manifests only) or
when downstream build steps change the local filesystem.

---

## Cache Behavior by Change Type

### Dev images (shared workspace)

| Change | Effect |
|---|---|
| source in any app or package | workspace source COPY + bake replay; `bun ci` stays cached |
| manifest / `bun.lock` | one `bun ci` + one bake; every app image reuses them |
| `APP_SRC_DIR` / `APP` | metadata-only layer; shared rootfs reused |
| Dockerfile / `Dockerfile.base` | rebuild; install and bake caches still apply |
| no change | every stage cached |

The important difference from the old dev recipe: a dependency change no longer
reinstalls once per application. It runs once in the workspace, and the app
images only re-read that layer.

### Production images (pruned)

| Change | Effect |
|---|---|
| source in the target app | pruner-full is reused (bind mount is not in the cache key), runner/builder re-runs; ~5-15s |
| source in an unrelated app | pruner-full cached; runner/builder re-runs only for that app |
| manifest / `bun.lock` | pruner-json and pruner-full re-run, installer reinstalls; ~50-160s |
| no change | all stages cached |

> **Prod trade-off**: the bind mount keeps `pruner-full` stable across unrelated
> edits, at the cost of a source edit inside the target app not auto-invalidating
> `out/full/`. Use `docker build --no-cache` (or `docker buildx prune`) when
> iterating on the pruned source itself.

## Doc App Special Case: `source.config.ts`

`apps/doc` has a `fumadocs-mdx` postinstall that imports `source.config.ts`.

- **Dev**: the shared workspace copies it ABOVE `bun ci`
  (`COPY apps/doc/source.config.ts ./apps/doc/source.config.ts`). It is an install
  input, so it belongs with the manifests, not with the source COPY that follows
  the install.
- **Prod**: `bun ci --production` skips postinstall, so the prod installers do not
  need it; the runner gets it with the rest of `out/full/`.

## Disk and cache policy

`docker images` reports each tag's virtual size and will show every dev image as
"large" even though they share one rootfs. The number that matters is
`docker system df` (unique layers). With the shared workspace there is ONE
`node_modules` layer, ONE source layer and ONE bake layer, referenced by every
dev tag.

Keep the builder cache bounded on a dev machine:

```bash
bun run docker:disk            # read-only: system df, buildx du, builders
bun run docker:cleanup:cache   # cap regular cache at 6 GB, keep 8 GB free; keep images
bun run docker:cleanup:hard    # drop ALL build cache + images unused for 7 days
```

- Both prune modes leave **volumes** alone. `dep_output_dev`,
  `dep_builder_turbo_cache_dev`, the bun cache and the database data are not
  build cache; remove a volume only when you intend to re-seed it.
- `docker:cleanup:cache` caps `type=regular` at 6 GB / 8 GB free and
  `type=exec.cachemount` at 3 GB (buildx 0.39). The separate mount cap keeps the
  ~2.2 GB bun download cache and the Turbo bakes from being evicted with the
  big layers. Override with `DOCKER_BUILD_CACHE_MAX`, `DOCKER_MIN_FREE_SPACE` and
  `DOCKER_CACHE_MOUNT_MAX`.
- A corrupted/full containerd store can make `docker images` fail with
  `input/output error`. That is a disk/VM problem, not a Dockerfile problem:
  prune the builder, then restart Colima; if it persists, recreate the Colima
  profile (which destroys images and volumes).

## Compose-Level Caching

Current Docker Compose (v2.40+ / 2026) **does** support `cache_to: type=local`.
Dev still deliberately omits it:

- The local exporter writes a second OCI-layout copy of the layers. Cache mounts
  are **not** exported, so the 2.2 GB bun cache and the Turbo caches are not in
  it anyway.
- `docker compose up --build` builds services in parallel. Multiple writers to
  one `dest` race; one `dest` per service multiplies storage by the number of
  services.
- The builder's internal cache is already shared by every service. An export is
  pure duplication on one machine.

Use `type=registry` (or `type=gha` in CI) only when the cache must cross
machines. `BUILDKIT_INLINE_CACHE=1` is a no-op without
`cache_to: type=inline`; it has been removed from the dev compose files.

### BuildKit GC on Colima

The default GC is sized from the VM's disk. On this machine the daemon reports
`Max Used Space: 13.97GiB` — it will happily fill the whole 19 GiB VM, and the
host's sparse disk file grows with it. Two levers, in order of reliability:

1. **`bun run docker:cleanup:cache`** (the `docker-disk.sh` script). It applies
   the caps immediately, using flags buildx 0.39 actually supports:

   ```bash
   docker buildx prune -f --filter type=regular --max-used-space 6GB --min-free-space 8GB
   docker buildx prune -f --filter type=exec.cachemount --max-used-space 3GB
   ```

   The separate cache-mount cap is deliberate: the default 48h/512MB rule
   includes `exec.cachemount`, so a single global cap would evict the ~2.2 GB
   bun download cache instead of the old install layers. Run this weekly, or
   after a big rebuild.

2. **Colima's daemon config.** Some Colima versions persist a `docker.builder.gc`
   block into `/etc/docker/daemon.json`; others rewrite `colima.yaml` on start
   (observed here: the block disappeared after `colima restart`). If you edit
   `~/.colima/default/colima.yaml`, verify it survived:

   ```yaml
   docker:
     builder:
       gc:
         enabled: true
         defaultKeepStorage: "6GB"
   ```

   ```bash
   colima restart
   docker buildx inspect colima | sed -n '/GC Policy/,$p'
   cat ~/.colima/default/colima.yaml | sed -n '/^docker:/,+4p'
   ```

   If the block is gone, the daemon does not support it in this Colima build;
   use the script. Never rely on the default policy: it is derived from the VM
   disk, not from the host, and `--filter until=48h` keeps today's duplicated
   installer layers.

   After pruning, `colima ssh -- sudo fstrim -av` returns freed blocks to macOS.
   If `docker buildx du` still shows a large cache but the host file does not
   shrink, a Colima restart is needed before fstrim.

### Other compose caching practices

- `pull_policy: never` for locally-built images (one-shot jobs use `pull_policy: build`).
- Mesh nodes share one image via `image:`; no rebuild per node.
- `docker compose ... up --watch` uses `develop.watch`: only manifest/lockfile/
  Dockerfile changes trigger `rebuild`, everything else is a fast `sync`.
- BuildKit cache mounts are global to the active builder, not to a compose
  project. Use the `colima` context everywhere; a second context is a second,
  empty cache and a second image store.

## Why Not Share Dockerfile Stages?

Docker does NOT support importing stages from external Dockerfiles. Each Dockerfile must be self-contained.

**Alternatives considered:**
1. **Single unified Dockerfile with ARGs** - Possible but complex
2. **Pre-built base image** - Requires separate build + registry
3. **Copy-paste stages** - Current approach, explicit and simple

---

## Recommendations

1. **Dev: one workspace stage, one install.** Do not reintroduce `turbo prune` or
   `bun ci` into `Dockerfile.app.dev`; the pruned path belongs to production.
2. **Dev: keep `ARG APP` in the final stage.** Any build arg declared before the
   workspace layers makes them per-application and destroys the sharing.
3. **Prod: keep the two-stage pruner.** `pruner-json` + `pruner-full` is the
   canonical production pattern; it eliminates the heavy `COPY . .` and gives
   cross-service cache isolation via bind mount.
4. **Use BuildKit cache mounts** — `--mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared` (never mount `/root/.bun` itself — see "One bun download cache").
5. **Prod: preserve symlinks with tar** — never use a plain `COPY` for a pruned
   `node_modules` tree.
6. **Prod: use the original `bun.lock`** — the pruned one is buggy; always copy
   from `pruner-full`'s root.
7. **Prod: use `out/full/` directly** — the pruner already produces the exact
   pruned source.
8. **Keep postinstall scripts minimal** — a workspace postinstall that reads a
   source file becomes an install input in the dev workspace.
9. **Force a pruned-tree rebuild** when iterating on source inside the target
   app: `docker build --no-cache` or `docker buildx prune`. Dev watch mode does
   not need this.

## Optimized Tar Pattern for `node_modules`

The runner/builder stages copy `node_modules` from the installer. The previous implementation used multiple independent `tar cf | tar xf` invocations (one per `node_modules` directory), which was slow (40-55s per service). The new pattern uses a single `tar -cf -` with all paths as args.

### Why a single tar

Concatenated tar streams (e.g., `{ tar -cf - ...; tar -cf - ...; } | tar -xf -`) **silently lose per-directory content during extraction** because the extraction of the first stream consumes parts of the second stream. This was confirmed during testing: per-package `node_modules` (e.g., `tooling/vitest/node_modules/@types/node`) appeared empty in the extracted image.

The fix is to pass ALL paths as arguments to ONE `tar -cf -` invocation, so a single tar archive is produced.

### The pattern

````dockerfile
RUN --mount=type=bind,from=installer,source=/app,target=/mnt/installer \
    # IMPORTANT: `cd /mnt/installer` MUST happen BEFORE the globs are expanded.
    # The globs `apps/*/node_modules` etc. are expanded by the shell relative to
    # the current working directory. If they run from /app (the runner's dir),
    # they only match node_modules dirs that already exist in the pruned source
    # — and apps/<app>/node_modules is NOT part of the source, so it would be
    # silently skipped and never copied, breaking module resolution at runtime.
    cd /mnt/installer && \
    # Build the path list first, only including existing directories
    # (avoids shell glob errors when no matches at a given depth)
    PATHS="node_modules"; \
    for d in apps/*/node_modules \
             packages/*/node_modules \
             packages/*/*/node_modules; do \
        [ -d "$d" ] && PATHS="$PATHS $d"; \
    done && \
    # Single tar -cf with all paths as args → single tar archive
    # Excludes *.map source maps, .cache and .turbo noise
    tar -cf - --exclude='*.map' --exclude='.cache' --exclude='.turbo' $PATHS | \
    tar -xf - -C /app --owner=root --group=root
````

### Why 3 globs for packages

The project has nested package directories:
- `apps/*/node_modules` (1 level deep — `apps/web/node_modules`, `apps/setup/node_modules`, …)
- `packages/*/node_modules` (1 level deep — `packages/types/node_modules`, …)
- `packages/*/*/node_modules` (2 levels deep — `tooling/vitest/node_modules`, `packages/transport/orpc/node_modules`, …)

The original `find -name node_modules` was recursive, so it caught everything. Shell globs are not recursive, so we need explicit globs at each depth.

### Performance impact

| Pattern | Cold build step | Cached rebuild |
|---|---|---|
| Old (multi-tar with `find`) | 40-55s per service | 1-2s |
| **New (single-tar with PATHS list)** | **~25s per service** | **~0.1s** |

Measured on the `mesh-6` build for `api-cli`: **43.3s → 24.9s** (~42% faster).

## Optimized Source Pattern: `out/full/`

The previous architecture had a `source-copier` stage that:
1. Did `COPY . .` (full build-context transfer, ~3.78MB)
2. Ran a complex bash script with `find` and `cp -r` to extract pruned source

But the `pruner-full` stage already produces `out/full/` containing the EXACT pruned source. The current architecture skips the `source-copier` stage entirely:

````dockerfile
FROM base AS runner
WORKDIR /app

# Pruned source from pruner-full (out/full/) — local image-to-image COPY
# No build-context transfer. out/full/ already contains source, package.json,
# bunfig.toml, .npmrc, AND the source.config.ts the doc installer needs.
COPY --from=pruner-full /app/out/full/ .
# bun.lock isn't in out/full/ (turbo prune keeps it in the pruner root) —
# copy it from pruner-full's root, which has the original (non-corrupted) file
COPY --from=pruner-full /app/bun.lock ./bun.lock
COPY --from=pruner-full /app/package.json ./package.json
COPY --from=pruner-full /app/turbo.json ./turbo.json

# .env files aren't in out/full/ (typically gitignored); restore via bind mount
RUN --mount=type=bind,from=pruner-full,source=/app,target=/mnt/pruner-full \
    mkdir -p /app/apps/api/bff && \
    for f in /mnt/pruner-full/apps/api/bff/.env*; do \
        [ -f "$f" ] || continue; \
        cp "$f" /app/apps/api/bff/; \
    done
````

### Why this works for doc (which previously needed config-copier)

The doc app needs `source.config.ts` at `bun install` time for the fumadocs
postinstall script. Previously this required a `config-copier` stage that
bound the build context. The current approach works because **`out/full/`
already contains the source.config.ts** (verified: `out/full/apps/doc/source.config.ts`
is produced by turbo prune).

The dev installer additionally copies `source.config.ts` from
`pruner-full`'s `out/full/` directly, so `bun ci` can run fumadocs' postinstall:

```dockerfile
COPY --from=pruner-full /app/out/full/apps/doc/source.config.ts ./apps/doc/source.config.ts
```

Prod installers skip postinstall (`bun ci --production`) so they don't need
this line.

### Resulting stage count

- `api` / `web` / `doc` dev: 5 stages (`base → pruner-json → pruner-full → installer → runner`)
- `api.cli` dev: 5 stages (`base → pruner-json → pruner-full → installer → runner`)
- `api` / `web` / `doc` prod: 6 stages (`base → pruner-json → pruner-full → installer → builder → runner`)
- `doc` dev: 5 stages (with the extra `source.config.ts` copy in the installer)
- `doc` prod: 6 stages (no extra copy needed)

## Why the Two-Stage Pruner?

The old single-pruner pattern (`FROM base AS pruner` + `COPY . .` + `turbo prune`)
invalidated the pruner on **every file change** in the repo — including files
in completely unrelated apps. With the two-stage pattern:

| Aspect | Old (single pruner) | New (pruner-json + pruner-full) |
|---|---|---|
| Files snapshotted into the build | ALL files in the repo | Only manifests |
| Cache key for prune stage | All files (huge) | Manifests only (tiny) |
| Source-only change in `apps/web/` (when building `api`) | Invalidates `bff` pruner | **Cached** ✅ |
| Source change in `apps/api/bff/src/...` (when building `bff`) | Invalidates `bff` pruner | Stale `out/full/` (trade-off, see Scenario 1) |
| `bun install` cache invalidation on source change | Yes | **No** ✅ |

The trade-off is that source changes inside the target app do not
auto-invalidate `pruner-full` (because the bind mount is not in the cache
key). In practice, this only matters when iterating on source code inside
the service you're building; cross-service edits in unrelated apps still
hit the cache (the main win). To force a rebuild, use
`docker build --no-cache` or `docker builder prune`.

## Turbo Build Cache (Persistent Across Builds)

The `bun x turbo run build` step in the runner writes to `/app/.turbo/`. To make the turbo cache survive between builds (and across services), wrap the build step with a BuildKit cache mount keyed on a service id:

````dockerfile
RUN --mount=type=cache,target=/app/.turbo,sharing=locked,id=turbo-bff-dev \
    --mount=type=cache,target=/app/apps/api/bff/.turbo,sharing=locked,id=turbo-bff-dev \
    --mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared \
    bun x turbo run build --filter=@deployer/bff... --filter=!@deployer/bff
```

Use a distinct `id` per service (`turbo-bff-dev`, `turbo-web-dev`, `turbo-doc-dev`) so each service has its own persistent cache.

## `sharing`: `shared` for bun, `locked` for everything else

A cache mount's `sharing` mode decides whether concurrent builds run in
parallel or queue behind each other.

| Cache | Mode | Why |
|-------|------|-----|
| `/root/.bun/install/cache` | **`shared`** | Bun's download cache is content-addressed and written with atomic renames, so concurrent installs add new entries safely. |
| `/root/.cache` | **`shared`** | Same reasoning; not a bun-owned path but equally append-only in practice. |
| `/var/cache/apk` | `locked` | apk's database is mutable state; concurrent writers corrupt the index. |
| `/tmp/turbo-restore` | `locked` | Extracted in place and read back by the same build. |
| `apps/*/.next/cache` | `locked` | Turbopack mutates its cache in place. |

**`sharing=locked` holds an exclusive lock for the WHOLE `RUN`**, not just the
write. Measured consequence: every image that shared the bun cache built
serially — the dependency-builder could not install while an application was
installing, and the four application images queued behind one another at each
bun step. Builds that should have run in parallel ran one after another.

Omitting `sharing` entirely gives `shared`, but the **`id` is still required**
(see below), so every bun mount states both explicitly.

**Do not "fix" this by dropping the cache mount.** The cache mount is what
keeps `bun install` from re-downloading every package on every build; removing
it trades a serialization bug for a far worse download bug.

---

## One bun download cache: the `id`, the target, and `globalStore`

Three separate defects live in this one area. All three were measured, not
inferred.

### 1. The cache `id` must be explicit, because it DEFAULTS TO THE TARGET

BuildKit derives a cache mount's id from its `target` when no `id` is given. So
`target=/root/.bun` and `target=/root/.bun/install/cache` are **two different
caches**, not one. Dockerfiles that used the former silently got a second,
independent download cache and shared nothing with the rest of the repository.

Every bun mount in this directory therefore names the cache:

```dockerfile
--mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared
```

That single id is what makes the packages downloadable once for the whole
repository instead of once per image.

### 2. Never mount `/root/.bun` — it hides the global tools it installs

Bun's global bin directory is `/root/.bun/install/global`, and
`/usr/local/bin/<tool>` is a **symlink into it**:

```text
/usr/local/bin/turbo -> ../../../../root/.bun/install/global/node_modules/turbo/bin/turbo
```

Mount a cache over the whole `/root/.bun` and the symlink dangles as far as the
**image layer** is concerned — the mount is not committed to it. Measured:

```text
WHOLE-mount turbo:  NONE          # --mount=target=/root/.bun
CACHEONLY-mount turbo: /usr/local/bin/turbo
```

So the mount that "looks like it caches bun's cache" actually discards the very
tool it just installed. Mount `/root/.bun/install/cache` and leave the rest of
`/root/.bun` in the layer, where the symlink resolves.

### 3. `install.globalStore = true` cannot survive a BuildKit cache mount

`bunfig.toml` sets `globalStore = true`, which links
`node_modules/.bun/<pkg>` at an **absolute** path inside the same cache mount:

```text
node_modules/.bun/zod@4.6.7 -> /root/.bun/install/cache/links/zod@4.6.7-34ecec2bd54c0415
```

`symlink()` resolves each of those links to whichever `bunfig.toml` is found
from that directory upward, and `turbo prune` copies `bunfig.toml` into both
`out/json/` and `out/full/` — so **every pruned image build inherits the
setting** whether or not anyone intended it. The links then ship without their
targets, because the cache mount is not in the layer. Measured in a built
image:

```text
$ test -d node_modules/.bun/zod@4.6.7    # with globalStore on
NO
$ ls node_modules/.bun/is-odd@3.0.1/
ls: ... No such file or directory
$ bun -e 'require("is-odd")'
error: ENOENT reading "/app/node_modules/is-odd"
```

Every Dockerfile in this directory therefore opts out for the build:

```dockerfile
ENV BUN_INSTALL_GLOBAL_STORE=0
```

The env var overrides `bunfig.toml`, so the HOST keeps the fast store (a warm
`rm -rf node_modules && bun install` is an order of magnitude faster) while the
IMAGE gets real directories. Verified on the `api` installer stage: **0 dangling
symlinks, 1855 real directories in `node_modules/.bun`**, and the remaining
intra-store links relative and resolving.

**The store is not a caching win inside a Docker build anyway** — the build's
win comes from the download cache in point 1, and the installed tree has to be
materialised into the image regardless, because a cache mount cannot be.

---

## Turbopack Build Cache (Persistent Across Builds)

`turbopackFileSystemCacheForBuild` writes Turbopack's compilation cache to
`apps/<app>/.next/cache`, which `next build` deliberately preserves when it
cleans the dist dir (`cleanDistDir` keeps `cache|dev|lock|trace`).

In a container build that directory is worthless unless it is mounted — a plain
`RUN` discards it with the layer. The build-time prod images therefore wrap the
build step in a BuildKit cache mount:

```dockerfile
RUN --mount=type=cache,target=/app/apps/web/.next/cache,sharing=locked,id=turbopack-web-prod-build \
    bunx turbo run build --filter=@deployer/dashboard... --remote-only
```

`sharing=locked` prevents concurrent builds from corrupting the same cache; the
`id` is distinct per app (`turbopack-web-prod-build`, `turbopack-doc-prod-build`).

Two consequences to keep in mind:

1. **A BuildKit cache mount is not committed to the image layer.** The runner
   stage must recreate an empty `.next/cache` (`mkdir -p` + `chown
   nextjs:nodejs`) — the runtime still needs it writable for the incremental
   (ISR/fetch) cache.
2. **The runtime prod images build at container start**, where no BuildKit cache
   exists. They take the volume route instead (see
   `.docs/guides/DOCKER-BUILD-STRATEGIES.md`).

The swarm stack (`docker-stack.deploy.yml`) deliberately has **no** cache volume:
`update_config.order: start-first` with `max_replicas_per_node: 1` lets two
replicas overlap on one node during a rolling update, and two Turbopack processes
writing one cache directory would corrupt it.

---



---

## File Structure

```
infra/docker/builder/
├── AGENTS.md                                # This file
├── Dockerfile.base                          # single source of shared-* stages
├── sync-base.ts                             # copies the blocks into each Dockerfile
├── app/
│   ├── Dockerfile.app.dev                   # dev: one workspace, targets `app` (default) + `builder`
│   └── entrypoint-app.sh                    # volume/baked entrypoint
├── api/Dockerfile.api.prod                  # API tier production build
├── dashboard/Dockerfile.dashboard.prod      # dashboard production build
├── doc/
│   ├── Dockerfile.doc.build-time.prod
│   └── Dockerfile.doc.runtime.prod
├── node-agent/Dockerfile.svc-node-agent       # prod host-container image (dev uses app/Dockerfile.app.dev)
└── setup/Dockerfile.setup.prod
```

`relay/Dockerfile.relay` is a separate, hosted image (`apps/relay`); it is not
used by any Compose service and is published by the release script, not by the
platform stack.

---

File: `infra/docker/builder/AGENTS.md` — Documents the multi-stage Docker build architecture.
