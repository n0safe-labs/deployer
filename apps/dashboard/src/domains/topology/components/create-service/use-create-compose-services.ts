'use client'

import { useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/invalidation'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { topologyEndpoints } from '../../endpoints'
import { topologyInvalidations } from '../../invalidations'

type CreateBody = Omit<
    Parameters<typeof topologyEndpoints.servicesCreate.call>[0],
    'groupId'
>

/**
 * A compose file is several services, so the import creates several rows. They are created one
 * after another: the API has no bulk create, and a partial result is easier to explain than a
 * transaction that the operator cannot see into.
 */
export function useCreateComposeServices(
    groupId: string,
    options: {
        onSuccess?: (created: { id: string; name: string }[]) => void
    } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        topologyEndpoints,
        topologyInvalidations,
        qc
    )
    return useMutationToast<
        { id: string; name: string }[],
        Error,
        readonly CreateBody[]
    >({
        label: 'Import compose services',
        success: (created) =>
            `${String(created.length)} compose ${created.length === 1 ? 'service' : 'services'} imported`,
        mutationFn: async (bodies) => {
            const created: { id: string; name: string }[] = []
            for (const body of bodies)
                created.push(
                    await topologyEndpoints.servicesCreate.call({
                        ...body,
                        groupId,
                    })
                )
            return created
        },
        onSuccess: enhanced.servicesCreate.withInvalidationOnSuccess?.(
            (created) => {
                options.onSuccess?.(
                    created as { id: string; name: string }[]
                )
            }
        ),
    })
}
