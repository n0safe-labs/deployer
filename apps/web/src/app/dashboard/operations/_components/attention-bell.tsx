'use client'

import { Bell } from 'lucide-react'

import { AuthDashboardOperations } from '@/routes'

import { useAttention } from '@/domains/attention/hooks'

/**
 * Header bell: the same query key as the inbox, so the count cannot drift from
 * the list (46 acceptance 1). It says "need you" (unresolved rows), never
 * "unread": a derived alert has no read state, it has a fix (46:146-148).
 *
 * No count is rendered until the payload exists — a placeholder `0` would be a
 * fake claim about an unread queue.
 */
export function AttentionBell() {
    const attention = useAttention('open')
    const count = attention.data?.items.length

    return (
        <AuthDashboardOperations.Link
            className="hover:bg-accent focus-visible:bg-accent focus-visible:outline-ring inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
            aria-label={
                count === undefined
                    ? 'Open the operations inbox'
                    : `${String(count)} items need you. Open the operations inbox`
            }
            title={
                attention.isError
                    ? 'The attention queue could not be read'
                    : 'Open the operations inbox'
            }
        >
            <Bell className="size-4" aria-hidden />
            {count === undefined ? (
                <span className="text-muted-foreground hidden text-xs sm:inline">
                    Inbox
                </span>
            ) : (
                <>
                    <span className="font-medium tabular-nums">{count}</span>
                    <span className="text-muted-foreground hidden text-xs sm:inline">
                        need you
                    </span>
                </>
            )}
        </AuthDashboardOperations.Link>
    )
}
