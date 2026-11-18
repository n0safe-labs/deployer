import { describe, expect, it } from 'vitest'

import type { DockerNetwork } from '@deployer/contracts-entities'

import {
    describeNetwork,
    filterNetworks,
    isBuiltInNetwork,
    sortNetworks,
    splitBuiltInNetworks,
} from './networks'

function net(overrides: Partial<DockerNetwork>): DockerNetwork {
    return {
        id: 'abc123',
        name: 'app-net',
        driver: 'bridge',
        scope: 'local',
        internal: false,
        attachable: true,
        subnet: '172.18.0.0/16',
        gateway: '172.18.0.1',
        containerIds: [],
        labels: {},
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        ...overrides,
    }
}

describe('isBuiltInNetwork', () => {
    it('flags bridge, host and none only', () => {
        expect(['bridge', 'host', 'none'].every(isBuiltInNetwork)).toBe(true)
        expect(isBuiltInNetwork('app-net')).toBe(false)
    })
})

describe('filterNetworks', () => {
    const list = [
        net({ name: 'a', containerIds: ['c1'] }),
        net({ id: 'z', name: 'b', driver: 'overlay' }),
        net({ id: 'bridge-id', name: 'bridge' }),
        net({ id: 'host-id', name: 'host' }),
        net({ id: 'none-id', name: 'none' }),
    ]

    it('never lists a built-in network under unused', () => {
        expect(
            filterNetworks(list, { query: '', view: 'unused' }).map(
                (network) => network.name
            )
        ).toEqual(['b'])
    })

    it('keeps built-ins under all and under in use when attached', () => {
        expect(
            filterNetworks(list, { query: '', view: 'all' }).map(
                (network) => network.name
            )
        ).toEqual(['a', 'b', 'bridge', 'host', 'none'])
        expect(
            filterNetworks(list, { query: '', view: 'in-use' }).map(
                (network) => network.name
            )
        ).toEqual(['a'])
    })

    it('searches name, id prefix and subnet', () => {
        expect(
            filterNetworks(list, { query: 'Z', view: 'all' }).map(
                (network) => network.name
            )
        ).toEqual(['b'])
        expect(
            filterNetworks(list, { query: 'bridge-id', view: 'all' })
        ).toHaveLength(1)
        expect(
            filterNetworks(list, { query: '172.18', view: 'all' })
        ).toHaveLength(5)
    })
})

describe('splitBuiltInNetworks', () => {
    it('groups the three Docker creates', () => {
        const split = splitBuiltInNetworks([
            net({ name: 'app-net' }),
            net({ name: 'bridge' }),
            net({ name: 'none' }),
        ])
        expect(split.regular.map((network) => network.name)).toEqual([
            'app-net',
        ])
        expect(split.builtIn.map((network) => network.name)).toEqual([
            'bridge',
            'none',
        ])
    })
})

describe('sortNetworks', () => {
    it('resolves the URL sort and orders by attachment count', () => {
        const sorted = sortNetworks(
            [
                net({ name: 'a', containerIds: [] }),
                net({ name: 'b', containerIds: ['c1', 'c2'] }),
            ],
            'attached.desc'
        )
        expect(sorted.sort).toEqual({ key: 'attached', direction: 'desc' })
        expect(sorted.rows.map((network) => network.name)).toEqual(['b', 'a'])
    })

    it('falls back to newest first for a key this table does not own', () => {
        expect(sortNetworks([], 'size').sort).toEqual({
            key: 'created',
            direction: 'desc',
        })
    })
})

describe('describeNetwork', () => {
    it('reports only what is missing or notable', () => {
        expect(
            describeNetwork(net({ name: 'bridge', containerIds: ['c'] }))
        ).toEqual([
            'Built-in network: Docker creates it and does not allow removing it.',
        ])
        expect(
            describeNetwork(
                net({ gateway: null, subnet: null, internal: true })
            )
        ).toHaveLength(4)
    })
})
