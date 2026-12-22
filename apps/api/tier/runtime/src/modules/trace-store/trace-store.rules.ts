import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    OtlpTraceIngestOutcome,
    OtlpTraceSpanKind,
    OtlpTraceSpanStatus,
} from '@deployer/schema/global/runtime/otlp-trace'

/** The only OTLP/HTTP encoding this endpoint accepts. */
export const OTLP_JSON_CONTENT_TYPE = 'application/json'
export const OTLP_TRACES_PATH = '/observability/otlp/v1/traces'
export const OTLP_REQUIRED_SCOPE = 'logs.write'

/** Hard bounds: per-request body and spans, and per-retention run. */
export const MAX_OTLP_BODY_BYTES = 1024 * 1024
export const MAX_OTLP_SPANS = 512
export const MAX_TRACE_PRUNE_BATCH = 5_000
export const OTLP_TRACE_RETENTION_DAYS_ENV = 'OTLP_TRACE_RETENTION_DAYS'
export const OTLP_TRACE_RETENTION_DAYS_DEFAULT = 30

export const OTLP_JSON_ONLY_MESSAGE =
    'OTLP/HTTP JSON only: send Content-Type: application/json to POST /observability/otlp/v1/traces. Protobuf (application/x-protobuf) is not supported; configure the exporter/collector for OTLP/HTTP JSON or translate spans to OTLP JSON manually.'

export type OtlpRefusalCode =
    | 'otlp_encoding_unsupported'
    | 'otlp_payload_invalid'
    | 'otlp_payload_too_large'

export type ParsedTraceSpan = {
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly serviceName: string
    readonly resourceAttributes: Record<string, string>
    readonly scopeName: string | null
    readonly scopeVersion: string | null
    readonly traceId: string
    readonly spanId: string
    readonly parentSpanId: string | null
    readonly name: string
    readonly kind: OtlpTraceSpanKind
    readonly startedAt: Date
    readonly endedAt: Date
    readonly status: OtlpTraceSpanStatus
    readonly attributes: Record<string, string>
    readonly events: unknown[]
    readonly links: unknown[]
}

export type ParseOtlpResult =
    | {
          readonly ok: true
          readonly spans: ParsedTraceSpan[]
          readonly rejectedSpans: number
          readonly errorMessage: string | null
      }
    | {
          readonly ok: false
          readonly code: OtlpRefusalCode
          readonly detail: string
          readonly message: string
      }

export type TraceIngestAuditInput = {
    readonly organizationId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly outcome: OtlpTraceIngestOutcome
    readonly reason: string | null
    readonly spanCount: number
    readonly rejectedSpanCount: number
    readonly receivedAt: Date
}

export type TraceHttpRequest = {
    readonly headers: Readonly<Record<string, string | undefined>>
    readonly body?: unknown
    readonly contentLength?: string
}

/** The Drizzle repository contract; specs supply an in-memory fake. */
export type TraceStoreRepositoryShape = {
    readonly insertSpans: (spans: readonly ParsedTraceSpan[]) => Promise<number>
    readonly insertAudit: (audit: TraceIngestAuditInput) => Promise<void>
    readonly pruneOlderThan: (
        cutoff: Date,
        limit: number
    ) => Promise<{ readonly spans: number; readonly audits: number }>
}

export function normalizeHeader(
    headers: Readonly<Record<string, string | string[] | undefined>>,
    name: string
): string | undefined {
    const wanted = name.toLowerCase()
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() !== wanted) continue
        if (typeof value === 'string') return value
        if (Array.isArray(value)) return value.join(', ')
        return undefined
    }
    return undefined
}

function contentMediaType(value: string | undefined): string | null {
    if (typeof value !== 'string') return null
    const type = value.split(';')[0]?.trim().toLowerCase()
    return type === undefined || type.length === 0 ? null : type
}

export function isOtlpJsonContentType(value: string | undefined): boolean {
    return contentMediaType(value) === OTLP_JSON_CONTENT_TYPE
}

export function resolveTraceRetentionDays(
    env: Readonly<Record<string, string | undefined>> = process.env,
    fallback: number = OTLP_TRACE_RETENTION_DAYS_DEFAULT
): number {
    const raw = env[OTLP_TRACE_RETENTION_DAYS_ENV]
    if (typeof raw !== 'string' || raw.trim().length === 0) return fallback
    const parsed = Number(raw.trim())
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
        return fallback
    }
    return parsed
}

