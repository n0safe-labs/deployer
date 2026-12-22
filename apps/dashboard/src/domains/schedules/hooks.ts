'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    ServiceScheduleCreateInput,
    ServiceScheduleUpdateInput,
    ServiceScheduleValidateInput,
} from '@deployer/bff-contracts'
import type { BffScheduleExecutorMapping } from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { scheduleExecutorCopy } from './copy'
import { schedulesEndpoints } from './endpoints'
import { schedulesInvalidations } from './invalidations'
import {
    scheduleExecutorActionBody,
    scheduleExecutorConfigureBody,
    scheduleExecutorDeleteQuery,
    scheduleExecutorUpdateBody,
    type ScheduleExecutorConfigDraft,
} from './models/schedule-executor-model'

/**
 * The services the cross-service schedules screen can pick from.
 *
 * `services.catalog` is the bounded id/name read the incident picker already uses;
 * `services.list` would page the whole workspace for two fields.
 */
export function useSchedulableServices() {
    return useQuery({
        ...schedulesEndpoints.catalog.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        staleTime: 60_000,
    })
}

export function useServiceSchedules(serviceId: string) {
    return useQuery({
        ...schedulesEndpoints.list.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}

export function useServiceScheduleRuns(
    serviceId: string,
    scheduleId: string | undefined
) {
    return useQuery({
        ...schedulesEndpoints.runs.queryOptions({
            input: {
                params: {
                    serviceId,
                    scheduleId: scheduleId ?? '',
                },
                query: { limit: 50 },
            },
        }),
        enabled: serviceId !== '' && scheduleId !== undefined,
    })
}

/**
 * One run with its attempts. Polling is bounded to the in-flight states: a settled run
 * never asks again, so an idle screen makes no requests.
 */
export function useServiceScheduleRun(
    serviceId: string,
    scheduleId: string | undefined,
    runId: string | undefined
) {
    return useQuery({
        ...schedulesEndpoints.run.queryOptions({
            input: {
                params: {
                    serviceId,
                    scheduleId: scheduleId ?? '',
                    runId: runId ?? '',
                },
            },
        }),
        enabled:
            serviceId !== '' && scheduleId !== undefined && runId !== undefined,
        // No polling: a running run refreshes on focus/invalidation like every
        // other read; realtime run state belongs in an oRPC stream.
    })
}

/** The bounded log page of one run; fetched on demand, never polled. */
export function useServiceScheduleRunLogs(
    serviceId: string,
    scheduleId: string | undefined,
    runId: string | undefined,
    options: { afterSequence?: number; limit?: number } = {}
) {
    return useQuery({
        ...schedulesEndpoints.runLogs.queryOptions({
            input: {
                params: {
                    serviceId,
                    scheduleId: scheduleId ?? '',
                    runId: runId ?? '',
                },
                query: {
                    ...(options.afterSequence === undefined
                        ? {}
                        : { afterSequence: options.afterSequence }),
                    limit: options.limit ?? 200,
                },
            },
        }),
        enabled:
            serviceId !== '' && scheduleId !== undefined && runId !== undefined,
    })
}

/**
 * Validate an expression with the runtime's parser. A mutation (not a query) because
 * the screen only asks on an explicit Check, never per keystroke.
 *
 * The mutate input stays the expression body (the `serviceId` is this hook's
 * closure, as before), so this cannot use the endpoint's `mutationOptions`
 * directly without changing the hook's signature; it calls the endpoint with
 * the assembled input instead. Validation is read-like and invalidates
 * nothing, so there is no invalidation wrapper to apply.
 */
export function useValidateSchedule(serviceId: string) {
    return useMutation({
        mutationFn: (input: ServiceScheduleValidateInput) =>
            schedulesEndpoints.validate.call({
                params: { serviceId },
                body: input,
            }),
    })
}

export function usePauseServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Pause schedule',
        success: 'Schedule paused',
        mutationFn: (input: { scheduleId: string; reason?: string }) =>
            schedulesEndpoints.pause.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: {
                    ...(input.reason === undefined
                        ? {}
                        : { reason: input.reason }),
                },
            }),
        onSuccess: enhanced.pause.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useResumeServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Resume schedule',
        success: 'Schedule resumed',
        mutationFn: (scheduleId: string) =>
            schedulesEndpoints.resume.call({
                params: { serviceId, scheduleId },
            }),
        onSuccess: enhanced.resume.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useCreateServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create schedule',
        success: 'Schedule created',
        mutationFn: (body: ServiceScheduleCreateInput) =>
            schedulesEndpoints.create.call({
                params: { serviceId },
                body,
            }),
        onSuccess: enhanced.create.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useUpdateServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save schedule',
        success: 'Schedule saved',
        mutationFn: (input: {
            scheduleId: string
            body: ServiceScheduleUpdateInput
        }) =>
            schedulesEndpoints.update.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: input.body,
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useDeleteServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete schedule',
        success: 'Schedule deleted',
        mutationFn: (scheduleId: string) =>
            schedulesEndpoints.remove.call({
                params: { serviceId, scheduleId },
            }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

/** Runs the job once through the runtime's executor; the overlap policy still applies. */
export function useRunServiceScheduleNow(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Run schedule now',
        success: (run) =>
            run.status === 'skipped' ? 'Run skipped' : 'Run started',
        mutationFn: (scheduleId: string) =>
            schedulesEndpoints.runNow.call({
                params: { serviceId, scheduleId },
            }),
        onSuccess: enhanced.runNow.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

type ExecutorMappingRef = Pick<
    BffScheduleExecutorMapping,
    'provider' | 'rowVersion'
>

/** One-shot executor mapping + operation ledger read; no polling. */
export function useScheduleExecutorStatus(
    serviceId: string,
    scheduleId: string
) {
    return useQuery({
        ...schedulesEndpoints.executorStatus.queryOptions({
            input: {
                params: { serviceId, scheduleId },
                query: {},
            },
        }),
        enabled: serviceId !== '' && scheduleId !== '',
        staleTime: 10_000,
        refetchOnWindowFocus: false,
    })
}

/** One-shot bounded operation list read; no polling. */
export function useScheduleExecutorOperations(
    serviceId: string,
    scheduleId: string,
    options: {
        provider?: BffScheduleExecutorMapping['provider']
        limit?: number
    } = {}
) {
    return useQuery({
        ...schedulesEndpoints.executorOperations.queryOptions({
            input: {
                params: { serviceId, scheduleId },
                query: {
                    ...(options.provider === undefined
                        ? {}
                        : { provider: options.provider }),
                    ...(options.limit === undefined
                        ? {}
                        : { limit: options.limit }),
                },
            },
        }),
        enabled: serviceId !== '' && scheduleId !== '',
        staleTime: 10_000,
        refetchOnWindowFocus: false,
    })
}

export function useConfigureScheduleExecutor(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    const toast = scheduleExecutorCopy.toast.configure
    return useMutationToast({
        label: toast.label,
        success: toast.success,
        successWhen: (result) => result.operation.status === 'succeeded',
        failure: scheduleExecutorCopy.toast.refused,
        mutationFn: (input: {
            scheduleId: string
            draft: ScheduleExecutorConfigDraft
        }) =>
            schedulesEndpoints.executorConfigure.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: scheduleExecutorConfigureBody(
                    input.draft,
                    crypto.randomUUID()
                ),
            }),
        onSuccess: enhanced.executorConfigure.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useUpdateScheduleExecutor(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    const toast = scheduleExecutorCopy.toast.update
    return useMutationToast({
        label: toast.label,
        success: toast.success,
        successWhen: (result) => result.operation.status === 'succeeded',
        failure: scheduleExecutorCopy.toast.refused,
        mutationFn: (input: {
            scheduleId: string
            draft: ScheduleExecutorConfigDraft
            mapping: ExecutorMappingRef
        }) =>
            schedulesEndpoints.executorUpdate.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: scheduleExecutorUpdateBody(
                    input.draft,
                    input.mapping,
                    crypto.randomUUID()
                ),
            }),
        onSuccess: enhanced.executorUpdate.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useSuspendScheduleExecutor(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    const toast = scheduleExecutorCopy.toast.suspend
    return useMutationToast({
        label: toast.label,
        success: toast.success,
        successWhen: (result) => result.operation.status === 'succeeded',
        failure: scheduleExecutorCopy.toast.refused,
        mutationFn: (input: {
            scheduleId: string
            mapping: ExecutorMappingRef
        }) =>
            schedulesEndpoints.executorSuspend.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: scheduleExecutorActionBody(
                    input.mapping,
                    crypto.randomUUID()
                ),
            }),
        onSuccess: enhanced.executorSuspend.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useResumeScheduleExecutor(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    const toast = scheduleExecutorCopy.toast.resume
    return useMutationToast({
        label: toast.label,
        success: toast.success,
        successWhen: (result) => result.operation.status === 'succeeded',
        failure: scheduleExecutorCopy.toast.refused,
        mutationFn: (input: {
            scheduleId: string
            mapping: ExecutorMappingRef
        }) =>
            schedulesEndpoints.executorResume.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: scheduleExecutorActionBody(
                    input.mapping,
                    crypto.randomUUID()
                ),
            }),
        onSuccess: enhanced.executorResume.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useTriggerScheduleExecutor(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    const toast = scheduleExecutorCopy.toast.trigger
    return useMutationToast({
        label: toast.label,
        success: toast.success,
        successWhen: (result) => result.operation.status === 'succeeded',
        failure: scheduleExecutorCopy.toast.refused,
        mutationFn: (input: {
            scheduleId: string
            mapping: ExecutorMappingRef
        }) =>
            schedulesEndpoints.executorTrigger.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: scheduleExecutorActionBody(
                    input.mapping,
                    crypto.randomUUID()
                ),
            }),
        onSuccess: enhanced.executorTrigger.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useSyncScheduleExecutor(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    const toast = scheduleExecutorCopy.toast.sync
    return useMutationToast({
        label: toast.label,
        success: toast.success,
        successWhen: (result) => result.operation.status === 'succeeded',
        failure: scheduleExecutorCopy.toast.refused,
        mutationFn: (input: {
            scheduleId: string
            mapping: ExecutorMappingRef
        }) =>
            schedulesEndpoints.executorSync.call({
                params: { serviceId, scheduleId: input.scheduleId },
                body: scheduleExecutorActionBody(
                    input.mapping,
                    crypto.randomUUID()
                ),
            }),
        onSuccess: enhanced.executorSync.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useDeleteScheduleExecutor(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        schedulesEndpoints,
        schedulesInvalidations,
        qc
    )
    const toast = scheduleExecutorCopy.toast.delete
    return useMutationToast({
        label: toast.label,
        success: toast.success,
        successWhen: (result) => result.operation.status === 'succeeded',
        failure: scheduleExecutorCopy.toast.refused,
        mutationFn: (input: {
            scheduleId: string
            mapping: ExecutorMappingRef
        }) =>
            schedulesEndpoints.executorDelete.call({
                params: { serviceId, scheduleId: input.scheduleId },
                query: scheduleExecutorDeleteQuery(
                    input.mapping,
                    crypto.randomUUID()
                ),
            }),
        onSuccess: enhanced.executorDelete.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}
