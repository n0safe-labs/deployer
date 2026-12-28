#!/usr/bin/env -S bun
/**
 * Build the platform images (or consume CI digests) and write the signed,
 * digest-pinned release manifest with `@deployer/release`.
 *
 * This is the release-side counterpart to `ReleaseResolver`: the resolver reads
 * a manifest, this script produces one. The closed platform image map is owned
 * by `packages/release/src/manifest.ts`; do not duplicate it here.
 *
 * ── WHAT IT BUILDS ──────────────────────────────────────────────────────────
 * Every key in `PLATFORM_IMAGE_KEYS`, including the orchestrator and setup
 * images that the installer and upgrade script now pull. The relay is built as
 * a SEPARATE artifact (`apps/relay`), because it is hosted infrastructure and
 * deliberately has no service in `docker-compose.prod.yml`; it is recorded in
 * `release-artifacts.json`, not in the signed platform image map.
 *
 * ── TWO MODES ───────────────────────────────────────────────────────────────
 *   --build                 build and push every image, read the digest that
 *                           BuildKit returns in its metadata file.
 *   --digests <file|dir>    consume digests recorded by another job (the CI
 *                           workflow downloads one `digest-*.json` per image).
 *
 * ── USAGE ───────────────────────────────────────────────────────────────────
 *   bun --bun scripts/release-manifest.ts --build \
 *     --version 1.4.2 --registry ghcr.io/acme/deployer \
 *     --setup-ui-url https://ui.example/configurator/1-0/ \
 *     --private-key-file release-key.pem --key-id release
 *
 *   bun --bun scripts/release-manifest.ts --digests dist/digests \
 *     --version 1.4.2 --registry ghcr.io/acme/deployer ...
 *
 * The signing key comes from `--private-key-file`,
 * `DEPLOYER_RELEASE_PRIVATE_KEY_FILE`, or `DEPLOYER_RELEASE_PRIVATE_KEY`
 * (PEM/base64 PKCS#8). Production releases must be signed: an unsigned manifest
 * is structurally valid only for local/air-gapped rehearsal (`--allow-unsigned`).
 */

import { spawnSync } from 'node:child_process'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
    PLATFORM_IMAGE_KEYS,
    RELEASE_CHANNELS,
    canonicalJson,
    hashManifest,
    isPlatformImageKey,
    manifestProblems,
    releaseManifestSchema,
    semverSchema,
    sha256Hex,
    signManifestSignature,
    verifyManifestSignature,
    type ImagePlatform,
    type ImageRef,
    type PlatformImageKey,
    type PlatformImages,
    type ReleaseChannel,
    type ReleaseManifest,
} from '../packages/release/src/index'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BASE64_DIGEST = /^sha256:[0-9a-f]{64}$/
const BARE_DIGEST = /^[0-9a-f]{64}$/
const GIT_SHA = /^[0-9a-f]{40}$/

/** The repository suffix each platform key is published under. */
const PLATFORM_REPOSITORIES: Readonly<Record<PlatformImageKey, string>> = {
    orchestrator: 'svc-orchestrator',
    setup: 'setup',
    bff: 'svc-bff',
    health: 'svc-health',
    identity: 'svc-identity',
    project: 'svc-project',
    fleet: 'svc-fleet',
    runtime: 'svc-runtime',
    jobs: 'svc-jobs',
    agent: 'svc-agent',
    workerExecution: 'worker-execution',
    workerDelivery: 'worker-delivery',
    workerMaintenance: 'worker-maintenance',
    workerReconciliation: 'worker-reconciliation',
    web: 'web',
    doc: 'doc',
    nodeAgent: 'svc-node-agent',
    scannerRunner: 'scanner-runner',
}

type BuildDefinition = {
    readonly dockerfile: string
    /** Optional Dockerfile target; the API tier picks scratch/git/tools per service. */
    readonly target?: string
    /** Defaults to the product root. Scanner-runner builds from its own folder. */
    readonly context?: string
    readonly buildArgs?: Readonly<Record<string, string>>
}

const PLATFORM_BUILDS: Readonly<Record<PlatformImageKey, BuildDefinition>> = {
    orchestrator: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-orchestrator',
            APP_DIR: 'apps/api/tier/orchestrator',
            APP_PORT: '3100',
        },
    },
    setup: {
        dockerfile: 'infra/docker/builder/setup/Dockerfile.setup.prod',
    },
    bff: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/bff',
            APP_DIR: 'apps/api/tier/bff',
            APP_PORT: '3005',
        },
    },
    health: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-health',
            APP_DIR: 'apps/api/tier/health',
            APP_PORT: '3101',
        },
    },
    identity: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-identity',
            APP_DIR: 'apps/api/tier/identity',
            APP_PORT: '3102',
        },
    },
    project: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-git',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-project',
            APP_DIR: 'apps/api/tier/project',
            APP_PORT: '3103',
        },
    },
    fleet: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-git',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-fleet',
            APP_DIR: 'apps/api/tier/fleet',
            APP_PORT: '3104',
        },
    },
    runtime: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-runtime',
            APP_DIR: 'apps/api/tier/runtime',
            APP_PORT: '3105',
        },
    },
    jobs: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-jobs',
            APP_DIR: 'apps/api/tier/jobs',
            APP_PORT: '3107',
        },
    },
    agent: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/svc-agent',
            APP_DIR: 'apps/api/tier/agent',
            APP_PORT: '3114',
        },
    },
    workerExecution: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/worker-execution',
            APP_DIR: 'apps/workers/execution',
            APP_PORT: '3108',
        },
    },
    workerDelivery: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/worker-delivery',
            APP_DIR: 'apps/workers/delivery',
            APP_PORT: '3109',
        },
    },
    workerMaintenance: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/worker-maintenance',
            APP_DIR: 'apps/workers/maintenance',
            APP_PORT: '3110',
        },
    },
    workerReconciliation: {
        dockerfile: 'infra/docker/builder/api/Dockerfile.api.prod',
        target: 'runner-scratch',
        buildArgs: {
            PRUNE_SCOPE: '@deployer/worker-reconciliation',
            APP_DIR: 'apps/workers/reconciliation',
            APP_PORT: '3111',
        },
    },
    web: {
        dockerfile: 'infra/docker/builder/dashboard/Dockerfile.dashboard.prod',
    },
    doc: {
        dockerfile: 'infra/docker/builder/doc/Dockerfile.doc.build-time.prod',
    },
    nodeAgent: {
        dockerfile: 'infra/docker/builder/node-agent/Dockerfile.svc-node-agent',
    },
    scannerRunner: {
        dockerfile: 'infra/docker/scanner-runner/Dockerfile',
        context: 'infra/docker/scanner-runner',
    },
}

