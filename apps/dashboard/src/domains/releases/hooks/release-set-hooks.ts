'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    ReleaseSetInput,
    ReleaseSetListInput,
    ReleaseSetRollbackResult,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { releasesEndpoints } from '../endpoints'
import { releasesInvalidations } from '../invalidations'

/**
 * The release-set list, one filtered page. A new filter keeps the rows on screen while the
 * next page loads.
 */
export function useReleaseSets(input: ReleaseSetListInput) {
    return useQuery({
        ...releasesEndpoints.listSets.queryOptions({
            input: { query: input },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * One release set. While the set is queued or running it refreshes itself so the wave plan
 * reaches its settled state without a manual Refresh; a settled set is never polled.
 */
export function useReleaseSet(id: string) {
    return useQuery({
        ...releasesEndpoints.getSet.queryOptions({
            input: { params: { releaseSetId: id } },
        }),
        placeholderData: keepPreviousData,
        refetchInterval: (query) => {
            const status = query.state.data?.status
            return status === 'queued' || status === 'running' ? 10_000 : false
        },
    })
}

// ── Actions ─────────────────────────────────────────────────────────────────

/** Start a set from explicit services or one group; `onStarted` gets its id to open it. */
export function useStartReleaseSet(
    options: { onStarted?: (id: string) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Start release set',
        success: 'Release set started',
        mutationFn: (input: ReleaseSetInput) =>
            releasesEndpoints.createSet.call(input),
        onSuccess: enhanced.createSet.withInvalidationOnSuccess((started) =>
            options.onStarted?.((started as { id: string }).id)
        ),
    })
}

/**
 * Roll every successful member of a set back in reverse wave order. A resolved answer can
 * still be `partial` or `failed`: the caller reads `onRolledBack` for the typed outcome.
 */
export function useRollbackReleaseSet(
    options: {
        onRolledBack?: (result: ReleaseSetRollbackResult) => void
    } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Roll back release set',
        success: (result) =>
            result.status === 'succeeded'
                ? 'Release set rolled back'
                : 'Rollback finished; read the result',
        mutationFn: (input: { releaseSetId: string; reason?: string }) =>
            releasesEndpoints.rollbackSet.call({
                params: { releaseSetId: input.releaseSetId },
                body:
                    input.reason === undefined ? {} : { reason: input.reason },
            }),
        onSuccess: enhanced.rollbackSet.withInvalidationOnSuccess((result) =>
            options.onRolledBack?.(result as ReleaseSetRollbackResult)
        ),
    })
}
