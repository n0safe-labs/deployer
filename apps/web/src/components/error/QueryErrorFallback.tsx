/**
 * @fileoverview Query Error Fallback Component
 *
 * Specialized fallback UI for TanStack Query errors. Renders the shared
 * `PageErrorState` so every read failure speaks one copy contract: one title,
 * one explanation, one retry label, plus the error's correlator when present.
 */

'use client'

import React from 'react'

import { PageErrorState } from '@/components/dashboard/PageStates'
import { failureCopy, isRecoverable } from '@/lib/orpc/failure'

interface QueryErrorFallbackProps {
    /** The error that was caught */
    error: Error & { digest?: string }
    /** Function to reset and retry the query */
    onReset?: () => void
}

/**
 * Fallback UI specifically designed for query errors
 *
 * Features:
 * - Resolves the failure through the shared copy deck (status-aware 4xx/5xx)
 * - Shows the error id (digest) as the only correlator; never a typed code,
 *   stack or client-side `error.message`
 * - Clear retry action that also moves focus for screen readers
 * - Theme-token colors (works in light AND dark mode)
 *
 * @example
 * ```tsx
 * <QueryErrorBoundary fallback={(error, reset) => <QueryErrorFallback error={error} onReset={reset} />}>
 *   <DataFetchingComponent />
 * </QueryErrorBoundary>
 * ```
 */
export function QueryErrorFallback({
    error,
    onReset,
}: QueryErrorFallbackProps): React.ReactElement {
    // One deck for every non-auth failure: 4xx is a verdict (403 names the
    // capability, 409 says the value changed, 429 shows the wait), 5xx and
    // timeouts read as temporary. The digest is the only correlator.
    const copy = failureCopy(error)

    return (
        <PageErrorState
            title={copy.title}
            message={copy.message}
            digest={error.digest}
            onRetry={isRecoverable(copy.action) ? onReset : undefined}
            retryLabel={copy.actionLabel}
            autoFocusRetry
        />
    )
}
