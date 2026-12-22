import { createHash } from 'node:crypto'

import type {
    AccessLogSource,
    AccessLogSourceInfo,
    AccessLogSourceStatus,
    AccessLogStatusClass,
} from '@deployer/runtime-app-contracts/modules/access-log/index'

import { redactRequestPath, hostWithoutPort } from '../requests/requests.parser'

export const RUNTIME_ACCESS_LOG_SOURCES: readonly AccessLogSource[] = [
    'traefik',
    'docker',
    'kubernetes',
    'nomad',
]

export const RUNTIME_ACCESS_LOG_MAX_LINE_BYTES = 64 * 1024
export const RUNTIME_ACCESS_LOG_MAX_FIELDS = 64
export const RUNTIME_ACCESS_LOG_MAX_LINES_DEFAULT = 2_000
export const RUNTIME_ACCESS_LOG_MAX_LINES_CAP = 20_000
export const RUNTIME_ACCESS_LOG_MAX_BYTES_DEFAULT = 1_048_576
export const RUNTIME_ACCESS_LOG_MAX_BYTES_CAP = 16 * 1024 * 1024
export const RUNTIME_ACCESS_LOG_INITIAL_LOOKBACK_MS = 15 * 60 * 1000
export const RUNTIME_ACCESS_LOG_OVERLAP_MS = 60 * 1000

export const RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH =
    'Configure an ingress route or service domain for this service, then ensure the Traefik ingress runs with --accesslog=true --accesslog.format=json.'
export const RUNTIME_ACCESS_LOG_DOCKER_MANUAL_PATH =
    'Run an access-log container on this node with label deployer.access_log=true (or deployer.platform.role=ingress), set deployer.access_log.format=json|combined|gelf|traefik, and keep its stdout as the log stream.'
export const RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH =
    'Configure Kubernetes API credentials (KUBERNETES_API_URL + KUBERNETES_TOKEN or a registered kubernetes_clusters row), set RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE and RUNTIME_ACCESS_LOG_KUBERNETES_LABEL_SELECTOR, and run ingress pods that emit JSON/combined access logs.'
export const RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH =
    'Set NOMAD_ADDR (and NOMAD_TOKEN when ACLs are enabled) and run ingress allocations that emit access logs; logs are read from the Nomad allocation logs endpoint.'

export const RUNTIME_ACCESS_LOG_SOURCE_DEPENDENCY: Readonly<
    Record<AccessLogSource, string>
> = {
    traefik: 'traefik-access-log',
    docker: 'docker-engine',
    kubernetes: 'kubernetes-cluster',
    nomad: 'nomad-config',
}

export const RUNTIME_ACCESS_LOG_SOURCE_MANUAL_PATH: Readonly<
    Record<AccessLogSource, string>
> = {
    traefik: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
    docker: RUNTIME_ACCESS_LOG_DOCKER_MANUAL_PATH,
    kubernetes: RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH,
    nomad: RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH,
}

export type RuntimeAccessLogCollectorConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly leaseMs: number
    readonly maxLines: number
    readonly maxBytes: number
    readonly sourcesEnabled: Readonly<Record<AccessLogSource, boolean>>
    readonly kubernetesNamespace: string | null
    readonly kubernetesLabelSelector: string
    readonly dockerFormat: string | null
    readonly env: Readonly<Record<string, string | undefined>>
}

export const RUNTIME_ACCESS_LOG_COLLECTOR_DEFAULT_INTERVAL_MS = 15_000
export const RUNTIME_ACCESS_LOG_COLLECTOR_MIN_INTERVAL_MS = 1_000
export const RUNTIME_ACCESS_LOG_COLLECTOR_MAX_INTERVAL_MS = 3_600_000
export const RUNTIME_ACCESS_LOG_COLLECTOR_DEFAULT_LEASE_MS = 60_000
export const RUNTIME_ACCESS_LOG_COLLECTOR_MIN_LEASE_MS = 1_000
export const RUNTIME_ACCESS_LOG_COLLECTOR_MAX_LEASE_MS = 600_000
export const RUNTIME_ACCESS_LOG_DEFAULT_KUBERNETES_LABEL_SELECTOR =
    'app.kubernetes.io/component=ingress'

