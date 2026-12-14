import type { SortState } from '@deployer/ui/dashboard'

import {
    groupById,
    pathOfGroup,
    pathOfService,
    serviceById,
} from '../core/path'

import type { Exposure, ServicePort, TreeState } from '../core/types'

/**
 * The shared-service inventory, derived from the tree.
 *
 * A port is shared when its exposure reaches outside its own service: its group, an
 * ancestor group, or the public internet. A consumer is a binding that points at the
 * port; the binding names the consumer service, its internal alias and its env var.
 * Nothing here is stored: the Ports tab remains the only writer.
 */

export const SHARED_EXPOSURE_WORD = {
    group: 'Group',
    ancestor: 'Ancestor',
    public: 'Public',
} as const

export type SharedExposure = keyof typeof SHARED_EXPOSURE_WORD

type SharedExposureValue = Extract<Exposure, { kind: SharedExposure }>

function isSharedExposure(exposure: Exposure): exposure is SharedExposureValue {
    return (
        exposure.kind === 'group' ||
        exposure.kind === 'ancestor' ||
        exposure.kind === 'public'
    )
}

export interface SharedGroupRef {
    id: string
    name: string
    path: string
}

export interface SharedConsumerRow {
    /** The binding id. */
    id: string
    serviceId: string
    serviceName: string
    alias: string
    envVar: string | null
    consumerEnvName: string | null
    providerEnvName: string | null
}

export interface SharedPortRow {
    /** The port id. */
    id: string
    serviceId: string
    serviceName: string
    servicePath: string
    ownerGroup: SharedGroupRef | null
    portName: string
    number: number
    protocol: ServicePort['protocol']
    exposure: SharedExposure
    /** The ancestor group the port reaches, when the exposure is `ancestor`. */
    exposureGroup: SharedGroupRef | null
    confirmed: boolean
    consumers: SharedConsumerRow[]
}

function groupRef(
    state: TreeState,
    groupId: string | null
): SharedGroupRef | null {
    const group = groupById(state, groupId)
    if (group === undefined) return null
    return {
        id: group.id,
        name: group.name,
        path: pathOfGroup(state, group.id),
    }
}

function environmentName(state: TreeState, id: string | null): string | null {
    return id === null
        ? null
        : (state.environments.find((entry) => entry.id === id)?.name ?? null)
}

export function sharedPortRows(state: TreeState): SharedPortRow[] {
    const rows: SharedPortRow[] = []
    for (const port of state.ports) {
        if (!isSharedExposure(port.exposure)) continue
        const service = serviceById(state, port.serviceId)
        if (service === undefined) continue

        const consumers = state.bindings
            .filter((binding) => binding.providerPortId === port.id)
            .map((binding): SharedConsumerRow => {
                const consumer = serviceById(state, binding.consumerId)
                return {
                    id: binding.id,
                    serviceId: binding.consumerId,
                    serviceName:
                        consumer?.name ?? 'A service that no longer exists',
                    alias: binding.alias,
                    envVar: binding.envVar,
                    consumerEnvName: environmentName(
                        state,
                        binding.consumerEnvId
                    ),
                    providerEnvName: environmentName(
                        state,
                        binding.providerEnvId
                    ),
                }
            })

        rows.push({
            id: port.id,
            serviceId: service.id,
            serviceName: service.name,
            servicePath: pathOfService(state, service.id),
            ownerGroup: groupRef(state, service.groupId),
            portName: port.name,
            number: port.number,
            protocol: port.protocol,
            exposure: port.exposure.kind,
            exposureGroup:
                port.exposure.kind === 'ancestor'
                    ? groupRef(state, port.exposure.groupId)
                    : null,
            confirmed: port.confirmed,
            consumers,
        })
    }
    return rows
}

/** The text a reader can search: service, owner group and every consumer's service, alias and env var. */
export function matchesSharedQuery(row: SharedPortRow, query: string): boolean {
    const needle = query.trim().toLowerCase()
    if (needle === '') return true
    const parts = [
        row.serviceName,
        row.servicePath,
        row.ownerGroup?.name ?? '',
        row.ownerGroup?.path ?? '',
        row.portName,
        row.protocol,
        String(row.number),
        SHARED_EXPOSURE_WORD[row.exposure],
        row.exposureGroup?.name ?? '',
        row.exposureGroup?.path ?? '',
    ]
    for (const consumer of row.consumers) {
        parts.push(consumer.serviceName, consumer.alias, consumer.envVar ?? '')
    }
    return parts.some((part) => part.toLowerCase().includes(needle))
}

const EXPOSURE_ORDER: Record<SharedExposure, number> = {
    group: 0,
    ancestor: 1,
    public: 2,
}

function compareRows(a: SharedPortRow, b: SharedPortRow, key: string): number {
    switch (key) {
        case 'owner':
            return (a.ownerGroup?.path ?? '').localeCompare(
                b.ownerGroup?.path ?? ''
            )
        case 'port':
            return (
                a.number - b.number ||
                a.portName.localeCompare(b.portName) ||
                a.protocol.localeCompare(b.protocol)
            )
        case 'exposure':
            return EXPOSURE_ORDER[a.exposure] - EXPOSURE_ORDER[b.exposure]
        case 'confirmed':
            return Number(a.confirmed) - Number(b.confirmed)
        case 'consumers':
            return a.consumers.length - b.consumers.length
        case 'service':
        default:
            return (
                a.serviceName.localeCompare(b.serviceName) ||
                a.portName.localeCompare(b.portName)
            )
    }
}

/** Sorted in memory; the URL holds the key, exactly like the API-backed lists. */
export function sortSharedPorts(
    rows: readonly SharedPortRow[],
    sort: SortState | null
): SharedPortRow[] {
    const key = sort?.id ?? 'service'
    const direction = sort?.direction === 'desc' ? -1 : 1
    return [...rows].sort((a, b) => {
        const byKey = compareRows(a, b, key) * direction
        return byKey === 0
            ? a.number - b.number || a.id.localeCompare(b.id)
            : byKey
    })
}
