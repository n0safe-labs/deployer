# 11 — Versioning, Release Artifacts, Registry and Upgrade Compatibility

**Agent:** 11  
**Scope:** version model, release manifest, image registry, setup-UI artifacts, upgrade compatibility across CLI, setup UI, relay, orchestrator and tier.  
**Status:** draft  
**Date:** 2026-12-03  
**Input:** `docs/architecture/cli-online/00-shared-brief.md` (including the “Deployment modes” and “Stack reuse and transport” hard requirements)

---

## 1. Executive summary

- **Keep the three product versions separate.** Deployment/build, setup-UI artifact and configurator protocol remain three independent versions; CLI, orchestrator, tier-image and schema identities are **artifact/gate fields**, not replacements for those three.
- **One release manifest is the authority.** A signed, immutable `release-manifest.json` names every platform image by digest, the setup-UI artifact by hash, the protocol range, the minimum CLI and the schema compatibility data. Tags are discovery only; digests are what run.
- **One image resolver, two sources.** `ReleaseResolver` chooses `registry` (production default) or `local-build` (development/offline). It never silently falls back from registry to local build, and it keeps every existing `DEPLOYER_*_IMAGE` variable name.
- **Production must fail before the stack is mutated when artifacts are unavailable.** Missing manifest, bad signature, missing digest, absent registry credential or a missing local image each produce a named error and a remediation command, and none of them replaces a container or service.
- **The CLI stops lying about its own version.** Delete the hard-coded `.version('0.1.0')`; build-stamp the CLI, every image and every process with `DEPLOYER_BUILD_VERSION`/`DEPLOYER_BUILD_SHA` and expose them through a typed `version.get` oRPC procedure.
- **`node_config` becomes truthful.** `deployerVersion`/`upgradedAtVersion` get one writer (the orchestrator), a `currentVersion` stamp records what is actually running, and `upgrade_pending`/`upgrade_in_progress`/`upgrade_failed` are written by a real upgrade coordinator instead of being declared-only enums.
- **The current release path is not the target release path.** `install.sh` omits setup and orchestrator from `IMAGE_VARS`, `upgrade.sh` is explicitly phase 1 (tier only), and the disabled deploy workflow still points at the pre-tier `apps/api/bff`/`apps/api/services` paths and omits the orchestrator image.
- **Cluster compatibility must be a service, not a string comparison.** Join, mesh consensus and sequential upgrade all use one `VersionCompatibilityService` over structured `VersionInfo`, with a documented N-1 window and schema-aware gates.
- **Recommended decision:** approve the signed-manifest + digest-pinned registry model, with `local-build` as an explicit mode that uses the production Dockerfiles and a self-describing local manifest. Reject any design that treats a tag as the deployable identity or that lets production fall back to a local build.

---

## 2. Current state

### 2.1 What works today

| Area                                    | Evidence                                                                                                                                                                                                                                           | Assessment                                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A version constant exists               | `apps/api/shared/src/core/utils/deployer-version.ts:32-61` reads `apps/api/shared/package.json` at import time and exports `DEPLOYER_VERSION`; the spec pins it to the package version (`deployer-version.spec.ts:8-21`).                          | Works as a dev build identifier, but it is **not** the release version (see conflicts).                   |
| Limited semver helpers                  | `deployer-version.ts:75-140` implements `MAJOR.MINOR.PATCH` comparison and a small range parser.                                                                                                                                                   | Adequate for plain versions; no pre-release/build metadata; throws on unsupported ranges.                 |
| Node state has version columns          | `packages/nest/schema/src/local/node-config.ts:41-72` defines `setupState`, `deployerVersion`, `upgradedAtVersion`; local migrations add them (`migrations/local/0007_aberrant_sabra.sql`).                                                        | Columns exist; only part of the lifecycle writes them.                                                    |
| Setup records a version                 | `apps/api/shared/src/core/modules/setup/services/local-initialization.service.ts:956,1180` writes `deployerVersion: DEPLOYER_VERSION` during swarm init and final registration; `remote-initialization.service.ts:486` does the same on join.      | A real writer exists, but it is the API setup path, not the orchestrator’s current handover path.         |
| Join has a version-check step           | `remote-initialization.service.ts:388-425` compares `DEPLOYER_VERSION` with `fleet.describe().version`; refuses a joiner behind the fleet and warns when ahead.                                                                                    | Directional check exists; it is exact-match and only in the legacy remote-initialization flow.            |
| Fleet describes itself                  | `apps/api/tier/fleet/src/modules/enrollment/enrollment.service.ts:83-91` returns `{ version: DEPLOYER_VERSION, meshNetwork: null }`.                                                                                                               | One string, no protocol/schema/CLI data.                                                                  |
| Mesh version diagnostics                | `apps/api/shared/src/core/modules/mesh/version/mesh-version.service.ts:123-258` gathers peer ping versions and returns `same`/`local_behind`/`local_ahead`/`inconsistent_mesh`/`no_peers`.                                                         | Useful diagnostic; reads `DEPLOYER_VERSION`, not the persisted node row; no schema or protocol.           |
| Protocol is versioned                   | `packages/configurator-protocol/src/version.ts:1-18` exports `PROTOCOL_VERSION = 1` and `negotiate(uiProtocol)` comparing only the integer major.                                                                                                  | Exists; not consumed by `apps/setup` (no import of the package).                                          |
| Installer pulls images                  | `scripts/install.sh:273-317` has `IMAGE_VARS`, `image_ref`, `all_images_set`, `pull_images`; `install.sh:374-392` chooses `--build` when any tag is unset.                                                                                         | Works for the nine listed images; misses setup and orchestrator.                                          |
| Upgrade has a real backup gate          | `scripts/upgrade.sh:152-176` takes a verified snapshot; `upgrade.sh:206-253` rolls back touched services newest-first.                                                                                                                             | Good phase-1 mechanics; deliberately limited scope.                                                       |
| Prod compose produces the tier          | `infra/docker/compose/docker-compose.prod.yml:65-165` defines build producers for BFF and five services, web, orchestrator and node agent; `:187-266` passes the tags to the orchestrator.                                                         | Builds/pulls the right images, but setup has no `image:` key and the installer does not pull two of them. |
| Image pinning exists for the agent/door | `packages/config/env/src/pinned-image.ts:1-205` distinguishes floating tags and refuses them in production; `apps/api/shared/src/config/env/env.module.ts:31-41` enforces it at boot.                                                              | Correct idea, narrow coverage (only `NODE_AGENT_IMAGE` and `DEPLOYER_DOOR_IMAGE`).                        |
| Registry auth primitives exist          | `packages/docker/src/engine/images/registry-auth.ts:9-118` resolves credentials by host; `packages/docker/src/engine/swarm/swarm-services.ts:26-38,110-144,265-285` passes `X-Registry-Auth` on create/update.                                     | Ready to reuse; the platform tier provisioner does not use it.                                            |
| Schema-version tables exist             | `packages/nest/schema/src/global/platform/schema-version.ts:14-43` and `.../fleet/cluster-migration-state.ts:14-47` model per-node schema and cluster consensus.                                                                                   | Schema exists; no writer/reader in application code.                                                      |
| App-deployment release manifest exists  | `apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts:1314-1352` defines `ReleaseManifest` for user deployments; `:1531-1573` seals it; `createImageTag` is at `deployment-artifact-builder.service.ts:940-955`. | Different domain (user app releases), but a proven pattern for plan hashing and digest pinning.           |
| A release workflow once existed         | `.github/workflows-disabled/deploy.yml.disabled:91-165` resolves a version, builds 11 images, records digests; `:355-363` writes a minimal manifest.                                                                                               | Inactive, stale paths, missing orchestrator, weak schema.                                                 |

### 2.2 What is missing

1. **A single release version source.** No component owns “the version of this release.” `DEPLOYER_VERSION` reads `apps/api/shared/package.json`; the disabled workflow reads `apps/api/bff/package.json`; the CLI hard-codes `0.1.0`.
2. **A release manifest with compatibility data.** The only manifest shape is the disabled workflow’s `{version, gitSha, images}` (`deploy.yml.disabled:355-363`): no channel, created-at, protocol, minimum CLI, setup-UI artifact, schema or signature.
3. **Digest-pinned installation.** `install.sh` pulls tags (`install.sh:298-317`); no `image@sha256:…` verification. `upgrade.sh` updates by tag (`upgrade.sh:243`).
4. **Platform registry authentication.** `ServicesTierProvisioner.ensureApp` calls `reconcile(spec)` without an auth argument (`services-tier-provisioner.service.ts:360-365`), although the engine supports it.
5. **Setup-UI artifact identity.** `apps/setup` is a Next server image with version `0.1.0`; there is no artifact hash, URL, protocol mapping or immutable version path. It does not import `@deployer/configurator-protocol` at all.
6. **A `/version` surface.** No tier app exposes a version endpoint; image labels are absent (`infra/docker/builder/**/Dockerfile*` has no `org.opencontainers.image.version`).
7. **Real upgrade states.** `upgrade_pending`, `upgrade_in_progress`, `upgrade_failed` are declared (`node-config.ts:10-22,46-57`) and understood by `node-status.ts:85-103`, but nothing writes them. `upgradedAtVersion` is never assigned; every writer only preserves it (`setup-gate.service.ts:452`, `setup.controller.ts:193`). `setup_in_progress` is also never written, so a crash mid-setup leaves `not_started` rather than an in-progress state.
8. **Cluster schema reporting.** `schema_version` and `cluster_migration_state` have no producers or consumers; `mesh-version.service` ignores both.
9. **Local-build mode.** No resolver distinguishes registry artifacts from locally built production images; `install.sh`’s only fallback is `docker compose up --build` when tags are missing.
10. **Signing.** `bootstrap.sh:118-138` verifies a SHA-256 of the release archive, but there is no signature over the manifest or images.

### 2.3 Conflicts with the target docs and within the tree

| Conflict                                                                 | Evidence                                                                                                                                                                                                           | Consequence                                                                                                                                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Three different “deployment versions”                                    | `apps/api/shared/package.json` = `1.0.0`; `apps/api/tier/bff/package.json` = `0.1.0`; `apps/api/tier/orchestrator/package.json` = `1.0.0`; `apps/setup/package.json` = `0.1.0`; CLI = `0.1.0`.                     | A node can report `1.0.0` while running a BFF built as `0.1.0`. Join/consensus messages compare the wrong fact.                                       |
| Docs use protocol `4`; package uses `1`                                  | `docs/architecture/03-configurator-protocol.md:57-79` and `15-configurator.md:96-113` show protocol 4; `packages/configurator-protocol/src/version.ts:1` is 1.                                                     | The constant is the authority; the doc examples are illustrative and must be labelled as such. A release manifest makes the supported range explicit. |
| `deployerVersion` comment points at `apps/api/package.json`              | `node-config.ts:59-63` says “apps/api/package.json”; `deployer-version.ts:24-30` explicitly explains the monolith path was wrong and resolves `shared/package.json`.                                               | The column’s documented meaning is stale; new code may read the wrong source.                                                                         |
| Upgrade states are declared but treated as “no answer”                   | `orchestrator.module.ts:39-47` narrows `setupState` to `not_started`, `setup_in_progress`, `setup_done`; `phase.ts:32-34` defines only those.                                                                      | A node in `upgrade_pending` is mapped to `null` and may be sent back to the wizard instead of the tier path.                                          |
| `install.sh` assumes nine images; `docker-compose.prod.yml` needs eleven | `install.sh:273-283` lists BFF, five services, web, doc, node agent; `docker-compose.prod.yml:156-165` also builds orchestrator; `common/setup/docker-compose.config.prod.yml:22-30` builds setup with a tag only. | `all_images_set` is false even when every required image is provided, so installs always build. Setup cannot be pulled at all.                        |
| `upgrade.sh` says orchestrator/setup are out of scope                    | `upgrade.sh:11-19`; `TARGETS` at `:119-127`.                                                                                                                                                                       | A release upgrade cannot actually replace the process that owns the upgrade or the UI that drives it.                                                 |
| Docs say UI artifacts are immortal; another section describes GC         | `15-configurator.md:115-123` says artifacts stay indefinitely; `03-configurator-protocol.md:224-241` describes GC and build-on-demand (later corrected by 15 §15.6).                                               | Retention policy must be stated in one place; this report recommends “metadata forever, artifacts retained while referenced.”                         |
| `DEPLOYER_REGISTRY` already means “where user-built images are pushed”   | `apps/api/tier/runtime/src/modules/deployment/builders/registry-config.ts:1-24`; `docs/architecture/07-swarm-runtime.md:189-199`.                                                                                  | Reusing it for platform release images would conflate two credentials and two lifecycles. Use a new name.                                             |
| Platform images are not covered by the pin gate                          | `productionImageProblems` checks only `NODE_AGENT_IMAGE` and `DEPLOYER_DOOR_IMAGE` (`pinned-image.ts:176-205`).                                                                                                    | A tier service can run `:latest` and still boot in production.                                                                                        |

### 2.4 Release-flow gap ledger

