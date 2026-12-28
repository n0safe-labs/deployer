# Bun 1.5

Deployer uses Bun 1.5.0 as its workspace runtime, package manager and built-in
lint/format/type-check/test toolchain.

## Version pins

- Root `package.json`: `engines.bun` is `>=1.5.0`, `packageManager` is
  `bun@1.5.0`, and catalog `build` pins `@types/bun` to `^1.5.0`.
- `apps/cli`: `engines.bun` is `>=1.5.0`.
- `tooling/config-eslint-org`: `@types/bun` is `^1.5.0`.
- Workflows pin `bun-version: 1.5.0` (replacing `1.4.4` and `canary`); disabled
  workflows set `BUN_VERSION: "1.5.0"`.
- Docker builder Dockerfiles already use `ARG BUN_VERSION=1.5.0`.

## Workspace standard scripts

Every workspace manifest under `apps/**`, `packages/**`, `tooling/**` and
`samples/**` defines the same primary lint, format and type-check scripts
(additional task-specific scripts may remain). No workspace script calls the
`eslint` or `prettier` CLI directly; primary `type-check` scripts use
`bun check --no-script`. Documented exception: `samples/api-sample` keeps an
extra `type-check:requirements` script (`tsc -p requirements-demo/tsconfig.json`)
for its requirements demo; its primary `type-check` uses `bun check --no-script`.

| Script         | Command                                               |
| -------------- | ----------------------------------------------------- |
| `lint`         | `bun lint --no-script --type-aware`                   |
| `lint:fix`     | `bun lint --no-script --fix --type-aware`             |
| `lint:fix+`    | `bun lint --no-script --fix-suggestions --type-aware` |
| `format`       | `bun fmt .`                                           |
| `format:check` | `bun fmt --check .`                                   |
| `type-check`   | `bun check --no-script`                               |

Two workspaces prepare generated inputs first: `apps/dashboard` runs the
declarative-routing build, and `apps/doc` runs `next typegen`.

Root `lint`, `lint:fix`, `lint:fix+`, `format`, `format:check` and `type-check`
delegate to Turbo. The staged-file wrappers are `lint:staged`, `format:staged`
and `format:check:staged`; `lint:staged` passes explicit staged JS/TS files to
`bun lint --no-script --type-aware` because root-level `bun lint --staged` is
unreliable here. The `pre-commit` hook runs Bun 1.5's staged format check
(`bun fmt --check --staged`) and the explicit-file lint, plus one Turbo
`type-check` for staged packages and their dependencies and one Turbo `test` for
the staged packages.

## Built-in Bun 1.5 tooling

- **Lint**: `bun lint` runs Bun's built-in linter with the workspace
  `eslint.config.ts`; `--fix` and `--fix-suggestions` rewrite files. `--staged`
  and `--changed` select files, and `--no-follow-imports` is available when
  import following should stop. Shared policy lives in `tooling/config-eslint`;
  `bunfig.toml` holds repo-wide defaults (`allowUnsupported`, ignore patterns).
- **Format**: `bun fmt` reads the root `prettier.config.ts`, the single source of
  truth. Do not add `[fmt]` to `bunfig.toml` — it would override that file.
  `--check` is read-only; `--staged` and `--changed` select files.
- **Type-check**: `bun check --no-script` runs Bun's built-in type checker only —
  it does not compile, lint or test. `bun check -i` is incremental; an
  incremental/composite project writes `tsconfig.bun-check.tsbuildinfo`, ignored
  by `*.tsbuildinfo`. At the repository root, `bun check` runs the `check` script
  (`turbo run compile lint test type-check`) instead.
- **Test**: `bun run test:bun-1-5` runs
  `bun test --isolate=modules scripts/__tests__/bun-1-5-vitest.test.ts scripts/__tests__/bun-1-5-jsdom.test.ts`
  to exercise the Vitest-compatible runner, module isolation and jsdom
  environment; workspace suites remain on Vitest.
  `bun run check:bun-1-5` runs the Bun 1.5 compatibility check. Both root scripts
  are wired into CI checks.

## AOT compile and production runners

