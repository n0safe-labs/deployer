/**
 * Bitbucket Cloud Code Provider Contracts
 *
 * Aggregated router for the Bitbucket Cloud code provider: account config CRUD,
 * workspace/repository browsing and the inbound webhook endpoint. Exposed as
 * `orpc.providers.code.bitbucket.*` once the aggregate fleet router imports it.
 */
import { bitbucketCodeProviderContract } from './contracts'

export * from './contracts'

export { bitbucketCodeProviderContract }
export type BitbucketCodeProviderContract = typeof bitbucketCodeProviderContract