/**
 * The relay is a release artifact, but not a platform image: it runs on hosted
 * infrastructure, has no service in the prod Compose file, and must never be
 * scheduled onto a node.
 */
const RELAY = {
    key: 'relay',
    repository: 'relay',
    dockerfile: 'infra/docker/builder/relay/Dockerfile.relay',
} as const

type CliOverrides = {
    version?: string
    channel?: ReleaseChannel
    registry?: string
    tag?: string
    gitSha?: string
    createdAt?: string
    minCliVersion?: string
    protocolMin?: number
    protocolMax?: number
    schemaLocal?: number
    schemaGlobal?: string
    schemaMinAppVersion?: string
    previousVersion?: string | null
    setupUiDir?: string
    setupUiUrl?: string
    setupUiVersion?: string
    setupUiProtocol?: number
    outDir?: string
    platforms?: string
    digestsPath?: string
    /** `--image-version <imageKey>=<semver>`; a later occurrence for a key wins. */
    imageVersions?: Record<string, string>
    privateKeyFile?: string
    keyId?: string
    build: boolean
    dryRun: boolean
    allowUnsigned: boolean
    skipRelay: boolean
}

type ResolvedOptions = {
    readonly version: string
    readonly channel: ReleaseChannel
    readonly registry: string
    readonly tag: string
    readonly gitSha: string
    readonly createdAt: string
    readonly minCliVersion: string
    readonly protocolMin: number
    readonly protocolMax: number
    readonly schemaLocal: number
    readonly schemaGlobal: string
    readonly schemaMinAppVersion: string
    readonly previousVersion: string | null
    readonly setupUiDir: string
    /** Explicit URL, or undefined to derive one from the artifact version. */
    readonly setupUiUrl: string | undefined
    readonly setupUiVersion: string | undefined
    readonly setupUiProtocol: number | undefined
    readonly outDir: string
    readonly platforms: readonly ImagePlatform[]
    readonly digestsPath: string | undefined
    /** Per-image version overrides; every other image runs the release version. */
    readonly imageVersions: Readonly<Partial<Record<PlatformImageKey, string>>>
    readonly privateKeyFile: string | undefined
    readonly keyId: string
    readonly build: boolean
    readonly dryRun: boolean
    readonly allowUnsigned: boolean
    readonly skipRelay: boolean
}

type SetupUiFile = {
    readonly path: string
    readonly size: number
    readonly sha256: string
}

type SetupUiManifest = {
    readonly uiVersion: string
    readonly protocolVersion: number
    readonly commit: string
    readonly entry: string
    readonly files: readonly SetupUiFile[]
}

type SetupUiArtifact = {
    readonly manifest: SetupUiManifest
    readonly sha256: string
    readonly sizeBytes: number
    readonly url: string
    readonly version: string
    readonly protocol: number
    readonly entry: string
}

type ExtraImage = {
    readonly key: 'relay'
    readonly repository: string
    readonly tag: string
    readonly digest: string
    readonly ref: string
    readonly source: 'registry'
    readonly platforms: readonly ImagePlatform[]
    readonly compose: false
    readonly dockerfile: string
}

class UsageError extends Error {}

function fail(message: string): never {
    throw new UsageError(message)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const stringField = (
    record: Record<string, unknown>,
    key: string
): string | undefined => {
    const value = record[key]
    return typeof value === 'string' ? value : undefined
}

const readJson = (path: string): unknown =>
    JSON.parse(readFileSync(path, 'utf8')) as unknown

const packageVersion = (relativePath: string): string | undefined => {
    const parsed = readJson(join(ROOT, relativePath))
    return isRecord(parsed) ? stringField(parsed, 'version') : undefined
}

const run = (
    command: string,
    args: readonly string[],
    capture = false
): string => {
    const result = spawnSync(command, args, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    })
    if (result.error !== undefined) {
        throw new Error(`${command}: ${result.error.message}`)
    }
    if (result.status !== 0) {
        throw new Error(
            `${command} ${args.join(' ')} failed with exit ${String(result.status)}`
        )
    }
    return result.stdout ?? ''
}

const gitSha = (): string => {
    const output = run('git', ['rev-parse', 'HEAD'], true).trim()
    if (!GIT_SHA.test(output)) {
        fail(`git rev-parse HEAD returned '${output}', expected a 40-char sha`)
    }
    return output
}

const latestLocalMigration = (): number => {
    const directory = join(ROOT, 'packages/schema/migrations/local')
    const numbers = readdirSync(directory)
        .map((name) => /^(\d+)_.*\.sql$/.exec(name)?.[1])
        .filter((value): value is string => value !== undefined)
        .map(Number)
        .filter((value) => Number.isSafeInteger(value))
    return numbers.length === 0 ? 0 : Math.max(...numbers)
}

