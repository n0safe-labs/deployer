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
import {
    getErrorMessage,
    getErrorType,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'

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
 * - Distinguishes defined ORPC failures from unknown/network ones
 * - Shows the error id (digest) and typed code so support has a correlator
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
    // A DEFINED ORPC error means the contract surfaced a typed failure
    // (payload.message explains it). Everything else is an unknown error:
    // network outage, unhandled 5xx, or a non-ORPC exception.
    const orpcErrorMessage = isDefinedORPCError(error)
        ? getErrorMessage(error)
        : null
    const orpcCode = isDefinedORPCError(error) ? getErrorType(error) : null

    return (
        <PageErrorState
            message={
                orpcErrorMessage ??
                'Unable to load the data. This might be a temporary issue.'
            }
            details={
                orpcCode ? `${orpcCode}: ${getErrorMessage(error)}` : undefined
            }
            digest={error.digest}
            onRetry={onReset}
            autoFocusRetry
        />
    )
}
