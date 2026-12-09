'use client'

import { useMutation, keepPreviousData } from '@tanstack/react-query'

import type {
    IngressChainPreview,
    IngressCompiled,
    IngressCreateChain,
    IngressCreateMiddleware,
    IngressCreateRoute,
    IngressPublishResult,
    IngressUpdateChain,
    IngressUpdateMiddleware,
    IngressUpdateRoute,
    IngressUpsertValue,
} from '@deployer/bff-contracts'

import { isNotFound, orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/** Every middleware query: a write invalidates the list, a definition and its values. */
const ALL = [orpc.ingress.key()] as const

export function useIngressKinds() {
    return useQuery({
        ...orpc.ingress.kinds.queryOptions({ input: {} }),
        // The catalogue changes with a deploy, not with a request.
        staleTime: 5 * 60_000,
    })
}

export function useIngressMiddlewares() {
    return useQuery({
        ...orpc.ingress.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useIngressValues(definitionId: string | undefined) {
    return useQuery({
        ...orpc.ingress.values.queryOptions({
            input: { params: { id: definitionId ?? '' } },
        }),
        enabled: definitionId !== undefined,
    })
}

export function useCreateIngressMiddleware(
    options: { onDone?: () => void } = {}
) {
    return useMutationToast({
        label: 'Create middleware',
        success: 'Middleware created',
        mutationFn: (input: IngressCreateMiddleware) =>
            orpcClient.ingress.create(input),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useUpdateIngressMiddleware(
    options: { onDone?: () => void } = {}
) {
    return useMutationToast({
        label: 'Save middleware',
        success: 'Middleware saved',
        mutationFn: (input: { id: string; body: IngressUpdateMiddleware }) =>
            orpcClient.ingress.update({
                params: { id: input.id },
                body: input.body,
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useDeleteIngressMiddleware(
    options: { onDone?: () => void } = {}
) {
    return useMutationToast({
        label: 'Delete middleware',
        success: 'Middleware deleted',
        mutationFn: (id: string) =>
            orpcClient.ingress.remove({ params: { id } }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useUpsertIngressValue(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Save value',
        success: 'Value saved',
        mutationFn: (input: { id: string; body: IngressUpsertValue }) =>
            orpcClient.ingress.upsertValue({
                params: { id: input.id },
                body: input.body,
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useDeleteIngressValue(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Delete value',
        success: 'Value deleted',
        mutationFn: (input: { id: string; valueId: string }) =>
            orpcClient.ingress.deleteValue({
                params: { id: input.id, valueId: input.valueId },
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

/** The preview is a computation, not a stored read: it runs when asked. */
export function usePreviewIngress() {
    return useMutation({
        mutationFn: (input: {
            envKind: string
            groupId?: string | null
            serviceId?: string | null
            definitionIds?: string[]
        }) => orpcClient.ingress.preview(input),
    })
}

export function useIngressChains() {
    return useQuery({
        ...orpc.ingress.chains.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateIngressChain(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Create chain',
        success: 'Chain created',
        mutationFn: (input: IngressCreateChain) =>
            orpcClient.ingress.chains.create(input),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useUpdateIngressChain(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Save chain',
        success: 'Chain saved',
        mutationFn: (input: { id: string; body: IngressUpdateChain }) =>
            orpcClient.ingress.chains.update({
                params: { id: input.id },
                body: input.body,
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useDeleteIngressChain(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Delete chain',
        success: 'Chain deleted',
        mutationFn: (id: string) =>
            orpcClient.ingress.chains.remove({ params: { id } }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function usePreviewIngressChain() {
    return useMutation({
        mutationFn: (input: {
            id: string
            envKind: string
            groupId?: string | null
            serviceId?: string | null
        }) =>
            orpcClient.ingress.chains.preview({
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
        ...orpc.ingress.routes.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateIngressRoute(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Create route',
        success: 'Route created',
        mutationFn: (input: IngressCreateRoute) =>
            orpcClient.ingress.routes.create(input),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useUpdateIngressRoute(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Save route',
        success: 'Route saved',
        mutationFn: (input: { id: string; body: IngressUpdateRoute }) =>
            orpcClient.ingress.routes.update({
                params: { id: input.id },
                body: input.body,
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useDeleteIngressRoute(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Delete route',
        success: 'Route deleted',
        mutationFn: (id: string) =>
            orpcClient.ingress.routes.remove({ params: { id } }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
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
export function useIngressCompiled(envKind: string) {
    // `key` rather than `queryOptions`: the input is the contract's query shape, while the
    // generated options type still carries a stale `params` field until the contracts package is
    // rebuilt. The key stays under the same `ingress` namespace, so `orpc.ingress.key()`
    // invalidates it after a publish.
    const queryKey = orpc.ingress.compiled.key({
        input: { query: { envKind } },
    })
    return useQuery<
        IngressCompiled | null,
        unknown,
        IngressCompiled | null
    >({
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
        retry: (failureCount, error) =>
            !isNotFound(error) && failureCount < 2,
    })
}

/** The recent snapshots of an environment; the active one carries the live hash and time. */
export function useIngressSnapshots(envKind: string) {
    return useQuery({
        ...orpc.ingress.snapshots.queryOptions({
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
    return useMutationToast({
        label: 'Publish routes',
        success: (result) =>
            result.noop ? 'No lane document changed' : 'Routes published',
        mutationFn: (input: { envKind: string; reason: string }) =>
            orpcClient.ingress.publish(input),
        invalidate: ALL,
        onSuccess: (result) => options.onDone?.(result),
    })
}
