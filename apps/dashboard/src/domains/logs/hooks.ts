'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import type { LogsExplorerQuery } from '@deployer/bff-contracts/modules/logs'
import { bffLogsContract } from '@deployer/bff-contracts/modules/logs'

import { browserApiOrigin } from '@/lib/api-url'
import { useInfiniteQuery } from '@/lib/query'

import { explorerQuery, type LogRange } from './model'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The explorer's own client binding.
 *
 * The screen is served by the BFF, but its contract is deliberately a module the
 * shared `appContract` barrel does not yet register; this link keeps the screen
 * compilable and isolated until the barrel line lands. It uses the same origin,
 * cookie policy and contract-first transport as `@/lib/orpc`, so once the
 * namespace is registered the hook can switch to `orpc.logs` with no shape
 * change.
 */
const link = new OpenAPILink(bffLogsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

const logsClient: RouterContractClient<typeof bffLogsContract> =
    createORPCClient(link)

export const logsOrpc = createTanstackQueryUtils(logsClient)

export interface LogExplorerFilters {
    projectId: string
    serviceIds: readonly string[]
    environment: string
    deploymentId: string
    levels: readonly ('info' | 'warn' | 'error')[]
    streams: readonly ('stdout' | 'stderr')[]
    search: string
    range: LogRange
}

/**
 * The explorer's paged read.
 *
 * Page 0 is the newest window; every later page walks older by `nextCursor`.
 * The screen reverses the page order before flattening so the viewer still reads
 * oldest-first, the direction every other log surface uses.
 */
export function useLogExplorer(filters: LogExplorerFilters, enabled = true) {
    return useInfiniteQuery({
        ...logsOrpc.explore.infiniteOptions({
            input: (before: string | undefined) => ({
                query: explorerQuery({
                    ...filters,
                    before,
                }) satisfies LogsExplorerQuery,
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) => last.nextCursor ?? undefined,
        }),
        enabled,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 15_000,
    })
}
