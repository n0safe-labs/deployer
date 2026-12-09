import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/** An invitation link is single-use and carries its own credential: never index it. */
export const metadata: Metadata = {
    title: 'Join an organization',
    description: 'Accept or decline an invitation to a Deployer organization.',
    robots: { index: false, follow: false },
}

export default function OrganizationInviteLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
