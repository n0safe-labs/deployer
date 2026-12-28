# Docker Builder AGENTS — Multi-Stage Build Architecture

> **Current production runner architecture (2026-12)**
>
> - **Build stages only** use `shared-prod-build-base` (Bun 1.5.0 Alpine + node/tar/jq + global turbo/node-gyp),
>   `shared-prod-build-tools` (python3/make/g++/gcc/musl-dev), `shared-prod-workspace` and `shared-prod-builder`. They
>   never ship in a runner.
> - **Production workspace is shared by every prod builder.** `shared-prod-workspace` (`FROM shared-prod-build-tools`)
>   copies install inputs, runs ONE strict full `bun ci` (shared bun download + xdg caches), strips `node_modules`
>   source maps, copies sources, then runs ONE internal-package bake (`vendor/tooling/bin-pkg-build` +
>   `bunx turbo run build --cache-dir=/turbo-cache --filter='!./apps/**' --filter='!@n0safe-labs/pkg-build'`) using
>   shared `deployer-turbo-cache` at `/turbo-cache`. There is no per-app `turbo prune`, `bun ci`, or bake; the old
>   `shared-prod-pruner-json`, `shared-prod-pruner-full`, `shared-prod-installer`, `shared-prod-install` and old builder
>   prelude are removed.
> - **Production runners** are compiled per-app Bun AOT binaries built with `bun compile --no-script --aot --trim` (Bun 1.5):
>   API tier, node-agent, relay, both doc files, and the compiled Next standalone dashboard/setup. They run on either a
>   `FROM scratch` rootfs built by `shared-prod-runtime-rootfs` (musl/libstdc++/CA/busybox, non-root uid 1001) or a
>   tiny Alpine stage with only that app's external tools (`runner-git`/`runner` for git/ssh/Docker CLI/buildpacks;
>   node-agent for wireguard/iptables).
> - API targets: `runner-scratch` (bff, health, identity, orchestrator, jobs, agent, worker-delivery, worker-maintenance,
>   worker-reconciliation), `runner-git` (project, fleet), `runner` (runtime and worker-execution, with Docker
>   CLI/compose/buildx + nixpacks/railpack/pack). Compose/release select the target per app.
> - Healthchecks: API/relay/doc binaries use `--healthcheck`; dashboard/setup scratch runners use busybox `/bin/wget`
>   on `/health` (3000) and `/setup/health` (3016); node-agent has no image `HEALTHCHECK` and compose probes HTTP
>   `http://<global-ip>:3106/health` with busybox `wget` (`common/node-agent/docker-compose.config.yml`).
> - Doc production: `Dockerfile.doc.build-time.prod` (static export embedded via `--asset ./out`). `Dockerfile.doc.runtime.prod`
>   filename is retained for compatibility but now builds the same static compiled image — no runtime build.
> - Per-app builders inherit `shared-prod-builder` (`FROM shared-prod-workspace AS builder`): API/node-agent/relay just
>   compile-entry + AOT compile; setup builds `apps/setup/ui` then `apps/setup`; dashboard builds `apps/dashboard`
>   (declarative routing then next build); both doc prod Dockerfiles build `apps/doc` directly with `bun run build`.
> - Production runners contain **no Bun CLI / bun binary / turbo / node_modules / package manager**.
>
> The historical notes below describe the removed pruner/installer cache strategy, and the dev sections describe dev
> workspace sharing; where they say production runners are `FROM base`, carry `node_modules`, or build Next at runtime,
> the summary above wins. Old detailed pruner/installer sections are removed or marked historical.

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

PROD:   BASE -> BUILD-TOOLS -> WORKSPACE -> BUILDER -> RUNNER
                                      (one shared install + internal-package bake)
       RUNTIME-ROOTFS -> scratch RUNNER
