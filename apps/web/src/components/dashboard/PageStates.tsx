'use client'

import { Check, Copy, RefreshCw, Siren } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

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
                <Check className="mr-1.5 size-3.5" />
            ) : (
                <Copy className="mr-1.5 size-3.5" />
            )}
            {copied ? 'Copied' : 'Copy diagnostics'}
        </Button>
    )
}

/**
 * PageErrorState — full-area error with a retry action. States what failed and
 * how to recover, never a blank panel. `details` (e.g. the typed error's
 * code/message) and `digest` (Next's server error id) are shown in a small mono
 * line with a Copy diagnostics button for support.
 * `secondaryAction` renders next to Retry (e.g. a "Back to dashboard" link).
 */
export function PageErrorState({
    title = 'Failed to load',
    message = 'We had trouble loading this. Try again — if it keeps happening, contact support.',
    onRetry,
    retryLabel = 'Try again',
    details,
    digest,
    secondaryAction,
    autoFocusRetry = false,
}: {
    title?: string
    message?: string
    onRetry?: () => void
    retryLabel?: string
    details?: string
    digest?: string
    secondaryAction?: ReactNode
    /** Move focus to Retry on mount (a route-level `role="alert"`). */
    autoFocusRetry?: boolean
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
            role="alert"
            className="flex min-h-64 flex-col items-center justify-center gap-3 text-center"
        >
            <div className="bg-destructive/10 flex size-12 items-center justify-center rounded-full">
                <Siren className="text-destructive size-6" aria-hidden />
            </div>
            <div className="space-y-1">
                <h2 className="text-lg font-semibold tracking-tight">
                    {title}
                </h2>
                {message ? (
                    <p className="text-muted-foreground mx-auto max-w-md text-sm">
                        {message}
                    </p>
                ) : null}
                {digest ? (
                    <p className="text-muted-foreground mx-auto max-w-md font-mono text-xs break-all">
                        Error id: {digest}
                    </p>
                ) : null}
                {details ? (
                    <p className="text-muted-foreground mx-auto max-w-md font-mono text-xs break-all">
                        {details}
                    </p>
                ) : null}
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {onRetry ? (
                    <Button
                        ref={retryRef}
                        variant="outline"
                        size="sm"
                        onClick={onRetry}
                    >
                        <RefreshCw className="mr-1.5 size-3.5" />
                        {retryLabel}
                    </Button>
                ) : null}
                {secondaryAction}
                {diagnostics ? <CopyDetails value={diagnostics} /> : null}
            </div>
        </div>
    )
}