| Gap                                             | Current evidence                                                                                                                                                                                | Target fix                                                                                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Setup and orchestrator are not in `IMAGE_VARS`  | `install.sh:273-283` omits both; `setup-prod` has no `image:` key (`common/setup/docker-compose.config.prod.yml:22-30`).                                                                        | Add `DEPLOYER_SETUP_IMAGE` and `DEPLOYER_SVC_ORCHESTRATOR_IMAGE`; resolver retags setup to `<project>_setup:latest` (or adds `image:` later). |
| `scripts/upgrade.sh` is phase 1                 | Header `upgrade.sh:11-19`; `TARGETS` `:119-127` excludes orchestrator, setup, node agent, doc.                                                                                                  | CLI `upgrade` replaces compose-owned and swarm-owned services; the script delegates or is deleted.                                            |
| CLI version is hard-coded                       | `apps/cli/src/main.ts:26` `.version('0.1.0')`.                                                                                                                                                  | Generated `build-metadata.ts`; `--version` reads it.                                                                                          |
| `DEPLOYER_VERSION` source is the shared package | `deployer-version.ts:32-61`; shared `package.json` = `1.0.0`.                                                                                                                                   | Build-stamped `DEPLOYER_VERSION`; fallback only for dev.                                                                                      |
| Release workflow is stale and incomplete        | `.github/workflows-disabled/deploy.yml.disabled:107,140-165` uses `apps/api/bff`/`apps/api/services`; no orchestrator image; manifest at `:355-363` lacks protocol/UI/min-CLI/schema/signature. | New workflow builds all 12 images from the tier paths and publishes the signed manifest.                                                      |
| Install/upgrade deploy tags, not digests        | `install.sh:298-317` pulls tags; `upgrade.sh:243` updates by tag.                                                                                                                               | Resolver resolves digests; `docker pull`/`service update` use `repo@sha256:…`.                                                                |
| No platform registry auth                       | `services-tier-provisioner.service.ts:360-365` calls `reconcile(spec)` without auth.                                                                                                            | `PlatformRegistryAuth` + `reconcile(spec, 5, auth)`; Docker config file / credential store, never a token env.                                |
| No `/version` or image labels                   | Grep of `apps/api/tier/*/src` and `infra/docker/builder/**/Dockerfile*` finds neither.                                                                                                          | `version.get` contract + `org.opencontainers.image.version`/`revision` labels + `DEPLOYER_VERSION` env.                                       |
| Upgrade states are dead                         | Only declarations and `node-status` reads; no writer.                                                                                                                                           | `UpgradeCoordinator` writes `upgrade_pending`/`in_progress`/`failed`/`setup_done`.                                                            |
| Setup UI is not a versioned artifact            | `apps/setup` is SSR, version `0.1.0`, no protocol import.                                                                                                                                       | Static configurator artifact + `manifest.json` (version/hash/protocol).                                                                       |
| Schema tables are dead                          | `schema-version.ts` and `cluster-migration-state.ts` have no writer.                                                                                                                            | `ClusterVersionService` upserts/reports; join and upgrade read consensus.                                                                     |

---

## 3. Proposed design

### 3.1 Version model

The three product versions stay distinct:

1. **Deployment/build version** — the release identity, semver.
2. **Setup-UI artifact version** — the immutable UI bundle identity, e.g. `1-0`.
3. **Configurator protocol version** — the integer message contract.

The following are **artifact or compatibility identities**, not substitutes for the three:

| Field                           | Meaning                                             | Owner / source                            | Example            | User-visible?                        | Compatibility gate?                                                    |
| ------------------------------- | --------------------------------------------------- | ----------------------------------------- | ------------------ | ------------------------------------ | ---------------------------------------------------------------------- |
| `deployment.version`            | Platform release semver                             | Signed release manifest                   | `1.4.2`            | Yes (`version`, `status`, dashboard) | Yes: CLI↔node, cluster join, upgrade                                   |
| `deployment.gitSha` / `buildId` | Exact source build                                  | Manifest / image label                    | `9f3c2a1…`         | `version --json`                     | Diagnostic only                                                        |
| `deployment.channel`            | Release channel                                     | Manifest / channel index                  | `stable`           | Yes                                  | Selects which releases are offered                                     |
| `cli.version`                   | CLI package/build version                           | CLI build metadata                        | `1.4.2`            | Yes                                  | `minCliVersion` gate; CLI↔protocol                                     |
| `setupUi.version`               | Immutable UI artifact version                       | Manifest `artifacts.setupUi`              | `1-0`              | Yes (session URL, `version`)         | Maps to protocol                                                       |
| `setupUi.sha256`                | Artifact integrity                                  | Manifest                                  | `sha256:…`         | `doctor --json`                      | Integrity gate                                                         |
| `protocol.version`              | Wire protocol integer                               | `@deployer/configurator-protocol`         | `1`                | Yes                                  | UI↔CLI/relay; session creation                                         |
| `orchestrator.version`          | Orchestrator image build                            | Manifest/image label                      | `1.4.2`            | Yes                                  | Must equal `deployment.version` in a release; node-state compatibility |
| `tier.images[key]`              | Tier image digest pin                               | Manifest                                  | `repo@sha256:…`    | `version --json`                     | Exact-build gate; mixed-version detection                              |
| `nodeAgent.version`             | Node-agent image build                              | Manifest / `NODE_AGENT_VERSION`           | `1.4.2`            | `status`, mesh view                  | Agent↔orchestrator and mesh protocol                                   |
| `schema.local`                  | SQLite `node_config` schema revision                | Local migration set                       | `16`               | `doctor --json`                      | CLI/orchestrator must support the row they read                        |
| `schema.global`                 | Global Postgres migration id                        | `__drizzle_migrations` / `schema_version` | `20261203120000_x` | `doctor --json`                      | Tier rollout, join, cluster consensus                                  |
| `schema.minAppVersion`          | Minimum app version that may read the global schema | Manifest                                  | `1.3.0`            | `doctor`                             | Join and upgrade gate                                                  |

```ts
export type VersionInfo = {
    readonly deployment: {
        readonly version: string
        readonly gitSha: string
        readonly channel: ReleaseChannel
        readonly source: 'registry' | 'local-build'
    }
    readonly cli: {
        readonly version: string
        readonly gitSha: string
        readonly channel: ReleaseChannel
    }
    readonly setupUi: {
        readonly version: string
        readonly sha256: string
        readonly protocol: number
    }
    readonly protocol: {
        readonly version: number
        readonly min: number
        readonly max: number
    }
    readonly orchestrator: {
        readonly version: string
        readonly image: string
        readonly digest: string | null
    }
    readonly tier: Readonly<Record<PlatformImageKey, ImageRef>>
    readonly nodeAgent: {
        readonly version: string
        readonly image: string
        readonly digest: string | null
    }
    readonly schema: {
        readonly local: number
        readonly global: string
        readonly minAppVersion: string
    }
}
```

**Which are user-visible:** deployment, CLI, setup UI, protocol, channel, mode/source. **Which are gates:** protocol range, minimum CLI, deployment major (and compatible minor window), schema revisions, `minAppVersion`, image digests, orchestrator/tier build equality. `gitSha` and digests are diagnostic but become gates when a digest is pinned.

**Single source of truth.** Keep `apps/api/tier/bff/package.json` as the declared product version for now (the disabled workflow resolves the release version from the BFF package, though its `apps/api/bff/package.json` path is the stale pre-tier one), but stop letting other packages’ versions be authoritative. The release build passes:

```text
DEPLOYER_BUILD_VERSION=<release semver>
DEPLOYER_BUILD_SHA=<40-char git sha>
DEPLOYER_BUILD_CHANNEL=stable|next|nightly
```

to every Dockerfile and to the CLI build; `deployer-version.ts` reads `DEPLOYER_VERSION` first and falls back to the package version only for a dev build. Longer term, move the declared version to a root `release.json`; that is a separate change.

### 3.2 Release manifest

```ts
export type ReleaseChannel = 'stable' | 'next' | 'nightly' | 'dev'

export type PlatformImageKey =
    | 'orchestrator'
    | 'setup'
    | 'bff'
    | 'health'
    | 'identity'
    | 'project'
    | 'fleet'
    | 'runtime'
    | 'web'
    | 'doc'
    | 'nodeAgent'
    | 'scannerRunner'

export type ImageRef = {
    readonly key: PlatformImageKey
    /** Repository without tag/digest, e.g. ghcr.io/acme/deployer/svc-bff. */
    readonly repository: string
    readonly tag: string
    /** `sha256:` digest; required for a registry release. */
    readonly digest: string | null
    /** `repository@digest` when digest is present, otherwise `repository:tag`. */
    readonly ref: string
    /** Docker image ID for a local build (not a registry digest). */
    readonly imageId?: string
    readonly source: 'registry' | 'local-build'
    readonly platforms: readonly ('linux/amd64' | 'linux/arm64')[]
}

export type ReleaseManifest = {
    readonly schema: 1
    readonly release: {
        readonly version: string
        readonly channel: ReleaseChannel
        readonly createdAt: string
        readonly gitSha: string
        readonly minCliVersion: string
        readonly protocol: { readonly min: number; readonly max: number }
        readonly schema: {
            readonly local: number
            readonly global: string
            readonly minAppVersion: string
        }
        readonly previousVersion: string | null
    }
    readonly source:
        | {
              readonly kind: 'registry'
              readonly registry: string
              /** Optional; a release published directly is still valid. */
              readonly channelIndexUrl?: string
          }
        | {
              readonly kind: 'local-build'
              readonly checkout: {
                  readonly path: string
                  readonly gitSha: string
                  readonly dirty: boolean
              }
              readonly dockerfiles: readonly string[]
              readonly builtAt: string
          }
    readonly images: Readonly<Record<PlatformImageKey, ImageRef>>
    readonly artifacts: {
        readonly setupUi: {
            readonly version: string
            readonly url: string
            readonly sha256: string
            readonly sizeBytes: number
            readonly protocol: number
            readonly entry: string
        }
        readonly compose?: { readonly url: string; readonly sha256: string }
        readonly cli?: {
            readonly version: string
            readonly url: string
            readonly sha256: string
            readonly platforms: readonly string[]
        }
    }
    readonly signature: {
        readonly algorithm: 'ed25519'
        readonly keyId: string
        readonly value: string
    } | null
}
```

Design rules:

- **`schema: 1` is the manifest format version**, distinct from release semver and DB schema.
- **`images` is a closed, typed map.** A new platform image is a schema change, not an untyped key. The schema uses an object with every key required (not a partial record), so a missing image is a manifest validation error. `install`, `door` and `managed web` are derived:
    - `DEPLOYER_INSTALL_IMAGE` defaults to `images.identity.ref` (the identity image runs the install job today; `docker-compose.prod.yml:296`).
    - `MANAGED_WEB_APP_IMAGE` maps to `images.web.ref`.
    - `DEPLOYER_DOOR_IMAGE` is a third-party pinned image (`nginx:1.27-alpine`), not a platform release image; it stays in the manifest only as a compatibility note, not as a built artifact.
- **A registry image MUST have a digest.** A manifest with a missing digest is invalid in `production`; `local-build` uses `imageId`.
- **A registry manifest MUST have a signature.** The schema allows `signature: null` so a local manifest is structurally valid; the production resolver rejects null before reading `images`.
- **`signature` may be separate.** Publishing the detached `release-manifest.json.sig` is preferred so the manifest remains readable when copied by hand; the CLI accepts either an embedded signature or a detached one over the canonical bytes.
- **Canonicalisation** is RFC 8785 JCS over the manifest with `signature` removed. The signed bytes are the UTF-8 canonical JSON, not the pretty-printed file.
- **Channel index** is a second signed document:

```ts
export type ChannelIndex = {
    readonly schema: 1
    readonly channel: ReleaseChannel
    readonly generatedAt: string
    readonly serial: number
    readonly releases: readonly {
        readonly version: string
        readonly manifestUrl: string
        readonly manifestSha256: string
        readonly publishedAt: string
        readonly yanked: boolean
    }[]
    readonly signature: { algorithm: 'ed25519'; keyId: string; value: string }
}
```

The CLI picks the highest non-yanked semver the node is allowed to run; `serial` must never go backwards (a stale index is a downgrade/replay signal). A yanked release is never offered automatically, but an already-installed yanked release is reported by `version`/`doctor`, not silently removed.

### 3.3 Registry mode and image resolution

**Two sources, one resolver.**

```ts
export type ImageSource = 'registry' | 'local-build'

export type ReleaseResolution = {
    readonly source: ImageSource
    readonly manifest: ReleaseManifest
    readonly manifestOrigin: 'file' | 'url' | 'channel-index' | 'local'
    readonly images: Readonly<Record<PlatformImageKey, ImageRef>>
    readonly warnings: readonly string[]
}

export type ReleaseResolverShape = {
    readonly resolve: (input: {
        readonly imageSource: ImageSource
        readonly manifestUrl?: string
        readonly releaseVersion?: string
        readonly channel?: ReleaseChannel
        readonly offline: boolean
        readonly overrides?: Partial<Record<PlatformImageKey, string>>
    }) => Effect.Effect<
        ReleaseResolution,
        ReleaseResolutionError,
        ReleaseResolverPorts
    >
}
```

`ReleaseResolver` is a `Context.Service` with `static readonly live`; it yields `EnvService`, `Clock`, `FileSystem`/`HttpClient` (the repo’s existing abstractions) and the release signature verifier. It does not read `process.env` directly.

**Resolution order (per image key, highest wins):**

