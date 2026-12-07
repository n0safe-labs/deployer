/**
 * Code Providers Contract Router
 *
 * Top-level router for all CODE providers (github, gitlab, ...).
 * Each provider variant owns its own sub-router exposed as
 * `orpc.providers.code.<variant>.*`.
 */
import { oc } from '@orpc/contract'

import { bitbucketCodeProviderContract } from './bitbucket'
import { giteaCodeProviderContract } from './gitea'
import { githubCodeProviderContract } from './github'
import { gitlabCodeProviderContract } from './gitlab'

export const codeProvidersContract = oc.router({
    bitbucket: bitbucketCodeProviderContract,
    gitea: giteaCodeProviderContract,
    github: githubCodeProviderContract,
    gitlab: gitlabCodeProviderContract,
})

export type CodeProvidersContract = typeof codeProvidersContract

export { bitbucketCodeProviderContract } from './bitbucket'
export { giteaCodeProviderContract } from './gitea'
export { githubCodeProviderContract } from './github'
export { gitlabCodeProviderContract } from './gitlab'
export * from './bitbucket'
export * from './gitea'
export * from './gitlab'
