'use client'

import { keepPreviousData } from '@tanstack/react-query'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/** Services by id: the group is resolved by the BFF, so no legacy project id is in the address. */

const invalidate = [orpc.services.key(), orpc.groups.key()] as const

interface Done<T> {
    onSuccess?: (data: T) => void
}

export function useService(
    serviceId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...orpc.services.get.queryOptions({ input: { params: { serviceId } } }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

export function useCreateServiceInGroup(
    groupId: string,
    done?: Done<{ id: string; name: string }>
) {
    type Body = Omit<
        Parameters<typeof orpcClient.services.create>[0],
        'groupId'
    >
    return useMutationToast({
        label: 'Add service',
        success: (data) => `Service ${data.name} added`,
        mutationFn: (body: Body) =>
            orpcClient.services.create({ ...body, groupId }),
        invalidate,
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

export function useUpdateServiceById(
    serviceId: string,
    label: { label: string; success: string },
    done?: Done<unknown>
) {
    return useMutationToast({
        label: label.label,
        success: label.success,
        mutationFn: (
            body: Parameters<typeof orpcClient.services.update>[0]['body']
        ) => orpcClient.services.update({ params: { serviceId }, body }),
        invalidate,
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

/**
 * Move a real service to another group. The dedicated group procedure writes only the service's
 * `groupId`; both the service and the tree are invalidated so the page, breadcrumbs and placement
 * follow the move.
 */
export function useMoveServiceToGroup(done?: Done<unknown>) {
    return useMutationToast({
        label: 'Move service',
        success: 'Service moved',
        mutationFn: (body: { serviceId: string; groupId: string }) =>
            orpcClient.groups.moveService(body),
        invalidate,
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

export function useRemoveServiceById(serviceId: string, done?: Done<unknown>) {
    return useMutationToast({
        label: 'Delete service',
        success: 'Service deleted',
        mutationFn: () => orpcClient.services.remove({ params: { serviceId } }),
        invalidate,
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

export function useServiceEnvironments(
    serviceId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...orpc.services.environments.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

export function useServiceVariables(serviceId: string, environmentId: string) {
    return useQuery({
        ...orpc.services.variables.queryOptions({
            input: { params: { serviceId, environmentId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '' && environmentId !== '',
    })
}

export function useAttachServiceDomain(
    serviceId: string,
    done?: Done<unknown>
) {
    return useMutationToast({
        label: 'Add address',
        success: 'Address added',
        mutationFn: (
            body: Parameters<typeof orpcClient.services.attachDomain>[0]['body']
        ) => orpcClient.services.attachDomain({ params: { serviceId }, body }),
        invalidate,
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

export function useDetachServiceDomain(
    serviceId: string,
    done?: Done<unknown>
) {
    return useMutationToast({
        label: 'Remove address',
        success: 'Address removed',
        mutationFn: (mappingId: string) =>
            orpcClient.services.detachDomain({
                params: { serviceId, mappingId },
            }),
        invalidate,
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}
