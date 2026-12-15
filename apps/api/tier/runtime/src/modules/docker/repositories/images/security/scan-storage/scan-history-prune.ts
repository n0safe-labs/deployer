/**
 * History prune rules: expire by retention window, then keep only the newest N rows per
 * image identifier. Pure so the SQL selection in the store has an executable reference.
 */

export type HistoryPruneInput = {
    readonly now: Date
    readonly retentionDays: number
    readonly maxEntriesPerImage: number
}

export type HistoryPrunePlan = {
    readonly cutoff: Date
    readonly retentionDays: number
    readonly maxEntriesPerImage: number
}

export type PruneableHistoryRow = {
    readonly id: string
    readonly imageIdentifierNormalized: string
    readonly createdAt: Date
}

export function planHistoryPrune(input: HistoryPruneInput): HistoryPrunePlan {
    const retentionDays = Math.max(1, Math.trunc(input.retentionDays))
    const maxEntriesPerImage = Math.max(1, Math.trunc(input.maxEntriesPerImage))
    return {
        cutoff: new Date(input.now.getTime() - retentionDays * 86_400_000),
        retentionDays,
        maxEntriesPerImage,
    }
}

/** Ids to delete: rows older than the cutoff plus per-identifier overflow past the newest N. */
export function selectHistoryRowsToPrune(
    rows: readonly PruneableHistoryRow[],
    input: HistoryPruneInput
): string[] {
    const plan = planHistoryPrune(input)
    const cutoffMs = plan.cutoff.getTime()
    const toDelete = new Set<string>()
    const survivorsByIdentifier = new Map<string, PruneableHistoryRow[]>()

    for (const row of rows) {
        if (row.createdAt.getTime() < cutoffMs) {
            toDelete.add(row.id)
            continue
        }
        const group = survivorsByIdentifier.get(row.imageIdentifierNormalized)
        if (group) {
            group.push(row)
        } else {
            survivorsByIdentifier.set(row.imageIdentifierNormalized, [row])
        }
    }

    for (const group of survivorsByIdentifier.values()) {
        group.sort((left, right) => {
            const byCreatedAt =
                right.createdAt.getTime() - left.createdAt.getTime()
            if (byCreatedAt !== 0) return byCreatedAt
            return right.id < left.id ? -1 : right.id > left.id ? 1 : 0
        })
        for (const overflow of group.slice(plan.maxEntriesPerImage)) {
            toDelete.add(overflow.id)
        }
    }

    return [...toDelete]
}
