import { InlineAlert } from '../inline-alert'

import type { ReactNode } from 'react'

/** "a, b and c". Pure, so the sentence is tested rather than eyeballed. */
export function listSources(sources: readonly string[]): string {
    if (sources.length <= 1) return sources[0] ?? ''
    if (sources.length === 2)
        return `${sources[0] ?? ''} and ${sources[1] ?? ''}`
    return `${sources.slice(0, -1).join(', ')} and ${sources[sources.length - 1] ?? ''}`
}

/**
 * Partial failure: the page loaded, but some sources could not be read. It names them, so the
 * numbers beside it are understood as incomplete rather than as zeros.
 *
 * ```tsx
 * {data.notChecked.length > 0 && <NotChecked sources={data.notChecked} onRetry={refetch} />}
 * ```
 */
export function NotChecked({
    sources,
    onRetry,
    children,
    className,
}: {
    sources: readonly string[]
    onRetry?: () => void
    /** Replaces the default explanation. */
    children?: ReactNode
    className?: string
}) {
    if (sources.length === 0) return null
    return (
        <InlineAlert
            tone="warn"
            title={`Not checked: ${listSources(sources)}`}
            className={className}
            action={
                onRetry ? (
                    <button
                        type="button"
                        onClick={onRetry}
                        className="text-primary font-medium underline-offset-2 hover:underline"
                    >
                        Try again
                    </button>
                ) : undefined
            }
        >
            {children ??
                'What you see may be incomplete. This is not the same as nothing being there.'}
        </InlineAlert>
    )
}
