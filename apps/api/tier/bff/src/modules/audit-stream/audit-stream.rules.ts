import { createHash, createHmac, randomBytes } from 'node:crypto'

import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'
import {
    UnsafeNotificationTarget,
    assertSafeNotificationUrl,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import type {
    AuditSiemEvent,
    AuditSiemOutboundRequest,
    AuditSiemSinkRecord,
    AuditSiemTransportResult,
} from './audit-stream.port'

export type AuditSiemSource = 'platform_audit' | 'auth_audit'
export type AuditSiemKind = 'webhook' | 'splunk_hec' | 'syslog_tcp'
export type AuditSiemTestStatus = 'ok' | 'failed'
export type AuditSiemAttemptStatus = 'delivered' | 'failed'
export type AuditSiemConfig = {
    readonly tls?: boolean
}
export type AuditSiemRetryPolicy = {
    readonly maxAttempts: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
    readonly timeoutMs: number
}

export type AuditSiemActor = {
    readonly userId: string | null
    readonly label: string
    readonly role?: string | null
    readonly organizationIds?: readonly string[]
}

export const AUDIT_SIEM_REDACTED = '[redacted]'
const SECRET_KEY =
    /(secret|token|password|passwd|authorization|credential|api[-_]?key|private[-_]?key|cookie|signature|session)/i
const MAX_STRING = 2000
const MAX_ARRAY = 100
const MAX_KEYS = 100
const MAX_DEPTH = 5

export const AUDIT_SIEM_MANUAL_NETWORK_PATH =
    'Verify outbound network/DNS egress from the BFF host to the sink endpoint, then retry the connection test or inspect the persisted delivery ledger.'

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

export function generateAuditSiemCredential(): string {
    return randomBytes(32).toString('hex')
}

export function sanitizeAuditSiemMetadataValue(
    value: unknown,
    depth = 0,
    seen = new WeakSet<object>()
): unknown {
    if (value === null || value === undefined) return null
    if (typeof value === 'string')
        return value.length <= MAX_STRING
            ? value
            : `${value.slice(0, MAX_STRING)}…`
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value === 'boolean') return value
    if (typeof value === 'bigint') return value.toString()
    if (value instanceof Date) return value.toISOString()
    if (typeof value !== 'object') return null
    if (depth >= MAX_DEPTH) return '[truncated]'
    if (seen.has(value)) return '[cycle]'
    seen.add(value)
    try {
        if (Array.isArray(value)) {
            const out = value
                .slice(0, MAX_ARRAY)
                .map((item) =>
                    sanitizeAuditSiemMetadataValue(item, depth + 1, seen)
                )
            if (value.length > MAX_ARRAY) out.push('[truncated]')
            return out
        }
        const entries = Object.entries(value as Record<string, unknown>)
        const out: Record<string, unknown> = {}
        for (const [key, item] of entries.slice(0, MAX_KEYS)) {
            out[key] = SECRET_KEY.test(key)
                ? AUDIT_SIEM_REDACTED
                : sanitizeAuditSiemMetadataValue(item, depth + 1, seen)
        }
        if (entries.length > MAX_KEYS) out._truncatedKeys = true
        return out
    } finally {
        seen.delete(value)
    }
}

/** Redact a free-form diagnostic/error sentence. Never returns a token or line break. */
export function sanitizeAuditSiemError(
    value: unknown,
    secrets: readonly (string | null | undefined)[] = [],
    max = 1024
): string {
    const raw =
        value instanceof Error
            ? value.message
            : typeof value === 'string'
              ? value
              : typeof value === 'object' &&
                  value !== null &&
                  'message' in value &&
                  typeof (value as { readonly message?: unknown }).message ===
                      'string'
                ? (value as { readonly message: string }).message
                : String(value)
    let text = raw.replace(/\s+/g, ' ').trim()
    for (const secret of secrets) {
        if (secret !== null && secret !== undefined && secret.length >= 4) {
            text = text.split(secret).join(AUDIT_SIEM_REDACTED)
        }
    }
    text = text
        .replace(
            /\b(authorization)\s*[:=]\s*\S+/gi,
            `$1 ${AUDIT_SIEM_REDACTED}`
        )
        .replace(/\b(splunk)\s+\S+/gi, `$1 ${AUDIT_SIEM_REDACTED}`)
        .replace(/\b(bearer)\s+\S+/gi, `$1 ${AUDIT_SIEM_REDACTED}`)
        .replace(
            /((?:secret|token|password|passwd|api[-_]?key|credential|cookie)\s*[:=]\s*)\S+/gi,
            `$1${AUDIT_SIEM_REDACTED}`
        )
    const bounded = text.length <= max ? text : `${text.slice(0, max)}…`
    return bounded === '' ? 'unknown sink failure' : bounded
}

