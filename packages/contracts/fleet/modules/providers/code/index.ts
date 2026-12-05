/**
 * Code Providers Contract Router
 *
 * Top-level router for all CODE providers (github, gitlab, ...).
 * Each provider variant owns its own sub-router exposed as
 * `orpc.providers.code.<variant>.*`.
 */
import { oc } from '@orpc/contract'

import { giteaCodeProviderContract } from './gitea'
import { githubCodeProviderContract } from './github'
import { gitlabCodeProviderContract } from './gitlab'

export const codeProvidersContract = oc.router({
    gitea: giteaCodeProviderContract,
    github: githubCodeProviderContract,
    gitlab: gitlabCodeProviderContract,
})

export type CodeProvidersContract = typeof codeProvidersContract

export { giteaCodeProviderContract } from './gitea'
export { githubCodeProviderContract } from './github'
export { gitlabCodeProviderContract } from './gitlab'