```

The production path is the shared build-base -> build-tools -> workspace -> builder chain,
then per-app build/compile steps and a compiled runner. Every production Dockerfile
shares the same workspace install and internal-package bake; no stage prunes or installs
per application. The dev path is also one shared workspace stage, but installs/prunes for
development and copies the full source tree for all nine containers plus the
dependency-builder.

```mermaid
flowchart TB
    subgraph DEV["Dev images — one rootfs"]
        DBASE["shared-dev-base<br/>alpine + toolchain + node 22<br/>no docker CLI/buildpacks, no global turbo"]
        WS["workspace<br/>COPY manifests -> bun install + prune -> COPY sources<br/>strip apps -> local turbo symlink + map strip -> git baseline/gc -> turbo bake"]
        APP["app (default target)<br/>entrypoint + APP/APP_SRC_DIR metadata<br/>svc-runtime: docker CLI + buildpacks"]
        BUILDER["builder target<br/>dependency-builder CMD"]
        DBASE --> WS
        WS --> APP
        WS --> BUILDER
    end

    subgraph PROD["Production images — shared workspace, per-app compile"]
        PBASE["shared-prod-build-base"]
        PTOOLS["shared-prod-build-tools"]
        PWS["shared-prod-workspace<br/>one strict bun ci -> source COPYs -> one internal-package bake"]
        PB["shared-prod-builder<br/>FROM shared-prod-workspace AS builder"]
        PR["runner<br/>per-app build/compile -> AOT binary"]
        ROOTFS["shared-prod-runtime-rootfs"]
        PBASE --> PTOOLS
        PTOOLS --> PWS
        PWS --> PB
        PB --> PR
        ROOTFS --> PR
    end
```

> **Note**: the old `source-copier`, pruner and installer stages are gone. All production
> builders inherit `shared-prod-workspace`; each Dockerfile adds only its per-app
> build/compile steps and runner.

## The build context is the PRODUCT root

Every compose `build:` in `infra/docker/compose/` sets `context:` to the product root (`products/internal/deployer`) — `../../..` from `compose/`, `../../../../..` from `compose/common/<service>/`. Three consequences, all load-bearing:

1. **The install inputs are the product's own.** `package.json` (its `workspaces` + `catalogs`), `bun.lock`, `turbo.json` and `patches/` are the files at the context root. The superproject root is _not_ a valid context: its manifest has no `catalogs`, does not list the product's workspaces, and installing there dies with `catalog "build" is not defined in the root package.json`.
2. **The product's `.dockerignore` applies.** It lives at the context root, so the context is ~37 MB; a superproject-root context transferred 5.8 GB (`.claude/worktrees`, `node_modules`, `.git`).
3. **`vendor/` is part of the context and of the workspaces.** The `@n0safe-labs/*` packages the product's manifests resolve by name are _copies_ synced by `scripts/product.ts` (`bun run ws link on <product>`, or any `bun run product <product> …` on a linked product). A stale `vendor/` fails the build with `@n0safe-labs/… failed to resolve`, so sync before building.

The product's committed `bun.lock` is the registry-mode one (`scripts/product.ts` installs with `--no-save`); with `vendor/` present it must still describe the tree. Production `shared-prod-workspace` runs strict `bun ci` — there is deliberately no `|| bun install` fallback — so a stale lockfile or vendor mismatch fails the build instead of silently re-resolving inside the image. Dev's shared workspace runs `bun install` because its context carries the local vendor workspaces while the committed lockfile is registry-shaped. Run `bun install` at the product root, commit `bun.lock`, and rebuild.

## Shared stages (`Dockerfile.base` + `sync-base.ts`)

A Dockerfile cannot include another, and BuildKit keys a layer on the text of its
instruction, so images share layers only if that text is identical.
`Dockerfile.base` is the single source of these shared blocks:

| Block                        | Used by                                                    | Holds                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared-prod-build-base`     | api, setup, doc, dashboard, node-agent, relay build stages | alpine via `deployer-apk-cache`, nodejs, tar/jq, global turbo/node-gyp, `NODE_ENV=production` (build-only)                                                             |
| `shared-prod-runtime-rootfs` | scratch prod runners                                       | minimal musl + libstdc++ + CA + busybox rootfs                                                                                                                         |
| `shared-prod-build-tools`    | prod workspace/builder stages                              | `FROM shared-prod-build-base`; shared native toolchain (`python3 make g++ gcc musl-dev`) via `deployer-apk-cache`; never in runners                                    |
| `shared-prod-workspace`      | all prod build stages                                      | `FROM shared-prod-build-tools`; install inputs, ONE strict full `bun ci`, source COPYs, ONE internal-package bake into shared `deployer-turbo-cache` at `/turbo-cache` |
| `shared-prod-builder`        | prod builder                                               | `FROM shared-prod-workspace AS builder`; per-app build/compile steps follow                                                                                            |
| `shared-dev-base`            | `app/Dockerfile.app.dev`                                   | alpine via `deployer-apk-cache`, dev toolchain, nodejs compat, global node-gyp; no Docker CLI/buildpacks or global turbo                                               |
| `shared-dev-workspace`       | `app/Dockerfile.app.dev`                                   | ONE `bun install` + prune, full source copied after install, local turbo symlink, source-map strip, `git gc`, package bake                                             |

`sync-base.ts` emits blocks into each prod Dockerfile in this order: `shared-prod-build-base`,
`shared-prod-runtime-rootfs` where present (api, setup, both doc files, dashboard, relay; not node-agent),
`shared-prod-build-tools`, `shared-prod-workspace`, `shared-prod-builder`. Production build stages inherit
`shared-prod-build-base` / `shared-prod-build-tools`, so their toolchain layers are shared and copied by
`sync-base.ts` into every prod Dockerfile. The apk installs repeat the same
`RUN --mount=type=cache,id=deployer-apk-cache,target=/var/cache/apk,sharing=locked` text so they share the warm
apk package cache instead of bloating layers with `--no-cache` index/packages.

`shared-prod-workspace` does the install and internal-package bake ONCE for every production builder. It COPYs
install inputs, runs ONE strict full `bun ci` with the shared `deployer-bun-downloads`
(`/root/.bun/install/cache`) and `deployer-xdg-cache` (`/root/.cache`) mounts and strips `node_modules` source
maps, COPYs the source trees, then runs ONE internal-package bake using the shared `deployer-turbo-cache` mount at
`/turbo-cache` (plus optional turbo token/team/api secrets, `deployer-bun-downloads` and `/root/.cache`). Source
edits reuse the install layer; manifest/lock/bunfig/patch edits rerun the install once for every prod builder.
There is no per-app pruned install.

`app/Dockerfile.app.dev` carries **two** blocks, in this order: the dev base, then
the workspace. The workspace block begins `FROM shared-dev-base AS workspace`, so
the second stage inherits the first.

- Edit a base in `Dockerfile.base`, then run `bun infra/docker/builder/sync-base.ts`
  (`--check` fails on drift).
- No build args or app-specific values in shared blocks: it would make the layer
  per-application and share nothing. Only `api/Dockerfile.api.prod` declares
  `PRUNE_SCOPE`/`APP_DIR`/`APP_PORT` and validates `PRUNE_SCOPE`+`APP_DIR`; the
  other prod Dockerfiles retain their existing `PRUNE_SCOPE` arg (with defaults,
  no validation) for compose compatibility. Shared stages use none of them.
- Prod and dev stay separate bases: a union would ship git/python/g++/node 22 in
  every production runner.

### Compiled production binaries (Bun 1.5)

- `bun compile` is Bun 1.5's AOT compiler (short for `bun build --compile --aot`). Every prod compile runs
  `bun compile --no-script --aot --trim`: `--trim` removes unused Bun/Node APIs; `--no-script` avoids package.json
  `compile` scripts. `--asset <path>` embeds runtime assets (`./migrations` for API/node-agent, `./out` for doc,
  `.next`/`public` for Next apps). API/node-agent/relay also pass `--external` for optional Nest integrations.
- Host-platform only: the binary targets the build host (Alpine x64/arm64 musl). Do not add `--target=bun-linux-*-musl`
  or an arch case — the Alpine builder matches the runner's arch/libc.
- `--trim` disables bunfig autoload. No `--aot-allow-code-from-disk` or `--compile-autoload-*` flags were added
  (verified on the setup standalone compile test); containers pass env via compose.
- Next dashboard/setup: the builder copies `public` + `.next/static` into `.next/standalone`, then compiles
  `./apps/<app>/server.js "./apps/<app>/.next/server/**/*.js"` with `--asset ./apps/<app>/.next --asset ./apps/<app>/public`
  to `/out/apps/<app>/server`. The scratch runner copies only the binary plus a writable `.next/cache` (uid 1001) and
  sets `WORKDIR /app/apps/<app>`. No on-disk manifests/node_modules needed at runtime. Setup standalone compile+run was
  verified locally (dashboard Docker build unverified).
