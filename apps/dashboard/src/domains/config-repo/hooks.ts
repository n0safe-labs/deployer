'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
    BffConfigRepoConnectionConnect,
    BffConfigRepoPublishPreview,
    BffConfigRepoPublishResult,
} from '@deployer/bff-contracts/modules/config-repo/config-repo'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { configRepoEndpoints } from './endpoints'
import { configRepoInvalidations } from './invalidations'

/** Reads are one-shot: refresh by button or after a write, never by polling. */
export function useConfigRepoConnections() {
    return useQuery({
        ...configRepoEndpoints.connections.queryOptions(),
    })
}

export function useConfigRepoStatus() {
    return useQuery({
        ...configRepoEndpoints.status.queryOptions(),
    })
}

export function useConfigRepoHistory() {
    return useQuery({
        ...configRepoEndpoints.history.queryOptions({
            input: { limit: 50 },
        }),
    })
}

function useInvalidated() {
    const queryClient = useQueryClient()
    return wrapWithInvalidations(
        configRepoEndpoints,
        configRepoInvalidations,
        queryClient
    )
}

export function useConnectConfigRepo() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: BffConfigRepoConnectionConnect) =>
            configRepoEndpoints.connect.call(input),
        onSuccess: enhanced.connect.withInvalidationOnSuccess(),
    })
}

export function useDisconnectConfigRepo() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (connectionId: string) =>
            configRepoEndpoints.disconnect.call({ connectionId }),
        onSuccess: enhanced.disconnect.withInvalidationOnSuccess(),
    })
}

export function useConfigRepoDrift() {
    return useMutation({
        mutationFn: (input: { readonly commit?: string }) =>
            configRepoEndpoints.drift.call(input),
    })
}

export function useConfigRepoPlan() {
    return useMutation({
        mutationFn: (input: { readonly commit?: string }) =>
            configRepoEndpoints.plan.call(input),
    })
}

export function useApplyConfigRepoPlan() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly commit: string
            readonly planHash: string
        }) => configRepoEndpoints.apply.call(input),
        onSuccess: enhanced.apply.withInvalidationOnSuccess(),
    })
}

export function useRollbackConfigRepo() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly toCommit: string
            readonly planHash?: string
        }) => configRepoEndpoints.rollback.call(input),
        onSuccess: enhanced.rollback.withInvalidationOnSuccess(),
    })
}

export function useConfigRepoSync() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: { readonly branch?: string }) =>
            configRepoEndpoints.sync.call(input),
        onSuccess: enhanced.sync.withInvalidationOnSuccess(),
    })
}

export function useConfigRepoManaged() {
    return useMutation({
        mutationFn: (input: { readonly project?: string }) =>
            configRepoEndpoints.managed.call(input),
    })
}

export function usePublishPreview() {
    return useMutation({
        mutationFn: (input: {
            readonly files: readonly {
                readonly path: string
                readonly content: string
            }[]
            readonly mode: 'push' | 'pull-request'
            readonly branch?: string
            readonly message: string
        }) =>
            configRepoEndpoints.publishPreview.call({
                ...input,
                files: input.files.map((file) => ({
                    path: file.path,
                    content: file.content,
                })),
            }),
    })
}

export function usePublishConfigRepo() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly files: readonly {
                readonly path: string
                readonly content: string
            }[]
            readonly mode: 'push' | 'pull-request'
            readonly branch?: string
            readonly message: string
            readonly previewHash: string
            readonly baseCommit?: string | null
        }) =>
            configRepoEndpoints.publish.call({
                ...input,
                files: input.files.map((file) => ({
                    path: file.path,
                    content: file.content,
                })),
            }),
        onSuccess: enhanced.publish.withInvalidationOnSuccess(),
    })
}

export type { BffConfigRepoPublishPreview, BffConfigRepoPublishResult }
