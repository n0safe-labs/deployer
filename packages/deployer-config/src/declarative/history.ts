import type { DeclarativeDiagnostic } from './diagnostics'

/**
 * The history row the CLI prints, mirroring the server contract.
 *
 * It is declared here rather than imported so `@deployer/deployer-config` stays
 * independent of the contract packages. Field names match the contract; a
 * mismatch is caught by the CLI adapter's typing, not silently rendered.
 */
export type DeclarativeHistoryEntry = {
    readonly id: string
    readonly projectId: string
    readonly operation: 'plan' | 'apply'
    readonly status: 'planned' | 'running' | 'applied' | 'refused' | 'failed'
    readonly actorId: string | null
    readonly actorName: string | null
    readonly manifestHash: string
    readonly planHash: string
    readonly expectedPlanHash: string | null
    readonly summary: Readonly<Record<string, number>>
    readonly changes: readonly Readonly<Record<string, unknown>>[]
    readonly diagnostics: readonly DeclarativeDiagnostic[]
    readonly secretReferences: readonly Readonly<Record<string, unknown>>[]
    readonly createdAt: string
}

export type DeclarativeHistoryPage = {
    readonly items: readonly DeclarativeHistoryEntry[]
    readonly total: number
}

/**
 * How many entries the plan reports as work.
 *
 * `create` + `update` + `remove` + `manual` is the count an operator cares
 * about; `unchanged` and `errors` are shown separately by the plan, not folded
 * into "changed".
 */
const CHANGE_KEYS = ['create', 'update', 'remove', 'manual'] as const

export function historyLine(entry: DeclarativeHistoryEntry): string {
    const actor = entry.actorName ?? entry.actorId ?? 'system'
    const changed = CHANGE_KEYS.reduce(
        (total, key) => total + (entry.summary[key] ?? 0),
        0
    )
    const hash = entry.planHash.slice(0, 12)
    const noun = changed === 1 ? 'change' : 'changes'
    return `${entry.createdAt} ${actor} ${entry.operation} ${hash} ${String(changed)} ${noun}`
}
