'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    ServiceScheduleCreateInput,
    ServiceScheduleUpdateInput,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/** A write invalidates the list and every run history read beneath it. */
const ALL = [orpc.services.schedules.key()] as const

export function useServiceSchedules(serviceId: string) {
    return useQuery({
        ...orpc.services.schedules.list.queryOptions({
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
        ...orpc.services.schedules.runs.queryOptions({
            input: {
                params: {
                    serviceId,
                    scheduleId: scheduleId ?? '',
                },
                query: { limit: 50 },
            },
        }),
        enabled: serviceId !== '' && scheduleId !== undefined,
        // A run started here (or by the clock) settles on the server; poll while the panel is
        // open so a `running` row becomes `success`/`failed` without a window focus.
        refetchInterval: 5_000,
        refetchIntervalInBackground: false,
    })
}

export function useCreateServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    return useMutationToast({
        label: 'Create schedule',
        success: 'Schedule created',
        mutationFn: (body: ServiceScheduleCreateInput) =>
            orpcClient.services.schedules.create({
                params: { serviceId },
                body,
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useUpdateServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    return useMutationToast({
        label: 'Save schedule',
        success: 'Schedule saved',
        mutationFn: (input: {
            scheduleId: string
            body: ServiceScheduleUpdateInput
        }) =>
            orpcClient.services.schedules.update({
                params: { serviceId, scheduleId: input.scheduleId },
                body: input.body,
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useDeleteServiceSchedule(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    return useMutationToast({
        label: 'Delete schedule',
        success: 'Schedule deleted',
        mutationFn: (scheduleId: string) =>
            orpcClient.services.schedules.remove({
                params: { serviceId, scheduleId },
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

/** Runs the job once through the runtime's executor; the overlap policy still applies. */
export function useRunServiceScheduleNow(
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    return useMutationToast({
        label: 'Run schedule now',
        success: (run) =>
            run.status === 'skipped' ? 'Run skipped' : 'Run started',
        mutationFn: (scheduleId: string) =>
            orpcClient.services.schedules.runNow({
                params: { serviceId, scheduleId },
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}
