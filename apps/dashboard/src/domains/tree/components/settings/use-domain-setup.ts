'use client'

import { useNetworkDnsProviders } from '@/domains/network/hooks'
import {
    useAttachServiceDomain,
    useDetachServiceDomain,
} from '@/domains/services/hooks'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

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
        ...orpc.groups.domains.queryOptions({ input: { params: { groupId } } }),
        enabled: groupId !== '',
    })
}

/** The DNS accounts already connected; an empty list is the honest "none yet". */
export function useDnsAccounts() {
    return useNetworkDnsProviders()
}

export function useAddProjectDomain(projectId: string) {
    return useMutationToast({
        label: 'Add domain',
        success: 'Domain added',
        mutationFn: (body: { domain: string; isPrimary: boolean }) =>
            orpcClient.projects.addDomain({ params: { projectId }, body }),
        invalidate: [orpc.groups.key(), orpc.services.key()],
    })
}

export function useVerifyProjectDomain(projectId: string) {
    return useMutationToast({
        label: 'Verify domain',
        success: (result) => result.message,
        mutationFn: (domainId: string) =>
            orpcClient.projects.verifyDomain({
                params: { projectId, domainId },
            }),
        invalidate: [orpc.groups.key(), orpc.services.key()],
    })
}

export function useRemoveProjectDomain(projectId: string) {
    return useMutationToast({
        label: 'Remove domain',
        success: 'Domain removed',
        mutationFn: (domainId: string) =>
            orpcClient.projects.removeDomain({
                params: { projectId, domainId },
            }),
        invalidate: [orpc.groups.key(), orpc.services.key()],
    })
}

/** The service attach/detach mutations the service page already uses. */
export function useServiceAddressWrites(serviceId: string) {
    return {
        attach: useAttachServiceDomain(serviceId),
        detach: useDetachServiceDomain(serviceId),
    }
}
