'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import type { FleetEngineEventSource } from '@deployer/bff-contracts'

import type { PlacementNode } from '@/domains/swarm/model'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { fleetEndpoints } from '../endpoints'
import { useFleetOverview } from '../hooks'
import { fleetInvalidations } from '../invalidations'

/**
 * Data hooks for the Fleet workload screens: swarm services, this node's networks, and the
 * persisted event list. They replace the sample builders the screens used to run on; a
 * capability the API does not serve yet (network writes) is rendered as an honest empty state
 * on the page, never synthesised here.
 */

export type {
    FleetEngineEvent,
    FleetEngineEventSource,
    FleetNetwork,
    FleetNetworkAttachment,
    FleetSwarmLogLine,
    FleetSwarmService,
    FleetSwarmServiceDetail,
    FleetSwarmTask,
} from '@deployer/bff-contracts'

// ─── Reads ──────────────────────────────────────────────────────────────────

export function useFleetSwarmServices() {
    return useQuery({
        ...fleetEndpoints.swarmServices.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useFleetSwarmService(serviceName: string) {
    return useQuery({
        ...fleetEndpoints.swarmService.queryOptions({
            input: { query: { serviceName } },
        }),
        // No previous-data placeholder: it would paint another service under this URL while
        // the new one loads.
    })
}

export function useFleetSwarmNetworks() {
    return useQuery({
        ...fleetEndpoints.swarmNetworks.queryOptions({
            input: { query: { limit: 500, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetSwarmEvents(args: {
    sources: readonly string[]
    q: string
    nodeId?: string | undefined
    limit: number
    offset: number
}) {
    return useQuery({
        ...fleetEndpoints.swarmEvents.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(args.q.trim() === '' ? {} : { q: args.q.trim() }),
                    ...(args.nodeId === undefined || args.nodeId === ''
                        ? {}
                        : { nodeId: args.nodeId }),
                    ...(args.sources.length === 0
                        ? {}
                        : {
                              sources: [
                                  ...args.sources,
                              ] as FleetEngineEventSource[],
                          }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

/** Nodes for a placement preview, from the real overview; never a sample set. */
export function useFleetPlacementNodes() {
    const query = useFleetOverview()
    const nodes = useMemo<PlacementNode[]>(
        () =>
            (query.data?.nodes ?? [])
                .filter((node) => !node.revoked)
                .map((node) => ({
                    name: node.name,
                    role: node.role,
                    labels: node.labels,
                    schedulable:
                        node.scheduling === 'schedulable' &&
                        (node.presence === 'online' ||
                            node.presence === 'this-node'),
                })),
        [query.data]
    )
    return { nodes, query }
}

// ─── Mutations ──────────────────────────────────────────────────────────────

export function useScaleSwarmService() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Scale service',
        success: (data) =>
            `Scaling to ${String(data.replicas)} ${data.replicas === 1 ? 'replica' : 'replicas'}`,
        mutationFn: (input: { serviceId: string; replicas: number }) =>
            fleetEndpoints.scaleSwarmService.call(input),
        onSuccess: enhanced.scaleSwarmService.withInvalidationOnSuccess(),
    })
}

export function useRollbackSwarmService() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Roll back',
        success: (data) =>
            data.rolledBack
                ? 'Rolling back to the previous spec'
                : 'The service has no earlier spec to return to',
        mutationFn: (serviceId: string) =>
            fleetEndpoints.rollbackSwarmService.call({ serviceId }),
        onSuccess: enhanced.rollbackSwarmService.withInvalidationOnSuccess(),
    })
}

export function useRemoveSwarmService() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Remove service',
        success: (data) =>
            data.removed ? 'Service removed' : 'The service was already absent',
        mutationFn: (serviceId: string) =>
            fleetEndpoints.removeSwarmService.call({ serviceId }),
        onSuccess: enhanced.removeSwarmService.withInvalidationOnSuccess(),
    })
}
