'use client'

import { Bell } from 'lucide-react'

import { useAttention } from '@/domains/attention/hooks'
import { AuthDashboardOperations } from '@/routes'

import { bellCopy } from './bell-copy'

/**
 * Header bell: the same query key as the inbox, so the count cannot drift from
 * the list (46 acceptance 1). It says "need you" (unresolved rows), never
 * "unread": a derived alert has no read state, it has a fix (46:146-148).
 *
 * No count is rendered until the payload exists — a placeholder `0` would be a
 * fake claim about an unread queue. `bell-copy.ts` owns the wording.
 */
export function AttentionBell() {
    const attention = useAttention('open')
    const copy = bellCopy({
        count: attention.data?.items.length,
        isError: attention.isError,
    })

    return (
        <AuthDashboardOperations.Link
            className="hover:bg-accent focus-visible:bg-accent focus-visible:outline-ring inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 [@media(pointer:coarse)]:h-11"
            aria-label={copy.ariaLabel}
            title={copy.title}
        >
            <Bell className="size-4" aria-hidden />
            <span aria-live="polite" aria-atomic="true" className="contents">
                {copy.count === null ? (
                    <span className="text-muted-foreground hidden text-xs sm:inline">
                        {copy.label}
                    </span>
                ) : (
                    <>
                        <span className="font-medium tabular-nums">
                            {copy.count}
                        </span>
                        <span className="text-muted-foreground hidden text-xs sm:inline">
                            {copy.label}
                        </span>
                    </>
                )}
            </span>
        </AuthDashboardOperations.Link>
    )
}
