'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { RuntimeAppUsageRange, UsageRange } from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { usageEndpoints } from './endpoints'
import { usageInvalidations } from './invalidations'

/**
 * Data hooks for the Usage screen. The screen reads everything in one call (consumption,
 * by-group, reports, schedules), so a report action refetches the whole section.
 */

export function useUsage(range: UsageRange) {
    return useQuery({
        ...usageEndpoints.get.queryOptions({ input: { query: { range } } }),
        placeholderData: keepPreviousData,
    })
}

/** Tenant-scoped runtime-app usage and quota for the selected window. */
export function useRuntimeAppUsage(range: RuntimeAppUsageRange) {
    return useQuery({
        ...usageEndpoints.runtimeUsageGet.queryOptions({
            input: { query: { range } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useGenerateReport() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Generate report',
        success: 'Report is being generated',
        mutationFn: (input: {
            kind: 'usage' | 'deployments' | 'audit'
            range: UsageRange
            format: 'csv' | 'json'
        }) => usageEndpoints.reportGenerate.call(input),
        onSuccess: enhanced.reportGenerate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDeleteReport() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete report',
        success: 'Report deleted',
        mutationFn: (reportId: string) =>
            usageEndpoints.reportDelete.call({ reportId }),
        onSuccess: enhanced.reportDelete.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

/** Fetch the stored bytes and hand them to the browser as a download. */
export function useDownloadReport() {
    return useMutationToast({
        label: 'Download report',
        success: 'Report downloaded',
        mutationFn: async (reportId: string) => {
            const file = await usageEndpoints.reportFile.call({ reportId })
            const url = URL.createObjectURL(
                new Blob([file.text], { type: file.mediaType })
            )
            const anchor = window.document.createElement('a')
            anchor.href = url
            anchor.download = file.filename
            window.document.body.append(anchor)
            anchor.click()
            anchor.remove()
            URL.revokeObjectURL(url)
        },
    })
}

export function useCreateSchedule() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Schedule report',
        success: 'Report scheduled',
        mutationFn: (input: {
            kind: 'usage' | 'deployments' | 'audit'
            cadence: 'weekly' | 'monthly'
            recipient: string
            format: 'csv' | 'pdf'
        }) => usageEndpoints.scheduleCreate.call(input),
        onSuccess: enhanced.scheduleCreate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useUpdateSchedule() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Update schedule',
        success: 'Schedule updated',
        mutationFn: (input: {
            id: string
            enabled: boolean
            cadence?: 'weekly' | 'monthly'
        }) => usageEndpoints.scheduleUpdate.call(input),
        onSuccess: enhanced.scheduleUpdate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDeleteSchedule() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Remove schedule',
        success: 'Schedule removed',
        mutationFn: (id: string) => usageEndpoints.scheduleDelete.call({ id }),
        onSuccess: enhanced.scheduleDelete.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}