| Rank | Source                                                                              | Applies to  | Rule                                                                                                                                                    |
| ---- | ----------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `--image <key>=<ref>` (repeatable)                                                  | both modes  | One-run override; must be a digest or a local image present on the engine.                                                                              |
| 2    | `DEPLOYER_<KEY>_IMAGE` (e.g. `DEPLOYER_BFF_IMAGE`)                                  | both        | Exact reference. In `production`, a tag-only value is accepted only if `DEPLOYER_ALLOW_TAG_DEPLOY=1`; otherwise refused with `IMAGE_NOT_DIGEST_PINNED`. |
| 3    | `DEPLOYER_RELEASE_MANIFEST_URL` (release manifest or channel index)                 | both        | Preferred. Signature verified; `--channel` filters a channel index (`stable` default).                                                                  |
| 4    | `DEPLOYER_REGISTRY_URL` + `DEPLOYER_RELEASE_VERSION` → `<registry>/<app>:<version>` | registry    | Only when no manifest URL exists. Tag-pinned, no digest; `version` reports `unpinned` and `IMAGE_NOT_DIGEST_PINNED` unless explicitly allowed.          |
| 5    | Local manifest `.deployer/releases/<version>-local.json`                            | local-build | Written by the local build step; contains `imageId`.                                                                                                    |
| 6    | Compose build producers (`docker compose --profile all build`)                      | local-build | Build on demand from the production Dockerfiles.                                                                                                        |
| 7    | Fail                                                                                | both        | Named error, no fallback.                                                                                                                               |

The resolver never uses “try registry, then build”. The source is chosen before resolution:

```text
--image-source flag
  > DEPLOYER_IMAGE_SOURCE
  > derived: production -> registry, local -> local-build
  > default: registry
```

`DEPLOYER_IMAGE_SOURCE=local-build` in `DEPLOYER_ENV=production` is refused unless `DEPLOYER_ALLOW_LOCAL_BUILD=1` (air-gapped production); even then the release is marked `source: local-build` in `version`/`status` and is never offered as a `stable` release.

**Digest pinning.** A registry image is deployed as `repository@sha256:…`, never as `:version`. After `docker pull`, the resolver inspects `RepoDigests` and refuses if the pulled digest differs from the manifest (`IMAGE_DIGEST_MISMATCH`). The orchestrator passes the digest reference into the swarm spec, so a task rescheduled onto another node pulls the same bytes. **Cross-report note:** report 12 accepts a version tag without a digest (`latest`/`dev` still refused); this report deliberately tightens that to digest-or-explicit-override. If the operator accepts tag-only releases, downgrade `IMAGE_NOT_DIGEST_PINNED` to a warning; the manifest shape and resolution order do not change.

**Image retention.** Keep every digest referenced by a supported release manifest, plus the last 20 stable and 10 next releases per channel (configurable). A digest referenced by any node’s `currentVersion`/`lastKnownGoodVersion` is never garbage-collected; a yanked release keeps its images until every node that reported it has moved. The manifest is the index, so image GC is a registry-side policy keyed by manifest history, not a Docker prune on the node.

**Private registry auth.**

- **CLI pull path:** the CLI writes a temporary `DOCKER_CONFIG` with an auth file, or uses the host’s existing `~/.docker/config.json`; it never puts credentials on a command line. `docker login` is an operator convenience, not a requirement.
- **Orchestrator schedule path:** add a `PlatformRegistryAuth` service in the orchestrator. It reads the mounted Docker credential store (`DOCKER_CONFIG`, or `DEPLOYER_REGISTRY_AUTH_FILE` pointing at a read-only Docker config JSON), resolves the host with `findRegistryCredential` (`registry-auth.ts:57-67`) and returns `toRegistryAuthConfig`. `ServicesTierProvisioner.ensureApp` passes it to `swarmServices.reconcile(spec, 5, auth)` (`swarm-services.ts:265-285`). No username/password/token env: report 12 forbids registry credentials in env; the credential is a Docker config file or the host credential store. A credential exists but is unusable is a failure, not an anonymous pull (the same rule as `RegistryCredentials.authForImage`, `registry-credentials.service.ts:97-132`).
- **Before the database exists:** this credential cannot live in the `registries` table (the table is in the global DB, which is what setup is creating). Env/file is the bootstrap source. After the platform is up, a later change may store a platform-scoped credential; that is out of scope here and must not block onboarding.

**Offline / air-gapped.**

- `DEPLOYER_OFFLINE=1` disables channel-index and release-host fetches. The resolver requires `DEPLOYER_RELEASE_MANIFEST_URL` (file) and a registry that is reachable locally, or `local-build`.
- An air-gapped bundle is: signed manifest + setup-UI artifact + `docker save` tarballs of every `ImageRef` + checksums. `deployer release import <dir>` loads them and verifies the manifest/digests offline. The CLI does not need a new transport for this; it is file + Docker Engine work behind the same resolver.
- Offline still verifies the signature against the pinned key. “No network” never means “no integrity.”

### 3.4 CLI `version` and `upgrade`

**`deployer version`**

Command surface, flags and exit codes are owned by reports 01/03; this section defines the version fields and their sources. Human output (stable ordering, one line per fact):

```text
CLI             1.4.2 (stable, sha 9f3c2a1)
Mode            production / registry
Node            configured, setup_done
Deployment      1.4.2 (last upgrade 1.4.2)
Orchestrator    1.4.2 (ghcr.io/.../svc-orchestrator@sha256:...)
Tier            bff 1.4.2, health 1.4.2, ... (all digest-pinned)
Setup UI        1-0 (protocol 1, sha256:...)
Protocol        1 (supported 1..1)
Schema          local 16, global 20261203120000_x, min app 1.3.0
Channel         stable
Upgrade         none pending
```

`--json` returns `VersionInfo` plus `node`/`upgrade` state. `--check` queries the channel index and prints the available target, without changing anything.

How the CLI knows:

| Fact                     | Source                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Its own version          | Build-stamped `DEPLOYER_CLI_VERSION`/`DEPLOYER_CLI_SHA`, generated at build time; never a literal in `main.ts`.                               |
| What the node runs       | `node_config.currentVersion` if present; otherwise orchestrator `version.get`; otherwise image labels via `DockerEngine`.                     |
| What the registry offers | Signed channel index → manifest; cached metadata only (images are never cached as “available”).                                               |
| Mode/source              | The resolved `ReleaseResolution`; persisted per node in a small `.deployer/release-state.json` for `status` when the registry is unreachable. |

**`deployer upgrade`**

```text
deployer upgrade [--to <version>] [--channel stable|next]
                 [--manifest <path|url>] [--image-source registry|local-build]
                 [--dry-run] [--yes] [--allow-downgrade] [--offline]
```

Report 01 owns the final flag names and exit codes; the semantics below are what the resolver and compatibility service require.

Steps:

1. **Resolve target** with `ReleaseResolver` (explicit `--to` wins over channel).
2. **Preflight compatibility** with `VersionCompatibilityService`:
    - `manifest.release.minCliVersion <= cli.version`; otherwise `CLI_TOO_OLD`.
    - CLI protocol is within `manifest.release.protocol`.
    - current deployment major == target major, or target is a declared major upgrade with an explicit `--allow-major`.
    - `current.schema.global` is a prefix of the target migration chain; no skipped migration release.
    - every peer in the cluster is on a version the target manifest declares compatible.
    - node agent image/protocol compatible.
    - disk/backup/registry-auth checks.
3. **Plan** (no writes in `--dry-run`): image-by-image diff (`current` digest vs target digest), compose-owned vs swarm-owned classification, expected migrations.
4. **Backup gate**: verified snapshot; abort before any image replacement if it fails. Reuse `scripts/backup.sh` semantics (`upgrade.sh:152-176`).
5. **Write intent**: orchestrator `upgrade.begin(target)` writes `setupState = upgrade_pending` and `upgradeTargetVersion`; after the backup gate, `upgrade.start()` writes `upgrade_in_progress` + `upgradeStartedAt`. The CLI does not write `node_config`.
6. **Replace compose-owned services** (orchestrator, setup) one at a time, health-gated. The CLI is the supervisor here because it is outside the thing it replaces.
7. **Run the existing migration path** (the install job / BFF boot migrator, `apps/api/tier/identity/src/jobs/install.ts`, under the existing advisory lock — no second migration runner); wait for `schema_version`/consensus before releasing the tier.
8. **Replace swarm tier** in dependency order (health → identity → project → fleet → runtime → bff → web), then node agents, then the setup UI artifact pointer. `doc` is optional and is updated only when the deployment serves it. Swarm `updateConfig` already does `start-first` + `failureAction: rollback` (`services-tier-provisioner.service.ts:334-342`); the CLI adds cross-service rollback.
9. **Finalize**: orchestrator `upgrade.complete(target)` writes `setupState = setup_done`, `deployerVersion = target`, `upgradedAtVersion = target`, `currentVersion = target`; clear failure fields.
10. **Verify**: `version.get` on every service, digest equality, readiness, one smoke request through the ingress.

**What the CLI knows about the node vs the registry:**

- Node facts come from the local `node_config` (read-only) and the orchestrator’s typed `version.get`/`upgrade.status` procedures.
- Registry facts come from the signed manifest/channel index.
- The CLI never trusts a node’s self-reported version for a registry decision; it compares the **resolved image digest** to the manifest. A node that says `1.4.2` but runs a different digest is `drifted`.

**Downgrade policy:**

- Default: **refuse**. `DOWNGRADE_REFUSED` names the current and target versions and points at `deployer upgrade --rollback` (which restores the previous manifest/images, not an older release).
- `--allow-downgrade` is accepted only when:
    - the currently installed manifest’s `previousVersion` equals the target (or the target is in the signed rollback chain the node stored at upgrade time),
    - target schema equals current schema (no migration reversal),
    - a verified backup exists.
- A downgrade that would reverse a migration is never automatic. It requires restoring the pre-upgrade snapshot (`scripts/restore.sh`) and is reported as a restore, not an upgrade.
- Every upgrade stores the previous manifest + digests in `.deployer/releases/previous.json`; `--rollback` uses that file, not a re-resolution from the channel (which may have moved).

### 3.5 Setup-UI artifact versioning

- **Artifact identity:** `setupUi.version` is independent of the deployment version (e.g. deployment `1.4.2` → UI `1-0`). It is the `uiVersion` in report 05’s artifact metadata and the `configuratorVersion` in the session contract (`03-configurator-protocol.md`). It is not the `apps/setup` package version `0.1.0`, and it is not the artifact host’s container image tag.
- **URL:** immutable, version-scoped:
    - hosted: `https://ui.<release-host>/configurator/<setupUi.version>/` (or `v<version>.config.<host>/`);
    - local: `http://127.0.0.1:<session-port>/setup-ui/<setupUi.version>/` served by the setup container or CLI session API.
- **Hash:** `sha256` of the artifact tarball plus a per-file `integrity.json`. The host-provided `setup-runtime.json` (endpoints, no secrets) is excluded from the hash, per report 05. The relay serves only a hash-matching artifact; the CLI verifies before handing the URL to the browser or before serving locally.
- **Protocol mapping:** the artifact declares `protocol` in its own `manifest.json`; the release manifest repeats it. `session.create` sends `{ configuratorVersion, protocolVersion, deploymentVersion }` as in `03-configurator-protocol.md:81-101`. The relay rejects a mismatch (`15-configurator.md:96-113`).
- **Immutability:** a version path is write-once. Publishing the same version with a different hash is a hard error, not an overwrite. CDN/object storage uses `Cache-Control: public, max-age=31536000, immutable` for the versioned path; channel aliases are 302s to the exact version.
- **Retention:** release metadata forever; artifacts retained while any supported release references them, plus 24 months for stable and 12 months for nightly. A deleted artifact is rebuildable from the recorded git SHA (the fallback in `15-configurator.md:121-123`), but a rebuild must produce the same hash or be published as a new version. This deliberately narrows `15-configurator.md:115-123`’s “artifacts stay indefinitely”; if the operator prefers the document’s policy, treat these numbers as a floor rather than a deletion mandate.
- **Local serving:** in `production`, the relay serves the hosted artifact and the `setup` container keeps only the claim/gate/proxy/health surface. In `local`, report 05’s `DEPLOYER_SETUP_UI=local` makes the setup host serve its unpacked, hash-verified artifact; the hosted relay is optional. The same artifact bytes and manifest are used in both cases; the local host’s artifact directory is an implementation detail, not a release-contract variable.
- **Transition from `apps/setup`:** report 05 owns the presentation split (Vite/React static artifact; `apps/setup` becomes the local artifact host/shim). This report only requires that the artifact carry `manifest.json` with `version`, `protocol`, `sha256` and `entry`, and that the release manifest repeats the same version/hash/protocol. The server surface (claim, gate, `/setup/*` proxy, `/setup/health`, auth proxy) is not part of the artifact hash.

### 3.6 Node version stamps and upgrade states

**Fields and semantics (recommended, documented change):**

| Field                        | Meaning                                                                                             | Writer                                                       | When                                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `deployerVersion`            | The version that last **completed setup or upgrade** on this node (the successful platform version) | Orchestrator `SetupCompletionService` / `UpgradeCoordinator` | On first successful handover and on successful upgrade; never changed by a failed upgrade      |
| `upgradedAtVersion`          | The version that last **completed an upgrade**                                                      | Orchestrator `UpgradeCoordinator`                            | On successful upgrade finalize; `null` if never upgraded                                       |
| `currentVersion` (new)       | The version actually running now                                                                    | Orchestrator                                                 | At every boot after inspecting images; after setup; after upgrade; may be `null` if unreadable |
| `upgradeTargetVersion` (new) | The target of the in-flight/last attempt                                                            | Orchestrator `upgrade.begin`                                 | When an upgrade is planned                                                                     |
| `upgradeStartedAt` (new)     | ISO timestamp of the attempt                                                                        | Orchestrator                                                 | At `upgrade_in_progress`                                                                       |
| `upgradeFailure` (new, JSON) | `{ code, service, detail, at }`                                                                     | Orchestrator                                                 | At `upgrade_failed`                                                                            |
| `lastKnownGoodVersion` (new) | Last version whose full readiness passed                                                            | Orchestrator                                                 | After setup/upgrade verification                                                               |

