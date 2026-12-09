'use client'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

type CreateBody = Omit<
    Parameters<typeof orpcClient.services.create>[0],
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
    return useMutationToast<
        { id: string; name: string }[],
        Error,
        readonly CreateBody[]
    >({
        label: 'Import compose services',
        success: (created) =>
            `${String(created.length)} compose ${created.length === 1 ? 'service' : 'services'} imported`,
        invalidate: [orpc.services.key(), orpc.groups.key()],
        mutationFn: async (bodies) => {
            const created: { id: string; name: string }[] = []
            for (const body of bodies)
                created.push(
                    await orpcClient.services.create({ ...body, groupId })
                )
            return created
        },
        ...(options.onSuccess === undefined
            ? {}
            : { onSuccess: options.onSuccess }),
    })
}
