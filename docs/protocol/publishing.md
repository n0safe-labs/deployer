# Publishing the Runtime SDK (preparation notes)

This page records the release/publishing plan for the Deployer Runtime SDK. It
does **not** publish anything and does not change package manifests. The
current repository has `@deployer/runtime-sdk` as a private workspace package;
see "What remains blocked" before attempting a release.

## Names and registries

The product name is **Deployer Runtime SDK**; the API is the **Runtime API**.
The TypeScript package is `@deployer/runtime-sdk` on npm. Planned language
package names follow the language convention, not the npm scope (from the
roadmap in `docs/audit-2026-12-13/runtime-sdk/05-language-roadmap.md`):

| Language    | Package                                   | Registry      |
| ----------- | ----------------------------------------- | ------------- |
| TypeScript  | `@deployer/runtime-sdk`                   | npm           |
| Python      | `deployer-runtime`                        | PyPI          |
| Go          | `github.com/n0safe-labs/deployer/sdks/go` | Go modules    |
| Java/Kotlin | `com.deployer:runtime-sdk`                | Maven Central |
| .NET        | `Deployer.Runtime`                        | NuGet         |
| Rust        | `deployer-runtime`                        | crates.io     |
| PHP         | `deployer/runtime`                        | Packagist     |
| Ruby        | `deployer-runtime`                        | RubyGems      |

Only the TypeScript package exists in this repository. No second-language SDK
has started, and no protocol package is published.

## Current state

`packages/runtime-sdk/package.json` currently declares:

- `"name": "@deployer/runtime-sdk"`, `"version": "0.0.0"`, `"private": true`.
- ESM only: `"type": "module"`, `"main"/"module"` point at
  `dist/esm/index.mjs`, `"types"` at `dist/types/index.d.ts`, and `exports`
  exposes only `"."` (`types`, `import`, `default`) plus `./package.json`.
  There is no CommonJS build or `require` export.
- `"files": ["dist", "README.md"]`, `engines.node: ">=20"`, `sideEffects:
false`, description and keywords. These are already in place.
- Runtime dependencies `@deployer/orpc-utils`, `@deployer/runtime-app-contracts`,
  `@n0safe-labs/type-guards`, `@orpc/client`, `@orpc/contract`,
  `@orpc/openapi`; `@orpc/*` are also peerDependencies. The `@orpc/*` specs and
  several others use the workspace `catalog:orpc`/`catalog:` specifiers, which
  must be checked/rewritten to concrete semver ranges for npm consumers.
- No `publishConfig`, `repository`, `license`, `author`, or `prepublishOnly`
  script. `README.md` exists and documents the workspace-private status.
- Scripts currently available in this package: `build`, `build:types`, `clean`,
  `dev`, `format`, `format:check`, `lint`, `lint:fix`, `lint:fix+`, `test`,
  `test:watch`, `type-check`.

Current blockers in dependencies and metadata:

- `@deployer/runtime-app-contracts` is `private: true`, version `0.0.0`, and
  exposes raw TypeScript entrypoints (`./index.ts`) with types in `dist/types`;
  it is not publishable as-is.
- `@deployer/orpc-utils` is `private: true` (version `1.0.0` in its own
  manifest).
- `@n0safe-labs/type-guards` resolves through `.npmrc` from GitHub Packages
  (`@n0safe-labs:registry=https://npm.pkg.github.com`, token via
  `NODE_AUTH_TOKEN`), not public npm by default.
- The built `dist/esm` imports external `@deployer/runtime-app-contracts`,
  `@deployer/orpc-utils/*`, `@orpc/*`, and `@n0safe-labs/type-guards`. A public
  npm consumer cannot resolve the private workspace packages or require the
  GitHub Packages registry setup without a resolution strategy below.
- No `LICENSE` file exists at the repository root; the root `package.json` has
  no `license`, `author`, or `repository` field. `packages/sdk/package.json`
  (already public-intent at `0.1.0`) also lacks `repository`, `license`, and
  `author`; do not copy only the publishConfig and miss provenance metadata.
- No runtime-sdk publish workflow exists. Existing workflows cover
  `.github/workflows/publish-sdk.yml` (`sdk-v*`, `@deployer/sdk`) and
  `publish-cli.yml` (`cli-v*`, `@deployer/cli`, bundled artifact).
- Root release scripts build S3 release artifacts, not npm packages.

## Implemented publishing path

The TypeScript package uses the **bundled** option (the CLI precedent):