The existing comment in `node-config.ts:59-72` must be corrected: it says `apps/api/package.json`, which no longer exists. The field is not a cosmetic label; it is the node’s durable version record. Existing rows remain compatible: on a never-upgraded node the setup version is the successful version, and the first successful upgrade rewrites it.

**State transitions (all written by the orchestrator; CLI calls contracts):**

```text
not_started ──setup starts──► setup_in_progress ──handover ok──► setup_done
setup_done ──upgrade plan──► upgrade_pending
upgrade_pending ──backup ok + first image replaced──► upgrade_in_progress
upgrade_in_progress ──all healthy + migrations ok──► setup_done (deployerVersion/upgradedAtVersion/currentVersion = target)
upgrade_in_progress ──failure + rollback attempted──► upgrade_failed
upgrade_failed ──operator retries──► upgrade_in_progress
upgrade_failed ──operator restores snapshot──► setup_done (currentVersion = restored version)
```

- `upgrade_pending` is not “a version mismatch was detected on boot” (as the current comment says); it is an **operator-confirmed plan** that has not touched images. A mere available update is `version --check` output, not a state.
- `upgrade_in_progress` is written only after the backup gate passes. If the CLI dies before that, the node stays `setup_done`/`upgrade_pending`; nothing is half-replaced.
- `upgrade_failed` is terminal until an operator acts. The tier may still be serving the old version; `node-status.ts:95-103` already reports it as `failed` even when the platform answers.
- **Crash reconciliation:** on boot, if `setupState == upgrade_in_progress`, the orchestrator compares running image digests with `upgradeTargetVersion`’s manifest. If they match, it finalizes; if not, it marks `upgrade_failed` with `UPGRADE_INTERRUPTED` and leaves the last known-good images. This is what makes the state real rather than decorative.
- **Boot decision:** `PersistedSetupState` in `packages/orchestrator/src/phase.ts:32-34` must include the three upgrade states. `decideBoot` treats all three as `action: 'tier'` (phase `launching`/`recovering`), never `setup`. Otherwise `orchestrator.module.ts:39-47` maps them to `null` and the wizard can reappear on an upgrading node.
- **One writer:** today `local-initialization.service.ts:956,1180` and `remote-initialization.service.ts:486` write `deployerVersion`; `setup-gate.service.ts:434-452` preserves it; the BFF setup controller copies it (`setup.controller.ts:186-193`). In the target, the orchestrator writes all version fields: `SetupCompletionService.markDone` must stamp `deployerVersion`/`currentVersion`/`lastKnownGoodVersion` **and `configuredAt`** in the same upsert that flips `setupState` to `setup_done` (`setup-completion.service.ts:61-63` currently copies the row and only changes the state). The missing `configuredAt` is report 10’s P0: `setup_done + databaseUrl` otherwise reads as “not configured”. `LocalInitializationService` is report 10’s legacy duplicate and is deleted at cutover; its version write goes away with it. `RemoteInitializationService` remains the enrollment executor, but its `node_config` write moves to the orchestrator. During the transition, keep the existing setup write and add the orchestrator write only at handover; delete the API writes when the orchestrator owns setup completion. Do not add a third writer.
- **Node agent:** the agent already reports `nodeAgentVersion()` from `NODE_AGENT_VERSION` (`packages/node/agent-container/src/agent-container.ts:45-57`; status at `apps/api/tier/node-agent/src/modules/node/services/node-status.service.ts:190`). The orchestrator must pass the manifest’s `nodeAgent.ref` as the container’s `NODE_AGENT_VERSION` (the create spec already sets it from `options.version ?? options.image`), and compare the agent’s reported value to the manifest before declaring the node upgraded.
- **Schema migration:** new columns require a local SQLite migration (`packages/nest/schema/migrations/local/0016_...sql`) and a global migration only if the fleet also persists the fields. `NodeConfigRepositoryShape` (`packages/node-state/src/nodes/node-config.repository.ts:45`) and `meshNodeConfigSchema` (`packages/contracts/node-agent/node/state.ts:52-92`) must be updated together; otherwise the agent and the services disagree about the row.

### 3.7 Cluster compatibility, join, mesh consensus, sequential upgrade

**One service.**

```ts
export type CompatibilityCheck =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code:
              | 'CLI_TOO_OLD'
              | 'PROTOCOL_INCOMPATIBLE'
              | 'DEPLOYMENT_MAJOR_MISMATCH'
              | 'SCHEMA_AHEAD_OF_CLUSTER'
              | 'SCHEMA_BEHIND_REQUIRED'
              | 'SCHEMA_INCOMPATIBLE'
              | 'NODE_AGENT_INCOMPATIBLE'
              | 'UPGRADE_WINDOW_CLOSED'
          readonly message: string
          readonly remediation: string
      }

export type VersionCompatibilityShape = {
    readonly checkJoin: (input: {
        readonly local: VersionInfo
        readonly fleet: VersionInfo
        readonly cluster: ClusterVersionState | null
    }) => Effect.Effect<CompatibilityCheck>
    readonly checkCluster: (input: {
        readonly nodes: readonly VersionInfo[]
        readonly requiredAppVersion: string
    }) => Effect.Effect<CompatibilityCheck>
    readonly checkUpgrade: (input: {
        readonly current: VersionInfo
        readonly target: ReleaseManifest
        readonly cluster: ClusterVersionState | null
    }) => Effect.Effect<CompatibilityCheck>
}
```

**Join rules (replace the ad-hoc check at `remote-initialization.service.ts:388-425`):**

| Rule                                                                                                                                                       | Why                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment **major** must match the fleet’s current major.                                                                                                 | A major release may change the setup state machine, the mesh envelope or the scheduler contract.                                                                                                                                                   |
| Joiner’s `schema.global` must equal the cluster’s current `clusterSchemaVersion` (or the joiner must be the target version during an open upgrade window). | A joiner ahead of the cluster has migrations nobody else knows; a joiner behind may not understand current rows. The current code allows “ahead” to join (`remote-initialization.service.ts:420-423`), which is unsafe once schema gates are real. |
| Joiner’s `schema.local` must be supported by its own orchestrator.                                                                                         | The local SQLite is per-node, but the orchestrator code must read it.                                                                                                                                                                              |
| Protocol ranges must intersect.                                                                                                                            | UI/CLI/relay must not silently talk across a protocol break.                                                                                                                                                                                       |
| Node-agent build must be in the target’s compatibility list.                                                                                               | The agent owns the doors and the mesh; a mismatched agent can break the overlay before the tier is up.                                                                                                                                             |
| A cluster in `upgrading` state accepts only nodes on the target version, unless the operator explicitly admits an N-1 node.                                | Prevents a new node from widening the skew during a rollout.                                                                                                                                                                                       |

**Upgrade matrix (single node or cluster target):**

| From → To                                      | Policy                                                                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| same version                                   | No-op; `version` reports `current`; no backup taken.                                                                                     |
| `N` → `N+1` minor                              | Supported. Verified backup, rolling tier update, N-1 mixed window.                                                                       |
| `N` → `N+2` or later minor                     | Refused. Step through each minor (or a declared gateway release) so migrations and schema consensus are observable.                      |
| `N` → `N+1` major                              | Explicit `--allow-major`; backup; major-migration plan; cluster window; no automatic rollback across the major.                          |
| any → older                                    | `DOWNGRADE_REFUSED` unless the current manifest’s `previousVersion` matches and the schema is unchanged; otherwise restore the snapshot. |
| current `schema.global` not a prefix of target | `SCHEMA_INCOMPATIBLE`; refuse before pulling images.                                                                                     |

**Mesh consensus.**

- Every node upserts `schema_version` (`nodeId`, `schemaVersion`, `appliedMigrations`, `appVersion`, `lastVerification`) at boot and periodically; the table exists at `schema-version.ts:14-43` but has no writer today.
- The fleet leader computes `cluster_migration_state` (`clusterSchemaVersion`, `requiredAppVersion`, `consensusNodeIds`, `recordVersion`) from the reachable managers’ reports. `requiredAppVersion` comes from the target manifest’s `schema.minAppVersion`, not from migration-file metadata (the files have no such field).
- A node whose `appVersion < requiredAppVersion` fails readiness with `SCHEMA_BEHIND_REQUIRED`; a node whose schema is ahead of consensus fails with `SCHEMA_AHEAD_OF_CLUSTER` and is not allowed to join quorum.
- `mesh-version.service` should compare `VersionInfo` (deployment + schema + protocol), not only the ping string. Its current statuses (`same`, `local_behind`, `local_ahead`, `inconsistent_mesh`, `no_peers`; `mesh-version.service.ts:55-70`) are a useful UI vocabulary; keep them but source them from structured data.

**Mixed-version windows.**

- Support **N-1 minor** within one major: an old and a new tier task may run concurrently during a rolling update. This requires **expand/contract migrations**: a migration in release N may add columns/tables and backfill; it may not drop or rename anything the N-1 code still reads. Destructive changes ship in N+1 after N is the floor.
- A cluster upgrade opens a window (`cluster state = upgrading`) with a deadline. New joins are blocked (or admitted only at the target) until every manager reports the target schema.
- The tier is updated as **swarm services**, not per node: one `docker service update` per service, with `start-first` and Swarm’s own rollback. The orchestrators and setup containers are **per-node compose** services, so they are upgraded node by node.
- Node agents are **host containers** (or a GLOBAL service in opt-in mode; `common/node-agent/docker-compose.config.yml:1-22`). They are upgraded per node after that node’s orchestrator is healthy, because the orchestrator starts the agent.

**Sequential upgrade order (cluster):**

```text
1. verify snapshot + manifest + all peer compatibility
2. the coordinating node records the cluster intent in `cluster_migration_state`; each node's orchestrator writes its own `upgrade_pending` when its turn begins
3. upgrade one manager's orchestrator/setup (compose), wait healthy
4. repeat for each manager, never dropping below quorum
5. run the existing migration path once (install job / BFF migrator, under its advisory lock); wait for schema consensus
6. update the swarm tier services once (health -> ... -> bff -> web)
7. upgrade worker-node orchestrators/setup in waves
8. upgrade node agents per node (after that node's orchestrator)
9. update the setup-UI artifact pointer / relay mapping
10. verify every node's VersionInfo + schema consensus
11. finalize: deployerVersion/upgradedAtVersion/currentVersion = target; close window
```

If any step fails, roll back the services touched in that step (Swarm rollback + `docker service update --rollback` for compose-pinned images), leave the cluster in `upgrade_failed`, and print the snapshot path. Never continue to the next manager with a failed one.

### 3.8 Why this does not collapse the three versions

- The deployment version answers “which release is this?”
- The UI artifact version answers “which immutable browser bundle is this session using?”
- The protocol version answers “can these two speak?”
- The CLI, orchestrator, tier-image and schema fields answer “which exact build/state is running?” They are not new product versions and they do not replace the three. A UI release can change without a deployment; a protocol bump can ship with several UI versions; a deployment can be upgraded without changing the protocol.

---

## 4. Dual-mode impact

The brief’s deployment-mode requirement changes the registry design from “pull from GHCR” to “one resolver, two artifact sources.” This section is the contract for that.

### 4.1 One resolver, two sources

```ts
export type DeploymentMode = 'production' | 'local'

export type ReleaseSource =
    | {
          readonly kind: 'registry'
          readonly registry: string
          readonly channel: ReleaseChannel
          readonly manifest: ReleaseManifest
      }
    | {
          readonly kind: 'local-build'
          readonly checkout: {
              readonly path: string
              readonly gitSha: string
              readonly dirty: boolean
          }
          readonly manifestPath: string
          readonly images: Readonly<Record<PlatformImageKey, ImageRef>>
      }
```

- `production`: `DEPLOYER_ENV=production`, `DEPLOYER_IMAGE_SOURCE=registry` (default). It resolves a signed manifest from the online registry/channel. It never invokes `docker compose build`.
- `local`: `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`. It builds the **same production Dockerfiles** (`infra/docker/builder/api/Dockerfile.api.prod`, `.../setup/Dockerfile.setup.prod`, `.../dashboard/Dockerfile.dashboard.prod`, `.../doc/Dockerfile.doc.runtime.prod`, `.../node-agent/Dockerfile.svc-node-agent`, and the standalone `infra/docker/scanner-runner/Dockerfile`) using the existing compose build producers where they exist, tags them `:local` (matching the compose defaults and report 12’s accepted `:local` convention), and writes a local manifest. The manifest’s `release.version` is unique (`1.4.2-local.<sha8>`) and `imageId` pins the actual build even though the tag is fixed.
- `DEPLOYER_LOCAL_STACK` (report 12) selects `compose-prod`, `compose-dev` or `native`; the artifact resolver is independent of that choice — it only needs the image source. `compose-dev` remains the existing dev stack and is not the same thing as `local-build`.
- `production + local-build` is allowed only with `DEPLOYER_ALLOW_LOCAL_BUILD=1` (air-gapped). It is reported as `mode=production, source=local-build`; it is never presented as a `stable` release.

### 4.2 Compose compatibility

The CLI must not edit the compose files and must not add mandatory services. The resolver therefore **projects** its result onto the variables the existing stacks already read:

