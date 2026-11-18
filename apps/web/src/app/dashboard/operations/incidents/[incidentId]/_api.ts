'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'

import { INCIDENT_REFRESH_MS } from './_utils/strip'

/** The contract takes the id as a path param, never in a query string. */
const input = (incidentId: string) => ({ params: { incidentId } })

/**
 * One incident, watched while it is open (`35 §4 #4`).
 *
 * Polling stops the moment the server says `resolved`: a closed incident is a
 * record, not a live surface. 15 s is the interval the inbox already uses for
 * the same class of "what is true now" data.
 */
export function useIncident(incidentId: string) {
    return useQuery({
        ...orpc.incident.get.queryOptions({ input: input(incidentId) }),
        refetchInterval: (query) =>
            query.state.data?.incident.state === 'open'
                ? INCIDENT_REFRESH_MS
                : false,
    })
}

function useRefresh(incidentId: string) {
    const queryClient = useQueryClient()
    return async () => {
        await queryClient.invalidateQueries({
            queryKey: orpc.incident.get.key({ input: input(incidentId) }),
        })
    }
}

function useRefreshAndQueue(incidentId: string) {
    const queryClient = useQueryClient()
    return async () => {
        await queryClient.invalidateQueries({
            queryKey: orpc.incident.get.key({ input: input(incidentId) }),
        })
        // The incident's inbox row is derived from the same campaign rows, so a
        // state change must refresh the queue as well as the strip.
        await queryClient.invalidateQueries({
            queryKey: orpc.attention.list.key(),
        })
    }
}

/** "I am on it" — idempotent, attributed to the caller by the server. */
export function useAcknowledgeIncident(incidentId: string) {
    const refresh = useRefreshAndQueue(incidentId)
    return useMutation(
        orpc.incident.ack.mutationOptions({ onSuccess: refresh })
    )
}

/** The note that survives the shift; stored as an append-only audit row. */
export function useNoteIncident(incidentId: string) {
    const refresh = useRefresh(incidentId)
    return useMutation(
        orpc.incident.note.mutationOptions({ onSuccess: refresh })
    )
}

/** Resolves the campaign rows, which is what stops the paging. */
export function useCloseIncident(incidentId: string) {
    const refresh = useRefreshAndQueue(incidentId)
    return useMutation(
        orpc.incident.close.mutationOptions({ onSuccess: refresh })
    )
}

/**
 * The server-side recovery check. Deliberately not a green badge from a run's
 * status: the API counts replicas and probes the recorded URL through egress.
 */
export function useVerifyIncident(incidentId: string) {
    const refresh = useRefresh(incidentId)
    return useMutation(
        orpc.incident.verify.mutationOptions({ onSuccess: refresh })
    )
}
