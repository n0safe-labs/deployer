'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    FeatureFlag,
    FeatureFlagCreate,
    FeatureFlagDelegation,
    FeatureFlagDelegationCreate,
    FeatureFlagListQuery,
    FeatureFlagSchedule,
    FeatureFlagScheduleApprove,
    FeatureFlagScheduleCancel,
    FeatureFlagScheduleCreate,
    FeatureFlagScheduleReject,
    FeatureFlagUpdate,
} from '@deployer/bff-contracts/modules/flags'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { flagsEndpoints } from './endpoints'
import { flagsInvalidations } from './invalidations'

/** The configured flags, optionally narrowed by one scope dimension. */
export function useFeatureFlags(filter: FeatureFlagListQuery = {}) {
    return useQuery({
        ...flagsEndpoints.list.queryOptions({ input: { query: filter } }),
        placeholderData: keepPreviousData,
    })
}

/** The append-only history of one flag, including after it was deleted. */
export function useFeatureFlagEvents(flagId: string | null) {
    return useQuery({
        ...flagsEndpoints.events.queryOptions({
            input: { params: { id: flagId ?? '' } },
        }),
        enabled: flagId !== null,
        placeholderData: keepPreviousData,
    })
}

export function useSaveFeatureFlag(
    editing: FeatureFlag | null,
    onSaved?: () => void
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        FeatureFlag,
        Error,
        FeatureFlagCreate | FeatureFlagUpdate
    >({
        label: editing ? 'Save feature flag' : 'Create feature flag',
        success: (saved) => `${saved.key} saved`,
        mutationFn: (values) => {
            if (editing === null) {
                return flagsEndpoints.create.call(values as FeatureFlagCreate)
            }
            return flagsEndpoints.update.call({
                params: { id: editing.id },
                body: values as FeatureFlagUpdate,
            })
        },
        onSuccess: editing
            ? enhanced.update.withInvalidationOnSuccess(() => {
                  onSaved?.()
              })
            : enhanced.create.withInvalidationOnSuccess(() => {
                  onSaved?.()
              }),
    })
}

export function useDeleteFeatureFlag(onDeleted?: (flag: FeatureFlag) => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        { deleted: true },
        Error,
        { readonly flag: FeatureFlag }
    >({
        label: 'Delete feature flag',
        success: (_result, variables) => `${variables.flag.key} deleted`,
        mutationFn: (input) =>
            flagsEndpoints.delete.call({
                params: { id: input.flag.id },
                query: { rowVersion: input.flag.rowVersion },
            }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(
            (_result, variables) => {
                onDeleted?.((variables as { readonly flag: FeatureFlag }).flag)
            }
        ),
    })
}

/** Enable/disable one row, carrying the version the list showed. */
export function useToggleFeatureFlag() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        FeatureFlag,
        Error,
        { readonly flag: FeatureFlag; readonly enabled: boolean }
    >({
        label: 'Change feature flag',
        success: (saved) =>
            saved.enabled ? `${saved.key} enabled` : `${saved.key} disabled`,
        mutationFn: (input) =>
            flagsEndpoints.update.call({
                params: { id: input.flag.id },
                body: {
                    enabled: input.enabled,
                    rowVersion: input.flag.rowVersion,
                },
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

/**
 * Evaluate a key in a context with an explicit fallback.
 *
 * Deliberately a plain mutation, not a toast mutation: the preview panel renders
 * the result and its refusal next to the inputs, and an unknown key is an answer
 * (the fallback), not an error to announce.
 */
export function useEvaluateFeatureFlag() {
    return useMutation(flagsEndpoints.evaluate.mutationOptions({}))
}

/** Scheduled changes for one flag, newest scheduling order from the server. */
export function useFeatureFlagSchedules(flagId: string | null) {
    return useQuery({
        ...flagsEndpoints.schedules.queryOptions({
            input: { params: { id: flagId ?? '' } },
        }),
        enabled: flagId !== null,
        placeholderData: keepPreviousData,
    })
}

export function useScheduleFeatureFlag() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        FeatureFlagSchedule,
        Error,
        { readonly flagId: string; readonly body: FeatureFlagScheduleCreate }
    >({
        label: 'Schedule feature flag change',
        success: (scheduled) => `Scheduled change ${scheduled.id}`,
        mutationFn: (input) =>
            flagsEndpoints.schedule.call({
                params: { id: input.flagId },
                body: input.body,
            }),
        onSuccess: enhanced.schedule.withInvalidationOnSuccess(),
    })
}

export function useApproveScheduledFlag() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        FeatureFlagSchedule,
        Error,
        {
            readonly scheduleId: string
            readonly body?: FeatureFlagScheduleApprove
        }
    >({
        label: 'Approve scheduled change',
        success: (scheduled) => `Approved ${scheduled.id}`,
        mutationFn: (input) =>
            flagsEndpoints.approve.call({
                params: { scheduleId: input.scheduleId },
                body: input.body ?? {},
            }),
        onSuccess: enhanced.approve.withInvalidationOnSuccess(),
    })
}

export function useRejectScheduledFlag() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        FeatureFlagSchedule,
        Error,
        {
            readonly scheduleId: string
            readonly body: FeatureFlagScheduleReject
        }
    >({
        label: 'Reject scheduled change',
        success: (scheduled) => `Rejected ${scheduled.id}`,
        mutationFn: (input) =>
            flagsEndpoints.reject.call({
                params: { scheduleId: input.scheduleId },
                body: input.body,
            }),
        onSuccess: enhanced.reject.withInvalidationOnSuccess(),
    })
}

export function useCancelScheduledFlag() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        FeatureFlagSchedule,
        Error,
        {
            readonly scheduleId: string
            readonly body?: FeatureFlagScheduleCancel
        }
    >({
        label: 'Cancel scheduled change',
        success: (scheduled) => `Cancelled ${scheduled.id}`,
        mutationFn: (input) =>
            flagsEndpoints.cancel.call({
                params: { scheduleId: input.scheduleId },
                body: input.body ?? {},
            }),
        onSuccess: enhanced.cancel.withInvalidationOnSuccess(),
    })
}

/** Due scheduled changes the current actor can act on (admin or delegate). */
export function useDueFeatureFlagSchedules(flagId?: string) {
    return useQuery({
        ...flagsEndpoints.listDue.queryOptions({
            input: {
                params: { id: '' },
                query: flagId === undefined ? {} : { flagId },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

/** Delegations visible to the current actor. */
export function useFeatureFlagDelegations() {
    return useQuery({
        ...flagsEndpoints.listDelegations.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateFlagDelegation() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<
        FeatureFlagDelegation,
        Error,
        FeatureFlagDelegationCreate
    >({
        label: 'Create approval delegation',
        success: (delegation) =>
            `Delegated approvals to ${delegation.delegateId}`,
        mutationFn: (body) => flagsEndpoints.createDelegation.call(body),
        onSuccess: enhanced.createDelegation.withInvalidationOnSuccess(),
    })
}

export function useRevokeFlagDelegation() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        flagsEndpoints,
        flagsInvalidations,
        queryClient
    )
    return useMutationToast<FeatureFlagDelegation, Error, string>({
        label: 'Revoke approval delegation',
        success: (delegation) => `Revoked ${delegation.id}`,
        mutationFn: (id) =>
            flagsEndpoints.revokeDelegation.call({ params: { id } }),
        onSuccess: enhanced.revokeDelegation.withInvalidationOnSuccess(),
    })
}
