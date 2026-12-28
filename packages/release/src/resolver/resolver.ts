import { readFile } from 'node:fs/promises'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Context, Effect, Layer } from 'effect'

import {
    DEFAULT_LOCAL_BUILD_DOCKERFILES,
    toComposeRelease,
    type ComposeRelease,
} from '../compose/compose'
import {
    CliTooOld,
    ImageNotDigestPinned,
    LocalBuildRefused,
    ReleaseChannelStale,
    ReleaseManifestInvalid,
    ReleaseManifestUnavailable,
    ReleaseSignatureInvalid,
    ReleaseSourceMismatch,
    type ReleaseError,
} from '../errors'
import {
    PLATFORM_IMAGE_KEYS,
    channelIndexSchema,
    compareSemver,
    isPlatformImageKey,
    manifestProblems,
    parseSemver,
    releaseManifestSchema,
    type ChannelIndex,
    type DeliveryEnvironment,
    type ImagePlatform,
    type ImageRef,
    type ImageSource,
    type PlatformImageKey,
    type PlatformImages,
    type ReleaseChannel,
    type ReleaseManifest,
    type ReleaseSignature,
} from '../manifest/manifest'
import {
    hashManifest,
    sha256Hex,
    verifyChannelIndexSignature,
    verifyManifestSignature,
    type Ed25519Key,
    type SignatureVerification,
    type VerifySignatureOptions,
} from '../signature/signature'

const MAX_MANIFEST_BYTES = 5 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 15_000

export type ManifestOrigin = 'file' | 'url' | 'channel-index' | 'local'

export type ReleaseResolution = {
    readonly source: ImageSource
    readonly environment: DeliveryEnvironment
    readonly manifest: ReleaseManifest
    readonly manifestOrigin: ManifestOrigin
    readonly images: Readonly<PlatformImages>
    readonly warnings: readonly string[]
    readonly compose: ComposeRelease
}

export type ReleaseResolutionInput = {
    /** Per-call override; the constructor default is `production` (fail-closed). */
    readonly environment?: DeliveryEnvironment
    readonly imageSource?: ImageSource
    /** A file path, `file://` URL, or `http(s)://` URL. May point at a manifest or a channel index. */
    readonly manifestUrl?: string
    /** Exact release to select from a channel index; also asserted against a direct manifest. */
    readonly releaseVersion?: string
    /** The channel the manifest/index must declare; selection never crosses channels. */
    readonly channel?: ReleaseChannel
    /** Refuse remote fetches; a local file or a local build still resolves. */
    readonly offline?: boolean
    /** One-run `--image <key>=<ref>` overrides. */
    readonly overrides?: Partial<Record<PlatformImageKey, string>>
    /** A detached `.sig` value supplied by the caller instead of `<location>.sig`. */
    readonly detachedSignature?: string
    /** The running CLI version, checked against `release.minCliVersion`. */
    readonly cliVersion?: string
    /** The last channel serial this node accepted; a lower serial is a replay. */
    readonly cachedChannelSerial?: number
}

export type ReleaseResolverIo = {
    /** Reads a file; `null` when it does not exist. */
    readonly readFileText?: (
        path: string
    ) => string | null | Promise<string | null>
    /** Reads a URL; `null` on 404. */
    readonly fetchText?: (
        url: string,
        timeoutMs: number
    ) => string | null | Promise<string | null>
}

