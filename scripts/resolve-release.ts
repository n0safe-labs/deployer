#!/usr/bin/env bun
/**
 * Resolve the platform release for the shell install/upgrade path.
 *
 * `scripts/install.sh` and `scripts/upgrade.sh` historically read every image
 * tag from `.env`. This script is the bridge to the signed-release world: it
 * loads a manifest (or a channel index) through `@deployer/release`, verifies
 * the Ed25519 signature, requires a digest per registry image and prints the
 * `DEPLOYER_*_IMAGE` variables the Compose stack already consumes.
 *
 * The default output is shell `KEY='VALUE'` lines, safe to `eval`/`source`:
 *
 *   eval "$(bun --bun scripts/resolve-release.ts)"
 *
 * `--check` prints a human summary and changes nothing. `--json` prints the
 * resolution for diagnostics and for pipelines that cannot use shell `eval`.
 *
 * ── ENVIRONMENT ─────────────────────────────────────────────────────────────
 *   DEPLOYER_ENV                     production (default) | local
 *   DEPLOYER_IMAGE_SOURCE            registry | local-build (derived when unset)
 *   DEPLOYER_RELEASE_MANIFEST_URL    manifest or channel-index file/URL
 *   DEPLOYER_RELEASE_PUBLIC_KEY      Ed25519 public key (PEM or base64)
 *   DEPLOYER_RELEASE_PUBLIC_KEY_FILE file containing the public key
 *   DEPLOYER_RELEASE_VERSION         exact release to select/assert
 *   DEPLOYER_RELEASE_CHANNEL         stable | next | nightly | dev
 *   DEPLOYER_ALLOW_LOCAL_BUILD=1     air-gapped production opt-in
 *   DEPLOYER_ALLOW_TAG_DEPLOY=1      tag-only override opt-in
 *
 * Production fails closed: a registry release needs a manifest, a verification
 * key, a valid signature and a digest for every image. There is no fallback to
 * an unsigned manifest or to a locally built image.
 */

import { existsSync, readFileSync } from 'node:fs'

// The root package does not depend on Effect; the release package does. Bun's
// isolated linker puts it in packages/release/node_modules, so resolve it from
// the package that owns it instead of adding a second root dependency.
import { Effect } from '../packages/release/node_modules/effect/dist/index.js'
import {
    PLATFORM_IMAGE_ENV,
    PLATFORM_IMAGE_KEYS,
    PLATFORM_SERVICE_CATALOG,
    RELEASE_CHANNELS,
    ReleaseResolver,
    type DeliveryEnvironment,
    type ImageSource,
    type PlatformImageKey,
    type ReleaseError,
    type ReleaseResolution,
} from '../packages/release/src/index'

type CliOptions = {
    readonly check: boolean
    readonly json: boolean
    readonly help: boolean
}

class UsageError extends Error {}

const fail = (message: string): never => {
    throw new UsageError(message)
}

const nonEmpty = (value: string | undefined): string | undefined => {
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed
}

const parseEnvironment = (): DeliveryEnvironment => {
    const value = nonEmpty(process.env.DEPLOYER_ENV)
    if (value === undefined) return 'production'
    if (value !== 'production' && value !== 'local') {
        fail(`DEPLOYER_ENV must be 'production' or 'local', got '${value}'`)
    }
    return value === 'production' ? 'production' : 'local'
}

const parseImageSource = (): ImageSource | undefined => {
    const value = nonEmpty(process.env.DEPLOYER_IMAGE_SOURCE)
    if (value === undefined) return undefined
    if (value !== 'registry' && value !== 'local-build') {
        fail(
            `DEPLOYER_IMAGE_SOURCE must be 'registry' or 'local-build', got '${value}'`
        )
    }
    return value === 'registry' ? 'registry' : 'local-build'
}

const parseChannel = (): (typeof RELEASE_CHANNELS)[number] | undefined => {
    const value = nonEmpty(process.env.DEPLOYER_RELEASE_CHANNEL)
    if (value === undefined) return undefined
    if (!(RELEASE_CHANNELS as readonly string[]).includes(value)) {
        fail(
            `DEPLOYER_RELEASE_CHANNEL must be one of ${RELEASE_CHANNELS.join(', ')}, got '${value}'`
        )
    }
    return value as (typeof RELEASE_CHANNELS)[number]
}

