'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Suspense } from 'react'

import { cn } from '@/lib/utils'
import {
    AuthDashboardDocker,
    AuthDashboardDockerActivity,
    AuthDashboardDockerContainers,
    AuthDashboardDockerImages,
    AuthDashboardDockerLogs,
    AuthDashboardDockerNetworks,
    AuthDashboardDockerShell,
    AuthDashboardDockerVolumes,
} from '@/routes'

const TABS: { label: string; href: string; exact?: boolean }[] = [
    { label: 'Overview', href: AuthDashboardDocker(), exact: true },
    { label: 'Containers', href: AuthDashboardDockerContainers() },
    { label: 'Logs', href: AuthDashboardDockerLogs() },
    { label: 'Images', href: AuthDashboardDockerImages() },
    { label: 'Networks', href: AuthDashboardDockerNetworks() },
    { label: 'Volumes', href: AuthDashboardDockerVolumes() },
    { label: 'Activity', href: AuthDashboardDockerActivity() },
    { label: 'Shell', href: AuthDashboardDockerShell() },
]

/**
 * DockerSectionTabs — section navigation for the Docker workspace.
 * Rendered once in the docker layout so every sub-page shares the same
 * navigation chrome (active pill is derived from the current path).
 *
 * Calls usePathname() (URL data) — wrapped in Suspense so the docker
 * sub-routes keep their static shell during prerendering.
 */
export function DockerSectionTabs() {
    return (
        <Suspense fallback={null}>
            <DockerSectionTabsInner />
        </Suspense>
    )
}

function DockerSectionTabsInner() {
    const pathname = usePathname()

    return (
        <nav
            aria-label="Docker sections"
            className="flex items-center gap-1 overflow-x-auto pb-1"
        >
            {TABS.map((tab) => {
                const active = tab.exact
                    ? pathname === tab.href
                    : pathname === tab.href ||
                      pathname.startsWith(`${tab.href}/`)
                return (
                    <Link
                        key={tab.href}
                        href={tab.href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                            'focus-visible:ring-ring inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none',
                            active
                                ? 'bg-primary/10 text-primary ring-primary/20 ring-1'
                                : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                        )}
                    >
                        {tab.label}
                    </Link>
                )
            })}
        </nav>
    )
}
