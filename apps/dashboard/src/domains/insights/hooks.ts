'use client'

import { useMemo } from 'react'

import { orpc } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { useReleaseInsights } from '@/domains/releases/hooks'
import { useMockQuery } from '@/mocks/use-mock'

import { activityDays, resourceHistory, type ResourceHistory } from './model'

/**
 * Hooks for the screens that mix real data with sample data. Real procedures are used wherever
 * one answers; only resource history has no backend yet and runs on the mock layer.
 */

/** Anchors are rounded so a 15 s refetch of the real reading does not regenerate the sample. */
function bucket(value: number | null): number | null {
    return value === null ? null : Math.round(value / 5) * 5
}

/** The last hour of CPU and memory (percent) for a scope. Sample data. */
export function useResourceHistory(
    scope: string,
    anchor: { cpu: number | null; memory: number | null }
) {
    const cpu = bucket(anchor.cpu)
    const memory = bucket(anchor.memory)
    return useMockQuery<ResourceHistory>(
        ['resource-history', scope, cpu, memory],
        () => resourceHistory(scope, { cpu, memory }),
        { refetchInterval: 120_000 }
    )
}

/** The 14-day strip, from the real release insights (30 days read, last 14 shown). */
export function useReleaseActivity(days = 14) {
    const query = useReleaseInsights('30d')
    const series = query.data?.series
    const rows = useMemo(
        () => (series === undefined ? [] : activityDays(series, days)),
        [series, days]
    )
    const unread = query.isError && query.data === undefined
    const notChecked = query.data?.notChecked.includes('analytics') === true
    return { query, rows, unread, notChecked }
}

// ─── Promotion ──────────────────────────────────────────────────────────────

/**
 * "Promote to…": starts a real release of the same service in another environment, replaying the
 * artifact this release already runs (no rebuild). A production target with approvals parks it.
 */
export function usePromoteRelease(onStarted?: (releaseId: string) => void) {
    return useMutationToast({
        ...orpc.releases.promote.mutationOptions(),
        label: 'Promote release',
        success: 'Promotion queued',
        invalidate: [orpc.releases.key()],
        onSuccess: (started) => onStarted?.(started.id),
    })
}
