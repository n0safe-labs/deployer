import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/** An invitation link is single-use and carries its own credential: never index it. */
export const metadata: Metadata = {
    title: 'Accept your invitation',
    description: 'Create your Deployer account from an invitation.',
    robots: { index: false, follow: false },
}

export default function InviteLayout({ children }: { children: ReactNode }) {
    return children
}
