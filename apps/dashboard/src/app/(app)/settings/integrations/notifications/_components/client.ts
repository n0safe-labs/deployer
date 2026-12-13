'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { notificationsContract } from '@deployer/bff-contracts/modules/notifications'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The routing screen's client.
 *
 * Scoped to the notifications contract over the same `/api` origin and session
 * cookie as the app-wide client, so the route panels compose without widening
 * the global client. The preferences screen uses the same pattern.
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
