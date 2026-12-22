/**
 * Shared workload hardening specification and platform mappings (G05 F4).
 *
 * One pure spec is built for every user workload (Docker, Swarm, Compose,
 * Kubernetes, Nomad and one-shot schedule jobs). Platform adapters translate
 * the same fields into each engine's native shape; fields a platform cannot
 * express are returned as `unsupported` instead of being silently dropped, and
 * strict callers get a typed FAILED_PRECONDITION refusal.
 */
import { RuntimeInvalid } from '../../../core/runtime.errors'

export const DEFAULT_WORKLOAD_UID = 1001
export const DEFAULT_WORKLOAD_GID = 1001
export const DEFAULT_PIDS_LIMIT = 256
export const DEFAULT_MEMORY_LIMIT_BYTES = 512 * 1024 * 1024
export const DEFAULT_NANO_CPUS = 1_000_000_000
export const DEFAULT_STORAGE_LIMIT_BYTES = 10 * 1024 * 1024 * 1024
export const DEFAULT_LOG_MAX_SIZE = '10m'
export const DEFAULT_LOG_MAX_FILE = 5
export const DEFAULT_TMPFS_SIZE_BYTES = 64 * 1024 * 1024
export const DEFAULT_TMPFS_MODE = 0o1777
export const DEFAULT_SOCKET_MODE = 0o660
export const DEFAULT_TOKEN_MODE = 0o400
export const DEFAULT_RUNTIME_DIR = '/run/deployer-runtime'
export const DEFAULT_RUNTIME_TOKEN_DIR = '/run/deployer-runtime-token'
export const DEFAULT_RUNTIME_TOKEN_PATH = `${DEFAULT_RUNTIME_TOKEN_DIR}/token`

export type WorkloadTmpfsSpec = {
    readonly target: string
    readonly sizeBytes: number
    readonly mode: number
}

export type WorkloadLogSpec = {
    readonly driver: 'json-file'
    readonly maxSize: string
    readonly maxFile: number
}

export type WorkloadHardeningSpec = {
    readonly uid: number
    readonly gid: number
    readonly readOnlyRootfs: boolean
    readonly capabilitiesDrop: readonly string[]
    readonly capabilitiesAdd: readonly string[]
    readonly noNewPrivileges: boolean
    readonly seccompProfile: 'RuntimeDefault'
    readonly pidsLimit: number
    readonly memoryLimitBytes: number
    readonly nanoCpus: number
    readonly storageLimitBytes: number
    readonly tmpfs: readonly WorkloadTmpfsSpec[]
    readonly log: WorkloadLogSpec
    /** Strict callers refuse if the target platform cannot express a field. */
    readonly strict: boolean
}

export type WorkloadHardeningOptions = {
    readonly uid?: number
    readonly gid?: number
    readonly allowRoot?: boolean
    readonly readOnlyRootfs?: boolean
    readonly noNewPrivileges?: boolean
    readonly pidsLimit?: number
    readonly memoryLimitBytes?: number
    readonly nanoCpus?: number
    readonly storageLimitBytes?: number
    readonly tmpfs?: readonly WorkloadTmpfsSpec[] | false
    readonly tmpfsSizeBytes?: number
    readonly logMaxSize?: string
    readonly logMaxFile?: number
    readonly strict?: boolean
}

/** Typed precondition refusal: the runtime cannot honour a required hardening/door request. */
export class WorkloadPreconditionFailed extends RuntimeInvalid {
    readonly code = 'FAILED_PRECONDITION' as const
    readonly precondition = 'FAILED_PRECONDITION' as const

    constructor(reason: string) {
        super({
            reason: reason.startsWith('FAILED_PRECONDITION:')
                ? reason
                : `FAILED_PRECONDITION: ${reason}`,
        })
    }
}

export function failedPrecondition(reason: string): WorkloadPreconditionFailed {
    return new WorkloadPreconditionFailed(reason)
}

function assertOwnerId(
    value: number,
    name: 'uid' | 'gid',
    allowRoot: boolean
): number {
    if (!Number.isInteger(value) || value < 0 || value > 2_147_483_647) {
        throw failedPrecondition(
            `workload hardening ${name}=${String(value)} is not a valid non-negative integer id`
        )
    }
    if (value === 0 && !allowRoot) {
        throw failedPrecondition(
            `workload hardening refuses root ${name}=0; run the workload as a non-root user (default ${String(DEFAULT_WORKLOAD_UID)}:${String(DEFAULT_WORKLOAD_GID)}) or pass allowRoot explicitly`
        )
    }
    return value
}

