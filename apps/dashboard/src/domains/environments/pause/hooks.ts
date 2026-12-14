'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { environmentsPauseEndpoints } from './endpoints'
import { environmentsPauseInvalidations } from './invalidations'

/** The pause-state read for one environment (`GET /projects/{projectId}/environments/{environmentId}/pause`). */
export function useEnvironmentPauseState(
    projectId: string,
    environmentId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...environmentsPauseEndpoints.getState.queryOptions({
            input: { params: { projectId, environmentId } },
        }),
        placeholderData: keepPreviousData,
        enabled:
            (options.enabled ?? true) &&
            projectId !== '' &&
            environmentId !== '',
    })
}

type PauseInput = Parameters<typeof environmentsPauseEndpoints.pause.call>[0]
type ResumeInput = Parameters<typeof environmentsPauseEndpoints.resume.call>[0]

/** Pause one environment. Success refreshes the pause state, the service environments and the project reads. */
export function usePauseEnvironment() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        environmentsPauseEndpoints,
        environmentsPauseInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Pause environment',
        success: (data) => `Environment ${data.name} paused`,
        mutationFn: (input: PauseInput) =>
            environmentsPauseEndpoints.pause.call(input),
        onSuccess: enhanced.pause.withInvalidationOnSuccess(),
    })
}

/** Resume one paused environment, restoring its pre-pause status. */
export function useResumeEnvironment() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        environmentsPauseEndpoints,
        environmentsPauseInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Resume environment',
        success: (data) => `Environment ${data.name} resumed`,
        mutationFn: (input: ResumeInput) =>
            environmentsPauseEndpoints.resume.call(input),
        onSuccess: enhanced.resume.withInvalidationOnSuccess(),
    })
}
