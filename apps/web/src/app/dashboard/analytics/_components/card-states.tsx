'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { PageSkeleton } from '@/components/dashboard'
import { cn } from '@/lib/utils'

import { Hint } from '../../_components/hint'
import { InlineError } from '../../projects/_components/workload/WorkloadStates'
import { notRecordedCopy } from '../_utils/history-state'

import type { ReactNode } from 'react'

/** Loading / error / empty states shared by the analytics cards, so one failing query never blanks the page. */
export function CardBody({
    loading,
    error,
    onRetry,
    empty,
    emptyText,
    emptyAction,
    height = 'h-60',
    children,
}: {
    loading: boolean
    /** The card's query error; a boolean is enough when the card only knows it failed. */
    error: unknown
    onRetry: () => void
    empty: boolean
    emptyText: ReactNode
    /** The next step when empty (UI-PRINCIPLES §1: an empty state names its next action). */
    emptyAction?: ReactNode
    height?: string
    children: ReactNode
}) {
    if (loading) {
        return (
            <PageSkeleton
                blocks={1}
                withStrip={false}
                label="Loading this card"
                className={cn('overflow-hidden', height)}
            />
        )
    }
    if (error) {
        return (
            <InlineError
                title="This card could not be loaded"
                // Cards often only know "it failed"; name that rather than a generic sentence.
                error={
                    error === true
                        ? new Error(
                              'The analytics API did not answer for this card. Retry, then check the API and its logs if it keeps failing.'
                          )
                        : error
                }
                onRetry={onRetry}
            />
        )
    }
    if (empty) {
        return (
            <div
                className={`flex ${height} text-muted-foreground flex-col items-center justify-center gap-2 px-6 text-center text-sm`}
            >
                <p>{emptyText}</p>
                {emptyAction}
            </div>
        )
    }
    return <>{children}</>
}

/**
 * The state a chart must never fake: the backend has no recorded history for this
 * metric, so the card names the title and what will appear once something records it.
 */
export function NotRecordedNotice({ willAppear }: { willAppear: string }) {
    const copy = notRecordedCopy(willAppear)
    return (
        <div className="space-y-1">
            <p className="text-foreground font-medium">{copy.title}</p>
            <p className="max-w-sm">{copy.body}</p>
        </div>
    )
}

const SOURCE_HELP: Record<string, string> = {
    docker: 'Read from the Docker engine on the node serving this console.',
    deployments: 'Computed from the deployments recorded by this platform.',
    probes: 'Computed from the health probes recorded for each service in the last 24 hours.',
    services: 'Computed from the services registered in this platform.',
    reports: 'Read from generated reports.',
    unavailable:
        'No source is connected for this data, so nothing is plotted rather than guessing.',
}

export function DataSourceBadge({ source }: { source: string | undefined }) {
    const key = source ?? 'unavailable'
    return (
        <Hint content={SOURCE_HELP[key] ?? SOURCE_HELP.unavailable}>
            {key === 'unavailable' ? (
                <Badge
                    variant="outline"
                    className="text-muted-foreground border-dashed"
                >
                    No data source
                </Badge>
            ) : (
                <Badge variant="secondary">Source: {key}</Badge>
            )}
        </Hint>
    )
}
