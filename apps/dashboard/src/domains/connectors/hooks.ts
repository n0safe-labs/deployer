'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    ConnectorsCreate,
    ConnectorsDeleteQuery,
    ConnectorsListQuery,
    ConnectorsQueryInput,
    ConnectorsUpdate,
} from '@deployer/bff-contracts/modules/connectors/connectors'

import { useQuery } from '@/lib/query'

import { connectorsEndpoints } from './endpoints'

/** The `/connectors` panel's data. Mutations invalidate the connector reads. */
function invalidateConnectors(queryClient: ReturnType<typeof useQueryClient>) {
    void queryClient.invalidateQueries()
}

export function useConnectors(query: ConnectorsListQuery = {}) {
    return useQuery({
        ...connectorsEndpoints.list.queryOptions({
            input: { query },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useConnector(connectorId: string | null) {
    return useQuery({
        ...connectorsEndpoints.get.queryOptions({
            input: { params: { id: connectorId ?? '' } },
        }),
        placeholderData: keepPreviousData,
        enabled: connectorId !== null && connectorId !== '',
    })
}

export function useConnectorHistory(connectorId: string | null, limit = 50) {
    return useQuery({
        ...connectorsEndpoints.history.queryOptions({
            input: {
                params: { id: connectorId ?? '' },
                query: { limit },
            },
        }),
        placeholderData: keepPreviousData,
        enabled: connectorId !== null && connectorId !== '',
    })
}

export function useCreateConnector(onCreated?: (id: string) => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: ConnectorsCreate) =>
            connectorsEndpoints.create.call(input),
        onSuccess: (created) => {
            invalidateConnectors(queryClient)
            onCreated?.(created.id)
        },
    })
}

export function useUpdateConnector(
    connectorId: string,
    onUpdated?: () => void
) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: ConnectorsUpdate) =>
            connectorsEndpoints.update.call({
                params: { id: connectorId },
                body: input,
            }),
        onSuccess: () => {
            invalidateConnectors(queryClient)
            onUpdated?.()
        },
    })
}

export function useDeleteConnector(
    connectorId: string,
    onDeleted?: () => void
) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (query: ConnectorsDeleteQuery = {}) =>
            connectorsEndpoints.delete.call({
                params: { id: connectorId },
                query,
            }),
        onSuccess: () => {
            invalidateConnectors(queryClient)
            onDeleted?.()
        },
    })
}

export function useTestConnector(connectorId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: () =>
            connectorsEndpoints.test.call({
                params: { id: connectorId },
            }),
        // Both outcomes update the persisted status on the connector row.
        onSuccess: () => {
            invalidateConnectors(queryClient)
        },
        onError: () => {
            invalidateConnectors(queryClient)
        },
    })
}

export function useRunConnectorQuery(connectorId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: ConnectorsQueryInput) =>
            connectorsEndpoints.query.call({
                params: { id: connectorId },
                body: input,
            }),
        // Success and typed refusals both append history rows.
        onSuccess: () => {
            invalidateConnectors(queryClient)
        },
        onError: () => {
            invalidateConnectors(queryClient)
        },
    })
}