- `packages/runtime-sdk/scripts/prepare-package.ts` builds `dist/publish`:
  one ESM `index.mjs` with private `@deployer/*` and `@n0safe-labs/*` code
  bundled, vendored declaration files under `types/` with their `@deployer/*`
  imports rewritten to relative paths, and a public manifest with concrete
  `@orpc/*` / `zod` dependencies, `repository`, and
  `publishConfig.access: public` + `provenance: true`. It fails if the bundle or
  declarations still reference a private package.
- The source `packages/runtime-sdk/package.json` remains `private: true` as a
  publish guard (same as the CLI) and is now `0.1.0`; `pack:prepare` and
  `prepublishOnly` run the build + preparation. Publish from
  `packages/runtime-sdk/dist/publish`, not from the source directory.
- `.github/workflows/publish-runtime-sdk.yml` triggers on `runtime-sdk-v*`
  (and manual dry runs). It verifies the tag equals the package version,
  requires a clean tree, type-checks/tests, runs `check:protocol` +
  `protocol:test`, builds + prepares, verifies the artifact/import/
  `npm pack --dry-run`, then publishes with
  `npm publish --access public --provenance` unless `dry_run` is set.
- **Python** (`sdks/python`, `deployer-runtime` 0.1.0) is built and tested in
  the same workflow and published with PyPI trusted publishing when the tag
  matches `runtime-sdk-vX.Y.Z`.
- **Go** (`sdks/go`) now uses the repository path
  `github.com/n0safe-labs/deployer/sdks/go`; pushing a `sdks/go/vX.Y.Z` tag is
  the Go module publication step. The workflow verifies tag shape, `gofmt`,
  `go vet`, and `go test`; no registry upload is involved.

## Versioning and tags

- Protocol major and SDK semver are independent. runtime.v1 accepts additive
  changes only; a protocol major bump requires a new `runtime-v2` artifact set.
- Tags: `runtime-sdk-vX.Y.Z` publishes npm + PyPI (versions must match), and
  `sdks/go/vX.Y.Z` publishes the Go module.
- Provenance requires a public source repository
  (`n0safe-labs/deployer`), public package access, `repository` metadata,
  `id-token: write`, and npm/PyPI trusted-publishing credentials. `NPM_TOKEN`
  remains a CI secret; no token is stored in the repository.
- PyPI and npm must have their trusted-publisher/project settings configured
  before the non-dry-run job can upload. The workflow is intentionally safe by
  default (`workflow_dispatch` uses `dry_run: true`).

## Still blocked / decisions

- `license` and `author` remain maintainer/legal decisions; the repository has
  no root `LICENSE`. The prepared npm manifest omits them rather than inventing
  a license. Add them (plus PyPI project metadata) when that decision is made.
- Actual uploads require the npm/PyPI credentials or trusted-publisher setup
  above. A dry-run proves build, tests, protocol, pack and installability.
- Nightly live conformance against a real agent is not wired; the live
  rotation e2e suite covers the release gate locally/Docker.

## Pre-release checklist

- [x] Private dependencies bundled; prepared manifest has concrete `@orpc/*` + `zod` only and `pack:prepare` rejects leftover private references.
- [x] ESM-only documented in README/package metadata.
- [ ] Decide license/author and add metadata + root `LICENSE` (maintainer).
- [x] Version bumped to `0.1.0`; source stays private as a publish guard;
      `publishConfig`/provenance live in the prepared `dist/publish` manifest.
- [x] `check:protocol` + protocol tests wired into the publish workflow.
- [x] `.github/workflows/publish-runtime-sdk.yml` added (npm + PyPI + Go
      verification); run `workflow_dispatch` dry run first and configure
      registry credentials/trusted publishing.
- [ ] Publish from a clean tree with matching `runtime-sdk-vX.Y.Z` and
      `sdks/go/vX.Y.Z` tags.
- [ ] Verify tarball installability and provenance attestation in CI.

## Future maintainer commands

From the repository root (script names verified in the manifests):

```bash
bun --cwd packages/runtime-sdk run build
bun --cwd packages/runtime-sdk run build:types
bun --cwd packages/runtime-sdk run type-check
bun --cwd packages/runtime-sdk run test
bun --cwd packages/runtime-sdk run lint
bun run check:protocol
bun run protocol:conformance -- --vectors protocol/vectors --socket <path> --token <token>
```

`prepublishOnly` in the source package runs the build + `pack:prepare`; the
release workflow publishes from `packages/runtime-sdk/dist/publish`. Do not run
a registry publish locally without the maintainer's credentials.