| Manifest key             | Compose / runtime variable                                                                                                                                | Existing reference                                                                                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestrator`           | `DEPLOYER_SVC_ORCHESTRATOR_IMAGE`                                                                                                                         | `docker-compose.prod.yml:164,188`                                                                                                                                                                     |
| `setup`                  | `DEPLOYER_SETUP_IMAGE` (resolved ref)                                                                                                                     | `common/setup/docker-compose.config.prod.yml:22-30` currently only `build.tags`; the CLI retags to `<project>-setup-prod:latest` (the `tags:` entry Compose uses) so the compose file stays unchanged |
| `bff`                    | `DEPLOYER_BFF_IMAGE`                                                                                                                                      | `docker-compose.prod.yml:73,251`                                                                                                                                                                      |
| `health`                 | `DEPLOYER_SVC_HEALTH_IMAGE`                                                                                                                               | `:84,252`                                                                                                                                                                                             |
| `identity`               | `DEPLOYER_SVC_IDENTITY_IMAGE`                                                                                                                             | `:95,253`                                                                                                                                                                                             |
| `project`                | `DEPLOYER_SVC_PROJECT_IMAGE`                                                                                                                              | `:106,254`                                                                                                                                                                                            |
| `fleet`                  | `DEPLOYER_SVC_FLEET_IMAGE`                                                                                                                                | `:117,255`                                                                                                                                                                                            |
| `runtime`                | `DEPLOYER_SVC_RUNTIME_IMAGE`                                                                                                                              | `:128,256`                                                                                                                                                                                            |
| `web`                    | `MANAGED_WEB_APP_IMAGE`                                                                                                                                   | `:151,261`                                                                                                                                                                                            |
| `doc`                    | `DEPLOYER_DOC_IMAGE`                                                                                                                                      | `:393`                                                                                                                                                                                                |
| `nodeAgent`              | `NODE_AGENT_IMAGE`                                                                                                                                        | `:178,266`                                                                                                                                                                                            |
| `scannerRunner`          | `DEPLOYER_SCANNER_RUNNER_IMAGE` (new; today hard-coded `deployer-scanner-runner:latest` at `apps/api/shared/src/core/modules/docker/docker.module.ts:30`) | —                                                                                                                                                                                                     |
| `identity` (install job) | `DEPLOYER_INSTALL_IMAGE`                                                                                                                                  | `docker-compose.prod.yml:296`; default to `images.identity.ref`                                                                                                                                       |

Compose compatibility actions (none is a CLI runtime rewrite):

1. **No edit is required for setup.** The installer/CLI pulls the manifest’s setup image and `docker tag`s it to the tag Compose actually uses, `<project>-setup-prod:latest` from `common/setup/docker-compose.config.prod.yml:29-30` (measured: `up -d --no-build` resolves `build.tags[0]`, not a derived `<project>_setup` name). `up -d --no-build` then finds the pulled digest. This is report 12’s “pulled/retagged for now” path; adding `image: ${DEPLOYER_SETUP_IMAGE...}` is an optional later cleanup, not a dependency.
2. Add `DEPLOYER_SETUP_IMAGE` and `DEPLOYER_SVC_ORCHESTRATOR_IMAGE` to any install/setup image list. `scripts/install.sh:273-283` is the current list.
3. Do not add new services. The resolver sets environment variables for the compose invocation (shell environment wins over `--env-file` for interpolation), or writes a generated `release.env` passed with `--env-file`; it does not rewrite `docker-compose.prod.yml` or the operator’s `.env`.

**Variable compatibility rule:** every existing `DEPLOYER_*_IMAGE` name is kept; no rename. New names are additive (`DEPLOYER_SETUP_IMAGE`, `DEPLOYER_SCANNER_RUNNER_IMAGE`, `DEPLOYER_REGISTRY_URL`, `DEPLOYER_RELEASE_VERSION`, `DEPLOYER_RELEASE_MANIFEST_URL`). `DEPLOYER_REGISTRY` stays the **user-image push prefix** (`registry-config.ts:1-24`) and is never overloaded for platform releases. `DEPLOYER_WEB_IMAGE` (the installer’s current name) and `MANAGED_WEB_APP_IMAGE` (the supervisor’s name) both point at the `web` image during the transition; report 12 owns the one-release alias and the eventual migration.

### 4.3 Failure when production artifacts are unavailable

The resolver fails before any container or service is replaced:

| Condition                                                                            | Error                          | Message / remediation                                                                                                                                                               |
| ------------------------------------------------------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No `DEPLOYER_RELEASE_MANIFEST_URL`, no `DEPLOYER_RELEASE_VERSION`, no explicit image | `RELEASE_MANIFEST_UNAVAILABLE` | “No release manifest is configured. Set `DEPLOYER_RELEASE_MANIFEST_URL` or `DEPLOYER_RELEASE_VERSION`, or run `deployer start --image-source local-build` for a development build.” |
| Signature invalid / key unknown                                                      | `RELEASE_SIGNATURE_INVALID`    | “The release manifest signature does not verify with key `<id>`. Refusing to run unverified artifacts.”                                                                             |
| Manifest valid, digest absent from registry                                          | `IMAGE_NOT_FOUND`              | Names the logical key, repository and digest; lists the pull command; does not build.                                                                                               |
| Pull digest differs                                                                  | `IMAGE_DIGEST_MISMATCH`        | Names expected/actual; removes the pulled image from consideration.                                                                                                                 |
| Private registry, no credential                                                      | `REGISTRY_AUTH_MISSING`        | Points at `DOCKER_CONFIG` or `DEPLOYER_REGISTRY_AUTH_FILE` (a mounted Docker config), never a token env.                                                                            |
| `local-build` requested but image missing and build fails                            | `LOCAL_BUILD_FAILED`           | Prints the compose build command and the log path; does not pull.                                                                                                                   |
| `local-build` in production without opt-in                                           | `LOCAL_BUILD_REFUSED`          | “Production defaults to registry artifacts; set `DEPLOYER_ALLOW_LOCAL_BUILD=1` for an air-gapped install.”                                                                          |

`deployer status`, `start`, `stop`, `upgrade` and `doctor` all print `mode` + `source` + the manifest origin. In `--json` the same fields are in `VersionInfo.deployment.source`.

### 4.4 How the manifest represents both sources

The schema is the same; only `source` and `ImageRef.source` differ. Both JSON excerpts below omit the other image keys and the `artifacts` block for readability; a real manifest contains every `PlatformImageKey`.

**Registry:**

```json
{
    "schema": 1,
    "release": { "version": "1.4.2", "channel": "stable", "...": "..." },
    "source": { "kind": "registry", "registry": "ghcr.io/acme/deployer" },
    "images": {
        "bff": {
            "key": "bff",
            "repository": "ghcr.io/acme/deployer/svc-bff",
            "tag": "1.4.2",
            "digest": "sha256:...",
            "ref": "ghcr.io/acme/deployer/svc-bff@sha256:...",
            "source": "registry",
            "platforms": ["linux/amd64", "linux/arm64"]
        }
    },
    "signature": {
        "algorithm": "ed25519",
        "keyId": "release-2026",
        "value": "..."
    }
}
```

**Local build:**

```json
{
    "schema": 1,
    "release": {
        "version": "1.4.2-local.9f3c2a1",
        "channel": "dev",
        "...": "..."
    },
    "source": {
        "kind": "local-build",
        "checkout": {
            "path": "/src/deployer",
            "gitSha": "9f3c2a1...",
            "dirty": false
        },
        "dockerfiles": [
            "infra/docker/builder/api/Dockerfile.api.prod",
            "infra/docker/builder/setup/Dockerfile.setup.prod",
            "infra/docker/builder/dashboard/Dockerfile.dashboard.prod",
            "infra/docker/builder/doc/Dockerfile.doc.runtime.prod",
            "infra/docker/builder/node-agent/Dockerfile.svc-node-agent",
            "infra/docker/scanner-runner/Dockerfile"
        ],
        "builtAt": "2026-12-03T10:00:00Z"
    },
    "images": {
        "bff": {
            "key": "bff",
            "repository": "deployer-svc-bff",
            "tag": "local",
            "digest": null,
            "ref": "deployer-svc-bff:local",
            "imageId": "sha256:...",
            "source": "local-build",
            "platforms": ["linux/amd64"]
        }
    },
    "signature": null
}
```

- A production verifier **refuses** `source.kind == "local-build"` unless the mode is local or `DEPLOYER_ALLOW_LOCAL_BUILD=1`.
- A local resolver **accepts** only `source.kind == "local-build"` or an explicit image override; it does not silently use a registry manifest.
- The local manifest is generated once per build (`.deployer/releases/<version>-local.json`) and reused by `start`, `upgrade`, `status` and `doctor`, so all commands report the same image IDs.

---

## 5. Stack alignment

This section encodes the brief’s “Stack reuse and transport” rule for this report’s scope.

### 5.1 Release/registry resolution is a typed service, not shell in a command handler

- `ReleaseResolver` is a `Context.Service` with `static readonly live` and methods that return `Effect`s. It yields `EnvService` (typed by `apiEnvSchema`), `Clock`, the HTTP/file port, the signature verifier and `DockerEngine` **inside the method that needs them**, per the repo rule.
- `UpgradeService` is the same shape. It yields `ReleaseResolver`, `DockerEngine`, `ComposeService`, `NodeConfigReader` (read-only) and `OrchestratorClient` (oRPC). It does not shell out to `scripts/upgrade.sh`; the script becomes a thin wrapper or is deleted once the CLI path passes the acceptance gates.
- Reaching the orchestrator: use `ORCHESTRATOR_URL`/loopback `:3100` when the install publishes it; where current compose does not publish `:3100` (report 12’s C6), use the setup proxy or `docker compose exec` as the transport to the same oRPC contract. `doctor` reports which path is active. Do not add a second HTTP surface for this.
- `version` reads `EnvService`/`NodeConfigReader`/`ReleaseResolver`; it does not read `process.env` directly. The only raw environment access is inside the build-metadata adapter that is provided at composition time.
- Docker/compose work goes through `@deployer/docker` (`DockerEngine`, `swarmServices`, `images`, `containers`) and a small `ComposeService` port for the compose-owned files. Do not re-implement image pull, digest inspection or service update with ad-hoc `exec` strings in a service. The existing `scripts/install.sh`/`upgrade.sh` remain the bootstrap/reference path until the CLI equivalents land.

### 5.2 Version/health queries crossing a process boundary are oRPC contracts

Add procedures, not bespoke endpoints:

| Contract                           | Procedure          | Shape                                                                |
| ---------------------------------- | ------------------ | -------------------------------------------------------------------- |
| `@deployer/orchestrator-contracts` | `version.get`      | unary → `VersionInfo`                                                |
| `@deployer/orchestrator-contracts` | `release.plan`     | unary input `{ targetVersion?, channel, manifest? }` → `UpgradePlan` |
| `@deployer/orchestrator-contracts` | `upgrade.apply`    | unary command → `eventIterator<UpgradeEvent>`                        |
| `@deployer/orchestrator-contracts` | `upgrade.status`   | unary → `UpgradeStatus`                                              |
| `@deployer/orchestrator-contracts` | `upgrade.rollback` | unary → `UpgradeStatus`                                              |
| `@deployer/fleet-contracts`        | `cluster.version`  | unary → `ClusterVersionReport`                                       |
| `@deployer/bff-contracts`          | `platform.version` | unary → `PlatformVersionReport` (web/dashboard)                      |

- Build with the existing `standard`, `route`, `eventIterator` and `standardDomainErrorContracts` builders. Errors are domain errors, not stringly codes returned in a 200 body.
- `meshEnrollmentDescribeResultSchema` (`packages/contracts/fleet/modules/mesh/enrollment.ts`) changes from `{ version: string, meshNetwork }` to `{ versionInfo: VersionInfo, meshNetwork }` in the same change that updates `Enrollment.describe` (`enrollment.service.ts:83-91`) and `remote-initialization.service.ts:375-425`. No string `version` shim.
- `UpgradeEvent` is an event iterator (`eventIterator`), because setup progress already uses that shape; do not add a second streaming protocol.
- The CLI’s local session API (`09-orchestrator-session-api.md`) does not get a new version endpoint; it forwards `version.get`/`upgrade.*` from the orchestrator contract.
- The relay enforces the protocol version it is required to enforce (`negotiate`), but it never resolves release manifests or deployment/schema compatibility. It may route `version.get` if a UI needs it, but the answer comes from the CLI/orchestrator; the relay only validates shape.

### 5.3 CLI uses the same clients and runtime

- `apps/cli` is a NestJS application context. Commander is only argument parsing; every action calls `EffectHost`/`EffectRuntime` with `runPromiseUnwrap` (or the repo’s equivalent) and the same logging/domain-error mapping as an oRPC handler.
- Local orchestrator calls use `createORPCClient` + `RPCLink`/`OpenAPILink` or `@orpc/client/websocket`; inside Effect, wrap with `createEffectClient` (`@orpc/effect`). Do **not** write a `fetch` wrapper or a second JSON client.
- Inside the platform, service-to-service calls use `ServiceClientRegistry`/`BaseClient` (or `effectClientFor` on `@deployer/shared`’s `ServiceClient`) and the shared auth/access middleware. The CLI does **not** import those server-only classes; it uses `createORPCClient`/`createEffectClient` with the same contract packages and the same domain-error boundary.
- The OCI Registry API is an **external** protocol, not a platform wire surface: it stays behind a `RegistryPort` implemented with the existing HTTP adapter, and it never becomes a second internal transport. All Deployer-to-Deployer version/health traffic is oRPC.
- No duplicate Zod schemas: the manifest/channel/index types live in `packages/contracts/entities/src/entities/release/`; `packages/release` imports them. The CLI, orchestrator and CI all import the same schema. The setup UI imports `PROTOCOL_VERSION`/`negotiate` from `@deployer/configurator-protocol`, never a local copy.
- No parallel DI container, no `make*` factory, no `serviceOver`/`Ports` record. Stateful services take constructor arguments with defaults; collaborators are yielded in the method.

**Transport per surface (this report’s scope):**

| Surface                                                                                   | Transport                                                                                                         |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| CLI ↔ orchestrator `version.get` / `release.plan` / `upgrade.status` / `upgrade.rollback` | oRPC HTTP unary (`RPCLink`/`OpenAPILink`), wrapped with `createEffectClient`                                      |
| CLI ↔ orchestrator `upgrade.apply` progress                                               | oRPC event iterator (SSE) via `eventIterator` + `StreamLinkPlugin`                                                |
| CLI ↔ relay                                                                               | oRPC WebSocket RPC (`RPCHandler`/`RPCLink`, reusing the mesh gateway pattern)                                     |
| Setup UI ↔ relay/CLI snapshot + progress                                                  | oRPC HTTP unary + event-iterator SSE                                                                              |
| Registry / release host                                                                   | OCI Registry API + signed manifest files, behind a `RegistryPort`; external protocol, not a Deployer wire surface |

**Does not re-implement:** a Docker/swarm owner (`DockerEngine`/`swarmServices`), a migration runner (the install job / BFF migrator), a setup state machine (the orchestrator), a manifest schema (contracts/entities + `@deployer/release`), a retry/deadline layer (`ServiceClient`/`service-fetch`), or a transport (oRPC HTTP/SSE/WS). If a missing primitive appears, it is added to one of those packages, not as a parallel layer.

---

## 6. Contracts and schemas

### 6.1 Zod schemas (new)

Location: `packages/contracts/entities/src/entities/release/`

```ts
export const imageRefSchema = z.object({
    key: platformImageKeySchema,
    repository: z.string().min(1),
    tag: z.string().min(1),
    digest: z.string().regex(/^sha256:[0-9a-f]{64}$/).nullable(),
    ref: z.string().min(1),
    imageId: z.string().regex(/^sha256:/).optional(),
    source: z.enum(['registry', 'local-build']),
    platforms: z.array(z.enum(['linux/amd64', 'linux/arm64'])).min(1),
})

