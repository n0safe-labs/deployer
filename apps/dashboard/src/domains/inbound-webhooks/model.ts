import type {
    InboundWebhookAuthMode,
    InboundWebhookEndpoint,
    InboundWebhookEndpointCreate,
    InboundWebhookEndpointUpdate,
    InboundWebhookEvent,
    InboundWebhookEventStatus,
    InboundWebhookTestResult,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'
import type { Tone } from '@deployer/ui/dashboard'

import { inboundWebhooksCopy as copy } from './copy'

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EVENT_PATTERN = /^(?:\*|[A-Za-z0-9][A-Za-z0-9_.:-]{0,198}\*?)$/

export const INBOUND_AUTH_MODES: readonly InboundWebhookAuthMode[] = [
    'hmac_sha256',
    'bearer',
]

export const INBOUND_AUTH_MODE_OPTIONS = INBOUND_AUTH_MODES.map((value) => ({
    value,
    label: copy.authMode[value],
}))

export const INBOUND_EVENT_STATUSES: readonly InboundWebhookEventStatus[] = [
    'received',
    'verified',
    'duplicate',
    'rejected',
    'unmatched',
    'triggered',
    'trigger_failed',
    'rate_limited',
]

export const INBOUND_EVENT_STATUS_MODEL: Record<
    InboundWebhookEventStatus,
    { readonly tone: Tone; readonly word: string }
> = {
    received: { tone: 'motion', word: copy.status.received },
    verified: { tone: 'live', word: copy.status.verified },
    duplicate: { tone: 'idle', word: copy.status.duplicate },
    rejected: { tone: 'fault', word: copy.status.rejected },
    unmatched: { tone: 'idle', word: copy.status.unmatched },
    triggered: { tone: 'live', word: copy.status.triggered },
    trigger_failed: { tone: 'fault', word: copy.status.trigger_failed },
    rate_limited: { tone: 'fault', word: copy.status.rate_limited },
}

export const INBOUND_EVENT_STATUS_OPTIONS = INBOUND_EVENT_STATUSES.map(
    (value) => ({
        value,
        label: copy.status[value],
    })
)

export function eventStatusModel(status: InboundWebhookEventStatus): {
    readonly tone: Tone
    readonly word: string
} {
    return INBOUND_EVENT_STATUS_MODEL[status]
}

export function eventStatusHint(status: InboundWebhookEventStatus): string {
    return copy.events.statuses[status]
}

export function authModeLabel(mode: InboundWebhookAuthMode): string {
    return copy.authMode[mode]
}

export function authModeHint(mode: InboundWebhookAuthMode): string {
    return copy.authModeHints[mode]
}

export function parseEventPatternsText(text: string): string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const raw of text.split(/[\n,]+/)) {
        const value = raw.trim()
        if (value === '') continue
        if (seen.has(value)) continue
        seen.add(value)
        out.push(value)
    }
    return out
}

export function eventPatternsText(patterns: readonly string[]): string {
    return patterns.join('\n')
}

export function eventPatternIssues(text: string): string[] {
    const patterns = parseEventPatternsText(text)
    if (patterns.length === 0) return [copy.sheet.validation.eventTypes]
    if (patterns.length > 50) return [copy.sheet.validation.eventTypes]
    if (
        patterns.some(
            (pattern) => pattern.length > 200 || !EVENT_PATTERN.test(pattern)
        )
    ) {
        return [copy.sheet.validation.eventTypes]
    }
    return []
}

export function eventPatternMatches(
    pattern: string,
    eventType: string
): boolean {
    if (pattern === '*') return true
    if (pattern.endsWith('*')) return eventType.startsWith(pattern.slice(0, -1))
    return eventType === pattern
}

export function eventPatternSummary(patterns: readonly string[]): string {
    if (patterns.length === 0) return copy.common.none
    const head = patterns.slice(0, 2).join(' · ')
    return patterns.length <= 2
        ? head
        : `${head} +${String(patterns.length - 2)}`
}

export function endpointUrlPath(endpointId: string): string {
    return `/inbound-webhooks/${endpointId}`
}

export function endpointUrl(
    endpointId: string,
    origin: string | null = null
): string {
    const path = endpointUrlPath(endpointId)
    return origin === null || origin.trim() === ''
        ? path
        : `${origin.replace(/\/+$/, '')}${path}`
}

export function rotationGraceActive(
    endpoint: Pick<InboundWebhookEndpoint, 'previousSecretExpiresAt'>,
    nowMs: number = Date.now()
): boolean {
    if (endpoint.previousSecretExpiresAt === null) return false
    const expires = Date.parse(endpoint.previousSecretExpiresAt)
    return Number.isFinite(expires) && expires > nowMs
}

