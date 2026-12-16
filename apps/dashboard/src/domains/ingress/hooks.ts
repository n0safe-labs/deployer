'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    IngressChainPreview,
    IngressCompiled,
    IngressCreateChain,
    IngressCreateMiddleware,
    IngressCreateRoute,
    IngressEnvKind,
    IngressPublishResult,
    IngressUpdateChain,
    IngressUpdateMiddleware,
    IngressUpdateRoute,
    IngressUpsertValue,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc, orpcClient } from '@/lib/orpc'
import { isNotFound } from '@/lib/errors/http-errors'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { ingressEndpoints } from './endpoints'
import { ingressInvalidations } from './invalidations'

export function useIngressKinds() {
    return useQuery({
        ...ingressEndpoints.kinds.queryOptions({ input: {} }),
        // The catalogue changes with a deploy, not with a request.
        staleTime: 5 * 60_000,
    })
}

export function useIngressMiddlewares() {
    return useQuery({
        ...ingressEndpoints.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useIngressValues(definitionId: string | undefined) {
    return useQuery({
        ...ingressEndpoints.values.queryOptions({
            input: { params: { id: definitionId ?? '' } },
        }),
        enabled: definitionId !== undefined,
    })
}

export function useCreateIngressMiddleware(
    options: { onDone?: () => void } = {}
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Create middleware',
        success: 'Middleware created',
        mutationFn: (input: IngressCreateMiddleware) =>
            ingressEndpoints.create.call(input),
        onSuccess: enhanced.create.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useUpdateIngressMiddleware(
    options: { onDone?: () => void } = {}
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save middleware',
        success: 'Middleware saved',
        mutationFn: (input: { id: string; body: IngressUpdateMiddleware }) =>
            ingressEndpoints.update.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useDeleteIngressMiddleware(
    options: { onDone?: () => void } = {}
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete middleware',
        success: 'Middleware deleted',
        mutationFn: (id: string) =>
            ingressEndpoints.remove.call({ params: { id } }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useUpsertIngressValue(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save value',
        success: 'Value saved',
        mutationFn: (input: { id: string; body: IngressUpsertValue }) =>
            ingressEndpoints.upsertValue.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.upsertValue.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useDeleteIngressValue(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete value',
        success: 'Value deleted',
        mutationFn: (input: { id: string; valueId: string }) =>
            ingressEndpoints.deleteValue.call({
                params: { id: input.id, valueId: input.valueId },
            }),
        onSuccess: enhanced.deleteValue.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

/** The preview is a computation, not a stored read: it runs when asked. */
export function usePreviewIngress() {
    return useMutation({
        mutationFn: (input: {
            envKind: IngressEnvKind
            groupId?: string | null
            serviceId?: string | null
            definitionIds?: string[]
        }) => ingressEndpoints.preview.call(input),
    })
}

export function useIngressChains() {
    return useQuery({
        ...ingressEndpoints.chainsList.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateIngressChain(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Create chain',
        success: 'Chain created',
        mutationFn: (input: IngressCreateChain) =>
            ingressEndpoints.chainsCreate.call(input),
        onSuccess: enhanced.chainsCreate.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useUpdateIngressChain(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save chain',
        success: 'Chain saved',
        mutationFn: (input: { id: string; body: IngressUpdateChain }) =>
            ingressEndpoints.chainsUpdate.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.chainsUpdate.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useDeleteIngressChain(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete chain',
        success: 'Chain deleted',
        mutationFn: (id: string) =>
            ingressEndpoints.chainsRemove.call({ params: { id } }),
        onSuccess: enhanced.chainsRemove.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function usePreviewIngressChain() {
    return useMutation({
        mutationFn: (input: {
            id: string
            envKind: IngressEnvKind
            groupId?: string | null
            serviceId?: string | null
        }) =>
            ingressEndpoints.chainsPreview.call({
                params: { id: input.id },
                body: {
                    envKind: input.envKind,
                    ...(input.groupId === undefined
                        ? {}
                        : { groupId: input.groupId }),
                    ...(input.serviceId === undefined
                        ? {}
                        : { serviceId: input.serviceId }),
                },
            }) as Promise<IngressChainPreview>,
    })
}

export function useIngressRoutes() {
    return useQuery({
        ...ingressEndpoints.routesList.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateIngressRoute(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Create route',
        success: 'Route created',
        mutationFn: (input: IngressCreateRoute) =>
            ingressEndpoints.routesCreate.call(input),
        onSuccess: enhanced.routesCreate.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useUpdateIngressRoute(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save route',
        success: 'Route saved',
        mutationFn: (input: { id: string; body: IngressUpdateRoute }) =>
            ingressEndpoints.routesUpdate.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.routesUpdate.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useDeleteIngressRoute(options: { onDone?: () => void } = {}) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete route',
        success: 'Route deleted',
        mutationFn: (id: string) =>
            ingressEndpoints.routesRemove.call({ params: { id } }),
        onSuccess: enhanced.routesRemove.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

// ─── the live lane documents ────────────────────────────────────────────────

/**
 * The document a lane currently serves for an environment (`ingress.compiled`).
 *
 * "Nothing published yet" is a normal state, not an error: the API answers 404/NOT_FOUND and
 * this hook turns that into `null`, so a screen can say "Not published" instead of showing an
 * outage. A real outage still rejects and follows the query's retry policy.
 */
export function useIngressCompiled(envKind: IngressEnvKind) {
    // `key` rather than `queryOptions`: the input is the contract's query shape, while the
    // generated options type still carries a stale `params` field until the contracts package is
    // rebuilt. The key stays under the same `ingress` namespace, so `orpc.ingress.key()`
    // invalidates it after a publish.
    const queryKey = orpc.ingress.compiled.key({
        input: { query: { envKind } },
    })
    return useQuery<IngressCompiled | null, unknown, IngressCompiled | null>({
        queryKey,
        queryFn: async () => {
            // The contract accepts the environment as a query parameter; `Parameters` keeps the
            // call aligned with the generated client even while a contract rebuild is in flight.
            const input = { query: { envKind } } as unknown as Parameters<
                typeof orpcClient.ingress.compiled
            >[0]
            try {
                return await orpcClient.ingress.compiled(input)
            } catch (error) {
                if (isNotFound(error)) return null
                throw error
            }
        },
        retry: (failureCount, error) => !isNotFound(error) && failureCount < 2,
    })
}

/** The recent snapshots of an environment; the active one carries the live hash and time. */
export function useIngressSnapshots(envKind: IngressEnvKind) {
    return useQuery({
        ...ingressEndpoints.snapshots.queryOptions({
            input: { query: { envKind, limit: 20 } },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * Compile every enabled route into the lane documents the edge serves.
 *
 * Publishing is the action; the route's `enabled` switch only decides what the NEXT publish
 * includes. A no-op publish (identical hashes) succeeds without writing a new snapshot.
 */
export function usePublishIngress(
    options: { onDone?: (result: IngressPublishResult) => void } = {}
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        ingressEndpoints,
        ingressInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Publish routes',
        success: (result) =>
            result.noop ? 'No lane document changed' : 'Routes published',
        mutationFn: (input: { envKind: IngressEnvKind; reason: string }) =>
            ingressEndpoints.publish.call(input),
        onSuccess: enhanced.publish.withInvalidationOnSuccess((result) =>
            options.onDone?.(result)
        ),
    })
}