export const releaseManifestSchema = z.object({
    schema: z.literal(1),
    release: z.object({
        version: semverSchema,
        channel: releaseChannelSchema,
        createdAt: z.iso.datetime(),
        gitSha: z.string().regex(/^[0-9a-f]{40}$/),
        minCliVersion: semverSchema,
        protocol: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
        schema: z.object({
            local: z.number().int().nonnegative(),
            global: z.string().min(1),
            minAppVersion: semverSchema,
        }),
        previousVersion: semverSchema.nullable(),
    }),
    source: z.discriminatedUnion('kind', [registrySourceSchema, localBuildSourceSchema]),
    images: platformImagesSchema, // z.object with every PlatformImageKey required
    artifacts: z.object({ setupUi: setupUiArtifactSchema, compose: ..., cli: ... }),
    signature: signatureSchema.nullable(),
})

export const channelIndexSchema = z.object({ /* as above */ })
export const versionInfoSchema = z.object({ /* as above */ })
export const upgradePlanSchema = z.object({
    from: versionInfoSchema,
    to: releaseManifestSchema,
    changes: z.array(z.object({
        kind: z.enum(['compose', 'swarm', 'node-agent', 'ui', 'schema']),
        target: z.string(),
        fromRef: z.string().nullable(),
        toRef: z.string(),
    })),
    migrations: z.array(z.string()),
    requiresBackup: z.literal(true),
})
export const upgradeStatusSchema = z.object({
    state: z.enum(['idle', 'pending', 'in_progress', 'failed', 'succeeded']),
    targetVersion: z.string().nullable(),
    currentVersion: z.string().nullable(),
    step: z.string().nullable(),
    failure: z.object({ code: z.string(), detail: z.string() }).nullable(),
})
```

### 6.2 Configurator protocol version messages

The wire protocol is owned by `@deployer/configurator-protocol`; versioning adds fields to these existing messages, not a new message type:

| Message                                  | Adds                                                                    | Rule                                                                                                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `session.create` (UI/CLI → relay)        | `configuratorVersion`, `protocolVersion`, `deploymentVersion`           | The CLI sends all three. The relay rejects a protocol it does not support before creating a session (`03-configurator-protocol.md:81-101`). |
| `session.created` (relay → CLI)          | `browserUrl` containing the exact `configuratorVersion`, `expiresAt`    | The URL is version-scoped and immutable; the relay never serves “latest” for a pinned session.                                              |
| `session.snapshot` (relay → UI)          | `versions: { configuratorVersion, protocolVersion, deploymentVersion }` | The UI can display what it is talking to; mismatch is already a session-creation failure.                                                   |
| `implementation.*` events                | No version fields                                                       | The protocol version is a session property; per-event versioning would duplicate it.                                                        |
| `version.get` (CLI ↔ orchestrator, oRPC) | `VersionInfo`                                                           | Not a configurator frame; used by the CLI and the setup snapshot.                                                                           |

`negotiate(uiProtocol)` stays the only compatibility function (`packages/configurator-protocol/src/version.ts:10-18`); it must be called by the relay and by the CLI before the first command, and its failure must be a typed `PROTOCOL_INCOMPATIBLE`, not a silent close.

### 6.3 oRPC procedures and error codes

See §5.2 for the procedure table. Add these domain errors (each maps to the existing `bad_request`/`conflict`/`dependency_missing` families):

| Code                                         | When                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `RELEASE_MANIFEST_UNAVAILABLE`               | No manifest/channel/override.                                                      |
| `REGISTRY_URL_MISSING`                       | `registry` mode with no `DEPLOYER_REGISTRY_URL` and no manifest `source.registry`. |
| `REGISTRY_UNREACHABLE`                       | DNS/TLS/timeout while pulling; no fallback to local build.                         |
| `RELEASE_SIGNATURE_INVALID`                  | Signature or key id fails.                                                         |
| `RELEASE_CHANNEL_STALE`                      | Channel index `serial` lower than cached, or older than the allowed window.        |
| `IMAGE_NOT_DIGEST_PINNED`                    | Production reference is a mutable tag.                                             |
| `IMAGE_DIGEST_MISMATCH`                      | Pulled digest ≠ manifest.                                                          |
| `IMAGE_NOT_FOUND`                            | Registry/manifest names a missing image.                                           |
| `REGISTRY_AUTH_MISSING`                      | Private image, no usable credential.                                               |
| `CLI_TOO_OLD`                                | `cli.version < manifest.release.minCliVersion`.                                    |
| `PROTOCOL_INCOMPATIBLE`                      | UI/CLI/relay ranges do not intersect.                                              |
| `DEPLOYMENT_MAJOR_MISMATCH`                  | Join/upgrade across a major without an explicit plan.                              |
| `SCHEMA_AHEAD_OF_CLUSTER`                    | Node applied migrations the cluster does not know.                                 |
| `SCHEMA_BEHIND_REQUIRED`                     | Node version < `minAppVersion`.                                                    |
| `SCHEMA_INCOMPATIBLE`                        | Current global schema is not a prefix of the target migration chain.               |
| `DOWNGRADE_REFUSED`                          | Target older than current without explicit support/backup.                         |
| `UPGRADE_IN_PROGRESS`                        | A second upgrade begins.                                                           |
| `UPGRADE_INTERRUPTED`                        | Boot finds `upgrade_in_progress` with mismatched images.                           |
| `LOCAL_BUILD_FAILED` / `LOCAL_BUILD_REFUSED` | Local source selected and build missing/refused.                                   |
| `SETUP_UI_HASH_MISMATCH`                     | Artifact bytes do not match the manifest.                                          |

### 6.4 Node-state schema changes

- `node_config`: add `current_version`, `upgrade_target_version`, `upgrade_started_at`, `upgrade_failure`, `last_known_good_version` (nullable text/JSON), plus a local migration.
- `meshNodeConfigSchema` mirrors them (`packages/contracts/node-agent/node/state.ts:52-92`); `withLegacyDefaults` (`:94-108`) must default the new fields for old agents.
- `NodeConfigRepositoryShape` (`packages/node-state/src/nodes/node-config.repository.ts:45`) gets `recordUpgradeIntent`, `recordUpgradeFailure`, `recordCurrentVersion` rather than callers writing raw rows. The repository stays the only DB writer.
- `schema_version` / `cluster_migration_state` get writers in a `ClusterVersionService`; no new tables.

---

## 7. Module/file layout

```text
packages/contracts/entities/src/entities/release/
  manifest.schema.ts          # releaseManifestSchema, imageRefSchema, channelIndexSchema
  version-info.schema.ts      # VersionInfo, CompatibilityCheck
  upgrade.schema.ts           # UpgradePlan, UpgradeStatus, UpgradeEvent
  index.ts

packages/release/             # @deployer/release
  src/manifest.ts             # canonicalJson, hashManifest, verifyManifestSignature
  src/channel.ts              # selectRelease(channelIndex, constraints)
  src/version.ts              # parse/compare/satisfies (replaces deployer-version.ts helpers)
  src/compatibility.ts        # pure compatibility judgements
  src/resolver.ts             # ReleaseResolver implementation (Effect service)
  src/local-manifest.ts       # read/write .deployer/releases/<version>-local.json
  src/index.ts

apps/cli/src/
  modules/release/release.module.ts
  modules/release/release-resolver.service.ts
  modules/version/version.command.ts
  modules/version/version.service.ts
  modules/upgrade/upgrade.command.ts
  modules/upgrade/upgrade.service.ts
  modules/upgrade/upgrade.plan.ts
  modules/compose/compose.service.ts        # compose-owned services, Effect port
  modules/orchestrator/orchestrator-client.ts # oRPC client to version/upgrade
  build-metadata.ts                          # generated: version, sha, channel

apps/api/tier/orchestrator/src/modules/release/
  release-state.service.ts       # reads node_config, current image digests
  platform-registry-auth.service.ts
  version.controller.ts          # @Implement(version.get)
  version.service.ts

apps/api/tier/orchestrator/src/modules/upgrade/
  upgrade.controller.ts          # plan/apply/status/rollback
  upgrade-coordinator.service.ts # state machine, backup gate, compose/swarm rollout
  upgrade.errors.ts

apps/api/shared/src/core/modules/release/
  release-manifest.reader.ts     # shared read-only manifest for API processes
  version.service.ts             # DEPLOYER_VERSION -> VersionInfo, no process.env in callers

apps/api/tier/fleet/src/modules/cluster/
  cluster-version.controller.ts  # @Implement(cluster.version)
  cluster-version.service.ts     # schema_version + cluster_migration_state consensus

apps/setup/ui/                 # Vite/React static configurator artifact (report 05)
  manifest.json                # version, protocol, sha256, entry
apps/setup/src/                # local host/shim: claim, gate, proxy, health
  lib/setup-ui/manifest.ts     # reads manifest.json, verifies hash

packages/config/env/src/
  index.ts                       # DEPLOYER_RELEASE_*, DEPLOYER_SETUP_IMAGE, ...
  release.ts                     # typed release config schema/helpers
