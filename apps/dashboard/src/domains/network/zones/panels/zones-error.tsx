'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'

/**
 * What the zones pages show when drawing them threw. The provider layout already frames the page
 * with its header and tabs, so no second page title is drawn. `RouteError` owns the retry contract,
 * the diagnostics and the one-shot log, so this file only supplies the zones wording.
 */
export function ZonesError({
    area,
    reassurance,
    ...props
}: RouteErrorProps & {
    /** Completes "The {area} could not be shown": `zones`, `this zone`. */
    area: string
    /** One sentence on what the failure did not touch. */
    reassurance?: string
}) {
    return (
        <RouteError
            {...props}
            area={area}
            reassurance={reassurance}
            autoFocusRetry={false}
        />
    )
}