const latestGlobalMigration = (): string => {
    const directory = join(ROOT, 'packages/schema/migrations/global')
    const directories = readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    return directories.at(-1) ?? 'local'
}

const protocolVersion = (): number => {
    const source = readFileSync(
        join(ROOT, 'packages/configurator-protocol/src/version.ts'),
        'utf8'
    )
    const match = /PROTOCOL_VERSION\s*=\s*(\d+)/.exec(source)
    return match?.[1] === undefined ? 1 : Number(match[1])
}

const parsePlatforms = (input: string): readonly ImagePlatform[] => {
    const platforms = input
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    if (platforms.length === 0)
        fail('--platforms must name at least one platform')
    return platforms.map((platform) => {
        if (platform !== 'linux/amd64' && platform !== 'linux/arm64') {
            fail(
                `Unsupported platform '${platform}'; expected linux/amd64 or linux/arm64`
            )
        }
        return platform
    })
}

const asAbsolute = (value: string): string =>
    isAbsolute(value) ? value : resolve(ROOT, value)

const parseNumber = (name: string, value: string): number => {
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed)) {
        fail(`--${name} must be an integer, got '${value}'`)
    }
    return parsed
}

const parseArgs = (
    argv: readonly string[]
):
    | { readonly help: true }
    | { readonly help: false; readonly options: CliOverrides } => {
    const options: CliOverrides = {
        build: false,
        dryRun: false,
        allowUnsigned: false,
        skipRelay: false,
    }

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]
        if (argument === undefined) break
        if (argument === '--help' || argument === '-h') return { help: true }
        if (!argument.startsWith('--')) {
            fail(`Unknown argument '${argument}' (try --help)`)
        }

        const equals = argument.indexOf('=')
        const name =
            equals === -1 ? argument.slice(2) : argument.slice(2, equals)
        const inline = equals === -1 ? undefined : argument.slice(equals + 1)
        const take = (): string => {
            if (inline !== undefined) return inline
            const next = argv[index + 1]
            if (next === undefined) fail(`--${name} needs a value`)
            index += 1
            return next
        }

        switch (name) {
            case 'version':
                options.version = take()
                break
            case 'channel': {
                const channel = take()
                if (
                    !(RELEASE_CHANNELS as readonly string[]).includes(channel)
                ) {
                    fail(
                        `--channel must be one of ${RELEASE_CHANNELS.join(', ')}`
                    )
                }
                options.channel = channel as ReleaseChannel
                break
            }
            case 'registry':
                options.registry = take()
                break
            case 'tag':
                options.tag = take()
                break
            case 'git-sha':
                options.gitSha = take()
                break
            case 'created-at':
                options.createdAt = take()
                break
            case 'min-cli-version':
                options.minCliVersion = take()
                break
            case 'protocol-min':
                options.protocolMin = parseNumber(name, take())
                break
            case 'protocol-max':
                options.protocolMax = parseNumber(name, take())
                break
            case 'schema-local':
                options.schemaLocal = parseNumber(name, take())
                break
            case 'schema-global':
                options.schemaGlobal = take()
                break
            case 'schema-min-app-version':
                options.schemaMinAppVersion = take()
                break
            case 'previous-version': {
                const value = take()
                options.previousVersion = value === 'none' ? null : value
                break
            }
            case 'setup-ui-dir':
                options.setupUiDir = take()
                break
            case 'setup-ui-url':
                options.setupUiUrl = take()
                break
            case 'setup-ui-version':
                options.setupUiVersion = take()
                break
            case 'setup-ui-protocol':
                options.setupUiProtocol = parseNumber(name, take())
                break
            case 'out':
            case 'out-dir':
                options.outDir = take()
                break
            case 'platforms':
                options.platforms = take()
                break
            case 'digests':
                options.digestsPath = take()
                break
            case 'image-version': {
                const value = take()
                const separator = value.indexOf('=')
                if (separator === -1) {
                    fail(
                        `--image-version must be <imageKey>=<semver>, got '${value}'`
                    )
                }
                options.imageVersions = {
                    ...options.imageVersions,
                    [value.slice(0, separator)]: value.slice(separator + 1),
                }
                break
            }
            case 'private-key-file':
                options.privateKeyFile = take()
                break
            case 'key-id':
                options.keyId = take()
                break
            case 'build':
                options.build = true
                break
            case 'dry-run':
                options.dryRun = true
                break
            case 'allow-unsigned':
                options.allowUnsigned = true
                break
            case 'skip-relay':
                options.skipRelay = true
                break
            default:
                fail(`Unknown option '--${name}' (try --help)`)
        }
    }

    return { help: false, options }
}

