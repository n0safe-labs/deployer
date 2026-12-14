'use client'

import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { environmentCloneEndpoints } from './endpoints'
import type { EnvironmentCloneManifestInput } from './models'

export interface CloneEnvironmentVariables {
    projectId: string
    environmentId: string
    body: EnvironmentCloneManifestInput
}

/**
 * Clone one environment with include flags
 * (`POST /projects/{projectId}/environments/{environmentId}/clone-manifest`).
 *
 * The mutation's `data` is the manifest the project service really wrote —
 * copied counts, skipped rows and warnings. A refusal (taken name, missing
 * source) lands in `error`; the panel surfaces the server sentence and
 * never shows a success state for a failed clone.
 */
export function useCloneEnvironment() {
    return useMutationToast({
        label: 'Clone environment',
        success: (data) => `Environment ${data.environment.name} cloned`,
        mutationFn: ({
            projectId,
            environmentId,
            body,
        }: CloneEnvironmentVariables) =>
            environmentCloneEndpoints.cloneManifest.call({
                params: { projectId, environmentId },
                body,
            }),
    })
}