function assertPositiveInteger(
    value: number,
    name: string,
    max: number
): number {
    if (!Number.isInteger(value) || value < 1 || value > max) {
        throw failedPrecondition(
            `workload hardening ${name}=${String(value)} must be an integer between 1 and ${String(max)}`
        )
    }
    return value
}

/**
 * Build and validate the shared hardening spec. Defaults are safe for a
 * non-root workload: uid/gid 1001, all capabilities dropped, read-only rootfs,
 * `/tmp` tmpfs, bounded pids/memory/CPU/storage and json-file log rotation.
 */
export function buildWorkloadHardening(
    options: WorkloadHardeningOptions = {}
): WorkloadHardeningSpec {
    const allowRoot = options.allowRoot === true
    const uid = assertOwnerId(
        options.uid ?? DEFAULT_WORKLOAD_UID,
        'uid',
        allowRoot
    )
    const gid = assertOwnerId(
        options.gid ?? DEFAULT_WORKLOAD_GID,
        'gid',
        allowRoot
    )
    const pidsLimit = assertPositiveInteger(
        options.pidsLimit ?? DEFAULT_PIDS_LIMIT,
        'pidsLimit',
        1_000_000
    )
    const memoryLimitBytes = assertPositiveInteger(
        options.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT_BYTES,
        'memoryLimitBytes',
        Number.MAX_SAFE_INTEGER
    )
    const nanoCpus = assertPositiveInteger(
        options.nanoCpus ?? DEFAULT_NANO_CPUS,
        'nanoCpus',
        Number.MAX_SAFE_INTEGER
    )
    const storageLimitBytes = assertPositiveInteger(
        options.storageLimitBytes ?? DEFAULT_STORAGE_LIMIT_BYTES,
        'storageLimitBytes',
        Number.MAX_SAFE_INTEGER
    )
    const logMaxFile = assertPositiveInteger(
        options.logMaxFile ?? DEFAULT_LOG_MAX_FILE,
        'logMaxFile',
        1000
    )
    const logMaxSize = options.logMaxSize ?? DEFAULT_LOG_MAX_SIZE
    if (!/^\d+[kmgKMG]?$/.test(logMaxSize)) {
        throw failedPrecondition(
            `workload hardening logMaxSize=${JSON.stringify(logMaxSize)} must be a Docker size such as 10m`
        )
    }
    const tmpfsSizeBytes = assertPositiveInteger(
        options.tmpfsSizeBytes ?? DEFAULT_TMPFS_SIZE_BYTES,
        'tmpfsSizeBytes',
        DEFAULT_STORAGE_LIMIT_BYTES
    )
    const tmpfs: readonly WorkloadTmpfsSpec[] =
        options.tmpfs === false
            ? []
            : options.tmpfs === undefined
              ? [
                    {
                        target: '/tmp',
                        sizeBytes: tmpfsSizeBytes,
                        mode: DEFAULT_TMPFS_MODE,
                    },
                ]
              : options.tmpfs.map((entry) => {
                    if (
                        !entry.target.startsWith('/') ||
                        entry.target.includes('..') ||
                        /\s/.test(entry.target)
                    ) {
                        throw failedPrecondition(
                            `workload hardening tmpfs target ${JSON.stringify(entry.target)} must be an absolute path without whitespace or '..'`
                        )
                    }
                    return {
                        target: entry.target,
                        sizeBytes: assertPositiveInteger(
                            entry.sizeBytes,
                            'tmpfs.sizeBytes',
                            Number.MAX_SAFE_INTEGER
                        ),
                        mode: entry.mode,
                    }
                })
    return {
        uid,
        gid,
        readOnlyRootfs: options.readOnlyRootfs ?? true,
        capabilitiesDrop: ['ALL'],
        capabilitiesAdd: [],
        noNewPrivileges: options.noNewPrivileges ?? true,
        seccompProfile: 'RuntimeDefault',
        pidsLimit,
        memoryLimitBytes,
        nanoCpus,
        storageLimitBytes,
        tmpfs,
        log: { driver: 'json-file', maxSize: logMaxSize, maxFile: logMaxFile },
        strict: options.strict === true,
    }
}

