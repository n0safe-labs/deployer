'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { treeEndpoints } from '@/domains/tree/endpoints'
import { treeInvalidations } from '@/domains/tree/invalidations'

import { serviceDraftsEndpoints, servicesEndpoints } from './endpoints'
import { orpc } from '@/lib/orpc'
import { servicesIndexEndpoints } from '@/domains/services-index/endpoints'
import { servicesInvalidations } from './invalidations'

/** Services by id: the group is resolved by the BFF, so no legacy project id is in the address. */

interface Done<T> {
    onSuccess?: (data: T) => void
}

export function useService(
    serviceId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...servicesEndpoints.get.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

export function useCreateServiceInGroup(
    groupId: string,
    done?: Done<{ id: string; name: string }>
) {
    type Body = Omit<
        Parameters<typeof servicesEndpoints.create.call>[0],
        'groupId'
    >
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesEndpoints,
        servicesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Add service',
        success: (data) => `Service ${data.name} added`,
        mutationFn: (body: Body) =>
            servicesEndpoints.create.call({ ...body, groupId }),
        onSuccess: enhanced.create.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

export function useUpdateServiceById(
    serviceId: string,
    label: { label: string; success: string },
    done?: Done<unknown>
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesEndpoints,
        servicesInvalidations,
        qc
    )
    return useMutationToast({
        label: label.label,
        success: label.success,
        mutationFn: (
            body: Parameters<typeof servicesEndpoints.update.call>[0]['body']
        ) => servicesEndpoints.update.call({ params: { serviceId }, body }),
        onSuccess: enhanced.update.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

/**
 * Move a real service to another group. The dedicated group procedure writes only the service's
 * `groupId`; both the service and the tree are invalidated so the page, breadcrumbs and placement
 * follow the move.
 */
export function useMoveServiceToGroup(done?: Done<unknown>) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(treeEndpoints, treeInvalidations, qc)
    return useMutationToast({
        label: 'Move service',
        success: 'Service moved',
        mutationFn: (body: { serviceId: string; groupId: string }) =>
            treeEndpoints.groupsMoveService.call(body),
        onSuccess: enhanced.groupsMoveService.withInvalidationOnSuccess(
            (data) => done?.onSuccess?.(data)
        ),
    })
}

export function useRemoveServiceById(serviceId: string, done?: Done<unknown>) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesEndpoints,
        servicesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete service',
        success: 'Service deleted',
        mutationFn: () =>
            servicesEndpoints.remove.call({ params: { serviceId } }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

export function useServiceEnvironments(
    serviceId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...servicesEndpoints.environments.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

export function useServiceVariables(serviceId: string, environmentId: string) {
    return useQuery({
        ...servicesEndpoints.variables.queryOptions({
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
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesEndpoints,
        servicesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Add address',
        success: 'Address added',
        mutationFn: (
            body: Parameters<
                typeof servicesEndpoints.attachDomain.call
            >[0]['body']
        ) =>
            servicesEndpoints.attachDomain.call({
                params: { serviceId },
                body,
            }),
        onSuccess: enhanced.attachDomain.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

export function useDetachServiceDomain(
    serviceId: string,
    done?: Done<unknown>
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        servicesEndpoints,
        servicesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Remove address',
        success: 'Address removed',
        mutationFn: (mappingId: string) =>
            servicesEndpoints.detachDomain.call({
                params: { serviceId, mappingId },
            }),
        onSuccess: enhanced.detachDomain.withInvalidationOnSuccess((data) =>
            done?.onSuccess?.(data)
        ),
    })
}

// ── H07: server-persisted drafts ─────────────────────────────────────────────

function draftKeys() {
    return [
        orpc.services.key(),
        servicesIndexEndpoints.servicesGet.key(),
        servicesIndexEndpoints.catalog.key(),
        treeEndpoints.groupsTree.key(),
    ]
}

export function useServiceDrafts(
    query: {
        projectId?: string
        groupId?: string
        limit?: number
        offset?: number
    } = {}
) {
    return useQuery({
        ...serviceDraftsEndpoints.list.queryOptions({ input: { query } }),
    })
}

export function useUpdateServiceDraft(done?: Done<unknown>) {
    return useMutationToast({
        label: 'Save draft',
        success: 'Draft saved',
        invalidate: draftKeys(),
        mutationFn: (
            input: Parameters<typeof serviceDraftsEndpoints.update.call>[0]
        ) => serviceDraftsEndpoints.update.call(input),
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

export function usePublishServiceDraft(done?: Done<unknown>) {
    return useMutationToast({
        label: 'Publish draft',
        success: 'Draft published',
        invalidate: draftKeys(),
        mutationFn: (input: { draftId: string; expectedRevision: number }) =>
            serviceDraftsEndpoints.publish.call({
                params: { draftId: input.draftId },
                body: { expectedRevision: input.expectedRevision },
            }),
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

export function useDiscardServiceDraft(done?: Done<unknown>) {
    return useMutationToast({
        label: 'Discard draft',
        success: 'Draft discarded',
        invalidate: draftKeys(),
        mutationFn: (input: { draftId: string; expectedRevision: number }) =>
            serviceDraftsEndpoints.discard.call({
                params: { draftId: input.draftId },
                query: { expectedRevision: input.expectedRevision },
            }),
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}

export function useAdoptLegacyServiceDraft(done?: Done<unknown>) {
    return useMutationToast({
        label: 'Move draft to server',
        success: 'Draft moved to the server',
        invalidate: draftKeys(),
        mutationFn: (
            input: Parameters<typeof serviceDraftsEndpoints.adoptLegacy.call>[0]
        ) => serviceDraftsEndpoints.adoptLegacy.call(input),
        onSuccess: (data) => done?.onSuccess?.(data),
    })
}
