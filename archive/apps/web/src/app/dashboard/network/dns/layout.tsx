import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives here, not in `page.tsx`: the page is a client component and
// Next.js forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'DNS',
    'The records the lanes need, and the provider accounts that write them'
)

export default function NetworkDnsLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
