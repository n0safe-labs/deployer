'use client'

import { useMemo } from 'react'

import { useReleaseInsights } from '@/domains/releases/hooks'
import { orpc } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { activityDays } from './model'

/**
 * Hooks for the Board and the release page. Every read here is a real procedure; a screen that
 * needs a series the runtime does not record says so instead of generating one.
 */

/** The 14-day strip, from the real release insights (30 days read, last 14 shown). */
export function useReleaseActivity(days = 14) {
    const query = useReleaseInsights('30d')
    const series = query.data?.series
    const rows = useMemo(
        () => (series === undefined ? [] : activityDays(series, days)),
        [series, days]
    )
    const unread = query.isError && query.data === undefined
    const notChecked = query.data?.notChecked.includes('analytics')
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
