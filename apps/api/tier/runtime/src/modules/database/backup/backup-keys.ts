import { Effect, Option } from 'effect'

import { LegacyBackupRoot } from '@deployer/shared/core/modules/node-state/legacy-backup-root'
import { PurposeSecrets } from '@deployer/shared/core/modules/node-state/purpose-secrets'

export type BackupKeys = {
    /** The current `backup` purpose key, used to seal new artifacts; null when none is available. */
    readonly current: string | null
    /**
     * Keys that may open an existing artifact: backup purpose ring, then the legacy v2 claim
     * purpose ring, then bounded pre-v2 raw legacy roots. Deduped, first occurrence wins.
     */
    readonly accepted: readonly string[]
}

/**
 * Resolve backup keys from the node's purpose secrets and, when mounted, the admin-held legacy root ring.
 * Never logs or returns values anywhere except the caller's crypto helpers.
 */
export function loadBackupKeys(): Effect.Effect<
    BackupKeys,
    never,
    PurposeSecrets
> {
    return Effect.gen(function* () {
        const secrets = yield* PurposeSecrets
        const backupRing = yield* secrets.accepted('backup')
        // Projection v2 legacy mapped PlatformSecret to `claim`, so artifacts sealed then carry claim keys.
        const claimRing = yield* secrets.accepted('claim')
        const legacyRootsOption = yield* Effect.serviceOption(LegacyBackupRoot)
        const legacyRoots = Option.isSome(legacyRootsOption)
            ? yield* legacyRootsOption.value.accepted()
            : []
        const accepted: string[] = []
        for (const key of [...backupRing, ...claimRing, ...legacyRoots]) {
            if (key.length > 0 && !accepted.includes(key)) {
                accepted.push(key)
            }
        }
        return {
            current: backupRing[0] ?? null,
            accepted,
        }
    })
}
