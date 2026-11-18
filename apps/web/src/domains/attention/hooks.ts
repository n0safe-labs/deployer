'use client'

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { attentionEndpoints } from './endpoints'

/** The three views the inbox URL can name (`?state=snoozed`). */
export type AttentionFilter = 'open' | 'snoozed' | 'dismissed'

/**
 * The queue as the server derives it.
 *
 * ── WHY THE BELL AND THE INBOX SHARE THIS HOOK ──────────────────────────────
 * 46's acceptance 1: the bell count must equal the number of blocking + action
 * rows on `/operations`. One procedure and one query key make that true by
 * construction — a second client-side union is the drift the server derivation
 * exists to remove.
 *
 * Polled because the sources move on their own (a deployment fails, an admission
 * lands) and the queue is a "what is true now" surface.
 */
export function useAttention(state: AttentionFilter = 'open') {
    return useQuery({
        ...attentionEndpoints.list.queryOptions({
            input: { query: { state } },
        }),
        refetchInterval: 15_000,
        // A `?state=` change keeps the queue the operator is reading and dims
        // it while the next slice lands, instead of re-skeletoning the page.
        placeholderData: keepPreviousData,
    })
}

function useInvalidateAttention() {
    const queryClient = useQueryClient()
    return () =>
        queryClient.invalidateQueries({
            queryKey: attentionEndpoints.list.key(),
        })
}

/** "Mark all read" — one watermark write per user, not one per row. */
export function useMarkAttentionSeen() {
    const invalidate = useInvalidateAttention()
    return useMutation(
        attentionEndpoints.seen.mutationOptions({ onSuccess: invalidate })
    )
}

/** Quiet one non-blocking row until `until` (the server caps it at a day). */
export function useSnoozeAttention() {
    const invalidate = useInvalidateAttention()
    return useMutation(
        attentionEndpoints.snooze.mutationOptions({ onSuccess: invalidate })
    )
}

/** Hide one non-blocking row until its evidence changes. */
export function useDismissAttention() {
    const invalidate = useInvalidateAttention()
    return useMutation(
        attentionEndpoints.dismiss.mutationOptions({ onSuccess: invalidate })
    )
}
