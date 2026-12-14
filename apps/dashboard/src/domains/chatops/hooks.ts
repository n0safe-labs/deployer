'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    ChatopsConnection,
    ChatopsConnectionPatchInput,
} from '@deployer/bff-contracts/modules/chatops'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { chatopsEndpoints } from './endpoints'
import { chatopsInvalidations } from './invalidations'

/**
 * ChatOps hooks for Settings → Integrations → ChatOps.
 *
 * The contract procedures are `connectionsList`, `connectionCreate`,
 * `connectionUpdate`, `connectionDisable` and `invocationsList`, answering
 * `{ items }` wrappers.
 */

export function useChatopsConnections() {
    return useQuery({
        ...chatopsEndpoints.connectionsList.queryOptions({ input: {} }),
        select: (data) => data.items,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

export function useChatopsInvocations() {
    return useQuery({
        ...chatopsEndpoints.invocationsList.queryOptions({
            input: { query: { limit: 50 } },
        }),
        select: (data) => data.items,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

export function useCreateChatopsConnection() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        chatopsEndpoints,
        chatopsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.connectionCreate.mutationOptions(),
        label: 'Add connection',
        success: (connection: ChatopsConnection) =>
            `Connection “${connection.name}” added`,
    })
}

export function useUpdateChatopsConnection(id: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        chatopsEndpoints,
        chatopsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save connection',
        success: 'Connection saved',
        mutationFn: (input: ChatopsConnectionPatchInput) =>
            chatopsEndpoints.connectionUpdate.call({
                params: { id },
                body: input,
            }),
        onSuccess: enhanced.connectionUpdate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDisableChatopsConnection() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        chatopsEndpoints,
        chatopsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Disable connection',
        success: (connection: ChatopsConnection) =>
            `Connection “${connection.name}” disabled`,
        mutationFn: (id: string) =>
            chatopsEndpoints.connectionDisable.call({ params: { id } }),
        onSuccess: enhanced.connectionDisable.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}
