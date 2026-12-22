'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    InboxAttentionKind,
    InboxAttentionOwner,
    InboxAttentionSource,
    InboxFilter,
} from '@deployer/bff-contracts'

import { sendOrQueueMutation } from '@/domains/offline/network/queue'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { inboxEndpoints } from './endpoints'
import { inboxInvalidations } from './invalidations'

/**
 * Everything the inbox section reads and writes.
 *
 * Writes refetch the whole `inbox` scope (rows, approvals, incidents) and the Board, whose
 * "needs you" panel shows the same rows. Reads keep their rows on screen while they refetch,
 * and reread when the page opens or after a write; no timer reads in a background tab.
 */
/** The inbox queue for one view (open, snoozed or dismissed). */
export function useInbox(
    state: InboxFilter,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...inboxEndpoints.list.queryOptions({ input: { query: { state } } }),
        enabled: options.enabled ?? true,
        placeholderData: keepPreviousData,
    })
}

export interface AttentionParams {
    state: InboxFilter
    kind?: InboxAttentionKind
    source?: InboxAttentionSource
    severity?: 'blocking' | 'action'
    owner?: InboxAttentionOwner
    limit?: number
    offset?: number
}

/**
 * The v2 attention page: the persisted queue with server-side filters.
 *
 * ── WHY THERE IS NO INTERVAL ────────────────────────────────────────────────
 * The cadence is the query's own: it reads when the page opens, when the window
 * regains focus and after a write. A timer would re-run a fan-out plus a store
 * write on every tab; realtime changes belong in an oRPC stream, not a poll.
 */
export function useAttention(params: AttentionParams) {
    return useQuery({
        ...inboxEndpoints.attentionList.queryOptions({
            input: {
                query: {
                    state: params.state,
                    ...(params.kind === undefined ? {} : { kind: params.kind }),
                    ...(params.source === undefined
                        ? {}
                        : { source: params.source }),
                    ...(params.severity === undefined
                        ? {}
                        : { severity: params.severity }),
                    ...(params.owner === undefined
                        ? {}
                        : { owner: params.owner }),
                    ...(params.limit === undefined
                        ? {}
                        : { limit: params.limit }),
                    ...(params.offset === undefined
                        ? {}
                        : { offset: params.offset }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The bell: unseen/blocking/action counts for the caller.
 *
 * It runs the same sync as the queue, so the count on the first visit after a
 * restart is real. `notChecked` keeps an unreachable source from rendering as
 * "nothing needs you".
 */
export function useBell(options: { enabled?: boolean } = {}) {
    return useQuery({
        ...inboxEndpoints.bell.queryOptions({ input: { query: {} } }),
        enabled: options.enabled ?? true,
    })
}

/** Mark everything currently in the queue as seen. */
export function useMarkSeen() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.markSeen.mutationOptions(),
        label: 'Mark all as seen',
        success: 'Marked all as seen',
        onSuccess: enhanced.markSeen.withInvalidationOnSuccess(),
    })
}

/** Snooze one row: `mutate({ fingerprint, until })`, `until` an ISO time at most a day away. */
export function useSnooze() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.snooze.mutationOptions(),
        label: 'Snooze row',
        success: 'Row snoozed',
        onSuccess: enhanced.snooze.withInvalidationOnSuccess(),
    })
}

/** Assign one row to an operator (or unassign with null): `mutate({ fingerprint, userId })`. */
export function useAssignAttention() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.attentionAssign.mutationOptions(),
        label: 'Assign row',
        success: 'Row assigned',
        onSuccess: enhanced.attentionAssign.withInvalidationOnSuccess(),
    })
}

/** Snooze one row with who-and-why: `mutate({ fingerprint, until, reason })`. The server is the clock. */
export function useSnoozeAttention() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.attentionSnooze.mutationOptions(),
        label: 'Snooze row',
        success: 'Row snoozed',
        onSuccess: enhanced.attentionSnooze.withInvalidationOnSuccess(),
    })
}

/** Dismiss one row: `mutate({ fingerprint })`. */
export function useDismiss() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.dismiss.mutationOptions(),
        label: 'Dismiss row',
        success: 'Row dismissed',
        onSuccess: enhanced.dismiss.withInvalidationOnSuccess(),
    })
}

/** Undo a snooze or a dismissal: `mutate({ fingerprint })`. */
export function useRestore() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.restore.mutationOptions(),
        label: 'Restore row',
        success: 'Row restored to the open list',
        onSuccess: enhanced.restore.withInvalidationOnSuccess(),
    })
}

