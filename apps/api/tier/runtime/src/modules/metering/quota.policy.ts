/**
 * Project quota arithmetic, kept pure so the deploy and scale paths share one
 * answer and the cases run without Docker or a database.
 *
 * The stored fields are the ones the project resource settings already expose
 * (`defaultCpuLimit`, `defaultMemoryLimit`, `maxServicesPerProject`) plus the
 * explicit quota fields added for metering (`maxCpuLimit`, `maxMemoryLimit`,
 * `maxReplicasPerService`, `maxStorageBytes`). A missing value is "no limit",
 * never zero; the legacy per-service defaults remain the ceiling when no
 * explicit quota is set.
 */
import type { PlanEntitlements } from '@deployer/contracts-entities'

import type { RuntimeQuotaResource } from '../../core/runtime.errors'

const BYTE_UNITS: Readonly<Record<string, number>> = {
    '': 1,
    b: 1,
    k: 1024,
    kb: 1024,
    kib: 1024,
    m: 1024 ** 2,
    mb: 1024 ** 2,
    mib: 1024 ** 2,
    g: 1024 ** 3,
    gb: 1024 ** 3,
    gib: 1024 ** 3,
    t: 1024 ** 4,
    tb: 1024 ** 4,
    tib: 1024 ** 4,
}

/** `512`, `512MB`, `1.5GiB` → bytes. Unparseable values are null, never zero. */
export function parseMemoryBytes(value: unknown): number | null {
    if (typeof value !== 'string') return null
    const match = /^(\d+(?:\.\d+)?)\s*([kmgt]?i?b?)$/i.exec(value.trim())
    if (!match) return null
    const amount = Number(match[1])
    const unit = (match[2] ?? '').toLowerCase()
    const multiplier = BYTE_UNITS[unit]
    if (!Number.isFinite(amount) || amount <= 0 || multiplier === undefined) {
        return null
    }
    return Math.trunc(amount * multiplier)
}

/** `0.5`, `500m`, `2` → millicores. A bare number is a core count. */
export function parseCpuMillicores(value: unknown): number | null {
    if (typeof value !== 'string') return null
    const text = value.trim()
    if (text === '') return null
    const millicore = /^(\d+(?:\.\d+)?)m$/i.exec(text)
    if (millicore) {
        const amount = Number(millicore[1])
        return Number.isFinite(amount) && amount > 0 ? Math.round(amount) : null
    }
    const cores = Number(text)
    return Number.isFinite(cores) && cores > 0 ? Math.round(cores * 1000) : null
}

/** A whole, positive integer, or null. */
function parsePositiveInteger(value: unknown): number | null {
    return typeof value === 'number' &&
        Number.isFinite(value) &&
        Number.isInteger(value) &&
        value > 0
        ? value
        : null
}

function minDefined(
    first: number | null,
    second: number | null
): number | null {
    if (first === null) return second
    if (second === null) return first
    return Math.min(first, second)
}

export type ProjectQuotaPolicy = {
    /** Per-service CPU cap in millicores. */
    cpuMillicores: number | null
    /** Per-service memory cap in MiB. */
    memoryMb: number | null
    /** Per-service replica cap. */
    replicas: number | null
    /** Project-wide service count cap. */
    services: number | null
    /** Total measured project storage in bytes. */
    storageBytes: number | null
    /** Deployment attempts the project may create in a calendar month. */
    deploysPerMonth: number | null
}

/**
 * The effective policy. The explicit quota and the legacy per-service default
 * are both ceilings, so the lower one wins — raising one must never silently
 * loosen the other. A plan entitlement is a third ceiling: a project cannot
 * exceed its plan even when its own settings are higher.
 */
export function projectQuotaFromSettings(
    settings: Readonly<Record<string, unknown>> | null | undefined,
    plan?: Pick<
        PlanEntitlements,
        'services' | 'storageBytes' | 'deploysPerMonth'
    > | null
): ProjectQuotaPolicy {
    const source = settings ?? {}
    return {
        cpuMillicores: minDefined(
            parseCpuMillicores(source.maxCpuLimit),
            parseCpuMillicores(source.defaultCpuLimit)
        ),
        memoryMb: (() => {
            const bytes = minDefined(
                parseMemoryBytes(source.maxMemoryLimit),
                parseMemoryBytes(source.defaultMemoryLimit)
            )
            return bytes === null ? null : Math.round(bytes / (1024 * 1024))
        })(),
        replicas: parsePositiveInteger(source.maxReplicasPerService),
        services: minDefined(
            parsePositiveInteger(source.maxServicesPerProject),
            plan?.services ?? null
        ),
        storageBytes: minDefined(
            parsePositiveInteger(source.maxStorageBytes),
            plan?.storageBytes ?? null
        ),
        deploysPerMonth: plan?.deploysPerMonth ?? null,
    }
}