export function traceRetentionCutoff(now: Date, days: number): Date {
    const safeDays =
        Number.isFinite(days) && days > 0 ? Math.min(3650, Math.trunc(days)) : 1
    return new Date(now.getTime() - safeDays * 24 * 60 * 60 * 1000)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function scalarText(value: unknown): string {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    return ''
}

/** OTLP AnyValue (including nested arrays/kvlists) rendered to one bounded string. */
export function otlpAnyValueText(value: unknown, depth = 0): string {
    if (value === null || value === undefined) return ''
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    if (depth > 6) return ''
    if (Array.isArray(value)) {
        return value
            .map((entry) => otlpAnyValueText(entry, depth + 1))
            .filter((text) => text.length > 0)
            .join(',')
    }
    if (!isRecord(value)) return ''
    if (typeof value.stringValue === 'string') return value.stringValue
    if (value.boolValue !== undefined && value.boolValue !== null) {
        return typeof value.boolValue === 'boolean'
            ? String(value.boolValue)
            : ''
    }
    if (value.intValue !== undefined && value.intValue !== null) {
        return scalarText(value.intValue)
    }
    if (value.doubleValue !== undefined && value.doubleValue !== null) {
        return scalarText(value.doubleValue)
    }
    if (typeof value.bytesValue === 'string') return value.bytesValue
    if (isRecord(value.arrayValue) && Array.isArray(value.arrayValue.values)) {
        return value.arrayValue.values
            .map((entry) => otlpAnyValueText(entry, depth + 1))
            .filter((text) => text.length > 0)
            .join(',')
    }
    if (
        isRecord(value.kvlistValue) &&
        Array.isArray(value.kvlistValue.values)
    ) {
        return value.kvlistValue.values
            .map((entry) => {
                if (!isRecord(entry)) return ''
                const key = typeof entry.key === 'string' ? entry.key : ''
                const text = otlpAnyValueText(entry.value, depth + 1)
                return key.length > 0 && text.length > 0 ? `${key}=${text}` : ''
            })
            .filter((text) => text.length > 0)
            .join(',')
    }
    return ''
}

/** OTLP KeyValue[] -> string map. Returns null when the shape is not an attribute list. */
export function otlpAttributesToRecord(
    value: unknown,
    base: Readonly<Record<string, string>> = {}
): Record<string, string> | null {
    if (value === undefined || value === null) return { ...base }
    if (!Array.isArray(value)) return null
    const attributes: Record<string, string> = { ...base }
    for (const entry of value) {
        if (!isRecord(entry)) return null
        if (typeof entry.key !== 'string' || entry.key.length === 0) {
            return null
        }
        attributes[entry.key] = otlpAnyValueText(entry.value).slice(0, 2048)
    }
    return attributes
}

const SPAN_KIND_BY_NUMBER: readonly OtlpTraceSpanKind[] = [
    'unknown',
    'internal',
    'server',
    'client',
    'producer',
    'consumer',
]

export function otlpSpanKindOf(value: unknown): OtlpTraceSpanKind {
    if (typeof value === 'number' && Number.isInteger(value)) {
        return SPAN_KIND_BY_NUMBER[value] ?? 'unknown'
    }
    if (typeof value !== 'string') return 'unknown'
    const numeric = Number(value)
    if (
        Number.isInteger(numeric) &&
        value.trim().length > 0 &&
        numeric >= 0 &&
        numeric < SPAN_KIND_BY_NUMBER.length
    ) {
        return SPAN_KIND_BY_NUMBER[numeric] ?? 'unknown'
    }
    const word = value.toUpperCase().replace(/^SPAN_KIND_/, '')
    switch (word) {
        case 'INTERNAL':
            return 'internal'
        case 'SERVER':
            return 'server'
        case 'CLIENT':
            return 'client'
        case 'PRODUCER':
            return 'producer'
        case 'CONSUMER':
            return 'consumer'
        default:
            return 'unknown'
    }
}

export function otlpSpanStatusOf(value: unknown): OtlpTraceSpanStatus {
    const code = isRecord(value) ? value.code : value
    if (code === 2 || code === '2') return 'error'
    if (code === 1 || code === '1') return 'ok'
    if (typeof code === 'string') {
        const word = code
            .trim()
            .toUpperCase()
            .replace(/^STATUS_CODE_/, '')
        if (word === 'ERROR' || word === 'STATUS_ERROR') return 'error'
        if (word === 'OK' || word === 'STATUS_OK') return 'ok'
    }
    return 'unset'
}

function parseHexId(value: unknown, width: 16 | 32): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    const pattern = width === 32 ? /^[0-9a-fA-F]{32}$/ : /^[0-9a-fA-F]{16}$/
    return pattern.test(trimmed) ? trimmed.toLowerCase() : null
}