export const DEFAULT_WORKLOAD_HARDENING = buildWorkloadHardening()

/** `512m`, `1g` → bytes (used for Nomad MaxFileSize in MB). */
function logMaxSizeMb(value: string): number {
    const match = /^(\d+)([kmgKMG]?)$/.exec(value)
    if (match === null) return 10
    const amount = Number(match[1])
    const unit = (match[2] ?? '').toLowerCase()
    if (unit === 'g') return amount * 1024
    if (unit === 'm' || unit === '') return amount
    return Math.max(1, Math.ceil(amount / 1024))
}

function gib(bytes: number): string {
    const value = bytes / 1024 ** 3
    return `${String(Number.isInteger(value) ? value : Number(value.toFixed(2)))}Gi`
}

function mb(bytes: number): string {
    return `${String(Math.max(1, Math.ceil(bytes / 1024 ** 2)))}m`
}

function tmpfsOptions(entry: WorkloadTmpfsSpec): string {
    return `rw,noexec,nosuid,nodev,size=${String(Math.max(1, Math.trunc(entry.sizeBytes / 1024 ** 2)))}m,mode=${entry.mode.toString(8)}`
}

// ─── Docker ──────────────────────────────────────────────────────────────────

export type DockerHardeningHostConfig = {
    readonly User: string
    readonly CapDrop: string[]
    readonly CapAdd?: string[]
    readonly SecurityOpt: string[]
    readonly ReadonlyRootfs: boolean
    readonly Tmpfs?: Record<string, string>
    readonly PidsLimit: number
    readonly Memory: number
    readonly MemorySwap: number
    readonly NanoCpus: number
    readonly LogConfig: {
        readonly Type: 'json-file'
        readonly Config: Record<string, string>
    }
    readonly StorageOpt: Record<string, string>
}

/** Translate the shared spec to Docker Engine HostConfig fields. */
export function dockerHardeningHostConfig(
    spec: WorkloadHardeningSpec
): DockerHardeningHostConfig {
    return {
        User: `${String(spec.uid)}:${String(spec.gid)}`,
        CapDrop: [...spec.capabilitiesDrop],
        ...(spec.capabilitiesAdd.length > 0
            ? { CapAdd: [...spec.capabilitiesAdd] }
            : {}),
        SecurityOpt: spec.noNewPrivileges ? ['no-new-privileges:true'] : [],
        ReadonlyRootfs: spec.readOnlyRootfs,
        ...(spec.tmpfs.length === 0
            ? {}
            : {
                  Tmpfs: Object.fromEntries(
                      spec.tmpfs.map((entry) => [
                          entry.target,
                          tmpfsOptions(entry),
                      ])
                  ),
              }),
        PidsLimit: spec.pidsLimit,
        Memory: spec.memoryLimitBytes,
        MemorySwap: spec.memoryLimitBytes,
        NanoCpus: spec.nanoCpus,
        LogConfig: {
            Type: 'json-file',
            Config: {
                'max-size': spec.log.maxSize,
                'max-file': String(spec.log.maxFile),
            },
        },
        StorageOpt: {
            size: `${String(Math.max(1, Math.ceil(spec.storageLimitBytes / 1024 ** 3)))}g`,
        },
    }
}

// ─── Swarm ───────────────────────────────────────────────────────────────────

export type SwarmHardeningFields = {
    readonly user: string
    readonly readOnlyRootfs: boolean
    readonly capabilitiesDrop: string[]
    readonly capabilitiesAdd: string[]
}

export type HardeningApplication<T> = {
    readonly fields: T
    readonly unsupported: readonly string[]
}

/**
 * Swarm's ContainerSpec has no per-service securityOpt, log driver or tmpfs
 * creation path; those are reported as unsupported. The runner still applies
 * the expressible fields (non-root user, read-only rootfs, dropped caps).
 */