export type ReleaseResolverOptions = {
    /** Defaults to `production` so a caller that forgets cannot silently run unsigned local artifacts. */
    readonly environment?: DeliveryEnvironment
    /** Defaults to the environment's natural source: production → registry, local → local-build. */
    readonly imageSource?: ImageSource
    readonly manifestUrl?: string
    readonly publicKey?: Ed25519Key
    readonly publicKeys?: Readonly<Record<string, Ed25519Key>>
    /** The detached-signature key id when the manifest itself has no embedded signature. */
    readonly keyId?: string
    readonly expectedKeyId?: string
    /** Air-gapped production opt-in (`DEPLOYER_ALLOW_LOCAL_BUILD=1`). */
    readonly allowLocalBuild?: boolean
    /** Allows tag-only image overrides in production (`DEPLOYER_ALLOW_TAG_DEPLOY=1`). */
    readonly allowTagDeploy?: boolean
    /** Forces signature verification even in local mode. */
    readonly requireSignature?: boolean
    readonly detachedSignature?: string
    readonly localVersion?: string
    readonly localGitSha?: string
    readonly localCheckoutPath?: string
    readonly localCheckoutDirty?: boolean
    readonly protocolVersion?: number
    readonly timeoutMs?: number
    readonly now?: () => Date
    readonly io?: ReleaseResolverIo
}

export type ReleaseResolverShape = {
    readonly resolve: (
        input?: ReleaseResolutionInput
    ) => Effect.Effect<ReleaseResolution, ReleaseError>
}

const defaultReadFileText = async (path: string): Promise<string | null> => {
    try {
        return await readFile(path, 'utf8')
    } catch (cause) {
        if (
            typeof cause === 'object' &&
            cause !== null &&
            (cause as { readonly code?: unknown }).code === 'ENOENT'
        )
            return null
        throw cause
    }
}

const defaultFetchText = async (
    url: string,
    timeoutMs: number
): Promise<string | null> => {
    const response = await fetch(url, {
        headers: { accept: 'application/json, application/octet-stream' },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.status === 404) return null
    if (!response.ok)
        throw new Error(
            `GET ${url} failed: HTTP ${String(response.status)} ${response.statusText}`
        )
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > MAX_MANIFEST_BYTES)
        throw new Error(
            `Release document at ${url} exceeds ${String(MAX_MANIFEST_BYTES)} bytes`
        )
    return new TextDecoder().decode(bytes)
}

type Location =
    | { readonly kind: 'file'; readonly path: string }
    | { readonly kind: 'url'; readonly url: string }

const classifyLocation = (location: string): Location => {
    const lower = location.toLowerCase()
    if (lower.startsWith('http://') || lower.startsWith('https://'))
        return { kind: 'url', url: location }
    if (lower.startsWith('file://'))
        return { kind: 'file', path: fileURLToPath(location) }
    return { kind: 'file', path: location }
}

const isRemote = (location: string): boolean => {
    try {
        return classifyLocation(location).kind === 'url'
    } catch {
        return false
    }
}

const resolveLocation = (base: string, reference: string): string => {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(reference)) return reference
    const target = classifyLocation(base)
    if (target.kind === 'url') return new URL(reference, target.url).href
    return resolvePath(dirname(target.path), reference)
}

const localPlatform = (): ImagePlatform =>
    process.arch === 'arm64' ? 'linux/arm64' : 'linux/amd64'

const LOCAL_REPOSITORIES: Readonly<Record<PlatformImageKey, string>> = {
    orchestrator: 'deployer-svc-orchestrator',
    setup: 'deployer-setup',
    bff: 'deployer-svc-bff',
    health: 'deployer-svc-health',
    identity: 'deployer-svc-identity',
    project: 'deployer-svc-project',
    fleet: 'deployer-svc-fleet',
    runtime: 'deployer-svc-runtime',
    jobs: 'deployer-svc-jobs',
    agent: 'deployer-svc-agent',
    workerExecution: 'deployer-worker-execution',
    workerDelivery: 'deployer-worker-delivery',
    workerMaintenance: 'deployer-worker-maintenance',
    workerReconciliation: 'deployer-worker-reconciliation',
    web: 'deployer-web',
    doc: 'deployer-doc',
    nodeAgent: 'deployer-svc-node-agent',
    scannerRunner: 'deployer-scanner-runner',
}

export type LocalManifestOptions = {
    readonly releaseVersion?: string
    readonly gitSha?: string
    readonly checkoutPath?: string
    readonly dirty?: boolean
    readonly builtAt?: Date
    readonly protocol?: number
}