Every production image compiles to an AOT executable with
`bun compile --no-script --aot --trim` (the `bun compile` alias enables AOT
machine-code compilation; the explicit `--aot` flag mirrors that contract;
`--trim` drops unused Bun/Node APIs and disables config autoload; containers pass
environment variables explicitly). API tier, node-agent and relay embed schema
migrations; doc embeds the static `out/` export; dashboard and setup compile the
Next standalone server with `.next/server/**/*.js` as extra entry points and
`.next` + `public` as embedded assets. Production runners are `FROM scratch`
with the shared minimal musl rootfs or a tiny Alpine runner only for external
tools (git, Docker CLI/buildpacks, wireguard/iptables) — no Bun CLI, node_modules,
turbo or package manager. Runner architecture and Dockerfile details live in
[`infra/docker/builder/AGENTS.md`](../infra/docker/builder/AGENTS.md).

## Bun 1.5 features wired in

- `Promise.allKeyed`: deployer-config live imports (Fly/Heroku/Render), identity
  host metrics, auth module secret lookups, runtime-protocol loader, system
  metrics probe, vault token/health test, swarm activity enrichment, Docker
  metrics fallback, node-agent host command capture, service-database cutover
  verification/introspection, doc TLS cert/key loading.
- `Bun.FetchSession`: `SafeHttp` runs every request through a per-layer
  keep-alive session (custom CA and `keepAlive` option; proxies stay disabled).
- `import.meta.glob`: controller discovery in the BFF/fleet/project/runtime
  contract and authz specs.
- `Bun.diff`: `scripts/runtime-protocol.ts --check` prints bounded unified
  patches (`createPatch`) for mismatched protocol artifacts, covered by
  `scripts/__tests__/runtime-protocol.spec.ts`.
- `Bun.Archive` zip: `packages/effect/platform/src/archive/writer/zip-writer.ts`
  adds `createZip`/`writeZip` over `Bun.Archive`, round-tripped through the safe
  `ArchiveExtractor` in its spec and in the extractor's interop test.
- `Bun.serve` HTTP/2: `apps/doc/serve.ts` enables `http2: true` with TLS when
  both `DOC_TLS_CERT_FILE` and `DOC_TLS_KEY_FILE` are set (both-or-neither).
- `bun test` Vitest compatibility and `jsdom` environment: root `test:bun-1-5`
  runs with `--isolate=modules` and exercises `vi.hoisted`/`vi.mock` hoisting,
  `expect.poll`, and DOM assertions.
- `bun check -i` incremental checking and `--no-follow-imports` are used in
  focused workspace checks; write `tsconfig.bun-check.tsbuildinfo` is ignored.
- `scripts/check-bun-1-5.ts` smoke-tests `Promise.allKeyed` /
  `Promise.allSettledKeyed`, `Bun.diff`, `Bun.Archive`, `Bun.write(Response)`
  streaming, `Bun.FetchSession`, `bun:sqlite` UDFs/aggregates,
  `import.meta.glob`, `Bun.Glob` extglob/brace ranges, `bun build --dts`,
  `bun build --library`, and `bun compile --aot --trim`.
- Not migrated: `Bun.SQL`, `Bun.redis`, `Bun.ModuleGraph` (external services or
  experimental sandboxing; existing drivers/modules stay), and
  `Bun.write(path, Response)` has no production fetch-to-disk path yet (only
  smoke-tested).

## Migration notes

- Workflows pinned to `1.5.0`; disabled workflow `BUN_VERSION` updated; catalog
  `build` `@types/bun` bumped; `apps/cli` and `tooling/config-eslint-org`
  aligned.
- Removed `diff` and `@types/diff` from catalog `utils`; removed `prettier` from
  `tooling/dependency-builder`.
- Samples' primary lint/format/type-check scripts now use Bun built-ins instead
  of direct `eslint`/`tsc` CLI invocations. `samples/api-sample` intentionally
  retains `type-check:requirements` (`tsc -p requirements-demo/tsconfig.json`)
  for its requirements demo.
- Historical references such as the `bun 1.4.3` example in
  `docs/architecture/cli-online/03-local-lifecycle.md` are intentionally left as
  written; they are not current version pins.

## Validation

- Local/CI lint: `bun run lint`; format: `bun run format:check`; type-check:
  `bun run type-check`; full gate: `bun run check`.
- Bun 1.5 gates: `bun run test:bun-1-5` and `bun run check:bun-1-5`.
- Staged files: `bun run lint:staged`, `bun run format:staged` and
  `bun run format:check:staged`. The pre-commit hook lints explicit staged JS/TS
  files with `bun lint --no-script --type-aware`.