function parseParentSpanId(
    value: unknown
): { readonly ok: true; readonly id: string | null } | { readonly ok: false } {
    if (value === undefined || value === null || value === '') {
        return { ok: true, id: null }
    }
    if (typeof value !== 'string') return { ok: false }
    const trimmed = value.trim()
    if (/^0+$/.test(trimmed) && trimmed.length === 16) {
        return { ok: true, id: null }
    }
    const id = parseHexId(trimmed, 16)
    return id === null ? { ok: false } : { ok: true, id }
}

function parseUnixNano(value: unknown): bigint | null {
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
            return null
        }
        try {
            return BigInt(value)
        } catch {
            return null
        }
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!/^\d+$/.test(trimmed)) return null
        try {
            return BigInt(trimmed)
        } catch {
            return null
        }
    }
    return null
}

function nanoToDate(nanoseconds: bigint): Date | null {
    const millis = nanoseconds / 1_000_000n
    if (millis < 0n || millis > 8_640_000_000_000_000n) return null
    const date = new Date(Number(millis))
    return Number.isNaN(date.getTime()) ? null : date
}

function optionalString(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed.slice(0, 255)
}

function parseSpan(input: {
    readonly raw: unknown
    readonly resourceAttributes: Readonly<Record<string, string>>
    readonly claims: WorkloadAssertionClaims
    readonly scopeName: string | null
    readonly scopeVersion: string | null
}): { readonly span: ParsedTraceSpan } | { readonly rejection: string } {
    if (!isRecord(input.raw)) return { rejection: 'span_not_object' }
    const raw = input.raw

    const traceId = parseHexId(raw.traceId, 32)
    if (traceId === null) return { rejection: 'invalid_trace_id' }
    const spanId = parseHexId(raw.spanId, 16)
    if (spanId === null) return { rejection: 'invalid_span_id' }
    const parent = parseParentSpanId(raw.parentSpanId ?? raw.parentSpanID)
    if (!parent.ok) return { rejection: 'invalid_parent_span_id' }
    if (raw.parentSpanId === spanId || raw.parentSpanID === spanId) {
        return { rejection: 'self_parent_span_id' }
    }

    if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
        return { rejection: 'missing_span_name' }
    }
    if (raw.name.length > 2048) return { rejection: 'span_name_too_long' }

    const startNano = parseUnixNano(raw.startTimeUnixNano)
    const endNano = parseUnixNano(raw.endTimeUnixNano)
    if (startNano === null || endNano === null) {
        return { rejection: 'invalid_timestamp' }
    }
    if (endNano < startNano) return { rejection: 'end_before_start' }
    const startedAt = nanoToDate(startNano)
    const endedAt = nanoToDate(endNano)
    if (startedAt === null || endedAt === null) {
        return { rejection: 'invalid_timestamp' }
    }

    const attributes = otlpAttributesToRecord(raw.attributes)
    if (attributes === null) return { rejection: 'invalid_span_attributes' }

    const eventsRaw = raw.events
    if (
        eventsRaw !== undefined &&
        eventsRaw !== null &&
        (!Array.isArray(eventsRaw) || !eventsRaw.every(isRecord))
    ) {
        return { rejection: 'invalid_span_events' }
    }
    const linksRaw = raw.links
    if (
        linksRaw !== undefined &&
        linksRaw !== null &&
        (!Array.isArray(linksRaw) || !linksRaw.every(isRecord))
    ) {
        return { rejection: 'invalid_span_links' }
    }

    const resourceServiceName =
        input.resourceAttributes['service.name']?.trim() ?? ''
    const serviceName =
        resourceServiceName.length > 0
            ? resourceServiceName
            : input.claims.serviceId

    return {
        span: {
            // Tenant identity is derived only from the verified workload claims.
            organizationId: input.claims.organizationId,
            projectId: input.claims.projectId,
            serviceId: input.claims.serviceId,
            deploymentId: input.claims.deploymentId,
            environment: input.claims.environment,
            serviceName,
            resourceAttributes: { ...input.resourceAttributes },
            scopeName: input.scopeName,
            scopeVersion: input.scopeVersion,
            traceId,
            spanId,
            parentSpanId: parent.id,
            name: raw.name,
            kind: otlpSpanKindOf(raw.kind),
            startedAt,
            endedAt,
            status: otlpSpanStatusOf(raw.status),
            attributes,
            events: Array.isArray(eventsRaw) ? eventsRaw : [],
            links: Array.isArray(linksRaw) ? linksRaw : [],
        },
    }
}