export function swarmHardeningSpec(
    spec: WorkloadHardeningSpec,
    options: { readonly socketGroups?: readonly number[] } = {}
): HardeningApplication<SwarmHardeningFields & { readonly groups?: string[] }> {
    const unsupported: string[] = []
    if (spec.noNewPrivileges) unsupported.push('no-new-privileges')
    if (spec.log.maxSize !== '' || spec.log.maxFile > 0)
        unsupported.push('bounded-log-config')
    if (spec.tmpfs.length > 0) unsupported.push('tmpfs')
    if (spec.storageLimitBytes > 0) unsupported.push('storage-opt')
    return {
        fields: {
            user: `${String(spec.uid)}:${String(spec.gid)}`,
            readOnlyRootfs: spec.readOnlyRootfs,
            capabilitiesDrop: [...spec.capabilitiesDrop],
            capabilitiesAdd: [...spec.capabilitiesAdd],
            ...(options.socketGroups !== undefined &&
            options.socketGroups.length > 0
                ? {
                      groups: options.socketGroups.map((gid) => String(gid)),
                  }
                : {}),
        },
        unsupported,
    }
}

// ─── Kubernetes ──────────────────────────────────────────────────────────────

export type KubernetesHardening = {
    readonly podSecurityContext: Record<string, unknown>
    readonly containerSecurityContext: Record<string, unknown>
    readonly resources: {
        readonly requests: Record<string, string>
        readonly limits: Record<string, string>
    }
    readonly tmpfsVolumes: readonly {
        readonly name: string
        readonly mountPath: string
    }[]
    readonly tmpfsVolumeSpecs: readonly Record<string, unknown>[]
    readonly unsupported: readonly string[]
}

export function kubernetesHardening(
    spec: WorkloadHardeningSpec,
    options: { readonly includeTmpfs?: boolean } = {}
): KubernetesHardening {
    const includeTmpfs = options.includeTmpfs ?? true
    const tmpfsEntries = includeTmpfs ? spec.tmpfs : []
    const tmpfsVolumes = tmpfsEntries.map((entry, index) => ({
        name: `deployer-tmp-${String(index)}`,
        mountPath: entry.target,
    }))
    const tmpfsVolumeSpecs = tmpfsEntries.map((entry, index) => ({
        name: `deployer-tmp-${String(index)}`,
        emptyDir: {
            medium: 'Memory',
            sizeLimit: `${String(Math.max(1, Math.ceil(entry.sizeBytes / 1024 ** 2)))}Mi`,
        },
    }))
    return {
        podSecurityContext: {
            runAsNonRoot: true,
            runAsUser: spec.uid,
            runAsGroup: spec.gid,
            fsGroup: spec.gid,
            seccompProfile: { type: spec.seccompProfile },
        },
        containerSecurityContext: {
            runAsNonRoot: true,
            runAsUser: spec.uid,
            runAsGroup: spec.gid,
            allowPrivilegeEscalation: false,
            readOnlyRootFilesystem: spec.readOnlyRootfs,
            capabilities: {
                drop: [...spec.capabilitiesDrop],
                ...(spec.capabilitiesAdd.length > 0
                    ? { add: [...spec.capabilitiesAdd] }
                    : {}),
            },
            seccompProfile: { type: spec.seccompProfile },
        },
        resources: {
            requests: { 'ephemeral-storage': gib(spec.storageLimitBytes) },
            limits: { 'ephemeral-storage': gib(spec.storageLimitBytes) },
        },
        tmpfsVolumes,
        tmpfsVolumeSpecs,
        unsupported: [],
    }
}

// ─── Nomad ───────────────────────────────────────────────────────────────────

export type NomadHardeningFields = {
    readonly dockerConfig: Record<string, unknown>
    readonly logConfig: {
        readonly MaxFiles: number
        readonly MaxFileSize: number
    }
    readonly unsupported: readonly string[]
}

/** Nomad Docker-driver task hardening fields and bounded task log config. */
export function nomadHardeningFields(
    spec: WorkloadHardeningSpec
): NomadHardeningFields {
    const unsupported: string[] = []
    if (spec.tmpfs.length > 0) unsupported.push('tmpfs')
    if (spec.storageLimitBytes > 0) unsupported.push('storage-opt')
    return {
        dockerConfig: {
            user: `${String(spec.uid)}:${String(spec.gid)}`,
            readonly_rootfs: spec.readOnlyRootfs,
            cap_drop: [...spec.capabilitiesDrop],
            ...(spec.capabilitiesAdd.length > 0
                ? { cap_add: [...spec.capabilitiesAdd] }
                : {}),
            ...(spec.noNewPrivileges
                ? { security_opt: ['no-new-privileges:true'] }
                : {}),
            pids_limit: spec.pidsLimit,
        },
        logConfig: {
            MaxFiles: spec.log.maxFile,
            MaxFileSize: logMaxSizeMb(spec.log.maxSize),
        },
        unsupported,
    }
}