- Healthchecks: API/relay/doc use the compiled binary's `--healthcheck`; dashboard/setup scratch runners use
  busybox `/bin/wget -q -O /dev/null http://127.0.0.1:<port>/...` (`/health` :3000, `/setup/health` :3016), and setup
  prod compose already uses `/bin/wget ... http://127.0.0.1:3016/setup/health`
  (`common/setup/docker-compose.config.prod.yml`). Node-agent has no image `HEALTHCHECK`; compose probes HTTP
  `http://<global-ip>:3106/health` with busybox `wget` on each global IPv4 address
  (`common/node-agent/docker-compose.config.yml`).

## The dev workspace: one install, one source tree, one bake

`shared-dev-workspace` is the whole dev architecture. It runs, in order:

1. `COPY` the install inputs: root manifests/lock/bunfig (`.npmrc` too) —
   `COPY package.json bun.lock* bunfig.toml .npmrc ./` — every workspace
   `package.json` (`COPY --parents **/package.json ./`), the root postinstall
   script `scripts/link-workspace-self-references.ts`, `apps/doc/source.config.ts`
   (fumadocs-mdx's postinstall), the launcher targets for workspace bins (Bun only
   links a bin whose target exists): `vendor/tooling/bin-pkg-build/bin`,
   `vendor/tooling/bin-compose/src/cli.ts`,
   `vendor/tooling/check-product/src/cli.ts`,
   `vendor/tooling/bin-declarative-routing/dist`,
   `packages/config/env/src/cli.ts`, `tooling/dependency-builder/src/main.ts`,
   and `patches/`. No full `turbo.json`, `.gitignore`, `scripts/` or `vendor/`
   before install; the full trees are source COPYs after install.
