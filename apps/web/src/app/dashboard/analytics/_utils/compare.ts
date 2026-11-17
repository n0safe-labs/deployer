/**
 * "Is it worse than last time?" as a pure decision, because the tempting
 * arithmetic lies: a previous window with nothing recorded is 0, and
 * `(0 - 0) / 0 → -100%` would announce a total collapse on a platform that
 * simply has no history yet.
 */
export type CompareDelta =
    | { kind: 'no-prior' }
    | { kind: 'unchanged' }
    | { kind: 'change'; percent: number; direction: 'up' | 'down' }

/** Change against the previous window; `no-prior` whenever the baseline is 0. */
export function compareToPrevious(
    current: number,
    previous: number | null | undefined
): CompareDelta {
    if (previous === null || previous === undefined || previous <= 0)
        return { kind: 'no-prior' }
    if (current === previous) return { kind: 'unchanged' }
    const rounded = Math.round(((current - previous) / previous) * 1000) / 10
    return {
        kind: 'change',
        percent: Math.abs(rounded),
        direction: current > previous ? 'up' : 'down',
    }
}
