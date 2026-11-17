'use client'

import {
    LayoutDashboard,
    Settings2,
    Layers3,
    ScrollText,
    type LucideIcon,
} from 'lucide-react'

import { useProjectCan } from '@/lib/access/project-permissions'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdServicesServiceId,
    AuthDashboardProjectsProjectIdServicesServiceIdConfiguration,
    AuthDashboardProjectsProjectIdServicesServiceIdLogs,
} from '@/routes'

import {
    ScopedSectionNav,
    type ScopedNavItem,
} from '../../../../_components/workload/ScopedSectionNav'
import { useServiceEnv } from '../_hooks/use-service-env'

import type { ServiceSection } from '../_utils/service-section'

interface ServiceSectionNavProps {
    projectId: string
    serviceId: string
    active: ServiceSection
}

const sections: readonly {
    key: ServiceSection
    title: string
    icon: LucideIcon
}[] = [
    { key: 'overview', title: 'Overview', icon: LayoutDashboard },
    { key: 'deployments', title: 'Deployments', icon: Layers3 },
    { key: 'configuration', title: 'Configuration', icon: Settings2 },
    { key: 'logs', title: 'Logs', icon: ScrollText },
]

const sectionRoute = {
    overview: AuthDashboardProjectsProjectIdServicesServiceId,
    configuration: AuthDashboardProjectsProjectIdServicesServiceIdConfiguration,
    logs: AuthDashboardProjectsProjectIdServicesServiceIdLogs,
} as const

/**
 * Carry the current `?env=` through a section link.
 *
 * Section routes only declare the search params they read, so merge `env` into
 * the search object and keep the route's own search type. The Link builder
 * stringifies `search` as given.
 */
const withEnv = <T extends object>(search: T, env: string): T =>
    env === 'all' ? search : { ...search, env }

export function ServiceSectionNav({
    projectId,
    serviceId,
    active,
}: ServiceSectionNavProps) {
    const { env } = useServiceEnv()
    const canUpdateService = useProjectCan(projectId, 'service:update')
    const visibleSections = canUpdateService
        ? sections
        : sections.filter((section) => section.key !== 'configuration')

    const items: ScopedNavItem[] = visibleSections.map(
        ({ key, title, icon }) => ({
            key,
            title,
            icon,
            active: active === key,
            renderLink: ({
                className,
                children,
                'aria-current': ariaCurrent,
            }) => {
                // Deployments is the global run list scoped by service, not a
                // service route.
                if (key === 'deployments') {
                    return (
                        <AuthDashboardDeployments.Link
                            search={{ service: serviceId }}
                            className={className}
                            aria-current={ariaCurrent}
                        >
                            {children}
                        </AuthDashboardDeployments.Link>
                    )
                }
                const Route = sectionRoute[key]
                return (
                    <Route.Link
                        projectId={projectId}
                        serviceId={serviceId}
                        search={withEnv({}, env)}
                        className={className}
                        aria-current={ariaCurrent}
                    >
                        {children}
                    </Route.Link>
                )
            },
        })
    )
    return <ScopedSectionNav label="Service sections" items={items} />
}
