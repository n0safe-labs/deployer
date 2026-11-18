'use client'

import {
    Activity,
    Boxes,
    HardDrive,
    Image as ImageIcon,
    ScrollText,
} from 'lucide-react'

import {
    SectionNav,
    type SectionNavItem,
} from '@/components/dashboard/SectionNav'
import {
    AuthDashboardDocker,
    AuthDashboardDockerActivity,
    AuthDashboardDockerContainers,
    AuthDashboardDockerImages,
    AuthDashboardDockerLogs,
    AuthDashboardDockerStorage,
} from '@/routes'

/**
 * Six destinations, one shared strip. `exact` on Overview because its URL is a
 * prefix of every sibling. Rendered once in the docker layout, so a sub-route
 * never implements navigation of its own.
 */
const ITEMS: readonly SectionNavItem[] = [
    {
        title: 'Overview',
        route: AuthDashboardDocker,
        icon: Boxes,
        exact: true,
    },
    {
        title: 'Containers',
        route: AuthDashboardDockerContainers,
        icon: Boxes,
    },
    { title: 'Logs', route: AuthDashboardDockerLogs, icon: ScrollText },
    { title: 'Images', route: AuthDashboardDockerImages, icon: ImageIcon },
    { title: 'Storage', route: AuthDashboardDockerStorage, icon: HardDrive },
    { title: 'Activity', route: AuthDashboardDockerActivity, icon: Activity },
]

/** Calls `usePathname()` (URL data): the layout wraps it in a Suspense boundary. */
export function DockerSectionTabs() {
    return <SectionNav label="Docker sections" items={ITEMS} />
}
