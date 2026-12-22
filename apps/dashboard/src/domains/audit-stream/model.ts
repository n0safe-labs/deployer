import {
    AUDIT_SIEM_BACKOFF_BASE_DEFAULT_MS,
    AUDIT_SIEM_BACKOFF_MAX_DEFAULT_MS,
    AUDIT_SIEM_MAX_ATTEMPTS_DEFAULT,
    AUDIT_SIEM_TIMEOUT_DEFAULT_MS,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'
import type {
    AuditSiemAttemptStatus,
    AuditSiemCheckpoint,
    AuditSiemCreate,
    AuditSiemDeliveries,
    AuditSiemDelivery,
    AuditSiemKind,
    AuditSiemList,
    AuditSiemSink,
    AuditSiemSource,
    AuditSiemStatus,
    AuditSiemTestStatus,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'

import { AUDIT_STREAM_COPY } from './copy'

/** Pure view-model and form helpers for the audit SIEM streams screen. */

export const AUDIT_STREAM_KIND_OPTIONS: readonly {
    readonly value: AuditSiemKind
    readonly label: string
}[] = [
    { value: 'webhook', label: AUDIT_STREAM_COPY.kindLabel.webhook },
    { value: 'splunk_hec', label: AUDIT_STREAM_COPY.kindLabel.splunk_hec },
    { value: 'syslog_tcp', label: AUDIT_STREAM_COPY.kindLabel.syslog_tcp },
]

export const AUDIT_STREAM_TLS_OPTIONS: readonly {
    readonly value: 'off' | 'on'
    readonly label: string
}[] = [
    { value: 'off', label: AUDIT_STREAM_COPY.createTlsOff },
    { value: 'on', label: AUDIT_STREAM_COPY.createTlsOn },
]

/** Strip any URL userinfo/query/fragment defensively before display. */
export function safeEndpointDisplay(endpoint: string): string {
    const trimmed = endpoint.trim()
    if (trimmed === '') return AUDIT_STREAM_COPY.none
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed
    try {
        const parsed = new URL(trimmed)
        parsed.username = ''
        parsed.password = ''
        parsed.search = ''
        parsed.hash = ''
        return parsed.toString()
    } catch {
        return (
            trimmed
                .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1')
                .split('?')[0] ?? trimmed
        )
    }
}

export function enabledLabel(enabled: boolean): string {
    return enabled ? AUDIT_STREAM_COPY.enabled : AUDIT_STREAM_COPY.disabled
}

export function testStatusLabel(status: AuditSiemTestStatus | null): string {
    return status === 'ok'
        ? AUDIT_STREAM_COPY.testStatus.ok
        : status === 'failed'
          ? AUDIT_STREAM_COPY.testStatus.failed
          : AUDIT_STREAM_COPY.testStatus.untested
}

export function kindLabel(kind: AuditSiemKind): string {
    return AUDIT_STREAM_COPY.kindLabel[kind]
}

export function sourceLabel(source: AuditSiemSource): string {
    return AUDIT_STREAM_COPY.sourceLabel[source]
}

export function attemptStatusLabel(status: AuditSiemAttemptStatus): string {
    return AUDIT_STREAM_COPY.attemptStatus[status]
}

export function sinkView(sink: AuditSiemSink) {
    return {
        id: sink.id,
        name: sink.name,
        kind: sink.kind,
        kindLabel: kindLabel(sink.kind),
        scopeLabel: AUDIT_STREAM_COPY.scopeLabel[sink.scope],
        organizationId: sink.organizationId ?? AUDIT_STREAM_COPY.none,
        endpoint: safeEndpointDisplay(sink.endpoint),
        enabled: sink.enabled,
        enabledLabel: enabledLabel(sink.enabled),
        meta: AUDIT_STREAM_COPY.sinkMeta(
            kindLabel(sink.kind),
            AUDIT_STREAM_COPY.scopeLabel[sink.scope],
            enabledLabel(sink.enabled)
        ),
        sources: sink.filter.sources.map((source) => sourceLabel(source)),
        sourcesLabel: AUDIT_STREAM_COPY.sinkSourceFilter(
            sink.filter.sources.map((source) => sourceLabel(source))
        ),
        actionPrefixes: [...sink.filter.actionPrefixes],
        actionPrefixesLabel: AUDIT_STREAM_COPY.sinkPrefixFilter(
            sink.filter.actionPrefixes
        ),
        resourceTypePrefixes: [...sink.filter.resourceTypePrefixes],
        resourceTypePrefixesLabel: AUDIT_STREAM_COPY.sinkPrefixFilter(
            sink.filter.resourceTypePrefixes
        ),
        tls: sink.config.tls,
        retryPolicy: { ...sink.retryPolicy },
        batchSize: sink.batchSize,
        hasCredential: sink.hasCredential,
        credentialLabel: sink.hasCredential
            ? AUDIT_STREAM_COPY.sinkCredentialStored
            : AUDIT_STREAM_COPY.sinkCredentialMissing,
        testLabel: testStatusLabel(sink.lastTestStatus),
        testMeta: AUDIT_STREAM_COPY.sinkTestMeta(
            testStatusLabel(sink.lastTestStatus),
            sink.lastTestAt
        ),
        lastTestError: sink.lastTestError,
        rowVersion: sink.rowVersion,
        createdBy: sink.createdBy ?? AUDIT_STREAM_COPY.none,
        updatedBy: sink.updatedBy ?? AUDIT_STREAM_COPY.none,
        updatedAt: sink.updatedAt,
    }
}

export function sinkRows(
    list: AuditSiemList | undefined
): readonly ReturnType<typeof sinkView>[] {
    return (list?.items ?? []).map(sinkView)
}

export function checkpointView(checkpoint: AuditSiemCheckpoint) {
    const unknownLag = checkpoint.lagEvents === null
    const tone: 'live' | 'fault' | 'idle' = unknownLag
        ? 'idle'
        : checkpoint.lastAttemptStatus === 'failed' ||
            checkpoint.consecutiveFailures > 0
          ? 'fault'
          : 'live'
    return {
        source: checkpoint.source,
        sourceLabel: sourceLabel(checkpoint.source),
        lastDeliveredId: checkpoint.lastDeliveredId,
        lastDeliveredAt: checkpoint.lastDeliveredAt,
        lastDeliveredAtLabel:
            checkpoint.lastDeliveredAt ?? AUDIT_STREAM_COPY.none,
        latestEventId: checkpoint.latestEventId,
        lagEvents: checkpoint.lagEvents,
        lagLabel: unknownLag
            ? AUDIT_STREAM_COPY.statusUnknownLag
            : String(checkpoint.lagEvents),
        unknownLag,
        consecutiveFailures: checkpoint.consecutiveFailures,
        nextAttemptAt: checkpoint.nextAttemptAt,
        lastAttemptAt: checkpoint.lastAttemptAt,
        lastAttemptStatus: checkpoint.lastAttemptStatus,
        lastAttemptStatusLabel:
            checkpoint.lastAttemptStatus === null
                ? AUDIT_STREAM_COPY.none
                : attemptStatusLabel(checkpoint.lastAttemptStatus),
        lastHttpStatus: checkpoint.lastHttpStatus,
        lastHttpStatusLabel:
            checkpoint.lastHttpStatus === null
                ? AUDIT_STREAM_COPY.none
                : String(checkpoint.lastHttpStatus),
        lastError: checkpoint.lastError,
        lastErrorLabel: checkpoint.lastError ?? AUDIT_STREAM_COPY.statusNoError,
        leaseOwner: checkpoint.leaseOwner,
        leaseExpiresAt: checkpoint.leaseExpiresAt,
        leaseLabel:
            checkpoint.leaseOwner !== null && checkpoint.leaseExpiresAt !== null
                ? AUDIT_STREAM_COPY.statusLeaseHeld(
                      checkpoint.leaseOwner,
                      checkpoint.leaseExpiresAt
                  )
                : AUDIT_STREAM_COPY.statusNoLease,
        tone,
        updatedAt: checkpoint.updatedAt,
    }
}

export function statusView(status: AuditSiemStatus) {
    return {
        sink: sinkView(status.sink),
        checkpoints: status.checkpoints.map((checkpoint) => ({
            ...checkpointView(checkpoint),
            tone:
                status.sink.enabled === false
                    ? 'idle'
                    : checkpointView(checkpoint).tone,
        })),
        generatedAt: status.generatedAt,
    }
}

export function deliveryView(delivery: AuditSiemDelivery) {
    return {
        id: delivery.id,
        source: delivery.source,
        sourceLabel: sourceLabel(delivery.source),
        status: delivery.status,
        statusLabel: attemptStatusLabel(delivery.status),
        batchKey: delivery.batchKey,
        attempt: delivery.attempt,
        batchLabel: AUDIT_STREAM_COPY.deliveriesBatch(
            delivery.batchKey,
            delivery.attempt
        ),
        rangeLabel: AUDIT_STREAM_COPY.deliveriesRange(
            delivery.firstEventId,
            delivery.lastEventId,
            delivery.eventCount
        ),
        httpStatus: delivery.httpStatus,
        httpLabel: AUDIT_STREAM_COPY.deliveriesHttp(delivery.httpStatus),
        error: delivery.error,
        deliveredAt: delivery.deliveredAt,
        deliveredLabel: AUDIT_STREAM_COPY.deliveriesDeliveredAt(
            delivery.deliveredAt
        ),
        startedAt: delivery.startedAt,
        finishedAt: delivery.finishedAt,
        tone: (delivery.status === 'delivered' ? 'live' : 'fault') as
            'live' | 'fault',
    }
}

export function deliveryRows(
    page: AuditSiemDeliveries | undefined
): readonly ReturnType<typeof deliveryView>[] {
    return (page?.items ?? []).map(deliveryView)
}

export function parsePrefixList(text: string): readonly string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const part of text.split(/[,\n]/)) {
        const value = part.trim()
        if (value === '' || seen.has(value)) continue
        seen.add(value)
        out.push(value.slice(0, 100))
        if (out.length >= 32) break
    }
    return out
}

