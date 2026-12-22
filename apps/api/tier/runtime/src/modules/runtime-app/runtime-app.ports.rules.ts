import type { RuntimeAppPortPublication } from '@deployer/runtime-app-contracts/modules/network/index'

import { canonicalJson, sha256Hex } from './runtime-app.g04.rules'

export const RUNTIME_APP_PUBLIC_PORT_POOL_DEPENDENCY = 'public-port-pool'
export const RUNTIME_APP_PUBLIC_PORT_POOL_MANUAL_PATH =
    'Operator → Network → public port pool (configure RUNTIME_APP_PUBLIC_PORT_POOL_START and RUNTIME_APP_PUBLIC_PORT_POOL_END)'
export const RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY = 'public-port-host'
export const RUNTIME_APP_PUBLIC_PORT_HOST_MANUAL_PATH =
    'Operator → Network → public host (configure RUNTIME_APP_PUBLIC_HOST)'

export const RUNTIME_APP_PUBLIC_PORT_TTL_MIN_SECONDS = 60
export const RUNTIME_APP_PUBLIC_PORT_TTL_MAX_SECONDS = 86_400
export const RUNTIME_APP_PUBLIC_PORT_TTL_DEFAULT_SECONDS = 3600
export const RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD_DEFAULT = 5
export const RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD_HARD_CAP = 50
export const RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_LIMIT_DEFAULT = 10
export const RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_WINDOW_MS = 60_000
export const RUNTIME_APP_PUBLIC_PORT_PROTOCOLS = ['tcp', 'udp'] as const
export const RUNTIME_APP_PUBLIC_PORT_SCHEMES = ['http', 'https'] as const

export type RuntimeAppPublicPortProtocol =
    (typeof RUNTIME_APP_PUBLIC_PORT_PROTOCOLS)[number]
export type RuntimeAppPublicPortScheme =
    (typeof RUNTIME_APP_PUBLIC_PORT_SCHEMES)[number]

export type RuntimePortPublicationStatus =
    'allocated' | 'exposed' | 'refused' | 'released' | 'expired'

export type RuntimePortPublicationRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string
    readonly portLeaseId: string
    readonly processId: string | null
    readonly sidecarId: string | null
    readonly targetPort: number
    readonly protocol: RuntimeAppPublicPortProtocol
    readonly publicHost: string | null
    readonly publicPort: number
    readonly publicUrl: string | null
    readonly status: RuntimePortPublicationStatus
    readonly ingressProvider: string | null
    readonly ingressRouteId: string | null
    readonly ingressRouteName: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly routeRevokedAt: Date | null
    readonly revokeRefusalCode: string | null
    readonly revokeDependency: string | null
    readonly revokeManualPath: string | null
    readonly expiresAt: Date | null
    readonly releasedAt: Date | null
    readonly idempotencyKey: string | null
    readonly requestFingerprint: string | null
    readonly metadata: Record<string, unknown>
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimePortPublicationInsert = RuntimePortPublicationRecord

export type RuntimePortPublicationPatch = Partial<
    Pick<
        RuntimePortPublicationRecord,
        | 'status'
        | 'publicHost'
        | 'publicUrl'
        | 'ingressProvider'
        | 'ingressRouteId'
        | 'ingressRouteName'
        | 'refusalCode'
        | 'dependency'
        | 'manualPath'
        | 'routeRevokedAt'
        | 'revokeRefusalCode'
        | 'revokeDependency'
        | 'revokeManualPath'
        | 'expiresAt'
        | 'releasedAt'
        | 'metadata'
        | 'updatedAt'
    >
>

export type RuntimeAppPortsConfig = {
    readonly pool: {
        readonly start: number
        readonly end: number
    } | null
    readonly defaultPublicHost: string | null
    readonly scheme: RuntimeAppPublicPortScheme
    readonly maxActivePerWorkload: number
    readonly allocateRateLimitPerMinute: number
    readonly defaultTtlSeconds: number
}

export type RuntimeAppPortsRefusal = {
    readonly code: 'public_port_pool_unavailable' | 'public_host_unavailable'
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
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

function parsePositiveInt(
    raw: string | undefined,
    fallback: number,
    max: number
): number {
    if (typeof raw !== 'string') return fallback
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) return fallback
    const value = Number(trimmed)
    if (!Number.isSafeInteger(value) || value <= 0) return fallback
    return Math.min(max, value)
}

