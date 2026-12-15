'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { previewsEndpoints } from '../endpoints'
import { previewsInvalidations } from '../invalidations'

/**
 * Data hooks for Settings → Integrations → Git.
 *
 * Reads keep the rows on screen while they refetch (`keepPreviousData`), so a
 * retry never falls back to a skeleton. Every write refetches the reads it can
 * change; the preview list is included because a preview names its connection.
 * There is no polling: a connection's status is what the last probe proved.
 */

export function useGitConnections() {
    return useQuery({
        ...previewsEndpoints.connectionsList.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useGitConnection(id: string) {
    return useQuery({
        ...previewsEndpoints.connectionsGet.queryOptions({
            input: { params: { id } },
        }),
        enabled: id !== '',
    })
}

/**
 * Every repository the connection can read, asked only when the sheet is open.
 *
 * It is a provider round trip, so the list never runs it by itself.
 */
export function useConnectionRepositories(
    id: string | null,
    enabled: boolean,
    options: { page?: number; limit?: number } = {}
) {
    return useQuery({
        ...previewsEndpoints.connectionsRepositories.queryOptions({
            input: {
                params: { id: id ?? '' },
                query: {
                    limit: options.limit ?? 50,
                    ...(options.page === undefined
                        ? {}
                        : { page: options.page }),
                },
            },
        }),
        enabled: enabled && id !== null && id !== '',
        staleTime: 60_000,
        retry: false,
    })
}

/** The branches of one repository, for the branch picker inside the sheet. */
export function useConnectionBranches(
    id: string | null,
    owner: string,
    repository: string,
    enabled: boolean
) {
    return useQuery({
        ...previewsEndpoints.connectionsBranches.queryOptions({
            input: {
                params: {
                    id: id ?? '',
                    owner,
                    repository,
                },
            },
        }),
        enabled:
            enabled &&
            id !== null &&
            id !== '' &&
            owner !== '' &&
            repository !== '',
        staleTime: 60_000,
        retry: false,
    })
}

export function useCreateGitConnection() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.connectionsCreate.mutationOptions(),
        label: 'Add git connection',
        success: (saved) =>
            `Connection ${saved.connection.name} saved — ${saved.probe.status}`,
    })
}

export function useUpdateGitConnection() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.connectionsUpdate.mutationOptions(),
        label: 'Save git connection',
        success: (saved) => `Connection ${saved.connection.name} saved`,
    })
}

/**
 * A probe is an answer, not an exception: an unauthorized credential resolves
 * with `status: 'unauthorized'`. The toast says so instead of claiming success.
 */
export function useProbeGitConnection() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.connectionsProbe.mutationOptions(),
        label: 'Probe connection',
        success: 'Connection verified',
        successWhen: (probe) => probe.status === 'connected',
        failure: (probe) =>
            probe.detail ??
            (probe.status === 'unauthorized'
                ? 'The provider refused the credential.'
                : 'The provider did not answer as configured.'),
    })
}

export function useRemoveGitConnection() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.connectionsRemove.mutationOptions(),
        label: 'Remove git connection',
        success: 'Connection removed',
    })
}

/** A refused registration is a result with a reason, not a failed request. */
export function useRegisterGitWebhook() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.connectionsRegisterWebhook.mutationOptions(),
        label: 'Register webhook',
        success: 'Webhook registered',
        successWhen: (registration) => registration.registered,
        failure: (registration) =>
            registration.reason ?? 'The provider refused the registration.',
    })
}
