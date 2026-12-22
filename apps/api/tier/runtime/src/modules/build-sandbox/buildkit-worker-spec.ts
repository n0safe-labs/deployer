import {
    BUILD_SANDBOX_DEPENDENCY,
    BUILD_SANDBOX_MANUAL_PATH,
    BuildWorkerIsolationViolation,
} from './build-sandbox.errors'
import {
    buildEgressPolicyHash,
    canonicalJson,
    validateBuildEgressPolicy,
    type BuildEgressPolicyInput,
    type NormalizedBuildEgressPolicy,
} from './build-sandbox.rules'

export const BUILDKIT_WORKER_IMAGE_PATTERN = /^[^\s@]+@sha256:[0-9a-f]{64}$/
export const BUILDKIT_WORKER_DEFAULT_MEMORY_BYTES = 4 * 1024 * 1024 * 1024
export const BUILDKIT_WORKER_DEFAULT_NANO_CPUS = 2_000_000_000
export const BUILDKIT_WORKER_DEFAULT_PIDS_LIMIT = 1_024
export const BUILDKIT_WORKER_SOCKET_PATH = '/run/buildkit/buildkitd.sock'
export const BUILDKIT_WORKER_DATA_TARGET = '/var/lib/buildkit'
export const BUILDKIT_WORKER_RUN_VOLUME_PREFIX = 'deployer-builder-run-'

const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
const FORBIDDEN_DATA_PATH =
    /\/var\/run\/docker\.sock|docker\.sock|\/run\/deployer-node|\/run\/deployer\/|\/var\/run\/deployer\//

export type RootlessBuildKitWorkerSpecInput = {
    readonly nodeId: string
    /** Digest-pinned BuildKit image (`repo@sha256:<64 hex>`). */
    readonly image?: string
    /** Alias for `image`; either field must name a digest-pinned image. */
    readonly imageDigest?: string
    readonly egressPolicy: BuildEgressPolicyInput
    readonly dataDir: string
    /**
     * Accepted only so callers can pass their enrollment material, but it is
     * never copied into the spec: worker bootstrap secrets travel out of band.
     */
    readonly workerToken?: string
    readonly memoryBytes?: number
    readonly nanoCpus?: number
    readonly pidsLimit?: number
}

export type RootlessBuildKitWorkerMount = {
    readonly Type: 'volume'
    readonly Source: string
    readonly Target: string
    readonly ReadOnly: boolean
}

export type RootlessBuildKitWorkerSpec = {
    readonly name: string
    readonly Image: string
    readonly User: '1000:1000'
    readonly WorkingDir: '/home/builder'
    readonly ReadonlyRootfs: true
    readonly seccompProfile: 'RuntimeDefault'
    readonly noNewPrivileges: true
    readonly CapDrop: readonly ['ALL']
    readonly CapAdd: readonly []
    readonly Env: readonly []
    readonly NetworkMode: string
    readonly EgressPolicy: NormalizedBuildEgressPolicy
    readonly EgressPolicyHash: string
    readonly BuilderSocketPath: typeof BUILDKIT_WORKER_SOCKET_PATH
    readonly Labels: Readonly<Record<string, string>>
    readonly Mounts: readonly RootlessBuildKitWorkerMount[]
    readonly HostConfig: {
        readonly Privileged: false
        readonly ReadonlyRootfs: true
        readonly CapDrop: readonly ['ALL']
        readonly CapAdd: readonly []
        readonly SecurityOpt: readonly [
            'no-new-privileges=true',
            'seccomp=RuntimeDefault',
        ]
        readonly NetworkMode: string
        readonly Binds: readonly string[]
        readonly Mounts: readonly RootlessBuildKitWorkerMount[]
        readonly Tmpfs: Readonly<Record<string, string>>
        readonly PidsLimit: number
        readonly Memory: number
        readonly MemorySwap: number
        readonly NanoCpus: number
        readonly PublishAllPorts: false
        readonly PortBindings: Readonly<Record<string, never>>
        readonly LogConfig: {
            readonly Type: 'json-file'
            readonly Config: Readonly<Record<string, string>>
        }
    }
}

function isolationViolation(
    field: string,
    reason: string
): BuildWorkerIsolationViolation {
    return new BuildWorkerIsolationViolation({
        field,
        reason,
        dependency: BUILD_SANDBOX_DEPENDENCY,
        manualPath: BUILD_SANDBOX_MANUAL_PATH,
    })
}

function positiveBound(
    value: number | undefined,
    fallback: number,
    max: number,
    field: string
): number {
    const resolved = value ?? fallback
    if (!Number.isInteger(resolved) || resolved < 1 || resolved > max) {
        throw isolationViolation(
            field,
            `${field} must be an integer between 1 and ${String(max)}`
        )
    }
    return resolved
}

/**
 * Build the hardened Docker container spec for one rootless BuildKit builder.
 * The image must be digest-pinned, the egress policy is validated and hashed
 * into labels, and no Docker/control socket, control credential or worker
 * token ever enters the returned spec.
 */