const readPublicKey = (): string | undefined => {
    const inline = nonEmpty(process.env.DEPLOYER_RELEASE_PUBLIC_KEY)
    if (inline !== undefined) return inline

    const file = nonEmpty(process.env.DEPLOYER_RELEASE_PUBLIC_KEY_FILE)
    if (file === undefined) return undefined
    if (!existsSync(file)) {
        fail(`DEPLOYER_RELEASE_PUBLIC_KEY_FILE does not exist: ${file}`)
    }
    const value = readFileSync(file, 'utf8').trim()
    if (value.length === 0) {
        fail(`DEPLOYER_RELEASE_PUBLIC_KEY_FILE is empty: ${file}`)
    }
    return value
}

const parseArgs = (argv: readonly string[]): CliOptions => {
    let check = false
    let json = false
    for (const argument of argv) {
        switch (argument) {
            case '--check':
                check = true
                break
            case '--json':
                json = true
                break
            case '-h':
            case '--help':
                return { check, json, help: true }
            default:
                fail(`Unknown argument '${argument}' (try --help)`)
        }
    }
    return { check, json, help: false }
}

const usage = (): void => {
    console.log(`Resolve the platform release for the shell install/upgrade path.

Usage: bun --bun scripts/resolve-release.ts [--check | --json]

Default output is shell-safe KEY='VALUE' lines:
  DEPLOYER_SVC_ORCHESTRATOR_IMAGE='ghcr.io/org/repo/svc-orchestrator@sha256:...'
  ... every PLATFORM_IMAGE_ENV variable ...
  DEPLOYER_RELEASE_VERSION='1.4.2'
  DEPLOYER_IMAGE_SOURCE='registry'
  DEPLOYER_RESOLVED_RELEASE='1'

Options:
  --check   resolve and print a human summary; no shell output
  --json    print the resolution as JSON
  -h, --help  this text

Environment:
  DEPLOYER_ENV                     production (default) | local
  DEPLOYER_IMAGE_SOURCE            registry | local-build
  DEPLOYER_RELEASE_MANIFEST_URL    manifest or channel-index path/URL
  DEPLOYER_RELEASE_PUBLIC_KEY      Ed25519 public key (PEM or base64)
  DEPLOYER_RELEASE_PUBLIC_KEY_FILE file containing the public key
  DEPLOYER_RELEASE_VERSION         exact release to select/assert
  DEPLOYER_RELEASE_CHANNEL         stable | next | nightly | dev
  DEPLOYER_ALLOW_LOCAL_BUILD=1     air-gapped production local build
  DEPLOYER_ALLOW_TAG_DEPLOY=1      allow tag-only overrides

Production (the default) refuses a registry release without a manifest, a
verification key, a valid signature and digest-pinned images. Set
DEPLOYER_IMAGE_SOURCE=local-build and DEPLOYER_ALLOW_LOCAL_BUILD=1 explicitly
for an air-gapped install.
`)
}

const messageOf = (error: ReleaseError): string => {
    const publicMessage = (error as { publicMessage?: unknown }).publicMessage
    if (typeof publicMessage === 'function') {
        const message = (publicMessage as () => unknown).call(error)
        if (typeof message === 'string') return message
    }
    return error instanceof Error ? error.message : String(error)
}

const resolveRelease = async (): Promise<ReleaseResolution> => {
    const environment = parseEnvironment()
    const imageSource = parseImageSource()
    const channel = parseChannel()
    const manifestUrl = nonEmpty(process.env.DEPLOYER_RELEASE_MANIFEST_URL)
    const publicKey = readPublicKey()
    const version = nonEmpty(process.env.DEPLOYER_RELEASE_VERSION)
    const source =
        imageSource ??
        (environment === 'production' ? 'registry' : 'local-build')

    if (source === 'registry' && manifestUrl === undefined) {
        fail(
            'No release manifest is configured: set DEPLOYER_RELEASE_MANIFEST_URL (and DEPLOYER_RELEASE_PUBLIC_KEY or DEPLOYER_RELEASE_PUBLIC_KEY_FILE), or set DEPLOYER_IMAGE_SOURCE=local-build with DEPLOYER_ALLOW_LOCAL_BUILD=1 for an air-gapped install'
        )
    }
    if (
        source === 'registry' &&
        environment === 'production' &&
        publicKey === undefined
    ) {
        fail(
            'Production registry releases require a verification key: set DEPLOYER_RELEASE_PUBLIC_KEY or DEPLOYER_RELEASE_PUBLIC_KEY_FILE'
        )
    }

    const resolver = new ReleaseResolver.live({
        environment,
        ...(imageSource === undefined ? {} : { imageSource }),
        ...(manifestUrl === undefined ? {} : { manifestUrl }),
        ...(publicKey === undefined ? {} : { publicKey }),
        allowLocalBuild: process.env.DEPLOYER_ALLOW_LOCAL_BUILD === '1',
        allowTagDeploy: process.env.DEPLOYER_ALLOW_TAG_DEPLOY === '1',
        localCheckoutPath: process.cwd(),
    })

    try {
        return await Effect.runPromise(
            resolver.resolve({
                ...(version === undefined ? {} : { releaseVersion: version }),
                ...(channel === undefined ? {} : { channel }),
            })
        )
    } catch (error) {
        return fail(messageOf(error as ReleaseError))
    }
}

