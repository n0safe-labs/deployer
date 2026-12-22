import { RUNTIME_PROCESS_HARDENING_MANUAL_PATH } from '@deployer/runtime-app-contracts'
import type {
    RuntimeSidecar,
    RuntimeSidecarHealth,
    RuntimeSidecarLogLine,
    RuntimeSidecarReadiness,
    RuntimeSidecarRestartPolicy,
} from '@deployer/runtime-app-contracts/modules/sidecars/index'

import {
    RUNTIME_APP_PROCESS_DEFAULT_POLICY,
    RUNTIME_PROCESS_DEFAULT_DISK_BYTES,
    compareProcessLogPositions,
    decodeProcessLogCursor,
    encodeProcessLogCursor,
    redactProcessOutput,
    sha256Hex,
    splitDigestImage,
    type RuntimeAppProcessPolicy,
} from './runtime-app.g04.rules'
import {
    normalizeHardeningPolicy,
    type ProcessHardeningPolicy,
} from './runtime-app.process-hardening'

export const RUNTIME_SIDECAR_NAME_MAX_LENGTH = 63
export const RUNTIME_SIDECAR_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/
export const RUNTIME_SIDECAR_COMMAND_MAX_ARGS = 64
export const RUNTIME_SIDECAR_COMMAND_MAX_ARG_LENGTH = 4096
export const RUNTIME_SIDECAR_COMMAND_MAX_TOTAL_BYTES = 32_768
export const RUNTIME_SIDECAR_ENV_MAX_ENTRIES = 64
export const RUNTIME_SIDECAR_ENV_KEY_MAX_LENGTH = 128
export const RUNTIME_SIDECAR_ENV_VALUE_MAX_LENGTH = 4096
export const RUNTIME_SIDECAR_ENV_REFS_MAX = 32
export const RUNTIME_SIDECAR_ENV_REF_SECRET_MAX_LENGTH = 512
export const RUNTIME_SIDECAR_PORTS_MAX = 16
export const RUNTIME_SIDECAR_VOLUMES_MAX = 8
export const RUNTIME_SIDECAR_VOLUME_NAME_MAX_LENGTH = 128
export const RUNTIME_SIDECAR_VOLUME_PATH_MAX_LENGTH = 1024
export const RUNTIME_SIDECAR_VOLUME_MAX_SIZE_BYTES = 10 * 1024 * 1024 * 1024
export const RUNTIME_SIDECAR_VOLUMES_TOTAL_MAX_BYTES = 16 * 1024 * 1024 * 1024
export const RUNTIME_SIDECAR_READINESS_PATH_MAX_LENGTH = 1024

export const RUNTIME_SIDECAR_DEFAULT_PIDS_LIMIT = 128
export const RUNTIME_SIDECAR_MAX_PIDS_LIMIT = 512
export const RUNTIME_SIDECAR_DEFAULT_MEMORY_BYTES = 256 * 1024 * 1024
export const RUNTIME_SIDECAR_DEFAULT_NANO_CPUS = 500_000_000
export const RUNTIME_SIDECAR_MAX_DISK_BYTES = 5 * 1024 * 1024 * 1024
export const RUNTIME_SIDECAR_DEFAULT_DISK_BYTES =
    RUNTIME_PROCESS_DEFAULT_DISK_BYTES
export const RUNTIME_SIDECAR_DEFAULT_RESTART_POLICY: RuntimeSidecarRestartPolicy =
    'no'
export const RUNTIME_SIDECAR_RESTART_POLICIES: readonly RuntimeSidecarRestartPolicy[] =
    ['no', 'on_failure', 'always']

export const RUNTIME_SIDECAR_TTL_MIN_SECONDS = 60
export const RUNTIME_SIDECAR_TTL_MAX_SECONDS = 86_400
export const RUNTIME_SIDECAR_TTL_DEFAULT_SECONDS = 3600
export const RUNTIME_SIDECAR_DEFAULT_MAX_PER_WORKLOAD = 4
export const RUNTIME_SIDECAR_MAX_PER_WORKLOAD_HARD_CAP = 16
export const RUNTIME_SIDECAR_DEFAULT_CREATE_RATE_LIMIT_PER_MINUTE = 10
export const RUNTIME_SIDECAR_CREATE_RATE_WINDOW_MS = 60_000
export const RUNTIME_SIDECAR_DEPENDENCY = 'process-policy'
export const RUNTIME_SIDECAR_STATUSES = [
    'starting',
    'running',
    'stopped',
    'failed',
    'removed',
] as const

export type RuntimeAppSidecarStatus = (typeof RUNTIME_SIDECAR_STATUSES)[number]

export type RuntimeAppSidecarsConfig = {
    readonly maxSidecarsPerWorkload: number
    readonly createRateLimitPerMinute: number
}

function parseBoundedInt(
    raw: string | undefined,
    min: number,
    max: number
): number | null {
    if (typeof raw !== 'string') return null
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) return null
    const value = Number(trimmed)
    if (!Number.isSafeInteger(value) || value < min || value > max) return null
    return value
}

export function resolveRuntimeAppSidecarsConfig(
    env: Record<string, string | undefined> = process.env
): RuntimeAppSidecarsConfig {
    return {
        maxSidecarsPerWorkload:
            parseBoundedInt(
                env.RUNTIME_APP_SIDECAR_MAX_PER_WORKLOAD,
                1,
                RUNTIME_SIDECAR_MAX_PER_WORKLOAD_HARD_CAP
            ) ?? RUNTIME_SIDECAR_DEFAULT_MAX_PER_WORKLOAD,
        createRateLimitPerMinute:
            parseBoundedInt(
                env.RUNTIME_APP_SIDECAR_CREATE_RATE_LIMIT_PER_MINUTE,
                1,
                120
            ) ?? RUNTIME_SIDECAR_DEFAULT_CREATE_RATE_LIMIT_PER_MINUTE,
    }
}

