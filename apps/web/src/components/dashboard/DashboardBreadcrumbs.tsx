'use client'

import { Home } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Fragment, useMemo } from 'react'

import {
    Breadcrumb,
    BreadcrumbItem,
    BreadcrumbLink,
    BreadcrumbList,
    BreadcrumbPage,
    BreadcrumbSeparator,
} from '@n0safe-labs/ui/components/shadcn/breadcrumb'

import { useProject } from '@/domains/project/hooks'
import { useService } from '@/domains/service/hooks'
import { cn } from '@/lib/utils'

import { buildBreadcrumbs } from './breadcrumbs-model'
import { readName, useShellCatalogue } from './shell-catalogue'

/**
 * DashboardBreadcrumbs — breadcrumb trail for the dashboard header.
 *
 * Calls usePathname() (URL data). On routes with dynamic params not covered
 * by generateStaticParams, the pathname suspends during prerendering. The
 * Suspense boundary lives in the dashboard layout (server tree) — it wraps
 * this component so the static shell can commit and the breadcrumbs stream
 * in behind their skeleton.
 */
export function DashboardBreadcrumbs() {
    return <DashboardBreadcrumbsInner />
}

function DashboardBreadcrumbsInner() {
    const pathname = usePathname()

    // ONE shell page — the same 20 + 20 names the rail tree reads — plus a point
    // read for the project/service this route names. No 50-row windows, no second
    // copy of the same entities under a different key (`wave-4/40` §3).
    const { projects, services } = useShellCatalogue()
    const projectId =
        /^\/dashboard\/projects\/([^/]+)/.exec(pathname)?.[1] ?? ''
    const serviceId =
        /^\/dashboard\/projects\/[^/]+\/services\/([^/]+)/.exec(pathname)?.[1] ??
        ''
    const project = useProject(projectId)
    const service = useService(serviceId)

    const names = useMemo(() => {
        const map = new Map<string, string>()
        for (const p of projects) map.set(`projects:${p.id}`, p.name)
        for (const sv of services) map.set(`services:${sv.id}`, sv.name)
        const projectName = readName(project.data)
        if (projectId !== '' && projectName !== undefined)
            map.set(`projects:${projectId}`, projectName)
        const serviceName = readName(service.data)
        if (serviceId !== '' && serviceName !== undefined)
            map.set(`services:${serviceId}`, serviceName)
        return map
    }, [projects, services, project.data, projectId, service.data, serviceId])

    const breadcrumbs = buildBreadcrumbs(pathname, (kind, id) =>
        names.get(`${kind}:${id}`)
    )

    if (breadcrumbs.length === 0) return null

    return (
        <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap">
                {breadcrumbs.map((crumb, index) => {
                    const isLast = index === breadcrumbs.length - 1
                    const isFirst = index === 0
                    // On phones keep only the first and last crumbs; the middle ones return from `sm`.
                    const hideOnPhone = !isFirst && !isLast
                    const content = (
                        <>
                            {isFirst ? (
                                <Home
                                    className="size-4 shrink-0"
                                    aria-hidden
                                />
                            ) : null}
                            <span
                                className={cn(
                                    'truncate',
                                    crumb.mono && 'font-mono text-xs'
                                )}
                            >
                                {crumb.label}
                            </span>
                        </>
                    )
                    return (
                        <Fragment key={crumb.href}>
                            <BreadcrumbItem
                                className={cn(
                                    'min-w-0',
                                    hideOnPhone && 'hidden sm:inline-flex'
                                )}
                            >
                                {isLast ? (
                                    <BreadcrumbPage
                                        className="flex min-w-0 items-center gap-1"
                                        title={crumb.label}
                                    >
                                        {content}
                                    </BreadcrumbPage>
                                ) : (
                                    <BreadcrumbLink asChild>
                                        <Link
                                            href={crumb.href}
                                            className="focus-visible:ring-ring/60 flex min-w-0 items-center gap-1 rounded-sm focus-visible:ring-2 focus-visible:outline-none"
                                        >
                                            {content}
                                        </Link>
                                    </BreadcrumbLink>
                                )}
                            </BreadcrumbItem>
                            {!isLast ? (
                                <BreadcrumbSeparator
                                    className={cn(
                                        hideOnPhone && 'hidden sm:block'
                                    )}
                                />
                            ) : null}
                        </Fragment>
                    )
                })}
            </BreadcrumbList>
        </Breadcrumb>
    )
}