export function parseSourceList(text: string): readonly AuditSiemSource[] {
    const seen = new Set<AuditSiemSource>()
    for (const part of text.split(/[,\s]/)) {
        const value = part.trim()
        if (value === 'platform_audit' || value === 'auth_audit') {
            seen.add(value)
        }
    }
    if (seen.size === 0) seen.add('platform_audit')
    return [...seen]
}

export type AuditStreamCreateForm = {
    readonly name: string
    readonly organizationId: string
    readonly kind: AuditSiemKind
    readonly endpoint: string
    readonly credential: string
    readonly sourcesText: string
    readonly actionPrefixesText: string
    readonly resourceTypePrefixesText: string
    readonly tls: boolean
    readonly batchSizeText: string
}

export function createFormToInput(
    form: AuditStreamCreateForm
): AuditSiemCreate | null {
    const name = form.name.trim()
    const endpoint = form.endpoint.trim()
    const credential = form.credential.trim()
    const organizationId = form.organizationId.trim()
    const batchSize = Number(form.batchSizeText.trim() || '100')
    if (name === '' || endpoint === '') return null
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) {
        return null
    }
    const sources = parseSourceList(form.sourcesText)
    return {
        ...(organizationId === '' ? {} : { organizationId }),
        name,
        kind: form.kind,
        endpoint,
        config: { tls: form.kind === 'syslog_tcp' ? form.tls : false },
        filter: {
            sources: [...sources],
            actionPrefixes: [...parsePrefixList(form.actionPrefixesText)],
            resourceTypePrefixes: [
                ...parsePrefixList(form.resourceTypePrefixesText),
            ],
        },
        retryPolicy: {
            maxAttempts: AUDIT_SIEM_MAX_ATTEMPTS_DEFAULT,
            backoffBaseMs: AUDIT_SIEM_BACKOFF_BASE_DEFAULT_MS,
            backoffMaxMs: AUDIT_SIEM_BACKOFF_MAX_DEFAULT_MS,
            timeoutMs: AUDIT_SIEM_TIMEOUT_DEFAULT_MS,
        },
        batchSize,
        ...(credential === '' || form.kind === 'syslog_tcp'
            ? {}
            : { credential }),
    }
}

