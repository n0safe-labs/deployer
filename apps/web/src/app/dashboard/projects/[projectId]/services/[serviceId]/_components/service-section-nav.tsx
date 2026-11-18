'use client'

import {
    ArrowUpRight,
    LayoutDashboard,
    ScrollText,
    Settings2,
    type LucideIcon,
} from 'lucide-react'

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
    { key: 'logs', title: 'Logs', icon: ScrollText },
    { key: 'configuration', title: 'Configuration', icon: Settings2 },
]

/**
 * The workspace strip: three route-backed tabs, then `Deployments ↗` outside
 * the tablist because the run ledger is a different page, not a tab of this
 * service.
 *
 * Every tab is visible to every role: a viewer must be able to read the
 * configuration that explains the failure (the sections carry their own
 * read-only note). `?env=` is carried on the tabs that declare it; switching to
 * a tab would otherwise silently widen the scope back to all environments.
 */
export function ServiceSectionNav({
    projectId,
    serviceId,
    active,
}: ServiceSectionNavProps) {
    const { env } = useServiceEnv()
    /** `env` is declared only by Overview today; Logs/Configuration land it next. */
    const search: { env?: string } = env === 'all' ? {} : { env }

    const items: ScopedNavItem[] = sections.map(({ key, title, icon }) => ({
        key,
        title,
        icon,
        active: active === key,
        renderLink: ({ className, children, 'aria-current': ariaCurrent }) => {
            // One branch per route: a `search` prop is only sent to a route
            // whose `route.info.ts` declares that key, so the strip never hands
            // an undeclared param to the URL builder (which would strip it).
            if (key === 'overview') {
                return (
                    <AuthDashboardProjectsProjectIdServicesServiceId.Link
                        projectId={projectId}
                        serviceId={serviceId}
                        search={search}
                        className={className}
                        aria-current={ariaCurrent}
                    >
                        {children}
                    </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                )
            }
            if (key === 'logs') {
                return (
                    <AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link
                        projectId={projectId}
                        serviceId={serviceId}
                        className={className}
                        aria-current={ariaCurrent}
                    >
                        {children}
                    </AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link>
                )
            }
            // Configuration: `env` is not declared there yet (agent 15 adds it).
            // Once it is, pass `search={search}` here so the scope is carried.
            return (
                <AuthDashboardProjectsProjectIdServicesServiceIdConfiguration.Link
                    projectId={projectId}
                    serviceId={serviceId}
                    className={className}
                    aria-current={ariaCurrent}
                >
                    {children}
                </AuthDashboardProjectsProjectIdServicesServiceIdConfiguration.Link>
            )
        },
    }))

    return (
        <div className="flex flex-wrap items-end justify-between gap-2">
            <ScopedSectionNav label="Service sections" items={items} />
            <AuthDashboardDeployments.Link
                search={{
                    service: serviceId,
                    ...(env === 'all' ? {} : { environment: env }),
                }}
                className="text-muted-foreground hover:text-foreground -mb-px inline-flex items-center gap-1 px-2 py-2 text-sm whitespace-nowrap"
            >
                Deployments
                <ArrowUpRight className="size-3.5" aria-hidden />
            </AuthDashboardDeployments.Link>
        </div>
    )
}