export type SyslogEndpoint = {
    readonly host: string
    readonly port: number
}

export function parseSyslogEndpoint(endpoint: string): SyslogEndpoint | null {
    const trimmed = endpoint.trim()
    const bracketed = /^\[([^\]]+)\]:(\d{1,5})$/.exec(trimmed)
    const plain = /^([^:\s/]+):(\d{1,5})$/.exec(trimmed)
    const host = bracketed?.[1] ?? plain?.[1]
    const portText = bracketed?.[2] ?? plain?.[2]
    if (host === undefined || portText === undefined) return null
    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null
    if (/[\s/@?#\r\n]/.test(host) || host.includes('..')) return null
    return { host, port }
}

export type EndpointValidation =
    | { readonly ok: true; readonly endpoint: string }
    | { readonly ok: false; readonly reason: string }

/**
 * Validate an endpoint with the platform SSRF guard (same rule set as outbound
 * webhooks): http(s) for webhook/HEC, host:port for syslog, public addresses
 * only, no URL userinfo/query/fragment. `resolve` is injectable for tests.
 */
export async function validateAuditSiemEndpoint(
    kind: AuditSiemKind,
    rawEndpoint: string,
    options: TargetGuardOptions = {}
): Promise<EndpointValidation> {
    const endpoint = rawEndpoint.trim()
    if (endpoint.length === 0 || endpoint.length > 2048) {
        return {
            ok: false,
            reason: 'Endpoint must be between 1 and 2048 characters.',
        }
    }
    if (kind === 'syslog_tcp') {
        const parsed = parseSyslogEndpoint(endpoint)
        if (parsed === null) {
            return { ok: false, reason: 'Syslog endpoints must be host:port.' }
        }
        const hostUrl =
            parsed.host.includes(':') && !parsed.host.startsWith('[')
                ? `https://[${parsed.host}]`
                : `https://${parsed.host}`
        try {
            await assertSafeNotificationUrl(hostUrl, {
                allowInsecure: true,
                ...options,
            })
        } catch (error) {
            if (error instanceof UnsafeNotificationTarget) {
                return {
                    ok: false,
                    reason: `sink_endpoint_refused: ${error.message.replace(/^Notification target/, 'Sink endpoint')}`,
                }
            }
            return {
                ok: false,
                reason: 'The syslog endpoint host could not be validated.',
            }
        }
        return { ok: true, endpoint }
    }

    let parsed: URL
    try {
        parsed = new URL(endpoint)
    } catch {
        return { ok: false, reason: 'Enter a valid http(s) endpoint URL.' }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
            ok: false,
            reason: 'Only http and https endpoints are supported.',
        }
    }
    if (parsed.username !== '' || parsed.password !== '') {
        return {
            ok: false,
            reason: 'Endpoint URLs may not contain embedded credentials.',
        }
    }
    if (parsed.search !== '' || parsed.hash !== '') {
        return {
            ok: false,
            reason: 'Endpoint URLs may not contain a query string or fragment.',
        }
    }
    try {
        await assertSafeNotificationUrl(endpoint, {
            allowInsecure: true,
            ...options,
        })
    } catch (error) {
        if (error instanceof UnsafeNotificationTarget) {
            return {
                ok: false,
                reason: `sink_endpoint_refused: ${error.message.replace(/^Notification target/, 'Sink endpoint')}`,
            }
        }
        return {
            ok: false,
            reason: 'The endpoint URL could not be validated.',
        }
    }
    return { ok: true, endpoint }
}

