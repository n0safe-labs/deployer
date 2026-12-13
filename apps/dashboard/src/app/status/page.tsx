import type { Metadata } from 'next'

import { EmptyState } from '@deployer/ui/dashboard'

export const dynamic = 'force-dynamic'

export function generateMetadata(): Metadata {
    return {
        title: 'Status',
        description: 'Open a published status page address.',
        robots: { index: false, follow: false },
    }
}

/**
 * The bare `/status` address. A page is published at `/status/<slug>`; this
 * index only explains that, so a bare link gets an honest answer instead of
 * a 404 with nothing to follow.
 */
export default function StatusIndexPage() {
    return (
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:py-14">
            <EmptyState
                title="No status page selected"
                hint="A published status page answers at /status/<address>. Open the address you were given."
            />
        </main>
    )
}
