'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs, type TabItem } from '@deployer/ui/dashboard'

import { useProjectTopology } from '@/domains/topology/core/store'
import { AppLink } from '@/lib/nav/app-link'
import {
    ServicesServiceId,
    ServicesServiceIdBuild,
    ServicesServiceIdComponents,
    ServicesServiceIdHealth,
    ServicesServiceIdHistory,
    ServicesServiceIdLogs,
    ServicesServiceIdMetrics,
    ServicesServiceIdPorts,
    ServicesServiceIdPreviews,
    ServicesServiceIdRuntime,
    ServicesServiceIdSchedules,
    ServicesServiceIdSettings,
    ServicesServiceIdVariables,
} from '@/routes'

import { useServiceRoute } from './params'

function tabItems(
    serviceId: string,
    counts: { components?: number; ports?: number }
): TabItem[] {
    return [
        {
            href: ServicesServiceId({ serviceId }),
            label: 'Overview',
            exact: true,
        },
        {
            href: ServicesServiceIdComponents({ serviceId }),
            label: 'Components',
            ...(counts.components === undefined
                ? {}
                : { count: counts.components }),
        },
        {
            href: ServicesServiceIdPorts({ serviceId }),
            label: 'Ports',
            ...(counts.ports === undefined ? {} : { count: counts.ports }),
        },
        { href: ServicesServiceIdLogs({ serviceId }), label: 'Logs' },
        { href: ServicesServiceIdMetrics({ serviceId }), label: 'Metrics' },
        { href: ServicesServiceIdVariables({ serviceId }), label: 'Variables' },
        { href: ServicesServiceIdSettings({ serviceId }), label: 'Settings' },
        { href: ServicesServiceIdBuild({ serviceId }), label: 'Build' },
        { href: ServicesServiceIdRuntime({ serviceId }), label: 'Runtime' },
        { href: ServicesServiceIdHealth({ serviceId }), label: 'Health' },
        { href: ServicesServiceIdPreviews({ serviceId }), label: 'Previews' },
        { href: ServicesServiceIdSchedules({ serviceId }), label: 'Schedules' },
        { href: ServicesServiceIdHistory({ serviceId }), label: 'History' },
    ]
}

/** The components count comes from the topology of the service's group; until it is read the tab shows no
 * count, never 0. Ports carry no count here: the topology's seeded ports were sample data, and the Ports
 * tab reads the real declared/detected ports itself. */
function CountedTabs({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const pathname = usePathname()
    const topology = useProjectTopology(projectId)
    const service = topology.ready
        ? topology.state.services.find((entry) => entry.serviceId === serviceId)
        : undefined
    return (
        <SectionTabs
            label="Service"
            current={pathname}
            link={AppLink}
            items={tabItems(
                serviceId,
                service === undefined
                    ? {}
                    : { components: service.components.length }
            )}
        />
    )
}

/** The views of a service. Overview is the service page itself. */
export function ServiceTabs({ serviceId }: { serviceId: string }) {
    const pathname = usePathname()
    const { projectId } = useServiceRoute()
    // A service the tree does not know yet has no group to read counts from.
    if (projectId === '') {
        return (
            <SectionTabs
                label="Service"
                current={pathname}
                link={AppLink}
                items={tabItems(serviceId, {})}
            />
        )
    }
    return <CountedTabs projectId={projectId} serviceId={serviceId} />
}