export function buildAuditSiemTestEndpointRequest(
    sink: Pick<
        AuditSiemSinkRecord,
        'id' | 'kind' | 'endpoint' | 'config' | 'name' | 'retryPolicy'
    >,
    message: string,
    credential: string | null,
    now: Date
): AuditSiemOutboundRequest {
    const sentAt = now.toISOString()
    const timeoutMs = sink.retryPolicy.timeoutMs
    if (sink.kind === 'syslog_tcp') {
        const parsed = parseSyslogEndpoint(sink.endpoint)
        if (parsed === null) {
            throw new Error('Invalid syslog endpoint')
        }
        const payload = JSON.stringify({
            kind: 'audit_siem.test',
            sinkId: sink.id,
            message,
            sentAt,
        })
        return {
            kind: 'syslog',
            host: parsed.host,
            port: parsed.port,
            tls: sink.config.tls === true,
            lines: [renderSyslogLine(sink.name, 'AUDIT', payload, now)],
            timeoutMs,
        }
    }
    if (sink.kind === 'splunk_hec') {
        const event = {
            kind: 'audit_siem.test',
            sinkId: sink.id,
            message,
            sentAt,
        }
        const line = JSON.stringify({
            time: Math.floor(now.getTime() / 1000),
            source: 'deployer:audit:test',
            sourcetype: 'deployer:audit',
            host: 'deployer',
            event,
        })
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'X-Audit-Siem-Test': '1',
        }
        if (credential !== null) {
            headers.Authorization = `Splunk ${credential}`
        }
        return {
            kind: 'http',
            url: hecEventUrl(sink.endpoint),
            method: 'POST',
            headers,
            body: `${line}\n`,
            timeoutMs,
        }
    }
    const body = JSON.stringify({
        kind: 'audit_siem.test',
        sinkId: sink.id,
        message,
        sentAt,
    })
    const timestamp = String(Math.floor(now.getTime() / 1000))
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Audit-Siem-Test': '1',
        'X-Audit-Siem-Timestamp': timestamp,
    }
    if (credential !== null) {
        headers['X-Deployer-Audit-Signature'] = `v1=${createHmac(
            'sha256',
            credential
        )
            .update(`${timestamp}.${sink.id}.${body}`)
            .digest('hex')}`
    }
    return {
        kind: 'http',
        url: sink.endpoint,
        method: 'POST',
        headers,
        body,
        timeoutMs,
    }
}

function renderSyslogLine(
    hostname: string,
    msgId: string,
    payload: string,
    now: Date
): string {
    const safeHost = hostname.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 255)
    const safeMsgId =
        msgId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 32) || 'AUDIT'
    const timestamp = now.toISOString()
    return `<85>1 ${timestamp} ${safeHost || 'deployer'} deployer-audit - ${safeMsgId} - ${payload.replace(/[\r\n]+/g, ' ')}\n`
}

function hecEventUrl(endpoint: string): string {
    const url = new URL(endpoint)
    const trimmed = url.pathname.replace(/\/+$/, '')
    if (!trimmed.endsWith('/services/collector/event')) {
        url.pathname = `${trimmed}/services/collector/event`
    }
    return url.toString()
}

export function authorizeReadSink(
    actor: AuditSiemActor,
    organizationId: string | null
): boolean {
    if (actor.role === 'superAdmin') return true
    if (organizationId === null) return true
    return actor.organizationIds?.includes(organizationId) === true
}

/** Platform-scoped sinks are superAdmin-only; org sinks need admin + membership. */
export function authorizeMutateSink(
    actor: AuditSiemActor,
    organizationId: string | null
):
    | { readonly allowed: true }
    | { readonly allowed: false; readonly reason: string } {
    if (actor.role === 'superAdmin') return { allowed: true }
    if (actor.role !== 'admin') {
        return {
            allowed: false,
            reason: 'Only a platform administrator may change audit SIEM sinks.',
        }
    }
    if (organizationId === null) {
        return {
            allowed: false,
            reason: 'Platform-scoped audit SIEM sinks require a superAdmin.',
        }
    }
    if (actor.organizationIds?.includes(organizationId) !== true) {
        return {
            allowed: false,
            reason: 'You do not have access to that organization scope.',
        }
    }
    return { allowed: true }
}

