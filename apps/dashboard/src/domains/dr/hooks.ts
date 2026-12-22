'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    FailoverDrill,
    FailoverDrillListQuery,
    FailoverExecution,
    FailoverExecutionListQuery,
} from '@deployer/bff-contracts/modules/failover-execution/schemas'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { copy } from './copy'
import { drEndpoints } from './endpoints'
import {
    failoverDrillStatusLabel,
    failoverExecutionStatusLabel,
} from './failover-execution-model'
import { drInvalidations } from './invalidations'
import {
    drillOutcomeIsClean,
    executionOutcomeIsClean,
} from './models/form-model'

/**
 * Data hooks for the failover execution and game-day drill screen.
 *
 * Reads are explicit and refetchable; nothing polls. Every write refreshes the
 * whole failoverExecution scope through the domain invalidation record, and
 * success toasts report the persisted outcome rather than claiming a clean
 * success for partial, failed, blocked or rolled-back results.
 */

function useInvalidatedDr() {
    const queryClient = useQueryClient()
    return wrapWithInvalidations(drEndpoints, drInvalidations, queryClient)
}

export function useFailoverExecutions(
    query: FailoverExecutionListQuery,
    enabled = true
) {
    return useQuery({
        ...drEndpoints.list.queryOptions({ input: { query } }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useFailoverExecution(executionId: string | null) {
    return useQuery({
        ...drEndpoints.get.queryOptions({
            input: { query: { executionId: executionId ?? '' } },
        }),
        enabled: executionId !== null && executionId !== '',
    })
}

export function useFailoverDrills(
    query: FailoverDrillListQuery,
    enabled = true
) {
    return useQuery({
        ...drEndpoints.listDrills.queryOptions({ input: { query } }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useFailoverDrill(drillId: string | null) {
    return useQuery({
        ...drEndpoints.getDrill.queryOptions({
            input: { query: { drillId: drillId ?? '' } },
        }),
        enabled: drillId !== null && drillId !== '',
    })
}

export function useCreateFailoverExecution(
    options: {
        onDone?: (execution: FailoverExecution) => void
    } = {}
) {
    const enhanced = useInvalidatedDr()
    return useMutationToast({
        ...enhanced.create.mutationOptions({
            onSuccess: (execution: FailoverExecution) => {
                options.onDone?.(execution)
            },
        }),
        label: copy.toasts.createExecutionLabel,
        success: (execution: FailoverExecution) =>
            copy.toasts.executionCreated(
                execution.fromRegion,
                execution.toRegion
            ),
    })
}

export function useStartFailoverExecution(
    options: {
        onDone?: (execution: FailoverExecution) => void
    } = {}
) {
    const enhanced = useInvalidatedDr()
    return useMutationToast({
        ...enhanced.start.mutationOptions({
            onSuccess: (execution: FailoverExecution) => {
                options.onDone?.(execution)
            },
        }),
        label: copy.toasts.startLabel,
        success: (execution: FailoverExecution) =>
            execution.simulation
                ? copy.toasts.startSimulationSuccess
                : copy.toasts.startSuccess,
        successWhen: (execution: FailoverExecution) =>
            executionOutcomeIsClean(execution, 'start'),
        failure: (execution: FailoverExecution) =>
            failoverExecutionStatusLabel(
                execution.status,
                execution.simulation
            ),
    })
}

export function useResumeFailoverExecution(
    options: {
        onDone?: (execution: FailoverExecution) => void
    } = {}
) {
    const enhanced = useInvalidatedDr()
    return useMutationToast({
        ...enhanced.resume.mutationOptions({
            onSuccess: (execution: FailoverExecution) => {
                options.onDone?.(execution)
            },
        }),
        label: copy.toasts.resumeLabel,
        success: (execution: FailoverExecution) =>
            execution.simulation
                ? copy.toasts.resumeSimulationSuccess
                : copy.toasts.resumeSuccess,
        successWhen: (execution: FailoverExecution) =>
            executionOutcomeIsClean(execution, 'resume'),
        failure: (execution: FailoverExecution) =>
            failoverExecutionStatusLabel(
                execution.status,
                execution.simulation
            ),
    })
}

export function useRollbackFailoverExecution(
    options: {
        onDone?: (execution: FailoverExecution) => void
    } = {}
) {
    const enhanced = useInvalidatedDr()
    return useMutationToast({
        ...enhanced.rollback.mutationOptions({
            onSuccess: (execution: FailoverExecution) => {
                options.onDone?.(execution)
            },
        }),
        label: copy.toasts.rollbackLabel,
        success: (execution: FailoverExecution) =>
            execution.simulation
                ? copy.toasts.rollbackSimulationSuccess
                : copy.toasts.rollbackSuccess,
        successWhen: (execution: FailoverExecution) =>
            executionOutcomeIsClean(execution, 'rollback'),
        failure: (execution: FailoverExecution) =>
            failoverExecutionStatusLabel(
                execution.status,
                execution.simulation
            ),
    })
}

export function useCreateFailoverDrill(
    options: {
        onDone?: (drill: FailoverDrill) => void
    } = {}
) {
    const enhanced = useInvalidatedDr()
    return useMutationToast({
        ...enhanced.createDrill.mutationOptions({
            onSuccess: (drill: FailoverDrill) => {
                options.onDone?.(drill)
            },
        }),
        label: copy.toasts.createDrillLabel,
        success: copy.toasts.drillCreated,
    })
}

export function useRunFailoverDrill(
    options: {
        onDone?: (drill: FailoverDrill) => void
    } = {}
) {
    const enhanced = useInvalidatedDr()
    return useMutationToast({
        ...enhanced.runDrill.mutationOptions({
            onSuccess: (drill: FailoverDrill) => {
                options.onDone?.(drill)
            },
        }),
        label: copy.toasts.runDrillLabel,
        success: copy.toasts.runDrillSuccess,
        successWhen: (drill: FailoverDrill) => drillOutcomeIsClean(drill),
        failure: (drill: FailoverDrill) =>
            failoverDrillStatusLabel(drill.status),
    })
}
