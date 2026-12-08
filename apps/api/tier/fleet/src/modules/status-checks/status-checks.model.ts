import type {
    StatusCheckCertificate,
    StatusCheckCertificateState,
    StatusCheckLastProbe,
    StatusCheckServiceState,
    StatusCheckUptime,
} from '@deployer/fleet-contracts/modules/status-checks/contracts'

/**
 * The synthetic checker's arithmetic, with no database, socket or clock of its own.
 *
 * Every decision the checker makes about "is this service up?" is one of these
 * functions. The repository stores samples and the scheduler opens sockets; those are
 * boundaries. Keeping the verdicts here is what makes them testable without a clock,
 * a network or a container.
 */

/** A certificate enters `expiring` this long before it stops working. */
export const CERTIFICATE_EXPIRING_WINDOW_MS = 14 * 24 * 60 * 60 * 1000

/** Samples older than this are deleted by the sweep; the window is also the widest uptime bucket. */
export const STATUS_CHECK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Below this many samples a window answers `unknown`.
 *
 * One probe is an anecdote, not an uptime. Three is the point where "up" and "down" can
 * both have been observed; a window that has not seen that much is reported as unknown
 * rather than as a perfect score.
 */
export const MIN_UPTIME_SAMPLES = 3

/** How often the scheduler probes every enabled service. */
export const STATUS_CHECK_INTERVAL_MS = 5 * 60 * 1000

/**
 * A sample older than this is not evidence of how the service is doing now.
 *
 * Six intervals: one missed tick is a slow sweep, six means the checker stopped. A stale
 * sample turns the service `not-checked` instead of painting an old green dot.
 */
export const STATUS_CHECK_STALE_AFTER_MS = 6 * STATUS_CHECK_INTERVAL_MS

/** One probe may not hold a sweep forever. */
export const STATUS_CHECK_PROBE_TIMEOUT_MS = 5_000

/** A DNS answer that never arrives must not consume the whole probe budget. */
export const STATUS_CHECK_RESOLVE_TIMEOUT_MS = 5_000

/** Probes in flight at once; bounded so one sweep cannot open every socket at the same time. */
export const STATUS_CHECK_PROBE_CONCURRENCY = 4

/** Slack added per wave for the TLS handshake and the store write. */
const SWEEP_WAVE_OVERHEAD_MS = 1_000

/**
 * How long a whole sweep may take before its probes are abandoned.
 *
 * A target costs up to one resolution timeout plus two probe timeouts (HEAD, then the
 * GET retry when the server refuses HEAD), so that is the real worst case per target.
 * `serviceCount` at `STATUS_CHECK_PROBE_CONCURRENCY` per wave is the number of
 * sequential waves. The scheduler never starts a second sweep while one runs (the
 * service's single-flight gate), so a large fleet can extend the cadence instead of
 * stacking sweeps on top of each other.
 */
export function statusCheckSweepBudgetMs(
    serviceCount: number,
    concurrency: number = STATUS_CHECK_PROBE_CONCURRENCY
): number {
    const waves = Math.max(
        1,
        Math.ceil(serviceCount / Math.max(1, concurrency))
    )
    return (
        waves *
        (STATUS_CHECK_RESOLVE_TIMEOUT_MS +
            2 * STATUS_CHECK_PROBE_TIMEOUT_MS +
            SWEEP_WAVE_OVERHEAD_MS)
    )
}

/** The three windows the status page shows, widest last. */
export const UPTIME_WINDOWS = ['day', 'week', 'month'] as const
export type UptimeWindow = (typeof UPTIME_WINDOWS)[number]

const UPTIME_WINDOW_MS: Record<UptimeWindow, number> = {
    day: 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
    month: STATUS_CHECK_RETENTION_MS,
}

/** The start of an uptime window, inclusive. */
export function uptimeWindowStart(now: Date, window: UptimeWindow): Date {
    return new Date(now.getTime() - UPTIME_WINDOW_MS[window])
}

/** The oldest sample the retention sweep keeps. */
export function retentionCutoff(now: Date): Date {
    return new Date(now.getTime() - STATUS_CHECK_RETENTION_MS)
}

/** A certificate's state at `now`, from its expiry alone. */
export function certificateState(
    notAfter: Date | null,
    now: Date,
    expiringWindowMs: number = CERTIFICATE_EXPIRING_WINDOW_MS
): StatusCheckCertificateState {
    if (notAfter === null) return 'unknown'
    const remaining = notAfter.getTime() - now.getTime()
    if (remaining <= 0) return 'expired'
    return remaining <= expiringWindowMs ? 'expiring' : 'valid'
}

