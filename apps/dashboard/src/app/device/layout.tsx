import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/** The CLI device-approval page: reached with a user code, not a search result. */
export const metadata: Metadata = {
    title: 'Authorize a device',
    description: 'Approve the code the Deployer CLI printed.',
    robots: { index: false, follow: false },
}

export default function DeviceLayout({ children }: { children: ReactNode }) {
    return children
}
