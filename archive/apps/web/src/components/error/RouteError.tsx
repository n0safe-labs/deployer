'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { PageBody } from '@/components/dashboard/PageBody'
import { PageError } from '@/components/dashboard/PageStates'
import { failureCopy, isRecoverable } from '@/lib/orpc/failure'
import { AuthDashboard } from '@/routes'

import { ErrorDetails } from './ErrorDetails'

/**
 * RouteError — the body every route-level `error.tsx` renders.
 *
 * Next replaces only the failing route's content, so the dashboard shell
 * (sidebar, breadcrumbs, live status) stays mounted. The error itself is a
 * `PageError` body, not a page: no icon disc, no second `h1`, no `min-h-[60vh]`
 * (wave-4/27 §3 anatomy). What the operator keeps is a sentence, one alert, a
 * retry that calls `reset()` in place, and a way back — never a reload, so
 * scroll, filters and typed input survive when the failure clears.
 *
 * Copy comes from the shared failure deck, keyed on HTTP status: a 403 names the
 * missing capability, a 409 says the value changed underneath, a 429 shows the
 * wait, a 5xx says "temporary". Unknown errors never print `error.message`.
 */
export function RouteError({
    error,
    reset,
    /** What the operator was looking at, e.g. "Containers". */
    scope,
}: {
    error: Error & { digest?: string }
    reset: () => void
    scope?: string
}) {
    const copy = failureCopy(error, scope)
    const recoverable = isRecoverable(copy.action)

    return (
        <PageBody width="standard" className="py-6">
            <PageError
                title={copy.title}
                message={copy.message}
                retryLabel={copy.actionLabel}
                onRetry={recoverable ? reset : undefined}
                digest={error.digest}
                autoFocusRetry
                secondaryAction={
                    <Button asChild variant="ghost" size="sm">
                        <AuthDashboard.Link>Back to dashboard</AuthDashboard.Link>
                    </Button>
                }
            />
            <ErrorDetails error={error} className="max-w-prose" />
        </PageBody>
    )
}