export function rotationGraceLabel(
    endpoint: Pick<InboundWebhookEndpoint, 'previousSecretExpiresAt'>,
    nowMs: number = Date.now()
): string {
    if (endpoint.previousSecretExpiresAt === null) {
        return copy.catalogue.rotationNever
    }
    if (!rotationGraceActive(endpoint, nowMs)) {
        return copy.catalogue.rotationNever
    }
    return `Previous secret until ${endpoint.previousSecretExpiresAt}`
}

export function runbookBindingLabel(
    endpoint: Pick<InboundWebhookEndpoint, 'runbookId'>
): string {
    return endpoint.runbookId ?? copy.catalogue.noRunbook
}

export function endpointStateModel(
    endpoint: Pick<InboundWebhookEndpoint, 'enabled'>
): { readonly tone: Tone; readonly word: string } {
    return endpoint.enabled
        ? { tone: 'live', word: copy.common.enabled }
        : { tone: 'idle', word: copy.common.disabled }
}

export function isInboundAccessDenied(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        readonly code?: unknown
        readonly status?: unknown
        readonly data?: {
            readonly status?: unknown
            readonly code?: unknown
        } | null
    }
    const denied = (value: unknown): boolean =>
        value === 401 ||
        value === 403 ||
        value === 'UNAUTHORIZED' ||
        value === 'FORBIDDEN'
    return (
        denied(candidate.code) ||
        denied(candidate.status) ||
        denied(candidate.data?.status) ||
        denied(candidate.data?.code)
    )
}

export type InboundWebhookFormValues = {
    readonly name: string
    readonly projectId: string
    readonly enabled: boolean
    readonly authMode: InboundWebhookAuthMode
    readonly eventTypesText: string
    readonly maxPayloadBytes: string
    readonly rateLimitPerMinute: string
    readonly runbookId: string
    readonly dedupeKey: string
    readonly reason: string
    readonly secret: string
}

export function emptyInboundWebhookForm(): InboundWebhookFormValues {
    return {
        name: '',
        projectId: '',
        enabled: true,
        authMode: 'hmac_sha256',
        eventTypesText: 'deployment.*',
        maxPayloadBytes: '65536',
        rateLimitPerMinute: '60',
        runbookId: '',
        dedupeKey: '',
        reason: '',
        secret: '',
    }
}

export function endpointToForm(
    endpoint: InboundWebhookEndpoint
): InboundWebhookFormValues {
    const dedupeKey =
        typeof endpoint.runbookTriggerConfig.dedupeKey === 'string'
            ? endpoint.runbookTriggerConfig.dedupeKey
            : ''
    const reason =
        typeof endpoint.runbookTriggerConfig.reason === 'string'
            ? endpoint.runbookTriggerConfig.reason
            : ''
    return {
        name: endpoint.name,
        projectId: endpoint.projectId ?? '',
        enabled: endpoint.enabled,
        authMode: endpoint.authMode,
        eventTypesText: eventPatternsText(endpoint.eventTypes),
        maxPayloadBytes: String(endpoint.maxPayloadBytes),
        rateLimitPerMinute: String(endpoint.rateLimitPerMinute),
        runbookId: endpoint.runbookId ?? '',
        dedupeKey,
        reason,
        secret: '',
    }
}

function parseInteger(value: string): number | null {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const parsed = Number(trimmed)
    return Number.isInteger(parsed) ? parsed : Number.NaN
}

export function formIssues(
    values: InboundWebhookFormValues,
    options: { readonly editing: boolean }
): string[] {
    const issues: string[] = []
    const name = values.name.trim()
    if (name.length === 0 || name.length > 120) {
        issues.push(copy.sheet.validation.name)
    }
    const projectId = values.projectId.trim()
    if (projectId !== '' && !UUID_PATTERN.test(projectId)) {
        issues.push(copy.sheet.validation.projectId)
    }
    issues.push(...eventPatternIssues(values.eventTypesText))
    const maxPayload = parseInteger(values.maxPayloadBytes)
    if (
        maxPayload === null ||
        !Number.isInteger(maxPayload) ||
        maxPayload < 256 ||
        maxPayload > 1_048_576
    ) {
        issues.push(copy.sheet.validation.maxPayloadBytes)
    }
    const rateLimit = parseInteger(values.rateLimitPerMinute)
    if (
        rateLimit === null ||
        !Number.isInteger(rateLimit) ||
        rateLimit < 1 ||
        rateLimit > 10_000
    ) {
        issues.push(copy.sheet.validation.rateLimit)
    }
    const runbookId = values.runbookId.trim()
    if (runbookId !== '' && !UUID_PATTERN.test(runbookId)) {
        issues.push(copy.sheet.validation.runbookId)
    }
    if (values.dedupeKey.trim().length > 200) {
        issues.push(copy.sheet.validation.dedupeKey)
    }
    if (values.reason.trim().length > 2_000) {
        issues.push(copy.sheet.validation.reason)
    }
    const secret = values.secret.trim()
    if (
        !options.editing &&
        secret !== '' &&
        (secret.length < 16 || secret.length > 256)
    ) {
        issues.push(copy.sheet.validation.secret)
    }
    return issues
}

