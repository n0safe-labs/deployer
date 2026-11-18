import type { DockerVolume } from '@deployer/contracts-entities'

import { parseSort } from '@/lib/query/grammar'

export type VolumeView = 'all' | 'in-use' | 'unused'
export type VolumeSortKey = 'name' | 'size' | 'used-by' | 'updated'

const VOLUME_SORT_KEYS: readonly VolumeSortKey[] = [
    'name',
    'size',
    'used-by',
    'updated',
]

export interface VolumeSort {
    key: VolumeSortKey
    direction: 'asc' | 'desc'
}

const DEFAULT_SORT: VolumeSort = { key: 'updated', direction: 'desc' }

export function isVolumeInUse(
    volume: Pick<DockerVolume, 'usedByContainerIds'>
): boolean {
    return volume.usedByContainerIds.length > 0
}

/**
 * Search and usage are applied to the loaded inventory, not to one server page:
 * the list contract exposes no usage predicate, and its `name` filter returns
 * every row. The view keeps the two facts it can derive from a volume the engine
 * reported — the name/mountpoint the operator types, and whether a container
 * mounts it.
 */
export function filterVolumes(
    volumes: readonly DockerVolume[],
    { query, view }: { query: string; view: VolumeView }
): DockerVolume[] {
    const needle = query.trim().toLowerCase()
    return volumes.filter((volume) => {
        const inUse = isVolumeInUse(volume)
        if (view === 'in-use' && !inUse) return false
        if (view === 'unused' && inUse) return false
        if (!needle) return true
        return (
            volume.name.toLowerCase().includes(needle) ||
            volume.driver.includes(needle) ||
            (volume.mountpoint ?? '').toLowerCase().includes(needle)
        )
    })
}

const comparable = (
    volume: DockerVolume,
    key: VolumeSortKey
): string | number => {
    switch (key) {
        case 'name':
            return volume.name
        case 'size':
            // A null size sorts with the empties, never as a fake 0 B.
            return volume.sizeBytes ?? -1
        case 'used-by':
            return volume.usedByContainerIds.length
        case 'updated':
            return Date.parse(volume.updatedAt) || 0
    }
}

function compare(left: string | number, right: string | number): number {
    if (typeof left === 'number' && typeof right === 'number')
        return left - right
    const a = String(left)
    const b = String(right)
    return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Resolves the URL's `sort` (`name` or `name.desc`) against the keys this table
 * owns, then sorts the whole inventory. Returns the resolved sort so the header
 * renders the same direction the rows are in.
 */
export function sortVolumes(
    volumes: readonly DockerVolume[],
    sort: string
): { rows: DockerVolume[]; sort: VolumeSort } {
    const parsed = parseSort(sort)
    const resolved: VolumeSort =
        parsed && VOLUME_SORT_KEYS.includes(parsed.key as VolumeSortKey)
            ? { key: parsed.key as VolumeSortKey, direction: parsed.direction }
            : DEFAULT_SORT
    const factor = resolved.direction === 'asc' ? 1 : -1
    const rows = [...volumes].sort(
        (left, right) =>
            factor *
            compare(
                comparable(left, resolved.key),
                comparable(right, resolved.key)
            )
    )
    return { rows, sort: resolved }
}
