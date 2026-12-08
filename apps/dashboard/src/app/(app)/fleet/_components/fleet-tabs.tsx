'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

const ITEMS = [
    { href: '/fleet', label: 'Nodes', exact: true },
    { href: '/fleet/provision', label: 'Provision' },
    { href: '/fleet/admissions', label: 'Admissions' },
    { href: '/fleet/membership', label: 'Membership' },
    { href: '/fleet/mesh', label: 'Mesh' },
    { href: '/fleet/services', label: 'Services' },
    { href: '/fleet/containers', label: 'Containers' },
    { href: '/fleet/networks', label: 'Networks' },
    { href: '/fleet/images', label: 'Images' },
    { href: '/fleet/volumes', label: 'Volumes' },
    { href: '/fleet/cleanup', label: 'Cleanup' },
    { href: '/fleet/events', label: 'Events' },
    { href: '/fleet/activity', label: 'Activity' },
]

/** The Fleet section's own navigation. Each tab is a page with its own URL. */
export function FleetTabs() {
    const pathname = usePathname()
    return (
        <SectionTabs
            label="Fleet sections"
            current={pathname}
            link={AppLink}
            items={ITEMS}
        />
    )
}