export type AuditStreamErrorKind =
    | 'forbidden'
    | 'validation'
    | 'conflict'
    | 'stale'
    | 'unreachable'
    | 'authFailed'
    | 'testFailed'
    | 'notFound'
    | 'dependency'
    | 'unknown'

function fieldOf(value: unknown, key: string): unknown {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined
}

function messageOf(error: unknown): string {
    const direct =
        error instanceof Error
            ? error.message
            : typeof fieldOf(error, 'message') === 'string'
              ? (fieldOf(error, 'message') as string)
              : typeof fieldOf(error, 'reason') === 'string'
                ? (fieldOf(error, 'reason') as string)
                : ''
    return direct.trim()
}

export function classifyAuditStreamError(error: unknown): {
    readonly kind: AuditStreamErrorKind
    readonly code: string | null
    readonly title: string
    readonly message: string
} {
    const status = fieldOf(error, 'status')
    const data = fieldOf(error, 'data')
    const payloadCode = fieldOf(data, 'code')
    const rawCode = fieldOf(error, 'code')
    const code =
        typeof payloadCode === 'string'
            ? payloadCode
            : typeof rawCode === 'string'
              ? rawCode
              : null
    const message = messageOf(error)
    const lower = message.toLowerCase()
    const manualPath = fieldOf(data, 'manualPath')
    const dependency = fieldOf(data, 'dependency')
    const detail =
        message === ''
            ? AUDIT_STREAM_COPY.unknownFallback
            : manualPath !== undefined &&
                typeof manualPath === 'string' &&
                !message.includes(manualPath)
              ? `${message}${dependency !== undefined && typeof dependency === 'string' ? ` (${dependency})` : ''} ${manualPath}`
              : message
    if (
        code === 'sink_unreachable' ||
        message.startsWith('sink_unreachable:') ||
        lower.includes('sink_unreachable')
    ) {
        return {
            kind: 'unreachable',
            code: 'sink_unreachable',
            title: AUDIT_STREAM_COPY.unreachableTitle,
            message: detail,
        }
    }
    if (
        code === 'sink_auth_failed' ||
        message.startsWith('sink_auth_failed:') ||
        lower.includes('sink_auth_failed')
    ) {
        return {
            kind: 'authFailed',
            code: 'sink_auth_failed',
            title: AUDIT_STREAM_COPY.authFailedTitle,
            message: detail,
        }
    }
    if (
        code === 'sink_test_failed' ||
        message.startsWith('sink_test_failed:') ||
        lower.includes('sink_test_failed')
    ) {
        return {
            kind: 'testFailed',
            code: 'sink_test_failed',
            title: AUDIT_STREAM_COPY.failedTitle,
            message: detail,
        }
    }
    if (
        status === 404 ||
        code === 'NOT_FOUND' ||
        lower.includes('does not exist')
    ) {
        return {
            kind: 'notFound',
            code: code ?? 'NOT_FOUND',
            title: AUDIT_STREAM_COPY.notFoundTitle,
            message: message === '' ? AUDIT_STREAM_COPY.errorNotFound : detail,
        }
    }
    if (status === 403 || code === 'FORBIDDEN') {
        return {
            kind: 'forbidden',
            code: code ?? 'FORBIDDEN',
            title: AUDIT_STREAM_COPY.forbiddenTitle,
            message:
                message === '' ? AUDIT_STREAM_COPY.forbiddenFallback : detail,
        }
    }
    if (
        status === 409 ||
        code === 'CONFLICT' ||
        lower.includes('changed elsewhere') ||
        lower.includes('stale')
    ) {
        const stale =
            lower.includes('changed elsewhere') || lower.includes('stale')
        return {
            kind: stale ? 'stale' : 'conflict',
            code: code ?? 'CONFLICT',
            title: stale
                ? AUDIT_STREAM_COPY.staleTitle
                : AUDIT_STREAM_COPY.validationTitle,
            message: stale
                ? message === ''
                    ? AUDIT_STREAM_COPY.staleMessage
                    : detail
                : detail,
        }
    }
    if (
        status === 424 ||
        code === 'FAILED_DEPENDENCY' ||
        lower.includes('dependency')
    ) {
        return {
            kind: 'dependency',
            code: code ?? 'FAILED_DEPENDENCY',
            title: AUDIT_STREAM_COPY.unknownTitle,
            message: detail,
        }
    }
    if (status === 400 || code === 'BAD_REQUEST' || status === 422) {
        return {
            kind: 'validation',
            code: code ?? 'BAD_REQUEST',
            title: AUDIT_STREAM_COPY.validationTitle,
            message: detail,
        }
    }
    return {
        kind: 'unknown',
        code,
        title: AUDIT_STREAM_COPY.unknownTitle,
        message: detail,
    }
}
