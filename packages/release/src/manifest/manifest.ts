import z from 'zod/v4'

/**
 * The closed set of platform images a release names. A new image is a manifest schema
 * change, never an untyped extra key.
 */
export const PLATFORM_IMAGE_KEYS = [
    'orchestrator',
    'setup',
    'bff',
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
    'jobs',
    'agent',
    'workerExecution',
    'workerDelivery',
    'workerMaintenance',
    'workerReconciliation',
    'web',
    'doc',
    'nodeAgent',
    'scannerRunner',
] as const

export type PlatformImageKey = (typeof PLATFORM_IMAGE_KEYS)[number]

export const platformImageKeySchema = z.enum(PLATFORM_IMAGE_KEYS)

export const RELEASE_CHANNELS = ['stable', 'next', 'nightly', 'dev'] as const

export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number]

export const releaseChannelSchema = z.enum(RELEASE_CHANNELS)

export const deliveryEnvironmentSchema = z.enum(['production', 'local'])

export type DeliveryEnvironment = z.infer<typeof deliveryEnvironmentSchema>

export const imageSourceSchema = z.enum(['registry', 'local-build'])

export type ImageSource = z.infer<typeof imageSourceSchema>

const SEMVER_PATTERN =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/

export const semverSchema = z.string().regex(SEMVER_PATTERN, 'invalid semver')

const gitShaSchema = z.string().regex(/^[0-9a-f]{40}$/, 'expected 40 hex chars')

const sha256DigestSchema = z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/, 'expected sha256:<64 hex chars>')

/** Artifact hashes accept the bare hex form and the `sha256:` prefix used by image digests. */
const sha256HashSchema = z
    .string()
    .regex(/^(?:sha256:)?[0-9a-f]{64}$/, 'expected a sha256 hash')

export const imagePlatformSchema = z.enum(['linux/amd64', 'linux/arm64'])

export type ImagePlatform = z.infer<typeof imagePlatformSchema>

export type ParsedSemver = {
    readonly major: number
    readonly minor: number
    readonly patch: number
    readonly prerelease: readonly string[]
}

export const parseSemver = (value: string): ParsedSemver | null => {
    const match = SEMVER_PATTERN.exec(value)
    if (match === null) return null
    const major = Number(match[1])
    const minor = Number(match[2])
    const patch = Number(match[3])
    if (!Number.isSafeInteger(major)) return null
    if (!Number.isSafeInteger(minor)) return null
    if (!Number.isSafeInteger(patch)) return null
    return {
        major,
        minor,
        patch,
        prerelease: match[4] === undefined ? [] : match[4].split('.'),
    }
}

/** Semver precedence (build metadata ignored), enough for channel selection and min-CLI gates. */
export const compareSemver = (left: string, right: string): number => {
    const a = parseSemver(left)
    const b = parseSemver(right)
    if (a === null || b === null)
        throw new TypeError(
            `Cannot compare non-semver versions '${left}' and '${right}'`
        )
    for (const key of ['major', 'minor', 'patch'] as const) {
        if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1
    }
    if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
    if (a.prerelease.length === 0) return 1
    if (b.prerelease.length === 0) return -1
    const length = Math.max(a.prerelease.length, b.prerelease.length)
    for (let index = 0; index < length; index += 1) {
        const leftPart = a.prerelease[index]
        const rightPart = b.prerelease[index]
        if (leftPart === undefined) return -1
        if (rightPart === undefined) return 1
        if (leftPart === rightPart) continue
        const leftNumber = /^\d+$/.test(leftPart) ? Number(leftPart) : null
        const rightNumber = /^\d+$/.test(rightPart) ? Number(rightPart) : null
        if (leftNumber !== null && rightNumber !== null)
            return leftNumber < rightNumber ? -1 : 1
        if (leftNumber !== null) return -1
        if (rightNumber !== null) return 1
        return leftPart < rightPart ? -1 : 1
    }
    return 0
}

/**
 * An image as the release names it. `ref` is what runs:
 * `repository@digest` for a registry release, `repository:tag` for a local build.
 */
const imageRefBaseSchema = z
    .object({
        key: platformImageKeySchema,
        repository: z.string().min(1),
        tag: z.string().min(1),
        /** The version this image runs; absent means it inherits `release.version`. */
        version: semverSchema.optional(),
        digest: sha256DigestSchema.nullable(),
        ref: z.string().min(1),
        imageId: z
            .string()
            .regex(/^sha256:/, 'expected a local image id')
            .optional(),
        source: imageSourceSchema,
        platforms: z.array(imagePlatformSchema).min(1),
    })
    .strict()

const imageRefIssues = (
    image: z.infer<typeof imageRefBaseSchema>,
    addIssue: (issue: { path: string[]; message: string }) => void
): void => {
    if (image.source === 'registry' && image.digest === null) {
        addIssue({
            path: ['digest'],
            message: 'registry images require a sha256 digest',
        })
    }
    if (image.source === 'local-build' && image.digest !== null) {
        addIssue({
            path: ['digest'],
            message: 'local-build images must not claim a registry digest',
        })
    }
    const expectedRef =
        image.digest === null
            ? `${image.repository}:${image.tag}`
            : `${image.repository}@${image.digest}`
    if (image.ref !== expectedRef) {
        addIssue({
            path: ['ref'],
            message: `ref must be '${expectedRef}' for this repository/tag/digest`,
        })
    }
}