function trimmed(value: string | undefined): string | undefined {
    if (typeof value !== 'string') return undefined
    const result = value.trim()
    return result.length > 0 ? result : undefined
}

function boundedInt(
    raw: string | undefined,
    fallback: number,
    min: number,
    max: number
): number {
    const value = trimmed(raw)
    if (value === undefined || !/^\d+$/.test(value)) return fallback
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback
    return Math.min(max, Math.max(min, parsed))
}

/** Resolve access-log collector env; default enabled=true and all sources enabled. */
export function resolveRuntimeAccessLogCollectorConfig(
     
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAccessLogCollectorConfig {
    const enabledRaw = trimmed(env.RUNTIME_ACCESS_LOG_COLLECTOR_ENABLED)
    const sourceEnabled = (key: string): boolean =>
        trimmed(env[key])?.toLowerCase() !== 'false'
    const kubernetesNamespace =
        trimmed(env.RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE) ?? null
    const kubernetesLabelSelector =
        trimmed(env.RUNTIME_ACCESS_LOG_KUBERNETES_LABEL_SELECTOR) ??
        RUNTIME_ACCESS_LOG_DEFAULT_KUBERNETES_LABEL_SELECTOR
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: boundedInt(
            env.RUNTIME_ACCESS_LOG_COLLECTOR_INTERVAL_MS,
            RUNTIME_ACCESS_LOG_COLLECTOR_DEFAULT_INTERVAL_MS,
            RUNTIME_ACCESS_LOG_COLLECTOR_MIN_INTERVAL_MS,
            RUNTIME_ACCESS_LOG_COLLECTOR_MAX_INTERVAL_MS
        ),
        leaseMs: boundedInt(
            env.RUNTIME_ACCESS_LOG_COLLECTOR_LEASE_MS,
            RUNTIME_ACCESS_LOG_COLLECTOR_DEFAULT_LEASE_MS,
            RUNTIME_ACCESS_LOG_COLLECTOR_MIN_LEASE_MS,
            RUNTIME_ACCESS_LOG_COLLECTOR_MAX_LEASE_MS
        ),
        maxLines: boundedInt(
            env.RUNTIME_ACCESS_LOG_MAX_LINES,
            RUNTIME_ACCESS_LOG_MAX_LINES_DEFAULT,
            1,
            RUNTIME_ACCESS_LOG_MAX_LINES_CAP
        ),
        maxBytes: boundedInt(
            env.RUNTIME_ACCESS_LOG_MAX_BYTES,
            RUNTIME_ACCESS_LOG_MAX_BYTES_DEFAULT,
            1_024,
            RUNTIME_ACCESS_LOG_MAX_BYTES_CAP
        ),
        sourcesEnabled: {
            traefik: sourceEnabled('RUNTIME_ACCESS_LOG_TRAEFIK_ENABLED'),
            docker: sourceEnabled('RUNTIME_ACCESS_LOG_DOCKER_ENABLED'),
            kubernetes: sourceEnabled('RUNTIME_ACCESS_LOG_KUBERNETES_ENABLED'),
            nomad: sourceEnabled('RUNTIME_ACCESS_LOG_NOMAD_ENABLED'),
        },
        kubernetesNamespace,
        kubernetesLabelSelector,
        dockerFormat: trimmed(env.RUNTIME_ACCESS_LOG_DOCKER_FORMAT) ?? null,
        env,
    }
}

export type AccessLogNormalizedEvent = {
    readonly source: AccessLogSource
    readonly occurredAt: Date
    readonly method: string
    readonly hostname: string
    readonly path: string
    readonly status: number
    readonly statusClass: AccessLogStatusClass
    readonly durationMs: number | null
    readonly bytes: number | null
    readonly clientAddress: string | null
    readonly upstream: string | null
    readonly service: string | null
    readonly requestId: string | null
    readonly router: string | null
    readonly entryPoint: string | null
    readonly fingerprint: string
}