function runbookTriggerConfigOf(values: InboundWebhookFormValues): {
    readonly dedupeKey?: string
    readonly reason?: string
} {
    const dedupeKey = values.dedupeKey.trim()
    const reason = values.reason.trim()
    return {
        ...(dedupeKey === '' ? {} : { dedupeKey }),
        ...(reason === '' ? {} : { reason }),
    }
}

export function toCreateInput(
    values: InboundWebhookFormValues
): InboundWebhookEndpointCreate {
    const projectId = values.projectId.trim()
    const runbookId = values.runbookId.trim()
    const secret = values.secret.trim()
    return {
        name: values.name.trim(),
        projectId: projectId === '' ? null : projectId,
        enabled: values.enabled,
        authMode: values.authMode,
        eventTypes: parseEventPatternsText(values.eventTypesText),
        maxPayloadBytes: Number(values.maxPayloadBytes),
        rateLimitPerMinute: Number(values.rateLimitPerMinute),
        runbookId: runbookId === '' ? null : runbookId,
        runbookTriggerConfig: runbookTriggerConfigOf(values),
        ...(secret === '' ? {} : { secret }),
    }
}

export function toUpdateInput(
    values: InboundWebhookFormValues,
    expectedRowVersion: number
): InboundWebhookEndpointUpdate {
    const projectId = values.projectId.trim()
    const runbookId = values.runbookId.trim()
    return {
        name: values.name.trim(),
        projectId: projectId === '' ? null : projectId,
        enabled: values.enabled,
        authMode: values.authMode,
        eventTypes: parseEventPatternsText(values.eventTypesText),
        maxPayloadBytes: Number(values.maxPayloadBytes),
        rateLimitPerMinute: Number(values.rateLimitPerMinute),
        runbookId: runbookId === '' ? null : runbookId,
        runbookTriggerConfig: runbookTriggerConfigOf(values),
        expectedRowVersion,
    }
}

export function rotateSecretIssues(
    secretText: string,
    graceText: string
): string[] {
    const issues: string[] = []
    const secret = secretText.trim()
    if (secret !== '' && (secret.length < 16 || secret.length > 256)) {
        issues.push(copy.rotate.validation.secret)
    }
    const grace = parseInteger(graceText)
    if (
        grace === null ||
        !Number.isInteger(grace) ||
        grace < 0 ||
        grace > 86_400
    ) {
        issues.push(copy.rotate.validation.grace)
    }
    return issues
}

export function toRotateInput(
    secretText: string,
    graceText: string,
    expectedRowVersion?: number
): {
    readonly secret?: string
    readonly graceSeconds: number
    readonly expectedRowVersion?: number
} {
    const secret = secretText.trim()
    return {
        ...(secret === '' ? {} : { secret }),
        graceSeconds: Number(graceText || '3600'),
        ...(expectedRowVersion === undefined ? {} : { expectedRowVersion }),
    }
}

export function redactedPayloadText(
    payload: Readonly<Record<string, unknown>>
): string {
    try {
        return JSON.stringify(payload, null, 2) ?? '{}'
    } catch {
        return '{}'
    }
}

export function testResultSummary(result: InboundWebhookTestResult): string {
    return copy.test.success(result.runbook?.name ?? null)
}

export function eventRunbookLabel(event: InboundWebhookEvent): string {
    if (event.matchedRunbookId === null) return copy.catalogue.noRunbook
    if (event.runbookRunId === null) return event.matchedRunbookId
    return `${event.matchedRunbookId} · ${event.runbookRunId}`
}

export function eventRunbookColumn(event: InboundWebhookEvent): string {
    if (event.runbookRunId !== null) return event.runbookRunId
    if (event.matchedRunbookId !== null) return event.matchedRunbookId
    return copy.events.noRunbookRun
}
