'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { notificationsContract } from '@deployer/bff-contracts/modules/notifications'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The notifications client (domain-owned).
 *
 * Identical construction to the route-local client in
 * `settings/integrations/notifications/_components/client.ts`: scoped to the
 * notifications contract over the same `/api` origin and session cookie, so
 * this screen reads its contract without widening the global client. The
 * domain's flat aliases live in `endpoints.ts` (the billing precedent:
 * `domains/usage/billing/client.ts` flattened into `domains/usage/endpoints.ts`).
 */
const link = new OpenAPILink(notificationsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const notificationClient: RouterContractClient<
    typeof notificationsContract
> = createORPCClient(link)
export const notificationOrpc = createTanstackQueryUtils(notificationClient)
