'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    FeatureFlag,
    FeatureFlagCreate,
    FeatureFlagEvaluateInput,
    FeatureFlagListQuery,
    FeatureFlagUpdate,
} from '@deployer/bff-contracts/modules/flags'

import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { flagsClient, flagsOrpc } from './client'

const SCOPE = [flagsOrpc.key()] as const

/** The configured flags, optionally narrowed by one scope dimension. */
export function useFeatureFlags(filter: FeatureFlagListQuery = {}) {
    return useQuery({
        ...flagsOrpc.list.queryOptions({ input: { query: filter } }),
        placeholderData: keepPreviousData,
    })
}

/** The append-only history of one flag, including after it was deleted. */
export function useFeatureFlagEvents(flagId: string | null) {
    return useQuery({
        ...flagsOrpc.events.queryOptions({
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
    return useMutationToast<
        FeatureFlag,
        Error,
        FeatureFlagCreate | FeatureFlagUpdate
    >({
        label: editing ? 'Save feature flag' : 'Create feature flag',
        success: (saved) => `${saved.key} saved`,
        mutationFn: (values) => {
            if (editing === null) {
                return flagsClient.create(values as FeatureFlagCreate)
            }
            return flagsClient.update({
                params: { id: editing.id },
                body: values as FeatureFlagUpdate,
            })
        },
        invalidate: SCOPE,
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: flagsOrpc.key() })
            onSaved?.()
        },
    })
}

export function useDeleteFeatureFlag(onDeleted?: (flag: FeatureFlag) => void) {
    return useMutationToast<
        { deleted: true },
        Error,
        { readonly flag: FeatureFlag }
    >({
        label: 'Delete feature flag',
        success: (_result, variables) => `${variables.flag.key} deleted`,
        mutationFn: (input) =>
            flagsClient.delete({
                params: { id: input.flag.id },
                query: { rowVersion: input.flag.rowVersion },
            }),
        invalidate: SCOPE,
        onSuccess: (_result, variables) => {
            onDeleted?.(variables.flag)
        },
    })
}

/** Enable/disable one row, carrying the version the list showed. */
export function useToggleFeatureFlag() {
    return useMutationToast<
        FeatureFlag,
        Error,
        { readonly flag: FeatureFlag; readonly enabled: boolean }
    >({
        label: 'Change feature flag',
        success: (saved) =>
            saved.enabled ? `${saved.key} enabled` : `${saved.key} disabled`,
        mutationFn: (input) =>
            flagsClient.update({
                params: { id: input.flag.id },
                body: {
                    enabled: input.enabled,
                    rowVersion: input.flag.rowVersion,
                },
            }),
        invalidate: SCOPE,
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
    return useMutation({
        mutationFn: (input: FeatureFlagEvaluateInput) =>
            flagsClient.evaluate(input),
    })
}
