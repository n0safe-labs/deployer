'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { accessReviewExtensionContract } from '@deployer/bff-contracts/modules/access-review/access-review'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The H10 F2 access-review extension client.
 *
 * The contract is imported by its subpath (the package wildcard already serves
 * it); the standalone client mounts the reminder-settings, reviewer-assignment
 * and public reviewer-token procedures without depending on the composed BFF
 * barrel integration.
 */
const link = new OpenAPILink(accessReviewExtensionContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const accessReviewExtensionClient: RouterContractClient<
    typeof accessReviewExtensionContract
> = createORPCClient(link)

export const accessReviewExtensionOrpc = createTanstackQueryUtils(
    accessReviewExtensionClient
)
