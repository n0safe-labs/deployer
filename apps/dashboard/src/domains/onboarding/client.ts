'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { onboardingContract } from '@deployer/bff-contracts/modules/onboarding'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The onboarding client.
 *
 * `onboardingContract` is imported from its subpath, not the package barrel,
 * so this screen reads its contract without waiting on the barrel wiring
 * (the CDN/notifications precedent). The transport is the app's own `/api`
 * origin with the session cookie, the same as `lib/orpc/index.ts`.
 */
const link = new OpenAPILink(onboardingContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const onboardingClient: RouterContractClient<typeof onboardingContract> =
    createORPCClient(link)

/** TanStack Query helpers: `onboardingOrpc.state.queryOptions()`. */
export const onboardingOrpc = createTanstackQueryUtils(onboardingClient)
