'use client'

import { useParams } from 'next/navigation'

import { pathOfGroup, serviceById } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'

/**
 * A service is addressed by its id; the group it sits in and the group's path come from the tree.
 * Service pages need the legacy project id for the APIs that still own releases and containers;
 * it is read from the tree, never baked into the URL.
 */
export function useServiceRoute(): {
    projectId: string
    serviceId: string
    groupPath: string
} {
    const params = useParams<{ serviceId: string }>()
    const { state } = useTree()
    const service = serviceById(state, params.serviceId)
    return {
        projectId: service?.projectId ?? '',
        serviceId: params.serviceId,
        groupPath:
            service === undefined ? '' : pathOfGroup(state, service.groupId),
    }
}
