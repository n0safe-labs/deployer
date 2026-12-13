'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { alertsContract } from '@deployer/bff-contracts/modules/alerts'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The alert-maintenance client.
 *
 * Scoped to the maintenance contract over the same `/api` origin/session as the
 * app-wide client, so the alerts screen can ship before the BFF barrel wires the
 * namespace into `appContract`.
 */
const link = new OpenAPILink(alertsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const alertClient: RouterContractClient<typeof alertsContract> =
    createORPCClient(link)
export const alertOrpc = createTanstackQueryUtils(alertClient)
