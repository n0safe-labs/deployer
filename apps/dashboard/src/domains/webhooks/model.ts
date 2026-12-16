import type {
    Webhook,
    WebhookCreateBody,
    WebhookDeliveryStatus,
    WebhookEventType,
    WebhookRetryPolicy,
    WebhookUpdateBody,
} from '@deployer/bff-contracts/modules/webhooks'
import type { Tone } from '@deployer/ui/dashboard'

interface EventChoice {
    readonly value: WebhookEventType
    readonly label: string
    readonly hint?: string
}

export const WEBHOOK_EVENT_GROUPS: readonly {
    readonly label: string
    readonly hint: string
    readonly events: readonly EventChoice[]
}[] = [
    {
        label: 'Deployments',
        hint: 'Terminal outcomes and lifecycle changes of a deployment run.',
        events: [
            { value: 'deployment.created', label: 'Deployment created' },
            { value: 'deployment.succeeded', label: 'Deployment succeeded' },
            { value: 'deployment.failed', label: 'Deployment failed' },
            { value: 'deployment.cancelled', label: 'Deployment cancelled' },
            { value: 'deployment.deleted', label: 'Deployment deleted' },
            {
                value: 'deployment.status.updated',
                label: 'Every deployment status change',
                hint: 'Includes queued, building and deploying, not only the terminal states.',
            },
        ],
    },
    {
        label: 'Services',
        hint: 'Service configuration and workload health.',
        events: [
            { value: 'service.created', label: 'Service created' },
            { value: 'service.updated', label: 'Service updated' },
            { value: 'service.deleted', label: 'Service deleted' },
            {
                value: 'service.activation.updated',
                label: 'Service activation changed',
            },
            {
                value: 'service.down',
                label: 'Service down',
                hint: 'Accepted now; it fires once the workload-health producer lands.',
            },
            {
                value: 'service.up',
                label: 'Service recovered',
                hint: 'Accepted now; it fires once the workload-health producer lands.',
            },
        ],
    },
    {
        label: 'Fleet',
        hint: 'Node lifecycle and evacuation.',
        events: [
            { value: 'node.up', label: 'Node up' },
            { value: 'node.down', label: 'Node down' },
            { value: 'node.silent', label: 'Node silent' },
            { value: 'node.removed', label: 'Node removed' },
            {
                value: 'node.workloads.evacuated',
                label: 'Node workloads evacuated',
            },
        ],
    },
    {
        label: 'Mesh',
        hint: 'WireGuard link transitions.',
        events: [
            { value: 'mesh.link.up', label: 'Mesh link up' },
            { value: 'mesh.link.down', label: 'Mesh link down' },
            { value: 'mesh.link.relayed', label: 'Mesh link relayed' },
            { value: 'mesh.handshake.stale', label: 'Mesh handshake stale' },
        ],
    },
    {
        label: 'Platform',
        hint: 'Certificates, approvals and the platform dependency health.',
        events: [
            { value: 'certificate.expiring', label: 'Certificate expiring' },
            { value: 'certificate.expired', label: 'Certificate expired' },
            { value: 'certificate.renewed', label: 'Certificate renewed' },
            { value: 'approval.requested', label: 'Approval requested' },
            {
                value: 'platform.health.down',
                label: 'Platform dependency down',
            },
            {
                value: 'platform.health.up',
                label: 'Platform dependency recovered',
            },
        ],
    },
    {
        label: 'Backups',
        hint: 'Platform and volume backup outcomes.',
        events: [
            {
                value: 'backup.failed',
                label: 'Backup failed',
                hint: 'Accepted now; it fires once a backup producer emits it.',
            },
            {
                value: 'backup.succeeded',
                label: 'Backup succeeded',
                hint: 'Accepted now; it fires once a backup producer emits it.',
            },
        ],
    },
] as const

const BY_VALUE = new Map(
    WEBHOOK_EVENT_GROUPS.flatMap((group) => group.events).map((event) => [
        event.value,
        event,
    ])
)

/** Every contract event must be offered exactly once; the sheet iterates the groups. */
export const WEBHOOK_EVENT_CHOICES: readonly EventChoice[] =
    WEBHOOK_EVENT_GROUPS.flatMap((group) => group.events)

export function eventLabel(value: string): string {
    return BY_VALUE.get(value as WebhookEventType)?.label ?? value
}

export function eventGroupLabel(value: WebhookEventType): string {
    return (
        WEBHOOK_EVENT_GROUPS.find((group) =>
            group.events.some((event) => event.value === value)
        )?.label ?? 'Other'
    )
}

