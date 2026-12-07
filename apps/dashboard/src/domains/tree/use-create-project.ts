'use client'

import { orpc } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * Create the project row behind a top-level group, then the tree group that carries
 * its id. Until this exists the add-service form can only save browser drafts.
 */
export function useCreateProject(
    done?: (project: { id: string; name: string }) => void
) {
    return useMutationToast({
        ...orpc.projects.create.mutationOptions(),
        label: 'Create project',
        success: (project) => `Project ${project.name} created`,
        onSuccess: done,
    })
}
