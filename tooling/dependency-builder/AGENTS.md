# AGENTS.md — `tooling/dependency-builder`

Publishes the internal workspace packages the enabled applications need, and
keeps them built while the dev stack runs.

## Scope Rules

Applies to everything under `tooling/dependency-builder/`. The root
[`AGENTS.md`](../../AGENTS.md) and
[`.github/copilot-instructions.md`](../../.github/copilot-instructions.md) still
apply. On conflict, this file wins for this folder only.

## What It Does

```text
turbo prune <app>  ├─ was: one pruned workspace per application
                   └─ is:  one shared union, computed from the manifests
```

This replaces the per-application `prune-*` volumes. Instead of each application
container receiving a pruned copy of the repository, one container computes the
union of what every enabled application needs and publishes the artifacts to a
shared volume the applications read.

### The build happens at IMAGE time; the container publishes

The image's `workspace` stage runs the full `turbo run build` (the same stage every dev application inherits). At container start this tool
ADOPTS those `dist/` trees into the shared volume, symlinks each package's
`dist/` at the volume, and opens the gate — so the operator's first `compose up`
does not repeat work the image already finished.

Its own build runs only when the volume is genuinely incomplete (a partial
volume, a package added after the image was built, a host run). In that case
Turbo's cache — baked into the image at `/opt/turbo-cache`, the path
`cacheDirFor()` prefers — turns most of the work into a replay.

That ordering is what removes the "run, then rerun" a runtime-only build causes:
the container's first action is to OPEN THE GATE, not to rebuild.

## Where It Runs

The `dev-dependency-builder` compose profile — `bun run dev:dep-builder`. One
container runs this tool; the applications consume its output through the shared
`dep-output` volume.

| Concern                        | File                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------ |
| the tool                       | `tooling/dependency-builder/`                                                  |
| its image                      | `infra/docker/builder/app/Dockerfile.app.dev` (`target: builder`)              |
| its service                    | `infra/docker/compose/common/dependency-builder/docker-compose.config.dev.yml` |
| the applications' shared image | `infra/docker/builder/app/Dockerfile.app.dev`                                  |
| the applications' entrypoint   | `infra/docker/builder/app/entrypoint-app.sh`                                   |
| the orchestrator               | `infra/docker/compose/docker-compose.dev-dependency-builder.yml`               |

Those decisions — the late `ARG APP`, why every dev application inherits the
same workspace stage, and why this image is not pruned — are documented in
[`infra/docker/builder/AGENTS.md`](../../docker/builder/AGENTS.md).

## The Closure Rule

```text
closure(app) = reachable(app's internal deps) ∪ root internal devDeps
```

Verified against `turbo prune` for every application — **api 31, setup 29, web
21, doc 8, all exact**. Encoded as tests in
`src/services/union-planner.service.spec.ts`; do not "simplify" the rule without
re-running that comparison.

Two halves are easy to get wrong, both found by a mismatched run first:

1. **Descend INTO a package directory, do not stop at it.**
   `tooling/eslint` is itself a workspace AND contains
   `tooling/eslint/plugins/progress`. Stopping at the first
   `package.json` silently omits the nested one, for every application.
2. **The root manifest's internal devDependencies always belong.**
   `turbo prune` keeps them for every target. This is why `doc` needs
   `@deployer/env`: nothing in doc's own closure declares it, but the root does.

The tool's **own** dependencies are added to every union (`SELF_CONTRIBUTOR`), so
it is never the one consumer missing from the graph it computes.

## Invariants That Are Silently Fatal

- **The applications must NOT be in Turbo's build graph.** `turbo watch`
  rebuilds whatever in the graph changes, including the applications that
  DEPEND on a changed package, so the builder ran `api:build`, `web:build` and
  `setup:build` inside its own container:

    ```text
    web:build: $ bun --bun scripts/build.ts
    web:build: error: Unexpected while resolving package 'handlebars'
    web#build:  ERROR  command (/app/apps/web) ... exited (1)
    ```

    `TurboRunner.excludeApplicationsFromGraph` strips `apps/**` from the workspace
    list of the builder's own manifest before any Turbo process starts. A
    `--filter=!./apps/web` does **not** work — filters select which tasks to run,
    but dependents of a changed package still enter the graph. The workspace list
    is the structural lever. Measured: 40 workspaces with 4 applications → 36 with
    0, and a real source edit produced 0 app build lines.