export function normalizeAuditSiemFilterInput(input: {
    readonly sources: readonly AuditSiemSource[]
    readonly actionPrefixes: readonly string[]
    readonly resourceTypePrefixes: readonly string[]
}): {
    readonly ok: boolean
    readonly reason: string | null
    readonly sources: readonly AuditSiemSource[]
    readonly actionPrefixes: readonly string[]
    readonly resourceTypePrefixes: readonly string[]
} {
    const sources = [...new Set(input.sources)]
    if (sources.length < 1 || sources.length > 2) {
        return {
            ok: false,
            reason: 'Select one or two audit sources.',
            sources,
            actionPrefixes: [],
            resourceTypePrefixes: [],
        }
    }
    const clean = (values: readonly string[], label: string) => {
        const normalized = [...new Set(values.map((value) => value.trim()))]
        if (normalized.some((value) => value === '' || value.length > 100)) {
            return {
                error: `${label} must be 1-100 characters each.`,
                values: normalized,
            }
        }
        if (normalized.length > 32) {
            return {
                error: `At most 32 ${label} are allowed.`,
                values: normalized,
            }
        }
        return { error: null, values: normalized }
    }
    const actions = clean(input.actionPrefixes, 'action prefixes')
    if (actions.error !== null) {
        return {
            ok: false,
            reason: actions.error,
            sources,
            actionPrefixes: actions.values,
            resourceTypePrefixes: [],
        }
    }
    const resources = clean(
        input.resourceTypePrefixes,
        'resource type prefixes'
    )
    if (resources.error !== null) {
        return {
            ok: false,
            reason: resources.error,
            sources,
            actionPrefixes: actions.values,
            resourceTypePrefixes: resources.values,
        }
    }
    return {
        ok: true,
        reason: null,
        sources,
        actionPrefixes: actions.values,
        resourceTypePrefixes: resources.values,
    }
}

export function matchesAuditSiemFilter(
    event: Pick<AuditSiemEvent, 'source' | 'action' | 'resourceType'>,
    filter: {
        readonly sources: readonly AuditSiemSource[]
        readonly actionPrefixes: readonly string[]
        readonly resourceTypePrefixes: readonly string[]
    }
): boolean {
    if (!filter.sources.includes(event.source)) return false
    if (
        filter.actionPrefixes.length > 0 &&
        !filter.actionPrefixes.some((prefix) => event.action.startsWith(prefix))
    ) {
        return false
    }
    if (
        filter.resourceTypePrefixes.length > 0 &&
        !filter.resourceTypePrefixes.some((prefix) =>
            event.resourceType.startsWith(prefix)
        )
    ) {
        return false
    }
    return true
}

export function retryBackoffMs(
    policy: Pick<
        AuditSiemRetryPolicy,
        'maxAttempts' | 'backoffBaseMs' | 'backoffMaxMs'
    >,
    attempt: number
): number {
    const exponent = Math.min(
        Math.max(0, attempt - 1),
        Math.max(0, policy.maxAttempts - 1)
    )
    return Math.min(policy.backoffBaseMs * 2 ** exponent, policy.backoffMaxMs)
}

export type AuditSiemBatch = {
    readonly batchKey: string
    readonly source: AuditSiemSource
    readonly sinkId: string
    readonly events: readonly (AuditSiemEvent & {
        readonly dedupeKey: string
    })[]
    readonly firstEventId: number
    readonly lastEventId: number
    readonly count: number
}

export function eventDedupeKey(
    sinkId: string,
    source: AuditSiemSource,
    eventId: number
): string {
    return sha256Hex(`${sinkId}:${source}:${String(eventId)}`)
}

export function batchIdempotencyKey(
    sinkId: string,
    source: AuditSiemSource,
    firstEventId: number,
    lastEventId: number
): string {
    return sha256Hex(
        `${sinkId}:${source}:${String(firstEventId)}:${String(lastEventId)}`
    )
}

export function buildAuditSiemBatch(
    sinkId: string,
    source: AuditSiemSource,
    events: readonly AuditSiemEvent[]
): AuditSiemBatch {
    const wrapped = events.map((event) => ({
        ...event,
        dedupeKey: eventDedupeKey(sinkId, source, event.id),
    }))
    const firstEventId = events[0]?.id ?? 0
    const lastEventId = events[events.length - 1]?.id ?? 0
    return {
        batchKey: batchIdempotencyKey(
            sinkId,
            source,
            firstEventId,
            lastEventId
        ),
        source,
        sinkId,
        events: wrapped,
        firstEventId,
        lastEventId,
        count: wrapped.length,
    }
}

