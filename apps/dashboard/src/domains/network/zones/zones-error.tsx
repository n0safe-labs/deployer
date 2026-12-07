'use client'

import { useEffect } from 'react'

import { Button, MonoId } from '@deployer/ui/dashboard'

import type { RouteErrorProps } from '@/components/states/route-error'

/**
 * What the zones pages show when drawing them threw. The provider layout already frames the page
 * with its header and tabs, so this is the inner part only: what broke, what to try, the reference.
 */
export function ZonesError({
    error,
    reset,
    area,
    reassurance = 'Your DNS records are not affected.',
}: RouteErrorProps & {
    /** Completes "The {area} could not be shown": `zones`, `this zone`. */
    area: string
    /** One sentence on what the failure did not touch. */
    reassurance?: string
}) {
    useEffect(() => {
        console.error(error)
    }, [error])

    return (
        <div
            role="alert"
            className="border-border bg-card max-w-xl space-y-4 rounded-lg border p-6"
        >
            <div className="space-y-1">
                <h2 className="font-display text-xl leading-[26px] font-semibold">
                    The {area} could not be shown
                </h2>
                <p className="text-muted-foreground">
                    Something failed while drawing this screen. {reassurance}{' '}
                    Try again; if it keeps failing, check that the API is
                    reachable or reload the page.
                </p>
            </div>
            {error.digest ? (
                <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                    <span>Error reference</span>
                    <MonoId value={error.digest} label="error reference" />
                </p>
            ) : null}
            <Button variant="primary" onClick={reset}>
                Try again
            </Button>
        </div>
    )
}
