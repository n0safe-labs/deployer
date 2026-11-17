'use client'

import { Globe, Network } from 'lucide-react'

import { SectionNav, type SectionNavItem } from '@/components/dashboard'
import { AuthDashboardNetwork, AuthDashboardNetworkDns } from '@/routes'

/**
 * Two places: how the stack is reached (Reachability) and where names point
 * (DNS, which also owns the DNS/edge providers).
 */
const ITEMS: readonly SectionNavItem[] = [
    {
        title: 'Reachability',
        route: AuthDashboardNetwork,
        icon: Network,
        exact: true,
    },
    { title: 'DNS', route: AuthDashboardNetworkDns, icon: Globe },
]

export function NetworkNav() {
    return <SectionNav label="Network sections" items={ITEMS} />
}
