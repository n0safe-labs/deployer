import type {
    NotificationRoute,
    NotificationRouteChannelReadiness,
    NotificationRouteDigest,
    NotificationRouteDigestFlushCounts,
    NotificationRouteDigestFlushResult,
    NotificationRouteDigestFlusherStatus,
    NotificationRouteDigestStatus,
    NotificationRouteDigestsView,
    NotificationRouteScope,
    NotificationRouteSeverity,
} from '@deployer/bff-contracts/modules/notifications'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The routing screen's words.
 *
 * The API sends facts (scope ids, readiness per channel, a computed overdue
 * flag); this module turns them into the sentences the table shows. Nothing here
 * decides whether a route is configured — that answer is the server's.
 */

/** Copy for the digests panel and flusher health header. */
export const digestCopy = {
    panel: {
        title: 'Digests',
        description:
            'Events a rule held for a digest window. Due rows are flushed by the background worker under claim leases, with deterministic ledger idempotency through the same channels as alerts. Flush due runs the same claim and ledger path explicitly; a channel with no credentials is reported, never called.',
        refresh: 'Refresh',
        flushDue: 'Flush due',
        caption: 'Route digests',
        readWhat: 'the route digests and flusher',
        meta: (dueCount: number, pendingCount: number): string =>
            `${String(dueCount)} due · ${String(pendingCount)} pending`,
        staleTitle: 'This digest view may be out of date',
        staleMessage:
            'The last refresh failed, so you are seeing what was read before. Refresh to try again.',
        columns: {
            event: 'Event',
            rule: 'Rule',
            window: 'Window',
            due: 'Due',
            attempts: 'Attempts',
            status: 'Status',
            claim: 'Claim',
            channels: 'Channels',
        },
        deletedRule: 'Deleted rule',
        emptyTitle: 'No route digests yet',
        emptyHint:
            'A routing rule with a digest window queues its matching events here. The background flusher claims due rows, and recent sent, failed, needs-setup and suppressed rows stay visible.',
        flushRule: 'Flush this rule',
        actionsFor: (title: string): string => `Actions for ${title}`,
        claimOwner: 'Owner',
        claimExpires: 'Expires',
    },
    flusher: {
        title: 'Background flusher',
        description:
            'The background worker claims due route digests under per-row leases and flushes them through the deterministic delivery ledger. Its persisted heartbeat reports the last tick, last success and counts.',
        freshnessLabel: 'Freshness',
        workerLabel: 'Worker lease',
        intervalLabel: 'Interval',
        lastSuccessLabel: 'Last success',
        lastRunLabel: 'Last run',
        lastStartedLabel: 'Last started',
        lastErrorLabel: 'Last error',
        backlogLabel: 'Backlog',
        countsLabel: 'Last successful tick',
        leaseOwner: 'Lease owner',
        leaseExpires: 'Lease expires',
        never: 'Never',
        none: 'None',
        running: 'Running',
        notRunning: 'Not running',
        note: 'Only a successful tick proves the flusher is healthy: a live lease is not success, a failed tick keeps the last successful counts, and the last error clears on the next success.',
        freshness: {
            healthy: {
                word: 'Healthy',
                detail: 'Last successful tick is within twice the flush interval.',
            },
            stale: {
                word: 'Stale',
                detail: 'No successful tick within twice the flush interval.',
            },
            error: {
                word: 'Error',
                detail: 'The last background tick failed; the last successful counts are kept.',
            },
            never_ran: {
                word: 'Never ran',
                detail: 'No background digest flush tick has been recorded yet.',
            },
            never_succeeded: {
                word: 'Never succeeded',
                detail: 'The flusher started but has not recorded a successful tick yet.',
            },
        },
        interval: (seconds: number): string => `${String(seconds)} s`,
    },
    digest: {
        notClaimed: 'No claim',
        claimed: 'Claimed',
        inFlight: 'In flight',
        claimExpired: 'Lease expired',
    },
    toasts: {
        nothingDue: 'Nothing is due',
        flushFailureLabel: 'flush every digest',
        flushSuccess: (detail: string): string => `Flushed ${detail}`,
    },
} as const