2. Install `RUN` with one shared bun download cache and `deployer-xdg-cache` at
   `/root/.cache` (`sharing=shared`): `bun install`, then `bun prune`, the root
   self-link script, the turbo symlink and the `node_modules` source-map strip.
   The prune drops the optional peer tree `better-auth` pulls in (Next +
   `@next/swc`, ~367 MB measured on `svc-health`) and wrong-platform native
   packages, while keeping devDependencies. It also removes the self-links,
   hence the re-link (`bun --bun run scripts/link-workspace-self-references.ts`).
   `DEV_OMIT_PEERS=1` additionally drops optional peers (`--omit=peer`); it is
   opt-in because the shared store serves Next apps and API services at once.
   The default plain `bun prune` still drops wrong-platform native packages.
   Then it symlinks the lockfile-installed workspace turbo into
   `/usr/local/bin/turbo` (no duplicate global binary) and deletes `*.map` from
   `/app/node_modules` (~550 MB dead weight).
3. `strip-applications.ts /app`, using the exact function the runtime uses.
4. `COPY` the source tree after the install: `turbo.json`, `.gitignore`,
   `scripts/`, `apps/`, `packages/`, `tooling/` and `vendor/`.
5. `git init && git add -A && git add -f vendor && git commit && git gc --prune=now`
   — a baseline so Turbo hashes only what git tracks, not per-process temp
   files; `gc` packs it (~47 MB to ~16 MB).
6. `turbo run build --filter='!./apps/**'` with `PKG_BUILD_KEEP_DIST=1`, writing
   the bake cache to the `deployer-turbo-bake` mount (`/root/.turbo-bake`,
   `sharing=locked`); delete `*.map` from `dist/` outputs under `packages/`,
   `tooling/` and `vendor/`, then copy the cache mount to `/opt/turbo-cache`.

Because only actual install inputs sit above the install `RUN`, edits under
`apps/`, `packages/`, `vendor/`, `tooling/`, `scripts/` or `turbo.json` no
longer invalidate that huge layer — they replay the source COPYs and bake.
Only manifest/lock/bunfig/patch changes invalidate the install.

Every dev application image and the dependency-builder inherit this stage with
`FROM workspace`. BuildKit stores its layers once and every tag references them;
the per-application stages add only image config (`WORKDIR`, `ENV`, `ENTRYPOINT`,
`CMD`), per-app runtime tools and an optional production toolchain removal
(`APP_INSTALL_PRODUCTION`). Runtime-only
deployment tooling — Docker CLI/compose/buildx (apk install using
`deployer-apk-cache`) plus nixpacks v1.41.0, railpack v0.44.0, pack v0.40.11
(tarballs cached under `deployer-dev-tools` at `/tmp/dev-tools`, keyed by
version/arch so a warm cache avoids the network) — is installed in the final
`app` stage only when `APP=@deployer/svc-runtime`; the `svc-node-agent`
conditional apk install also uses `deployer-apk-cache`. The `builder` target
and every other app image get none. There is no `turbo prune`, no
per-application `bun ci`, and no per-application `node_modules` in dev.

### Why the dev image is not pruned

A pruned per-app install was the right shape for the old production pipeline and
the wrong shape for a dev image. Nine dev applications, all changing while the
stack runs, each produced a different `node_modules` layer, so nothing below the
shared base could be reused. The full workspace is one layer set for all of them.
Production now uses the same shared-workspace shape: `shared-prod-workspace`
installs once and bakes internal packages once for every prod builder; there is
no per-app `turbo prune` or `bun ci`.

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
what `turbo run --filter` accepts. `APP_SRC_DIR` is the source
**directory** (`api/tier/health`), because that is what the runner `WORKDIR`s
into. They coincided for the original four apps and stopped agreeing when services
arrived; deriving one from the other produces `/app/apps/@deployer/svc-health`, a
directory that never exists.

