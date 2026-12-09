'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    LogDrain,
    LogDrainCreateBody,
    LogDrainDeliveryStatus,
    LogDrainUpdateBody,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

const SCOPE = [orpc.logDrains.key()] as const

/**
 * Data hooks for Settings → Log drains.
 *
 * The runtime owns the rows, the queue and the delivery ledger. These hooks only read
 * the screen shape and invalidate the one scope after a write/test.
 */
export function useLogDrains() {
    return useQuery({
        ...orpc.logDrains.list.queryOptions({ input: {} }),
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
        ...orpc.logDrains.deliveries.queryOptions({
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
    const queryClient = useQueryClient()
    return useMutationToast<
        LogDrain,
        Error,
        LogDrainCreateBody | LogDrainUpdateBody
    >({
        label: editing ? 'Save log drain' : 'Add log drain',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (values) => {
            if (editing === null)
                return orpcClient.logDrains.create(values as LogDrainCreateBody)
            return orpcClient.logDrains.update({
                params: { id: editing.id },
                body: values,
            })
        },
        invalidate: SCOPE,
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.logDrains.key(),
            })
            onSaved?.()
        },
    })
}

export function useDeleteLogDrain(onDeleted?: () => void) {
    return useMutationToast({
        label: 'Delete log drain',
        success: 'Log drain deleted',
        mutationFn: (id: string) =>
            orpcClient.logDrains.delete({ params: { id } }),
        invalidate: SCOPE,
        onSuccess: () => {
            onDeleted?.()
        },
    })
}

export function useTestLogDrain() {
    return useMutationToast({
        ...orpc.logDrains.test.mutationOptions(),
        label: 'Send test line',
        success: (result) =>
            result.delivered
                ? 'The destination accepted the test line'
                : 'The destination refused the test line',
        invalidate: SCOPE,
    })
}

export function useToggleLogDrain() {
    return useMutationToast({
        label: 'Change log drain',
        success: (saved) =>
            saved.enabled ? `${saved.name} enabled` : `${saved.name} disabled`,
        mutationFn: (input: { id: string; enabled: boolean }) =>
            orpcClient.logDrains.update({
                params: { id: input.id },
                body: { enabled: input.enabled },
            }),
        invalidate: SCOPE,
    })
}

/**
 * Project/service/environment choices for the filter fields, from the same tree and
 * project reads every other settings screen uses. A failed read leaves the option list
 * empty (the saved ids still render), never a guessed label.
 */
export function useLogDrainChoices() {
    const projects = useQuery({
        ...orpc.projects.list.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
    const tree = useQuery({
        ...orpc.groups.tree.queryOptions({ input: {} }),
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
