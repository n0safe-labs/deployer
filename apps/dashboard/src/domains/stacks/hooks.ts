'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { stacksEndpoints } from './endpoints'
import { stacksInvalidations } from './invalidations'

export type StacksListFilter = {
    readonly projectId?: string
    readonly environment?: string
    readonly status?:
        'stopped' | 'deploying' | 'running' | 'degraded' | 'failed' | 'removing'
    readonly limit?: number
    readonly offset?: number
}

export function useStacks(filter: StacksListFilter = {}) {
    return useQuery({
        ...stacksEndpoints.list.queryOptions({
            input: { query: { limit: 50, offset: 0, ...filter } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useStack(stackId: string, enabled = true) {
    return useQuery({
        ...stacksEndpoints.get.queryOptions({
            input: { params: { stackId } },
        }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useStackStatus(stackId: string, enabled = true) {
    return useQuery({
        ...stacksEndpoints.status.queryOptions({
            input: { params: { stackId } },
        }),
        enabled,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export function useStackLogs(
    stackId: string,
    options: {
        readonly tail: number
        readonly service?: string
        readonly operationId?: string
    }
) {
    return useQuery({
        ...stacksEndpoints.logs.queryOptions({
            input: {
                params: { stackId },
                query: {
                    tail: options.tail,
                    ...(options.service === undefined
                        ? {}
                        : { service: options.service }),
                    ...(options.operationId === undefined
                        ? {}
                        : { operationId: options.operationId }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useStackOperations(stackId: string) {
    return useQuery({
        ...stacksEndpoints.operations.queryOptions({
            input: { params: { stackId }, query: { limit: 20 } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** Endpoints bound to query invalidation; actions call these from the page handlers. */
export function useStacksClient() {
    const queryClient = useQueryClient()
    return wrapWithInvalidations(
        stacksEndpoints,
        stacksInvalidations,
        queryClient
    )
}
