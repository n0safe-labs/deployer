import { pageMetadata } from '@/lib/page-metadata'

import { NodesNavLive } from './_components/nodes-nav-live'

import type { ReactNode } from 'react'

// Title lives here, not in `page.tsx`: the page is a client component and
// Next.js forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Nodes',
    'Every node in the mesh, with live capacity and allocation'
)

/**
 * The Nodes section's pages share one tab strip — Overview, Capacity &
 * admissions (with the pending-approvals badge) and Diagnostics. `NodesNav`
 * hides itself on `/nodes/[nodeId]`, where the workspace has its own tabs.
 */
export default function NodesLayout({ children }: { children: ReactNode }) {
    return (
        <div className="flex flex-col gap-6">
            <NodesNavLive />
            {children}
        </div>
    )
}