### The two dependency modes

| Mode     | Used by       | Source of internal packages                            |
| -------- | ------------- | ------------------------------------------------------ |
| `volume` | compose dev   | `dep-output` volume, written by the dependency-builder |
| `baked`  | `prod`, swarm | the image's baked `dist/` trees                        |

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
- `/root/.cache`, `id=deployer-xdg-cache`, `sharing=shared` — xdg cache for dev
  installs and prod `shared-prod-workspace` installs.
- `/var/cache/apk`, `id=deployer-apk-cache`, `sharing=locked` — shared apk
  package cache for `shared-dev-base`, `shared-prod-build-base`,
  `shared-prod-build-tools`, the dev per-app tool apk installs and the
  node-agent conditional apk install; keeps the package index out of image
  layers.
- `/tmp/dev-tools`, `id=deployer-dev-tools`, `sharing=locked` — svc-runtime
  nixpacks/railpack/pack tarball download cache in the final dev `app` stage;
  entries are version/arch-named, so a warm cache avoids the network.
- `/turbo-cache`, `id=deployer-turbo-cache`, `sharing=shared` — prod
  `shared-prod-workspace` internal-package bake Turbo cache, shared by every
  production builder.
- `/root/.turbo-bake`, `id=deployer-turbo-bake`, `sharing=locked` — the dev
  bake's Turbo cache. `--cache-dir` is not part of a task hash, so the mount can
  move without invalidating entries; the copy to `/opt/turbo-cache` keeps the
  path `cacheDirFor()` reads.

### What a change invalidates

| Change                                                                             | Dev effect                                                    |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| source under `apps/`, `packages/`, `tooling/`, `vendor/`, `scripts/`, `turbo.json` | source COPY + bake replay; install stays cached               |
| `package.json` / `bun.lock` / `bunfig.toml` / patch in the workspace               | install + bake re-run once; every app image reuses the result |
| per-app `APP` / `APP_SRC_DIR`                                                      | metadata-only layer; shared layers reused                     |
| Dockerfile / base                                                                  | rebuild, but the install, apk and bake caches still apply     |

## The `dev-dependency-builder` profile's two targets

The `dev-dependency-builder` profile builds from **one file** with two targets:

| Target          | File                                         | Carries                                | Builds internal packages                    |
| --------------- | -------------------------------------------- | -------------------------------------- | ------------------------------------------- |
| `app` (default) | `app/Dockerfile.app.dev`                     | the full shared workspace + entrypoint | no — consumes `dep-output` in volume mode   |
| `builder`       | `app/Dockerfile.app.dev` (`target: builder`) | the same shared workspace              | yes — the union, once (baked at image time) |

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

## Production stages (current)

Production build path: **build-base -> build-tools -> workspace -> builder -> per-app build/compile -> runner**.

1. **`shared-prod-build-base`** — Bun 1.5.0 Alpine, node/tar/jq, global turbo/node-gyp, `NODE_ENV=production`;
   build-only.
2. **`shared-prod-build-tools`** — `FROM shared-prod-build-base`; adds `python3 make g++ gcc musl-dev`; build-only.
3. **`shared-prod-workspace`** — `FROM shared-prod-build-tools AS shared-prod-workspace`, `WORKDIR /app`,
   `ENV NODE_ENV=production`. COPYs install inputs before install: root
   `package.json bun.lock* bunfig.toml .npmrc`; `COPY --parents **/package.json ./`; root postinstall
   `scripts/link-workspace-self-references.ts`; `apps/doc/source.config.ts`; `vendor/tooling/bin-pkg-build/bin`;
   workspace bin target files `vendor/tooling/bin-compose/src/cli.ts`,
   `vendor/tooling/check-product/src/cli.ts`, `vendor/tooling/bin-declarative-routing/dist`,
   `packages/config/env/src/cli.ts`, `tooling/dependency-builder/src/main.ts`; and `patches`. Then ONE strict full
   `bun ci` with `deployer-bun-downloads` (`/root/.bun/install/cache`, shared) and `deployer-xdg-cache`
   (`/root/.cache`, shared), and strips `node_modules` source maps. Then COPYs sources: `turbo.json .gitignore`,
   `apps`, `packages`, `infra`, `tooling`, `scripts`, `vendor`. Then one internal-package bake with the shared
   `deployer-turbo-cache` mount at `/turbo-cache` (plus optional turbo token/team/api secrets,
   `deployer-bun-downloads` and `/root/.cache`): builds `vendor/tooling/bin-pkg-build`, then
   `bunx turbo run build --cache-dir=/turbo-cache --filter='!./apps/**' --filter='!@n0safe-labs/pkg-build'`. No app
   build args in shared blocks; one install + one internal-package bake is shared by every production builder.
