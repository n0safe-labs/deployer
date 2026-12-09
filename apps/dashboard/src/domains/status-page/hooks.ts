'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import type { StatusPageDraft } from '@deployer/bff-contracts'

import { useTree } from '@/domains/tree/store'
import type { TreeState } from '@/domains/tree/types'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { activeByServiceId } from './model'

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
        ...orpc.statusPage.checks.queryOptions({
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
    return useMutationToast({
        label: 'Run status checks',
        success: (result) =>
            result.accepted
                ? 'Status checks started'
                : result.running
                  ? 'Status checks are already running'
                  : 'Status checks did not start',
        mutationFn: (serviceIds: readonly string[]) =>
            orpcClient.statusPage.refreshChecks(
                serviceIds.length === 0 ? {} : { serviceIds: [...serviceIds] }
            ),
        invalidate: [orpc.statusPage.key()],
    })
}

export function useSetStatusCheck() {
    return useMutationToast({
        label: 'Save synthetic check',
        success: (row) =>
            row.enabled
                ? `Synthetic check enabled for ${row.serviceName}`
                : `Synthetic check disabled for ${row.serviceName}`,
        mutationFn: (input: { serviceId: string; enabled: boolean }) =>
            orpcClient.statusPage.setCheck({
                params: { serviceId: input.serviceId },
                body: { enabled: input.enabled },
            }),
        invalidate: [orpc.statusPage.key()],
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
        ...orpc.statusPage.preview.queryOptions({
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
    return useMutation({
        mutationFn: (input: {
            rootId: string
            slug: string
            enabled: boolean
        }) => orpcClient.statusPage.validate(input),
    })
}

/**
 * Clear the public cache and write the named publish audit after the tree save.
 *
 * The save is the source of truth; this call is the visibility step. A failure is
 * not a failed publish, so the panel does not turn it into one: the 5 s cache
 * expires on its own, and the tree is already stored.
 */
export function useStatusPageSaved() {
    return useMutation({
        mutationFn: (input: {
            rootId: string
            slug: string
            previousSlug?: string
            enabled: boolean
        }) => orpcClient.statusPage.invalidate(input),
    })
}
