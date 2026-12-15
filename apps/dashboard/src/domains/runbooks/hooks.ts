'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    Runbook,
    RunbookAction,
    RunbookActionInput,
    RunbookCreateBody,
    RunbookRun,
    RunbookUpdateBody,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { copy } from './copy'
import { runbooksEndpoints } from './endpoints'
import { runbooksInvalidations } from './invalidations'

/**
 * Reads and mutations for the runbooks screens.
 *
 * No hook polls: a run view is refreshed manually (`refetch`) or by mutation
 * invalidation, the same rule the rest of the dashboard follows.
 */

function enhanced(qc: ReturnType<typeof useQueryClient>) {
    return wrapWithInvalidations(runbooksEndpoints, runbooksInvalidations, qc)
}

export function useRunbooks(query: {
    readonly triggerKind?: Runbook['triggerKind']
    readonly limit: number
}) {
    return useQuery({
        ...runbooksEndpoints.list.queryOptions({ input: { query } }),
        placeholderData: keepPreviousData,
    })
}

export function useRunbook(id: string | undefined) {
    const enabled = id !== undefined && id !== '' && id !== 'new'
    return useQuery({
        ...runbooksEndpoints.get.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled,
    })
}

export function useRunbookActions(id: string | undefined) {
    return useQuery({
        ...runbooksEndpoints.listActions.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== undefined && id !== '',
    })
}

export function useRunbookRuns(id: string | undefined, limit = 50) {
    return useQuery({
        ...runbooksEndpoints.listRuns.queryOptions({
            input: {
                params: { id: id ?? '' },
                query: { limit },
            },
        }),
        enabled: id !== undefined && id !== '',
        placeholderData: keepPreviousData,
    })
}

export function useRunbookRun(
    id: string | undefined,
    runId: string | undefined
) {
    return useQuery({
        ...runbooksEndpoints.getRun.queryOptions({
            input: {
                params: { id: id ?? '', runId: runId ?? '' },
            },
        }),
        enabled:
            id !== undefined &&
            id !== '' &&
            runId !== undefined &&
            runId !== '',
    })
}

export function useCreateRunbook(
    options: { onDone?: (runbook: Runbook) => void } = {}
) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.createLabel,
        success: copy.editor.createSuccess,
        mutationFn: (body: RunbookCreateBody) =>
            runbooksEndpoints.create.call(body),
        onSuccess: leaves.create.withInvalidationOnSuccess((data) =>
            options.onDone?.(data as Runbook)
        ),
    })
}

export function useUpdateRunbook(
    options: { onDone?: (runbook: Runbook) => void } = {}
) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.updateLabel,
        success: copy.editor.updateSuccess,
        mutationFn: (input: { id: string; body: RunbookUpdateBody }) =>
            runbooksEndpoints.update.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: leaves.update.withInvalidationOnSuccess((data) =>
            options.onDone?.(data as Runbook)
        ),
    })
}

export function useDeleteRunbook(options: { onDone?: () => void } = {}) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.deleteLabel,
        success: copy.detail.deleteSuccess,
        mutationFn: (id: string) =>
            runbooksEndpoints.delete.call({ params: { id } }),
        onSuccess: leaves.delete.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useReplaceRunbookActions(
    options: { onDone?: (actions: readonly RunbookAction[]) => void } = {}
) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.replaceActionsLabel,
        success: copy.editor.updateSuccess,
        mutationFn: (input: {
            id: string
            actions: readonly RunbookActionInput[]
        }) =>
            runbooksEndpoints.replaceActions.call({
                params: { id: input.id },
                body: { actions: [...input.actions] },
            }),
        onSuccess: leaves.replaceActions.withInvalidationOnSuccess((data) =>
            options.onDone?.((data as { data: readonly RunbookAction[] }).data)
        ),
    })
}

export function useTriggerRunbook(
    options: { onDone?: (run: RunbookRun) => void } = {}
) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.triggerLabel,
        success: (run: RunbookRun) =>
            copy.detail.triggerSuccess(run.dryRun || run.status === 'dry_run'),
        mutationFn: (input: { id: string; dryRun?: boolean }) =>
            runbooksEndpoints.trigger.call({
                params: { id: input.id },
                body:
                    input.dryRun === undefined ? {} : { dryRun: input.dryRun },
            }),
        onSuccess: leaves.trigger.withInvalidationOnSuccess((data) =>
            options.onDone?.(data as RunbookRun)
        ),
    })
}

export function useApproveRunbookRun(
    options: { onDone?: (run: RunbookRun) => void } = {}
) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.approveLabel,
        success: copy.run.approveSuccess,
        mutationFn: (input: { id: string; runId: string; comment?: string }) =>
            runbooksEndpoints.approve.call({
                params: { id: input.id, runId: input.runId },
                body:
                    input.comment === undefined || input.comment === ''
                        ? {}
                        : { comment: input.comment },
            }),
        onSuccess: leaves.approve.withInvalidationOnSuccess((data) =>
            options.onDone?.(data as RunbookRun)
        ),
    })
}

export function useRejectRunbookRun(
    options: { onDone?: (run: RunbookRun) => void } = {}
) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.rejectLabel,
        success: copy.run.rejectSuccess,
        mutationFn: (input: { id: string; runId: string; comment?: string }) =>
            runbooksEndpoints.reject.call({
                params: { id: input.id, runId: input.runId },
                body:
                    input.comment === undefined || input.comment === ''
                        ? {}
                        : { comment: input.comment },
            }),
        onSuccess: leaves.reject.withInvalidationOnSuccess((data) =>
            options.onDone?.(data as RunbookRun)
        ),
    })
}

export function useCancelRunbookRun(
    options: { onDone?: (run: RunbookRun) => void } = {}
) {
    const qc = useQueryClient()
    const leaves = enhanced(qc)
    return useMutationToast({
        label: copy.toasts.cancelLabel,
        success: copy.run.cancelSuccess,
        mutationFn: (input: { id: string; runId: string }) =>
            runbooksEndpoints.cancel.call({
                params: { id: input.id, runId: input.runId },
                body: {},
            }),
        onSuccess: leaves.cancel.withInvalidationOnSuccess((data) =>
            options.onDone?.(data as RunbookRun)
        ),
    })
}
