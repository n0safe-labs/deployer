'use client'

import { usePathname } from 'next/navigation'

import { useProjectTopology } from '@/domains/topology/store'
import { AppLink } from '@/lib/app-link'

import { SectionTabs, type TabItem } from '@deployer/ui/dashboard'

import { useServiceRoute } from './params'

function tabItems(serviceId: string, counts: { components?: number; ports?: number }): TabItem[] {
    const base = `/services/${serviceId}`
    return [
        { href: base, label: 'Overview', exact: true },
        { href: `${base}/components`, label: 'Components', ...(counts.components === undefined ? {} : { count: counts.components }) },
        { href: `${base}/ports`, label: 'Ports', ...(counts.ports === undefined ? {} : { count: counts.ports }) },
        { href: `${base}/logs`, label: 'Logs' },
        { href: `${base}/metrics`, label: 'Metrics' },
        { href: `${base}/variables`, label: 'Variables' },
        { href: `${base}/settings`, label: 'Settings' },
        { href: `${base}/build`, label: 'Build' },
        { href: `${base}/runtime`, label: 'Runtime' },
        { href: `${base}/health`, label: 'Health' },
        { href: `${base}/previews`, label: 'Previews' },
        { href: `${base}/schedules`, label: 'Schedules' },
        { href: `${base}/history`, label: 'History' },
    ]
}

/** Counts come from the topology of the service's group; until it is read the tabs show no count, never 0. */
function CountedTabs({ projectId, serviceId }: { projectId: string; serviceId: string }) {
    const pathname = usePathname()
    const topology = useProjectTopology(projectId)
    const service = topology.ready ? topology.state.services.find((entry) => entry.serviceId === serviceId) : undefined
    return (
        <SectionTabs
            label="Service"
            current={pathname}
            link={AppLink}
            items={tabItems(serviceId, service === undefined ? {} : { components: service.components.length, ports: service.ports.length })}
        />
    )
}

/** The views of a service. Overview is the service page itself. */
export function ServiceTabs({ serviceId }: { serviceId: string }) {
    const pathname = usePathname()
    const { projectId } = useServiceRoute()
    // A service the tree does not know yet has no group to read counts from.
    if (projectId === '') {
        return <SectionTabs label="Service" current={pathname} link={AppLink} items={tabItems(serviceId, {})} />
    }
    return <CountedTabs projectId={projectId} serviceId={serviceId} />
}
