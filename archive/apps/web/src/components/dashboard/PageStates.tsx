'use client'

import { AlertCircle, Check, Copy, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { cn } from '@/lib/utils'

function CopyDetails({ value }: { value: string }) {
    const [copied, setCopied] = useState(false)
    return (
        <Button
            variant="ghost"
            size="sm"
            onClick={() => {
                void navigator.clipboard.writeText(value).then(() => {
                    setCopied(true)
                    window.setTimeout(() => {
                        setCopied(false)
                    }, 1500)
                })
            }}
        >
            {copied ? (
                <Check aria-hidden className="mr-1.5 size-4" />
            ) : (
                <Copy aria-hidden className="mr-1.5 size-4" />
            )}
            {copied ? 'Copied' : 'Copy diagnostics'}
        </Button>
    )
}

/** Where the failure sits. Only the page register owns the one alert. */
export type PageErrorRegister = 'page' | 'blocked'

/**
 * PageError — the body of a failed read. It never draws a header, so the
 * caller's `PageHeader` and rail stay painted and a retry does not re-shift the
 * page (AUDIT §4.5, §27).
 *
 * `onRetry` must refetch in place: filters, sort, page number and scroll live in
 * the URL or the form and survive because nothing here reloads the document.
 * `filters` exists to say that out loud ("Filters kept: status=failed").
 *
 * Exactly one `role="alert"` may exist per surface, so the default `page`
 * register claims it and `blocked` (a region inside a working page) does not —
 * the app-level `PageAnnouncer` speaks that one.
 */
export function PageError({
    title = 'Failed to load',
    message = 'We had trouble loading this. Try again — if it keeps happening, contact support.',
    onRetry,
    retryLabel = 'Try again',
    details,
    digest,
    secondaryAction,
    autoFocusRetry = false,
    register = 'page',
    filters,
    className,
}: {
    title?: string
    message?: string
    onRetry?: () => void
    retryLabel?: string
    details?: string
    digest?: string
    secondaryAction?: ReactNode
    /** Move focus to Retry on mount (a route-level error). */
    autoFocusRetry?: boolean
    register?: PageErrorRegister
    /** Filters kept across the retry, printed as evidence they survived. */
    filters?: readonly string[]
    className?: string
}) {
    const retryRef = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        if (autoFocusRetry) retryRef.current?.focus()
    }, [autoFocusRetry])

    const diagnostics = [digest ? `Error id: ${digest}` : null, details ?? null]
        .filter((line): line is string => Boolean(line))
        .join('\n')

    return (
        <div
            role={register === 'page' ? 'alert' : undefined}
            className={cn(
                'flex items-start gap-4 rounded-xl p-5 text-left',
                register === 'blocked' ? 'bg-status-danger/[0.05]' : null,
                className
            )}
        >
            <span
                aria-hidden
                className="bg-status-danger/12 text-status-danger flex size-10 shrink-0 items-center justify-center rounded-xl"
            >
                <AlertCircle className="size-5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
            <p className="text-foreground text-sm font-semibold">{title}</p>
            {message ? (
                <p className="text-muted-foreground max-w-prose text-sm">
                    {message}
                </p>
            ) : null}
            {filters && filters.length > 0 ? (
                <p className="text-muted-foreground text-xs">
                    Filters kept: {filters.join(' · ')}
                </p>
            ) : null}
            {digest ? (
                <p className="text-muted-foreground font-mono text-xs break-all">
                    Error id: {digest}
                </p>
            ) : null}
            {details ? (
                <p className="text-muted-foreground font-mono text-xs break-all">
                    {details}
                </p>
            ) : null}
            <div className="mt-1 flex flex-wrap items-center gap-2">
                {onRetry ? (
                    <Button
                        ref={retryRef}
                        variant="outline"
                        size="sm"
                        onClick={onRetry}
                    >
                        <RefreshCw className="mr-1.5 size-4" aria-hidden />
                        {retryLabel}
                    </Button>
                ) : null}
                {secondaryAction}
                {diagnostics ? <CopyDetails value={diagnostics} /> : null}
            </div>
            </div>
        </div>
    )
}

