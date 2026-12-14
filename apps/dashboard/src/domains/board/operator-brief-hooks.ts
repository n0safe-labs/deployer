'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import { useQuery } from '@/lib/query/tanstack'

import { operatorBriefClient, operatorBriefOrpc } from './operator-brief-client'

/**
 * The operator brief and its acknowledgement.
 *
 * ── WHY THERE IS NO INTERVAL ────────────────────────────────────────────────
 * The brief is a snapshot against the operator's stored mark. It reads on
 * mount and on focus (the house client's defaults) — a timer would poll a
 * delta that this very panel acknowledges away, and new deltas belong to
 * the NEXT visit's window, not to a cadence invented here.
 *
 * ── WHY ACK DOES NOT INVALIDATE THE BRIEF QUERY ─────────────────────────────
 * The panel acks once per mount, after a successful read. Invalidating the
 * brief query would immediately re-read with the advanced mark and replace
 * the delta the operator is looking at with an empty window. The ack is
 * silent for the same reason: no toast, no invalidation — the panel shows
 * the returned `seenAt` and keeps the rows it read.
 */

/** The deltas since the caller's last visit (`GET /brief`). */
export function useOperatorBrief() {
    return useQuery({
        ...operatorBriefOrpc.get.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

/**
 * Advance the caller's mark to the server's now (`POST /brief/ack`).
 * Silent by design — see the module docs. The panel calls it once per
 * mount after a successful brief read and displays the returned `seenAt`.
 */
export function useAcknowledgeBrief() {
    return useMutation({
        mutationFn: () => operatorBriefClient.ack({}),
    })
}
