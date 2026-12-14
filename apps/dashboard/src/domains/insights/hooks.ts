'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useReleaseInsights } from '@/domains/releases/hooks'
import { useServiceSettings } from '@/domains/service-settings/hooks'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { insightsEndpoints } from './endpoints'
import { insightsInvalidations } from './invalidations'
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
    const promotion = settings.data?.promotion
    return {
        ...promotionGateOf(promotion, settings.isPending, settings.isError),
        pending: settings.isPending,
        failed: settings.isError,
        refetch: settings.refetch,
        /**
         * The caller's role on this project, from the settings read's `promotion` block.
         * `null` when the read has not answered or the block is absent (an older server).
         * Release actions use it as their project-scoped authority source; it is not a
         * promotion decision.
         */
        viewerRole: promotion?.viewerRole ?? null,
        /** False until the server has returned the role; a failed read is never "known". */
        roleKnown: promotion !== undefined && !settings.isError,
    }
}

/**
 * "Promote to…": starts a real release of the same service in another environment, replaying the
 * artifact this release already runs (no rebuild). A production target with approvals parks it.
 */
export function usePromoteRelease(onStarted?: (releaseId: string) => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        insightsEndpoints,
        insightsInvalidations,
        queryClient
    )
    return useMutationToast({
        ...insightsEndpoints.promote.mutationOptions(),
        label: 'Promote release',
        success: 'Promotion queued',
        onSuccess: enhanced.promote.withInvalidationOnSuccess((started) =>
            onStarted?.((started as { id: string }).id)
        ),
    })
}
