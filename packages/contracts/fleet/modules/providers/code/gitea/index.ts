/**
 * Gitea Code Provider Contracts
 *
 * Aggregated router for the Gitea code provider: account configuration CRUD,
 * repository/branch/tag browsing and the webhook endpoint. Exposed as
 * `orpc.providers.code.gitea.*`.
 */
import { giteaAppContract } from './contracts'

export * from './contracts'

export const giteaCodeProviderContract = giteaAppContract

export type GiteaCodeProviderContract = typeof giteaCodeProviderContract