export function resolveRuntimeAppPortsConfig(
    env: Record<string, string | undefined> = process.env
): RuntimeAppPortsConfig {
    const start = parseBoundedInt(
        env.RUNTIME_APP_PUBLIC_PORT_POOL_START,
        1,
        65535
    )
    const end = parseBoundedInt(env.RUNTIME_APP_PUBLIC_PORT_POOL_END, 1, 65535)
    const pool =
        start !== null && end !== null && start <= end ? { start, end } : null
    const hostRaw = (
        env.RUNTIME_APP_PUBLIC_HOST ??
        env.RUNTIME_APP_PUBLIC_PORT_HOST ??
        ''
    ).trim()
    const defaultPublicHost =
        hostRaw === '' ? null : normalizePublicHost(hostRaw)
    const schemeRaw = (env.RUNTIME_APP_PUBLIC_PORT_SCHEME ?? '')
        .trim()
        .toLowerCase()
    const scheme: RuntimeAppPublicPortScheme =
        schemeRaw === 'http' ? 'http' : 'https'
    const maxActive = parsePositiveInt(
        env.RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD,
        RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD_DEFAULT,
        RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD_HARD_CAP
    )
    const rateLimit = parsePositiveInt(
        env.RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_LIMIT_PER_MINUTE,
        RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_LIMIT_DEFAULT,
        120
    )
    const defaultTtl =
        parseBoundedInt(
            env.RUNTIME_APP_PUBLIC_PORT_TTL_SECONDS,
            RUNTIME_APP_PUBLIC_PORT_TTL_MIN_SECONDS,
            RUNTIME_APP_PUBLIC_PORT_TTL_MAX_SECONDS
        ) ?? RUNTIME_APP_PUBLIC_PORT_TTL_DEFAULT_SECONDS
    return {
        pool,
        defaultPublicHost,
        scheme,
        maxActivePerWorkload: maxActive,
        allocateRateLimitPerMinute: rateLimit,
        defaultTtlSeconds: defaultTtl,
    }
}

export function normalizePublicHost(raw: string): string | null {
    if (typeof raw !== 'string') return null
    const value = raw.trim().toLowerCase()
    if (value.length === 0 || value.length > 253) return null
    if (value.includes('://') || value.includes('/') || value.includes(':')) {
        return null
    }
    if (/\s/.test(value) || value.startsWith('.') || value.endsWith('.')) {
        return null
    }
    if (value.includes('..')) return null
    const labels = value.split('.')
    for (const label of labels) {
        if (label.length === 0 || label.length > 63) return null
        if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) return null
    }
    return value
}

export function composePublicPortUrl(input: {
    readonly scheme: RuntimeAppPublicPortScheme
    readonly publicHost: string
    readonly publicPort: number
}): string {
    return `${input.scheme}://${input.publicHost}:${String(input.publicPort)}`
}

export function portAllocationFingerprint(input: {
    readonly targetPort: number
    readonly protocol: RuntimeAppPublicPortProtocol
    readonly publicHost: string
    readonly ttlSeconds: number
    readonly processId?: string | null
    readonly sidecarId?: string | null
}): string {
    return sha256Hex(
        canonicalJson({
            targetPort: input.targetPort,
            protocol: input.protocol,
            publicHost: input.publicHost,
            ttlSeconds: input.ttlSeconds,
            processId: input.processId ?? null,
            sidecarId: input.sidecarId ?? null,
        })
    )
}

export type PortAllocateInputLike = {
    readonly targetPort?: number
    readonly protocol?: string
    readonly publicHost?: string | null
    readonly ttlSeconds?: number
    readonly processId?: string | null
    readonly sidecarId?: string | null
}

export type NormalizedPortAllocation = {
    readonly targetPort: number
    readonly protocol: RuntimeAppPublicPortProtocol
    readonly publicHost: string
    readonly ttlSeconds: number
    readonly expiresAt: Date
    readonly fingerprint: string
    readonly processId: string | null
    readonly sidecarId: string | null
}

export type PortAllocationValidation =
    | {
          readonly ok: true
          readonly allocation: NormalizedPortAllocation
      }
    | {
          readonly ok: false
          readonly kind: 'invalid'
          readonly reason: string
          readonly message: string
      }
    | {
          readonly ok: false
          readonly kind: 'refusal'
          readonly refusal: RuntimeAppPortsRefusal
      }

export function poolUnavailableRefusal(): RuntimeAppPortsRefusal {
    return {
        code: 'public_port_pool_unavailable',
        dependency: RUNTIME_APP_PUBLIC_PORT_POOL_DEPENDENCY,
        manualPath: RUNTIME_APP_PUBLIC_PORT_POOL_MANUAL_PATH,
        message:
            'Public port pool is unavailable (configure RUNTIME_APP_PUBLIC_PORT_POOL_START/END)',
    }
}

export function publicHostUnavailableRefusal(): RuntimeAppPortsRefusal {
    return {
        code: 'public_host_unavailable',
        dependency: RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY,
        manualPath: RUNTIME_APP_PUBLIC_PORT_HOST_MANUAL_PATH,
        message:
            'Public host is unavailable (configure RUNTIME_APP_PUBLIC_HOST or pass publicHost)',
    }
}

function invalid(reason: string, message: string): PortAllocationValidation {
    return { ok: false, kind: 'invalid', reason, message }
}

