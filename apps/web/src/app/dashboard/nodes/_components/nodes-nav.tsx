'use client'

import { LayoutGrid } from 'lucide-react'
import { usePathname } from 'next/navigation'

import { SectionNav, type SectionNavItem } from '@/components/dashboard'
import { AuthDashboardNodes } from '@/routes'

const ITEMS: readonly SectionNavItem[] = [
    {
        title: 'Fleet',
        route: AuthDashboardNodes,
        icon: LayoutGrid,
        exact: true,
    },
]

/**
 * Tab strip of the Nodes section. It only appears on the list page: a node's own
 * workspace (`/nodes/[nodeId]`) lives under the same layout but has its own
 * header and must not grow section tabs.
 */
export function NodesNav() {
    const pathname = usePathname()
    const normalised =
        pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
    if (normalised !== AuthDashboardNodes()) return null

    return <SectionNav label="Nodes sections" items={ITEMS} />
}
