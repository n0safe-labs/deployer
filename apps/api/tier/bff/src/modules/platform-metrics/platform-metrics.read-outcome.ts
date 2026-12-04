import { Effect } from 'effect'

import type { PlatformMetricSource } from '@deployer/bff-contracts'

/**
 * The per-source outcomes the summary payload reports.
 *
 * `notChecked` is a read that failed and may work on retry; `denied` is a
 * refusal that needs a different capability. They are separate because the
 * console's next action is different, and because a refusal is not an outage.
 */
export type PlatformMetricOutcomes = {
    notChecked: PlatformMetricSource[]
    denied: PlatformMetricSource[]
}

export function newPlatformMetricOutcomes(): PlatformMetricOutcomes {
    return { notChecked: [], denied: [] }
}

function isForbidden(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as { code?: unknown; status?: unknown }
    return candidate.code === 'FORBIDDEN' || candidate.status === 403
}

/**
 * Read one source, or `null` when it fails.
 *
 * A failed source is `null`, never a default: an unreadable count and a true
 * zero are different facts. The failure kind is recorded once per source.
 */
export function attemptSource<A, E, R>(
    outcomes: PlatformMetricOutcomes,
    name: PlatformMetricSource,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A | null, never, R> {
    return Effect.matchEffect(effect, {
        onFailure: (error) => {
            const list = isForbidden(error)
                ? outcomes.denied
                : outcomes.notChecked
            if (!list.includes(name)) list.push(name)
            const reason =
                error instanceof Error ? error.message : String(error)
            return Effect.as(
                Effect.logWarning(
                    `Platform metric "${name}" not read: ${reason}`
                ),
                null
            )
        },
        onSuccess: (value) => Effect.succeed(value),
    })
}