const resolveOptions = (overrides: CliOverrides): ResolvedOptions => {
    const env = process.env
    const version =
        overrides.version ??
        env.DEPLOYER_RELEASE_VERSION ??
        packageVersion('apps/api/tier/bff/package.json') ??
        '0.1.0'
    const channel =
        overrides.channel ??
        ((env.DEPLOYER_RELEASE_CHANNEL ?? 'stable') as ReleaseChannel)
    if (!(RELEASE_CHANNELS as readonly string[]).includes(channel)) {
        fail(
            `channel '${channel}' must be one of ${RELEASE_CHANNELS.join(', ')}`
        )
    }
    const registry = (overrides.registry ?? env.DEPLOYER_RELEASE_REGISTRY ?? '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '')
    const tag = overrides.tag ?? env.DEPLOYER_RELEASE_TAG ?? version
    const git = overrides.gitSha ?? env.DEPLOYER_BUILD_SHA ?? gitSha()
    const protocol = protocolVersion()

    if (!semverSchema.safeParse(version).success) {
        fail(`release version '${version}' is not semver`)
    }
    if (registry.length === 0) {
        fail('Set --registry (or DEPLOYER_RELEASE_REGISTRY)')
    }
    if (tag.trim().length === 0) {
        fail('Image tag must not be empty')
    }
    if (!GIT_SHA.test(git)) {
        fail(`git sha '${git}' must be 40 lowercase hex characters`)
    }

    const minCliVersion =
        overrides.minCliVersion ?? env.DEPLOYER_MIN_CLI_VERSION ?? version
    if (!semverSchema.safeParse(minCliVersion).success) {
        fail(`min CLI version '${minCliVersion}' is not semver`)
    }
    const schemaMinAppVersion =
        overrides.schemaMinAppVersion ?? env.DEPLOYER_MIN_APP_VERSION ?? version
    if (!semverSchema.safeParse(schemaMinAppVersion).success) {
        fail(`schema.minAppVersion '${schemaMinAppVersion}' is not semver`)
    }
    const previousVersion =
        overrides.previousVersion === undefined
            ? null
            : overrides.previousVersion
    if (
        previousVersion !== null &&
        !semverSchema.safeParse(previousVersion).success
    ) {
        fail(`previous version '${previousVersion}' is not semver`)
    }

    const imageVersions: Partial<Record<PlatformImageKey, string>> = {}
    for (const [key, value] of Object.entries(overrides.imageVersions ?? {})) {
        if (!isPlatformImageKey(key)) {
            fail(
                `--image-version key '${key}' is not a platform image; expected one of ${PLATFORM_IMAGE_KEYS.join(', ')}`
            )
        }
        if (!semverSchema.safeParse(value).success) {
            fail(`--image-version for '${key}' is not semver: '${value}'`)
        }
        imageVersions[key] = value
    }

    const protocolMin = overrides.protocolMin ?? protocol
    const protocolMax = overrides.protocolMax ?? protocolMin
    if (protocolMin <= 0 || protocolMax < protocolMin) {
        fail('protocol range must be positive and max >= min')
    }
    const schemaLocal = overrides.schemaLocal ?? latestLocalMigration()
    if (schemaLocal < 0) fail('schema.local must be non-negative')

    const setupUiDir = asAbsolute(
        overrides.setupUiDir ??
            env.DEPLOYER_SETUP_UI_DIR ??
            'apps/setup/ui/dist'
    )
    const outDir = asAbsolute(
        overrides.outDir ?? env.DEPLOYER_RELEASE_OUT ?? 'release'
    )
    const setupUiVersion = overrides.setupUiVersion ?? env.SETUP_UI_VERSION
    const setupUiProtocol =
        overrides.setupUiProtocol ??
        (env.SETUP_PROTOCOL_VERSION === undefined
            ? undefined
            : Number(env.SETUP_PROTOCOL_VERSION))
    if (
        setupUiProtocol !== undefined &&
        (!Number.isSafeInteger(setupUiProtocol) || setupUiProtocol <= 0)
    ) {
        fail('setup UI protocol must be a positive integer')
    }

    return {
        version,
        channel,
        registry,
        tag,
        gitSha: git,
        createdAt: overrides.createdAt ?? new Date().toISOString(),
        minCliVersion,
        protocolMin,
        protocolMax,
        schemaLocal,
        schemaGlobal:
            overrides.schemaGlobal ??
            env.DEPLOYER_SCHEMA_GLOBAL ??
            latestGlobalMigration(),
        schemaMinAppVersion,
        previousVersion,
        setupUiDir,
        setupUiUrl: overrides.setupUiUrl ?? env.DEPLOYER_SETUP_UI_URL,
        setupUiVersion,
        setupUiProtocol,
        outDir,
        platforms: parsePlatforms(
            overrides.platforms ??
                env.DEPLOYER_RELEASE_PLATFORMS ??
                'linux/amd64,linux/arm64'
        ),
        digestsPath:
            overrides.digestsPath === undefined
                ? undefined
                : asAbsolute(overrides.digestsPath),
        imageVersions,
        privateKeyFile:
            overrides.privateKeyFile ?? env.DEPLOYER_RELEASE_PRIVATE_KEY_FILE,
        keyId: overrides.keyId ?? env.DEPLOYER_RELEASE_KEY_ID ?? 'release',
        build: overrides.build,
        dryRun: overrides.dryRun,
        allowUnsigned: overrides.allowUnsigned,
        skipRelay: overrides.skipRelay,
    }
}

const usage = (): void => {
    console.log(`Build platform images and write a signed release manifest.

Usage:
  bun --bun scripts/release-manifest.ts (--build | --digests <file|dir>) [options]

Options:
  --version <semver>            release version (default: BFF package version)
  --channel <channel>           stable | next | nightly | dev (default: stable)
  --registry <host/path>        image repository prefix (required unless in env)
  --tag <tag>                   image tag to build (default: version)
  --image-version <key>=<semver>  per-image version; repeatable, last wins (default: release version)
  --git-sha <sha>               source commit (default: git rev-parse HEAD)
  --platforms <list>            linux/amd64,linux/arm64 (default: both)
  --digests <file|dir>          consume digest JSON instead of building
  --build                       build and push every image, then read its digest
  --setup-ui-dir <dir>          built Vite artifact (default: apps/setup/ui/dist)
  --setup-ui-url <url>          published artifact URL
  --setup-ui-version <version>  assert the artifact's baked uiVersion
  --setup-ui-protocol <n>       assert the artifact's baked protocol
  --schema-local <n>            local SQLite migration revision (default: latest)
  --schema-global <id>          global migration id (default: latest)
  --schema-min-app-version <v>  minimum app version (default: release version)
  --min-cli-version <semver>    minimum CLI version (default: release version)
  --previous-version <semver|none>
  --protocol-min <n>            configurator protocol min (default: package)
  --protocol-max <n>            configurator protocol max (default: min)
  --out <dir>                   output directory (default: release/)
  --private-key-file <path>     Ed25519 private key (PEM or base64 PKCS#8)
  --key-id <id>                 signature key id (default: release)
  --allow-unsigned              local/air-gapped rehearsal only
  --skip-relay                  do not build/record the hosted relay image
  --dry-run                     print the plan; write nothing
  -h, --help                    this text

Examples:
  # every image inherits the release version (default):
  bun --bun scripts/release-manifest.ts --digests dist/digests --version 1.4.2 \\
    --registry ghcr.io/acme/deployer

  # divergent service versions; a later --image-version for the same key wins:
  bun --bun scripts/release-manifest.ts --build --version 1.4.2 \\
    --registry ghcr.io/acme/deployer \\
    --image-version bff=1.5.0 --image-version health=1.4.3

Artifacts written:
  release-manifest.json         signed, digest-pinned ReleaseManifest
  release-manifest.json.sig     the same Ed25519 signature, detached
  release-manifest.sha256       canonical manifest hash
  release-artifacts.json        platform images + the separate relay image
  setup-ui-artifact.json        artifact manifest + tree hash

The relay is NOT in the signed platform image map: it is hosted infrastructure
(no service in docker-compose.prod.yml). It is published and recorded separately.
`)
}

const sha256OfBytes = (bytes: Uint8Array): string => sha256Hex(bytes)

const readSetupUiArtifact = (options: ResolvedOptions): SetupUiArtifact => {
    const manifestPath = join(options.setupUiDir, 'manifest.json')
    if (!existsSync(manifestPath)) {
        fail(
            `setup UI artifact not found at ${manifestPath}; run 'bun --cwd apps/setup/ui run build' first`
        )
    }

    const raw = readJson(manifestPath)
    if (!isRecord(raw)) fail('setup UI manifest.json is not an object')
    const uiVersion = stringField(raw, 'uiVersion')
    const commit = stringField(raw, 'commit') ?? ''
    const entry = stringField(raw, 'entry') ?? 'index.html'
    const protocol = raw.protocolVersion
    const files = raw.files
    if (uiVersion === undefined) fail('setup UI manifest has no uiVersion')
    if (typeof protocol !== 'number' || !Number.isSafeInteger(protocol)) {
        fail('setup UI manifest has no integer protocolVersion')
    }
    if (!Array.isArray(files) || files.length === 0) {
        fail('setup UI manifest has no files')
    }

    const parsedFiles: SetupUiFile[] = files.map((entryValue, index) => {
        if (!isRecord(entryValue)) {
            fail(`setup UI manifest file ${String(index)} is not an object`)
        }
        const path = stringField(entryValue, 'path')
        const size = entryValue.size
        const hash = stringField(entryValue, 'sha256')
        if (path === undefined || typeof size !== 'number') {
            fail(`setup UI manifest file ${String(index)} is incomplete`)
        }
        if (hash === undefined || !/^[0-9a-f]{64}$/.test(hash)) {
            fail(`setup UI manifest file '${path}' has no sha256`)
        }
        return { path, size, sha256: hash }
    })

    for (const file of parsedFiles) {
        const absolute = resolve(options.setupUiDir, file.path)
        const inside = relative(options.setupUiDir, absolute)
        if (inside.startsWith('..') || isAbsolute(inside)) {
            fail(`setup UI manifest path escapes the artifact: '${file.path}'`)
        }
        const bytes = readFileSync(absolute)
        if (bytes.byteLength !== file.size) {
            fail(
                `setup UI artifact '${file.path}' is ${String(bytes.byteLength)} bytes, manifest says ${String(file.size)}`
            )
        }
        const actual = sha256OfBytes(bytes)
        if (actual !== file.sha256) {
            fail(
                `setup UI artifact '${file.path}' hash ${actual} does not match the manifest`
            )
        }
    }

    if (
        options.setupUiVersion !== undefined &&
        options.setupUiVersion !== uiVersion
    ) {
        fail(
            `setup UI artifact declares '${uiVersion}', but --setup-ui-version is '${options.setupUiVersion}'`
        )
    }
    if (
        options.setupUiProtocol !== undefined &&
        options.setupUiProtocol !== protocol
    ) {
        fail(
            `setup UI artifact declares protocol ${String(protocol)}, but --setup-ui-protocol is ${String(options.setupUiProtocol)}`
        )
    }

    const manifest: SetupUiManifest = {
        uiVersion,
        protocolVersion: protocol,
        commit,
        entry,
        files: parsedFiles,
    }
    const explicitUrl = options.setupUiUrl?.trim()
    const url = (
        explicitUrl === undefined || explicitUrl.length === 0
            ? `https://${options.registry}/setup-ui/${uiVersion}/`
            : explicitUrl
    ).replace(/\/?$/, '/')
    return {
        manifest,
        sha256: sha256Hex(canonicalJson(manifest)),
        sizeBytes: parsedFiles.reduce((sum, file) => sum + file.size, 0),
        url,
        version: uiVersion,
        protocol,
        entry,
    }
}

const normalizeDigest = (value: string): string => {
    const trimmed = value.trim()
    if (BASE64_DIGEST.test(trimmed)) return trimmed
    if (BARE_DIGEST.test(trimmed)) return `sha256:${trimmed}`
    const at = trimmed.lastIndexOf('@')
    if (at !== -1) return normalizeDigest(trimmed.slice(at + 1))
    fail(`'${value}' is not a sha256 digest`)
}

/**
 * CI names images by repository (`svc-bff`), while the manifest names them by
 * platform key (`bff`). Accept both so a digest artifact can be produced by the
 * release workflow without a second mapping file.
 */
const IMAGE_KEY_ALIASES: Readonly<Record<string, string>> = {
    'svc-orchestrator': 'orchestrator',
    'svc-bff': 'bff',
    'svc-health': 'health',
    'svc-identity': 'identity',
    'svc-project': 'project',
    'svc-fleet': 'fleet',
    'svc-runtime': 'runtime',
    'svc-jobs': 'jobs',
    'svc-agent': 'agent',
    'svc-node-agent': 'nodeAgent',
    'scanner-runner': 'scannerRunner',
    'worker-execution': 'workerExecution',
    'worker-delivery': 'workerDelivery',
    'worker-maintenance': 'workerMaintenance',
    'worker-reconciliation': 'workerReconciliation',
}

const canonicalImageKey = (key: string): string => IMAGE_KEY_ALIASES[key] ?? key

const digestFromRecord = (
    record: Record<string, unknown>
): string | undefined => {
    const digest = stringField(record, 'digest')
    if (digest !== undefined) return digest
    const ref = stringField(record, 'ref') ?? stringField(record, 'pinned')
    if (ref !== undefined && ref.includes('@')) {
        return ref.slice(ref.lastIndexOf('@') + 1)
    }
    return undefined
}

const collectDigests = (
    value: unknown,
    output: Map<string, string>,
    source: string
): void => {
    if (Array.isArray(value)) {
        for (const entry of value) collectDigests(entry, output, source)
        return
    }
    if (!isRecord(value)) {
        fail(`Digest document '${source}' is neither an object nor an array`)
    }

    const key =
        stringField(value, 'imageKey') ??
        stringField(value, 'app') ??
        stringField(value, 'key')
    const digest = digestFromRecord(value)
    if (key !== undefined && digest !== undefined) {
        try {
            output.set(canonicalImageKey(key), normalizeDigest(digest))
        } catch (error) {
            fail(
                `Digest for '${key}' in '${source}' is invalid: ${error instanceof Error ? error.message : String(error)}`
            )
        }
        return
    }

    for (const [entryKey, entryValue] of Object.entries(value)) {
        if (typeof entryValue === 'string') {
            try {
                output.set(
                    canonicalImageKey(entryKey),
                    normalizeDigest(entryValue)
                )
            } catch {
                // A map may contain non-digest metadata; ignore those entries.
            }
            continue
        }
        if (!isRecord(entryValue)) continue
        const nested = digestFromRecord(entryValue)
        if (nested !== undefined) {
            output.set(canonicalImageKey(entryKey), normalizeDigest(nested))
        } else {
            collectDigests(entryValue, output, source)
        }
    }
}

const walkJson = (directory: string): readonly string[] => {
    const files: string[] = []
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, entry.name)
        if (entry.isDirectory()) files.push(...walkJson(full))
        else if (entry.isFile() && entry.name.endsWith('.json'))
            files.push(full)
    }
    return files
}

