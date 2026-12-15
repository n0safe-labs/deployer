'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    GitProvider,
    PreviewApprovalStatus,
    PullRequestPreviewStatus,
    TriggerPullRequestPreviewInput,
    UpsertPreviewDependencyBindingInput,
    UpsertPreviewSecretBindingInput,
} from '@deployer/bff-contracts/modules/previews'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { previewCopy } from '../copy'
import { previewsEndpoints } from '../endpoints'
import { previewsInvalidations } from '../invalidations'
import { actionRefusalLabel } from './model'

/**
 * Data hooks for the `/previews` screens.
 *
 * The list is a durable read: refreshed on open, after a write, or by the
 * page's Retry. There is no polling — a preview moves when a webhook says so,
 * not on a timer.
 */

export interface PrPreviewFilters {
    projectId?: string | undefined
    serviceId?: string | undefined
    provider?: GitProvider | undefined
    status?: PullRequestPreviewStatus | undefined
    connectionId?: string | undefined
    limit?: number | undefined
    offset?: number | undefined
}

export function usePrPreviews(filters: PrPreviewFilters = {}) {
    const query = {
        limit: filters.limit ?? 50,
        offset: filters.offset ?? 0,
        ...(filters.projectId === undefined
            ? {}
            : { projectId: filters.projectId }),
        ...(filters.serviceId === undefined
            ? {}
            : { serviceId: filters.serviceId }),
        ...(filters.provider === undefined
            ? {}
            : { provider: filters.provider }),
        ...(filters.status === undefined ? {} : { status: filters.status }),
        ...(filters.connectionId === undefined
            ? {}
            : { connectionId: filters.connectionId }),
    }
    return useQuery({
        ...previewsEndpoints.list.queryOptions({ input: { query } }),
        placeholderData: keepPreviousData,
    })
}

export function usePrPreview(id: string) {
    return useQuery({
        ...previewsEndpoints.get.queryOptions({ input: { params: { id } } }),
        enabled: id !== '',
    })
}

export interface PreviewApprovalFilters {
    projectId?: string | undefined
    serviceId?: string | undefined
    previewId?: string | undefined
    status?: PreviewApprovalStatus | undefined
    limit?: number | undefined
    offset?: number | undefined
}

export function usePreviewApprovals(filters: PreviewApprovalFilters = {}) {
    const query = {
        status: filters.status ?? 'pending',
        limit: filters.limit ?? 50,
        offset: filters.offset ?? 0,
        ...(filters.projectId === undefined
            ? {}
            : { projectId: filters.projectId }),
        ...(filters.serviceId === undefined
            ? {}
            : { serviceId: filters.serviceId }),
        ...(filters.previewId === undefined
            ? {}
            : { previewId: filters.previewId }),
    }
    return useQuery({
        ...previewsEndpoints.approvals.queryOptions({ input: { query } }),
        placeholderData: keepPreviousData,
    })
}

export function usePreviewAccess(id: string) {
    return useQuery({
        ...previewsEndpoints.access.queryOptions({
            input: { params: { id } },
        }),
        enabled: id !== '',
    })
}

export function usePreviewActions(
    id: string,
    query: { limit?: number; offset?: number } = {}
) {
    return useQuery({
        ...previewsEndpoints.actions.queryOptions({
            input: {
                params: { id },
                query: {
                    limit: query.limit ?? 50,
                    offset: query.offset ?? 0,
                },
            },
        }),
        enabled: id !== '',
        placeholderData: keepPreviousData,
    })
}

export function usePreviewSecretBindings(serviceId: string) {
    return useQuery({
        ...previewsEndpoints.secretBindings.queryOptions({
            input: { query: { serviceId } },
        }),
        enabled: serviceId !== '',
        placeholderData: keepPreviousData,
    })
}

export function usePreviewDependencyBindings(serviceId: string) {
    return useQuery({
        ...previewsEndpoints.dependencyBindings.queryOptions({
            input: { query: { serviceId } },
        }),
        enabled: serviceId !== '',
        placeholderData: keepPreviousData,
    })
}

/**
 * Tear one preview down. The body re-asserts `confirm: true` because the
 * server refuses a teardown that did not ask; the optional reason lands in the
 * provider's audit trail.
 */
export function useRemovePrPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete preview',
        // A preview closed or expired between rendering and confirming
        // answers `alreadyGone`; say so instead of claiming this click
        // removed it.
        success: (removed) =>
            removed.alreadyGone ? 'Preview already removed' : 'Preview removed',
        mutationFn: (input: { id: string; reason?: string }) =>
            previewsEndpoints.remove.call({
                params: { id: input.id },
                body: {
                    confirm: true,
                    ...(input.reason === undefined || input.reason.trim() === ''
                        ? {}
                        : { reason: input.reason.trim() }),
                },
            }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess(() => undefined),
    })
}

