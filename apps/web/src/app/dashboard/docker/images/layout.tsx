import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives here, not in `page.tsx`: the page is a client component and
// Next.js forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Images',
    "Images stored on this node's engine, with layers and scan findings"
)

export default function DockerImagesLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