export type SidecarEnvRef = {
    readonly name: string
    readonly secretRef: string
}

export type SidecarPort = {
    readonly port: number
    readonly protocol: 'tcp' | 'udp'
}

export type SidecarVolume = {
    readonly name: string
    readonly mountPath: string
    readonly sizeBytes?: number
}

export type SidecarResources = {
    readonly pidsLimit: number
    readonly memoryBytes: number
    readonly nanoCpus: number
    readonly diskBytes: number
}

export type SidecarReadiness = RuntimeSidecarReadiness

export type NormalizedSidecarHardening = {
    readonly runAsUid: number
    readonly runAsGid: number
    readonly privileged: boolean
    readonly capabilitiesDrop: string[]
    readonly capabilitiesAdd: string[]
    readonly readonlyRootfs: boolean
    readonly noNewPrivileges: boolean
    readonly seccompProfile: string
}

export type NormalizedSidecarSpec = {
    readonly env: Record<string, string>
    readonly envRefs: SidecarEnvRef[]
    readonly ports: SidecarPort[]
    readonly volumes: SidecarVolume[]
    readonly resources: SidecarResources
    readonly hardening: NormalizedSidecarHardening
    readonly readiness?: RuntimeSidecarReadiness
    readonly restartPolicy: RuntimeSidecarRestartPolicy
    readonly ttlSeconds: number
}

export type ValidatedSidecarSpec = {
    readonly requestedName: string | null
    readonly image: string
    readonly imageDigest: string
    readonly command: string[]
    readonly spec: NormalizedSidecarSpec
}

export type RuntimeAppSidecarRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string
    readonly parentProcessId: string | null
    readonly name: string
    readonly image: string
    readonly imageDigest: string
    readonly command: string[]
    readonly spec: Record<string, unknown>
    readonly ownershipLabels: Record<string, string>
    readonly status: RuntimeAppSidecarStatus
    readonly containerId: string | null
    readonly exitCode: number | null
    readonly restartCount: number
    readonly pidsLimit: number
    readonly memoryBytes: number
    readonly nanoCpus: number
    readonly diskBytes: number
    readonly expiresAt: Date | null
    readonly stoppedAt: Date | null
    readonly removedAt: Date | null
    readonly lastError: string | null
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppSidecarInsert = RuntimeAppSidecarRecord

export type RuntimeAppSidecarPatch = Partial<
    Pick<
        RuntimeAppSidecarRecord,
        | 'spec'
        | 'ownershipLabels'
        | 'status'
        | 'containerId'
        | 'exitCode'
        | 'restartCount'
        | 'pidsLimit'
        | 'memoryBytes'
        | 'nanoCpus'
        | 'diskBytes'
        | 'expiresAt'
        | 'stoppedAt'
        | 'removedAt'
        | 'lastError'
        | 'updatedAt'
    >
>

export type SidecarCreateInputLike = {
    readonly name?: string
    readonly parentProcessId?: string
    readonly image?: string
    readonly command?: readonly string[]
    readonly env?: Record<string, string>
    readonly envRefs?: readonly {
        readonly name?: string
        readonly secretRef?: string
    }[]
    readonly ports?: readonly {
        readonly containerPort?: number
        readonly port?: number
        readonly protocol?: string
        readonly hostPort?: number
        readonly hostIP?: string
        readonly publishedPort?: number
        readonly bind?: unknown
    }[]
    readonly volumes?: readonly {
        readonly name?: string
        readonly mountPath?: string
        readonly sizeBytes?: number
        readonly source?: string
        readonly hostPath?: string
        readonly hostSource?: string
        readonly type?: string
    }[]
    readonly resources?: {
        readonly pidsLimit?: number
        readonly memoryBytes?: number
        readonly nanoCpus?: number
        readonly diskBytes?: number
    }
    readonly hardening?: Record<string, unknown>
    readonly readiness?: {
        readonly httpGet?: {
            readonly path?: string
            readonly port?: number
        }
        readonly tcpSocket?: {
            readonly port?: number
        }
        readonly initialDelaySeconds?: number
        readonly timeoutSeconds?: number
        readonly failureThreshold?: number
    }
    readonly restartPolicy?: string
    readonly ttlSeconds?: number
}

export type SidecarValidationOptions = {
    readonly parent?: { readonly status?: string } | null
    readonly policy?: Partial<
        Pick<RuntimeAppProcessPolicy, 'maxCpuNano' | 'maxMemoryBytes'>
    > | null
    readonly hardeningPolicy?: Partial<ProcessHardeningPolicy> | null
    readonly now?: Date
}

export type SidecarValidationResult =
    | {
          readonly ok: true
          readonly requestedName: string | null
          readonly image: string
          readonly imageDigest: string
          readonly command: string[]
          readonly spec: NormalizedSidecarSpec
          readonly resources: SidecarResources
          readonly hardening: ProcessHardeningPolicy
          readonly expiresAt: Date
      }
    | {
          readonly ok: false
          readonly kind: 'invalid' | 'precondition'
          readonly reason: string
          readonly message: string
          readonly details: Record<string, unknown>
      }

export type SidecarValidationFailure = Extract<
    SidecarValidationResult,
    { readonly ok: false }
>

function invalid(reason: string, message: string): SidecarValidationFailure {
    return {
        ok: false,
        kind: 'invalid',
        reason,
        message,
        details: { field: reason },
    }
}