export const imageRefSchema = imageRefBaseSchema.superRefine((image, ctx) => {
    imageRefIssues(image, (issue) => {
        ctx.addIssue({ code: 'custom', ...issue })
    })
})

export type ImageRef = z.infer<typeof imageRefSchema>

const platformImagesSchema = z
    .object({
        orchestrator: imageRefSchema,
        setup: imageRefSchema,
        bff: imageRefSchema,
        health: imageRefSchema,
        identity: imageRefSchema,
        project: imageRefSchema,
        fleet: imageRefSchema,
        runtime: imageRefSchema,
        jobs: imageRefSchema,
        agent: imageRefSchema,
        workerExecution: imageRefSchema,
        workerDelivery: imageRefSchema,
        workerMaintenance: imageRefSchema,
        workerReconciliation: imageRefSchema,
        web: imageRefSchema,
        doc: imageRefSchema,
        nodeAgent: imageRefSchema,
        scannerRunner: imageRefSchema,
    })
    .strict()

export type PlatformImages = z.infer<typeof platformImagesSchema>

/**
 * The version an image runs: its own `version` when the manifest names one, otherwise the
 * release it ships in. `undefined` only when neither is known.
 */
export const imageVersion = (
    images: Readonly<PlatformImages>,
    key: PlatformImageKey,
    releaseVersion: string | undefined
): string | undefined => images[key].version ?? releaseVersion

const releaseProtocolSchema = z
    .object({
        min: z.number().int().positive(),
        max: z.number().int().positive(),
    })
    .superRefine((protocol, ctx) => {
        if (protocol.max < protocol.min) {
            ctx.addIssue({
                code: 'custom',
                path: ['max'],
                message: 'protocol.max must be >= protocol.min',
            })
        }
    })

const releaseSchema = z.object({
    version: semverSchema,
    channel: releaseChannelSchema,
    createdAt: z.iso.datetime(),
    gitSha: gitShaSchema,
    minCliVersion: semverSchema,
    protocol: releaseProtocolSchema,
    schema: z.object({
        local: z.number().int().nonnegative(),
        global: z.string().min(1),
        minAppVersion: semverSchema,
    }),
    previousVersion: semverSchema.nullable(),
})

const registrySourceSchema = z.object({
    kind: z.literal('registry'),
    registry: z.string().min(1),
    channelIndexUrl: z.url().optional(),
})

const localBuildSourceSchema = z.object({
    kind: z.literal('local-build'),
    checkout: z.object({
        path: z.string().min(1),
        gitSha: gitShaSchema,
        dirty: z.boolean(),
    }),
    dockerfiles: z.array(z.string().min(1)).min(1),
    builtAt: z.iso.datetime(),
})

const setupUiArtifactSchema = z.object({
    version: z.string().min(1),
    url: z.url(),
    sha256: sha256HashSchema,
    sizeBytes: z.number().int().nonnegative(),
    protocol: z.number().int().positive(),
    entry: z.string().min(1),
})

const signatureSchema = z
    .object({
        algorithm: z.literal('ed25519'),
        keyId: z.string().min(1),
        value: z.string().min(1),
    })
    .strict()

export type ReleaseSignature = z.infer<typeof signatureSchema>

/**
 * The signed release manifest (schema 1). Structural validity is not enough: production
 * additionally requires an embedded/detached signature that verifies and a digest for every
 * registry image — see `manifestProblems` and `ReleaseResolver`.
 */
export const releaseManifestSchema = z
    .object({
        schema: z.literal(1),
        release: releaseSchema,
        source: z.discriminatedUnion('kind', [
            registrySourceSchema,
            localBuildSourceSchema,
        ]),
        images: platformImagesSchema,
        artifacts: z.object({
            setupUi: setupUiArtifactSchema,
            compose: z
                .object({
                    url: z.url(),
                    sha256: sha256HashSchema,
                })
                .optional(),
            cli: z
                .object({
                    version: semverSchema,
                    url: z.url(),
                    sha256: sha256HashSchema,
                    platforms: z.array(z.string().min(1)).min(1),
                })
                .optional(),
        }),
        signature: signatureSchema.nullable(),
    })
    .superRefine((manifest, ctx) => {
        for (const key of PLATFORM_IMAGE_KEYS) {
            const image = manifest.images[key]
            if (image.key !== key) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['images', key, 'key'],
                    message: `image for '${key}' declares key '${image.key}'`,
                })
            }
            if (image.source !== manifest.source.kind) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['images', key, 'source'],
                    message: `image source '${image.source}' does not match manifest source '${manifest.source.kind}'`,
                })
            }
        }
    })

export type ReleaseManifest = z.infer<typeof releaseManifestSchema>

const channelReleaseSchema = z.object({
    version: semverSchema,
    manifestUrl: z.string().min(1),
    manifestSha256: sha256HashSchema,
    publishedAt: z.iso.datetime(),
    yanked: z.boolean(),
})

