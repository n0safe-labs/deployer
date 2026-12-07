'use client'

import { useMutation, keepPreviousData } from '@tanstack/react-query'

import type {
    IngressChainPreview,
    IngressCreateChain,
    IngressCreateMiddleware,
    IngressCreateRoute,
    IngressUpdateChain,
    IngressUpdateMiddleware,
    IngressUpdateRoute,
    IngressUpsertValue,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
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
