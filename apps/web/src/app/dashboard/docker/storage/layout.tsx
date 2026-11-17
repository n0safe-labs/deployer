import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives here, not in `page.tsx`: the page is a client component and
// Next.js forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Storage',
    'Docker networks and volumes on this node'
)

export default function DockerStorageLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