function invalidPayload(detail: string, message: string): ParseOtlpResult {
    return {
        ok: false,
        code: 'otlp_payload_invalid',
        detail,
        message,
    }
}

/**
 * Parse standard OTLP/HTTP JSON `resourceSpans` into tenant-scoped span writes.
 *
 * Structural malformedness (top-level / resourceSpans / scopeSpans / spans
 * shape) refuses the whole request as `otlp_payload_invalid`; malformed
 * individual spans are counted and reported for OTLP partial success. Batch
 * size is bounded before parsing past the limit.
 */
export function parseOtlpTracePayload(
    payload: unknown,
    claims: WorkloadAssertionClaims
): ParseOtlpResult {
    if (!isRecord(payload)) {
        return invalidPayload(
            'payload_not_object',
            'OTLP trace payload must be a JSON object with resourceSpans'
        )
    }
    const resourceSpans = payload.resourceSpans
    if (!Array.isArray(resourceSpans)) {
        return invalidPayload(
            'resource_spans_missing',
            'OTLP trace payload requires a resourceSpans array'
        )
    }

    const spans: ParsedTraceSpan[] = []
    let rejectedSpans = 0
    const rejectionSamples: string[] = []
    let seenSpans = 0

    for (const resourceSpanRaw of resourceSpans) {
        if (!isRecord(resourceSpanRaw)) {
            return invalidPayload(
                'resource_span_invalid',
                'Each resourceSpans item must be an object'
            )
        }
        const resourceRaw = resourceSpanRaw.resource
        if (
            resourceRaw !== undefined &&
            resourceRaw !== null &&
            !isRecord(resourceRaw)
        ) {
            return invalidPayload(
                'resource_invalid',
                'resourceSpans.resource must be an object'
            )
        }
        const resource = isRecord(resourceRaw) ? resourceRaw : {}
        const resourceAttributes = otlpAttributesToRecord(resource.attributes)
        if (resourceAttributes === null) {
            return invalidPayload(
                'resource_attributes_invalid',
                'resource.attributes must be an OTLP KeyValue array'
            )
        }

        const scopeSpansRaw = resourceSpanRaw.scopeSpans
        if (!Array.isArray(scopeSpansRaw)) {
            return invalidPayload(
                'scope_spans_invalid',
                'resourceSpans[].scopeSpans must be an array'
            )
        }
        for (const scopeSpanRaw of scopeSpansRaw) {
            if (!isRecord(scopeSpanRaw)) {
                return invalidPayload(
                    'scope_span_invalid',
                    'Each scopeSpans item must be an object'
                )
            }
            const scopeRaw = scopeSpanRaw.scope
            if (
                scopeRaw !== undefined &&
                scopeRaw !== null &&
                !isRecord(scopeRaw)
            ) {
                return invalidPayload(
                    'scope_invalid',
                    'scopeSpans.scope must be an object'
                )
            }
            const scope = isRecord(scopeRaw) ? scopeRaw : {}
            const scopeName = optionalString(scope.name)
            const scopeVersion = optionalString(scope.version)
            const spansRaw = scopeSpanRaw.spans
            if (!Array.isArray(spansRaw)) {
                return invalidPayload(
                    'spans_invalid',
                    'scopeSpans[].spans must be an array'
                )
            }
            const rawSpans = spansRaw
            for (const rawSpan of rawSpans) {
                seenSpans += 1
                if (seenSpans > MAX_OTLP_SPANS) {
                    return {
                        ok: false,
                        code: 'otlp_payload_too_large',
                        detail: 'span_batch_limit_exceeded',
                        message: `OTLP trace batch exceeds the ${String(MAX_OTLP_SPANS)} span limit`,
                    }
                }
                const parsed = parseSpan({
                    raw: rawSpan,
                    resourceAttributes,
                    claims,
                    scopeName,
                    scopeVersion,
                })
                if ('rejection' in parsed) {
                    rejectedSpans += 1
                    if (rejectionSamples.length < 3) {
                        rejectionSamples.push(parsed.rejection)
                    }
                    continue
                }
                spans.push(parsed.span)
            }
        }
    }

    if (rejectedSpans === 0) {
        return { ok: true, spans, rejectedSpans: 0, errorMessage: null }
    }
    const samples =
        rejectionSamples.length === 0
            ? ''
            : `: ${rejectionSamples.join(', ')}${rejectedSpans > rejectionSamples.length ? ', …' : ''}`
    return {
        ok: true,
        spans,
        rejectedSpans,
        errorMessage: `${String(rejectedSpans)} of ${String(seenSpans)} spans rejected${samples}`,
    }
}
