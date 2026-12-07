'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useMemo } from 'react'

import type { FleetEngineEventSource } from '@deployer/bff-contracts'

import type { PlacementNode } from '@/domains/swarm/model'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { useFleetOverview } from './hooks'

/**
 * Data hooks for the Fleet workload screens: swarm services, this node's networks, and the
 * engine event list. They replace the sample builders the screens used to run on; a capability
 * the API does not serve yet (network writes, service force-update, per-service update history)
 * is rendered as an honest empty state on the page, never synthesised here.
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

const FLEET = [orpc.fleet.key()] as const

// ─── Reads ──────────────────────────────────────────────────────────────────

export function useFleetSwarmServices() {
    return useQuery({
        ...orpc.fleet.swarmServices.queryOptions(),
        refetchInterval: 5_000,
        placeholderData: keepPreviousData,
    })
}

export function useFleetSwarmService(
    serviceName: string,
    /** Milliseconds, or `false` to freeze the read (the Logs tab's Pause). */
    refetchInterval: number | false = 5_000
) {
    return useQuery({
        ...orpc.fleet.swarmService.queryOptions({
            input: { query: { serviceName } },
        }),
        refetchInterval,
        // No previous-data placeholder: it would paint another service under this URL while
        // the new one loads.
    })
}

export function useFleetSwarmNetworks() {
    return useQuery({
        ...orpc.fleet.swarmNetworks.queryOptions({
            input: { query: { limit: 500, offset: 0 } },
        }),
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })
}

export function useFleetSwarmEvents(args: {
    sources: readonly string[]
    q: string
    limit: number
    offset: number
}) {
    return useQuery({
        ...orpc.fleet.swarmEvents.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(args.q.trim() === '' ? {} : { q: args.q.trim() }),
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
        refetchInterval: 10_000,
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
    return useMutationToast({
        label: 'Scale service',
        success: (data) =>
            `Scaling to ${String(data.replicas)} ${data.replicas === 1 ? 'replica' : 'replicas'}`,
        mutationFn: (input: { serviceId: string; replicas: number }) =>
            orpcClient.fleet.scaleSwarmService(input),
        invalidate: FLEET,
    })
}

export function useRollbackSwarmService() {
    return useMutationToast({
        label: 'Roll back',
        success: (data) =>
            data.rolledBack
                ? 'Rolling back to the previous spec'
                : 'The service has no earlier spec to return to',
        mutationFn: (serviceId: string) =>
            orpcClient.fleet.rollbackSwarmService({ serviceId }),
        invalidate: FLEET,
    })
}

export function useRemoveSwarmService() {
    return useMutationToast({
        label: 'Remove service',
        success: (data) =>
            data.removed ? 'Service removed' : 'The service was already absent',
        mutationFn: (serviceId: string) =>
            orpcClient.fleet.removeSwarmService({ serviceId }),
        invalidate: FLEET,
    })
}