export const ROUTE_SCOPES: readonly NotificationRouteScope[] = [
    'platform',
    'project',
    'service',
    'environment',
]

export const ROUTE_SCOPE_LABELS: Readonly<
    Record<NotificationRouteScope, string>
> = {
    platform: 'Platform',
    project: 'Project',
    service: 'Service',
    environment: 'Environment',
}

export function scopeWords(
    route: Pick<
        NotificationRoute,
        'scope' | 'projectId' | 'serviceId' | 'environmentId'
    >
): string {
    switch (route.scope) {
        case 'platform':
            return 'Platform'
        case 'project':
            return `Project ${route.projectId ?? '—'}`
        case 'service':
            return `Service ${route.serviceId ?? '—'}`
        case 'environment':
            return `Environment ${route.environmentId ?? '—'}`
    }
}

/**
 * The three selectable floors.
 *
 * `alert_rules.severity` is a floor, so only a contiguous upper range is
 * expressible. The screen offers these three sets and the server stores the set
 * the operator picked; the route read returns the stored list.
 */
export const ROUTE_FLOORS = [
    {
        value: 'critical',
        label: 'Critical only',
        severities: ['critical'],
    },
    {
        value: 'warning',
        label: 'Warning and above',
        severities: ['warning', 'critical'],
    },
    {
        value: 'info',
        label: 'Info and above',
        severities: ['info', 'warning', 'critical'],
    },
] as const satisfies readonly {
    readonly value: 'critical' | 'warning' | 'info'
    readonly label: string
    readonly severities: readonly NotificationRouteSeverity[]
}[]

export type RouteFloor = (typeof ROUTE_FLOORS)[number]['value']

const SEVERITY_ORDER: readonly NotificationRouteSeverity[] = [
    'critical',
    'warning',
    'info',
    'resolved',
]

const SEVERITY_LABELS: Readonly<Record<NotificationRouteSeverity, string>> = {
    critical: 'Critical',
    warning: 'Warning',
    info: 'Info',
    resolved: 'Recovery',
}

/** The floor a stored set represents; `resolved` is ignored, and only-resolved falls back to info. */
export function severityFloorFrom(
    severities: readonly NotificationRouteSeverity[]
): RouteFloor {
    if (severities.includes('info')) return 'info'
    if (severities.includes('warning')) return 'warning'
    return 'critical'
}

/** The stored set for one chosen floor. */
export function severitiesForFloor(
    floor: RouteFloor
): NotificationRouteSeverity[] {
    const entry = ROUTE_FLOORS.find((candidate) => candidate.value === floor)
    return [...(entry?.severities ?? ROUTE_FLOORS[0].severities)]
}

/**
 * The floor in the operator's words.
 *
 * A legacy non-contiguous row (stored before the floor rule) is shown as the
 * custom set it is, never rounded up to a floor it does not honour.
 */
export function severityWords(
    severities: readonly NotificationRouteSeverity[]
): string {
    if (severities.length === 0) return 'No severity'
    const base = severities.filter((severity) => severity !== 'resolved')
    if (base.length === 0) return 'Recovery only'
    const floor = ROUTE_FLOORS.find(
        (candidate) =>
            candidate.severities.length === base.length &&
            candidate.severities.every((severity) => base.includes(severity))
    )
    const recovery = severities.includes('resolved') ? ' + recovery' : ''
    if (floor !== undefined) return `${floor.label}${recovery}`
    return `Custom: ${SEVERITY_ORDER.filter((severity) =>
        severities.includes(severity)
    )
        .map((severity) => SEVERITY_LABELS[severity])
        .join(', ')}`
}

