'use client'

import { PageError } from '@/components/dashboard/PageStates'

/**
 * A settings card whose query failed: say what is missing and offer Retry.
 * Without it the card renders its empty values ("No active key", "—") as if the
 * API had answered "nothing", which is a claim the page has not earned.
 *
 * Blocked register: the card keeps its own rectangle and the page's one alert
 * stays with the page error. Retry refetches this card's key in place.
 */
export function QueryError({
    what,
    onRetry,
}: {
    what: string
    onRetry: () => void
}) {
    return (
        <PageError
            register="blocked"
            title={`Could not load ${what}`}
            message="The API did not return it, so the values below would be a guess. Check that the API is running, then retry."
            onRetry={onRetry}
        />
    )
}
