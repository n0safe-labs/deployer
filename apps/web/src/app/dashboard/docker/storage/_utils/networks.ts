import type { DockerNetwork } from '@deployer/contracts-entities'

import { parseSort } from '@/lib/query/grammar'

/** Docker's predefined networks. The engine refuses to remove them. */
const BUILT_IN_NETWORK_NAMES: ReadonlySet<string> = new Set([
    'bridge',
    'host',
    'none',
])

export function isBuiltInNetwork(name: string): boolean {
    return BUILT_IN_NETWORK_NAMES.has(name)
}

export type NetworkView = 'all' | 'in-use' | 'unused'
export type NetworkSortKey =
    | 'name'
    | 'driver'
    | 'subnet'
    | 'attached'
    | 'created'

const NETWORK_SORT_KEYS: readonly NetworkSortKey[] = [
    'name',
    'driver',
    'subnet',
    'attached',
    'created',
]

export interface NetworkSort {
    key: NetworkSortKey
    direction: 'asc' | 'desc'
}

const DEFAULT_SORT: NetworkSort = { key: 'created', direction: 'desc' }

/**
 * `unused` is the cleanup lens, so a built-in network never appears under it:
 * `bridge`, `host` and `none` exist forever and the engine refuses to remove
 * them. They stay in the other views and are grouped under `built-in` by the
 * table, not mixed into the removable rows.
 */
export function filterNetworks(
    networks: readonly DockerNetwork[],
    { query, view }: { query: string; view: NetworkView }
): DockerNetwork[] {
    const needle = query.trim().toLowerCase()
    return networks.filter((network) => {
        if (view === 'in-use' && network.containerIds.length === 0) return false
        if (
            view === 'unused' &&
            (network.containerIds.length > 0 ||
                isBuiltInNetwork(network.name))
        )
            return false
        if (!needle) return true
        return (
            network.name.toLowerCase().includes(needle) ||
            network.id.toLowerCase().startsWith(needle) ||
            (network.subnet ?? '').includes(needle) ||
            network.driver.includes(needle)
        )
    })
}

/** Splits the rows the engine created from the three it always reports. */
export function splitBuiltInNetworks(
    networks: readonly DockerNetwork[]
): { regular: DockerNetwork[]; builtIn: DockerNetwork[] } {
    const regular: DockerNetwork[] = []
    const builtIn: DockerNetwork[] = []
    for (const network of networks) {
        if (isBuiltInNetwork(network.name)) builtIn.push(network)
        else regular.push(network)
    }
    return { regular, builtIn }
}

const comparable = (
    network: DockerNetwork,
    key: NetworkSortKey
): string | number => {
    switch (key) {
        case 'name':
            return network.name
        case 'driver':
            return network.driver
        case 'subnet':
            return network.subnet ?? ''
        case 'attached':
            return network.containerIds.length
        case 'created':
            return Date.parse(network.createdAt) || 0
    }
}

function compare(left: string | number, right: string | number): number {
    if (typeof left === 'number' && typeof right === 'number')
        return left - right
    const a = String(left)
    const b = String(right)
    return a < b ? -1 : a > b ? 1 : 0
}

/** Resolves the URL's `sort` against this table's keys, then sorts the rows. */
export function sortNetworks(
    networks: readonly DockerNetwork[],
    sort: string
): { rows: DockerNetwork[]; sort: NetworkSort } {
    const parsed = parseSort(sort)
    const resolved: NetworkSort =
        parsed && NETWORK_SORT_KEYS.includes(parsed.key as NetworkSortKey)
            ? { key: parsed.key as NetworkSortKey, direction: parsed.direction }
            : DEFAULT_SORT
    const factor = resolved.direction === 'asc' ? 1 : -1
    const rows = [...networks].sort(
        (left, right) =>
            factor *
            compare(
                comparable(left, resolved.key),
                comparable(right, resolved.key)
            )
    )
    return { rows, sort: resolved }
}

/** Plain-language observations about a network, derived only from what the engine reported. */
export function describeNetwork(
    network: Pick<
        DockerNetwork,
        'name' | 'gateway' | 'subnet' | 'containerIds' | 'internal'
    >
): string[] {
    const notes: string[] = []
    if (isBuiltInNetwork(network.name))
        notes.push(
            'Built-in network: Docker creates it and does not allow removing it.'
        )
    if (!network.gateway)
        notes.push(
            'No gateway reported: containers may have no route to other networks.'
        )
    if (!network.subnet)
        notes.push(
            'No subnet reported: the engine is not assigning addresses from an IPAM pool.'
        )
    if (network.containerIds.length === 0)
        notes.push('No containers are attached to this network.')
    if (network.internal)
        notes.push(
            'Internal network: containers on it cannot reach the outside world.'
        )
    return notes
}