export function buildAuditSiemBatchRequest(input: {
    readonly sink: Pick<
        AuditSiemSinkRecord,
        'id' | 'kind' | 'endpoint' | 'config' | 'name' | 'retryPolicy'
    >
    readonly batch: AuditSiemBatch
    readonly credential: string | null
    readonly now: Date
}): AuditSiemOutboundRequest {
    const { sink, batch, credential, now } = input
    const timeoutMs = sink.retryPolicy.timeoutMs
    if (sink.kind === 'syslog_tcp') {
        const parsed = parseSyslogEndpoint(sink.endpoint)
        if (parsed === null) throw new Error('Invalid syslog endpoint')
        return {
            kind: 'syslog',
            host: parsed.host,
            port: parsed.port,
            tls: sink.config.tls === true,
            lines: batch.events.map((event) =>
                renderSyslogLine(
                    sink.name,
                    event.action,
                    JSON.stringify({
                        batchKey: batch.batchKey,
                        sinkId: batch.sinkId,
                        source: batch.source,
                        event,
                    }),
                    now
                )
            ),
            timeoutMs,
        }
    }
    if (sink.kind === 'splunk_hec') {
        const body = `${batch.events
            .map((event) =>
                JSON.stringify({
                    time: Math.floor(
                        new Date(event.occurredAt).getTime() / 1000
                    ),
                    source: `deployer:audit:${batch.source}`,
                    sourcetype: 'deployer:audit',
                    host: 'deployer',
                    event,
                    fields: {
                        batchKey: batch.batchKey,
                        eventId: event.eventId,
                        dedupeKey: event.dedupeKey,
                    },
                })
            )
            .join('\n')}\n`
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'X-Audit-Siem-Batch-Key': batch.batchKey,
            'X-Audit-Siem-Source': batch.source,
            'X-Audit-Siem-Sink': sink.id,
        }
        if (credential !== null) {
            headers.Authorization = `Splunk ${credential}`
        }
        return {
            kind: 'http',
            url: hecEventUrl(sink.endpoint),
            method: 'POST',
            headers,
            body,
            timeoutMs,
        }
    }
    const body = JSON.stringify({
        batchKey: batch.batchKey,
        sinkId: batch.sinkId,
        source: batch.source,
        count: batch.count,
        events: batch.events,
    })
    const timestamp = String(Math.floor(now.getTime() / 1000))
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Audit-Siem-Batch-Key': batch.batchKey,
        'X-Audit-Siem-Source': batch.source,
        'X-Audit-Siem-Sink': sink.id,
        'X-Audit-Siem-Timestamp': timestamp,
    }
    if (credential !== null) {
        headers['X-Deployer-Audit-Signature'] = `v1=${createHmac(
            'sha256',
            credential
        )
            .update(`${timestamp}.${batch.batchKey}.${body}`)
            .digest('hex')}`
    }
    return {
        kind: 'http',
        url: sink.endpoint,
        method: 'POST',
        headers,
        body,
        timeoutMs,
    }
}

/** Map a transport answer to a success/failure decision, honoring HEC body codes. */
export function interpretAuditSiemTransportResult(
    kind: AuditSiemKind,
    result: AuditSiemTransportResult
):
    | { readonly ok: true; readonly statusCode: number | null }
    | {
          readonly ok: false
          readonly kind: 'unreachable' | 'auth_failed' | 'http_error'
          readonly statusCode: number | null
          readonly reason: string
      } {
    if (!result.ok) {
        return {
            ok: false,
            kind: result.kind,
            statusCode:
                result.kind === 'unreachable' ? null : result.statusCode,
            reason: result.reason,
        }
    }
    if (kind === 'syslog_tcp') {
        return { ok: true, statusCode: result.statusCode }
    }
    if (
        result.statusCode === null ||
        result.statusCode < 200 ||
        result.statusCode >= 300
    ) {
        return {
            ok: false,
            kind:
                result.statusCode === 401 || result.statusCode === 403
                    ? 'auth_failed'
                    : 'http_error',
            statusCode: result.statusCode,
            reason: `HTTP ${String(result.statusCode ?? 0)}`,
        }
    }
    if (kind === 'splunk_hec') {
        let parsed: unknown
        try {
            parsed = JSON.parse(result.body ?? '')
        } catch {
            return {
                ok: false,
                kind: 'http_error',
                statusCode: result.statusCode,
                reason: 'splunk_hec_invalid_response: response was not JSON.',
            }
        }
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            typeof (parsed as { readonly code?: unknown }).code !== 'number'
        ) {
            return {
                ok: false,
                kind: 'http_error',
                statusCode: result.statusCode,
                reason: 'splunk_hec_invalid_response: response has no numeric code.',
            }
        }
        const code = (parsed as { readonly code: number }).code
        if (code !== 0) {
            return {
                ok: false,
                kind: 'http_error',
                statusCode: result.statusCode,
                reason: `splunk_hec_code_${String(code)}`,
            }
        }
    }
    return { ok: true, statusCode: result.statusCode }
}

