'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    FeatureFlag,
    FeatureFlagCreate,
    FeatureFlagListQuery,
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
