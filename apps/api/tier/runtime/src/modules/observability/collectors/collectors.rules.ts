import { createHash } from 'node:crypto'

import { redactSecrets } from '@deployer/shared/core/modules/secrets/scan'

export const RUNTIME_COLLECTOR_IDS = [
    'kubernetes-logs',
    'kubernetes-metrics',
    'nomad-logs',
    'nomad-metrics',
] as const

export type RuntimeCollectorId = (typeof RUNTIME_COLLECTOR_IDS)[number]
export type RuntimeCollectorProvider = 'kubernetes' | 'nomad'
export type RuntimeCollectorKind = 'logs' | 'metrics'

export type RuntimeCollectorDefinition = {
    readonly id: RuntimeCollectorId
    readonly provider: RuntimeCollectorProvider
    readonly kind: RuntimeCollectorKind
    readonly manualPath: string
}

export const RUNTIME_COLLECTOR_DEFINITIONS: readonly RuntimeCollectorDefinition[] =
    [
        {
            id: 'kubernetes-logs',
            provider: 'kubernetes',
            kind: 'logs',
            manualPath:
                'Runtime -> Runners -> Kubernetes: register/enable a cluster and mark it default (or set KUBERNETES_API_URL + KUBERNETES_TOKEN), then re-run the collector.',
        },
        {
            id: 'kubernetes-metrics',
            provider: 'kubernetes',
            kind: 'metrics',
            manualPath:
                'Runtime -> Runners -> Kubernetes: register/enable a cluster with metrics.k8s.io available, then re-run the collector.',
        },
        {
            id: 'nomad-logs',
            provider: 'nomad',
            kind: 'logs',
            manualPath:
                'Set NOMAD_ADDR and NOMAD_TOKEN on the runtime service, then re-run the collector.',
        },
        {
            id: 'nomad-metrics',
            provider: 'nomad',
            kind: 'metrics',
            manualPath:
                'Set NOMAD_ADDR and NOMAD_TOKEN on the runtime service, then re-run the collector.',
        },
    ]

export function collectorDefinition(
    id: RuntimeCollectorId
): RuntimeCollectorDefinition {
    const found = RUNTIME_COLLECTOR_DEFINITIONS.find(
        (candidate) => candidate.id === id
    )
    if (found === undefined) {
        throw new Error(`Unknown runtime collector '${id}'`)
    }
    return found
}

export const COLLECTOR_DEPENDENCY_MISSING = 'collector_dependency_missing'
export const COLLECTOR_UPSTREAM_FAILED = 'collector_upstream_failed'
export const COLLECTOR_LEASE_CONFLICT = 'collector_lease_conflict'

export const COLLECTOR_MANUAL_PATHS: Readonly<Record<string, string>> = {
    'kubernetes-cluster':
        'Runtime -> Runners -> Kubernetes: register/enable a cluster and mark it default (or configure KUBERNETES_API_URL + KUBERNETES_TOKEN), then re-run the collector.',
    'kubernetes-cluster-credentials':
        'Runtime -> Runners -> Kubernetes: set a bearer token or switch the cluster to service-account auth, then re-run the collector.',
    'kubernetes-namespace':
        'Runtime -> Runners -> Kubernetes: set a namespace on the cluster row, then re-run the collector.',
    NOMAD_ADDR:
        'Set NOMAD_ADDR (for example http://nomad.service.consul:4646) on the runtime service, then re-run the collector.',
    NOMAD_TOKEN:
        'Set NOMAD_TOKEN on the runtime service when Nomad ACLs are enabled, then re-run the collector.',
    'nomad-config':
        'Configure NOMAD_ADDR/NOMAD_TOKEN on the runtime service, then re-run the collector.',
}

export class CollectorDependencyMissingError extends Error {
    readonly code = COLLECTOR_DEPENDENCY_MISSING
    readonly dependency: string
    readonly manualPath: string