/**
 * The local-build manifest: the same image keys and production Dockerfiles as a registry
 * release, tagged `:local`, with no signature and no registry digest. It exists so `start`,
 * `upgrade`, `status` and `doctor` can report the same local artifacts.
 */
export const buildLocalManifest = (
    options: LocalManifestOptions = {}
): ReleaseManifest => {
    const builtAt = (options.builtAt ?? new Date()).toISOString()
    const platform = localPlatform()
    const version = options.releaseVersion ?? '0.0.0-local'
    const images = Object.fromEntries(
        PLATFORM_IMAGE_KEYS.map((key) => {
            const repository = LOCAL_REPOSITORIES[key]
            const image: ImageRef = {
                key,
                repository,
                tag: 'local',
                version,
                digest: null,
                ref: `${repository}:local`,
                source: 'local-build',
                platforms: [platform],
            }
            return [key, image]
        })
    ) as PlatformImages
    const protocol = options.protocol ?? 1
    const manifest: ReleaseManifest = {
        schema: 1,
        release: {
            version,
            channel: 'dev',
            createdAt: builtAt,
            gitSha: options.gitSha ?? '0'.repeat(40),
            minCliVersion: '0.0.0',
            protocol: { min: protocol, max: protocol },
            schema: { local: 0, global: 'local', minAppVersion: '0.0.0' },
            previousVersion: null,
        },
        source: {
            kind: 'local-build',
            checkout: {
                path: options.checkoutPath ?? process.cwd(),
                gitSha: options.gitSha ?? '0'.repeat(40),
                dirty: options.dirty ?? false,
            },
            dockerfiles: [...DEFAULT_LOCAL_BUILD_DOCKERFILES],
            builtAt,
        },
        images,
        artifacts: {
            setupUi: {
                version: 'local',
                url: 'http://127.0.0.1:3010/setup-ui/local/',
                sha256: sha256Hex('local-setup-ui-unverified'),
                sizeBytes: 0,
                protocol,
                entry: 'index.html',
            },
        },
        signature: null,
    }
    return releaseManifestSchema.parse(manifest)
}

type LoadedManifest = {
    readonly manifest: ReleaseManifest
    /** The JSON document as read, so signature verification covers unknown fields too. */
    readonly raw: unknown
    readonly origin: ManifestOrigin
    readonly detachedSignature?: string
}

const parseJson = (
    text: string,
    location: string
): Effect.Effect<unknown, ReleaseManifestInvalid> =>
    Effect.try({
        try: () => JSON.parse(text) as unknown,
        catch: () =>
            new ReleaseManifestInvalid({
                reason: `Release document at '${location}' is not valid JSON`,
            }),
    })

const describeIssues = (error: {
    readonly issues: readonly { path: PropertyKey[]; message: string }[]
}): string =>
    error.issues
        .slice(0, 5)
        .map((issue) => {
            const path = issue.path.map(String).join('.')
            return path.length === 0
                ? issue.message
                : `${path}: ${issue.message}`
        })
        .join('; ')

const overrideImage = (
    key: PlatformImageKey,
    reference: string,
    platforms: readonly ImagePlatform[],
    sourceHint: ImageSource,
    version: string | undefined
): ImageRef => {
    const at = reference.lastIndexOf('@')
    const digest = at === -1 ? null : reference.slice(at + 1)
    if (digest !== null && !/^sha256:[0-9a-f]{64}$/.test(digest))
        throw new Error(
            `Image override '${reference}' has an invalid digest (expected sha256:<64 hex>)`
        )
    const name = at === -1 ? reference : reference.slice(0, at)
    const colon = name.lastIndexOf(':')
    const slash = name.lastIndexOf('/')
    const hasTag = colon > slash
    const repository = hasTag ? name.slice(0, colon) : name
    const tag = hasTag ? name.slice(colon + 1) : 'latest'
    if (repository.length === 0 || tag.length === 0)
        throw new Error(
            `Image override '${reference}' is not a repository[:tag][@digest]`
        )
    return {
        key,
        repository,
        tag,
        ...(version === undefined ? {} : { version }),
        digest,
        ref:
            digest === null
                ? `${repository}:${tag}`
                : `${repository}@${digest}`,
        source:
            digest !== null
                ? 'registry'
                : tag === 'local'
                  ? 'local-build'
                  : sourceHint,
        platforms: [...platforms],
    }
}

