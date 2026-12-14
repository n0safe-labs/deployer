'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    EnvironmentMatrixClearOverrideInput,
    EnvironmentMatrixSetDefaultInput,
    EnvironmentMatrixSetOverrideInput,
    EnvironmentMatrixView,
} from '@deployer/bff-contracts/modules/environments-matrix'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { environmentsMatrixEndpoints } from './endpoints'
import { environmentsMatrixInvalidations } from './invalidations'

/**
 * Data hooks for the environment override matrix panel.
 *
 * Nothing polls: the read is one-shot and a write refreshes it through
 * invalidation. A successful write answers with the refreshed view, and
 * the panel re-renders from that — there is no optimistic cell patching,
 * so what is shown after a save is what the next read computes. Typed
 * refusals (environment mismatch, key not inherited, replica range)
 * surface through the mutation toast and the form's error line unchanged.
 */

/** The whole matrix for one project. Disabled until a project is chosen. */
export function useEnvironmentMatrix(projectId: string | null) {
    return useQuery({
        ...environmentsMatrixEndpoints.get.queryOptions({
            input: { params: { projectId: projectId ?? '' } },
        }),
        enabled: projectId !== null && projectId !== '',
        placeholderData: keepPreviousData,
    })
}

interface MatrixWriteVariables<TBody> {
    projectId: string
    body: TBody
}

/** Write the project default (the owner scope) for one key. */
export function useSetEnvironmentMatrixDefault() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        environmentsMatrixEndpoints,
        environmentsMatrixInvalidations,
        qc
    )
    return useMutationToast<
        EnvironmentMatrixView,
        Error,
        MatrixWriteVariables<EnvironmentMatrixSetDefaultInput>
    >({
        label: 'Save default',
        success: 'Default saved',
        mutationFn: (input) =>
            environmentsMatrixEndpoints.setDefault.call({
                params: { projectId: input.projectId },
                body: input.body,
            }),
        onSuccess: enhanced.setDefault.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

/** Store (or replace) one environment's override for one key. */
export function useSetEnvironmentMatrixOverride() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        environmentsMatrixEndpoints,
        environmentsMatrixInvalidations,
        qc
    )
    return useMutationToast<
        EnvironmentMatrixView,
        Error,
        MatrixWriteVariables<EnvironmentMatrixSetOverrideInput>
    >({
        label: 'Save override',
        success: 'Override saved',
        mutationFn: (input) =>
            environmentsMatrixEndpoints.setOverride.call({
                params: { projectId: input.projectId },
                body: input.body,
            }),
        onSuccess: enhanced.setOverride.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

/** Remove one environment's override; the cell returns to inherit. */
export function useClearEnvironmentMatrixOverride() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        environmentsMatrixEndpoints,
        environmentsMatrixInvalidations,
        qc
    )
    return useMutationToast<
        EnvironmentMatrixView,
        Error,
        MatrixWriteVariables<EnvironmentMatrixClearOverrideInput>
    >({
        label: 'Clear override',
        success: 'Override cleared — environment inherits again',
        mutationFn: (input) =>
            environmentsMatrixEndpoints.clearOverride.call({
                params: { projectId: input.projectId },
                body: input.body,
            }),
        onSuccess: enhanced.clearOverride.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}