4. **`shared-prod-builder`** — `FROM shared-prod-workspace AS builder`. Per-app steps follow: API declares
   `PRUNE_SCOPE`/`APP_DIR`/`APP_PORT` and validates `PRUNE_SCOPE`+`APP_DIR`, then compile-entry + AOT compile only
   (no pkg-build/turbo RUN); the other prod Dockerfiles retain their existing `PRUNE_SCOPE` arg (defaults, no
   validation); node-agent and relay just compile-entry + AOT compile; setup builds `apps/setup/ui` then
   `apps/setup` directly with `bun run build`; dashboard builds `apps/dashboard` directly with `bun run build`
   (declarative routing then next build; no `TURBO_CONCURRENCY` or turbo RUN); both doc prod Dockerfiles build
   `apps/doc` directly with `bun run build` (no pkg-build/turbo RUN, no Next cache mount). All runners, healthchecks
   and AOT compile behavior stay as documented above.
5. **Per-app runner** — `FROM shared-prod-runtime-rootfs` scratch rootfs or tiny Alpine with that app's external
   tools; ships the compiled AOT binary (plus writable `.next/cache` for Next apps). Extra per-app installer COPYs
   (dashboard bin-declarative-routing package.json, doc source.config.ts) were removed; those inputs live in
   `shared-prod-workspace`.

`sync-base.ts` `TARGETS` order per prod file: `shared-prod-build-base`, `shared-prod-runtime-rootfs` where present
(api, setup, doc build-time, doc runtime, dashboard, relay; not node-agent), `shared-prod-build-tools`,
`shared-prod-workspace`, `shared-prod-builder`.

`bun ci` runs the root postinstall `scripts/link-workspace-self-references.ts`, which creates
`node_modules/<own-name> -> ../..`. `shared-prod-workspace` (like the dev workspace) COPYs only that script as an
install input and copies the full `scripts/` tree later with the sources.

## Historical notes (removed pruner/installer pipeline)

The previous production pipeline ran per-app `turbo prune` in `shared-prod-pruner-json` and
`shared-prod-pruner-full` (`PRUNE_SCOPE` as workspace package name), then per-app `shared-prod-installer` +
`shared-prod-install` (strict `bun ci` on pruned manifests), then `shared-prod-builder` (`FROM installer AS builder`,
merging pruned `out/full/`). Those stages, per-app pruned installs and bakes, `source-copier`, per-app Next cache
mounts and per-app runner `node_modules` copies are removed and must not be reintroduced. Historical notes below are
kept only for context.

### The node-agent image

| Image | File                                                                             | Runs                                                                                   |
| ----- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| dev   | `app/Dockerfile.app.dev` (`APP=@deployer/svc-node-agent`, `APP_DEPS_MODE=baked`) | the same shared workspace as every dev app, plus `wireguard-tools`/`iproute2`          |
| prod  | `node-agent/Dockerfile.svc-node-agent`                                           | shared workspace + compiled AOT binary in a tiny Alpine runner with wireguard/iptables |

`build-svc-node-agent` is the dev producer and uses the app Dockerfile, so the agent shares the workspace layers, the
bake and the entrypoint with every other dev application. The prod producer keeps the dedicated node-agent Dockerfile
because that image is a self-contained host container, not a compose service; it inherits `shared-prod-workspace` and
`shared-prod-builder` and compiles its AOT entry. In dev the running container is the shared `node-agent` service in
`common/node-agent/docker-compose.config.yml`; in prod the orchestrator starts the image as a host container before
founding the swarm. (A multi-node swarm uses the `NODE_AGENT_SWARM_MODE=true` GLOBAL service instead.)

The shared workspace runs a full `bun ci` (no `--production`): `@deployer/mesh-service` and
`@deployer/service-client` are devDependencies today, so `--production` would drop packages the agent imports at
startup. Historically the agent ran source with a dedicated pruned installer; now it compiles its AOT binary like
every other prod app.

Setup and the API launch `NODE_AGENT_IMAGE` and read its node door; it is the only agent (see
`docs/architecture/node-agent-service.md`).

**The image can also be run as a swarm service, not only as a container.** `NODE_AGENT_SWARM_MODE=true`
(default false) registers a GLOBAL swarm service (one task per node) from the same image, with host
networking, `NET_ADMIN` and the same volumes; setup's launcher and the API's bootstrap then create no
container and only read the door. The container stays the default because the agent must exist BEFORE Swarm,
and the two shapes are mutually exclusive — never set the flag on a node that still runs the host container
(the supervisor removes a platform-managed one; going back to the container needs
`docker service rm deployer-node-agent-swarm` first).

