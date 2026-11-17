import { pageMetadata } from '@/lib/page-metadata'

import { NetworkNav } from './_components/network-nav'

import type { ReactNode } from 'react'

// Title lives here, not in `page.tsx`: the page is a client component and
// Next.js forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Network',
    'How the stack is reached, and the mesh it runs on'
)

/**
 * Both networking pages share one section nav: Reachability (how clients reach
 * the stack) and DNS (where the names point).
 */
export default function NetworkLayout({ children }: { children: ReactNode }) {
    return (
        <div className="flex flex-col gap-6">
            <NetworkNav />
            {children}
        </div>
    )
}