export function readinessSummary(
    channels: readonly NotificationRouteChannelReadiness[]
): {
    readonly ready: number
    readonly needsSetup: number
    readonly words: string
} {
    const ready = channels.filter((channel) => channel.configured).length
    const needsSetup = channels.length - ready
    if (channels.length === 0)
        return { ready: 0, needsSetup: 0, words: 'No channel' }
    if (needsSetup === 0)
        return { ready, needsSetup, words: `${String(ready)} ready` }
    return {
        ready,
        needsSetup,
        words: `${String(ready)} ready, ${String(needsSetup)} needs setup`,
    }
}

/**
 * The deadline in the operator's words.
 *
 * `overdue` and `overdueByMinutes` are the server's computed facts; the screen
 * never compares a stored flag to its own clock. The relative remaining time is
 * `Time`'s job (it reads the shared tick), so this function stays pure.
 */
export function ackWords(ack: {
    readonly overdue: boolean
    readonly overdueByMinutes: number | null
}): string {
    if (!ack.overdue) return 'On track'
    return `${String(Math.max(1, ack.overdueByMinutes ?? 1))} min late`
}

/** A digest status, one word plus the tone the badge paints. */
export function digestStatusWords(status: NotificationRouteDigestStatus): {
    readonly word: string
    readonly tone: Tone
} {
    switch (status) {
        case 'pending':
            return { word: 'Waiting', tone: 'idle' }
        case 'flushed':
            return { word: 'Sent', tone: 'live' }
        case 'failed':
            return { word: 'Failed', tone: 'fault' }
        case 'not_configured':
            return { word: 'Needs setup', tone: 'idle' }
        case 'suppressed':
            return { word: 'Suppressed', tone: 'idle' }
    }
}

/** The interval a route promises, or a sentence when it asks for none. */
export function windowWords(minutes: number): string {
    if (minutes <= 0) return 'Immediate'
    if (minutes < 60) return `${String(minutes)} min`
    const hours = Math.round(minutes / 60)
    return `${String(hours)} h`
}

const STALE_INTERVAL_MULTIPLIER = 2

function timeMs(value: string | number | Date | null): number | null {
    if (value === null) return null
    const ms =
        value instanceof Date
            ? value.getTime()
            : typeof value === 'number'
              ? value
              : Date.parse(value)
    return Number.isFinite(ms) ? ms : null
}

export type DigestFlusherFreshnessState =
    'healthy' | 'stale' | 'error' | 'never_ran' | 'never_succeeded'

/**
 * Honest freshness from the persisted heartbeat.
 *
 * `lastSuccessAt` is the only proof of success: a live lease is not healthy, a
 * failed tick keeps `lastError` until the next success, and success older than
 * twice the flush interval is stale. The default clock is the server's
 * `generatedAt` so the screen never compares the heartbeat to its own clock.
 */
export function digestFlusherFreshness(
    flusher: Pick<
        NotificationRouteDigestFlusherStatus,
        | 'intervalSeconds'
        | 'lastStartedAt'
        | 'lastFinishedAt'
        | 'lastSuccessAt'
        | 'lastError'
        | 'generatedAt'
    >,
    at: string | number | Date = flusher.generatedAt
): DigestFlusherFreshnessState {
    if (flusher.lastError !== null) return 'error'
    const lastSuccess = timeMs(flusher.lastSuccessAt)
    if (lastSuccess === null) {
        const started =
            timeMs(flusher.lastStartedAt) !== null ||
            timeMs(flusher.lastFinishedAt) !== null
        return started ? 'never_succeeded' : 'never_ran'
    }
    const now = timeMs(at)
    if (now === null) return 'stale'
    const staleAfterMs =
        Math.max(1, flusher.intervalSeconds) * STALE_INTERVAL_MULTIPLIER * 1000
    return now - lastSuccess > staleAfterMs ? 'stale' : 'healthy'
}

