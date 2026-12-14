'use client'

import { useQueryClient } from '@tanstack/react-query'

import { useNetworkDnsProviders } from '@/domains/network/hooks'
import {
    useAttachServiceDomain,
    useDetachServiceDomain,
} from '@/domains/services/hooks'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { treeEndpoints } from '../../endpoints'
import { treeInvalidations } from '../../invalidations'

/** The writes a project domain needs; the project service owns every rule. */
export interface AddedDomain {
    id: string
    domain: string
    method: 'txt_record' | 'cname_record'
    recordName: string
    recordValue: string
    instructions: string
}

/** Every domain the platform records for the group's project. Real: `groups.domains`. */
export function useGroupDomainRows(groupId: string) {
    return useQuery({
        ...treeEndpoints.groupsDomains.queryOptions({
            input: { params: { groupId } },
        }),
        enabled: groupId !== '',
    })
}

/** The DNS accounts already connected; an empty list is the honest "none yet". */
export function useDnsAccounts() {
    return useNetworkDnsProviders()
}

export function useAddProjectDomain(projectId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(treeEndpoints, treeInvalidations, qc)
    return useMutationToast({
        label: 'Add domain',
        success: 'Domain added',
        mutationFn: (body: { domain: string; isPrimary: boolean }) =>
            treeEndpoints.projectsAddDomain.call({
                params: { projectId },
                body,
            }),
        onSuccess: enhanced.projectsAddDomain.withInvalidationOnSuccess(() => {
            /* noop: invalidation is the handler */
        }),
    })
}

export function useVerifyProjectDomain(projectId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(treeEndpoints, treeInvalidations, qc)
    return useMutationToast({
        label: 'Verify domain',
        success: (result) => result.message,
        mutationFn: (domainId: string) =>
            treeEndpoints.projectsVerifyDomain.call({
                params: { projectId, domainId },
            }),
        onSuccess: enhanced.projectsVerifyDomain.withInvalidationOnSuccess(
            () => {
                /* noop: invalidation is the handler */
            }
        ),
    })
}

export function useRemoveProjectDomain(projectId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(treeEndpoints, treeInvalidations, qc)
    return useMutationToast({
        label: 'Remove domain',
        success: 'Domain removed',
        mutationFn: (domainId: string) =>
            treeEndpoints.projectsRemoveDomain.call({
                params: { projectId, domainId },
            }),
        onSuccess: enhanced.projectsRemoveDomain.withInvalidationOnSuccess(
            () => {
                /* noop: invalidation is the handler */
            }
        ),
    })
}

/** The service attach/detach mutations the service page already uses. */
export function useServiceAddressWrites(serviceId: string) {
    return {
        attach: useAttachServiceDomain(serviceId),
        detach: useDetachServiceDomain(serviceId),
    }
}