    constructor(
        readonly collectorId: RuntimeCollectorId,
        dependency: string,
        message: string,
        manualPath?: string
    ) {
        super(message)
        this.name = 'CollectorDependencyMissingError'
        this.dependency = dependency
        this.manualPath =
            manualPath ??
            COLLECTOR_MANUAL_PATHS[dependency] ??
            collectorDefinition(collectorId).manualPath
    }
}

export class CollectorUpstreamError extends Error {
    readonly code = COLLECTOR_UPSTREAM_FAILED
    readonly retryable = true

    constructor(
        readonly collectorId: RuntimeCollectorId,
        message: string,
        readonly dependency?: string | null
    ) {
        super(message.slice(0, 500))
        this.name = 'CollectorUpstreamError'
    }
}

export const RUNTIME_COLLECTORS_DEFAULT_INTERVAL_MS = 60_000
export const RUNTIME_COLLECTORS_DEFAULT_LEASE_MS = 60_000
export const RUNTIME_COLLECTORS_DEFAULT_STALE_SECONDS = 900
export const RUNTIME_COLLECTORS_DEFAULT_FUTURE_SKEW_SECONDS = 300
export const RUNTIME_COLLECTORS_DEFAULT_MAX_LOG_LINES = 500
export const RUNTIME_COLLECTORS_MAX_LOG_LINES_LIMIT = 5_000
export const RUNTIME_COLLECTORS_DEFAULT_MAX_LOG_LINE_CHARS = 4_096
export const RUNTIME_COLLECTORS_DEFAULT_MAX_RESPONSE_BYTES = 1_048_576
export const RUNTIME_COLLECTORS_DEFAULT_METRIC_RETENTION_HOURS = 48

export type RuntimeCollectorsConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly leaseMs: number
    readonly staleSeconds: number
    readonly maxFutureSkewSeconds: number
    readonly maxLogLines: number
    readonly maxLogLineChars: number
    readonly maxResponseBytes: number
    readonly metricRetentionHours: number
}

const trimmed = (value: string | undefined): string | undefined => {
    if (typeof value !== 'string') return undefined
    const next = value.trim()
    return next.length > 0 ? next : undefined
}

const positiveInt = (value: string | undefined, fallback: number): number => {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function resolveRuntimeCollectorsConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeCollectorsConfig {
    const enabledRaw = trimmed(env.RUNTIME_COLLECTORS_ENABLED)
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            env.RUNTIME_COLLECTORS_INTERVAL_MS,
            RUNTIME_COLLECTORS_DEFAULT_INTERVAL_MS
        ),
        leaseMs: positiveInt(
            env.RUNTIME_COLLECTORS_LEASE_MS,
            RUNTIME_COLLECTORS_DEFAULT_LEASE_MS
        ),
        staleSeconds: positiveInt(
            env.RUNTIME_COLLECTORS_STALE_SECONDS,
            RUNTIME_COLLECTORS_DEFAULT_STALE_SECONDS
        ),
        maxFutureSkewSeconds: positiveInt(
            env.RUNTIME_COLLECTORS_MAX_FUTURE_SKEW_SECONDS,
            RUNTIME_COLLECTORS_DEFAULT_FUTURE_SKEW_SECONDS
        ),
        maxLogLines: Math.min(
            RUNTIME_COLLECTORS_MAX_LOG_LINES_LIMIT,
            positiveInt(
                env.RUNTIME_COLLECTORS_MAX_LOG_LINES,
                RUNTIME_COLLECTORS_DEFAULT_MAX_LOG_LINES
            )
        ),
        maxLogLineChars: positiveInt(
            env.RUNTIME_COLLECTORS_MAX_LOG_LINE_CHARS,
            RUNTIME_COLLECTORS_DEFAULT_MAX_LOG_LINE_CHARS
        ),
        maxResponseBytes: positiveInt(
            env.RUNTIME_COLLECTORS_MAX_RESPONSE_BYTES,
            RUNTIME_COLLECTORS_DEFAULT_MAX_RESPONSE_BYTES
        ),
        metricRetentionHours: positiveInt(
            env.RUNTIME_COLLECTORS_METRIC_RETENTION_HOURS,
            RUNTIME_COLLECTORS_DEFAULT_METRIC_RETENTION_HOURS
        ),
    }
}