/** Legacy name for `PageError`; same props, kept for existing call sites. */
export const PageErrorState = PageError

/**
 * PageLoading — the loading body, never the header. `shape` comes from the
 * same `contentShape` the loaded block uses, so the first block's top edge lands
 * within one row of where the content will (AUDIT §4.5, §26). It owns no live
 * region; the frame above announces.
 */
export function PageLoading({
    shape = 'table',
    rows = 6,
    className,
}: {
    shape?: 'table' | 'cards' | 'detail' | 'form'
    rows?: number
    className?: string
}) {
    return (
        <div aria-busy="true" className={cn('w-full', className)}>
            {shape === 'table' ? (
                <div className="w-full">
                    <Bone className="h-9 w-full rounded-none" />
                    {Array.from({ length: rows }, (_, i) => (
                        <Bone key={i} className="mt-2 h-10 w-full rounded-md" />
                    ))}
                </div>
            ) : shape === 'cards' ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from({ length: Math.max(rows, 3) }, (_, i) => (
                        <Bone key={i} className="h-32 w-full rounded-xl" />
                    ))}
                </div>
            ) : shape === 'detail' ? (
                <div className="space-y-6">
                    {Array.from({ length: rows }, (_, i) => (
                        <div key={i} className="space-y-2">
                            <Bone className="h-7 w-40" />
                            <Bone className="h-24 w-full rounded-xl" />
                        </div>
                    ))}
                </div>
            ) : (
                <div className="max-w-prose space-y-5">
                    {Array.from({ length: rows }, (_, i) => (
                        <div key={i} className="space-y-2">
                            <Bone className="h-4 w-32" />
                            <Bone className="h-9 w-full rounded-md" />
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

function Bone({ className }: { className?: string }) {
    return (
        <div
            aria-hidden
            className={cn('bg-muted/60 rounded-md', className)}
        />
    )
}

/**
 * PartialBanner — a region that degraded while the page works. Amber, one
 * sentence, an optional retry, no alert role (the announcer speaks once).
 */
export function PartialBanner({
    message,
    sources,
    onRetry,
    retryLabel = 'Retry',
    className,
}: {
    message: ReactNode
    /** Reads that did not answer, named so "empty" is not mistaken for "nothing wrong". */
    sources?: readonly string[]
    onRetry?: () => void
    retryLabel?: string
    className?: string
}) {
    return (
        <div
            className={cn(
                'border-status-pending/70 flex flex-wrap items-center gap-x-2 gap-y-1 border-l-2 py-1 pl-3 text-sm',
                className
            )}
        >
            <span className="text-foreground">{message}</span>
            {sources && sources.length > 0 ? (
                <span className="text-muted-foreground">
                    Not loaded: {sources.join(', ')}
                </span>
            ) : null}
            {onRetry ? (
                <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={onRetry}
                >
                    {retryLabel}
                </Button>
            ) : null}
        </div>
    )
}

/**
 * StaleMarker — rows on screen whose last refresh failed. A table that keeps
 * stale rows must say so instead of reading as current data (AUDIT §4.5, §27).
 */
export function StaleMarker({
    lastLoadedAt,
    onRetry,
    retryLabel = 'Retry',
    className,
}: {
    /** Already formatted by the caller's time contract. */
    lastLoadedAt?: ReactNode
    onRetry?: () => void
    retryLabel?: string
    className?: string
}) {
    return (
        <p
            className={cn(
                'text-status-pending flex flex-wrap items-center gap-2 text-xs',
                className
            )}
        >
            <span>
                {lastLoadedAt ? (
                    <>Last loaded {lastLoadedAt} · refresh failed</>
                ) : (
                    'Refresh failed — these rows may be out of date.'
                )}
            </span>
            {onRetry ? (
                <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={onRetry}
                >
                    {retryLabel}
                </Button>
            ) : null}
        </p>
    )
}
