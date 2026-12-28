import { Effect } from 'effect'

import type { PlatformMetricSource } from '@deployer/bff-contracts'

/**
 * One source read that failed in this snapshot.
 *
 * The payload only exposes `notChecked`/`denied`; the failures stay internal so
 * the composer can aggregate them into one warning per state transition.
 */
export type PlatformMetricFailure = {
    readonly source: PlatformMetricSource
    readonly reason: string
    readonly denied: boolean
    readonly credentialRefusal: boolean
}

/**
 * The per-source outcomes the summary payload reports.
 *
 * `notChecked` is a read that failed and may work on retry; `denied` is a
 * refusal that needs a different capability. They are separate because the
 * console's next action is different, and because a refusal is not an outage.
 * `failures` carries the detailed failures for the composer's single warning.
 */
export type PlatformMetricOutcomes = {
    notChecked: PlatformMetricSource[]
    denied: PlatformMetricSource[]
    failures: PlatformMetricFailure[]
}

export function newPlatformMetricOutcomes(): PlatformMetricOutcomes {
    return { notChecked: [], denied: [], failures: [] }
}

const REASON_MAX_LENGTH = 240

const CREDENTIAL_REFUSAL_CODES: ReadonlySet<unknown> = new Set([
    401,
    403,
    '401',
    '403',
    'UNAUTHORIZED',
    'FORBIDDEN',
])

const CREDENTIAL_REFUSAL_MESSAGE =
    /invalid api key|authentication required|unauthori[sz]ed/i

function recordOf(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : undefined
}

function messageOf(value: unknown): string | undefined {
    if (typeof value === 'string') return value
    const candidate = recordOf(value)
    if (candidate === undefined) return undefined
    if (typeof candidate.publicMessage === 'function') {
        try {
            const message: unknown = (
                candidate.publicMessage as () => unknown
            ).call(candidate)
            if (typeof message === 'string' && message.trim() !== '') {
                return message
            }
        } catch {
            // Fall through to the plain message.
        }
    }
    if (
        typeof candidate.message === 'string' &&
        candidate.message.trim() !== ''
    ) {
        return candidate.message
    }
    if (candidate.cause !== undefined && candidate.cause !== value) {
        return messageOf(candidate.cause)
    }
    return typeof candidate.message === 'string' ? candidate.message : undefined
}

function matchesRefusalFields(candidate: Record<string, unknown>): boolean {
    if (
        CREDENTIAL_REFUSAL_CODES.has(candidate.code) ||
        CREDENTIAL_REFUSAL_CODES.has(candidate.status) ||
        CREDENTIAL_REFUSAL_CODES.has(candidate.statusCode)
    ) {
        return true
    }
    if (candidate.kind === 'unauthorized' || candidate.kind === 'forbidden') {
        return true
    }
    const data = recordOf(candidate.data)
    if (
        data !== undefined &&
        (CREDENTIAL_REFUSAL_CODES.has(data.code) ||
            CREDENTIAL_REFUSAL_CODES.has(data.status) ||
            CREDENTIAL_REFUSAL_CODES.has(data.statusCode))
    ) {
        return true
    }
    return (
        typeof candidate.message === 'string' &&
        CREDENTIAL_REFUSAL_MESSAGE.test(candidate.message)
    )
}

function matchesCredentialRefusal(
    error: unknown,
    seen: Set<object>,
    depth: number
): boolean {
    if (depth > 6) return false
    if (typeof error === 'string') {
        return CREDENTIAL_REFUSAL_MESSAGE.test(error)
    }
    const candidate = recordOf(error)
    if (candidate === undefined || seen.has(candidate)) return false
    seen.add(candidate)
    if (matchesRefusalFields(candidate)) return true
    if (matchesCredentialRefusal(candidate.cause, seen, depth + 1)) return true
    if (candidate.data !== undefined) {
        return matchesCredentialRefusal(candidate.data, seen, depth + 1)
    }
    return false
}

/**
 * Whether a source failure means the presented background credential was
 * rejected (401/403, invalid key, or an unauthenticated refusal).
 *
 * Handles oRPC/ApiError shapes (`code`, `status`, `statusCode`,
 * `data.code`, `data.status`) plus a nested `cause`, so a wrapped transport
 * error is still classified as a credential refusal.
 */
export function isCredentialRefusal(error: unknown): boolean {
    return matchesCredentialRefusal(error, new Set<object>(), 0)
}

/** A failure reduced to one bounded line; never includes a credential value. */
export function boundedReason(
    error: unknown,
    maxLength: number = REASON_MAX_LENGTH
): string {
    const text = messageOf(error) ?? String(error)
    const normalized = text.replace(/\s+/gu, ' ').trim()
    if (normalized === '') return 'unknown error'
    if (normalized.length <= maxLength) return normalized
    return `${normalized.slice(0, Math.max(0, maxLength - 1))}…`
}

function matchesForbidden(error: unknown, seen: Set<object>): boolean {
    const candidate = recordOf(error)
    if (candidate === undefined || seen.has(candidate)) return false
    seen.add(candidate)
    if (candidate.code === 'FORBIDDEN' || candidate.status === 403) {
        return true
    }
    if (candidate.statusCode === 403) return true
    const data = recordOf(candidate.data)
    if (
        data !== undefined &&
        (data.code === 'FORBIDDEN' ||
            data.status === 403 ||
            data.statusCode === 403)
    ) {
        return true
    }
    return matchesForbidden(candidate.cause, seen)
}

function isForbidden(error: unknown): boolean {
    return matchesForbidden(error, new Set<object>())
}

/**
 * Record a source this snapshot deliberately did not read.
 *
 * A known missing credential is not a failed read: the caller explains it once
 * (see `BACKGROUND_CREDENTIAL_MISSING`) and this only names the source in the
 * payload, so the console can say "not checked" without a warning per tick.
 */
export function skippedSource(
    outcomes: PlatformMetricOutcomes,
    name: PlatformMetricSource
): Effect.Effect<null> {
    if (!outcomes.notChecked.includes(name)) outcomes.notChecked.push(name)
    return Effect.succeed(null)
}

export type AttemptSourceOptions = {
    /**
     * When true, a credential refusal belongs to the BFF's background key, not
     * to a caller capability, so it is reported as `notChecked` (retry after
     * rotating the key) rather than `denied` (missing permission).
     */
    readonly backgroundCredential?: boolean
}

/**
 * Read one source, or `null` when it fails.
 *
 * A failed source is `null`, never a default: an unreadable count and a true
 * zero are different facts. The failure kind and reason are recorded on
 * `outcomes`; the composer aggregates them into at most one warning per tick
 * or state transition instead of logging one warning per source here.
 */
export function attemptSource<A, E, R>(
    outcomes: PlatformMetricOutcomes,
    name: PlatformMetricSource,
    effect: Effect.Effect<A, E, R>,
    options: AttemptSourceOptions = {}
): Effect.Effect<A | null, never, R> {
    return Effect.matchEffect(effect, {
        onFailure: (error) =>
            Effect.sync(() => {
                const credentialRefusal = isCredentialRefusal(error)
                const denied =
                    !(
                        credentialRefusal &&
                        options.backgroundCredential === true
                    ) && isForbidden(error)
                const list = denied ? outcomes.denied : outcomes.notChecked
                if (!list.includes(name)) list.push(name)
                outcomes.failures.push({
                    source: name,
                    reason: boundedReason(error),
                    denied,
                    credentialRefusal,
                })
                return null
            }),
        onSuccess: (value) => Effect.succeed(value),
    })
}
