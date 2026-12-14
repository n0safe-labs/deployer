import type { DeploymentWindowEvent } from '@deployer/runtime-contracts/modules/deployment/window'

/**
 * E09 — the pure half of the deployment window summary.
 *
 * The repository answers two aggregates (one per table) and two ordered reads
 * (one per table). Neither table knows about the other's keys, so the merge is
 * here: counts from both sides by key, markers of both kinds newest-first. The
 * SQL never does this join because a `FULL OUTER JOIN` over two grouped
 * subqueries is harder to read than thirty lines of TS and answers the same
 * question.
 */

/** One grouped SQL count, before the two aggregates are merged. */
export type WindowKeyCount = {
    readonly key: string
    readonly count: number
}

/** The served breakdown row: both halves by key, so a rollback-only key still shows. */
export type WindowBreakdown = {
    readonly key: string
    readonly deployments: number
    readonly rollbacks: number
}

/**
 * The UTC day of an instant as `YYYY-MM-DD` — the same shape the SQL
 * `to_char(created_at, 'YYYY-MM-DD')` dimension returns. `toISOString` converts
 * to UTC first, so a local `Date` never shifts its own day.
 */
export function utcDayKey(value: Date): string {
    return value.toISOString().slice(0, 10)
}

/**
 * Read a grouped SQL row. `count(*)` is a bigint, and a driver that does not
 * map it hands back a string; coercing once here keeps every caller adding
 * numbers rather than concatenating them.
 */
export function keyCounts(
    rows: readonly { readonly key: string; readonly count: number | string }[]
): WindowKeyCount[] {
    return rows.map((row) => ({ key: row.key, count: Number(row.count) }))
}

/**
 * Merge the deployment and rollback aggregates by key.
 *
 * A key present in only one aggregate is NOT zero by omission: a rollback in a
 * status no deployment reached must appear, because the chart would otherwise
 * hide a marker it was told to draw. Sorted by deployments descending, then key
 * ascending — the biggest bar first, and a stable order for ties.
 */
export function mergeBreakdown(
    deploymentCounts: readonly WindowKeyCount[],
    rollbackCounts: readonly WindowKeyCount[]
): WindowBreakdown[] {
    const merged = new Map<string, { deployments: number; rollbacks: number }>()
    const entry = (key: string) => {
        const existing = merged.get(key)
        if (existing !== undefined) return existing
        const created = { deployments: 0, rollbacks: 0 }
        merged.set(key, created)
        return created
    }
    for (const row of deploymentCounts) entry(row.key).deployments += row.count
    for (const row of rollbackCounts) entry(row.key).rollbacks += row.count

    return [...merged.entries()]
        .map(([key, counts]) => ({
            key,
            deployments: counts.deployments,
            rollbacks: counts.rollbacks,
        }))
        .sort((a, b) =>
            a.deployments === b.deployments
                ? a.key < b.key
                    ? -1
                    : a.key > b.key
                      ? 1
                      : 0
                : b.deployments - a.deployments
        )
}

/**
 * Newest `limit` markers of the union, plus whether the union was longer.
 *
 * The SQL already took the newest `limit` of each kind, so the newest `limit`
 * of their union is the newest `limit` overall. `truncated` is a fact about
 * what was left out, never a guess: the UI must say it is showing a prefix.
 */
export function newestEvents(
    deploymentEvents: readonly DeploymentWindowEvent[],
    rollbackEvents: readonly DeploymentWindowEvent[],
    limit: number
): { events: DeploymentWindowEvent[]; truncated: boolean } {
    const merged = [...deploymentEvents, ...rollbackEvents].sort(
        (a, b) => b.at.getTime() - a.at.getTime()
    )
    return {
        events: merged.slice(0, limit),
        truncated: merged.length > limit,
    }
}
