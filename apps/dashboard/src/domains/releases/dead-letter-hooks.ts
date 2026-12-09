'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    ReleaseQueueDeadLetterReason,
    ReleaseQueueJobType,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/** Every releases query: a replay changes the queue, the dead letters and the ledger. */
const ALL = [orpc.releases.key()] as const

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
        ...orpc.releases.queueDeadLetters.queryOptions({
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
    return useMutationToast({
        label: 'Replay dead-letter job',
        success: (result) =>
            `${result.message} (${String(result.replayCount)} ${result.replayCount === 1 ? 'replay' : 'replays'})`,
        mutationFn: (input: { deadLetterJobId: string; reason?: string }) =>
            orpcClient.releases.queueReplayDeadLetter({
                params: { deadLetterJobId: input.deadLetterJobId },
                body:
                    input.reason === undefined ? {} : { reason: input.reason },
            }),
        invalidate: ALL,
    })
}