## Cache Behavior by Change Type

### Dev images (shared workspace)

| Change                                                                          | Effect                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| source in `apps/`, `packages/`, `tooling/`, `vendor/`, `scripts/`, `turbo.json` | source COPY + bake replay; install stays cached               |
| manifest / `bun.lock` / `bunfig.toml` / patch                                   | install + bake re-run once; every app image reuses the result |
| `APP_SRC_DIR` / `APP`                                                           | metadata-only layer; shared rootfs reused                     |
| Dockerfile / `Dockerfile.base`                                                  | rebuild; install, apk and bake caches still apply             |
| no change                                                                       | every stage cached                                            |

The important difference from the old dev recipe: a dependency change no longer
reinstalls once per application. It runs once in the workspace, and the app
images only re-read that layer.

### Production images (shared workspace)

| Change                                                                                    | Effect                                                                                   |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| source in `apps/`, `packages/`, `infra/`, `tooling/`, `vendor/`, `scripts/`, `turbo.json` | shared source COPY + internal-package bake replay; install layer stays cached            |
| manifest / `bun.lock` / `bunfig.toml` / patch / install input                             | `shared-prod-workspace` install + bake re-run once; every prod builder reuses the result |
| per-app build args (API `PRUNE_SCOPE`/`APP_DIR`/`APP_PORT`; others `PRUNE_SCOPE`)         | API validates `PRUNE_SCOPE`+`APP_DIR`; no shared block depends on them                   |
| no change                                                                                 | all stages cached                                                                        |

Every production builder inherits the same `shared-prod-workspace`: one strict full
`bun ci` and one internal-package bake shared by all prod builders, with no per-app
pruned install. The install uses `deployer-bun-downloads` and `deployer-xdg-cache` at
`/root/.cache`; the bake uses `deployer-turbo-cache` at `/turbo-cache`. Per-app stages
add only their build/compile steps and runner.

## Doc App Special Case: `source.config.ts`

`apps/doc` has a `fumadocs-mdx` postinstall that imports `source.config.ts`.

