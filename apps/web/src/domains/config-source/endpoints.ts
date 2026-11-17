import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { orpcClient } from '@/lib/orpc'

import { configSourceContract } from './contract'

import type { RouterContractClient } from '@orpc/contract'

/**
 * Config-source endpoints — bound to the PLANNED contract in `./contract.ts`.
 *
 * FEAT-160's API procedures do not exist yet. Until they do, the normal
 * contract entry points (`orpc.configSource.status`, …) have nothing to point
 * at, so the existing client is cast once, here. When the procedures land, this
 * whole file collapses to:
 *
 *   export const configSourceEndpoints = {
 *       status: orpc.configSource.status,
 *       …
 *   }
 *
 * and the cast below is deleted. No transport or plugin is duplicated: the
 * cast reuses the authenticated client (cookies, master token, redirect) that
 * every other domain uses.
 */
const plannedClient = orpcClient as unknown as RouterContractClient<
    typeof configSourceContract
>

export const configSourceEndpoints = createTanstackQueryUtils(plannedClient)

export type ConfigSourceEndpoints = typeof configSourceEndpoints
