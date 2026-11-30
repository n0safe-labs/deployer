'use client'

import { useEffect, useState, type ReactNode } from 'react'

import { PageError } from '@/components/dashboard/PageStates'
import { TableSkeleton } from '@/components/dashboard/Skeletons'
import { failureCopy, failureMessage, isRecoverable } from '@/lib/orpc/failure'

/** True once `loading` has lasted longer than `afterMs` — then say what we wait on. */
export function useSlowLoading(loading: boolean, afterMs = 5000): boolean {
    const [slow, setSlow] = useState(false)
    useEffect(() => {
        if (!loading) return
        const id = window.setTimeout(() => {
            setSlow(true)
        }, afterMs)
        return () => {
            window.clearTimeout(id)
            setSlow(false)
        }
    }, [loading, afterMs])
    return loading && slow
}

/**
 * Readable reason for any thrown query error, for a toast description or a
 * degraded row. Never the client-side `error.message`: only the API's own
 * domain sentence, else the shared deck's sentence (which knows 409/429).
 */
export function errorReason(error: unknown): string {
    return failureMessage(error)
}

/** Table-shaped loading block inside an already rendered card, with a slow-load hint. */
export function ListLoading({
    label,
    waitingOn,
    rows = 6,
    columns = 5,
}: {
    label: string
    waitingOn: string
    rows?: number
    columns?: number
}) {
    const slow = useSlowLoading(true)
    return (
        <div className="space-y-3">
            <TableSkeleton rows={rows} columns={columns} label={label} />
            {slow ? (
                <p
                    role="status"
                    className="text-status-pending text-sm font-medium"
                >
                    Still loading — waiting on {waitingOn}. The platform API may
                    be starting.
                </p>
            ) : null}
        </div>
    )
}

/**
 * Section-sized error inside a page that still renders. Blocked register: the
 * block keeps its own rectangle, `role="alert"` stays with the page error (one
 * alert per surface), and the retry refetches that key in place, so filters and
 * typed input survive.
 */
export function InlineError({
    title,
    error,
    onRetry,
    action,
}: {
    title: string
    error: unknown
    onRetry?: () => void
    action?: ReactNode
}) {
    const copy = failureCopy(error)
    return (
        <PageError
            register="blocked"
            title={title}
            message={copy.message}
            retryLabel={copy.actionLabel}
            onRetry={isRecoverable(copy.action) ? onRetry : undefined}
            secondaryAction={action}
        />
    )
}

/** Small section heading used inside tabbed detail pages (the page h1 lives in the layout). */
export function SectionHeading({
    title,
    description,
    actions,
}: {
    title: string
    description?: ReactNode
    actions?: ReactNode
}) {
    return (
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
                <h2 className="text-lg font-semibold tracking-tight">
                    {title}
                </h2>
                {description ? (
                    <p className="text-muted-foreground max-w-3xl text-sm">
                        {description}
                    </p>
                ) : null}
            </div>
            {actions ? (
                <div className="flex flex-wrap items-center gap-2">
                    {actions}
                </div>
            ) : null}
        </div>
    )
}