```

**Deletions after the replacement is proven:**

- `apps/cli/src/main.ts:23-30` hard-coded `.version('0.1.0')`.
- `apps/api/shared/src/core/utils/deployer-version.ts` package.json reader and `semverCompare`/`semverSatisfies`; replace with `@deployer/release/version` and a build-stamped `DEPLOYER_VERSION` adapter.
- `scripts/upgrade.sh` phase-1 rollout logic, once `deployer upgrade` passes the same acceptance tests; keep `backup.sh`/`restore.sh`.
- The stale paths and missing images in `.github/workflows-disabled/deploy.yml.disabled`; replace with the manifest-producing workflow.
- The `version`/`sha` copying in `setup.controller.ts:186-193` and the `deployerVersion` writes in `local-initialization.service.ts:956,1180` / `remote-initialization.service.ts:486` when the orchestrator owns the stamp.

---

## 8. Configuration/env

Exact names are owned by `12-local-dev-env.md`; this is the recommended baseline and the precedence this report’s resolver assumes. Rows marked “report 11 proposal” are additions report 12 must fold into the shared env schema; the names already accepted by report 12 (`DEPLOYER_ENV`, `DEPLOYER_IMAGE_SOURCE`, `DEPLOYER_LOCAL_STACK`, `DEPLOYER_REGISTRY_URL`, `DEPLOYER_RELEASE_VERSION`, `DEPLOYER_RELEASE_MANIFEST_URL`, `DEPLOYER_SETUP_IMAGE`) are used verbatim.

| Variable                                | Default                                  | Production                    | Local                                           | Purpose                                                                                                                        |
| --------------------------------------- | ---------------------------------------- | ----------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `DEPLOYER_ENV`                          | `production`                             | `production`                  | `local`                                         | Selects mode/UI/transport defaults.                                                                                            |
| `DEPLOYER_IMAGE_SOURCE`                 | derived                                  | `registry`                    | `local-build`                                   | Selects artifact source; never silently falls back.                                                                            |
| `DEPLOYER_LOCAL_STACK`                  | `compose-prod`                           | ignored                       | `compose-prod`                                  | Local topology (report 12): `compose-prod`, `compose-dev`, `native`.                                                           |
| `DEPLOYER_RELEASE_VERSION`              | manifest `release.version`               | explicit pin (optional)       | `local`                                         | Pins a release; report 12’s canonical target-version variable.                                                                 |
| `DEPLOYER_RELEASE_MANIFEST_URL`         | hosted manifest URL                      | hosted manifest/channel URL   | `.deployer/releases/<v>-local.json` (`file://`) | The single fetch point for a release manifest or channel index; wins over a derived default.                                   |
| `DEPLOYER_REGISTRY_URL`                 | manifest `source.registry`               | `ghcr.io/<org>/deployer`      | unset                                           | Platform image registry; **not** `DEPLOYER_REGISTRY` (the runtime’s deployment-image prefix).                                  |
| `DEPLOYER_IMAGE_TAG`                    | `DEPLOYER_RELEASE_VERSION`               | unused (manifest digest wins) | `local`                                         | Legacy/CI tag component (report 11 proposal); production deploys digests.                                                      |
| `DEPLOYER_RELEASE_PUBLIC_KEY` / `_FILE` | pinned in CLI                            | key id ring                   | optional for local                              | Manifest signature verification (report 11 proposal).                                                                          |
| `DEPLOYER_REGISTRY_AUTH_FILE`           | unset                                    | mounted Docker config JSON    | unset                                           | Read-only credential file for the orchestrator’s `X-Registry-Auth`; no token env (report 12, file path proposal in report 11). |
| `DEPLOYER_OFFLINE`                      | `false`                                  | `false`                       | `true` commonly                                 | Disable channel/network fetches; explicit manifest required (report 11 proposal).                                              |
| `DEPLOYER_ALLOW_LOCAL_BUILD`            | `false`                                  | `false`                       | `true`                                          | Permit local-build in production (air-gapped) and in local (report 11 proposal).                                               |
| `DEPLOYER_ALLOW_TAG_DEPLOY`             | `false`                                  | `false`                       | `true`                                          | Permit a tag-only reference (debug only; refused for stable; report 11 proposal).                                              |
| `DEPLOYER_ALLOW_UNSIGNED_MANIFEST`      | `false`                                  | `false`                       | `true`                                          | Accept a local manifest without a signature; refused in production (report 11 proposal).                                       |
| `DEPLOYER_SETUP_UI`                     | `hosted` in production, `local` in local | `hosted`                      | `local`                                         | UI mode (report 05); `legacy` only during migration.                                                                           |
| `DEPLOYER_SETUP_UI_URL`                 | manifest                                 | hosted URL                    | local URL                                       | Override artifact origin (report 05).                                                                                          |
| `DEPLOYER_SETUP_UI_VERSION`             | manifest                                 | manifest                      | local manifest                                  | Pin the UI artifact version; do not override in production (report 05).                                                        |
| `DEPLOYER_SETUP_IMAGE`                  | `deployer-setup:local`                   | manifest ref                  | local tag                                       | Setup container image.                                                                                                         |
| `DEPLOYER_SVC_ORCHESTRATOR_IMAGE`       | `deployer-svc-orchestrator:local`        | manifest ref                  | local tag                                       | Orchestrator image.                                                                                                            |
| `DEPLOYER_SCANNER_RUNNER_IMAGE`         | `deployer-scanner-runner:latest`         | manifest ref                  | local tag                                       | Replaces the hard-coded image (report 11 proposal).                                                                            |
| `DEPLOYER_INSTALL_IMAGE`                | `images.identity.ref`                    | identity digest               | identity tag                                    | Install job; derive, do not duplicate.                                                                                         |
| `DEPLOYER_REGISTRY`                     | unset                                    | user-image push prefix        | unset                                           | **Unchanged**; not a platform release variable.                                                                                |

**Precedence (highest first), matching report 12’s accepted contract:**

1. One-run CLI flags (`--manifest`, `--channel`, `--to`, `--image`, `--image-source`).
2. Process environment (`DEPLOYER_*`), including values exported by the CLI for the compose child.
3. The saved node profile (`.deployer/release-state.json`, or the local manifest path).
4. The signed manifest / channel index, or the derived default.
5. `.env` is **not** a resolution source. It remains a compose/installer input; the CLI does not read it. `install.sh` currently reads `.env` first via `env_get` (`install.sh:285-289`), which is a transition-only behavior and must not be copied into the CLI resolver.

**Consistency rules:**

- `DEPLOYER_ENV=production` + `DEPLOYER_IMAGE_SOURCE=local-build` without `DEPLOYER_ALLOW_LOCAL_BUILD=1` is a startup error.
- In `registry` mode, `DEPLOYER_REGISTRY_URL` must resolve (process env or the manifest’s `source.registry`) unless every image is explicitly overridden; if neither exists, `REGISTRY_URL_MISSING`.
- `DEPLOYER_OFFLINE=1` without `DEPLOYER_RELEASE_MANIFEST_URL` is a startup error **unless** `DEPLOYER_IMAGE_SOURCE=local-build` (the local manifest is generated on demand).
- `DEPLOYER_RELEASE_MANIFEST_URL` pointing at a `source.kind=registry` manifest while `DEPLOYER_IMAGE_SOURCE=local-build` is refused (a registry manifest cannot describe local image IDs). A `source.kind=local-build` manifest is expected in that mode.
- `DEPLOYER_IMAGE_TAG` in production is refused unless `DEPLOYER_ALLOW_TAG_DEPLOY=1`; even then the resolver warns and `version` reports `unpinned`.
- `DEPLOYER_REGISTRY_URL` must not be set to the runtime’s `DEPLOYER_REGISTRY` prefix; with `DEPLOYER_IMAGE_SOURCE=local-build` it is ignored for platform images (report 12) and `doctor` reports the divergence.

---

## 9. End-to-end flows

### 9.1 Production first run (`deployer start`)

```text
1. CLI loads build metadata, `DEPLOYER_ENV=production`, `DEPLOYER_IMAGE_SOURCE=registry`.
2. ReleaseResolver fetches the signed channel index (or explicit manifest).
3. It verifies the signature with the pinned key; resolves every PlatformImageKey.
4. It verifies `minCliVersion <= cli.version`; if not, refuses with CLI_TOO_OLD.
5. It pulls every image by digest and verifies `RepoDigests`; any mismatch aborts.
6. It exports the resolved `DEPLOYER_*_IMAGE` values for the compose child and runs `docker compose ... up -d --no-build`.
7. Orchestrator starts; its `version.get` reports the same digests.
8. Setup container serves the claim/gate surface; the hosted setup UI loads the artifact version from the manifest.
9. Wizard applies; orchestrator writes `setup_done`, `deployerVersion`, `currentVersion`, `lastKnownGoodVersion`.
10. CLI prints the dashboard URL and `version` summary.
```

### 9.2 Local-build first run

```text
1. `DEPLOYER_ENV=local`, `DEPLOYER_IMAGE_SOURCE=local-build`.
2. ReleaseResolver checks for `.deployer/releases/<version>-local.json`.
3. If absent, it runs the existing compose build producers (prod Dockerfiles) with `DEPLOYER_BUILD_VERSION/SHA`.
4. It writes the local manifest with image IDs and the same `schema`/`protocol` fields.
5. It exports local tags and runs the prod compose stack; setup is the local compose service.
6. The local setup UI is served by the setup host (`DEPLOYER_SETUP_UI=local`), using the artifact version pinned by the local manifest.
7. Setup/upgrade write the same node stamps as production.
8. `version` reports `mode=local`, `source=local-build`, and each image ID.
```

### 9.3 Join (`deployer join` / remote setup)

```text
1. Joiner resolves its own VersionInfo (CLI, deployment if installed, protocol, schema).
2. Agent redeems the join token; fleet `describe` returns `VersionInfo` (not just a string).
3. VersionCompatibilityService.checkJoin compares major, schema.global, protocol range, node-agent build, cluster state.
4. If incompatible: stop before enrollment, print the exact remediation (`upgrade this node to X`, `cluster is upgrading`).
5. If compatible: enroll; orchestrator writes `deployerVersion`/`currentVersion` from the fleet’s target.
6. Mesh report is upserted into `schema_version`; the leader updates `cluster_migration_state`.
```

### 9.4 Single-node upgrade

```text
1. `deployer upgrade --check` resolves the target and prints the plan.
2. `deployer upgrade` verifies CLI/protocol/major/schema/disk/registry.
3. Verified backup → orchestrator `upgrade.begin` → `upgrade_pending` → `upgrade.start` → `upgrade_in_progress`.
4. CLI replaces orchestrator + setup compose services with target digests, health-gated.
5. New orchestrator runs the existing install/migration path under the advisory lock; the CLI waits, then updates the swarm tier + node agent + web.
6. Every service's `version.get` digest matches the manifest.
7. Orchestrator `upgrade.complete` → `setup_done`, `deployerVersion`/`upgradedAtVersion`/`currentVersion` = target.
8. CLI prints from/to, backup path, and the new `version` summary.
```

### 9.5 Cluster sequential upgrade

```text
1. Coordinator (super-admin via CLI/API) resolves target and confirms every node’s compatibility.
2. Open upgrade window; set cluster state `upgrading`; block new joins (or admit target only).
3. Upgrade manager 1’s orchestrator/setup; wait healthy; verify schema report.
4. Repeat for each manager, never below quorum.
5. Run the existing migration path once (install job / BFF migrator, under its advisory lock); wait for schema consensus.
6. Update swarm tier services once; wait for each service’s health and digest.
7. Upgrade worker orchestrators/setup in waves; then node agents.
8. Verify every node’s VersionInfo; close window; finalize stamps.
```

### 9.6 Restart / reconnect

```text
1. Node boots; orchestrator reads `setupState`.
2. `upgrade_in_progress` → inspect running images vs `upgradeTargetVersion`; finalize or mark failed.
3. `upgrade_failed` → serve the last known-good tier, readiness green, node-status `failed`.
4. `setup_done` → normal boot; `version.get` reports current digests.
5. CLI `status` reads node_config; if the orchestrator is unreachable, it reports `stopped`/`degraded` from persisted facts.
6. Relay reconnect is irrelevant to upgrade progress: the orchestrator owns it; the UI re-reads `upgrade.status`.
```

### 9.7 Rollback

```text
1. `deployer upgrade --rollback` reads `.deployer/releases/previous.json`.
2. It verifies the previous manifest signature and images still exist.
3. It replaces compose-owned services and swarm services with previous digests.
4. It does NOT reverse migrations; if a migration ran and the old code cannot read it, it refuses and points at `scripts/restore.sh`.
5. Node state returns to the previous `currentVersion`; `upgrade_failed` clears only after verification.
```

### 9.8 Local development

```text
1. `bun run dev` keeps the existing dev compose stack (`docker-compose.dev.yml` / `services.dev.yml`), untouched.
2. `deployer start` with `DEPLOYER_ENV=local` uses the **prod** compose stack and local-build images.
3. The setup container remains a compose service; the relay is optional; direct session API is acceptable.
4. The same contracts and setup state machine run; only endpoints and image sources differ.
```

---

## 10. Failure modes

| Failure                             | Detection                                                                       | Behaviour                                                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manifest fetch timeout              | Resolver deadline (existing service-client deadline semantics; no ad-hoc retry) | `RELEASE_MANIFEST_UNAVAILABLE`; no Docker changes; suggest `--manifest`/`--offline`.                                                                                                        |
| Invalid/unknown signature           | Verifier                                                                        | `RELEASE_SIGNATURE_INVALID`; refuse all artifacts.                                                                                                                                          |
| Stale channel index / replay        | `serial` lower than cached or `generatedAt` older than window                   | `RELEASE_CHANNEL_STALE`; require `--manifest` or `--allow-stale-channel` (diagnostic only).                                                                                                 |
| Digest mismatch after pull          | `RepoDigests` comparison                                                        | `IMAGE_DIGEST_MISMATCH`; do not schedule the image.                                                                                                                                         |
| Private image, no auth              | Registry 401/403 + no credential                                                | `REGISTRY_AUTH_MISSING`; name the host and the env/file to set.                                                                                                                             |
| Setup UI hash mismatch              | Artifact verifier                                                               | `SETUP_UI_HASH_MISMATCH`; serve nothing; setup gate stays closed.                                                                                                                           |
| Join version skew                   | `checkJoin`                                                                     | Typed refusal before enrollment; no partial mesh membership.                                                                                                                                |
| Node ahead of cluster schema        | `schema_version` vs `cluster_migration_state`                                   | `SCHEMA_AHEAD_OF_CLUSTER`; node does not join quorum.                                                                                                                                       |
| Upgrade interrupted (CLI loss)      | Boot sees `upgrade_in_progress`                                                 | Reconcile images; finalize if target, else `upgrade_failed` with `UPGRADE_INTERRUPTED`; old tier stays.                                                                                     |
| Orchestrator self-upgrade dies      | New container fails health                                                      | The CLI restores the previous image; if the CLI is gone, compose restarts the new image and the orchestrator’s boot reconciliation marks `upgrade_failed` with the last known-good digests. |
| Browser/relay loss during upgrade   | UI disconnect                                                                   | Upgrade continues locally; UI reconnects and reads `upgrade.status`; no upgrade state lives in the relay.                                                                                   |
| Browser refresh mid-upgrade         | UI reload                                                                       | The UI re-reads `session.snapshot`/`upgrade.status`; the version and step are durable in the orchestrator, not in the page.                                                                 |
| Ingress swap during upgrade         | Old/new task route mismatch                                                     | The ingress is retargeted only after the new tier is healthy; version state is not stored in Traefik, so a swap cannot “roll back” the version stamp.                                       |
| Duplicate apply / retry             | Second `upgrade.apply`                                                          | Idempotency key + `UPGRADE_IN_PROGRESS`; a retry with the same target returns the existing plan/status instead of starting a second rollout.                                                |
| Concurrent upgrade                  | `UPGRADE_IN_PROGRESS`                                                           | Refuse the second; show the first’s status/actor.                                                                                                                                           |
| Downgrade request                   | Target < current                                                                | `DOWNGRADE_REFUSED` unless explicit support + backup; migrations never reversed.                                                                                                            |
| Disk full during pull               | Docker error                                                                    | Abort before replacement; `doctor` reports free space; no partial tier update.                                                                                                              |
| Local build missing Dockerfile/tool | Compose build error                                                             | `LOCAL_BUILD_FAILED`; print the exact compose command and log path.                                                                                                                         |
| Registry DNS/TLS failure            | Pull error                                                                      | `REGISTRY_UNREACHABLE`; no fallback to local build.                                                                                                                                         |
| Clock skew                          | Manifest `createdAt`/signature key validity                                     | Warn/fail with a clock-skew message; never accept a future-dated manifest without a bound.                                                                                                  |