const loadDigests = (path: string): Map<string, string> => {
    if (!existsSync(path)) fail(`Digest path does not exist: ${path}`)
    const files = path.endsWith('.json') ? [path] : walkJson(path)
    if (files.length === 0) fail(`No digest JSON files found under ${path}`)

    const output = new Map<string, string>()
    for (const file of files) {
        collectDigests(readJson(file), output, file)
    }
    return output
}

const buildArgsFor = (
    key: PlatformImageKey,
    options: ResolvedOptions,
    setupUi: SetupUiArtifact
): Readonly<Record<string, string>> => {
    const base = PLATFORM_BUILDS[key].buildArgs ?? {}
    if (key === 'setup') {
        return {
            ...base,
            SETUP_UI_VERSION: setupUi.version,
            SETUP_PROTOCOL_VERSION: String(setupUi.protocol),
            SETUP_RELEASE_COMMIT: options.gitSha,
        }
    }
    if (key === 'web') {
        return {
            ...base,
            NEXT_PUBLIC_API_URL:
                process.env.NEXT_PUBLIC_API_URL ??
                'http://api.deployer.localhost',
        }
    }
    return base
}

const dockerBuildArgs = (
    repository: string,
    definition: {
        readonly dockerfile: string
        readonly target?: string
        readonly context?: string
    },
    buildArgs: Readonly<Record<string, string>>,
    options: ResolvedOptions,
    metadataFile = '<metadata>'
): readonly string[] => {
    const args = [
        'buildx',
        'build',
        '--push',
        '--file',
        definition.dockerfile,
        ...(definition.target === undefined
            ? []
            : ['--target', definition.target]),
        '--tag',
        `${repository}:${options.tag}`,
        '--platform',
        options.platforms.join(','),
        '--metadata-file',
        metadataFile,
    ]
    for (const [key, value] of Object.entries(buildArgs)) {
        args.push('--build-arg', `${key}=${value}`)
    }
    args.push(definition.context ?? '.')
    return args
}

