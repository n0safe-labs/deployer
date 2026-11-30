/**
 * The impact vocabulary (`21-settings-diff-engine.md`, `21b-impact-algorithm.md`).
 *
 * Severity is derived from the artifact diff, never tabulated by setting. `blocked` is NOT a
 * severity: a blocked change has no severity because it will not be applied.
 */

export type ChangeSeverity =
    | 'noop'
    | 'scale'
    | 'rollout'
    | 'recreate'
    | 'route'
    | 'release'
    | 'approval'
    | 'destructive'

/** One affected artifact. A setting that changes two artifacts produces two items. */
export type ImpactItem = {
    readonly severity: ChangeSeverity
    /** The setting path that caused it, e.g. `runtime.health.timeoutSeconds`. */
    readonly path: string
    /** What changes: `container.healthcheck`, `route.app.example.dev`, `dns.record`… */
    readonly artifact: string
    readonly explanation: string
    /** The operator must confirm explicitly (data loss, downtime). */
    readonly confirmation?: boolean
    readonly destructive?: boolean
}

export type BlockedItem = {
    readonly path: string
    readonly code:
        | 'refused'
        | 'no-consumer'
        | 'invalid'
        | 'capability'
        | 'enforced'
        | 'conflict'
    readonly message: string
    readonly fix?: string
}

export type ImpactReport = {
    readonly items: ImpactItem[]
    /** Never truncated: a blocked change must be fully visible to be fixable. */
    readonly blocked: BlockedItem[]
    /** Phrase the operator must type, when a destructive item is present. */
    readonly confirmations: string[]
    readonly notices: string[]
    readonly readyToSave: boolean
    /** Hash of the closed input the report was derived from; the writer verifies it. */
    readonly impactHash: string
    readonly truncated: boolean
}

/** The headline severity: the highest-ranked item, with `blocked` winning nothing because it is separate. */
const RANK: Readonly<Record<ChangeSeverity, number>> = {
    noop: 0,
    scale: 1,
    route: 2,
    release: 3,
    approval: 4,
    rollout: 5,
    recreate: 6,
    destructive: 7,
}

export function headlineSeverity(
    items: readonly ImpactItem[]
): ChangeSeverity {
    return items.reduce<ChangeSeverity>(
        (highest, item) =>
            RANK[item.severity] > RANK[highest] ? item.severity : highest,
        'noop'
    )
}

/** Deterministic ordering for display and tests. */
export function sortImpactItems(
    items: readonly ImpactItem[]
): readonly ImpactItem[] {
    return [...items].sort(
        (left, right) =>
            RANK[right.severity] - RANK[left.severity] ||
            (left.path < right.path ? -1 : left.path > right.path ? 1 : 0) ||
            (left.artifact < right.artifact
                ? -1
                : left.artifact > right.artifact
                  ? 1
                  : 0)
    )
}