/** The pending approval requests. Only fetched while a decision sheet is open. */
export function useApprovals(enabled: boolean) {
    return useQuery({
        ...inboxEndpoints.approvalList.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
}

interface ApprovalDecisionInput {
    params: { id: string }
    body: { decision: 'approve' | 'deny'; reason?: string }
}

/** Send a decision online; offline it queues with revalidation and never resolves as success. */
function decideApproval(input: ApprovalDecisionInput) {
    const payload = {
        approvalId: input.params.id,
        decision: input.body.decision,
        ...(input.body.reason === undefined
            ? {}
            : { reason: input.body.reason }),
    }
    return sendOrQueueMutation('approval.decide', payload, () =>
        inboxEndpoints.approvalDecide.call(input)
    )
}

/** Approve one request: `mutate({ params: { id }, body: { decision: 'approve', reason? } })`. */
export function useApproveRequest() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.approvalDecide.mutationOptions(),
        mutationFn: decideApproval,
        label: 'Approve request',
        success: 'Request approved',
        onSuccess: enhanced.approvalDecide.withInvalidationOnSuccess(),
    })
}

/** Deny one request: the same procedure with `decision: 'deny'`. */
export function useDenyRequest() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.approvalDecide.mutationOptions(),
        mutationFn: decideApproval,
        label: 'Deny request',
        success: 'Request denied',
        onSuccess: enhanced.approvalDecide.withInvalidationOnSuccess(),
    })
}

export interface IncidentListParams {
    state?: 'open' | 'resolved'
    severity?: 'blocking' | 'action'
    /** One service's outages (its `service:<id>` key plus its deployment keys). */
    serviceId?: string
    /** The window start; absent reads the server's default (last 30 days). */
    since?: string
    /** The server's order, applied before the page is sliced; absent keeps the ledger order. */
    sortBy?: 'openedAt' | 'severity' | 'state'
    sortDirection?: 'asc' | 'desc'
    limit: number
    offset: number
}

/** The incident ledger. Absent filters are left out of the query, not sent as empty. */
export function useIncidents(params: IncidentListParams) {
    return useQuery({
        ...inboxEndpoints.incidentList.queryOptions({
            input: {
                query: {
                    ...(params.state === undefined
                        ? {}
                        : { state: params.state }),
                    ...(params.severity === undefined
                        ? {}
                        : { severity: params.severity }),
                    ...(params.serviceId === undefined
                        ? {}
                        : { serviceId: params.serviceId }),
                    ...(params.since === undefined
                        ? {}
                        : { since: params.since }),
                    ...(params.sortBy === undefined
                        ? {}
                        : { sortBy: params.sortBy }),
                    ...(params.sortDirection === undefined
                        ? {}
                        : { sortDirection: params.sortDirection }),
                    limit: params.limit,
                    offset: params.offset,
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The service catalog for the incident filter picker.
 *
 * One bounded request (the contract caps it at 100 rows), not a per-project fan-out:
 * the picker only needs the id and the name the operator already knows.
 */
export function useServiceCatalog() {
    return useQuery({
        ...inboxEndpoints.serviceCatalog.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 60_000,
    })
}

/** One incident: header, timeline, deliveries and the last recorded verdict. */
export function useIncident(incidentId: string) {
    return useQuery({
        ...inboxEndpoints.incidentGet.queryOptions({
            input: { params: { incidentId } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** "I am on it": `mutate({ params: { incidentId } })`. Offline it queues for revalidation instead of sending. */
export function useAcknowledgeIncident() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.incidentAck.mutationOptions(),
        mutationFn: (input: { params: { incidentId: string } }) =>
            sendOrQueueMutation(
                'incident.ack',
                { incidentId: input.params.incidentId },
                () => inboxEndpoints.incidentAck.call(input)
            ),
        label: 'Acknowledge incident',
        success: 'Incident acknowledged',
        onSuccess: enhanced.incidentAck.withInvalidationOnSuccess(),
    })
}

/** Add a note: `mutate({ params: { incidentId }, body: { body } })`. */
export function useAddIncidentNote() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.incidentNote.mutationOptions(),
        label: 'Add note',
        success: 'Note added',
        onSuccess: enhanced.incidentNote.withInvalidationOnSuccess(),
    })
}

/** Close an incident: `mutate({ params: { incidentId }, body: { reason? } })`. */
export function useCloseIncident() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.incidentClose.mutationOptions(),
        label: 'Close incident',
        success: 'Incident closed',
        onSuccess: enhanced.incidentClose.withInvalidationOnSuccess(),
    })
}

/**
 * Check recovery now: the server counts the running replicas and probes the recorded URL.
 * It sends traffic, so it is an action and never runs on page load. The answer is the verdict
 * itself (`mutation.data`); the page shows it and refetches the incident.
 */
export function useVerifyIncident() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        queryClient
    )
    return useMutationToast({
        ...inboxEndpoints.incidentVerify.mutationOptions(),
        label: 'Verify recovery',
        success: (verdict) =>
            verdict.verified
                ? 'Recovery verified'
                : 'Recovery checked, not verified',
        onSuccess: enhanced.incidentVerify.withInvalidationOnSuccess(),
    })
}