export function validatePortAllocationInput(
    input: unknown,
    options: {
        readonly config: RuntimeAppPortsConfig
        readonly now: Date
    }
): PortAllocationValidation {
    const body = (
        typeof input === 'object' && input !== null ? input : {}
    ) as PortAllocateInputLike
    const targetPort = body.targetPort
    if (
        typeof targetPort !== 'number' ||
        !Number.isInteger(targetPort) ||
        targetPort < 1 ||
        targetPort > 65535
    ) {
        return invalid(
            'invalid_target_port',
            'Target port must be an integer between 1 and 65535'
        )
    }
    const protocolRaw = body.protocol ?? 'tcp'
    if (protocolRaw !== 'tcp' && protocolRaw !== 'udp') {
        return invalid('invalid_protocol', 'Protocol must be tcp or udp')
    }
    const protocol: RuntimeAppPublicPortProtocol = protocolRaw
    const ttlRaw = body.ttlSeconds ?? options.config.defaultTtlSeconds
    if (
        typeof ttlRaw !== 'number' ||
        !Number.isInteger(ttlRaw) ||
        ttlRaw < RUNTIME_APP_PUBLIC_PORT_TTL_MIN_SECONDS ||
        ttlRaw > RUNTIME_APP_PUBLIC_PORT_TTL_MAX_SECONDS
    ) {
        return invalid(
            'invalid_ttl',
            `TTL must be an integer between ${String(RUNTIME_APP_PUBLIC_PORT_TTL_MIN_SECONDS)} and ${String(RUNTIME_APP_PUBLIC_PORT_TTL_MAX_SECONDS)} seconds`
        )
    }
    let publicHost: string | null
    if (body.publicHost !== undefined && body.publicHost !== null) {
        if (typeof body.publicHost !== 'string') {
            return invalid(
                'invalid_public_host',
                'Public host must be a hostname'
            )
        }
        publicHost = normalizePublicHost(body.publicHost)
        if (publicHost === null) {
            return invalid(
                'invalid_public_host',
                'Public host must be a valid DNS hostname'
            )
        }
    } else {
        publicHost = options.config.defaultPublicHost
    }
    if (options.config.pool === null) {
        return {
            ok: false,
            kind: 'refusal',
            refusal: poolUnavailableRefusal(),
        }
    }
    if (publicHost === null) {
        return {
            ok: false,
            kind: 'refusal',
            refusal: publicHostUnavailableRefusal(),
        }
    }
    const processId =
        typeof body.processId === 'string' && body.processId.trim() !== ''
            ? body.processId
            : null
    const sidecarId =
        typeof body.sidecarId === 'string' && body.sidecarId.trim() !== ''
            ? body.sidecarId
            : null
    return {
        ok: true,
        allocation: {
            targetPort,
            protocol,
            publicHost,
            ttlSeconds: ttlRaw,
            expiresAt: new Date(options.now.getTime() + ttlRaw * 1000),
            fingerprint: portAllocationFingerprint({
                targetPort,
                protocol,
                publicHost,
                ttlSeconds: ttlRaw,
                processId,
                sidecarId,
            }),
            processId,
            sidecarId,
        },
    }
}

export function toRuntimePortPublication(
    row: RuntimePortPublicationRecord
): RuntimeAppPortPublication {
    const normalRefusal =
        row.refusalCode === null
            ? null
            : {
                  code: row.refusalCode,
                  dependency: row.dependency ?? '',
                  manualPath: row.manualPath ?? '',
                  message:
                      typeof row.metadata.refusalMessage === 'string'
                          ? row.metadata.refusalMessage
                          : 'Public port exposure is unavailable',
              }
    const revokeRefusal =
        row.revokeRefusalCode === null
            ? null
            : {
                  code: row.revokeRefusalCode,
                  dependency: row.revokeDependency ?? '',
                  manualPath: row.revokeManualPath ?? '',
                  message:
                      typeof row.metadata.revokeRefusalMessage === 'string'
                          ? row.metadata.revokeRefusalMessage
                          : 'Public port route revocation is unavailable',
              }
    return {
        id: row.id,
        leaseId: row.portLeaseId,
        targetPort: row.targetPort,
        publicPort: row.publicPort,
        publicHost: row.publicHost ?? '',
        protocol: row.protocol,
        publicUrl: row.publicUrl,
        status: row.status,
        processId: row.processId,
        sidecarId: row.sidecarId,
        ingress: {
            provider: row.ingressProvider,
            routeId: row.ingressRouteId,
            routeName: row.ingressRouteName,
        },
        refusal: normalRefusal ?? revokeRefusal,
        expiresAt: row.expiresAt?.toISOString() ?? null,
        releasedAt: row.releasedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function activePublicationStatuses(): readonly RuntimePortPublicationStatus[] {
    return ['allocated', 'exposed', 'refused']
}

export function isActivePublicationStatus(
    status: RuntimePortPublicationStatus
): boolean {
    return (
        status === 'allocated' || status === 'exposed' || status === 'refused'
    )
}

export function isTerminalPublicationStatus(
    status: RuntimePortPublicationStatus
): boolean {
    return status === 'released' || status === 'expired'
}

export function candidatePublicPorts(config: RuntimeAppPortsConfig): number[] {
    if (config.pool === null) return []
    const ports: number[] = []
    for (let port = config.pool.start; port <= config.pool.end; port += 1) {
        ports.push(port)
    }
    return ports
}