export type QuotaViolation = {
    resource: RuntimeQuotaResource
    requested: number
    limit: number
    reason: string
}

export function formatBytes(bytes: number): string {
    const absolute = Math.max(0, bytes)
    if (absolute >= 1024 ** 4) {
        return `${(absolute / 1024 ** 4).toFixed(2)} TiB`
    }
    if (absolute >= 1024 ** 3) {
        return `${(absolute / 1024 ** 3).toFixed(2)} GiB`
    }
    if (absolute >= 1024 ** 2) {
        return `${(absolute / 1024 ** 2).toFixed(1)} MiB`
    }
    return `${String(Math.round(absolute))} B`
}

function cpuLabel(millicores: number): string {
    return `${String(millicores)}m CPU (${(millicores / 1000).toFixed(2)} cores)`
}

function memoryLabel(megabytes: number): string {
    return `${String(megabytes)} MiB`
}

export type DeploymentQuotaRequest = {
    cpuMillicores: number
    memoryMb: number
    replicas: number
    /**
     * The project's measured storage, or null when no source measured it.
     * Null means "cannot decide", so the deploy is allowed and the screen says
     * not measured; it is never treated as zero.
     */
    measuredStorageBytes: number | null
    /**
     * Deployment attempts already created this calendar month, or null when the
     * source did not answer. Null is "cannot decide", never zero.
     */
    deploysThisMonth?: number | null
}

/**
 * The first quota a deploy would exceed, or null. Order is stable so a screen
 * reports the same resource for the same request: CPU, memory, replicas,
 * storage.
 */
export function evaluateDeploymentQuota(
    policy: ProjectQuotaPolicy,
    request: DeploymentQuotaRequest
): QuotaViolation | null {
    if (
        policy.cpuMillicores !== null &&
        request.cpuMillicores > policy.cpuMillicores
    ) {
        return {
            resource: 'cpu',
            requested: request.cpuMillicores,
            limit: policy.cpuMillicores,
            reason:
                `This service requests ${cpuLabel(request.cpuMillicores)}, ` +
                `above the project CPU quota of ${cpuLabel(policy.cpuMillicores)}. ` +
                'Lower its CPU limit or ask an administrator to raise the quota.',
        }
    }

    if (policy.memoryMb !== null && request.memoryMb > policy.memoryMb) {
        return {
            resource: 'memory',
            requested: request.memoryMb,
            limit: policy.memoryMb,
            reason:
                `This service requests ${memoryLabel(request.memoryMb)} of memory, ` +
                `above the project memory quota of ${memoryLabel(policy.memoryMb)}. ` +
                'Lower its memory limit or ask an administrator to raise the quota.',
        }
    }

    if (policy.replicas !== null && request.replicas > policy.replicas) {
        return {
            resource: 'replicas',
            requested: request.replicas,
            limit: policy.replicas,
            reason:
                `This service requests ${String(request.replicas)} replica(s), ` +
                `above the project quota of ${String(policy.replicas)} per service. ` +
                'Lower the replica count or ask an administrator to raise the quota.',
        }
    }

    if (
        policy.storageBytes !== null &&
        request.measuredStorageBytes !== null &&
        request.measuredStorageBytes > policy.storageBytes
    ) {
        return {
            resource: 'storage',
            requested: request.measuredStorageBytes,
            limit: policy.storageBytes,
            reason:
                `This project stores ${formatBytes(request.measuredStorageBytes)}, ` +
                `above its ${formatBytes(policy.storageBytes)} storage quota. ` +
                'Remove unused volumes or ask an administrator to raise the quota.',
        }
    }

    const deploysThisMonth = request.deploysThisMonth ?? null
    if (
        policy.deploysPerMonth !== null &&
        deploysThisMonth !== null &&
        deploysThisMonth >= policy.deploysPerMonth
    ) {
        return {
            resource: 'deploys',
            requested: deploysThisMonth + 1,
            limit: policy.deploysPerMonth,
            reason:
                `This project has used ${String(deploysThisMonth)} of its ` +
                `${String(policy.deploysPerMonth)} deployments for this calendar month. ` +
                'Wait for the month to reset or ask an administrator to move the project ' +
                'to a larger plan.',
        }
    }

    return null
}

/** The replica part alone, for the manual scale path. */
export function evaluateReplicaQuota(
    policy: ProjectQuotaPolicy,
    replicas: number
): QuotaViolation | null {
    if (policy.replicas === null || replicas <= policy.replicas) return null
    return {
        resource: 'replicas',
        requested: replicas,
        limit: policy.replicas,
        reason:
            `Replica count ${String(replicas)} is above the project quota of ` +
            `${String(policy.replicas)} per service. Lower the count or ask an ` +
            'administrator to raise the quota.',
    }
}
