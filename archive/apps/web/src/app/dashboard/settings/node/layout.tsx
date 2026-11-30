import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives here, not in `page.tsx`: the page is a client component and
// Next.js forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Node configuration',
    'The configuration file, database and restart state of this node'
)

export default function SettingsNodeLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
