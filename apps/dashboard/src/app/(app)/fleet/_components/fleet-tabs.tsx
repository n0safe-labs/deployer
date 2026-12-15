'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import {
    Fleet,
    FleetActivity,
    FleetAdmissions,
    FleetCleanup,
    FleetContainers,
    FleetEvents,
    FleetImages,
    FleetMembership,
    FleetMesh,
    FleetNetworks,
    FleetProvision,
    FleetServices,
    FleetVolumes,
} from '@/routes'

const ITEMS = [
    { href: Fleet(), label: 'Nodes', exact: true },
    { href: FleetProvision(), label: 'Provision' },
    { href: FleetAdmissions(), label: 'Admissions' },
    { href: FleetMembership(), label: 'Membership' },
    { href: FleetMesh(), label: 'Mesh' },
    { href: FleetServices(), label: 'Services' },
    // Literal path: the generated FleetTasks helper lands when routes/index.ts is regenerated.
    { href: '/fleet/tasks', label: 'Tasks' },
    { href: FleetContainers(), label: 'Containers' },
    { href: FleetNetworks(), label: 'Networks' },
    { href: FleetImages(), label: 'Images' },
    { href: FleetVolumes(), label: 'Volumes' },
    { href: FleetCleanup(), label: 'Cleanup' },
    { href: FleetEvents(), label: 'Events' },
    { href: FleetActivity(), label: 'Activity' },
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