class ReleaseResolverImpl implements ReleaseResolverShape {
    private readonly environment: DeliveryEnvironment
    private readonly imageSource: ImageSource | undefined
    private readonly manifestUrl: string | undefined
    private readonly publicKey: Ed25519Key | undefined
    private readonly publicKeys:
        Readonly<Record<string, Ed25519Key>> | undefined
    private readonly keyId: string | undefined
    private readonly expectedKeyId: string | undefined
    private readonly allowLocalBuild: boolean
    private readonly allowTagDeploy: boolean
    private readonly requireSignature: boolean
    private readonly detachedSignature: string | undefined
    private readonly localVersion: string | undefined
    private readonly localGitSha: string | undefined
    private readonly localCheckoutPath: string | undefined
    private readonly localCheckoutDirty: boolean | undefined
    private readonly protocolVersion: number
    private readonly timeoutMs: number
    private readonly now: () => Date
    private readonly io: ReleaseResolverIo

    constructor(options: ReleaseResolverOptions = {}) {
        this.environment = options.environment ?? 'production'
        this.imageSource = options.imageSource
        this.manifestUrl = options.manifestUrl
        this.publicKey = options.publicKey
        this.publicKeys = options.publicKeys
        this.keyId = options.keyId
        this.expectedKeyId = options.expectedKeyId
        this.allowLocalBuild = options.allowLocalBuild ?? false
        this.allowTagDeploy = options.allowTagDeploy ?? false
        this.requireSignature = options.requireSignature ?? false
        this.detachedSignature = options.detachedSignature
        this.localVersion = options.localVersion
        this.localGitSha = options.localGitSha
        this.localCheckoutPath = options.localCheckoutPath
        this.localCheckoutDirty = options.localCheckoutDirty
        this.protocolVersion = options.protocolVersion ?? 1
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        this.now = options.now ?? (() => new Date())
        this.io = options.io ?? {}
    }

