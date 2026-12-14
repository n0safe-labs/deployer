'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    ReleaseQueueDeadLetterReason,
    ReleaseQueueJobType,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { releasesEndpoints } from '../endpoints'
import { releasesInvalidations } from '../invalidations'

export interface ReleaseQueueDeadLettersInput {
    reason?: ReleaseQueueDeadLetterReason | undefined
    type?: ReleaseQueueJobType | undefined
    offset?: number | undefined
    limit?: number | undefined
}

/**
 * One filtered page of dead-lettered jobs. A new filter keeps the rows on screen while the next
 * page loads; the filters are the query's identity, so the answer always matches the URL.
 */
export function useReleaseQueueDeadLetters(
    input: ReleaseQueueDeadLettersInput = {}
) {
    return useQuery({
        ...releasesEndpoints.queueDeadLetters.queryOptions({
            input: { query: input },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * Put a dead-lettered job back on the queue. The runtime owns whether a replay may happen; the
 * success toast is the runtime's own message and replay count, never a sentence invented here.
 */
export function useReplayDeadLetter() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Replay dead-letter job',
        success: (result) =>
            `${result.message} (${String(result.replayCount)} ${result.replayCount === 1 ? 'replay' : 'replays'})`,
        mutationFn: (input: { deadLetterJobId: string; reason?: string }) =>
            releasesEndpoints.queueReplayDeadLetter.call({
                params: { deadLetterJobId: input.deadLetterJobId },
                body:
                    input.reason === undefined ? {} : { reason: input.reason },
            }),
        onSuccess: enhanced.queueReplayDeadLetter.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}