// ─── Precondition gate ───────────────────────────────────────────────────────

export type HardeningPlatform =
    'docker' | 'swarm' | 'compose' | 'kubernetes' | 'nomad' | 'schedule'

/** Fields a target platform cannot express natively for this spec. */
export function hardeningUnsupported(
    platform: HardeningPlatform,
    spec: WorkloadHardeningSpec
): readonly string[] {
    if (
        platform === 'docker' ||
        platform === 'compose' ||
        platform === 'schedule'
    ) {
        return []
    }
    if (platform === 'swarm') return swarmHardeningSpec(spec).unsupported
    if (platform === 'kubernetes') {
        // Kubernetes log rotation is kubelet/container-runtime node config, not
        // a per-workload field; strict callers must treat it as a cluster
        // precondition rather than assuming the workload got bounded logs.
        return ['bounded-log-config']
    }
    return nomadHardeningFields(spec).unsupported
}

/**
 * Refuse with typed FAILED_PRECONDITION when a required hardening field cannot
 * be expressed by the platform. With `strict: false` (the runner default) the
 * caller gets the unsupported list and must not claim those guarantees.
 */
export function assertHardeningExpressible(
    platform: HardeningPlatform,
    spec: WorkloadHardeningSpec,
    options: { readonly requireAll?: boolean } = {}
): void {
    const unsupported = hardeningUnsupported(platform, spec)
    if (unsupported.length === 0) return
    if (options.requireAll === true || spec.strict) {
        throw failedPrecondition(
            `platform '${platform}' cannot express required workload hardening: ${unsupported.join(', ')}; use docker/compose/kubernetes with explicit door configuration or relax the policy deliberately`
        )
    }
}

// ─── NetworkPolicy + PDB templates ───────────────────────────────────────────

export function buildKubernetesNetworkPolicy(input: {
    readonly name: string
    readonly namespace: string
    readonly labels: Readonly<Record<string, string>>
    readonly selector: Readonly<Record<string, string>>
    readonly port: number
}): Record<string, unknown> {
    return {
        apiVersion: 'networking.k8s.io/v1',
        kind: 'NetworkPolicy',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels: input.labels,
        },
        spec: {
            podSelector: { matchLabels: input.selector },
            policyTypes: ['Ingress', 'Egress'],
            ingress: [
                {
                    ports: [
                        {
                            protocol: 'TCP',
                            port: input.port,
                        },
                    ],
                },
            ],
            egress: [
                // DNS is the only default egress the platform can assume; a
                // workload that needs more gets an explicit policy from the
                // operator instead of an unrestricted default.
                {
                    to: [
                        {
                            namespaceSelector: {
                                matchLabels: {
                                    'kubernetes.io/metadata.name':
                                        'kube-system',
                                },
                            },
                        },
                    ],
                    ports: [
                        { protocol: 'UDP', port: 53 },
                        { protocol: 'TCP', port: 53 },
                    ],
                },
            ],
        },
    }
}

export function buildKubernetesPodDisruptionBudget(input: {
    readonly name: string
    readonly namespace: string
    readonly labels: Readonly<Record<string, string>>
    readonly selector: Readonly<Record<string, string>>
    readonly minAvailable?: number
}): Record<string, unknown> {
    const minAvailable = Math.max(0, Math.trunc(input.minAvailable ?? 1))
    return {
        apiVersion: 'policy/v1',
        kind: 'PodDisruptionBudget',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels: input.labels,
        },
        spec: {
            minAvailable,
            selector: { matchLabels: input.selector },
        },
    }
}

/** Format a Docker HostConfig Tmpfs map entry for tests/tooling. */
export function hardeningTmpfsMap(
    spec: WorkloadHardeningSpec
): Record<string, string> {
    return Object.fromEntries(
        spec.tmpfs.map((entry) => [entry.target, tmpfsOptions(entry)])
    )
}

export { mb as _formatMbForTests }