function precondition(
    reason: string,
    message: string,
    details: Record<string, unknown>
): SidecarValidationFailure {
    return { ok: false, kind: 'precondition', reason, message, details }
}

function hardeningFailure(
    reason: string,
    field: string,
    message: string
): SidecarValidationResult {
    return precondition(reason, message, {
        field,
        dependency: RUNTIME_SIDECAR_DEPENDENCY,
        manualPath: RUNTIME_PROCESS_HARDENING_MANUAL_PATH,
    })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateEnvName(name: unknown): string | null {
    if (typeof name !== 'string') return null
    if (name.length < 1 || name.length > RUNTIME_SIDECAR_ENV_KEY_MAX_LENGTH) {
        return null
    }
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : null
}

function validateHardeningRequest(
    requested: unknown
): SidecarValidationResult | null {
    if (requested === undefined || requested === null) return null
    if (!isPlainRecord(requested)) {
        return invalid(
            'invalid_hardening',
            'Hardening policy must be an object'
        )
    }
    const runAsUid = requested.runAsUid
    if (runAsUid !== undefined) {
        if (
            typeof runAsUid !== 'number' ||
            !Number.isInteger(runAsUid) ||
            runAsUid <= 0
        ) {
            return hardeningFailure(
                'run_as_root_forbidden',
                'runAsUid',
                'Sidecar hardening must use a non-root numeric uid'
            )
        }
    }
    const runAsGid = requested.runAsGid
    if (runAsGid !== undefined) {
        if (
            typeof runAsGid !== 'number' ||
            !Number.isInteger(runAsGid) ||
            runAsGid <= 0
        ) {
            return hardeningFailure(
                'run_as_root_forbidden',
                'runAsGid',
                'Sidecar hardening must use a non-root numeric gid'
            )
        }
    }
    if (requested.privileged === true) {
        return hardeningFailure(
            'privileged_forbidden',
            'privileged',
            'Sidecar hardening must not enable privileged mode'
        )
    }
    if (requested.capabilitiesAdd !== undefined) {
        if (
            !Array.isArray(requested.capabilitiesAdd) ||
            requested.capabilitiesAdd.length > 0
        ) {
            return hardeningFailure(
                'capabilities_add_forbidden',
                'capabilitiesAdd',
                'Sidecar hardening must not add Linux capabilities'
            )
        }
    }
    if (requested.capabilitiesDrop !== undefined) {
        if (
            !Array.isArray(requested.capabilitiesDrop) ||
            !requested.capabilitiesDrop.includes('ALL')
        ) {
            return hardeningFailure(
                'capabilities_drop_required',
                'capabilitiesDrop',
                'Sidecar hardening must drop ALL Linux capabilities'
            )
        }
    }
    if (requested.readonlyRootfs === false) {
        return hardeningFailure(
            'readonly_rootfs_required',
            'readonlyRootfs',
            'Sidecar hardening must keep the root filesystem read-only'
        )
    }
    if (requested.noNewPrivileges === false) {
        return hardeningFailure(
            'no_new_privileges_required',
            'noNewPrivileges',
            'Sidecar hardening must enable no-new-privileges'
        )
    }
    if (
        requested.seccompProfile !== undefined &&
        requested.seccompProfile !== 'RuntimeDefault'
    ) {
        return hardeningFailure(
            'seccomp_profile_unsupported',
            'seccompProfile',
            'Sidecar hardening must use the RuntimeDefault seccomp profile'
        )
    }
    return null
}

function validateMountPath(path: unknown): string | null {
    if (typeof path !== 'string') return null
    if (
        path.length < 2 ||
        path.length > RUNTIME_SIDECAR_VOLUME_PATH_MAX_LENGTH ||
        !path.startsWith('/')
    ) {
        return null
    }
    if (path.includes('\0') || path.includes('..')) return null
    const lower = path.toLowerCase()
    if (lower.includes('docker.sock')) return null
    if (
        lower === '/proc' ||
        lower.startsWith('/proc/') ||
        lower === '/sys' ||
        lower.startsWith('/sys/') ||
        lower === '/dev' ||
        lower.startsWith('/dev/')
    ) {
        return null
    }
    const segments = path.split('/').filter((segment) => segment.length > 0)
    if (segments.length === 0) return null
    return `/${segments.join('/')}`
}

function validateReadiness(
    value: unknown
):
    | { readonly ok: true; readonly readiness: SidecarReadiness | undefined }
    | SidecarValidationFailure {
    if (value === undefined || value === null) {
        return { ok: true, readiness: undefined }
    }
    if (!isPlainRecord(value)) {
        return invalid('invalid_readiness', 'Readiness probe must be an object')
    }
    const readiness: {
        httpGet?: { path: string; port: number }
        tcpSocket?: { port: number }
        initialDelaySeconds?: number
        timeoutSeconds?: number
        failureThreshold?: number
    } = {}
    if (value.httpGet !== undefined) {
        if (!isPlainRecord(value.httpGet)) {
            return invalid(
                'invalid_readiness',
                'Readiness httpGet must be an object'
            )
        }
        const port = value.httpGet.port
        const path = value.httpGet.path
        if (
            typeof port !== 'number' ||
            !Number.isInteger(port) ||
            port < 1 ||
            port > 65535
        ) {
            return invalid(
                'invalid_readiness',
                'Readiness port must be an integer between 1 and 65535'
            )
        }
        if (
            typeof path !== 'string' ||
            path.length < 1 ||
            path.length > RUNTIME_SIDECAR_READINESS_PATH_MAX_LENGTH ||
            !path.startsWith('/') ||
            /\s/.test(path) ||
            path.includes('..') ||
            path.includes('\0')
        ) {
            return invalid(
                'invalid_readiness',
                'Readiness path must be an absolute bounded path without traversal'
            )
        }
        readiness.httpGet = { path, port }
    }
    if (value.tcpSocket !== undefined) {
        if (!isPlainRecord(value.tcpSocket)) {
            return invalid(
                'invalid_readiness',
                'Readiness tcpSocket must be an object'
            )
        }
        const port = value.tcpSocket.port
        if (
            typeof port !== 'number' ||
            !Number.isInteger(port) ||
            port < 1 ||
            port > 65535
        ) {
            return invalid(
                'invalid_readiness',
                'Readiness tcpSocket port must be an integer between 1 and 65535'
            )
        }
        readiness.tcpSocket = { port }
    }
    if (readiness.httpGet === undefined && readiness.tcpSocket === undefined) {
        return invalid(
            'invalid_readiness',
            'Readiness probe requires httpGet or tcpSocket'
        )
    }
    if (value.initialDelaySeconds !== undefined) {
        if (
            typeof value.initialDelaySeconds !== 'number' ||
            !Number.isInteger(value.initialDelaySeconds) ||
            value.initialDelaySeconds < 0 ||
            value.initialDelaySeconds > 3600
        ) {
            return invalid(
                'invalid_readiness',
                'Readiness initialDelaySeconds must be a bounded integer'
            )
        }
        readiness.initialDelaySeconds = value.initialDelaySeconds
    }
    if (value.timeoutSeconds !== undefined) {
        if (
            typeof value.timeoutSeconds !== 'number' ||
            !Number.isInteger(value.timeoutSeconds) ||
            value.timeoutSeconds < 1 ||
            value.timeoutSeconds > 300
        ) {
            return invalid(
                'invalid_readiness',
                'Readiness timeoutSeconds must be a bounded positive integer'
            )
        }
        readiness.timeoutSeconds = value.timeoutSeconds
    }
    if (value.failureThreshold !== undefined) {
        if (
            typeof value.failureThreshold !== 'number' ||
            !Number.isInteger(value.failureThreshold) ||
            value.failureThreshold < 1 ||
            value.failureThreshold > 100
        ) {
            return invalid(
                'invalid_readiness',
                'Readiness failureThreshold must be a bounded positive integer'
            )
        }
        readiness.failureThreshold = value.failureThreshold
    }
    return { ok: true, readiness }
}

export function validateSidecarCreate(
    input: unknown,
    options: SidecarValidationOptions = {}
): SidecarValidationResult {
    if (!isPlainRecord(input)) {
        return invalid(
            'invalid_argument',
            'Sidecar create input must be an object'
        )
    }
    const body = input as SidecarCreateInputLike
    if (
        options.parent !== undefined &&
        options.parent !== null &&
        options.parent.status === 'removed'
    ) {
        return precondition(
            'parent_process_removed',
            'Parent process has been removed',
            { field: 'parentProcessId' }
        )
    }
    let requestedName: string | null = null
    if (body.name !== undefined) {
        if (
            typeof body.name !== 'string' ||
            body.name.length < 1 ||
            body.name.length > RUNTIME_SIDECAR_NAME_MAX_LENGTH ||
            !RUNTIME_SIDECAR_NAME_PATTERN.test(body.name)
        ) {
            return invalid(
                'invalid_sidecar_name',
                'Sidecar name must match lowercase [a-z0-9][a-z0-9-]* and be at most 63 characters'
            )
        }
        requestedName = body.name
    }
    if (typeof body.image !== 'string') {
        return invalid(
            'invalid_image_digest',
            'Sidecar image must be pinned by sha256 digest'
        )
    }
    const digest = splitDigestImage(body.image)
    if (digest === null) {
        return invalid(
            'invalid_image_digest',
            'Sidecar image must be pinned by sha256 digest'
        )
    }
    if (!Array.isArray(body.command) || body.command.length === 0) {
        return invalid('invalid_command', 'Sidecar command must not be empty')
    }
    if (body.command.length > RUNTIME_SIDECAR_COMMAND_MAX_ARGS) {
        return invalid(
            'invalid_command',
            `Sidecar command must have at most ${String(RUNTIME_SIDECAR_COMMAND_MAX_ARGS)} arguments`
        )
    }
    const command: string[] = []
    let commandBytes = 0
    for (const arg of body.command) {
        if (
            typeof arg !== 'string' ||
            arg.length === 0 ||
            arg.length > RUNTIME_SIDECAR_COMMAND_MAX_ARG_LENGTH ||
            arg.includes('\0')
        ) {
            return invalid(
                'invalid_command',
                'Sidecar command arguments must be bounded non-empty strings'
            )
        }
        commandBytes += Buffer.byteLength(arg, 'utf8')
        command.push(arg)
    }
    if (commandBytes > RUNTIME_SIDECAR_COMMAND_MAX_TOTAL_BYTES) {
        return invalid(
            'invalid_command',
            'Sidecar command exceeds the total size bound'
        )
    }
    const env: Record<string, string> = {}
    if (body.env !== undefined) {
        if (!isPlainRecord(body.env)) {
            return invalid('invalid_env', 'Sidecar env must be an object')
        }
        const entries = Object.entries(body.env)
        if (entries.length > RUNTIME_SIDECAR_ENV_MAX_ENTRIES) {
            return invalid(
                'invalid_env',
                `Sidecar env must have at most ${String(RUNTIME_SIDECAR_ENV_MAX_ENTRIES)} entries`
            )
        }
        for (const [key, value] of entries) {
            if (validateEnvName(key) === null) {
                return invalid(
                    'invalid_env',
                    'Sidecar env names must be valid environment names'
                )
            }
            if (
                typeof value !== 'string' ||
                value.length > RUNTIME_SIDECAR_ENV_VALUE_MAX_LENGTH ||
                value.includes('\0')
            ) {
                return invalid(
                    'invalid_env',
                    'Sidecar env values must be bounded strings'
                )
            }
            env[key] = value
        }
    }
    const envRefs: SidecarEnvRef[] = []
    if (body.envRefs !== undefined) {
        if (!Array.isArray(body.envRefs)) {
            return invalid(
                'invalid_env_ref',
                'Sidecar envRefs must be an array'
            )
        }
        if (body.envRefs.length > RUNTIME_SIDECAR_ENV_REFS_MAX) {
            return invalid(
                'invalid_env_ref',
                `Sidecar envRefs must have at most ${String(RUNTIME_SIDECAR_ENV_REFS_MAX)} entries`
            )
        }
        const seenNames = new Set<string>(Object.keys(env))
        for (const ref of body.envRefs) {
            if (!isPlainRecord(ref)) {
                return invalid(
                    'invalid_env_ref',
                    'Sidecar envRef must be an object'
                )
            }
            const name = validateEnvName(ref.name)
            if (name === null) {
                return invalid(
                    'invalid_env_ref',
                    'Sidecar envRef name must be a valid environment name'
                )
            }
            if (seenNames.has(name)) {
                return invalid(
                    'invalid_env_ref',
                    'Sidecar envRef names must be unique and not shadow literal env'
                )
            }
            const secretRef =
                typeof ref.secretRef === 'string' ? ref.secretRef.trim() : ''
            if (
                secretRef.length < 1 ||
                secretRef.length > RUNTIME_SIDECAR_ENV_REF_SECRET_MAX_LENGTH ||
                /\s/.test(secretRef) ||
                secretRef.includes('\0')
            ) {
                return invalid(
                    'invalid_env_ref',
                    'Sidecar envRef secretRef must be a bounded reference'
                )
            }
            seenNames.add(name)
            envRefs.push({ name, secretRef })
        }
    }
    const ports: SidecarPort[] = []
    if (body.ports !== undefined) {
        if (!Array.isArray(body.ports)) {
            return invalid('invalid_port', 'Sidecar ports must be an array')
        }
        if (body.ports.length > RUNTIME_SIDECAR_PORTS_MAX) {
            return invalid(
                'invalid_port',
                `Sidecar ports must have at most ${String(RUNTIME_SIDECAR_PORTS_MAX)} entries`
            )
        }
        for (const entry of body.ports) {
            if (!isPlainRecord(entry)) {
                return invalid(
                    'invalid_port',
                    'Sidecar port entry must be an object'
                )
            }
            if (
                entry.hostPort !== undefined ||
                entry.hostIP !== undefined ||
                entry.publishedPort !== undefined ||
                entry.bind !== undefined
            ) {
                return invalid(
                    'host_port_forbidden',
                    'Sidecar ports must not bind host ports'
                )
            }
            const rawPort = entry.containerPort ?? entry.port
            if (
                typeof rawPort !== 'number' ||
                !Number.isInteger(rawPort) ||
                rawPort < 1 ||
                rawPort > 65535
            ) {
                return invalid(
                    'invalid_port',
                    'Sidecar container ports must be integers between 1 and 65535'
                )
            }
            const protocolRaw = entry.protocol ?? 'tcp'
            if (protocolRaw !== 'tcp' && protocolRaw !== 'udp') {
                return invalid(
                    'invalid_port',
                    'Sidecar port protocol must be tcp or udp'
                )
            }
            ports.push({ port: rawPort, protocol: protocolRaw })
        }
    }
    const volumes: SidecarVolume[] = []
    if (body.volumes !== undefined) {
        if (!Array.isArray(body.volumes)) {
            return invalid('invalid_volume', 'Sidecar volumes must be an array')
        }
        if (body.volumes.length > RUNTIME_SIDECAR_VOLUMES_MAX) {
            return invalid(
                'invalid_volume',
                `Sidecar volumes must have at most ${String(RUNTIME_SIDECAR_VOLUMES_MAX)} entries`
            )
        }
        const seenNames = new Set<string>()
        const seenPaths = new Set<string>()
        let totalBytes = 0
        for (const rawVolume of body.volumes) {
            if (!isPlainRecord(rawVolume)) {
                return invalid(
                    'invalid_volume',
                    'Sidecar volume entry must be an object'
                )
            }
            if (
                rawVolume.source !== undefined ||
                rawVolume.hostPath !== undefined ||
                rawVolume.hostSource !== undefined ||
                rawVolume.type !== undefined
            ) {
                return invalid(
                    'volume_host_source_forbidden',
                    'Sidecar volumes must not use host paths or host sources'
                )
            }
            if (
                typeof rawVolume.name !== 'string' ||
                rawVolume.name.length < 1 ||
                rawVolume.name.length >
                    RUNTIME_SIDECAR_VOLUME_NAME_MAX_LENGTH ||
                !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(rawVolume.name)
            ) {
                return invalid(
                    'invalid_volume',
                    'Sidecar volume name must be a bounded identifier'
                )
            }
            if (seenNames.has(rawVolume.name)) {
                return invalid(
                    'invalid_volume',
                    'Sidecar volume names must be unique'
                )
            }
            seenNames.add(rawVolume.name)
            const mountPath = validateMountPath(rawVolume.mountPath)
            if (mountPath === null) {
                return invalid(
                    'invalid_volume',
                    'Sidecar volume mountPath must be an absolute bounded path without traversal, host paths or docker.sock'
                )
            }
            if (seenPaths.has(mountPath)) {
                return invalid(
                    'invalid_volume',
                    'Sidecar volume mount paths must be unique'
                )
            }
            seenPaths.add(mountPath)
            let sizeBytes: number | undefined
            if (rawVolume.sizeBytes !== undefined) {
                if (
                    typeof rawVolume.sizeBytes !== 'number' ||
                    !Number.isInteger(rawVolume.sizeBytes) ||
                    rawVolume.sizeBytes < 1 ||
                    rawVolume.sizeBytes > RUNTIME_SIDECAR_VOLUME_MAX_SIZE_BYTES
                ) {
                    return invalid(
                        'invalid_volume',
                        'Sidecar volume sizeBytes must be a positive bounded integer'
                    )
                }
                sizeBytes = rawVolume.sizeBytes
                totalBytes += sizeBytes
            }
            volumes.push(
                sizeBytes === undefined
                    ? { name: rawVolume.name, mountPath }
                    : { name: rawVolume.name, mountPath, sizeBytes }
            )
        }
        if (totalBytes > RUNTIME_SIDECAR_VOLUMES_TOTAL_MAX_BYTES) {
            return invalid(
                'invalid_volume',
                'Sidecar volume total size exceeds the bound'
            )
        }
    }
    const basePolicy = {
        maxCpuNano:
            options.policy?.maxCpuNano ??
            RUNTIME_APP_PROCESS_DEFAULT_POLICY.maxCpuNano,
        maxMemoryBytes:
            options.policy?.maxMemoryBytes ??
            RUNTIME_APP_PROCESS_DEFAULT_POLICY.maxMemoryBytes,
    }
    const resourcesInput = body.resources
    if (resourcesInput !== undefined && !isPlainRecord(resourcesInput)) {
        return invalid(
            'invalid_resources',
            'Sidecar resources must be an object'
        )
    }
    const rawPidsLimit = resourcesInput?.pidsLimit
    if (
        rawPidsLimit !== undefined &&
        (typeof rawPidsLimit !== 'number' ||
            !Number.isInteger(rawPidsLimit) ||
            rawPidsLimit < 1)
    ) {
        return invalid(
            'invalid_resources',
            'Sidecar pidsLimit must be a positive integer'
        )
    }
    if (
        rawPidsLimit === undefined
            ? RUNTIME_SIDECAR_DEFAULT_PIDS_LIMIT >
              RUNTIME_SIDECAR_MAX_PIDS_LIMIT
            : rawPidsLimit > RUNTIME_SIDECAR_MAX_PIDS_LIMIT
    ) {
        return precondition(
            'resource_limit_exceeded',
            'Sidecar pidsLimit exceeds the runtime hard cap',
            {
                field: 'resources.pidsLimit',
                limit: RUNTIME_SIDECAR_MAX_PIDS_LIMIT,
                requested: rawPidsLimit,
                dependency: RUNTIME_SIDECAR_DEPENDENCY,
                manualPath: RUNTIME_PROCESS_HARDENING_MANUAL_PATH,
            }
        )
    }
    const pidsLimit =
        rawPidsLimit === undefined
            ? RUNTIME_SIDECAR_DEFAULT_PIDS_LIMIT
            : rawPidsLimit
    const rawMemoryBytes = resourcesInput?.memoryBytes
    if (
        rawMemoryBytes !== undefined &&
        (typeof rawMemoryBytes !== 'number' ||
            !Number.isInteger(rawMemoryBytes) ||
            rawMemoryBytes < 1)
    ) {
        return invalid(
            'invalid_resources',
            'Sidecar memoryBytes must be a positive integer'
        )
    }
    if (
        rawMemoryBytes !== undefined &&
        rawMemoryBytes > basePolicy.maxMemoryBytes
    ) {
        return precondition(
            'resource_limit_exceeded',
            'Sidecar memoryBytes exceeds the workload process policy limit',
            {
                field: 'resources.memoryBytes',
                limit: basePolicy.maxMemoryBytes,
                requested: rawMemoryBytes,
                dependency: RUNTIME_SIDECAR_DEPENDENCY,
                manualPath: RUNTIME_PROCESS_HARDENING_MANUAL_PATH,
            }
        )
    }
    const memoryBytes =
        rawMemoryBytes === undefined
            ? Math.min(
                  RUNTIME_SIDECAR_DEFAULT_MEMORY_BYTES,
                  basePolicy.maxMemoryBytes
              )
            : rawMemoryBytes
    const rawNanoCpus = resourcesInput?.nanoCpus
    if (
        rawNanoCpus !== undefined &&
        (typeof rawNanoCpus !== 'number' ||
            !Number.isInteger(rawNanoCpus) ||
            rawNanoCpus < 1)
    ) {
        return invalid(
            'invalid_resources',
            'Sidecar nanoCpus must be a positive integer'
        )
    }
    if (rawNanoCpus !== undefined && rawNanoCpus > basePolicy.maxCpuNano) {
        return precondition(
            'resource_limit_exceeded',
            'Sidecar nanoCpus exceeds the workload process policy limit',
            {
                field: 'resources.nanoCpus',
                limit: basePolicy.maxCpuNano,
                requested: rawNanoCpus,
                dependency: RUNTIME_SIDECAR_DEPENDENCY,
                manualPath: RUNTIME_PROCESS_HARDENING_MANUAL_PATH,
            }
        )
    }
    const nanoCpus =
        rawNanoCpus === undefined
            ? Math.min(RUNTIME_SIDECAR_DEFAULT_NANO_CPUS, basePolicy.maxCpuNano)
            : rawNanoCpus
    const rawDiskBytes = resourcesInput?.diskBytes
    if (
        rawDiskBytes !== undefined &&
        (typeof rawDiskBytes !== 'number' ||
            !Number.isInteger(rawDiskBytes) ||
            rawDiskBytes < 1)
    ) {
        return invalid(
            'invalid_resources',
            'Sidecar diskBytes must be a positive integer'
        )
    }
    if (
        rawDiskBytes !== undefined &&
        rawDiskBytes > RUNTIME_SIDECAR_MAX_DISK_BYTES
    ) {
        return precondition(
            'resource_limit_exceeded',
            'Sidecar diskBytes exceeds the runtime hard cap',
            {
                field: 'resources.diskBytes',
                limit: RUNTIME_SIDECAR_MAX_DISK_BYTES,
                requested: rawDiskBytes,
                dependency: RUNTIME_SIDECAR_DEPENDENCY,
                manualPath: RUNTIME_PROCESS_HARDENING_MANUAL_PATH,
            }
        )
    }
    const diskBytes =
        rawDiskBytes === undefined
            ? RUNTIME_SIDECAR_DEFAULT_DISK_BYTES
            : rawDiskBytes
    const hardeningRejection = validateHardeningRequest(body.hardening)
    if (hardeningRejection !== null) return hardeningRejection
    const hardening = normalizeHardeningPolicy(options.hardeningPolicy ?? null)
    if (
        hardening.runAsUid <= 0 ||
        hardening.runAsGid <= 0 ||
        hardening.privileged ||
        hardening.capabilitiesAdd.length > 0 ||
        !hardening.capabilitiesDrop.includes('ALL') ||
        !hardening.readonlyRootfs ||
        !hardening.noNewPrivileges ||
        hardening.seccompProfile !== 'RuntimeDefault'
    ) {
        return hardeningFailure(
            'hardening_policy_invalid',
            'hardeningPolicy',
            'Persisted workload hardening policy is weakened'
        )
    }
    const readinessResult = validateReadiness(body.readiness)
    if (!readinessResult.ok) {
        return readinessResult
    }
    const readiness = readinessResult.readiness
    let restartPolicy: RuntimeSidecarRestartPolicy =
        RUNTIME_SIDECAR_DEFAULT_RESTART_POLICY
    if (body.restartPolicy !== undefined) {
        if (
            typeof body.restartPolicy !== 'string' ||
            !RUNTIME_SIDECAR_RESTART_POLICIES.includes(
                body.restartPolicy as RuntimeSidecarRestartPolicy
            )
        ) {
            return invalid(
                'invalid_restart_policy',
                'Sidecar restartPolicy is not supported'
            )
        }
        restartPolicy = body.restartPolicy as RuntimeSidecarRestartPolicy
    }
    const ttlSeconds = body.ttlSeconds ?? RUNTIME_SIDECAR_TTL_DEFAULT_SECONDS
    if (
        typeof ttlSeconds !== 'number' ||
        !Number.isInteger(ttlSeconds) ||
        ttlSeconds < RUNTIME_SIDECAR_TTL_MIN_SECONDS ||
        ttlSeconds > RUNTIME_SIDECAR_TTL_MAX_SECONDS
    ) {
        return invalid(
            'invalid_ttl',
            `Sidecar ttlSeconds must be an integer between ${String(RUNTIME_SIDECAR_TTL_MIN_SECONDS)} and ${String(RUNTIME_SIDECAR_TTL_MAX_SECONDS)}`
        )
    }
    const now = options.now ?? new Date()
    const resources: SidecarResources = {
        pidsLimit,
        memoryBytes,
        nanoCpus,
        diskBytes,
    }
    const spec: NormalizedSidecarSpec = {
        env,
        envRefs,
        ports,
        volumes,
        resources,
        hardening: {
            runAsUid: hardening.runAsUid,
            runAsGid: hardening.runAsGid,
            privileged: hardening.privileged,
            capabilitiesDrop: [...hardening.capabilitiesDrop],
            capabilitiesAdd: [...hardening.capabilitiesAdd],
            readonlyRootfs: hardening.readonlyRootfs,
            noNewPrivileges: hardening.noNewPrivileges,
            seccompProfile: hardening.seccompProfile,
        },
        ...(readiness === undefined ? {} : { readiness }),
        restartPolicy,
        ttlSeconds,
    }
    return {
        ok: true,
        requestedName,
        image: digest.image,
        imageDigest: digest.imageDigest,
        command,
        spec,
        resources,
        hardening,
        expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    }
}

export function sidecarContainerNameFor(
    workloadId: string,
    name: string
): string {
    const short = workloadId
        .replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase()
        .slice(0, 8)
    return `sidecar-${short}-${name}`.slice(0, 63)
}

export function sidecarLabelsFor(input: {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly organizationId: string
    readonly environment: string
    readonly projectId?: string | null
}): Record<string, string> {
    return {
        'deployer.managed': 'true',
        'deployer.managed_reason': 'runtime_app_sidecar',
        'deployer.sidecar': 'true',
        'deployer.workload_id': input.workloadId,
        'deployer.project_id': input.projectId ?? '',
        'deployer.service_id': input.serviceId,
        'deployer.environment': input.environment,
        'deployer.deployment_id': input.deploymentId,
        'deployer.organization_id': input.organizationId,
    }
}

export function isActiveSidecarStatus(
    status: RuntimeAppSidecarStatus
): boolean {
    return status === 'starting' || status === 'running'
}

export function sidecarSpecFromRecord(
    row: Pick<RuntimeAppSidecarRecord, 'spec'>
): NormalizedSidecarSpec {
    const raw = row.spec as Partial<NormalizedSidecarSpec>
    return {
        env: isPlainRecord(raw.env) ? { ...raw.env } : {},
        envRefs: Array.isArray(raw.envRefs) ? [...raw.envRefs] : [],
        ports: Array.isArray(raw.ports) ? [...raw.ports] : [],
        volumes: Array.isArray(raw.volumes) ? [...raw.volumes] : [],
        resources: {
            pidsLimit:
                raw.resources?.pidsLimit ?? RUNTIME_SIDECAR_DEFAULT_PIDS_LIMIT,
            memoryBytes:
                raw.resources?.memoryBytes ??
                RUNTIME_SIDECAR_DEFAULT_MEMORY_BYTES,
            nanoCpus:
                raw.resources?.nanoCpus ?? RUNTIME_SIDECAR_DEFAULT_NANO_CPUS,
            diskBytes:
                raw.resources?.diskBytes ?? RUNTIME_SIDECAR_DEFAULT_DISK_BYTES,
        },
        hardening: (() => {
            const normalized = normalizeHardeningPolicy(raw.hardening ?? null)
            return {
                runAsUid: normalized.runAsUid,
                runAsGid: normalized.runAsGid,
                privileged: normalized.privileged,
                capabilitiesDrop: [...normalized.capabilitiesDrop],
                capabilitiesAdd: [...normalized.capabilitiesAdd],
                readonlyRootfs: normalized.readonlyRootfs,
                noNewPrivileges: normalized.noNewPrivileges,
                seccompProfile: normalized.seccompProfile,
            }
        })(),
        ...(raw.readiness === undefined ? {} : { readiness: raw.readiness }),
        restartPolicy:
            raw.restartPolicy === 'on_failure' ||
            raw.restartPolicy === 'always' ||
            raw.restartPolicy === 'no'
                ? raw.restartPolicy
                : RUNTIME_SIDECAR_DEFAULT_RESTART_POLICY,
        ttlSeconds: raw.ttlSeconds ?? RUNTIME_SIDECAR_TTL_DEFAULT_SECONDS,
    }
}

export function toRuntimeSidecar(
    row: RuntimeAppSidecarRecord,
    health?: RuntimeSidecarHealth | null
): RuntimeSidecar {
    return {
        id: row.id,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment ?? '',
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        parentProcessId: row.parentProcessId,
        name: row.name,
        image: row.image,
        imageDigest: row.imageDigest,
        command: [...row.command],
        status: row.status,
        containerId: row.containerId,
        exitCode: row.exitCode,
        restartCount: row.restartCount,
        pidsLimit: row.pidsLimit,
        memoryBytes: row.memoryBytes,
        nanoCpus: row.nanoCpus,
        diskBytes: row.diskBytes,
        spec: sidecarSpecFromRecord(row),
        ownershipLabels: { ...row.ownershipLabels },
        expiresAt: row.expiresAt?.toISOString() ?? null,
        stoppedAt: row.stoppedAt?.toISOString() ?? null,
        removedAt: row.removedAt?.toISOString() ?? null,
        lastError: row.lastError,
        ...(health === undefined ? {} : { health }),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function sidecarHealthFromInspect(
    info: {
        readonly health?: 'healthy' | 'unhealthy' | 'unknown' | null
    } | null,
    reasonOnNone?: string
): RuntimeSidecarHealth {
    if (info === null) {
        return {
            status: 'unknown',
            source: 'none',
            reason: reasonOnNone ?? 'not_running',
        }
    }
    const status =
        info.health === 'healthy'
            ? 'healthy'
            : info.health === 'unhealthy'
              ? 'unhealthy'
              : 'unknown'
    return {
        status,
        source: 'engine',
        reason: status === 'unknown' ? 'health_status_unknown' : null,
    }
}

export function sidecarLogLineFromEntry(
    sidecarId: string,
    entry: {
        readonly at: Date | string
        readonly stream: 'stdout' | 'stderr'
        readonly text: string
    },
    ordinal: number
): {
    readonly cursor: {
        readonly at: string
        readonly atMs: number
        readonly id: string
    }
    readonly line: RuntimeSidecarLogLine
} {
    const at = entry.at instanceof Date ? entry.at : new Date(entry.at)
    const atMs = Number.isFinite(at.getTime()) ? at.getTime() : 0
    const rawId = sha256Hex(
        `${sidecarId}:${String(atMs)}:${entry.stream}:${entry.text}:${String(ordinal)}`
    ).slice(0, 24)
    const message = redactProcessOutput(entry.text)
    const level: RuntimeSidecarLogLine['level'] = /\berror\b/i.test(message)
        ? 'error'
        : /\bwarn(ing)?\b/i.test(message)
          ? 'warn'
          : /\bdebug\b/i.test(message)
            ? 'debug'
            : 'info'
    const cursor = { at: new Date(atMs).toISOString(), atMs, id: rawId }
    const line: RuntimeSidecarLogLine = {
        id: encodeProcessLogCursor(cursor),
        sidecarId,
        at: cursor.at,
        stream: entry.stream,
        level,
        message,
    }
    return { cursor, line }
}

export function decodeSidecarLogCursor(
    raw: string
): { readonly at: string; readonly atMs: number; readonly id: string } | null {
    return decodeProcessLogCursor(raw)
}

export function compareSidecarLogPositions(
    left: { readonly atMs: number; readonly id: string },
    right: { readonly atMs: number; readonly id: string }
): number {
    return compareProcessLogPositions(left, right)
}
