import type {
    RuntimeStorageFreeSpaceWarning,
    RuntimeStorageVolumeStat,
} from '@deployer/runtime-app-contracts'

export const STORAGE_STAT_UNAVAILABLE_REASON = 'volume_stat_unavailable'
export const STORAGE_STAT_UNREACHABLE_REASON = 'volume_stat_unreachable'
export const STORAGE_STAT_DEPENDENCY = 'volume-stat'
export const STORAGE_STAT_MANUAL_PATH =
    'Run the runtime tier where the volume mount is accessible or configure a node-agent volume stat endpoint'
export const STORAGE_STAT_OBJECT_STORE_REASON = 'object_store_stat_unsupported'
export const STORAGE_STAT_OBJECT_STORE_DEPENDENCY = 'object-store'
export const STORAGE_STAT_OBJECT_STORE_MANUAL_PATH =
    'Use object-store usage/measure endpoint'
export const STORAGE_STAT_STALE_REASON = 'stale_stat'

export type StorageStatProvider = RuntimeStorageVolumeStat['provider']

export function buildFreeSpaceWarnings(input: {
    readonly status: RuntimeStorageVolumeStat['status']
    readonly totalBytes: number | null
    readonly freeBytes: number | null
    readonly inodesTotal: number | null
    readonly inodesFree: number | null
    readonly warnFreeBytes?: number | undefined
    readonly warnFreePercent?: number | undefined
}): RuntimeStorageFreeSpaceWarning[] {
    if (input.status === 'unknown') return []
    if (input.freeBytes === null || input.totalBytes === null) return []
    const warnings: RuntimeStorageFreeSpaceWarning[] = []
    const freePercent =
        input.totalBytes > 0 ? (input.freeBytes / input.totalBytes) * 100 : null
    const bytesTriggered =
        input.warnFreeBytes !== undefined &&
        input.freeBytes <= input.warnFreeBytes
    const percentTriggered =
        input.warnFreePercent !== undefined &&
        freePercent !== null &&
        (freePercent < 5 || freePercent <= input.warnFreePercent)
    if (bytesTriggered || percentTriggered) {
        const critical =
            input.freeBytes === 0 || (freePercent !== null && freePercent < 5)
        const code = critical ? 'free_space_critical' : 'free_space_low'
        warnings.push({
            code,
            thresholdBytes: input.warnFreeBytes ?? null,
            thresholdPercent: input.warnFreePercent ?? null,
            message: critical
                ? `Volume has critical free space (${String(input.freeBytes)} bytes free${freePercent === null ? '' : `, ${freePercent.toFixed(1)}%`})`
                : `Volume has low free space (${String(input.freeBytes)} bytes free${freePercent === null ? '' : `, ${freePercent.toFixed(1)}%`})`,
        })
    }
    if (
        input.inodesTotal !== null &&
        input.inodesFree !== null &&
        input.inodesTotal > 0
    ) {
        const inodesPercent = (input.inodesFree / input.inodesTotal) * 100
        if (inodesPercent < 5) {
            warnings.push({
                code: 'inodes_low',
                thresholdBytes: null,
                thresholdPercent: 5,
                message: `Volume has low free inodes (${String(input.inodesFree)} of ${String(input.inodesTotal)} free, ${inodesPercent.toFixed(1)}%)`,
            })
        }
    }
    return warnings
}

export function finiteNonNegativeInt(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        return null
    }
    return Math.trunc(value)
}