export function useExtendPrPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.actions.extendLabel,
        success: (extended) =>
            previewCopy.actions.extendSuccess(extended.extendedHours),
        mutationFn: (input: { id: string; hours: number }) =>
            previewsEndpoints.extend.call({
                params: { id: input.id },
                body: { hours: input.hours },
            }),
        onSuccess: enhanced.extend.withInvalidationOnSuccess(() => undefined),
    })
}

export function useRetryPrPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.actions.retryLabel,
        success: previewCopy.actions.retrySuccess,
        successWhen: (outcome) => outcome.status !== 'skipped',
        failure: (outcome) =>
            actionRefusalLabel(outcome.reason) ??
            previewCopy.actions.policyRefused,
        mutationFn: (id: string) =>
            previewsEndpoints.retry.call({
                params: { id },
            }),
        onSuccess: enhanced.retry.withInvalidationOnSuccess(() => undefined),
    })
}

export function useRedeployPrPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.actions.redeployLabel,
        success: previewCopy.actions.redeploySuccess,
        successWhen: (outcome) => outcome.status !== 'skipped',
        failure: (outcome) =>
            actionRefusalLabel(outcome.reason) ??
            previewCopy.actions.policyRefused,
        mutationFn: (id: string) =>
            previewsEndpoints.redeploy.call({
                params: { id },
            }),
        onSuccess: enhanced.redeploy.withInvalidationOnSuccess(() => undefined),
    })
}

export function useTriggerPrPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.actions.triggerLabel,
        success: previewCopy.actions.triggerSuccess,
        successWhen: (outcome) => outcome.status !== 'skipped',
        failure: (outcome) =>
            actionRefusalLabel(outcome.reason) ??
            previewCopy.actions.policyRefused,
        mutationFn: (input: TriggerPullRequestPreviewInput) =>
            previewsEndpoints.trigger.call(input),
        onSuccess: enhanced.trigger.withInvalidationOnSuccess(() => undefined),
    })
}

export function useApprovePreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.approvals.approve,
        success: previewCopy.approvals.decisionTitle(true),
        mutationFn: (approvalId: string) =>
            previewsEndpoints.approve.call({
                params: { approvalId },
            }),
        onSuccess: enhanced.approve.withInvalidationOnSuccess(() => undefined),
    })
}

export function useRejectPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.approvals.reject,
        success: previewCopy.approvals.decisionTitle(false),
        mutationFn: (input: { approvalId: string; reason?: string }) =>
            previewsEndpoints.reject.call({
                params: { approvalId: input.approvalId },
                body:
                    input.reason === undefined || input.reason.trim() === ''
                        ? {}
                        : { reason: input.reason.trim() },
            }),
        onSuccess: enhanced.reject.withInvalidationOnSuccess(() => undefined),
    })
}

export function useUpsertPreviewSecretBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.secrets.submit,
        success: (binding) => previewCopy.secrets.saved(binding.key),
        mutationFn: (input: UpsertPreviewSecretBindingInput) =>
            previewsEndpoints.upsertSecretBinding.call(input),
        onSuccess: enhanced.upsertSecretBinding.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useRemovePreviewSecretBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.secrets.removeConfirm,
        success: (removed) =>
            removed.alreadyGone
                ? previewCopy.secrets.alreadyGone
                : previewCopy.secrets.removed,
        mutationFn: (id: string) =>
            previewsEndpoints.removeSecretBinding.call({
                params: { id },
                body: { confirm: true },
            }),
        onSuccess: enhanced.removeSecretBinding.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useUpsertPreviewDependencyBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.dependencies.submit,
        success: (binding) =>
            previewCopy.dependencies.saved(binding.dependencyKey),
        mutationFn: (input: UpsertPreviewDependencyBindingInput) =>
            previewsEndpoints.upsertDependencyBinding.call(input),
        onSuccess: enhanced.upsertDependencyBinding.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useRemovePreviewDependencyBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        previewsEndpoints,
        previewsInvalidations,
        qc
    )
    return useMutationToast({
        label: previewCopy.dependencies.removeConfirm,
        success: (removed) =>
            removed.alreadyGone
                ? previewCopy.dependencies.alreadyGone
                : previewCopy.dependencies.removed,
        mutationFn: (id: string) =>
            previewsEndpoints.removeDependencyBinding.call({
                params: { id },
                body: { confirm: true },
            }),
        onSuccess: enhanced.removeDependencyBinding.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}
