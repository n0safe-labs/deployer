'use client'

import type { DockerRuntimeActivityEntity } from '@deployer/contracts-entities'

import { Time } from '@/components/dashboard/relative-time'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { AuthDashboardDockerActivity } from '@/routes'

import { Band } from './band'


const SEVERITY_CLASS: Record<
    DockerRuntimeActivityEntity['severity'],
    string
> = {
    info: 'text-muted-foreground',
    warning: 'text-status-pending',
    error: 'text-status-danger',
}

/**
 * Band 5 — the last five engine events, with the record's own total so the
 * five rows are never mistaken for the whole history. Activity owns the full
 * ledger; this is the tail.
 */
export function EventTailBand({
    events,
    total,
}: {
    events: readonly DockerRuntimeActivityEntity[]
    total: number
}) {
    return (
        <Band
            title="Recent events"
            meta={`${formatNumber(total)} recorded`}
            action={
                <AuthDashboardDockerActivity.Link className="font-medium underline underline-offset-4">
                    All engine events
                </AuthDashboardDockerActivity.Link>
            }
        >
            {events.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No engine event has been recorded on this node yet.
                </p>
            ) : (
                <ul className="divide-border/60 divide-y">
                    {events.slice(0, 5).map((event) => (
                        <li
                            key={event.id}
                            className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 first:pt-0 last:pb-0"
                        >
                            <Time
                                iso={event.occurredAt}
                                className="text-muted-foreground w-28 shrink-0 text-xs"
                            />
                            <span className="min-w-0 flex-1 truncate text-sm">
                                {event.message ??
                                    `${event.source} ${event.action}`}
                            </span>
                            <span
                                className={cn(
                                    'text-xs',
                                    SEVERITY_CLASS[event.severity]
                                )}
                            >
                                {event.source}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Band>
    )
}
