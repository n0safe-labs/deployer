'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    LogDrain,
    LogDrainCreateBody,
    LogDrainDeliveryStatus,
    LogDrainUpdateBody,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { logDrainsEndpoints } from './endpoints'
import { logDrainsInvalidations } from './invalidations'

/**
 * Data hooks for Settings → Log drains.
 *
 * The runtime owns the rows, the queue and the delivery ledger. These hooks only read
 * the screen shape and invalidate the drain reads after a write/test.
 */
export function useLogDrains() {
    return useQuery({
        ...logDrainsEndpoints.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** Status summary: enabled drains, queue depth/dropped and each drain's last delivery. */
export function useLogDrainStatus() {
    return useQuery({
        ...logDrainsEndpoints.status.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useLogDrainDeliveries(input: {
    drainId?: string
    status?: LogDrainDeliveryStatus
    limit?: number
    cursor?: string
    enabled?: boolean
}) {
    return useQuery({
        ...logDrainsEndpoints.deliveries.queryOptions({
            input: {
                query: {
                    ...(input.drainId === undefined
                        ? {}
                        : { drainId: input.drainId }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    ...(input.cursor === undefined
                        ? {}
                        : { cursor: input.cursor }),
                    limit: input.limit ?? 50,
                },
            },
        }),
        enabled: input.enabled ?? true,
        placeholderData: keepPreviousData,
    })
}

export function useSaveLogDrain(
    editing: LogDrain | null,
    onSaved?: () => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        logDrainsEndpoints,
        logDrainsInvalidations,
        qc
    )
    return useMutationToast<
        LogDrain,
        Error,
        LogDrainCreateBody | LogDrainUpdateBody
    >({
        label: editing ? 'Save log drain' : 'Add log drain',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (values) => {
            if (editing === null)
                return logDrainsEndpoints.create.call(
                    values as LogDrainCreateBody
                )
            return logDrainsEndpoints.update.call({
                params: { id: editing.id },
                body: values,
            })
        },
        onSuccess: (editing
            ? enhanced.update
            : enhanced.create
        ).withInvalidationOnSuccess(() => {
            onSaved?.()
        }),
    })
}

export function useDeleteLogDrain(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        logDrainsEndpoints,
        logDrainsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete log drain',
        success: 'Log drain deleted',
        mutationFn: (id: string) =>
            logDrainsEndpoints.delete.call({ params: { id } }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}

export function useTestLogDrain() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        logDrainsEndpoints,
        logDrainsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.test.mutationOptions(),
        label: 'Send test line',
        success: (result) =>
            result.delivered
                ? 'The destination accepted the test line'
                : 'The destination refused the test line',
    })
}

/**
 * Manual flush: schedules every pending line now. The honest success toast
 * points at the delivery ledger rather than claiming receipt.
 */
export function useFlushLogDrains() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        logDrainsEndpoints,
        logDrainsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Flush log drains',
        success: 'Flush requested — check the delivery ledger',
        mutationFn: () => logDrainsEndpoints.flush.call({}),
        onSuccess: enhanced.flush.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useToggleLogDrain() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        logDrainsEndpoints,
        logDrainsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Change log drain',
        success: (saved) =>
            saved.enabled ? `${saved.name} enabled` : `${saved.name} disabled`,
        mutationFn: (input: { id: string; enabled: boolean }) =>
            logDrainsEndpoints.update.call({
                params: { id: input.id },
                body: { enabled: input.enabled },
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

/**
 * Project/service/environment choices for the filter fields, from the same tree and
 * project reads every other settings screen uses. A failed read leaves the option list
 * empty (the saved ids still render), never a guessed label.
 */
export function useLogDrainChoices() {
    const projects = useQuery({
        ...logDrainsEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
    const tree = useQuery({
        ...logDrainsEndpoints.groupsTree.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
    const projectOptions = (projects.data?.items ?? []).map((project) => ({
        value: project.id,
        label: project.name,
    }))
    const services = (tree.data?.services ?? []).map((service) => ({
        value: service.id,
        label: service.name,
        projectId: service.projectId,
    }))
    const environments = [
        ...new Set(
            (tree.data?.environments ?? []).map(
                (environment) => environment.name
            )
        ),
    ].sort((left, right) => left.localeCompare(right))
    return { projectOptions, services, environments }
}