/** Reject stale readings and future-skewed timestamps. */
export function isStaleReading(
    observedAt: Date,
    now: Date,
    staleSeconds: number,
    futureSkewSeconds: number
): boolean {
    const time = observedAt.getTime()
    if (!Number.isFinite(time)) return true
    if (time < now.getTime() - staleSeconds * 1_000) return true
    if (time > now.getTime() + futureSkewSeconds * 1_000) return true
    return false
}

function jsonText(value: unknown): string | undefined {
    return JSON.stringify(value)
}

export function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return jsonText(value) ?? 'null'
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`
    }
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).sort()
    return `{${keys
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
        .join(',')}}`
}

export function sha256Hex(input: string): string {
    return createHash('sha256').update(input).digest('hex')
}

export const COLLECTOR_LABELS = {
    serviceId: 'deployer.service_id',
    projectId: 'deployer.project_id',
    deploymentId: 'deployer.deployment_id',
    environment: 'deployer.environment',
    environmentAlias: 'deployer.env',
    organizationId: 'deployer.organization_id',
    runtimeRunner: 'deployer.runtime_runner',
} as const

export type CollectorTenantLabels = {
    readonly serviceId: string
    readonly projectId?: string
    readonly deploymentId?: string
    readonly environment?: string
    readonly organizationId?: string
    readonly runtimeRunner?: string
}

export function stringLabelsOf(raw: unknown): Record<string, string> {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return {}
    }
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof value === 'string' && value.trim() !== '') {
            out[key] = value.trim()
        } else if (typeof value === 'number' || typeof value === 'boolean') {
            out[key] = String(value)
        }
    }
    return out
}

function labelValue(
    labels: Readonly<Record<string, string>>,
    key: string
): string | undefined {
    const value = labels[key]
    return value === undefined || value.trim() === '' ? undefined : value.trim()
}

export function tenantLabelsOf(
    labels: Readonly<Record<string, string>>
): CollectorTenantLabels | null {
    const serviceId = labelValue(labels, COLLECTOR_LABELS.serviceId)
    if (serviceId === undefined) return null
    const projectId = labelValue(labels, COLLECTOR_LABELS.projectId)
    const deploymentId = labelValue(labels, COLLECTOR_LABELS.deploymentId)
    const environment =
        labelValue(labels, COLLECTOR_LABELS.environment) ??
        labelValue(labels, COLLECTOR_LABELS.environmentAlias)
    const organizationId = labelValue(labels, COLLECTOR_LABELS.organizationId)
    const runtimeRunner = labelValue(labels, COLLECTOR_LABELS.runtimeRunner)
    return {
        serviceId,
        ...(projectId === undefined ? {} : { projectId }),
        ...(deploymentId === undefined ? {} : { deploymentId }),
        ...(environment === undefined ? {} : { environment }),
        ...(organizationId === undefined ? {} : { organizationId }),
        ...(runtimeRunner === undefined ? {} : { runtimeRunner }),
    }
}

export type CollectorServiceTenantRow = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly name?: string
}

export type ResolvedCollectorTenant = {
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly deploymentId: string | null
    readonly environment: string | null
}

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Match collected labels against the real service row. Unknown services and
 * project/organization mismatches are skipped, never written across tenants.
 */
export function resolveCollectorTenant(
    labels: CollectorTenantLabels,
    service: CollectorServiceTenantRow | null
):
    | { readonly ok: true; readonly tenant: ResolvedCollectorTenant }
    | { readonly ok: false; readonly reason: string } {
    if (!UUID_SHAPE.test(labels.serviceId)) {
        return { ok: false, reason: 'unknown_service' }
    }
    if (service?.id !== labels.serviceId) {
        return { ok: false, reason: 'unknown_service' }
    }
    if (
        labels.projectId !== undefined &&
        labels.projectId !== service.projectId
    ) {
        return { ok: false, reason: 'tenant_mismatch' }
    }
    if (
        labels.organizationId !== undefined &&
        labels.organizationId !== service.organizationId
    ) {
        return { ok: false, reason: 'tenant_mismatch' }
    }
    const deploymentId =
        labels.deploymentId !== undefined &&
        UUID_SHAPE.test(labels.deploymentId)
            ? labels.deploymentId
            : null
    return {
        ok: true,
        tenant: {
            organizationId: service.organizationId,
            projectId: service.projectId,
            serviceId: service.id,
            deploymentId,
            environment: labels.environment ?? null,
        },
    }
}

export function collectorLogFingerprint(input: {
    readonly provider: RuntimeCollectorProvider
    readonly namespace?: string | null
    readonly pod?: string | null
    readonly container?: string | null
    readonly allocationId?: string | null
    readonly task?: string | null
    readonly stream: string
    readonly occurredAt: Date
    readonly rawLine: string
}): string {
    return sha256Hex(
        [
            'collector-log',
            input.provider,
            input.namespace ?? '',
            input.pod ?? '',
            input.container ?? '',
            input.allocationId ?? '',
            input.task ?? '',
            input.stream,
            input.occurredAt.toISOString(),
            input.rawLine,
        ].join('\u0000')
    )
}

export function collectorSeriesKey(input: {
    readonly source: string
    readonly serviceId: string
    readonly metric: string
    readonly labels: Readonly<Record<string, string>>
}): string {
    return sha256Hex(
        [
            'series',
            input.source,
            input.serviceId,
            input.metric,
            canonicalJson(input.labels),
        ].join('\u0000')
    )
}

const SECRET_ASSIGNMENT_PATTERN =
    /\b(password|passwd|secret|token|api[_-]?key|client[_-]?secret|private[_-]?key|access[_-]?key|credential|authorization)\b["']?(\s*[=:]\s*)(?:(?:Bearer|Basic)\s+)?(?:"[^"]*"|'[^']*'|(?!\[REDACTED)[^\s,;]+)/gi
const SECRET_KEY_PATTERN =
    /(password|passwd|secret|token|api[_-]?key|client[_-]?secret|private[_-]?key|access[_-]?key|credential|authorization)/i

export function redactCollectorText(text: string): string {
    return redactSecrets(text).text.replace(
        SECRET_ASSIGNMENT_PATTERN,
        (_match, key: string, separator: string) =>
            `${key}${separator}[REDACTED]`
    )
}

export function sanitizeCollectorFields(
    value: unknown,
    maxBytes = 2_048
): Record<string, unknown> | null {
    const walk = (entry: unknown, depth: number): unknown => {
        if (depth > 4) return null
        if (typeof entry === 'string') return redactCollectorText(entry)
        if (Array.isArray(entry)) {
            return entry.slice(0, 32).map((item) => walk(item, depth + 1))
        }
        if (typeof entry !== 'object' || entry === null) return entry
        const out: Record<string, unknown> = {}
        for (const [key, child] of Object.entries(
            entry as Record<string, unknown>
        )) {
            if (SECRET_KEY_PATTERN.test(key)) continue
            out[key] = walk(child, depth + 1)
        }
        return out
    }
    const sanitized = walk(value, 0)
    if (
        typeof sanitized !== 'object' ||
        sanitized === null ||
        Array.isArray(sanitized)
    ) {
        return null
    }
    const record = sanitized as Record<string, unknown>
    if (Object.keys(record).length === 0) return null
    if (Buffer.byteLength(JSON.stringify(record), 'utf8') <= maxBytes) {
        return record
    }
    return {
        truncated: true,
        preview: redactCollectorText(JSON.stringify(record)).slice(0, maxBytes),
    }
}

export type CollectorLogLevel = 'debug' | 'info' | 'warn' | 'error'
export type CollectorLogStream = 'stdout' | 'stderr'

export type ParsedCollectorLogLine = {
    readonly occurredAt: Date
    readonly stream: CollectorLogStream
    readonly level: CollectorLogLevel
    readonly message: string
    readonly fields: Record<string, unknown> | null
    readonly rawLine: string
}

const TIMESTAMP_PREFIX =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s+(.*)$/s

function levelOf(raw: unknown, fallbackText: string): CollectorLogLevel {
    const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
    if (normalized === 'debug' || normalized === 'trace') return 'debug'
    if (normalized === 'warn' || normalized === 'warning') return 'warn'
    if (
        normalized === 'error' ||
        normalized === 'fatal' ||
        normalized === 'panic' ||
        normalized === 'critical'
    ) {
        return 'error'
    }
    if (normalized === 'info' || normalized === 'notice') return 'info'
    if (/\b(error|fatal|panic)\b/i.test(fallbackText)) return 'error'
    if (/\b(warn|warning)\b/i.test(fallbackText)) return 'warn'
    if (/\bdebug\b/i.test(fallbackText)) return 'debug'
    return 'info'
}

export function parseCollectorLogLines(input: {
    readonly text: string
    readonly fallbackAt: Date
    readonly defaultStream: CollectorLogStream
    readonly maxLines: number
    readonly maxLineChars: number
}): {
    readonly lines: ParsedCollectorLogLine[]
    readonly skipped: number
} {
    const lines: ParsedCollectorLogLine[] = []
    let skipped = 0
    const rawLines = input.text.split(/\r?\n/)
    for (const raw of rawLines) {
        const line = raw.replace(/\r$/, '')
        if (line.trim() === '') continue
        if (lines.length >= input.maxLines) {
            skipped += 1
            continue
        }
        let occurredAt = input.fallbackAt
        let remainder = line
        const match = TIMESTAMP_PREFIX.exec(line)
        if (match !== null) {
            const parsed = new Date(match[1] ?? '')
            if (Number.isNaN(parsed.getTime())) {
                skipped += 1
                continue
            }
            occurredAt = parsed
            remainder = match[2] ?? ''
        }
        let level: CollectorLogLevel = levelOf(undefined, remainder)
        let messageText = remainder
        let fields: Record<string, unknown> | null = null
        const trimmedRemainder = remainder.trim()
        if (
            trimmedRemainder.startsWith('{') &&
            trimmedRemainder.endsWith('}')
        ) {
            try {
                const parsed: unknown = JSON.parse(trimmedRemainder)
                if (
                    typeof parsed === 'object' &&
                    parsed !== null &&
                    !Array.isArray(parsed)
                ) {
                    const record = parsed as Record<string, unknown>
                    const rawMessage =
                        typeof record.msg === 'string'
                            ? record.msg
                            : typeof record.message === 'string'
                              ? record.message
                              : typeof record.text === 'string'
                                ? record.text
                                : remainder
                    messageText = rawMessage
                    level = levelOf(record.level ?? record.severity, rawMessage)
                    const rest: Record<string, unknown> = {}
                    for (const [key, value] of Object.entries(record)) {
                        if (
                            key === 'msg' ||
                            key === 'message' ||
                            key === 'text' ||
                            key === 'level' ||
                            key === 'severity' ||
                            key === 'time' ||
                            key === 'timestamp'
                        ) {
                            continue
                        }
                        rest[key] = value
                    }
                    fields = sanitizeCollectorFields(rest)
                }
            } catch {
                // Not JSON; keep the raw text as the message.
            }
        }
        const redacted = redactCollectorText(messageText)
        const message =
            redacted.length > input.maxLineChars
                ? redacted.slice(0, input.maxLineChars)
                : redacted
        lines.push({
            occurredAt,
            stream: input.defaultStream,
            level,
            message,
            fields,
            rawLine: line,
        })
    }
    return { lines, skipped }
}

const QUANTITY_PATTERN =
    /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?:[eE]([+-]?\d+))?(n|u|m|k|K|M|G|T|P|E|Ki|Mi|Gi|Ti|Pi|Ei)?$/

const QUANTITY_MULTIPLIERS: Readonly<Record<string, number>> = {
    n: 1e-9,
    u: 1e-6,
    m: 1e-3,
    k: 1e3,
    K: 1e3,
    M: 1e6,
    G: 1e9,
    T: 1e12,
    P: 1e15,
    E: 1e18,
    Ki: 1024,
    Mi: 1024 ** 2,
    Gi: 1024 ** 3,
    Ti: 1024 ** 4,
    Pi: 1024 ** 5,
    Ei: 1024 ** 6,
}

export function parseKubernetesQuantity(raw: unknown): number | null {
    if (typeof raw === 'number') {
        return Number.isFinite(raw) && raw >= 0 ? raw : null
    }
    if (typeof raw !== 'string') return null
    const value = raw.trim()
    if (value === '') return null
    const match = QUANTITY_PATTERN.exec(value)
    if (match === null) return null
    const base = Number(match[1])
    const exponent = match[2] === undefined ? 0 : Number(match[2])
    const suffix = match[3]
    const multiplier = suffix === undefined ? 1 : QUANTITY_MULTIPLIERS[suffix]
    if (
        !Number.isFinite(base) ||
        !Number.isFinite(exponent) ||
        multiplier === undefined
    ) {
        return null
    }
    const result = base * 10 ** exponent * multiplier
    return Number.isFinite(result) && result >= 0 ? result : null
}

export function parseCpuMillicores(raw: unknown): number | null {
    const cores = parseKubernetesQuantity(raw)
    if (cores === null) return null
    return Number((cores * 1_000).toFixed(6))
}

export function parseMemoryBytes(raw: unknown): number | null {
    const bytes = parseKubernetesQuantity(raw)
    if (bytes === null) return null
    return Math.round(bytes)
}

export type KubernetesPodRecord = {
    readonly name: string
    readonly namespace: string
    readonly nodeName: string | null
    readonly labels: Record<string, string>
    readonly containers: string[]
}

export function kubernetesPodOf(
    raw: Record<string, unknown>,
    fallbackNamespace: string
): KubernetesPodRecord | null {
    const metadata =
        typeof raw.metadata === 'object' && raw.metadata !== null
            ? (raw.metadata as Record<string, unknown>)
            : {}
    const name = typeof metadata.name === 'string' ? metadata.name : ''
    if (name.trim() === '') return null
    const namespace =
        typeof metadata.namespace === 'string' && metadata.namespace !== ''
            ? metadata.namespace
            : fallbackNamespace
    const labels = stringLabelsOf(metadata.labels)
    const spec =
        typeof raw.spec === 'object' && raw.spec !== null
            ? (raw.spec as Record<string, unknown>)
            : {}
    const nodeName =
        typeof spec.nodeName === 'string' && spec.nodeName.trim() !== ''
            ? spec.nodeName
            : null
    const containers: string[] = []
    if (Array.isArray(spec.containers)) {
        for (const container of spec.containers) {
            if (
                typeof container === 'object' &&
                container !== null &&
                typeof (container as Record<string, unknown>).name === 'string'
            ) {
                containers.push(
                    (container as Record<string, unknown>).name as string
                )
            }
        }
    }
    return {
        name,
        namespace,
        nodeName,
        labels,
        containers,
    }
}

export type KubernetesMetricMeasurement = {
    readonly pod: string
    readonly namespace: string
    readonly container: string
    readonly observedAt: Date
    readonly cpuMillicores?: number
    readonly memoryBytes?: number
    readonly labels: Record<string, string>
}

export function parseKubernetesPodMetricsItems(
    items: readonly Record<string, unknown>[],
    options: { readonly namespace: string; readonly fallbackAt: Date }
): {
    readonly measurements: KubernetesMetricMeasurement[]
    readonly malformed: number
} {
    const measurements: KubernetesMetricMeasurement[] = []
    let malformed = 0
    for (const item of items) {
        const metadata =
            typeof item.metadata === 'object' && item.metadata !== null
                ? (item.metadata as Record<string, unknown>)
                : {}
        const pod =
            typeof metadata.name === 'string' ? metadata.name.trim() : ''
        if (pod === '') {
            malformed += 1
            continue
        }
        const namespace =
            typeof metadata.namespace === 'string' &&
            metadata.namespace.trim() !== ''
                ? metadata.namespace
                : options.namespace
        const labels = stringLabelsOf(metadata.labels)
        let observedAt = options.fallbackAt
        if (item.timestamp !== undefined) {
            const rawTimestamp = item.timestamp
            const parsed =
                rawTimestamp instanceof Date
                    ? rawTimestamp
                    : typeof rawTimestamp === 'string' ||
                        typeof rawTimestamp === 'number'
                      ? new Date(rawTimestamp)
                      : new Date(Number.NaN)
            if (Number.isNaN(parsed.getTime())) {
                malformed += 1
                continue
            }
            observedAt = parsed
        }
        if (!Array.isArray(item.containers)) {
            malformed += 1
            continue
        }
        for (const containerRaw of item.containers) {
            if (typeof containerRaw !== 'object' || containerRaw === null) {
                malformed += 1
                continue
            }
            const container = containerRaw as Record<string, unknown>
            const name =
                typeof container.name === 'string' && container.name !== ''
                    ? container.name
                    : null
            const usage =
                typeof container.usage === 'object' && container.usage !== null
                    ? (container.usage as Record<string, unknown>)
                    : {}
            if (name === null) {
                malformed += 1
                continue
            }
            const cpu = parseCpuMillicores(usage.cpu)
            const memory = parseMemoryBytes(usage.memory)
            if (usage.cpu !== undefined && cpu === null) malformed += 1
            if (usage.memory !== undefined && memory === null) malformed += 1
            if (cpu === null && memory === null) continue
            measurements.push({
                pod,
                namespace,
                container: name,
                observedAt,
                ...(cpu === null ? {} : { cpuMillicores: cpu }),
                ...(memory === null ? {} : { memoryBytes: memory }),
                labels,
            })
        }
    }
    return { measurements, malformed }
}

export type NomadMetricMeasurement = {
    readonly observedAt: Date
    readonly task: string | null
    readonly cpuMillicores?: number
    readonly memoryBytes?: number
}

function parseNomadTimestamp(raw: unknown, fallback: Date): Date | null {
    if (raw === undefined || raw === null) return fallback
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        const value = raw
        if (value > 1e15) return new Date(Math.trunc(value / 1e6))
        if (value > 1e12) return new Date(value)
        return new Date(value * 1_000)
    }
    if (typeof raw === 'string' && raw.trim() !== '') {
        const numeric = Number(raw)
        if (Number.isFinite(numeric)) {
            return parseNomadTimestamp(numeric, fallback)
        }
        const parsed = new Date(raw)
        return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    return null
}

export function parseNomadAllocationStats(
    payload: unknown,
    options: { readonly fallbackAt: Date }
): {
    readonly measurements: NomadMetricMeasurement[]
    readonly malformed: number
} {
    const root =
        typeof payload === 'object' && payload !== null
            ? (payload as Record<string, unknown>)
            : {}
    const sources: {
        task: string | null
        usage: Record<string, unknown>
    }[] = []
    if (typeof root.ResourceUsage === 'object' && root.ResourceUsage !== null) {
        sources.push({
            task: null,
            usage: root.ResourceUsage as Record<string, unknown>,
        })
    }
    if (typeof root.Tasks === 'object' && root.Tasks !== null) {
        for (const [task, value] of Object.entries(
            root.Tasks as Record<string, unknown>
        )) {
            if (typeof value !== 'object' || value === null) continue
            const record = value as Record<string, unknown>
            const usage =
                typeof record.ResourceUsage === 'object' &&
                record.ResourceUsage !== null
                    ? (record.ResourceUsage as Record<string, unknown>)
                    : record
            sources.push({ task, usage })
        }
    }
    const measurements: NomadMetricMeasurement[] = []
    let malformed = 0
    for (const source of sources) {
        const observedAt = parseNomadTimestamp(
            source.usage.Timestamp ?? root.Timestamp,
            options.fallbackAt
        )
        if (observedAt === null) {
            malformed += 1
            continue
        }
        const cpuStats =
            typeof source.usage.CpuStats === 'object' &&
            source.usage.CpuStats !== null
                ? (source.usage.CpuStats as Record<string, unknown>)
                : {}
        const memoryStats =
            typeof source.usage.MemoryStats === 'object' &&
            source.usage.MemoryStats !== null
                ? (source.usage.MemoryStats as Record<string, unknown>)
                : {}
        let cpuMillicores: number | undefined
        if (cpuStats.Percent !== undefined) {
            const percent = Number(cpuStats.Percent)
            if (Number.isFinite(percent) && percent >= 0) {
                cpuMillicores = Number((percent * 10).toFixed(6))
            } else {
                malformed += 1
            }
        }
        let memoryBytes: number | undefined
        if (memoryStats.RSS !== undefined) {
            const rss = Number(memoryStats.RSS)
            if (Number.isFinite(rss) && rss >= 0) {
                memoryBytes = Math.round(rss)
            } else {
                malformed += 1
            }
        }
        if (cpuMillicores === undefined && memoryBytes === undefined) continue
        measurements.push({
            observedAt,
            task: source.task,
            ...(cpuMillicores === undefined ? {} : { cpuMillicores }),
            ...(memoryBytes === undefined ? {} : { memoryBytes }),
        })
    }
    return { measurements, malformed }
}

export type NomadJobRecord = {
    readonly id: string
    readonly name: string
    readonly namespace: string | null
    readonly meta: Record<string, string>
}

export type NomadAllocationRecord = {
    readonly id: string
    readonly jobId: string
    readonly nodeId: string | null
    readonly clientStatus: string | null
    readonly taskStates: string[]
}

export function normalizeNomadJob(
    raw: Record<string, unknown>
): NomadJobRecord | null {
    const id =
        typeof raw.ID === 'string'
            ? raw.ID
            : typeof raw.id === 'string'
              ? raw.id
              : ''
    if (id.trim() === '') return null
    const name =
        typeof raw.Name === 'string' && raw.Name.trim() !== '' ? raw.Name : id
    const namespace =
        typeof raw.Namespace === 'string' && raw.Namespace.trim() !== ''
            ? raw.Namespace
            : null
    const meta = stringLabelsOf(raw.Meta ?? raw.meta)
    return { id, name, namespace, meta }
}

export function normalizeNomadAllocation(
    raw: Record<string, unknown>
): NomadAllocationRecord | null {
    const id =
        typeof raw.ID === 'string'
            ? raw.ID
            : typeof raw.id === 'string'
              ? raw.id
              : ''
    if (id.trim() === '') return null
    const jobId =
        typeof raw.JobID === 'string'
            ? raw.JobID
            : typeof raw.jobId === 'string'
              ? raw.jobId
              : ''
    const nodeIdRaw = raw.NodeID ?? raw.nodeId
    const nodeId =
        typeof nodeIdRaw === 'string' && nodeIdRaw.trim() !== ''
            ? nodeIdRaw
            : null
    const statusRaw = raw.ClientStatus ?? raw.clientStatus
    const clientStatus = typeof statusRaw === 'string' ? statusRaw : null
    const taskStatesRaw = raw.TaskStates ?? raw.taskStates
    const taskStates =
        typeof taskStatesRaw === 'object' &&
        taskStatesRaw !== null &&
        !Array.isArray(taskStatesRaw)
            ? Object.keys(taskStatesRaw)
            : []
    return { id, jobId, nodeId, clientStatus, taskStates }
}