export function buildRootlessBuildKitWorkerSpec(
    input: RootlessBuildKitWorkerSpecInput
): RootlessBuildKitWorkerSpec {
    const nodeId = input.nodeId.trim()
    if (!NODE_ID_PATTERN.test(nodeId)) {
        throw isolationViolation(
            'nodeId',
            'Builder nodeId must be 1-128 letters, digits, dots, dashes or underscores'
        )
    }
    const image = (input.imageDigest ?? input.image ?? '').trim()
    if (!BUILDKIT_WORKER_IMAGE_PATTERN.test(image)) {
        throw isolationViolation(
            'image',
            'BuildKit worker image must be pinned by sha256 digest (repo@sha256:<64 hex>)'
        )
    }
    if (
        input.image !== undefined &&
        input.imageDigest !== undefined &&
        input.image.trim() !== input.imageDigest.trim()
    ) {
        throw isolationViolation(
            'image',
            'BuildKit worker image and imageDigest disagree'
        )
    }
    const dataDir = input.dataDir.trim()
    if (
        dataDir.length === 0 ||
        dataDir.length > 512 ||
        !dataDir.startsWith('/') ||
        dataDir === '/' ||
        dataDir.split('/').includes('..') ||
        FORBIDDEN_DATA_PATH.test(dataDir)
    ) {
        throw isolationViolation(
            'dataDir',
            'Builder dataDir must be a scoped absolute path without .. segments or control sockets'
        )
    }
    const egressPolicy = validateBuildEgressPolicy(input.egressPolicy)
    const egressPolicyHash = buildEgressPolicyHash(egressPolicy)
    const networkName = `deployer-build-sandbox-${nodeId}`
    if (
        networkName === 'host' ||
        networkName === 'bridge' ||
        networkName === 'default'
    ) {
        throw isolationViolation(
            'networkMode',
            'Builder worker must run on a scoped sandbox network, never host, bridge or default'
        )
    }
    const runVolume = `${BUILDKIT_WORKER_RUN_VOLUME_PREFIX}${nodeId}`
    const mounts: readonly RootlessBuildKitWorkerMount[] = [
        {
            Type: 'volume',
            Source: runVolume,
            Target: '/run/buildkit',
            ReadOnly: false,
        },
    ]
    const binds: readonly string[] = [
        `${dataDir}:${BUILDKIT_WORKER_DATA_TARGET}:rw`,
    ]
    const memoryBytes = positiveBound(
        input.memoryBytes,
        BUILDKIT_WORKER_DEFAULT_MEMORY_BYTES,
        1_099_511_627_776,
        'memoryBytes'
    )
    const nanoCpus = positiveBound(
        input.nanoCpus,
        BUILDKIT_WORKER_DEFAULT_NANO_CPUS,
        64_000_000_000,
        'nanoCpus'
    )
    const pidsLimit = positiveBound(
        input.pidsLimit,
        BUILDKIT_WORKER_DEFAULT_PIDS_LIMIT,
        65_536,
        'pidsLimit'
    )
    const labels: Readonly<Record<string, string>> = {
        'deployer.managed': 'true',
        'deployer.member_kind': 'builder',
        'deployer.node_id': nodeId,
        'deployer.builder.rootless': 'true',
        'deployer.egress.mode': egressPolicy.mode,
        'deployer.egress.network': networkName,
        'deployer.egress.policy_hash': egressPolicyHash,
        'deployer.egress.allowlist': canonicalJson(egressPolicy.allowlist),
    }
    return {
        name: `deployer-builder-${nodeId}`,
        Image: image,
        User: '1000:1000',
        WorkingDir: '/home/builder',
        ReadonlyRootfs: true,
        seccompProfile: 'RuntimeDefault',
        noNewPrivileges: true,
        CapDrop: ['ALL'],
        CapAdd: [],
        Env: [],
        NetworkMode: networkName,
        EgressPolicy: egressPolicy,
        EgressPolicyHash: egressPolicyHash,
        BuilderSocketPath: BUILDKIT_WORKER_SOCKET_PATH,
        Labels: labels,
        Mounts: mounts,
        HostConfig: {
            Privileged: false,
            ReadonlyRootfs: true,
            CapDrop: ['ALL'],
            CapAdd: [],
            SecurityOpt: ['no-new-privileges=true', 'seccomp=RuntimeDefault'],
            NetworkMode: networkName,
            Binds: binds,
            Mounts: mounts,
            Tmpfs: {
                '/tmp': 'rw,noexec,nosuid,nodev,size=256m',
            },
            PidsLimit: pidsLimit,
            Memory: memoryBytes,
            MemorySwap: memoryBytes,
            NanoCpus: nanoCpus,
            PublishAllPorts: false,
            PortBindings: {},
            LogConfig: {
                Type: 'json-file',
                Config: {
                    'max-size': '10m',
                    'max-file': '3',
                },
            },
        },
    }
}
