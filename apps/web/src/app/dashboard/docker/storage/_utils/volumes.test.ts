import { describe, expect, it } from 'vitest'

import type { DockerVolume } from '@deployer/contracts-entities'

import { filterVolumes, isVolumeInUse, sortVolumes } from './volumes'

function vol(overrides: Partial<DockerVolume>): DockerVolume {
    return {
        id: 'v1',
        name: 'pgdata',
        driver: 'local',
        mountpoint: '/var/lib/docker/volumes/pgdata/_data',
        sizeBytes: null,
        usedByContainerIds: [],
        labels: {},
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        ...overrides,
    }
}

describe('volume helpers', () => {
    const list = [
        vol({ usedByContainerIds: ['c1'], sizeBytes: 100 }),
        vol({
            id: 'v2',
            name: 'cache',
            sizeBytes: 50,
            driver: 'nfs',
            mountpoint: '/mnt/cache',
        }),
    ]

    it('knows when a volume is in use', () => {
        expect(isVolumeInUse(list[0]!)).toBe(true)
        expect(isVolumeInUse(list[1]!)).toBe(false)
    })

    it('filters by the one usage vocabulary', () => {
        expect(filterVolumes(list, { query: '', view: 'in-use' })).toEqual([
            list[0],
        ])
        expect(filterVolumes(list, { query: '', view: 'unused' })).toEqual([
            list[1],
        ])
        expect(filterVolumes(list, { query: '', view: 'all' })).toHaveLength(2)
    })

    it('searches name, driver and mountpoint without case sensitivity', () => {
        expect(
            filterVolumes(list, { query: 'CAC', view: 'all' }).map(
                (volume) => volume.name
            )
        ).toEqual(['cache'])
        expect(filterVolumes(list, { query: 'nfs', view: 'all' })).toHaveLength(
            1
        )
        expect(
            filterVolumes(list, { query: '/mnt/cache', view: 'all' })
        ).toHaveLength(1)
    })

    it('resolves the URL sort and orders numerically, not lexically', () => {
        const sizes = sortVolumes(list, 'size.desc')
        expect(sizes.sort).toEqual({ key: 'size', direction: 'desc' })
        expect(sizes.rows.map((volume) => volume.sizeBytes)).toEqual([100, 50])

        const defaults = sortVolumes(list, 'nonsense')
        expect(defaults.sort).toEqual({ key: 'updated', direction: 'desc' })
        expect(defaults.rows).toHaveLength(2)
    })

    it('sorts an unreported size before every reported one when ascending', () => {
        const rows = sortVolumes(
            [...list, vol({ id: 'v3', name: 'empty' })],
            'size'
        ).rows
        expect(rows.map((volume) => volume.sizeBytes)).toEqual([null, 50, 100])
    })
})
