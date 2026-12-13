/**
 * C06 — the git-providers contract router.
 *
 * `connections` is the credential surface, `previews` the pull-request preview
 * read/teardown surface, and `webhook` the single ingress every provider
 * delivers to. Exposed as `orpc.gitProviders.*` (the fleet root router adds the
 * namespace at integration time).
 */
import { oc } from '@orpc/contract'

import { connectionsContract } from './connections'
import { gitProviderPreviewsContract } from './previews'
import { receiveWebhookContract } from './webhooks'

export * from './schema'
export * from './connections'
export * from './previews'
export * from './webhooks'

export const gitProvidersContract = oc.router({
    connections: connectionsContract,
    previews: gitProviderPreviewsContract,
    webhook: receiveWebhookContract,
})

export type GitProvidersContract = typeof gitProvidersContract