---

## 11. Security

**Threat model.**

| Threat                                                           | Mitigation                                                                                                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Compromised registry serves a different image under the same tag | Deploy by digest from a signed manifest; verify `RepoDigests`; optional cosign attestations.                                                                       |
| Manifest tampering in transit or at rest                         | Ed25519 signature over canonical JSON; public key pinned in the CLI/bootstrap; detached signature accepted.                                                        |
| Replay of an old signed manifest (downgrade attack)              | Channel `serial` monotonicity, `createdAt` freshness window, `previousVersion` rollback chain; `--allow-downgrade` explicit.                                       |
| Malicious local build impersonating production                   | `source.kind=local-build` is refused unless local/opt-in; production never falls back; local release version is a pre-release (`-local.<sha>`), never `stable`.    |
| Setup-UI artifact substitution                                   | Version-scoped immutable URL + SHA-256 in the signed manifest + SRI/hash check before serving.                                                                     |
| Registry credential leakage                                      | Auth file `0600`/Docker config, never logged, never in `node_config`, never through the relay; errors name variables, not values.                                  |
| Relay compromise                                                 | Relay sees session metadata and opaque/validated protocol frames; it does not hold registry credentials or platform secrets; version data it routes is non-secret. |
| Pairing/claim token replay                                       | Single-use claim token and session-scoped CLI/browser credentials (owned by report 13); a version string never authorizes a session.                               |
| Supply-chain attack on the CLI itself                            | Signed release archive + checksum (existing `bootstrap.sh:118-138`), plus a signature over the manifest; publish CLI checksums per platform.                       |
| Malicious `DEPLOYER_*` env in a shared host                      | Typed env schema; production refuses unpinned platform images; `DEPLOYER_ALLOW_*` overrides are refused in production unless explicitly air-gapped.                |

**Key management.**

- Release signing key is offline/HSM-backed; CI receives a short-lived signing credential or signs a digest produced by CI. The public key ring ships in the CLI and bootstrap; `keyId` selects the key.
- Rotation: publish a new key id in the channel index; old manifests remain verifiable by their key id. A revoked key is refused even for old manifests.
- Local manifests are unsigned by default; `DEPLOYER_ALLOW_UNSIGNED_MANIFEST` is local-only.

**Secret handling in this scope:** no secret enters a release manifest, channel index, `VersionInfo`, a log line or a relay frame. Registry credentials are local env/file inputs; pairing and claim secrets remain report 13’s surface. Digests and signatures are public verification data, not credentials.

**What the relay can see:** session id, UI artifact version, protocol version, deployment version, command/event shapes, and progress summaries. It cannot see registry credentials, database passwords, private keys or `node_config`. Version metadata is not a secret, but it should not be used as an authorization signal.

---

## 12. Migration/rollout

Report 14 owns the overall migration from the current setup app; this table is the versioning/registry slice and its deletion gates.

| Phase | Change                                                                                                                                                                              | Feature flag / proof                                                                                     |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 0     | Add `@deployer/release` schemas + `VersionInfo` types; no behaviour change.                                                                                                         | Unit tests for canonicalisation, signature verification, semver compare.                                 |
| 1     | Build-stamp every image/CLI with `DEPLOYER_BUILD_VERSION/SHA`; add image labels; add `version.get` to orchestrator and `platform.version` to BFF.                                   | `deployer version --json` matches the build stamps; once phase 2 lands it also matches the manifest.     |
| 2     | Fix the release workflow (tier paths, orchestrator/setup images, full manifest, signature) and publish to a registry.                                                               | A clean host pulls only; `install.sh` no longer builds when all tags are set.                            |
| 3     | Make `install.sh`/`upgrade.sh` consume the manifest and digests; add setup/orchestrator to `IMAGE_VARS`; retag setup to the compose build tag (or add `image:` as a later cleanup). | Install/upgrade by digest; no tag ambiguity.                                                             |
| 4     | Implement `deployer version`/`upgrade` as Effect services over the same contracts; move upgrade states into the orchestrator.                                                       | Injected failure rolls back; `node_config` stamps correct; `scripts/upgrade.sh` delegates or is removed. |
| 5     | Split the setup UI into a static artifact + server surface; publish immutable UI versions; relay serves them; local setup container serves the same artifact.                       | Artifact hash mismatch refuses; session URL pins the exact version.                                      |
| 6     | Wire `schema_version`/`cluster_migration_state`, `checkJoin`, sequential cluster upgrade.                                                                                           | Three-node mixed-version test; N-1 join refused; upgrade window works; consensus recorded.               |

**What is deleted, and what proves the replacement:**

- Delete `apps/cli/src/main.ts`’s hard-coded version when the build metadata module and `version --json` test pass.
- Delete `deployer-version.ts`’s package.json reader when every image/CLI is build-stamped and `DEPLOYER_VERSION` comes from the build adapter.
- Delete the phase-1 `scripts/upgrade.sh` rollout when `deployer upgrade` passes the same backup/rollback tests and the CLI test suite exercises a failing service.
- Delete the stale `.github/workflows-disabled/deploy.yml.disabled` paths and its minimal manifest when the new workflow publishes a signed manifest with all 12 images.
- Delete the BFF/setup writes of `deployerVersion` when the orchestrator’s `SetupCompletionService`/`UpgradeCoordinator` prove to be the only writer in a restart + upgrade test.

**Acceptance gates:**

1. `deployer version --json` on a fresh node returns deployment/CLI/UI/protocol/orchestrator/tier/schema/mode/source, and every image digest matches the manifest.
2. `DEPLOYER_ENV=production` with no manifest fails before `docker` is called; with `DEPLOYER_ALLOW_LOCAL_BUILD=1` it builds the prod images and reports `source=local-build`.
3. `deployer upgrade` from N-1 to N with an injected failing service restores the previous images and leaves `upgrade_failed` with the failing service and snapshot path.
4. A node whose `schema.global` is ahead of the cluster is refused join with `SCHEMA_AHEAD_OF_CLUSTER`; a node behind `minAppVersion` is refused with `SCHEMA_BEHIND_REQUIRED`.
5. A setup-UI artifact with a bad hash is never served; the setup gate stays closed.
6. A release manifest with a bad signature or a missing digest is refused; no container is created.
7. `deployer status/start/stop/upgrade/doctor` all print the active mode and artifact source, in both `registry` and `local-build`.
8. A real install with all eleven image variables set (including setup and orchestrator) pulls all eleven and does not silently build; `--check` validates the same compose file without changing the host.
9. A cluster upgrade never drops manager quorum; `schema_version`/`cluster_migration_state` reflect the result.
10. The CLI has no hard-coded version string and no direct `process.env` reads in command handlers; `bun check` passes in the touched workspaces.

---

## 13. Open questions

| Question                                                                                          | Recommendation                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which registry hosts platform releases: GHCR, a self-hosted registry, or a CDN-backed OCI mirror? | Start with GHCR behind `DEPLOYER_REGISTRY_URL`; the manifest makes the host replaceable. Air-gapped users point it at their mirror.                                               |
| Who owns the release signing key, and is CI allowed to sign?                                      | Offline root key + short-lived CI signing key; publish the key ring in the CLI. Do not let CI hold the root key.                                                                  |
| Is the supported skew N-1 minor, or only exact version?                                           | N-1 minor for the tier during a rolling window; exact `schema.global` for joins outside an open window. Document it in the upgrade matrix.                                        |
| Should the product version move from `apps/api/tier/bff/package.json` to a root `release.json`?   | Yes, eventually. For phase 1, fix the path and stamp all images; the release workflow validates the tag against the single source.                                                |
| Should production ever allow `local-build`?                                                       | Only with `DEPLOYER_ALLOW_LOCAL_BUILD=1` for air-gapped installs; never as a silent fallback and never reported as `stable`.                                                      |
| Should `DEPLOYER_REGISTRY` be renamed/split now?                                                  | No rename; add `DEPLOYER_REGISTRY_URL` and document that `DEPLOYER_REGISTRY` is user-image push only. A later cleanup can alias/deprecate with an explicit migration.             |
| Is the setup UI a static export or the Next standalone server?                                    | Static artifact for the configurator view; keep the setup server for claim/gate/proxy/health. This satisfies the immutable-artifact requirement without losing the security work. |
| How long are UI artifacts retained?                                                               | Metadata forever; artifacts while referenced by a supported release + 24 months stable / 12 months nightly. Rebuild fallback, with a hash check.                                  |
| Should upgrades be automatic?                                                                     | No. `version --check` reports; `upgrade` is operator-confirmed. An opt-in auto-update can be added later behind a channel/pin policy.                                             |
| What is the maximum manifest size / how many signatures?                                          | One manifest, one detached signature, one optional attestation. Do not embed SBOMs in the manifest; reference them by digest.                                                     |
| Does `DEPLOYER_IMAGE_TAG` have any production role?                                               | No. It is a local/CI convenience. Production uses the manifest digest; a tag-only production reference is refused unless explicitly overridden for debugging.                     |

---

## 14. References

### Documents

- `docs/architecture/cli-online/00-shared-brief.md` — deployment modes, stack reuse, hard constraints.
- `docs/architecture/02-cli-onboarding.md` — first-run flow, `deployer upgrade`/`version` surface.
- `docs/architecture/03-configurator-protocol.md` §3.3 (versioning model), §3.4 (session creation), §3.11 (static UI/GC).
- `docs/architecture/15-configurator.md` §15.6 (versions, immutable artifacts, retention).
- `docs/architecture/07-swarm-runtime.md` §7.9 (image distribution and registry credentials).
- `docs/architecture/14-orchestrator.md`, `08-boot-sequences.md`, `01-lifecycle-and-ownership.md`.
- `docs/runbooks/install.md`, `docs/runbooks/backup-restore.md`.
- `docs/audit-2026-10-25/roadmap/setup-ops.md` — OPS-004, OPS-018, OPS-019, OPS-020, OPS-023.

### Code inspected

- `apps/api/shared/src/core/utils/deployer-version.ts` + spec
- `packages/nest/schema/src/local/node-config.ts`
- `apps/api/shared/src/core/modules/setup/services/local-initialization.service.ts`
- `apps/api/shared/src/core/modules/setup/services/remote-initialization.service.ts`
- `apps/api/shared/src/core/modules/setup/services/initialization.service.ts`
- `apps/api/tier/fleet/src/modules/enrollment/enrollment.service.ts`
- `apps/api/shared/src/core/modules/mesh/version/mesh-version.service.ts`
- `apps/api/shared/src/core/modules/mesh/services/node-record.client.ts`
- `apps/api/shared/src/core/modules/mesh/controllers/mesh.controller.ts`
- `packages/configurator-protocol/src/version.ts`
- `apps/api/tier/orchestrator/src/modules/setup-wizard/setup-gate.service.ts`
- `apps/api/tier/orchestrator/src/modules/orchestrator/setup-completion.service.ts`
- `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.module.ts`
- `packages/orchestrator/src/phase.ts`
- `apps/api/tier/orchestrator/src/modules/provisioning/services-tier-provisioner.service.ts`
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts`
- `apps/api/tier/runtime/src/modules/deployment/builders/deployment-artifact-builder.service.ts`
- `apps/api/tier/runtime/src/modules/deployment/builders/registry-config.ts`
- `apps/api/tier/runtime/src/modules/runners/registry-credentials.service.ts`
- `packages/docker/src/engine/images/registry-auth.ts`
- `packages/docker/src/engine/swarm/swarm-services.ts`
- `packages/config/env/src/index.ts`, `packages/config/env/src/pinned-image.ts`
- `apps/api/shared/src/config/env/env.module.ts`
- `packages/nest/schema/src/global/platform/schema-version.ts`
- `packages/nest/schema/src/global/fleet/cluster-migration-state.ts`
- `packages/nest/schema/src/migrations.ts`
- `packages/node-state/src/nodes/node-config.repository.ts`
- `packages/contracts/node-agent/node/state.ts`
- `apps/api/tier/node-agent/src/modules/node/services/node-status.service.ts`
- `packages/node/agent-container/src/agent-container.ts`
- `apps/cli/src/main.ts`, `apps/cli/src/commands.ts`, `apps/cli/src/api.ts`
- `apps/setup/package.json`, `apps/setup/next.config.ts`
- `scripts/install.sh`, `scripts/upgrade.sh`, `scripts/bootstrap.sh`
- `infra/docker/compose/docker-compose.prod.yml`
- `infra/docker/compose/common/setup/docker-compose.config.prod.yml`
- `infra/docker/compose/common/setup/docker-compose.config.dev.yml`
- `infra/docker/compose/common/node-agent/docker-compose.config.yml`
- `.github/workflows-disabled/deploy.yml.disabled`
- `apps/api/shared/src/server/node-status.ts`
