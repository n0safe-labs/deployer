'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { notificationsContract } from '@deployer/bff-contracts/modules/notifications'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The settings/notifications client.
 *
 * It is scoped to the contract this screen owns, over the same `/api` origin and
 * session cookie as the app-wide client. Keeping it local lets the screen ship
 * before the BFF barrel wires the namespace into `appContract`; once it is wired,
 * this client still speaks the same contract.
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