/** The certificate facts of one sample, with the state recomputed at read time. */
export function certificateFromSample(
    sample: {
        readonly observedAt: Date
        readonly certIssuer: string | null
        readonly certExpiresAt: Date | null
    },
    now: Date
): StatusCheckCertificate {
    return {
        state: certificateState(sample.certExpiresAt, now),
        issuer: sample.certIssuer,
        expiresAt: sample.certExpiresAt?.toISOString() ?? null,
        checkedAt:
            sample.certExpiresAt === null
                ? null
                : sample.observedAt.toISOString(),
    }
}

/** The certificate state when no probe has read one. */
export const UNKNOWN_CERTIFICATE: StatusCheckCertificate = {
    state: 'unknown',
    issuer: null,
    expiresAt: null,
    checkedAt: null,
}

/** A status is "up" when the published route answered with a non-error response. */
export function probeOutcome(statusCode: number | null): 'up' | 'down' {
    if (statusCode === null) return 'down'
    return statusCode >= 200 && statusCode < 400 ? 'up' : 'down'
}

/**
 * One uptime bucket from counts the store produced.
 *
 * `unknown` is a first-class answer: too few samples is not 0% (everything failed) and
 * not 100% (everything answered); it is "not enough evidence", and the page says so.
 */
export function uptimeWindow(
    up: number,
    total: number,
    minimumSamples: number = MIN_UPTIME_SAMPLES
): StatusCheckUptime {
    if (total < minimumSamples || total <= 0) {
        return { percentage: null, samples: total, state: 'unknown' }
    }
    const percentage = Math.round((up / total) * 10_000) / 100
    return { percentage, samples: total, state: 'known' }
}

/** A sample within the freshness window is evidence; an older one is history. */
export function isFreshSample(
    observedAt: Date,
    now: Date,
    staleAfterMs: number = STATUS_CHECK_STALE_AFTER_MS
): boolean {
    return now.getTime() - observedAt.getTime() <= staleAfterMs
}

export type StatusCheckStateInput = {
    readonly enabled: boolean
    readonly availability: 'available' | 'no-route' | 'unknown'
    readonly last: StatusCheckLastProbe | null
    readonly lastObservedAt: Date | null
    readonly certificate: StatusCheckCertificate
    readonly now: Date
}

/**
 * The one verdict for a service.
 *
 * Order matters: a disabled check or no route is `not-checked` before anything else,
 * because there is no evidence to judge. A stale sample is also `not-checked` — an old
 * green dot is a claim about the past. A fresh down probe or a certificate that is
 * expiring/expired is `degraded`; everything else that answered is `operational`.
 */
export function statusCheckServiceState(
    input: StatusCheckStateInput
): StatusCheckServiceState {
    if (!input.enabled) return 'not-checked'
    if (input.availability !== 'available') return 'not-checked'
    if (input.last === null || input.lastObservedAt === null) {
        return 'not-checked'
    }
    if (!isFreshSample(input.lastObservedAt, input.now)) return 'not-checked'
    if (input.last.outcome === 'down') return 'degraded'
    if (
        input.certificate.state === 'expiring' ||
        input.certificate.state === 'expired'
    ) {
        return 'degraded'
    }
    return 'operational'
}

export type StatusCheckReasonInput = {
    readonly enabled: boolean
    readonly availability: 'available' | 'no-route' | 'unknown'
    readonly availabilityReason: string | null
    readonly last: StatusCheckLastProbe | null
    readonly lastObservedAt: Date | null
    readonly certificate: StatusCheckCertificate
    readonly now: Date
}

/**
 * Operator-facing reasons, most actionable first.
 *
 * A reason is a sentence, never a raw host or stack. The host travels in `target`; these
 * strings are what the console lists under the row.
 */
export function statusCheckReasons(input: StatusCheckReasonInput): string[] {
    const reasons: string[] = []
    if (!input.enabled) {
        reasons.push('Synthetic checks are off for this service.')
        return reasons
    }
    if (input.availability === 'unknown') {
        reasons.push(
            input.availabilityReason ??
                'The published routes could not be read, so no target is known.'
        )
    } else if (input.availability === 'no-route') {
        reasons.push(
            input.availabilityReason ??
                'No published HTTPS route points at this service yet.'
        )
    }
    if (input.last === null) {
        reasons.push('No check has run yet.')
    } else {
        if (
            input.lastObservedAt !== null &&
            !isFreshSample(input.lastObservedAt, input.now)
        ) {
            reasons.push(
                'The newest sample is older than the freshness window.'
            )
        }
        if (input.last.outcome === 'down') {
            reasons.push(input.last.error ?? 'The newest probe failed.')
        }
    }
    if (input.certificate.state === 'expired') {
        reasons.push('The TLS certificate has expired.')
    } else if (input.certificate.state === 'expiring') {
        reasons.push('The TLS certificate expires within 14 days.')
    } else if (
        input.certificate.state === 'unknown' &&
        input.availability === 'available' &&
        input.last !== null
    ) {
        reasons.push('The TLS certificate could not be read.')
    }
    return reasons
}
