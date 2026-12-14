'use client'

import { useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { treeEndpoints } from '../endpoints'
import { treeInvalidations } from '../invalidations'

/**
 * Create the project row behind a top-level group, then the tree group that carries
 * its id. Until this exists the add-service form can only save browser drafts.
 */
export function useCreateProject(
    done?: (project: { id: string; name: string }) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(treeEndpoints, treeInvalidations, qc)
    return useMutationToast({
        ...enhanced.projectsCreate.mutationOptions({ onSuccess: done }),
        label: 'Create project',
        success: (project) => `Project ${project.name} created`,
    })
}
