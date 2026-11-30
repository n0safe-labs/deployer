'use client'

import { useQuery, useMutation } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/domains/shared/helpers'

import { gitlabAppEndpoints } from './endpoints'
import { gitlabInvalidations } from './invalidations'

const enhancedGitlab = wrapWithInvalidations(
    gitlabAppEndpoints,
    gitlabInvalidations
)

export function useGitlabApps() {
    return useQuery(gitlabAppEndpoints.list.queryOptions({ input: {} }))
}

export function useCreateGitlabApp() {
    return useMutation(
        gitlabAppEndpoints.create.mutationOptions({
            onSuccess: enhancedGitlab.create.withInvalidationOnSuccess(),
        })
    )
}

export function useDeleteGitlabApp() {
    return useMutation(
        gitlabAppEndpoints.delete.mutationOptions({
            onSuccess: enhancedGitlab.delete.withInvalidationOnSuccess(),
        })
    )
}
