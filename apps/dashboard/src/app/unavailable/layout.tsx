import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/** A recovery screen for an API outage: no content to index. */
export const metadata: Metadata = {
    title: 'Temporarily unavailable',
    description:
        'The Deployer API is not answering; this page recovers on its own.',
    robots: { index: false, follow: false },
}

export default function UnavailableLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
