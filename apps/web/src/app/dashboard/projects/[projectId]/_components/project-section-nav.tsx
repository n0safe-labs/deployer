'use client'

import {
    LayoutDashboard,
    Boxes,
    Layers3,
    Rocket,
    Settings2,
    type LucideIcon,
} from 'lucide-react'

import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardProjectsProjectIdSettings,
    AuthDashboardServices,
} from '@/routes'

import {
    ScopedSectionNav,
    type ScopedNavItem,
} from '../../_components/workload/ScopedSectionNav'

type ProjectSection =
    | 'overview'
    | 'services'
    | 'deployments'
    | 'environments'
    | 'settings'

interface ProjectSectionNavProps {
    projectId: string
    active: ProjectSection
}

const sections: readonly {
    key: ProjectSection
    title: string
    icon: LucideIcon
}[] = [
    { key: 'overview', title: 'Overview', icon: LayoutDashboard },
    { key: 'services', title: 'Services', icon: Boxes },
    { key: 'deployments', title: 'Deployments', icon: Rocket },
    { key: 'environments', title: 'Environments', icon: Layers3 },
    { key: 'settings', title: 'Settings', icon: Settings2 },
]

const sectionRoute = {
    overview: AuthDashboardProjectsProjectId,
    environments: AuthDashboardProjectsProjectIdEnvironments,
    settings: AuthDashboardProjectsProjectIdSettings,
} as const

/** Project section tabs: same tab strip as every other section, scrolls horizontally at 375 px. */
export function ProjectSectionNav({
    projectId,
    active,
}: ProjectSectionNavProps) {
    const items: ScopedNavItem[] = sections.map(({ key, title, icon }) => ({
        key,
        title,
        icon,
        active: active === key,
        renderLink: ({
            className,
            children,
            'aria-current': ariaCurrent,
        }) => {
            // Deployments and Services are the global lists scoped by query,
            // not project routes: one paged owner per table.
            if (key === 'deployments') {
                return (
                    <AuthDashboardDeployments.Link
                        search={{ project: projectId }}
                        className={className}
                        aria-current={ariaCurrent}
                    >
                        {children}
                    </AuthDashboardDeployments.Link>
                )
            }
            if (key === 'services') {
                return (
                    <AuthDashboardServices.Link
                        search={{ project: projectId }}
                        className={className}
                        aria-current={ariaCurrent}
                    >
                        {children}
                    </AuthDashboardServices.Link>
                )
            }
            const Route = sectionRoute[key]
            return (
                <Route.Link
                    projectId={projectId}
                    className={className}
                    aria-current={ariaCurrent}
                >
                    {children}
                </Route.Link>
            )
        },
    }))
    return <ScopedSectionNav label="Project sections" items={items} />
}