/** A signed list of releases for one channel; `serial` never goes backwards. */
export const channelIndexSchema = z.object({
    schema: z.literal(1),
    channel: releaseChannelSchema,
    generatedAt: z.iso.datetime(),
    serial: z.number().int().nonnegative(),
    releases: z.array(channelReleaseSchema),
    signature: signatureSchema,
})

export type ChannelIndex = z.infer<typeof channelIndexSchema>

export type ChannelRelease = z.infer<typeof channelReleaseSchema>

const versionedArtifactSchema = z.object({
    version: semverSchema,
    gitSha: gitShaSchema,
    channel: releaseChannelSchema,
})

/**
 * The structured version identity shared by join, mesh consensus and upgrade. It is built
 * from the manifest plus build metadata; it never replaces the three product versions.
 */
export const versionInfoSchema = z.object({
    deployment: versionedArtifactSchema.extend({
        source: imageSourceSchema,
    }),
    cli: versionedArtifactSchema,
    setupUi: z.object({
        version: z.string().min(1),
        sha256: sha256HashSchema,
        protocol: z.number().int().positive(),
    }),
    protocol: z.object({
        version: z.number().int().positive(),
        min: z.number().int().positive(),
        max: z.number().int().positive(),
    }),
    orchestrator: z.object({
        version: semverSchema,
        image: z.string().min(1),
        digest: z.string().nullable(),
    }),
    tier: platformImagesSchema,
    /** Per-service image versions; absent in documents written before per-service versions. */
    services: z.record(z.string(), semverSchema).optional(),
    nodeAgent: z.object({
        version: semverSchema,
        image: z.string().min(1),
        digest: z.string().nullable(),
    }),
    schema: z.object({
        local: z.number().int().nonnegative(),
        global: z.string().min(1),
        minAppVersion: semverSchema,
    }),
})

export type VersionInfo = z.infer<typeof versionInfoSchema>

export type ManifestProblemCode =
    | 'RELEASE_SIGNATURE_MISSING'
    | 'LOCAL_BUILD_REFUSED'
    | 'IMAGE_NOT_DIGEST_PINNED'
    | 'IMAGE_SOURCE_MISMATCH'
    | 'IMAGE_REF_MISMATCH'

export type ManifestProblem = {
    readonly code: ManifestProblemCode
    readonly message: string
    readonly path?: string
}

export type ManifestValidationOptions = {
    /** Defaults to `production`: the fail-closed side. */
    readonly environment?: DeliveryEnvironment
    /** Air-gapped production opt-in (`DEPLOYER_ALLOW_LOCAL_BUILD=1`). */
    readonly allowLocalBuild?: boolean
}

/**
 * Pure policy checks that do not need a key: production requires a signature and a digest
 * per registry image, and every image must agree with the manifest's artifact source.
 * Cryptographic signature verification is `verifyManifestSignature`.
 */
export const manifestProblems = (
    manifest: ReleaseManifest,
    options: ManifestValidationOptions = {}
): readonly ManifestProblem[] => {
    const environment = options.environment ?? 'production'
    const allowLocalBuild = options.allowLocalBuild ?? false
    const problems: ManifestProblem[] = []

    if (
        environment === 'production' &&
        manifest.source.kind === 'registry' &&
        manifest.signature === null
    ) {
        problems.push({
            code: 'RELEASE_SIGNATURE_MISSING',
            message:
                'Production requires a signed release manifest; refusing unverified artifacts',
            path: 'signature',
        })
    }
    if (
        environment === 'production' &&
        manifest.source.kind === 'local-build' &&
        !allowLocalBuild
    ) {
        problems.push({
            code: 'LOCAL_BUILD_REFUSED',
            message:
                'Production defaults to registry artifacts; set DEPLOYER_ALLOW_LOCAL_BUILD=1 for an air-gapped local build',
            path: 'source.kind',
        })
    }

    for (const key of PLATFORM_IMAGE_KEYS) {
        const image = manifest.images[key]
        const path = `images.${key}`
        if (image.source !== manifest.source.kind) {
            problems.push({
                code: 'IMAGE_SOURCE_MISMATCH',
                message: `'${key}' is a ${image.source} image in a ${manifest.source.kind} manifest`,
                path: `${path}.source`,
            })
        }
        if (
            environment === 'production' &&
            image.source === 'registry' &&
            image.digest === null
        ) {
            problems.push({
                code: 'IMAGE_NOT_DIGEST_PINNED',
                message: `'${key}' must be pinned by digest in production`,
                path: `${path}.digest`,
            })
        }
        const expectedRef =
            image.digest === null
                ? `${image.repository}:${image.tag}`
                : `${image.repository}@${image.digest}`
        if (image.ref !== expectedRef) {
            problems.push({
                code: 'IMAGE_REF_MISMATCH',
                message: `'${key}' ref must be '${expectedRef}'`,
                path: `${path}.ref`,
            })
        }
    }

    return problems
}

export const isPlatformImageKey = (value: string): value is PlatformImageKey =>
    (PLATFORM_IMAGE_KEYS as readonly string[]).includes(value)
