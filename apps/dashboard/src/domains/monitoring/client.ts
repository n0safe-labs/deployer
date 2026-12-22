'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import {
    monitorsContract,
    type MonitorsContract,
} from '@deployer/bff-contracts/modules/monitors/monitors'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * Dashboard client for the heartbeat-monitor contract.
 *
 * The primary wires `monitorsContract` into the generated BFF barrel and the
 * global `orpc` namespace; until then this domain builds its own OpenAPI link
 * from the deep contract subpath (the package wildcard export), exactly like
 * the deep-contract domains (config-repo, secret-rotation, runtime-app). Once
 * the barrel lands, `endpoints.ts` can switch to `orpc.monitors` without any
 * change to hooks or the panel.
 */
const link = new OpenAPILink(monitorsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const monitorsClient: RouterContractClient<MonitorsContract> =
    createORPCClient(link)

/** TanStack Query helpers: `monitorsOrpc.list.queryOptions()`. */
export const monitorsOrpc = createTanstackQueryUtils(monitorsClient)
