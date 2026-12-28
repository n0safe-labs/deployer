# @deployer/release

Signed release manifests, Ed25519 verification and the dual-source platform image resolver.
Framework-free: the CLI provides the environment, filesystem/HTTP access and pinned key at
composition time. Nothing here reads `process.env` or a Docker credential.

```ts
import { ReleaseResolver } from '@deployer/release'

const Live = ReleaseResolver.layer({
    environment: 'production',
    publicKey: process.env.DEPLOYER_RELEASE_PUBLIC_KEY,
})

const program = Effect.gen(function* () {
    const releases = yield* ReleaseResolver
    const resolution = yield* releases.resolve({
        imageSource: 'registry',
        manifestUrl: 'https://releases.example/stable.json',
        cliVersion: CLI_VERSION,
    })
    return resolution.compose // { action: 'pull', env, args, services, ... }
})
```

## Invariants

- **Two sources, no fallback.** `registry` reads a signed manifest (or channel index) and
  returns `repository@sha256:…` refs plus a Compose `pull`. `local-build` returns `:local`
  refs, the production Dockerfiles and a Compose `build`. The source is selected before
  resolution; the resolver never tries the registry and then builds.
- **Production fails closed.** A registry release needs a verifying Ed25519 signature and a
  digest per image. A missing key, missing signature, tag-only reference, or mismatched
  source fails before any container is replaced. `allowLocalBuild` is the explicit
  air-gapped opt-in (`DEPLOYER_ALLOW_LOCAL_BUILD=1`); `allowTagDeploy` is the explicit
  tag-only override opt-in (`DEPLOYER_ALLOW_TAG_DEPLOY=1`).
- **Canonical bytes.** Signatures cover RFC 8785-style canonical JSON with the `signature`
  field removed, not the pretty-printed file. Detached `.sig` files are read next to a
  manifest that has no embedded signature.
- **Closed image map.** All eighteen platform keys are required: orchestrator, setup, bff,
  health, identity, project, fleet, runtime, jobs, agent, workerExecution, workerDelivery,
  workerMaintenance, workerReconciliation, web, doc, nodeAgent and scannerRunner. The four
  `worker*` keys are standalone purpose worker images (never base tier images in worker
  role).
- **No Compose edits.** `toComposeRelease` projects the map onto the existing
  `DEPLOYER_*_IMAGE`, `MANAGED_WEB_APP_IMAGE` and `NODE_AGENT_IMAGE` variables.
  Setup has no `image:` in Compose, so its registry ref is pulled and retagged;
  the scanner runner is outside Compose.

## Modules

| Module         | Responsibility                                                                   |
| -------------- | -------------------------------------------------------------------------------- |
| `manifest.ts`  | Zod schemas for `ReleaseManifest`, `ImageRef`, `ChannelIndex`, `VersionInfo`.    |
| `signature.ts` | Canonical JSON, SHA-256, Ed25519 sign/verify with `node:crypto`.                 |
| `resolver.ts`  | `ReleaseResolver` (`Context.Service` + `static live`), file/URL/channel loading. |
| `compose.ts`   | Manifest key → environment variable, Compose action and production Dockerfiles.  |

## Publishing a manifest

`scripts/release-manifest.ts` is the release-side producer. It builds every
`PLATFORM_IMAGE_KEYS` image (including orchestrator and setup) or consumes CI
digests, computes the setup-UI artifact hash, signs the manifest, and writes:

- `release-manifest.json` + `release-manifest.json.sig`
- `release-manifest.sha256`
- `release-artifacts.json` — the platform map plus the separate `relay` image
- `setup-ui-artifact.json`

The relay (`apps/relay`, `infra/docker/builder/relay/Dockerfile.relay`) is
hosted infrastructure and deliberately outside the signed platform image map: it
has no service in `docker-compose.prod.yml` and is never scheduled onto a node.

## Shell install/upgrade path

`scripts/resolve-release.ts` is the transition adapter for hosts that still run
`scripts/install.sh`/`scripts/upgrade.sh`. It uses `ReleaseResolver`, then prints
shell-safe `KEY='VALUE'` lines for every `PLATFORM_IMAGE_ENV` entry plus
`DEPLOYER_RELEASE_VERSION`, `DEPLOYER_IMAGE_SOURCE` and
`DEPLOYER_RESOLVED_RELEASE=1`. `--check` prints a human summary and `--json`
prints the image map for automation. The shell scripts only invoke it when
`DEPLOYER_RELEASE_MANIFEST_URL` is configured; otherwise their `.env` behavior is
unchanged.

## Publishing

`scripts/publish-release.ts` validates the five artifacts above (manifest hash,
signature, setup-UI hashes) and uploads them with `aws s3 cp`/`aws s3 sync` when
`DEPLOYER_RELEASE_BUCKET` is set. `DEPLOYER_RELEASE_CDN_URL` supplies the public
base URL, `DEPLOYER_RELEASE_PREFIX` defaults to `releases/<version>`, and
`--setup-ui-dir` syncs the hashed setup-UI files under `setup-ui/<uiVersion>/`.
The disabled deploy workflow runs this step with the
`DEPLOYER_RELEASE_AWS_*` secrets and `DEPLOYER_RELEASE_*` repository variables.

The architecture note in `docs/architecture/cli-online/11-versioning-artifacts-registry.md`
eventually moves the wire schemas into `@deployer/contracts-entities`; this package defines
them locally until that package exposes the release entity.
