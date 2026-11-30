import type { DeploymentGroupBy } from '@/domains/analytics/types'

export const GROUP_BY_LABELS: Record<DeploymentGroupBy, string> = {
    none: 'No breakdown',
    service: 'Per service',
    project: 'Per project',
}

/** The `?groupBy=` value: a declared dimension, else `none`. */
export function coerceGroupBy(value: string | null): DeploymentGroupBy {
    return value === 'service' || value === 'project' ? value : 'none'
}

/** A row of the folded table; `other` is the tail, not a real service/project. */
export interface BreakdownRow {
    key: string
    deployments: number
    rollbacks: number
    other: boolean
}

/**
 * Top five keys plus an aggregate "Other".
 *
 * The API returns every key because it cannot know how much room the screen has;
 * the fold belongs here. A tail of one key is shown by name rather than as
 * "Other · 1", which would hide the very row a reader wants.
 */
export function foldBreakdown(
    entries: readonly {
        key: string
        deploymentsCount: number
        rollbackCount: number
    }[],
    max = 5
): BreakdownRow[] {
    const rows = entries.map((entry) => ({
        key: entry.key,
        deployments: entry.deploymentsCount,
        rollbacks: entry.rollbackCount,
        other: false,
    }))
    if (rows.length <= max + 1) return rows

    const tail = rows.slice(max)
    return [
        ...rows.slice(0, max),
        {
            key: 'Other',
            deployments: tail.reduce((sum, row) => sum + row.deployments, 0),
            rollbacks: tail.reduce((sum, row) => sum + row.rollbacks, 0),
            other: true,
        },
    ]
}