- **Dev and Prod**: both shared workspaces (`shared-dev-workspace` and
  `shared-prod-workspace`) copy it ABOVE install
  (`COPY apps/doc/source.config.ts ./apps/doc/source.config.ts`). It is an install
  input, so it belongs with the manifests, not with the source COPY that follows
  the install. The old prod installer skipped postinstall and did not need it; that
  path is removed.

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
                defaultKeepStorage: '6GB'
    ```

    ```bash
    colima restart
    docker buildx inspect colima | sed -n '/GC Policy/,$p'
    cat ~/.colima/default/colima.yaml | sed -n '/^docker:/,+4p'
    ```

    If the block is gone, the daemon does not support it in this Colima build;
    use the script. Never rely on the default policy: it is derived from the VM
    disk, not from the host, and `--filter until=48h` keeps duplicated old
    layers around.

    After pruning, `colima ssh -- sudo fstrim -av` returns freed blocks to macOS.
    If `docker buildx du` still shows a large cache but the host file does not
    shrink, a Colima restart is needed before fstrim.

### Other compose caching practices

- `pull_policy: never` for locally-built images (prebuild-only services such as `scanner-runner-image` use `pull_policy: build`).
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
   per-app `bun ci` into `Dockerfile.app.dev`.
2. **Dev: keep `ARG APP` in the final stage.** Any build arg declared before the
   workspace layers makes them per-application and destroys the sharing.
3. **Prod: keep the one shared workspace.** `shared-prod-workspace` runs one strict
   `bun ci` and one internal-package bake; every prod builder inherits it. Do not
   reintroduce per-app `turbo prune`, `bun ci`, or bakes; per-app stages add only
   their build/compile steps and runner.
4. **Use BuildKit cache mounts** — `--mount=type=cache,id=deployer-bun-downloads,target=/root/.bun/install/cache,sharing=shared` (never mount `/root/.bun` itself — see "One bun download cache").
5. **No build args or app-specific values in shared blocks.** Only
   `api/Dockerfile.api.prod` declares `PRUNE_SCOPE`/`APP_DIR`/`APP_PORT` and
   validates `PRUNE_SCOPE`+`APP_DIR`; other prod Dockerfiles retain only their
   existing `PRUNE_SCOPE` arg (defaults, no validation) for compose compatibility.
   Shared stages use none of them.
6. **Prod: compile AOT binaries, never ship `node_modules`** — runners contain only
   the compiled binary (plus writable `.next/cache` for Next apps); no Bun CLI,
   turbo, node_modules or package manager.
7. **Keep postinstall scripts minimal** — a workspace postinstall that reads a
   source file becomes an install input in the shared workspaces (for example
   `apps/doc/source.config.ts`); COPY only that file before install, not the full
   tree.
8. **No manual rebuild for prod source changes** — source COPYs are layer-based,
   so iterate without `docker build --no-cache`. Dev watch mode does not need it.

## `sharing`: `shared` for bun, `locked` for everything else

A cache mount's `sharing` mode decides whether concurrent builds run in
parallel or queue behind each other.

| Cache                      | Mode         | Why                                                                                                                       |
| -------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `/root/.bun/install/cache` | **`shared`** | Bun's download cache is content-addressed and written with atomic renames, so concurrent installs add new entries safely. |
| `/root/.cache`             | **`shared`** | Same reasoning; not a bun-owned path but equally append-only in practice.                                                 |
| `/var/cache/apk`           | `locked`     | apk's database is mutable state; concurrent writers corrupt the index.                                                    |
| `/turbo-cache`             | **`shared`** | Prod `shared-prod-workspace` internal-package bake, shared by every prod builder.                                         |
| `/root/.turbo-bake`        | `locked`     | Dev workspace bake; extracted in place and copied to `/opt/turbo-cache` by the same build.                                |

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
from that directory upward, and every image build inherits `bunfig.toml` (the
removed `turbo prune` stages also copied it into `out/json/` and `out/full/`),
so the setting applies whether or not anyone intended it. The links then ship
without their targets, because the cache mount is not in the layer. Measured in
a built image:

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
IMAGE gets real directories. Verified in a built image: **0 dangling symlinks,
1855 real directories in `node_modules/.bun`**, and the remaining intra-store
links relative and resolving.

**The store is not a caching win inside a Docker build anyway** — the build's
win comes from the download cache in point 1, and the installed tree has to be
materialised into the image regardless, because a cache mount cannot be.

---

## Turbopack Build Cache (Persistent Across Builds)

`turbopackFileSystemCacheForBuild` writes Turbopack's compilation cache to
`apps/<app>/.next/cache`, which `next build` deliberately preserves when it
cleans the dist dir (`cleanDistDir` keeps `cache|dev|lock|trace`).

Current prod dashboard/setup/doc builders run direct `bun run build` with **no
Turbopack cache mount**; the old per-app turbo build cache mounts
(`turbopack-web-prod-build`, `turbopack-doc-prod-build`) are removed. A BuildKit
cache mount is not committed to the image layer, so the dashboard/setup builder
still creates `/out/apps/<app>/.next/cache`, copied into the scratch runner owned
by uid 1001 — the runtime still needs it writable for the incremental
(ISR/fetch) cache. Prod dashboard/setup/doc no longer build at container start:
Next runs during the image build and is compiled into the binary; no Turbopack
cache volume is mounted in prod. Dev dashboard keeps `dashboard_next_cache_dev`.

The swarm stack (`docker-stack.deploy.yml`) deliberately has **no** cache volume:
`update_config.order: start-first` with `max_replicas_per_node: 1` lets two
replicas overlap on one node during a rolling update, and two Turbopack processes
writing one cache directory would corrupt it.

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
├── api/
│   ├── Dockerfile.api.prod                  # API tier production build
│   └── compile-entry.ts                     # compiled API entry wrapper
├── dashboard/Dockerfile.dashboard.prod      # dashboard production build (compiled Next standalone)
├── doc/
│   ├── Dockerfile.doc.build-time.prod       # static export + compiled binary
│   ├── Dockerfile.doc.runtime.prod          # retained filename; same static compiled image
│   └── compile-entry.ts                     # compiled static doc server entry
├── node-agent/
│   ├── Dockerfile.svc-node-agent            # prod host-container image (dev uses app/Dockerfile.app.dev)
│   └── compile-entry.ts
├── relay/
│   ├── Dockerfile.relay                     # hosted relay image (not a compose service)
│   └── compile-entry.ts
└── setup/
    ├── Dockerfile.setup.prod                # setup production build (compiled Next standalone)
    └── wait-for-workspace-packages.ts
```

`relay/Dockerfile.relay` is a separate, hosted image (`apps/relay`); it is not
used by any Compose service and is published by the release script, not by the
platform stack.

---

File: `infra/docker/builder/AGENTS.md` — Documents the multi-stage Docker build architecture.
