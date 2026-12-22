'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    StatusPageDraft,
    StatusPageIncidentStatus,
} from '@deployer/bff-contracts'
import type { StatusPageAdminSubscriber } from '@deployer/bff-contracts/modules/status-page-admin/status-page-admin'

import { orpc } from '@/lib/orpc'
import { useTree } from '@/domains/tree/core/store'
import type { TreeState } from '@/domains/tree/core/types'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { statusPageAdminEndpoints, statusPageEndpoints } from './endpoints'
import {
    statusPageAdminInvalidations,
    statusPageInvalidations,
} from './invalidations'
import {
    activeByServiceId,
    buildStatusAdminSubscriberQuery,
    type StatusAdminSubscriberFilter,
    type StatusIncidentUpdateKind,
} from './model'

/**
 * The status page preview's service reads.
 *
 * The tree owns identity, groups, ports and bindings, but it does not carry a service's
 * lifecycle flag. That flag lives on the service row, and the synthetic-checks read now
 * carries it (`serviceActive`) for every requested service. One bulk read therefore
 * replaces the previous one-`services.get`-per-service fan-out: the same query the
 * checks panel uses, deduped by React Query, with no per-service focus storm. A
 * browser-only draft has no server row and is reported as a draft, never as active or
 * paused.
 *
 * Note: the public page read (`read.server.ts`, `statusPage.get`) is a
 * server-only read and stays server-side; it is not part of this client trio.
 */

export interface StatusServiceReads {
    tree: TreeState
    treeError: boolean
    /** The service's own `active` flag, keyed by service id. */
    activeById: ReadonlyMap<string, boolean>
    /** Service ids whose state was asked for and did not answer. */
    unreadIds: ReadonlySet<string>
    /** At least one service-state read is still in flight. */
    pending: boolean
    refetch: () => void
}

export function useStatusServiceReads(): StatusServiceReads {
    const { state, restored, isError, refetch } = useTree()
    const stored = state.services.filter(
        (service) => service.projectId !== null
    )
    const checks = useStatusChecks(stored.map((service) => service.id))
    const activeById = activeByServiceId(checks.data?.services)

    const unreadIds = new Set<string>()
    if (checks.isError) {
        for (const service of stored) unreadIds.add(service.id)
    } else if (checks.data !== undefined) {
        for (const service of stored) {
            if (!activeById.has(service.id)) unreadIds.add(service.id)
        }
    }

    return {
        tree: state,
        treeError: isError,
        activeById,
        unreadIds,
        pending: (!restored && !isError) || checks.isPending,
        refetch: () => {
            void refetch()
            void checks.refetch()
        },
    }
}

/**
 * The synthetic checks of the published services, in one read.
 *
 * No polling: the scheduler on fleet is the cadence, so the screen only re-reads when the
 * operator refreshes, toggles a check, or another mutation invalidates the status-page
 * scope. `serviceIds` keeps the read to published services; fleet still resolves the
 * target from the ingress it publishes, never from anything the browser sends.
 */
