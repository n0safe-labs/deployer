import { Context, type Effect } from 'effect'

import type { NodeConfigRow } from '@deployer/node-state'

export type LegacyBackupRootShape = {
    /**
     * The bounded admin-only compatibility path for decrypting pre-migration database backup
     * artifacts: the raw platform root ring (current first, then still-held previous generations),
     * unique and non-blank.
     */
    readonly accepted: () => Effect.Effect<readonly string[]>
}

/**
 * Agent-held raw platform root for legacy backup artifact decrypt compatibility.
 *
 * This does not re-expose the root through `PlatformSecret` or the projection files: only the
 * admin-socket-backed provider in `NodeStateModule` fills it, and only the backup decrypt path
 * should consume it. Direct admin `node.state` root exposure remains the documented open surface.
 */
export class LegacyBackupRoot extends Context.Service<
    LegacyBackupRoot,
    LegacyBackupRootShape
>()('node-state/LegacyBackupRoot') {}

/** Unique, non-blank root ring values in newest-first order; null/empty input becomes `[]`. */
export const legacyBackupRootAccepted = (
    row: Pick<NodeConfigRow, 'platformSecret' | 'platformSecretPrevious'> | null
): readonly string[] => {
    if (row === null) return []
    const seen = new Set<string>()
    const accepted: string[] = []
    const candidates: (string | null)[] = [
        row.platformSecret,
        ...(row.platformSecretPrevious ?? []).map((entry) => entry.value),
    ]
    for (const value of candidates) {
        if (typeof value !== 'string' || value.trim().length === 0) continue
        if (seen.has(value)) continue
        seen.add(value)
        accepted.push(value)
    }
    return accepted
}
