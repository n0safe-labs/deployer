import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { configRepoContract } from '@deployer/project-contracts'

import { orpcClient } from '@/lib/orpc'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The config-repository procedures the page calls, bound to the contract the
 * `svc-project` actually serves (`configRepo.*`).
 *
 * The cast is here for the same reason it existed in `@/domains/config-source`:
 * the tenant-wide config surface is not mounted in `serviceSurface()` yet, so
 * the generated client has no typed `configRepo` key. The transport is the
 * normal authenticated one (cookies, master token, redirect); only the type is
 * borrowed. When the namespace is mounted, delete the cast.
 */
export const configRepoEndpoints = createTanstackQueryUtils(
    orpcClient as unknown as RouterContractClient<{
        configRepo: typeof configRepoContract
    }>
)