/** A short list summary: the first two labels, then a count. */
export function eventSummary(values: readonly WebhookEventType[]): string {
    if (values.length === 0) return 'No events selected'
    const labels = values.slice(0, 2).map(eventLabel)
    return values.length <= 2
        ? labels.join(' · ')
        : `${labels.join(' · ')} +${String(values.length - 2)} more`
}

export const DELIVERY_STATUS: Record<
    WebhookDeliveryStatus,
    { tone: Tone; word: string }
> = {
    pending: { tone: 'motion', word: 'Pending' },
    delivering: { tone: 'motion', word: 'Sending' },
    retrying: { tone: 'motion', word: 'Retrying' },
    delivered: { tone: 'live', word: 'Delivered' },
    failed: { tone: 'fault', word: 'Failed' },
    'dead-letter': { tone: 'fault', word: 'Dead-lettered' },
}

/**
 * Was this failure "your role may not read this" rather than "the server could
 * not answer"? A 401 is included: an expired session is not a retryable outage.
 */
export function isAccessDenied(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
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

export function hostOfUrl(url: string): string {
    try {
        return new URL(url).host
    } catch {
        return url
    }
}

const duration = (ms: number): string => {
    if (ms >= 60_000 && ms % 60_000 === 0) return `${String(ms / 60_000)} min`
    if (ms >= 1000) return `${String(ms / 1000)} s`
    return `${String(ms)} ms`
}

export function retrySummary(
    retry: Pick<
        WebhookRetryPolicy,
        'maxAttempts' | 'backoffBaseMs' | 'backoffMaxMs'
    >
): string {
    return `${String(retry.maxAttempts)} attempt${
        retry.maxAttempts === 1 ? '' : 's'
    } · ${duration(retry.backoffBaseMs)} → ${duration(
        retry.backoffMaxMs
    )} backoff`
}

/** `Name: value` per line, `#` comments and blank lines ignored. */
export function parseHeadersText(text: string): Record<string, string> {
    const headers: Record<string, string> = {}
    for (const raw of text.split('\n')) {
        const line = raw.trim()
        if (line === '' || line.startsWith('#')) continue
        const separator = line.indexOf(':')
        if (separator <= 0)
            throw new Error(`Expected "Name: value", got "${line}"`)
        const name = line.slice(0, separator).trim()
        const value = line.slice(separator + 1).trim()
        if (name === '') throw new Error('A header name cannot be empty')
        headers[name] = value
    }
    return headers
}

export function headersToText(
    headers: Readonly<Record<string, string>>
): string {
    return Object.entries(headers)
        .map(([name, value]) => `${name}: ${value}`)
        .join('\n')
}

export interface WebhookFormValues {
    readonly name: string
    readonly url: string
    readonly eventTypes: readonly WebhookEventType[]
    readonly enabled: boolean
    readonly active: boolean
    readonly headersText: string
    readonly clearHeaders: boolean
    readonly secret: string
    readonly timeoutMs: string
    readonly maxAttempts: string
    readonly backoffBaseMs: string
    readonly backoffMaxMs: string
    readonly projectId: string
    readonly environmentId: string
}

export type WebhookFormErrors = Partial<
    Record<
        | 'name'
        | 'url'
        | 'eventTypes'
        | 'headersText'
        | 'secret'
        | 'timeoutMs'
        | 'maxAttempts'
        | 'backoffBaseMs'
        | 'backoffMaxMs'
        | 'projectId'
        | 'environmentId',
        string
    >
>

const isHttpUrl = (value: string): boolean => {
    try {
        const url = new URL(value)
        return (
            (url.protocol === 'http:' || url.protocol === 'https:') &&
            url.username === '' &&
            url.password === ''
        )
    } catch {
        return false
    }
}

const inRange = (value: string, min: number, max: number): boolean => {
    const number = Number(value)
    return Number.isInteger(number) && number >= min && number <= max
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const isUuid = (value: string): boolean => UUID_PATTERN.test(value)

/** Pure form validation; the sheet renders these messages beside the fields. */
export function webhookFormIssues(
    values: WebhookFormValues
): WebhookFormErrors {
    const errors: WebhookFormErrors = {}
    if (values.name.trim() === '') errors.name = 'Enter a name for this hook'
    if (values.url.trim() === '') errors.url = 'Enter the destination URL'
    else if (!isHttpUrl(values.url))
        errors.url = 'Enter an http(s) URL without a username or password'
    if (values.eventTypes.length === 0)
        errors.eventTypes = 'Select at least one event'
    if (values.secret !== '' && values.secret.trim().length < 16)
        errors.secret = 'A secret must be at least 16 characters'
    if (!inRange(values.timeoutMs, 1000, 30_000))
        errors.timeoutMs = 'Timeout must be 1000 to 30000 ms'
    if (!inRange(values.maxAttempts, 1, 10))
        errors.maxAttempts = 'Attempts must be 1 to 10'
    if (!inRange(values.backoffBaseMs, 250, 60_000))
        errors.backoffBaseMs = 'Base backoff must be 250 to 60000 ms'
    if (!inRange(values.backoffMaxMs, 1000, 3_600_000))
        errors.backoffMaxMs = 'Maximum backoff must be 1000 to 3600000 ms'
    if (
        errors.backoffBaseMs === undefined &&
        errors.backoffMaxMs === undefined &&
        Number(values.backoffMaxMs) < Number(values.backoffBaseMs)
    )
        errors.backoffMaxMs = 'Maximum backoff must be at least the base'
    const headerIssue = headersIssue(values.headersText)
    if (headerIssue !== null) errors.headersText = headerIssue
    const projectId = values.projectId.trim()
    const environmentId = values.environmentId.trim()
    if (projectId !== '' && !isUuid(projectId))
        errors.projectId = 'Project ID must be a UUID'
    if (environmentId !== '' && !isUuid(environmentId))
        errors.environmentId = 'Environment ID must be a UUID'
    else if (environmentId !== '' && projectId === '')
        errors.environmentId =
            'Set a project ID before scoping to an environment'
    return errors
}

function headersIssue(text: string): string | null {
    if (text.trim() === '') return null
    try {
        parseHeadersText(text)
        return null
    } catch (error) {
        return error instanceof Error ? error.message : 'Invalid headers'
    }
}

/**
 * Build the create/update body from the form.
 *
 * A blank secret is OMITTED: on create the runtime generates one and returns
 * it once in the create answer; on update the stored secret is kept. The sheet
 * only sets it, never reads it back, and an empty field never means "clear".
 */
export function toWebhookBody(
    values: WebhookFormValues,
    editing: boolean
): WebhookCreateBody | WebhookUpdateBody {
    const headersText = values.headersText.trim()
    const headers =
        headersText === '' ? undefined : parseHeadersText(headersText)
    const secret = values.secret.trim()
    const projectId = values.projectId.trim()
    const environmentId = values.environmentId.trim()
    return {
        name: values.name.trim(),
        url: values.url.trim(),
        eventTypes: [...values.eventTypes],
        enabled: values.enabled,
        active: values.active,
        ...(headers === undefined ? {} : { headers }),
        ...(editing && values.clearHeaders ? { headers: null } : {}),
        ...(secret === '' ? {} : { secret }),
        projectId: projectId === '' ? null : projectId,
        environmentId: environmentId === '' ? null : environmentId,
        timeoutMs: Number(values.timeoutMs),
        retry: {
            maxAttempts: Number(values.maxAttempts),
            backoffBaseMs: Number(values.backoffBaseMs),
            backoffMaxMs: Number(values.backoffMaxMs),
        },
    }
}

/** Honest scope summary for a webhook subscription. */
export function webhookScopeLabel(
    webhook: Pick<Webhook, 'projectId' | 'environmentId'>
): string {
    if (webhook.environmentId !== null) return 'Environment'
    if (webhook.projectId !== null) return 'Project'
    return 'Platform-wide'
}

/** True only while the persisted rotation grace expiry is in the future. */
export function webhookRotationGraceActive(
    webhook: Pick<Webhook, 'previousSecretExpiresAt'>,
    nowMs: number = Date.now()
): boolean {
    if (webhook.previousSecretExpiresAt === null) return false
    const expiry = Date.parse(webhook.previousSecretExpiresAt)
    return Number.isFinite(expiry) && expiry > nowMs
}

export function webhookRotationGraceLabel(
    webhook: Pick<Webhook, 'previousSecretExpiresAt'>,
    nowMs: number = Date.now()
): string {
    if (webhook.previousSecretExpiresAt === null)
        return 'No previous secret grace'
    return webhookRotationGraceActive(webhook, nowMs)
        ? `Previous secret accepted until ${webhook.previousSecretExpiresAt}`
        : `Previous secret expired at ${webhook.previousSecretExpiresAt}`
}