const buildAndReadDigest = (
    repository: string,
    definition: {
        readonly dockerfile: string
        readonly context?: string
    },
    buildArgs: Readonly<Record<string, string>>,
    options: ResolvedOptions
): string => {
    const temporary = mkdtempSync(join(tmpdir(), 'deployer-release-'))
    const metadata = join(temporary, 'metadata.json')
    try {
        const args = dockerBuildArgs(
            repository,
            definition,
            buildArgs,
            options,
            metadata
        )
        run('docker', args)
        const parsed = readJson(metadata)
        if (!isRecord(parsed)) fail('docker buildx metadata is not an object')
        const digest = stringField(parsed, 'containerimage.digest')
        if (digest === undefined) {
            fail(
                `docker buildx did not record containerimage.digest for ${repository}:${options.tag}`
            )
        }
        return normalizeDigest(digest)
    } finally {
        rmSync(temporary, { recursive: true, force: true })
    }
}

const collectBuiltDigests = (
    options: ResolvedOptions,
    setupUi: SetupUiArtifact
): { readonly platform: Map<string, string>; readonly relay?: string } => {
    const platform = new Map<string, string>()
    for (const key of PLATFORM_IMAGE_KEYS) {
        const repository = `${options.registry}/${PLATFORM_REPOSITORIES[key]}`
        const definition = PLATFORM_BUILDS[key]
        const buildArgs = buildArgsFor(key, options, setupUi)
        if (options.dryRun) {
            console.log(
                `+ docker ${dockerBuildArgs(
                    repository,
                    definition,
                    buildArgs,
                    options
                ).join(' ')}`
            )
            continue
        }
        console.log(`==> Building ${key} -> ${repository}:${options.tag}`)
        platform.set(
            key,
            buildAndReadDigest(repository, definition, buildArgs, options)
        )
    }

    let relay: string | undefined
    if (!options.skipRelay) {
        const repository = `${options.registry}/${RELAY.repository}`
        if (options.dryRun) {
            console.log(
                `+ docker ${dockerBuildArgs(
                    repository,
                    RELAY,
                    {
                        DEPLOYER_BUILD_VERSION: options.version,
                        DEPLOYER_BUILD_SHA: options.gitSha,
                    },
                    options
                ).join(' ')}`
            )
        } else {
            console.log(`==> Building relay -> ${repository}:${options.tag}`)
            relay = buildAndReadDigest(
                repository,
                RELAY,
                {
                    DEPLOYER_BUILD_VERSION: options.version,
                    DEPLOYER_BUILD_SHA: options.gitSha,
                },
                options
            )
        }
    }
    return { platform, relay }
}

