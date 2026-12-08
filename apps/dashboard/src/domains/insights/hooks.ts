'use client'

import { useMemo } from 'react'

import { useReleaseInsights } from '@/domains/releases/hooks'
import { useServiceSettings } from '@/domains/service-settings/hooks'
import { orpc } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { activityDays } from './model'
import { promotionGateOf } from './promotion-gate'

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
 * Whether this caller may promote into this service right now.
 *
 * The answer comes from the `promotion` block of the service settings read; the settings read
 * is also the fail-closed input, so an in-flight, failed or incomplete read keeps the gate
 * closed with a visible reason instead of guessing from the caller's role.
 */
export function usePromotionEligibility(serviceId: string) {
    const settings = useServiceSettings(serviceId, null)
    return {
        ...promotionGateOf(
            settings.data?.promotion,
            settings.isPending,
            settings.isError
        ),
        pending: settings.isPending,
        failed: settings.isError,
        refetch: settings.refetch,
    }
}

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