export function useStatusChecks(serviceIds: readonly string[]) {
    const ids = [...serviceIds].sort()
    return useQuery({
        ...statusPageEndpoints.checks.queryOptions({
            input: ids.length === 0 ? {} : { serviceIds: ids },
        }),
        // No stored service means there is no check to read. An empty input means
        // "every enabled check" to fleet, which is not the same request.
        enabled: ids.length > 0,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

export function useRefreshStatusChecks() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        statusPageEndpoints,
        statusPageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Run status checks',
        success: (result) =>
            result.accepted
                ? 'Status checks started'
                : result.running
                  ? 'Status checks are already running'
                  : 'Status checks did not start',
        mutationFn: (serviceIds: readonly string[]) =>
            statusPageEndpoints.refreshChecks.call(
                serviceIds.length === 0 ? {} : { serviceIds: [...serviceIds] }
            ),
        onSuccess: enhanced.refreshChecks.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useSetStatusCheck() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        statusPageEndpoints,
        statusPageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save synthetic check',
        success: (row) =>
            row.enabled
                ? `Synthetic check enabled for ${row.serviceName}`
                : `Synthetic check disabled for ${row.serviceName}`,
        mutationFn: (input: { serviceId: string; enabled: boolean }) =>
            statusPageEndpoints.setCheck.call({
                params: { serviceId: input.serviceId },
                body: { enabled: input.enabled },
            }),
        onSuccess: enhanced.setCheck.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

/**
 * The visitor projection, composed by the BFF from the stored tree and the unsaved
 * draft.
 *
 * This is the SAME projection `/status/<slug>` serves. The panel must not derive a
 * second preview from the tree: the checks, the incident scope and the overall word
 * are decided once, server-side, so the preview cannot promise a page the public
 * procedure would answer differently.
 */
export function useStatusPagePreview(input: {
    rootId: string | undefined
    draft: StatusPageDraft | undefined
    enabled: boolean
}) {
    return useQuery({
        ...statusPageEndpoints.preview.queryOptions({
            input: {
                ...(input.rootId === undefined ? {} : { rootId: input.rootId }),
                ...(input.draft === undefined ? {} : { draft: input.draft }),
            },
        }),
        enabled: input.enabled,
        placeholderData: keepPreviousData,
        // The preview is a read of the stored tree; it changes when the tree store
        // saves or the operator edits the draft, not on a timer.
        staleTime: 5_000,
    })
}

/** The publish-time reservation: the grammar, the length and the slug's uniqueness. */
export function useValidateStatusPageSlug() {
    // No success toast: this runs as the first half of the publish the panel is
    // already reporting, and a second "available" toast would land above it.
    // `validate` has no invalidation entry, so the leaf's own (typed)
    // mutationOptions are used directly — the enhanced entry for an
    // unconfigured op is the spread leaf unchanged.
    return useMutation(statusPageEndpoints.validate.mutationOptions())
}

/**
 * Clear the public cache and write the named publish audit after the tree save.
 *
 * The save is the source of truth; this call is the visibility step. A failure is
 * not a failed publish, so the panel does not turn it into one: the 5 s cache
 * expires on its own, and the tree is already stored.
 */
export function useStatusPageSaved() {
    // `invalidate` has no invalidation entry (see invalidations.ts), so the
    // leaf's own mutationOptions are used directly, as for `validate` above.
    return useMutation(statusPageEndpoints.invalidate.mutationOptions())
}

// ─── Subscriptions + operator incidents (Worker B surface, landed) ───────────

export interface StatusSubscribeInput {
    slug: string
    channel: 'email' | 'webhook'
    address: string
}

/** Public: subscribe an email address or webhook URL to a published page. */
export function useSubscribeStatusPage() {
    return useMutation({
        mutationFn: (input: StatusSubscribeInput) =>
            statusPageEndpoints.subscribe.call({
                params: { slug: input.slug },
                body: { channel: input.channel, address: input.address },
            }),
    })
}

/** Public: confirm a subscription from the token in the confirmation link. */
export function useConfirmStatusSubscription() {
    return useMutation({
        mutationFn: (token: string) =>
            statusPageEndpoints.confirmSubscription.call({ token }),
    })
}

/** Public: unsubscribe from the token in an update message. */
export function useUnsubscribeStatusPage() {
    return useMutation({
        mutationFn: (token: string) =>
            statusPageEndpoints.unsubscribe.call({ token }),
    })
}

/** Operator: the persisted incidents of one root, with their updates. */
export function useStatusIncidents(rootId: string | undefined) {
    return useQuery({
        ...statusPageEndpoints.incidentsList.queryOptions({
            input: { rootId: rootId ?? '' },
        }),
        select: (data) => data.items,
        enabled: rootId !== undefined,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

export function useCreateStatusIncident() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        statusPageEndpoints,
        statusPageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create incident',
        success: (incident) => `Incident “${incident.title}” created`,
        mutationFn: (input: {
            rootId: string
            title: string
            severity: 'blocking' | 'action'
            status: StatusPageIncidentStatus
        }) => statusPageEndpoints.incidentCreate.call(input),
        onSuccess: enhanced.incidentCreate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useAddStatusIncidentUpdate() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        statusPageEndpoints,
        statusPageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Add incident update',
        success: 'Update posted',
        mutationFn: (input: {
            rootId: string
            incidentId: string
            kind: StatusIncidentUpdateKind
            body: string
        }) =>
            statusPageEndpoints.incidentUpdateCreate.call({
                rootId: input.rootId,
                incidentId: input.incidentId,
                kind: input.kind,
                body: input.body,
            }),
        onSuccess: enhanced.incidentUpdateCreate.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

// ─── Subscriber administration (H10 F3) ──────────────────────────────────────

export function useStatusPageAdminSubscribers(
    rootId: string | undefined,
    filter: StatusAdminSubscriberFilter = {}
) {
    return useQuery({
        ...statusPageAdminEndpoints.subscribersList.queryOptions({
            input: {
                query: buildStatusAdminSubscriberQuery(rootId ?? '', filter),
            },
        }),
        enabled: rootId !== undefined,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

export function useStatusPageAdminSubscriber(
    rootId: string | undefined,
    subscriberId: string | null | undefined
) {
    return useQuery({
        ...statusPageAdminEndpoints.subscriberGet.queryOptions({
            input: {
                params: { subscriberId: subscriberId ?? '' },
                query: { rootId: rootId ?? '' },
            },
        }),
        enabled:
            rootId !== undefined &&
            subscriberId !== null &&
            subscriberId !== undefined &&
            subscriberId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

type SubscriberTarget = {
    readonly rootId: string
    readonly subscriberId: string
}

type SubscriberTargetKey =
    | 'subscriberVerify'
    | 'subscriberRemove'
    | 'subscriberResend'
    | 'subscriberUnsuppress'

function useSubscriberAdminMutation(key: SubscriberTargetKey) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        statusPageAdminEndpoints,
        statusPageAdminInvalidations,
        qc
    )
    const endpoint = statusPageAdminEndpoints[key]
    return useMutation({
        mutationFn: (input: SubscriberTarget) =>
            endpoint.call({
                params: { subscriberId: input.subscriberId },
                body: { rootId: input.rootId },
            }),
        onSuccess: enhanced[key].withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            void qc.invalidateQueries({ queryKey: orpc.statusPageAdmin.key() })
        },
    })
}

export function useVerifyStatusPageAdminSubscriber() {
    return useSubscriberAdminMutation('subscriberVerify')
}

export function useRemoveStatusPageAdminSubscriber() {
    return useSubscriberAdminMutation('subscriberRemove')
}

export function useResendStatusPageAdminSubscriber() {
    return useSubscriberAdminMutation('subscriberResend')
}

export function useSuppressStatusPageAdminSubscriber() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        statusPageAdminEndpoints,
        statusPageAdminInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (input: SubscriberTarget & { readonly reason?: string }) =>
            statusPageAdminEndpoints.subscriberSuppress.call({
                params: { subscriberId: input.subscriberId },
                body: {
                    rootId: input.rootId,
                    ...(input.reason === undefined
                        ? {}
                        : { reason: input.reason }),
                },
            }),
        onSuccess: enhanced.subscriberSuppress.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            void qc.invalidateQueries({ queryKey: orpc.statusPageAdmin.key() })
        },
    })
}

export function useUnsuppressStatusPageAdminSubscriber() {
    return useSubscriberAdminMutation('subscriberUnsuppress')
}

export type { StatusPageAdminSubscriber }