const privateKeyFor = (options: ResolvedOptions): string | undefined => {
    const file =
        options.privateKeyFile ?? process.env.DEPLOYER_RELEASE_PRIVATE_KEY_FILE
    if (file !== undefined) {
        const path = asAbsolute(file)
        if (!existsSync(path)) fail(`Private key file not found: ${path}`)
        return readFileSync(path, 'utf8')
    }
    const inline = process.env.DEPLOYER_RELEASE_PRIVATE_KEY
    return inline === undefined || inline.trim().length === 0
        ? undefined
        : inline
}

const loadKeyObject = (key: string): ReturnType<typeof createPrivateKey> => {
    const trimmed = key.trim()
    if (trimmed.includes('BEGIN')) {
        return createPrivateKey({ key: trimmed, format: 'pem' })
    }
    return createPrivateKey({
        key: Buffer.from(trimmed.replace(/\s+/g, ''), 'base64'),
        format: 'der',
        type: 'pkcs8',
    })
}

const writeArtifacts = (
    manifest: ReleaseManifest,
    setupUi: SetupUiArtifact,
    relay: ExtraImage | null,
    options: ResolvedOptions
): void => {
    mkdirSync(options.outDir, { recursive: true })
    const manifestPath = join(options.outDir, 'release-manifest.json')
    const signaturePath = `${manifestPath}.sig`
    const hashPath = join(options.outDir, 'release-manifest.sha256')
    const artifactsPath = join(options.outDir, 'release-artifacts.json')
    const setupUiPath = join(options.outDir, 'setup-ui-artifact.json')

    const signature = manifest.signature
    const canonicalHash = hashManifest(manifest)
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`)
    writeFileSync(hashPath, `${canonicalHash}\n`)
    if (signature !== null) {
        writeFileSync(signaturePath, `${signature.value}\n`)
    }
    writeFileSync(
        setupUiPath,
        `${JSON.stringify({ ...setupUi.manifest, sha256: setupUi.sha256 }, null, 4)}\n`
    )
    writeFileSync(
        artifactsPath,
        `${JSON.stringify(
            {
                schema: 1,
                release: {
                    version: manifest.release.version,
                    channel: manifest.release.channel,
                    createdAt: manifest.release.createdAt,
                    gitSha: manifest.release.gitSha,
                },
                platform: manifest.images,
                additionalImages: { relay },
                setupUi: manifest.artifacts.setupUi,
                manifest: {
                    file: 'release-manifest.json',
                    sha256: canonicalHash,
                    signed: signature !== null,
                },
            },
            null,
            4
        )}\n`
    )

    console.log(`==> Wrote ${manifestPath}`)
    console.log(`==> Wrote ${hashPath}`)
    if (signature !== null) console.log(`==> Wrote ${signaturePath}`)
    console.log(`==> Wrote ${artifactsPath}`)
    console.log(`==> Wrote ${setupUiPath}`)
    if (relay === null) {
        console.log('==> Relay image skipped (--skip-relay)')
    } else {
        console.log(
            `==> Relay image (separate, not in prod Compose): ${relay.ref}`
        )
    }
}

/** The version an image runs: its `--image-version` override, else the release version. */
const resolvedImageVersion = (
    options: ResolvedOptions,
    key: PlatformImageKey
): string => options.imageVersions[key] ?? options.version

const main = (argv: readonly string[]): void => {
    const parsed = parseArgs(argv)
    if (parsed.help) {
        usage()
        return
    }

    const options = resolveOptions(parsed.options)
    const setupUi = readSetupUiArtifact(options)

    if (options.dryRun) {
        console.log('Release manifest plan')
        console.log(`  version:    ${options.version}`)
        console.log(`  channel:    ${options.channel}`)
        console.log(`  registry:   ${options.registry}`)
        console.log(`  tag:        ${options.tag}`)
        console.log(`  git sha:    ${options.gitSha}`)
        console.log(
            `  setup UI:   ${setupUi.version}/${setupUi.protocol} sha256:${setupUi.sha256}`
        )
        for (const key of PLATFORM_IMAGE_KEYS) {
            console.log(
                `  ${key} version: ${resolvedImageVersion(options, key)}`
            )
        }
        if (options.digestsPath !== undefined) {
            const digests = loadDigests(options.digestsPath)
            for (const key of PLATFORM_IMAGE_KEYS) {
                console.log(`  ${key}: ${digests.get(key) ?? '(missing)'}`)
            }
            console.log(`  relay: ${digests.get('relay') ?? '(missing)'}`)
        } else {
            collectBuiltDigests(options, setupUi)
        }
        console.log(
            'Dry run complete — nothing was built and no manifest was written'
        )
        return
    }

    if (options.digestsPath !== undefined && options.build) {
        fail('Use either --build or --digests, not both')
    }
    if (options.digestsPath === undefined && !options.build) {
        fail('Pass --build to build/push images, or --digests <file|dir> in CI')
    }

    const built: {
        readonly platform: Map<string, string>
        readonly relay?: string
    } =
        options.digestsPath === undefined
            ? collectBuiltDigests(options, setupUi)
            : { platform: loadDigests(options.digestsPath) }
    const digests = built.platform
    const relayDigest =
        built.relay ?? (options.skipRelay ? undefined : digests.get('relay'))

    if (!options.skipRelay && relayDigest === undefined) {
        fail(
            'No relay digest found. Build it with --build or include a relay digest in --digests (use --skip-relay only for a platform-only rehearsal)'
        )
    }

    const platformImages = {} as Record<PlatformImageKey, ImageRef>
    for (const key of PLATFORM_IMAGE_KEYS) {
        const digest = digests.get(key)
        if (digest === undefined) {
            fail(
                `No digest for '${key}'. Every platform image is required by the release manifest`
            )
        }
        const repository = `${options.registry}/${PLATFORM_REPOSITORIES[key]}`
        platformImages[key] = {
            key,
            repository,
            tag: options.tag,
            version: resolvedImageVersion(options, key),
            digest: normalizeDigest(digest),
            ref: `${repository}@${normalizeDigest(digest)}`,
            source: 'registry',
            platforms: [...options.platforms],
        }
    }

    const manifest = releaseManifestSchema.parse({
        schema: 1,
        release: {
            version: options.version,
            channel: options.channel,
            createdAt: options.createdAt,
            gitSha: options.gitSha,
            minCliVersion: options.minCliVersion,
            protocol: {
                min: options.protocolMin,
                max: options.protocolMax,
            },
            schema: {
                local: options.schemaLocal,
                global: options.schemaGlobal,
                minAppVersion: options.schemaMinAppVersion,
            },
            previousVersion: options.previousVersion,
        },
        source: {
            kind: 'registry',
            registry: options.registry,
        },
        images: platformImages as PlatformImages,
        artifacts: {
            setupUi: {
                version: setupUi.version,
                url: setupUi.url,
                sha256: setupUi.sha256,
                sizeBytes: setupUi.sizeBytes,
                protocol: setupUi.protocol,
                entry: setupUi.entry,
            },
        },
        signature: null,
    })

    const key = privateKeyFor(options)
    let signed: ReleaseManifest = manifest
    if (key !== undefined) {
        const keyObject = loadKeyObject(key)
        const signature = signManifestSignature(
            manifest,
            keyObject,
            options.keyId
        )
        signed = releaseManifestSchema.parse({ ...manifest, signature })
        const verification = verifyManifestSignature(signed, {
            publicKey: createPublicKey(keyObject),
            expectedKeyId: options.keyId,
            requireSignature: true,
        })
        if (!verification.valid) {
            fail(
                `Internal error: signed manifest did not verify (${verification.reason ?? 'unknown reason'})`
            )
        }
    } else if (!options.allowUnsigned) {
        fail(
            'No release signing key. Set --private-key-file, DEPLOYER_RELEASE_PRIVATE_KEY_FILE or DEPLOYER_RELEASE_PRIVATE_KEY; use --allow-unsigned only for a local rehearsal'
        )
    } else {
        console.warn(
            'warn: writing an UNSIGNED manifest (--allow-unsigned). Production refuses it.'
        )
    }

    const problems = manifestProblems(signed, { environment: 'production' })
    if (
        problems.length > 0 &&
        !(options.allowUnsigned && signed.signature === null)
    ) {
        fail(
            `Release manifest is not production-valid: ${problems
                .map((problem) => `${problem.code} ${problem.message}`)
                .join('; ')}`
        )
    }

    const relay: ExtraImage | null =
        relayDigest === undefined
            ? null
            : {
                  key: 'relay',
                  repository: `${options.registry}/${RELAY.repository}`,
                  tag: options.tag,
                  digest: normalizeDigest(relayDigest),
                  ref: `${options.registry}/${RELAY.repository}@${normalizeDigest(relayDigest)}`,
                  source: 'registry',
                  platforms: [...options.platforms],
                  compose: false,
                  dockerfile: RELAY.dockerfile,
              }

    writeArtifacts(signed, setupUi, relay, options)
}

try {
    main(process.argv.slice(2))
} catch (error: unknown) {
    if (error instanceof UsageError) {
        console.error(`error: ${error.message}`)
    } else if (error instanceof Error) {
        console.error(`error: ${error.message}`)
    } else {
        console.error(error)
    }
    process.exit(1)
}