    resolve(
        input: ReleaseResolutionInput = {}
    ): Effect.Effect<ReleaseResolution, ReleaseError> {
        return Effect.gen({ self: this }, function* () {
            const environment = input.environment ?? this.environment
            const source =
                input.imageSource ??
                this.imageSource ??
                (environment === 'production' ? 'registry' : 'local-build')
            const warnings: string[] = []

            if (
                source === 'local-build' &&
                environment === 'production' &&
                !this.allowLocalBuild
            ) {
                return yield* Effect.fail(
                    new LocalBuildRefused({
                        reason: 'Production defaults to registry artifacts; set DEPLOYER_ALLOW_LOCAL_BUILD=1 for an air-gapped local build',
                    })
                )
            }
            if (source === 'local-build' && environment === 'production') {
                warnings.push(
                    'Air-gapped production local build selected; this node is not running a registry release'
                )
            }

            const manifestUrl = input.manifestUrl ?? this.manifestUrl
            if (
                input.offline === true &&
                manifestUrl !== undefined &&
                isRemote(manifestUrl)
            ) {
                return yield* Effect.fail(
                    new ReleaseManifestUnavailable({
                        location: manifestUrl,
                        reason: 'Offline resolution cannot fetch a remote release manifest',
                    })
                )
            }

            let loaded: LoadedManifest
            if (manifestUrl !== undefined) {
                loaded = yield* this.loadManifest(
                    manifestUrl,
                    input,
                    environment,
                    warnings
                )
            } else if (source === 'local-build') {
                loaded = yield* this.synthesizeLocal(input, warnings)
            } else {
                return yield* Effect.fail(
                    new ReleaseManifestUnavailable({
                        location: '(none)',
                        reason: 'No release manifest is configured. Set DEPLOYER_RELEASE_MANIFEST_URL (and DEPLOYER_RELEASE_PUBLIC_KEY), or use --image-source local-build for a development build',
                    })
                )
            }

            const { manifest } = loaded
            if (source === 'registry' && manifest.source.kind !== 'registry') {
                return yield* Effect.fail(
                    new ReleaseSourceMismatch({
                        reason: `A ${manifest.source.kind} manifest cannot serve a registry resolution`,
                    })
                )
            }
            if (
                source === 'local-build' &&
                manifest.source.kind !== 'local-build'
            ) {
                return yield* Effect.fail(
                    new ReleaseSourceMismatch({
                        reason: `A ${manifest.source.kind} manifest cannot serve a local-build resolution`,
                    })
                )
            }
            if (
                input.releaseVersion !== undefined &&
                manifest.release.version !== input.releaseVersion
            ) {
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: `Resolved release ${manifest.release.version}, expected ${input.releaseVersion}`,
                    })
                )
            }
            if (
                input.channel !== undefined &&
                manifest.release.channel !== input.channel
            ) {
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: `Resolved channel ${manifest.release.channel}, expected ${input.channel}`,
                    })
                )
            }
            if (manifest.source.kind === 'local-build') {
                for (const key of PLATFORM_IMAGE_KEYS) {
                    const image = manifest.images[key]
                    if (image.tag !== 'local') {
                        warnings.push(
                            `Local image '${key}' is tagged '${image.tag}', not :local`
                        )
                    }
                }
                const dockerfiles = manifest.source.dockerfiles.join(' ')
                if (!dockerfiles.includes('Dockerfile.api.prod')) {
                    warnings.push(
                        'Local release does not list the production API Dockerfile'
                    )
                }
                if (!dockerfiles.includes('Dockerfile.setup.prod')) {
                    warnings.push(
                        'Local release does not list the production setup Dockerfile'
                    )
                }
            }

            yield* this.checkSignature(loaded, environment, input, warnings)

            const problems = manifestProblems(manifest, {
                environment,
                allowLocalBuild: this.allowLocalBuild,
            })
            const firstProblem = problems[0]
            if (firstProblem !== undefined) {
                if (firstProblem.code === 'LOCAL_BUILD_REFUSED') {
                    return yield* Effect.fail(
                        new LocalBuildRefused({
                            reason: firstProblem.message,
                        })
                    )
                }
                if (firstProblem.code === 'IMAGE_NOT_DIGEST_PINNED') {
                    return yield* Effect.fail(
                        new ImageNotDigestPinned({
                            image:
                                firstProblem.path ?? 'unknown platform image',
                        })
                    )
                }
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: firstProblem.message,
                    })
                )
            }

            const images: PlatformImages = { ...manifest.images }
            for (const [key, reference] of Object.entries(
                input.overrides ?? {}
            )) {
                if (!isPlatformImageKey(key)) {
                    return yield* Effect.fail(
                        new ReleaseManifestInvalid({
                            reason: `Unknown platform image key '${key}'`,
                        })
                    )
                }
                const resolved = yield* Effect.try({
                    try: () =>
                        overrideImage(
                            key,
                            reference,
                            images[key].platforms,
                            source,
                            images[key].version
                        ),
                    catch: (cause) =>
                        new ReleaseManifestInvalid({
                            reason:
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause),
                        }),
                })
                if (
                    environment === 'production' &&
                    resolved.digest === null &&
                    !this.allowTagDeploy
                ) {
                    return yield* Effect.fail(
                        new ImageNotDigestPinned({ image: reference })
                    )
                }
                if (resolved.source !== source) {
                    warnings.push(
                        `Override for '${key}' is a ${resolved.source} image while resolution is ${source}`
                    )
                }
                images[key] = resolved
            }

            if (input.cliVersion !== undefined) {
                if (parseSemver(input.cliVersion) === null) {
                    return yield* Effect.fail(
                        new ReleaseManifestInvalid({
                            reason: `CLI version '${input.cliVersion}' is not semver`,
                        })
                    )
                }
                if (
                    compareSemver(
                        input.cliVersion,
                        manifest.release.minCliVersion
                    ) < 0
                ) {
                    return yield* Effect.fail(
                        new CliTooOld({
                            cliVersion: input.cliVersion,
                            minimum: manifest.release.minCliVersion,
                        })
                    )
                }
            }

            const compose = toComposeRelease(images, {
                source,
                releaseVersion: manifest.release.version,
                dockerfiles:
                    manifest.source.kind === 'local-build'
                        ? manifest.source.dockerfiles
                        : undefined,
            })
            warnings.push(...compose.warnings)

            return {
                source,
                environment,
                manifest,
                manifestOrigin: loaded.origin,
                images,
                warnings,
                compose,
            }
        })
    }

    private verifyOptions(
        requireSignature: boolean,
        detachedSignature?: string
    ): VerifySignatureOptions {
        return {
            publicKey: this.publicKey,
            publicKeys: this.publicKeys,
            detachedSignature,
            keyId: this.keyId ?? this.expectedKeyId,
            expectedKeyId: this.expectedKeyId,
            requireSignature,
        }
    }

    private hasVerificationKey(): boolean {
        return this.publicKey !== undefined || this.publicKeys !== undefined
    }

    private checkSignature(
        loaded: LoadedManifest,
        environment: DeliveryEnvironment,
        input: ReleaseResolutionInput,
        warnings: string[]
    ): Effect.Effect<void, ReleaseError> {
        return Effect.gen({ self: this }, function* () {
            const required =
                this.requireSignature ||
                (environment === 'production' &&
                    loaded.manifest.source.kind === 'registry')
            const detached = loaded.detachedSignature ?? this.detachedSignature
            const verification: SignatureVerification = verifyManifestSignature(
                loaded.raw,
                this.verifyOptions(required, detached)
            )
            if (verification.valid) {
                if (verification.signature === null) {
                    warnings.push(
                        `Release manifest is unsigned in ${environment} mode`
                    )
                }
                return
            }
            if (required || this.hasVerificationKey()) {
                return yield* Effect.fail(
                    new ReleaseSignatureInvalid({
                        reason: verification.reason ?? 'Signature is invalid',
                        keyId: verification.keyId ?? undefined,
                    })
                )
            }
            warnings.push(
                `Release manifest signature is present but was not verified in ${environment} mode (${verification.reason ?? 'no key configured'})`
            )
        })
    }

    private synthesizeLocal(
        input: ReleaseResolutionInput,
        warnings: string[]
    ): Effect.Effect<LoadedManifest, ReleaseError> {
        return Effect.gen({ self: this }, function* () {
            const manifest = yield* Effect.try({
                try: () =>
                    buildLocalManifest({
                        releaseVersion:
                            input.releaseVersion ?? this.localVersion,
                        gitSha: this.localGitSha,
                        checkoutPath: this.localCheckoutPath,
                        dirty: this.localCheckoutDirty,
                        builtAt: this.now(),
                        protocol: this.protocolVersion,
                    }),
                catch: (cause) =>
                    new ReleaseManifestInvalid({
                        reason:
                            cause instanceof Error
                                ? cause.message
                                : 'Could not build the local release manifest',
                    }),
            })
            warnings.push(
                'Local build uses production Dockerfiles with :local tags; it is not a registry release'
            )
            warnings.push(
                'Local image ids were not recorded; only :local tags identify these builds'
            )
            warnings.push(
                'Local setup UI artifact is not hash-verified in this mode'
            )
            return {
                manifest,
                raw: manifest,
                origin: 'local',
            }
        })
    }

    private readAt(
        location: string
    ): Effect.Effect<string | null, ReleaseManifestUnavailable> {
        return Effect.tryPromise({
            try: async () => {
                const target = classifyLocation(location)
                if (target.kind === 'url') {
                    const fetchText = this.io.fetchText ?? defaultFetchText
                    return await fetchText(target.url, this.timeoutMs)
                }
                const readFileText = this.io.readFileText ?? defaultReadFileText
                return await readFileText(target.path)
            },
            catch: (cause) =>
                new ReleaseManifestUnavailable({
                    location,
                    reason:
                        cause instanceof Error ? cause.message : String(cause),
                }),
        })
    }

    private readRequired(
        location: string
    ): Effect.Effect<string, ReleaseManifestUnavailable> {
        return Effect.gen({ self: this }, function* () {
            const text = yield* this.readAt(location)
            if (text === null) {
                return yield* Effect.fail(
                    new ReleaseManifestUnavailable({
                        location,
                        reason: `Release document not found at '${location}'`,
                    })
                )
            }
            return text
        })
    }

    private readDetached(
        location: string
    ): Effect.Effect<string | undefined, ReleaseManifestUnavailable> {
        return Effect.gen({ self: this }, function* () {
            const text = yield* this.readAt(`${location}.sig`)
            if (text === null) return undefined
            const trimmed = text.trim()
            return trimmed.length === 0 ? undefined : trimmed
        })
    }

    private parseManifestDocument(
        raw: unknown,
        location: string
    ): Effect.Effect<ReleaseManifest, ReleaseManifestInvalid> {
        const parsed = releaseManifestSchema.safeParse(raw)
        if (parsed.success) return Effect.succeed(parsed.data)
        return Effect.fail(
            new ReleaseManifestInvalid({
                reason: `Invalid release manifest at '${location}': ${describeIssues(parsed.error)}`,
            })
        )
    }

    private loadManifest(
        location: string,
        input: ReleaseResolutionInput,
        environment: DeliveryEnvironment,
        warnings: string[]
    ): Effect.Effect<LoadedManifest, ReleaseError> {
        return Effect.gen({ self: this }, function* () {
            const text = yield* this.readRequired(location)
            const document = yield* parseJson(text, location)
            const direct = releaseManifestSchema.safeParse(document)
            if (direct.success) {
                const origin: ManifestOrigin = isRemote(location)
                    ? 'url'
                    : 'file'
                return yield* this.withDetached(
                    location,
                    document,
                    direct.data,
                    origin
                )
            }

            const indexParsed = channelIndexSchema.safeParse(document)
            if (!indexParsed.success) {
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: `Document at '${location}' is neither a release manifest nor a channel index. Manifest: ${describeIssues(direct.error)}. Index: ${describeIssues(indexParsed.error)}`,
                    })
                )
            }
            const index: ChannelIndex = indexParsed.data
            const indexVerification = verifyChannelIndexSignature(
                document,
                this.verifyOptions(environment === 'production')
            )
            if (!indexVerification.valid) {
                if (environment === 'production' || this.hasVerificationKey()) {
                    return yield* Effect.fail(
                        new ReleaseSignatureInvalid({
                            reason:
                                indexVerification.reason ??
                                'Channel index signature is invalid',
                            keyId: indexVerification.keyId ?? undefined,
                        })
                    )
                }
                warnings.push(
                    `Channel index signature was not verified (${indexVerification.reason ?? 'no key configured'})`
                )
            }
            if (
                input.cachedChannelSerial !== undefined &&
                index.serial < input.cachedChannelSerial
            ) {
                return yield* Effect.fail(
                    new ReleaseChannelStale({
                        serial: index.serial,
                        cachedSerial: input.cachedChannelSerial,
                    })
                )
            }
            if (
                input.channel !== undefined &&
                index.channel !== input.channel
            ) {
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: `Channel index is '${index.channel}', expected '${input.channel}'`,
                    })
                )
            }

            const selected = this.selectRelease(index, input.releaseVersion)
            if (selected === null) {
                return yield* Effect.fail(
                    new ReleaseManifestUnavailable({
                        location,
                        reason:
                            input.releaseVersion === undefined
                                ? 'Channel index has no non-yanked release'
                                : `Channel index has no release '${input.releaseVersion}'`,
                    })
                )
            }

            const manifestLocation = resolveLocation(
                location,
                selected.manifestUrl
            )
            if (input.offline === true && isRemote(manifestLocation)) {
                return yield* Effect.fail(
                    new ReleaseManifestUnavailable({
                        location: manifestLocation,
                        reason: 'Offline resolution cannot fetch a remote release manifest',
                    })
                )
            }
            const manifestText = yield* this.readRequired(manifestLocation)
            const expectedHash = selected.manifestSha256.replace(
                /^sha256:/i,
                ''
            )
            const manifestDocument = yield* parseJson(
                manifestText,
                manifestLocation
            )
            // Publishers may hash the file bytes or the canonical signing bytes; both describe
            // the same document, so accept either. The signature is the authority either way.
            const rawMatches =
                sha256Hex(manifestText).toLowerCase() ===
                expectedHash.toLowerCase()
            const canonicalMatches =
                hashManifest(manifestDocument).toLowerCase() ===
                expectedHash.toLowerCase()
            if (!rawMatches && !canonicalMatches) {
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: `Manifest at '${manifestLocation}' does not match the channel index sha256 ${expectedHash}`,
                    })
                )
            }
            const manifest = yield* this.parseManifestDocument(
                manifestDocument,
                manifestLocation
            )
            if (manifest.source.kind !== 'registry') {
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: `Channel index release '${selected.version}' points at a ${manifest.source.kind} manifest`,
                    })
                )
            }
            if (manifest.release.version !== selected.version) {
                return yield* Effect.fail(
                    new ReleaseManifestInvalid({
                        reason: `Channel index declares '${selected.version}', manifest declares '${manifest.release.version}'`,
                    })
                )
            }
            return yield* this.withDetached(
                manifestLocation,
                manifestDocument,
                manifest,
                'channel-index'
            )
        })
    }

    private withDetached(
        location: string,
        raw: unknown,
        manifest: ReleaseManifest,
        origin: ManifestOrigin
    ): Effect.Effect<LoadedManifest, ReleaseError> {
        return Effect.gen({ self: this }, function* () {
            if (manifest.signature !== null) return { manifest, raw, origin }
            const detached = yield* this.readDetached(location)
            if (detached === undefined) return { manifest, raw, origin }
            const keyId = this.keyId ?? this.expectedKeyId ?? 'detached'
            const signature: ReleaseSignature = {
                algorithm: 'ed25519',
                keyId,
                value: detached,
            }
            return {
                manifest: { ...manifest, signature },
                raw,
                origin,
                detachedSignature: detached,
            }
        })
    }

    private selectRelease(
        index: ChannelIndex,
        releaseVersion: string | undefined
    ): ChannelIndex['releases'][number] | null {
        if (releaseVersion !== undefined) {
            const exact = index.releases.find(
                (release) => release.version === releaseVersion
            )
            return exact ?? null
        }
        const candidates = index.releases
            .filter((release) => !release.yanked)
            .sort((left, right) => compareSemver(left.version, right.version))
        return candidates.at(-1) ?? null
    }
}

/**
 * Resolves platform images from a signed registry manifest or from locally built production
 * images. It never falls back from one source to the other, and `production` fails before any
 * container is touched when a registry manifest/signature/digest is missing.
 */
export class ReleaseResolver extends Context.Service<
    ReleaseResolver,
    ReleaseResolverShape
>()('release/ReleaseResolver') {
    static readonly live = ReleaseResolverImpl

    static readonly layer = (options: ReleaseResolverOptions = {}) =>
        Layer.sync(ReleaseResolver, () => new ReleaseResolver.live(options))
}