export function mapPlatformAuditEvent(row: {
    readonly id: number
    readonly occurredAt: Date
    readonly actorUserId: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly summary: string
    readonly metadata: Record<string, unknown> | null
    readonly ip: string | null
    readonly userAgent: string | null
    readonly correlationId: string | null
    readonly requestId: string | null
    readonly traceparent: string | null
    readonly hash: string
}): AuditSiemEvent {
    const meta = row.metadata ?? {}
    const method =
        typeof meta.method === 'string' ? meta.method.slice(0, 16) : undefined
    const rawPath =
        typeof meta.path === 'string'
            ? meta.path.split('?')[0]?.slice(0, 2048)
            : undefined
    const status =
        typeof meta.status === 'number' && Number.isFinite(meta.status)
            ? meta.status
            : undefined
    const changedKeys = Array.isArray(meta.changedKeys)
        ? meta.changedKeys
              .filter((key): key is string => typeof key === 'string')
              .slice(0, 100)
              .map((key) => key.slice(0, 256))
        : undefined
    const reason =
        typeof meta.reason === 'string'
            ? sanitizeAuditSiemError(meta.reason, [], 2000)
            : undefined
    const metadata: Record<string, unknown> = {
        ...(method === undefined ? {} : { method }),
        ...(rawPath === undefined ? {} : { path: rawPath }),
        ...(status === undefined ? {} : { status }),
        ...(changedKeys === undefined ? {} : { changedKeys }),
        ...(reason === undefined ? {} : { reason }),
    }
    return {
        id: row.id,
        source: 'platform_audit',
        eventId: `platform_audit:${String(row.id)}`,
        occurredAt: row.occurredAt.toISOString(),
        action: row.action.slice(0, 200),
        actorId: row.actorUserId?.slice(0, 300) ?? null,
        actorLabel: row.actorLabel.slice(0, 200),
        resourceType: row.resourceType.slice(0, 100),
        resourceId: row.resourceId?.slice(0, 300) ?? null,
        projectId: row.projectId?.slice(0, 300) ?? null,
        serviceId: row.serviceId?.slice(0, 300) ?? null,
        summary: sanitizeAuditSiemError(row.summary, [], 2000),
        metadata,
        ip: row.ip?.slice(0, 100) ?? null,
        userAgent: row.userAgent?.slice(0, 500) ?? null,
        correlationId: row.correlationId?.slice(0, 200) ?? null,
        requestId: row.requestId?.slice(0, 200) ?? null,
        traceparent: row.traceparent?.slice(0, 400) ?? null,
        hash: row.hash,
    }
}

export function mapAuthAuditEvent(row: {
    readonly id: number
    readonly action: string
    readonly actorId: string | null
    readonly targetId: string | null
    readonly ip: string | null
    readonly userAgent: string | null
    readonly detail: Record<string, unknown> | null
    readonly correlationId: string | null
    readonly requestId: string | null
    readonly traceparent: string | null
    readonly createdAt: Date
}): AuditSiemEvent {
    const detail =
        row.detail !== null &&
        typeof row.detail === 'object' &&
        !Array.isArray(row.detail)
            ? (sanitizeAuditSiemMetadataValue(row.detail) as Record<
                  string,
                  unknown
              >)
            : {}
    return {
        id: row.id,
        source: 'auth_audit',
        eventId: `auth_audit:${String(row.id)}`,
        occurredAt: row.createdAt.toISOString(),
        action: row.action.slice(0, 200),
        actorId: row.actorId?.slice(0, 300) ?? null,
        actorLabel: null,
        resourceType: 'auth_audit',
        resourceId: row.targetId?.slice(0, 300) ?? null,
        projectId: null,
        serviceId: null,
        summary: null,
        metadata: detail,
        ip: row.ip?.slice(0, 100) ?? null,
        userAgent: row.userAgent?.slice(0, 500) ?? null,
        correlationId: row.correlationId?.slice(0, 200) ?? null,
        requestId: row.requestId?.slice(0, 200) ?? null,
        traceparent: row.traceparent?.slice(0, 400) ?? null,
        hash: null,
    }
}