export function digestFlusherFreshnessWords(
    state: DigestFlusherFreshnessState
): { readonly word: string; readonly tone: Tone; readonly detail: string } {
    switch (state) {
        case 'healthy':
            return { ...digestCopy.flusher.freshness.healthy, tone: 'live' }
        case 'stale':
            return { ...digestCopy.flusher.freshness.stale, tone: 'fault' }
        case 'error':
            return { ...digestCopy.flusher.freshness.error, tone: 'fault' }
        case 'never_ran':
            return { ...digestCopy.flusher.freshness.never_ran, tone: 'idle' }
        case 'never_succeeded':
            return {
                ...digestCopy.flusher.freshness.never_succeeded,
                tone: 'idle',
            }
    }
}

/** Lease state comes from `running`, which the server computes from the lease expiry. */
export function flusherLeaseWords(
    flusher: Pick<NotificationRouteDigestFlusherStatus, 'running'>
): { readonly word: string; readonly tone: Tone } {
    return flusher.running
        ? { word: digestCopy.flusher.running, tone: 'motion' }
        : { word: digestCopy.flusher.notRunning, tone: 'idle' }
}

export function flusherIntervalWords(seconds: number): string {
    return digestCopy.flusher.interval(seconds)
}

export function flusherBacklogWords(
    dueCount: number,
    pendingCount: number
): string {
    return `${String(dueCount)} due · ${String(pendingCount)} pending`
}

export function flusherCountsWords(
    counts: NotificationRouteDigestFlushCounts
): string {
    return [
        `${String(counts.claimed)} claimed`,
        `${String(counts.flushed)} flushed`,
        `${String(counts.failed)} failed`,
        `${String(counts.notConfigured)} not configured`,
        `${String(counts.suppressed)} suppressed`,
    ].join(' · ')
}

export function digestClaimWords(
    digest: Pick<NotificationRouteDigest, 'claimOwner' | 'claimExpiresAt'>,
    at: string | number | Date
): { readonly word: string; readonly tone: Tone } {
    if (digest.claimOwner === null) {
        return { word: digestCopy.digest.notClaimed, tone: 'idle' }
    }
    if (digest.claimExpiresAt === null) {
        return { word: digestCopy.digest.claimed, tone: 'idle' }
    }
    const expires = timeMs(digest.claimExpiresAt)
    const now = timeMs(at)
    if (expires !== null && now !== null && expires > now) {
        return { word: digestCopy.digest.inFlight, tone: 'motion' }
    }
    return { word: digestCopy.digest.claimExpired, tone: 'fault' }
}

/** Recent rows plus any retryable rows outside the recent slice, deduped by id. */
export function digestRows(
    view: Pick<NotificationRouteDigestsView, 'digests' | 'recentDigests'>
): NotificationRouteDigest[] {
    const seen = new Set<string>()
    const rows: NotificationRouteDigest[] = []
    for (const digest of [...view.recentDigests, ...view.digests]) {
        if (seen.has(digest.id)) continue
        seen.add(digest.id)
        rows.push(digest)
    }
    return rows
}

export type DigestFlushOutcome =
    | { readonly kind: 'none' }
    | { readonly kind: 'failure'; readonly detail: string }
    | { readonly kind: 'success'; readonly detail: string }

/**
 * Typed manual flush summary. `not_configured` and `failed` are failures/needs
 * setup, never a green success, even when another digest flushed.
 */
export function digestFlushOutcome(
    result: Pick<
        NotificationRouteDigestFlushResult,
        | 'results'
        | 'flushedCount'
        | 'failedCount'
        | 'notConfiguredCount'
        | 'suppressedCount'
    >
): DigestFlushOutcome {
    if (result.results.length === 0) return { kind: 'none' }
    const parts: string[] = []
    if (result.flushedCount > 0)
        parts.push(`${String(result.flushedCount)} sent`)
    if (result.failedCount > 0)
        parts.push(`${String(result.failedCount)} failed`)
    if (result.notConfiguredCount > 0)
        parts.push(`${String(result.notConfiguredCount)} needs setup`)
    if (result.suppressedCount > 0)
        parts.push(`${String(result.suppressedCount)} suppressed`)
    const detail = parts.join(', ')
    return result.failedCount > 0 || result.notConfiguredCount > 0
        ? { kind: 'failure', detail }
        : { kind: 'success', detail }
}
