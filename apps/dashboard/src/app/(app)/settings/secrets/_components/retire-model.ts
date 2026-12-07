import type { SettingStoredSecrets } from '@deployer/bff-contracts'

export type RetireBlock =
    | { kind: 'counting' }
    | { kind: 'unreadable' }
    | { kind: 'sealed'; rows: number }

/**
 * Why a generation cannot be retired yet, or null when it can.
 *
 * Retiring stops accepting everything sealed under that generation, so the stored values must
 * be resealed first. A count that could not be read blocks too: "we could not count" is not
 * "none are left".
 */
export function retireBlock(
    generation: number,
    stored: {
        pending: boolean
        failed: boolean
        data: SettingStoredSecrets | undefined
    }
): RetireBlock | null {
    if (stored.pending) return { kind: 'counting' }
    if (stored.failed || stored.data === undefined)
        return { kind: 'unreadable' }
    const rows =
        stored.data.byGeneration.find(
            (entry) => entry.generation === generation
        )?.rows ?? 0
    return rows > 0 ? { kind: 'sealed', rows } : null
}

export function retireBlockText(
    block: RetireBlock,
    generation: number
): string {
    switch (block.kind) {
        case 'counting':
            return 'Counting the stored values that are sealed under this generation.'
        case 'unreadable':
            return 'The stored values could not be counted, so this generation cannot be retired now. Try again in a moment.'
        case 'sealed':
            return `${String(block.rows)} stored ${block.rows === 1 ? 'value is' : 'values are'} still sealed under generation ${String(generation)}. Reseal them from the host with reseal-secrets --to-current --apply, then retire it.`
    }
}
