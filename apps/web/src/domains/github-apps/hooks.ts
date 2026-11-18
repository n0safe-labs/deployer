'use client'

import { useQuery, useMutation } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/domains/shared/helpers'

import { githubAppEndpoints } from './endpoints'
import { githubAppInvalidations } from './invalidations'

const enhancedGithubApps = wrapWithInvalidations(
    githubAppEndpoints,
    githubAppInvalidations
)

export function useGitHubApps() {
    return useQuery(githubAppEndpoints.list.queryOptions({ input: {} }))
}

export function useCreateGitHubApp() {
    return useMutation(
        githubAppEndpoints.create.mutationOptions({
            onSuccess: enhancedGithubApps.create.withInvalidationOnSuccess(),
        })
    )
}

export function useUpdateGitHubApp() {
    return useMutation(
        githubAppEndpoints.update.mutationOptions({
            onSuccess: enhancedGithubApps.update.withInvalidationOnSuccess(),
        })
    )
}

export function useDeleteGitHubApp() {
    return useMutation(
        githubAppEndpoints.delete.mutationOptions({
            onSuccess: enhancedGithubApps.delete.withInvalidationOnSuccess(),
        })
    )
}

export function useGitHubOAuthInit() {
    return useMutation(githubAppEndpoints.oauthInit.mutationOptions())
}

export function useGitHubRepos(providerAppId?: string) {
    return useQuery({
        ...githubAppEndpoints.listRepos.queryOptions({
            input: providerAppId ? { query: { providerAppId } } : {},
        }),
        enabled: !!providerAppId,
    })
}

/** List branches of a repo. Enabled once both owner+repo are selected. */
export function useGitHubBranches(
    owner?: string,
    repo?: string,
    providerAppId?: string
) {
    return useQuery({
        ...githubAppEndpoints.listBranches.queryOptions({
            input: {
                params: { owner: owner ?? '', repo: repo ?? '' },
                query: providerAppId ? { providerAppId } : {},
            },
        }),
        enabled: !!owner && !!repo && !!providerAppId,
    })
}

export function useGitHubSelfCheck() {
    return useQuery(githubAppEndpoints.selfCheck.queryOptions({ input: {} }))
}

export function useDetectRunner(
    owner?: string,
    repo?: string,
    providerAppId?: string
) {
    return useQuery({
        ...githubAppEndpoints.detectRunner.queryOptions({
            input: {
                params: { owner: owner ?? '', repo: repo ?? '' },
                query: providerAppId ? { providerAppId } : {},
            },
        }),
        enabled: !!owner && !!repo && !!providerAppId,
    })
}

export function useGitHubManifestInit() {
    return useMutation(githubAppEndpoints.manifestInit.mutationOptions())
}

export function useGitHubManifestCallback() {
    return useMutation(
        githubAppEndpoints.manifestCallback.mutationOptions({
            onSuccess:
                enhancedGithubApps.manifestCallback.withInvalidationOnSuccess(),
        })
    )
}

/** Persist the installation id after the user installs the GitHub App. */
export function useGitHubInstallCallback() {
    return useMutation(
        githubAppEndpoints.installCallback.mutationOptions({
            onSuccess:
                enhancedGithubApps.installCallback.withInvalidationOnSuccess(),
        })
    )
}

export function useGitHubCreateFromPat() {
    return useMutation(
        githubAppEndpoints.createFromPat.mutationOptions({
            onSuccess:
                enhancedGithubApps.createFromPat.withInvalidationOnSuccess(),
        })
    )
}

/** DEPLOY-097: the project's GitHub deployment rules, highest priority first. */
export function useGithubDeploymentRules(projectId?: string) {
    return useQuery({
        ...githubAppEndpoints.listDeploymentRules.queryOptions({
            input: { params: { projectId: projectId ?? '' } },
        }),
        enabled: !!projectId,
    })
}

export function useCreateGithubDeploymentRule() {
    return useMutation(
        githubAppEndpoints.createDeploymentRule.mutationOptions()
    )
}

export function useUpdateGithubDeploymentRule() {
    return useMutation(
        githubAppEndpoints.updateDeploymentRule.mutationOptions()
    )
}

export function useDeleteGithubDeploymentRule() {
    return useMutation(
        githubAppEndpoints.deleteDeploymentRule.mutationOptions()
    )
}
