'use client'

import { useEffect } from 'react'

import { Button, MonoId, PageFrame } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

export interface RouteErrorProps {
    error: Error & { digest?: string }
    reset: () => void
}

/**
 * What a route shows when rendering it threw. Says what broke, what to try and where to go
 * instead; never apologises. The digest (when Next gives one) is what to quote when looking the
 * failure up in the server log.
 *
 * `area` completes the sentence "The {area} could not be shown": "releases", "this node".
 * Used by every `error.tsx`, and by `src/app/error.tsx` with `fullPage`.
 */
export function RouteError({
    error,
    reset,
    area = 'page',
    fullPage = false,
}: RouteErrorProps & {
    area?: string
    /** Outside the shell (the root boundary): centre it and offer the sign-in route too. */
    fullPage?: boolean
}) {
    useEffect(() => {
        console.error(error)
    }, [error])

    const body = (
        <div
            role="alert"
            className="border-border bg-card max-w-xl space-y-4 rounded-lg border p-6"
        >
            <div className="space-y-1">
                <h1 className="font-display text-xl leading-[26px] font-semibold">
                    The {area} could not be shown
                </h1>
                <p className="text-muted-foreground">
                    Something failed while drawing this screen. Your data is not
                    affected. Try again; if it keeps failing, check that the API
                    is reachable or reload the page.
                </p>
            </div>
            {error.digest ? (
                <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                    <span>Error reference</span>
                    <MonoId value={error.digest} label="error reference" />
                </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={reset}>
                    Try again
                </Button>
                <Button asChild variant="secondary">
                    <AppLink href="/">Go to the Board</AppLink>
                </Button>
            </div>
        </div>
    )

    if (fullPage) {
        return (
            <main className="grid min-h-dvh place-items-center p-4">
                {body}
            </main>
        )
    }
    return <PageFrame>{body}</PageFrame>
}
