'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'
import { orpc } from '@/lib/orpc'
import { ReleasesPreviews } from '@/routes'

/** Two attempts in the same mount, then the plain anchor: a retry loop is never the answer. */
const MAX_ATTEMPTS = 2

/**
 * The previews boundary.
 *
 * `reset` alone cannot recover here: it clears the boundary but keeps the cached reads, so the
 * page renders the same failed data again. The reads are invalidated first, then Next's `retry`
 * runs `router.refresh()` and clears the boundary. After two failed attempts the boundary stops
 * offering a button that cannot work and offers a plain reload instead.
 */
export default function SegmentError({ error, retry, reset }: RouteErrorProps) {
    const queryClient = useQueryClient()
    const attempts = useRef(0)
    const [exhausted, setExhausted] = useState(false)

    const recover = retry ?? reset

    const tryAgain = () => {
        if (attempts.current >= MAX_ATTEMPTS) {
            setExhausted(true)
            return
        }
        attempts.current += 1
        const lastAttempt = attempts.current >= MAX_ATTEMPTS
        void Promise.all([
            queryClient.invalidateQueries({
                queryKey: orpc.releases.previews.key(),
            }),
            queryClient.invalidateQueries({
                queryKey: orpc.projects.list.queryOptions({
                    input: { query: { limit: 100, offset: 0 } },
                }).queryKey,
            }),
        ]).then(() => {
            if (lastAttempt) setExhausted(true)
            recover?.()
        })
    }

    if (exhausted || recover === undefined) {
        return (
            <RouteError
                error={error}
                area="preview deployments"
                autoFocusRetry={false}
                reassurance="The page needs a reload before the previews can be read again."
                reload={{
                    href: ReleasesPreviews(),
                    label: 'Reload previews',
                }}
            />
        )
    }

    return (
        <RouteError error={error} area="preview deployments" retry={tryAgain} />
    )
}