export function accessLogStatusClassOf(status: number): AccessLogStatusClass {
    if (status >= 500) return '5xx'
    if (status >= 400) return '4xx'
    if (status >= 300) return '3xx'
    if (status >= 200) return '2xx'
    return '1xx'
}

export function truncateAccessLogText(value: string, max = 512): string {
    return value.length <= max ? value : value.slice(0, max)
}

export function redactAccessLogPath(raw: string): string {
    return truncateAccessLogText(redactRequestPath(raw), 512)
}

export function normalizeAccessLogHost(raw: string): string | null {
    const host = hostWithoutPort(raw.trim()).toLowerCase().replace(/\.$/u, '')
    if (host === '' || host.length > 253) return null
    return host
}

export function normalizeAccessLogMethod(raw: string): string | null {
    const method = raw.trim().toUpperCase()
    if (method === '' || !/^[A-Z0-9_-]{1,16}$/.test(method)) return null
    return method
}

export function parseAccessLogStatus(value: unknown): number | null {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : Number.NaN
    if (!Number.isInteger(parsed) || parsed < 100 || parsed > 599) return null
    return parsed
}

export function parseAccessLogTimestamp(value: unknown): Date | null {
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        const ms = Math.abs(value) < 1e12 ? value * 1000 : value
        const date = new Date(ms)
        return Number.isNaN(date.getTime()) ? null : date
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const raw = value.trim()
        if (/^\d+(?:\.\d+)?$/.test(raw)) {
            return parseAccessLogTimestamp(Number(raw))
        }
        const date = new Date(raw)
        if (!Number.isNaN(date.getTime())) return date
        // nginx/combined `10/Oct/2000:13:55:36 -0700`
        const match =
            /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(
                raw
            )
        if (match !== null) {
            const [
                ,
                day,
                monthName,
                year,
                hour,
                minute,
                second,
                sign,
                tzHour,
                tzMinute,
            ] = match
            if (
                day !== undefined &&
                monthName !== undefined &&
                year !== undefined &&
                hour !== undefined &&
                minute !== undefined &&
                second !== undefined &&
                sign !== undefined &&
                tzHour !== undefined &&
                tzMinute !== undefined
            ) {
                const months = [
                    'Jan',
                    'Feb',
                    'Mar',
                    'Apr',
                    'May',
                    'Jun',
                    'Jul',
                    'Aug',
                    'Sep',
                    'Oct',
                    'Nov',
                    'Dec',
                ]
                const month = months.indexOf(monthName)
                if (month >= 0) {
                    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${day}T${hour}:${minute}:${second}${sign}${tzHour}${tzMinute}`
                    const parsed = new Date(iso)
                    if (!Number.isNaN(parsed.getTime())) return parsed
                }
            }
        }
    }
    return null
}

export function parseAccessLogDurationMs(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value < 0 ? null : Math.min(86_400_000, Math.round(value))
    }
    if (typeof value !== 'string') return null
    const raw = value.trim()
    if (raw === '') return null
    const match = /^(\d+(?:\.\d+)?)\s*(ms|s|us|µs|ns)?$/i.exec(raw)
    if (match === null) return null
    const amount = Number(match[1])
    if (!Number.isFinite(amount) || amount < 0) return null
    const unit = (match[2] ?? 'ms').toLowerCase()
    const ms =
        unit === 's'
            ? amount * 1000
            : unit === 'us' || unit === 'µs'
              ? amount / 1000
              : unit === 'ns'
                ? amount / 1_000_000
                : amount
    return Math.min(86_400_000, Math.max(0, Math.round(ms)))
}

export function parseAccessLogBytes(value: unknown): number | null {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : Number.NaN
    if (!Number.isFinite(parsed) || parsed < 0) return null
    return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(parsed))
}

export function normalizeAccessLogClient(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmedValue = value.trim()
    if (trimmedValue === '') return null
    const first = trimmedValue.split(',')[0]?.trim() ?? trimmedValue
    const host = hostWithoutPort(first)
    return host === '' ? null : truncateAccessLogText(host, 64)
}

export function accessLogFingerprint(
    event: Omit<AccessLogNormalizedEvent, 'fingerprint'>
): string {
    return createHash('sha256')
        .update(
            [
                event.source,
                event.occurredAt.toISOString(),
                event.clientAddress ?? '',
                event.method,
                event.hostname,
                event.path,
                String(event.status),
                event.durationMs === null ? '' : String(event.durationMs),
                event.bytes === null ? '' : String(event.bytes),
                event.upstream ?? '',
                event.service ?? '',
                event.router ?? '',
                event.requestId ?? '',
            ].join('\u0000')
        )
        .digest('hex')
}

export type AccessLogSourceStateLike = {
    readonly source: AccessLogSource
    readonly enabled: boolean
    readonly lastRunAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
}

/**
 * Honest source availability for query/sources responses: state rows win, then
 * observed events, then explicit not_checked/refused. Never claims available when
 * no adapter ran and no event exists.
 */
export function buildAccessLogSourceInfos(input: {
    readonly states: readonly AccessLogSourceStateLike[]
    readonly eventCounts: Partial<Record<AccessLogSource, number>>
    readonly ownedHostsConfigured: boolean
    readonly sourceFilter?: AccessLogSource | 'all'
}): AccessLogSourceInfo[] {
    const bySource = new Map(input.states.map((state) => [state.source, state]))
    return RUNTIME_ACCESS_LOG_SOURCES.map((source): AccessLogSourceInfo => {
        const state = bySource.get(source)
        const eventCount = input.eventCounts[source]
        const base = {
            source,
            ...(eventCount === undefined ? {} : { eventCount }),
        }
        if (state !== undefined) {
            if (!state.enabled) {
                return {
                    ...base,
                    available: false,
                    status: 'unavailable',
                    reason: 'source_disabled',
                }
            }
            if (state.refusalReason !== null) {
                return {
                    ...base,
                    available: false,
                    status: 'refused',
                    reason: state.refusalReason,
                    dependency:
                        state.dependency ??
                        RUNTIME_ACCESS_LOG_SOURCE_DEPENDENCY[source],
                    manualPath:
                        state.manualPath ??
                        RUNTIME_ACCESS_LOG_SOURCE_MANUAL_PATH[source],
                }
            }
            if (state.lastError !== null) {
                return {
                    ...base,
                    available: false,
                    status: 'unavailable',
                    reason: state.lastError,
                }
            }
            if (state.lastSuccessAt !== null) {
                return { ...base, available: true, status: 'available' }
            }
            if (state.lastRunAt !== null) {
                return {
                    ...base,
                    available: false,
                    status: 'unavailable',
                    reason: 'no_successful_run',
                }
            }
            return {
                ...base,
                available: false,
                status: 'not_checked',
                reason: 'source_not_checked',
                dependency: RUNTIME_ACCESS_LOG_SOURCE_DEPENDENCY[source],
                manualPath: RUNTIME_ACCESS_LOG_SOURCE_MANUAL_PATH[source],
            }
        }
        if ((eventCount ?? 0) > 0) {
            return { ...base, available: true, status: 'available' }
        }
        if (source === 'traefik' && !input.ownedHostsConfigured) {
            return {
                ...base,
                available: false,
                status: 'refused',
                reason: 'access_log_source_unconfigured',
                dependency: 'traefik-access-log',
                manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
            }
        }
        return {
            ...base,
            available: false,
            status: 'not_checked',
            reason: 'source_not_checked',
            dependency: RUNTIME_ACCESS_LOG_SOURCE_DEPENDENCY[source],
            manualPath: RUNTIME_ACCESS_LOG_SOURCE_MANUAL_PATH[source],
        }
    })
}

export function sourceStatusOf(
    state: AccessLogSourceStateLike | null
): AccessLogSourceStatus {
    if (state === null) return 'not_checked'
    if (!state.enabled) return 'unavailable'
    if (state.refusalReason !== null) return 'refused'
    if (state.lastError !== null) return 'unavailable'
    if (state.lastSuccessAt !== null) return 'available'
    return 'not_checked'
}