- **The IMAGE applies the same strip before it bakes the cache.**
  `src/strip-applications.ts` runs `stripApplications` (the body
  `TurboRunner.excludeApplicationsFromGraph` also calls) before
  `turbo run build` in the `builder` target of `Dockerfile.app.dev`. Turbo hashes the
  resolved task graph, so a bake taken with `apps/**` still listed is a cache the
  runtime can never hit. One implementation, two callers — do not inline a second
  copy of the manifest edit.

- **The sync must not include the repository ROOT.** Only `packages/`,
  `tooling/` and `infra/` are synced — the workspace trees this tool builds. A
  root sync re-adds `apps/**` to `/app/package.json` (the manifest
  `excludeApplicationsFromGraph` just stripped), `turbo watch` re-reads the
  workspace list mid-run and the applications build inside this container. The
  ignore entry that was supposed to prevent it (`/package.json`) never matched,
  and the rewrite is invisible: a synced file keeps its HOST mtime, so the
  manifest looks untouched. Measured: `Packages in scope` listed 53 packages at
  watch start, then `@deployer/setup:build` ran here and died on its compile
  check.

- **The sync must not bring `.env` in.** `turbo.json` lists `**/.env` and
  `**/.env.*local` in `globalDependencies`, and `.dockerignore` keeps them out of
  the image. The `develop.watch` rules therefore ignore `**/.env*`: syncing the
  host's secret files in changes the GLOBAL hash and misses every baked entry.
  This service reads its env from compose, never from dotenv.

- **The sync ignore list must mirror `.dockerignore` for everything Turbo
  hashes.** `$TURBO_DEFAULT$` hashes EVERY file in a workspace, so a path the
  image excludes (`**/__tests__/`, `**/vitest.config.*`, `**/README.md`,
  `**/docs/`, `**/*.tsbuildinfo`, …) but the sync brings in changes the hash of
  every package holding one. Measured on the built image: a package with one
  extra file missed, and each miss rebuilds that package into the shared volume
  the applications are resolving through. `turbo-runner.service.spec.ts` asserts
  the two lists agree for the expensive patterns.

- **Published artifacts must be RESOLVABLE where they land.** A built `.mjs`
  contains bare imports; resolution walks UP from the importing file, so once
  `dist/` is published outside its package the walk starts in a directory
  holding only `dist/`. Every bare import fails:

    ```text
    error: Cannot find module '@n0safe-labs/type-guards' from
    '/dep-output/packages/@deployer/nest-docker/dist/esm/index-b7a21c1e.mjs'
    ```

    `TurboRunner.publishResolutionContext` therefore places, alongside each
    published `dist/`: the package's `package.json` (its `exports` map), a
    `node_modules` link to the package's own tree, and a `src` link. The volume
    root also gets a `node_modules` -> `/app/node_modules` link as a fallback.

    Use `lstatSync` for those existence checks, not `existsSync`: the latter
    follows the link, so a link whose target does not resolve from the current
    container reads as absent and the create throws `EEXIST`.

- **`--cache-dir` must point outside the repository.** A populated Turbo cache
  makes Turbo replay a task by unpacking its tarball into `outputs` — and that
  unpack **replaces each `dist/` symlink with a real directory**, detaching the
  package from the shared volume. Measured: with the repository cache, 4 packages
  replayed and published artifacts dropped from 38 to 0. `watch` accepts
  `--cache-dir` but rejects `--force`, and `--no-cache` is accepted yet ignored,
  so the cache directory is the only lever that works in both modes.

- **`pkg-build` must not `rm -rf` a symlinked `dist`.** It clears the contents
  instead (`tooling/bin-pkg-build/src/services/pkg-builder.service.ts`,
  `buildAll`). Removing the link sends
  build output into the package directory, so nothing reaches the volume.

