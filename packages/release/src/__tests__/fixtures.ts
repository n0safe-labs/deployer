import {
    PLATFORM_IMAGE_KEYS,
    releaseManifestSchema,
    type PlatformImageKey,
    type PlatformImages,
    type ReleaseManifest,
    type ReleaseSignature,
} from '../manifest/manifest'

export const DIGEST = `sha256:${'a'.repeat(64)}`
export const OTHER_DIGEST = `sha256:${'b'.repeat(64)}`
export const ARTIFACT_HASH = 'c'.repeat(64)
export const GIT_SHA = 'd'.repeat(40)

const registryImages = (version: string): PlatformImages =>
    Object.fromEntries(
        PLATFORM_IMAGE_KEYS.map((key: PlatformImageKey) => {
            const repository = `ghcr.io/acme/deployer/${key}`
            return [
                key,
                {
                    key,
                    repository,
                    tag: '1.4.2',
                    version,
                    digest: DIGEST,
                    ref: `${repository}@${DIGEST}`,
                    source: 'registry',
                    platforms: ['linux/amd64', 'linux/arm64'],
                },
            ]
        })
    ) as PlatformImages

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

const localImages = (version: string): PlatformImages =>
    Object.fromEntries(
        PLATFORM_IMAGE_KEYS.map((key: PlatformImageKey) => {
            const repository = LOCAL_REPOSITORIES[key]
            return [
                key,
                {
                    key,
                    repository,
                    tag: 'local',
                    version,
                    digest: null,
                    ref: `${repository}:local`,
                    imageId: DIGEST,
                    source: 'local-build',
                    platforms: ['linux/amd64'],
                },
            ]
        })
    ) as PlatformImages

export const registryManifestObject = (
    options: {
        readonly signature?: ReleaseSignature | null
        readonly version?: string
        readonly channel?: ReleaseManifest['release']['channel']
    } = {}
) => ({
    schema: 1,
    release: {
        version: options.version ?? '1.4.2',
        channel: options.channel ?? 'stable',
        createdAt: '2026-12-03T10:00:00.000Z',
        gitSha: GIT_SHA,
        minCliVersion: '1.0.0',
        protocol: { min: 1, max: 1 },
        schema: {
            local: 16,
            global: '20261203120000_release',
            minAppVersion: '1.0.0',
        },
        previousVersion: null,
    },
    source: {
        kind: 'registry',
        registry: 'ghcr.io/acme/deployer',
    },
    images: registryImages(options.version ?? '1.4.2'),
    artifacts: {
        setupUi: {
            version: '1-0',
            url: 'https://ui.example/configurator/1-0/',
            sha256: ARTIFACT_HASH,
            sizeBytes: 1024,
            protocol: 1,
            entry: 'index.html',
        },
    },
    signature: options.signature ?? null,
})

export const registryManifest = (
    options: Parameters<typeof registryManifestObject>[0] = {}
): ReleaseManifest =>
    releaseManifestSchema.parse(registryManifestObject(options))

export const localManifestObject = (
    options: {
        readonly signature?: ReleaseSignature | null
    } = {}
) => ({
    schema: 1,
    release: {
        version: '1.4.2-local.abcdef12',
        channel: 'dev',
        createdAt: '2026-12-03T10:00:00.000Z',
        gitSha: GIT_SHA,
        minCliVersion: '0.0.0',
        protocol: { min: 1, max: 1 },
        schema: { local: 0, global: 'local', minAppVersion: '0.0.0' },
        previousVersion: null,
    },
    source: {
        kind: 'local-build',
        checkout: {
            path: '/src/deployer',
            gitSha: GIT_SHA,
            dirty: false,
        },
        dockerfiles: [
            'infra/docker/builder/api/Dockerfile.api.prod',
            'infra/docker/builder/setup/Dockerfile.setup.prod',
        ],
        builtAt: '2026-12-03T10:00:00.000Z',
    },
    images: localImages('1.4.2-local.abcdef12'),
    artifacts: {
        setupUi: {
            version: 'local',
            url: 'http://127.0.0.1:3010/setup-ui/local/',
            sha256: ARTIFACT_HASH,
            sizeBytes: 0,
            protocol: 1,
            entry: 'index.html',
        },
    },
    signature: options.signature ?? null,
})

export const localManifest = (
    options: Parameters<typeof localManifestObject>[0] = {}
): ReleaseManifest => releaseManifestSchema.parse(localManifestObject(options))
