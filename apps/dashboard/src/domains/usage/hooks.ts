'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { UsageRange } from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * Data hooks for the Usage screen. The screen reads everything in one call (consumption,
 * by-group, reports, schedules), so a report action refetches the whole section.
 */

const USAGE = [orpc.usage.key()] as const

export function useUsage(range: UsageRange) {
    return useQuery({
        ...orpc.usage.get.queryOptions({ input: { query: { range } } }),
        placeholderData: keepPreviousData,
    })
}

export function useGenerateReport() {
    return useMutationToast({
        label: 'Generate report',
        success: 'Report is being generated',
        mutationFn: (input: {
            kind: 'usage' | 'deployments' | 'audit'
            range: UsageRange
            format: 'csv' | 'json'
        }) => orpcClient.usage.reportGenerate(input),
        invalidate: USAGE,
    })
}

export function useDeleteReport() {
    return useMutationToast({
        label: 'Delete report',
        success: 'Report deleted',
        mutationFn: (reportId: string) =>
            orpcClient.usage.reportDelete({ reportId }),
        invalidate: USAGE,
    })
}

/** Fetch the stored bytes and hand them to the browser as a download. */
export function useDownloadReport() {
    return useMutationToast({
        label: 'Download report',
        success: 'Report downloaded',
        mutationFn: async (reportId: string) => {
            const file = await orpcClient.usage.reportFile({ reportId })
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
    return useMutationToast({
        label: 'Schedule report',
        success: 'Report scheduled',
        mutationFn: (input: {
            kind: 'usage' | 'deployments' | 'audit'
            cadence: 'weekly' | 'monthly'
            recipient: string
            format: 'csv' | 'pdf'
        }) => orpcClient.usage.scheduleCreate(input),
        invalidate: USAGE,
    })
}

export function useUpdateSchedule() {
    return useMutationToast({
        label: 'Update schedule',
        success: 'Schedule updated',
        mutationFn: (input: {
            id: string
            enabled: boolean
            cadence?: 'weekly' | 'monthly'
        }) => orpcClient.usage.scheduleUpdate(input),
        invalidate: USAGE,
    })
}

export function useDeleteSchedule() {
    return useMutationToast({
        label: 'Remove schedule',
        success: 'Schedule removed',
        mutationFn: (id: string) => orpcClient.usage.scheduleDelete({ id }),
        invalidate: USAGE,
    })
}