- **Application workspaces are never published.** Union members whose dir is
  under `apps/**` or `products/*/*/apps/**` (for example `@deployer/setup-ui`
  at `apps/setup/ui`, which has a `vite build` script) are outside Turbo's
  stripped build graph, so their volume target could never fill. Publication,
  relinking, freshness and gate verification all skip those dirs; the planner
  still computes the closure unchanged.

- **Runtime Turbo filters must equal the image bake's filters:**
  `--filter='!./apps/**' --filter='!@n0safe-labs/pkg-build'`. The image builds
  `pkg-build` directly first, then excludes it from the parallel bake. Adding
  only the apps filter made every runtime hash miss and rebuilt `pkg-build`
  inside watch. `turbo-runner.service.spec.ts` asserts both Dockerfile sources
  match `TurboRunner.scopeFlags()`.

- **`dist/` symlinks are restored after every build and on watch exit.** A cache
  replay detaches `dist/` into a real directory; `buildOnce` and `watch` both
  run `relinkOutputs(..., 0)` in their cleanup path (logging any relink error
  without masking the original failure), merging newer files and keeping
  volume-only artifacts. Relinking logs one summary per reconcile, not a warning
  per package.

- **The gate marker is written only after verification.** Every eligible union
  member must have a non-empty volume target and a `dist/` symlink resolving to
  it, checked by `verifyPublished` before `BuildCommand` writes
  `.initial-build-complete`. Failure throws a non-zero `PublicationError` and
  leaves the marker absent.

- **Startup repair runs before static vendor imports.** `src/repair-published-output.ts`
  uses only Node built-ins, merges any detached real `dist/` into the volume
  (newer-wins, preserving volume esm/cjs), and restores links before
  `src/main.ts` loads `@n0safe-labs/*`.

- **`{"type":"module"}` forbids top-level `await` in the CJS output.** `main.ts`
  uses `void bootstrap()`. A top-level `await` fails the CJS build with
  `"await" can only be used inside an "async" function`.

- **Bun resolves `tsconfig.json` from `$cwd`, not from the entry file.** The
  decorator flags are read from there. Run this tool from its own package
  directory (as the `dev`/`start` scripts do); from anywhere else, nest-commander
  throws `undefined is not an object (evaluating 'descriptor.value')`.
  `--tsconfig-override <abs path>` does NOT fix it; `bun --cwd <pkg>` does.

## Commands

```bash
bun --bun run dev                                   # watch mode
bun --bun run test | type-check | lint | format
bun --bun src/main.ts build -a api -a web --dry-run # log the union and stop
```

Options: `-r/--root <path>` (repository root), `-a/--application <name>`
(repeatable, the workspace name of an ENABLED application), `-o/--output <path>`
(where artifacts are published), `--once` (build once, do not watch),
`--dry-run` (log the union, touch nothing).

`--dry-run` is the safe way to inspect the union: without it, the tool replaces
real `dist/` directories with symlinks into the output root.

### The enabled set is detected, not passed

`--application` is only for a hand-run (and for tests). In the compose profile
the command is given **no application list at all**: it reads `COMPOSE_PROFILES`
from its own environment, which is the same value compose used to decide which
application containers exist.

```bash
bun run dev:dep-builder                    # auto-detects from COMPOSE_PROFILES
COMPOSE_PROFILES=all bun run dev:dep-builder
```

That is deliberate. A second list on the command line could disagree with
compose — a service removed from a compose file would stay in the union, and one
added to a compose file would be silently missing from it — surfacing later as an
application that refuses to start because its packages were never built.

**Enabling an application means giving it a profile** in
`infra/docker/compose/`. `all` resolves to every application; a named profile
(`api`, `web`, `setup`, `doc`) resolves to that one. A profile that names a
workspace the repository does not contain is a hard error, because it means the
compose file and the workspace tree have diverged.

## Boundaries

- Never import from `apps/*`. This tool describes the workspace graph; it is not
  part of it. Its only internal dependencies are `@n0safe-labs/logger` and
  `@n0safe-labs/type-guards`.
- Never hardcode a package list. Everything comes from the manifests, which is
  what makes "built once" true by construction rather than by maintenance.