const hasControlCharacter = (value: string): boolean => {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

const shellQuote = (value: string): string => {
    if (hasControlCharacter(value)) {
        fail(
            `Refusing to emit a value with a control character: ${JSON.stringify(value)}`
        )
    }
    return `'${value.replace(/'/g, `'\\''`)}'`
}

type ShellEntry = readonly [string, string]

const shellEntries = (resolution: ReleaseResolution): readonly ShellEntry[] => {
    const values = resolution.compose.env
    const entries: ShellEntry[] = []
    const seen = new Set<string>()
    const add = (key: string, value: string): void => {
        if (seen.has(key)) return
        seen.add(key)
        entries.push([key, value])
    }

    for (const key of PLATFORM_IMAGE_KEYS) {
        for (const variable of PLATFORM_IMAGE_ENV[key]) {
            const value = values[variable]
            if (value === undefined) {
                fail(
                    `The resolver did not map '${key}' to ${variable}; refusing a partial release`
                )
            }
            add(variable, value)
        }
    }

    for (const service of PLATFORM_SERVICE_CATALOG) {
        const version = values[service.versionEnv]
        if (version !== undefined) add(service.versionEnv, version)
    }

    add('DEPLOYER_RELEASE_VERSION', resolution.manifest.release.version)
    add('DEPLOYER_IMAGE_SOURCE', resolution.source)
    add('DEPLOYER_RESOLVED_RELEASE', '1')
    return entries
}

const imageReport = (
    resolution: ReleaseResolution
): Readonly<Record<string, unknown>> =>
    Object.fromEntries(
        PLATFORM_IMAGE_KEYS.map((key: PlatformImageKey) => {
            const image = resolution.images[key]
            return [
                key,
                {
                    repository: image.repository,
                    tag: image.tag,
                    ...(image.version === undefined
                        ? {}
                        : { version: image.version }),
                    digest: image.digest,
                    ref: image.ref,
                    source: image.source,
                    platforms: image.platforms,
                },
            ]
        })
    )

const jsonReport = (
    resolution: ReleaseResolution,
    entries: readonly ShellEntry[]
): string =>
    JSON.stringify(
        {
            schema: 1,
            environment: resolution.environment,
            source: resolution.source,
            manifestOrigin: resolution.manifestOrigin,
            releaseVersion: resolution.manifest.release.version,
            channel: resolution.manifest.release.channel,
            gitSha: resolution.manifest.release.gitSha,
            createdAt: resolution.manifest.release.createdAt,
            images: imageReport(resolution),
            env: Object.fromEntries(entries),
            warnings: resolution.warnings,
        },
        null,
        2
    )

const printSummary = (resolution: ReleaseResolution): void => {
    console.log(
        `release: ${resolution.manifest.release.version} (${resolution.manifest.release.channel})`
    )
    console.log(`source: ${resolution.source}`)
    console.log(`environment: ${resolution.environment}`)
    console.log(`manifest: ${resolution.manifestOrigin}`)
    console.log(`images: ${PLATFORM_IMAGE_KEYS.length} resolved`)
}

const main = async (): Promise<void> => {
    const options = parseArgs(process.argv.slice(2))
    if (options.help) {
        usage()
        return
    }

    const resolution = await resolveRelease()
    const entries = shellEntries(resolution)

    if (options.json) {
        console.log(jsonReport(resolution, entries))
        return
    }

    if (options.check) {
        printSummary(resolution)
        for (const warning of resolution.warnings) {
            console.error(`warn: ${warning}`)
        }
        return
    }

    console.log(
        entries
            .map(([key, value]) =>
                key === 'DEPLOYER_RESOLVED_RELEASE'
                    ? `${key}=${value}`
                    : `${key}=${shellQuote(value)}`
            )
            .join('\n')
    )
    for (const warning of resolution.warnings) {
        console.error(`warn: ${warning}`)
    }
}

main().catch((error: unknown) => {
    if (error instanceof UsageError) {
        console.error(`resolve-release: ${error.message}`)
    } else if (error instanceof Error) {
        console.error(`resolve-release: ${error.message}`)
    } else {
        console.error(error)
    }
    process.exit(1)
})
